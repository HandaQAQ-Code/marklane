/** Pure helpers behind the reference completion (kept free of `vscode` so they can be tested). */

const TRIGGER = /[（(]\s*(针对|解决|验证|对应|回应|->|→)\s*[：:]\s*`?([^`）)]*)$/;
const ANCHOR = /\*\*(?=\S)([^*\n]{1,60}?)(?<=\S)\*\*(?!\*)/g;

export interface ReferenceContext {
  /** What has been typed of the anchor after the colon (and optional backtick). */
  partial: string;
  /** Offset in the line where the replaced text starts (includes an opening backtick). */
  start: number;
  /** What closes the reference: `）` for a full-width opening parenthesis, else `)`. */
  close: string;
}

/** Whether the caret sits after `（针对：` / `（解决：` / `（验证：` / `（对应：` and what follows it. */
export function referenceContext(before: string): ReferenceContext | null {
  const m = TRIGGER.exec(before);
  if (!m) return null;
  const partial = m[2];
  let start = m.index + m[0].length - partial.length;
  if (before[start - 1] === '`') start--;
  return { partial, start, close: before[m.index] === '（' ? '）' : ')' };
}

/** Every **bold** phrase in a document, in order, without duplicates. */
export function anchorsOfText(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.matchAll(ANCHOR)) {
    const a = m[1].trim();
    if (!a || seen.has(a)) continue;
    seen.add(a);
    out.push(a);
  }
  return out;
}

/** `问题 P1` / `子问题 P1.2` / `方案 S1` at the start of a heading or list item, in order. */
export function numberedAnchorsOfText(text: string): string[] {
  const re = /^[ \t]*(?:[-*+][ \t]+|\d+\.[ \t]+|#{1,6}[ \t]+)?((?:子)?(?:问题|方案|结果)\s*[A-Za-z]\d+(?:[.\-]\d+)*)/gm;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    const a = m[1].trim();
    if (!a || seen.has(a)) continue;
    seen.add(a);
    out.push(a);
  }
  return out;
}
