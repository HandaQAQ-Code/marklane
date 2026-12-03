/**
 * Completion for the natural-language causal references: after `（针对：` / `（解决：` / `（验证：` /
 * `（对应：` / `（回应：`, offer every **bold** anchor and every numbered topic (`问题 P1`, `方案 S1.2`)
 * already defined in the document. Nothing is inserted into the file until the user picks one; the
 * syntax stays ordinary Markdown.
 */
import * as vscode from 'vscode';
import { anchorsOfText, numberedAnchorsOfText, referenceContext } from './shared/reference';

export function registerReferenceCompletion(context: vscode.ExtensionContext) {
  const provider = vscode.languages.registerCompletionItemProvider(
    { language: 'markdown' },
    {
      provideCompletionItems(document, position) {
        const before = document.lineAt(position.line).text.slice(0, position.character);
        const ctx = referenceContext(before);
        if (!ctx) return undefined;
        const range = new vscode.Range(position.line, ctx.start, position.line, position.character);
        const q = ctx.partial.trim().toLowerCase();
        const text = document.getText();
        const anchors = [...new Set([...anchorsOfText(text), ...numberedAnchorsOfText(text)])];
        const items = anchors
          .filter(a => !q || a.toLowerCase().includes(q))
          .sort((a, b) => Number(b.toLowerCase().startsWith(q)) - Number(a.toLowerCase().startsWith(q)))
          .slice(0, 60)
          .map(a => {
            const item = new vscode.CompletionItem(a, vscode.CompletionItemKind.Reference);
            item.insertText = `\`${a}\`${ctx.close}`;
            item.range = range;
            item.detail = 'Marklane anchor';
            item.documentation = new vscode.MarkdownString(`引用 **${a}**：逻辑视图里会生成一条指向本节点的跨泳道因果连线。`);
            return item;
          });
        return items.length ? items : undefined;
      },
    },
    '：',
    ':',
  );
  context.subscriptions.push(provider);
}
