/**
 * Block Markdown for AI answers: paragraphs, headings, nested lists, quotes, fenced code (highlighted),
 * tables (as plain text) and rules. Inline text goes through renderInline, which escapes HTML first,
 * so markup in an answer is shown as text, never run.
 */
import { escapeHtml, renderInline } from './inline';
import { highlightCode } from './highlight';

const FENCE_RE = /^( *)(`{3,}|~{3,})\s*([\w+#.-]*)/;
const LIST_RE = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE_RE = /^ {0,3}([-*_])( *\1){2,} *$/;

const isBlockStart = (l: string) => FENCE_RE.test(l) || LIST_RE.test(l) || /^ {0,3}(#{1,6}\s|>|\|)/.test(l) || RULE_RE.test(l);

export function renderMarkdown(md: string): string {
  const lines = md.replace(/\r/g, '').replace(/\t/g, '    ').split('\n');
  let html = '';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const [, pad, mark, lang] = fence;
      const close = new RegExp(`^ *\\${mark[0]}{${mark.length},} *$`);
      const code: string[] = [];
      for (i++; i < lines.length && !close.test(lines[i]); i++) code.push(lines[i].replace(new RegExp(`^ {0,${pad.length}}`), ''));
      i++;
      html += `<pre class="md-code"><code>${highlightCode(code.join('\n'), lang)}</code></pre>`;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      html += `<p class="md-h">${renderInline(heading[1])}</p>`;
      i++;
      continue;
    }
    if (RULE_RE.test(line)) {
      html += '<hr>';
      i++;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) quote.push(lines[i++].replace(/^ {0,3}> ?/, ''));
      html += `<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`;
      continue;
    }
    if (/^ {0,3}\|/.test(line)) {
      const table: string[] = [];
      while (i < lines.length && /^ {0,3}\|/.test(lines[i])) table.push(lines[i++].trim());
      html += `<pre class="md-table">${escapeHtml(table.join('\n'))}</pre>`;
      continue;
    }
    const item = LIST_RE.exec(line);
    if (item) {
      const end = listEnd(lines, i, item[1].length);
      html += renderList(lines.slice(i, end));
      i = end;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && (!para.length || !isBlockStart(lines[i]))) para.push(lines[i++].trim());
    html += `<p>${para.map(renderInline).join('<br>')}</p>`;
  }
  return html;
}

/** Where a list that starts at `from` (items indented `base`) ends. */
function listEnd(lines: string[], from: number, base: number): number {
  const ordered = /\d/.test(LIST_RE.exec(lines[from])![2]);
  let i = from + 1;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) {
      // a blank line ends the list unless the list goes on after it
      const next = lines.slice(i + 1).find(x => x.trim());
      if (!next || (/^ */.exec(next)![0].length <= base && !LIST_RE.test(next))) return i;
      continue;
    }
    const ind = /^ */.exec(l)![0].length;
    if (ind > base) continue;
    const m = LIST_RE.exec(l);
    // a different kind of marker (bullet vs number) starts another list
    if (!m || m[1].length !== base || /\d/.test(m[2]) !== ordered) return i;
  }
  return i;
}

function renderList(lines: string[]): string {
  const first = LIST_RE.exec(lines[0])!;
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: string[][] = [];
  for (const l of lines) {
    const m = LIST_RE.exec(l);
    if (m && m[1].length === base) items.push([m[3]]);
    else {
      const strip = base + (items.length ? 2 : 0);
      items[items.length - 1]?.push(l.replace(new RegExp(`^ {0,${strip + (ordered ? 1 : 0)}}`), ''));
    }
  }
  const start = ordered && parseInt(first[2], 10) !== 1 ? ` start="${parseInt(first[2], 10)}"` : '';
  const tag = ordered ? 'ol' : 'ul';
  return `<${tag}${start}>${items.map(it => `<li>${renderMarkdown(it.join('\n'))}</li>`).join('')}</${tag}>`;
}
