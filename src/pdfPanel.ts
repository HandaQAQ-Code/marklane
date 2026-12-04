/**
 * The Marklane PDF reader panel.
 *
 * One panel, reused: clicking a provenance chip in the diagram retargets the
 * reader that is already open beside it instead of stacking one editor tab per
 * page. The panel is a plain webview — no PDF extension required — because only
 * our own viewer can scroll to the line a quote was copied from.
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import type { FromPdfPanel, ToPdfPanel } from './shared/pdfProtocol';
import { pdfFragment } from './shared/pdfRef';

export interface PdfOpen {
  uri: vscode.Uri;
  page?: number;
  search?: string;
  pos?: number;
}

export class PdfReader implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private roots: vscode.Uri[] = [];
  private ready = false;
  /** Has the worker source already gone to this panel? It is sent once, it is 1.3 MB. */
  private workerSent = false;
  private pending: Extract<ToPdfPanel, { type: 'open' }> | undefined;
  private target: { uri: vscode.Uri; page?: number; search?: string; pos?: number } | undefined;
  private disposables: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    this.disposables.push(
      vscode.window.onDidChangeActiveColorTheme(theme => this.post({ type: 'theme', dark: isDark(theme) })),
    );
  }

  /** Show `uri` at a page, phrase or position, opening or retargeting the panel. */
  show(open: PdfOpen): void {
    const dir = vscode.Uri.joinPath(open.uri, '..');
    const extensionRoots = [
      vscode.Uri.joinPath(this.context.extensionUri, 'media'),
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pdf'),
    ];
    const roots = [...extensionRoots, ...(vscode.workspace.workspaceFolders ?? []).map(f => f.uri), dir];

    if (!this.panel) {
      this.create(roots, vscode.ViewColumn.Beside);
    } else if (!this.roots.some(r => contains(r, dir))) {
      // The panel can only serve files under the roots it was born with; a PDF
      // from another folder needs a new one, parked in the same column.
      const column = this.panel.viewColumn;
      this.disposePanel();
      this.create(roots, column ?? vscode.ViewColumn.Beside);
    } else {
      this.panel.reveal(undefined, true);
    }

    this.target = open;
    this.panel!.title = path.basename(open.uri.fsPath);
    this.panel!.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'tab-icon.svg');

    const webview = this.panel!.webview;
    const message: Extract<ToPdfPanel, { type: 'open' }> = {
      type: 'open',
      url: webview.asWebviewUri(open.uri).toString(),
      name: path.basename(open.uri.fsPath),
      page: open.page,
      search: open.search,
      pos: open.pos,
      lang: vscode.env.language.toLowerCase().startsWith('zh') ? 'zh' : 'en',
      assets: {
        worker: webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pdf', 'pdf.worker.min.mjs')).toString(),
        cmaps: `${webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pdf', 'cmaps')).toString()}/`,
        fonts: `${webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pdf', 'standard_fonts')).toString()}/`,
      },
      // Only the first message needs the 1.3 MB worker; the panel keeps it.
      workerSource: this.workerSent ? undefined : this.workerSource(),
    };
    if (this.ready) {
      this.workerSent ||= !!message.workerSource;
      this.post(message);
    } else {
      this.pending = message;
    }
  }

  private create(roots: vscode.Uri[], column: vscode.ViewColumn) {
    const panel = vscode.window.createWebviewPanel(
      'marklane.pdf',
      'PDF',
      // Clicking a chip should fill the reader, not move the caret off the diagram.
      { viewColumn: column, preserveFocus: true },
      {
        enableScripts: true,
        // A reader that forgets the page it was on is worse than no reader.
        retainContextWhenHidden: true,
        localResourceRoots: dedupe(roots),
      },
    );
    this.panel = panel;
    this.roots = roots;
    this.ready = false;
    this.workerSent = false;
    this.pending = undefined;
    panel.webview.html = this.html(panel.webview);
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
        this.roots = [];
        this.ready = false;
        this.workerSent = false;
        this.pending = undefined;
        this.target = undefined;
      }
    });
    panel.webview.onDidReceiveMessage((m: FromPdfPanel) => void this.onMessage(m));
  }

  private async onMessage(m: FromPdfPanel) {
    if (m.type === 'ready') {
      this.ready = true;
      if (this.pending) {
        this.workerSent ||= !!this.pending.workerSource;
        this.post(this.pending);
      }
      this.pending = undefined;
      return;
    }
    if (m.type === 'external') {
      const uri = this.target?.uri;
      if (!uri) return;
      const frag = pdfFragment(this.target ?? {});
      await vscode.env.openExternal(frag ? uri.with({ fragment: frag }) : uri);
      return;
    }
    if (m.type === 'needBytes') {
      const uri = this.target?.uri;
      if (!uri) return;
      try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        this.post({ type: 'bytes', data: Buffer.from(bytes).toString('base64') });
      } catch (err) {
        this.post({ type: 'bytes', data: '', error: String(err) });
      }
    }
  }

  private post(m: ToPdfPanel) {
    void this.panel?.webview.postMessage(m);
  }

  /** The worker file, read once and kept; the panel cannot load it across origins. */
  private workerCache: string | undefined;
  private workerSource(): string | undefined {
    if (this.workerCache !== undefined) return this.workerCache || undefined;
    try {
      const file = path.join(this.context.extensionUri.fsPath, 'dist', 'pdf', 'pdf.worker.min.mjs');
      this.workerCache = fs.readFileSync(file, 'utf8');
      return this.workerCache;
    } catch {
      // Packaging without the worker still works if the panel can fetch it.
      this.workerCache = '';
      return undefined;
    }
  }

  private html(webview: vscode.Webview): string {
    const media = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', f));
    const nonce = [...Array(32)].map(() => Math.random().toString(36)[2]).join('');
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data: blob:`,
      `script-src 'nonce-${nonce}' ${webview.cspSource}`,
      // The worker is built from a blob so PDF.js can load it from the same
      // origin as the panel; the CSP has to allow both the blob and its fetch.
      `worker-src ${webview.cspSource} blob:`,
      `connect-src ${webview.cspSource} blob: data:`,
    ].join('; ');
    const dark = isDark(vscode.window.activeColorTheme);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${media('pdfviewer.css')}">
<title>PDF</title>
</head>
<body class="${dark ? 'vscode-dark' : 'vscode-light'}">
<div id="app"></div>
<script type="module" nonce="${nonce}" src="${media('pdfviewer.js')}"></script>
</body>
</html>`;
  }

  private disposePanel() {
    const panel = this.panel;
    this.panel = undefined;
    panel?.dispose();
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.disposePanel();
  }
}

function isDark(theme: vscode.ColorTheme): boolean {
  return theme.kind === vscode.ColorThemeKind.Dark || theme.kind === vscode.ColorThemeKind.HighContrast;
}

/** Is `child` the same folder as `root`, or below it? */
function contains(root: vscode.Uri, child: vscode.Uri): boolean {
  const rel = path.relative(root.fsPath, child.fsPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function dedupe(uris: vscode.Uri[]): vscode.Uri[] {
  const seen = new Set<string>();
  return uris.filter(u => {
    const key = u.toString();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
