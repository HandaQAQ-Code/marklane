/**
 * Fenced code blocks inside a topic's note.
 *
 * The Markdown stays as it is: a code block under a topic is part of that topic's note. The map shows
 * the note's code blocks under the topic text, and the note editor uses these helpers to edit them.
 */

export interface CodeBlock {
  /** First word of the info string (```python → "python"); empty when there is none. */
  lang: string;
  /** The code, without the fences and without the fence's own indentation. */
  code: string;
  /** The opening fence as written (```` ``` ```` or `~~~~`), used to close a block that was left open. */
  fence: string;
  /** Spaces before the fence (0–3); the code lines carry them too. */
  indent: number;
  /** The whole info string after the fence, e.g. `python title="a"`. */
  info: string;
  /** Offsets in the note: start of the opening fence line, start and end of the code, end of the closing fence line. */
  start: number;
  from: number;
  to: number;
  end: number;
  closed: boolean;
}

const OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

function infoLang(info: string): string {
  const word = info.trim().split(/\s+/)[0] ?? '';
  return word.replace(/^\{?\.?/, '').replace(/\}$/, '');
}

function stripIndent(line: string, n: number): string {
  let i = 0;
  while (i < n && line[i] === ' ') i++;
  return line.slice(i);
}

/** The fenced code blocks of a note, in order. A block left open runs to the end of the note. */
export function codeBlocks(note: string): CodeBlock[] {
  const out: CodeBlock[] = [];
  let pos = 0;
  let open: { fence: string; indent: number; info: string; lang: string; start: number; from: number; lines: string[] } | null = null;
  for (const line of note.split('\n')) {
    const lineStart = pos;
    pos += line.length + 1;
    if (open) {
      const m = CLOSE_RE.exec(line);
      if (m && m[1][0] === open.fence[0] && m[1].length >= open.fence.length) {
        const to = lineStart > open.from ? lineStart - 1 : open.from;
        out.push({ lang: open.lang, code: open.lines.join('\n'), fence: open.fence, indent: open.indent, info: open.info, start: open.start, from: open.from, to, end: Math.min(pos - 1, note.length), closed: true });
        open = null;
      } else open.lines.push(stripIndent(line, open.indent));
      continue;
    }
    const m = OPEN_RE.exec(line);
    // a backtick fence cannot have backticks in its info string (that is inline code)
    if (m && !(m[2][0] === '`' && m[3].includes('`'))) {
      open = { fence: m[2], indent: m[1].length, info: m[3].trim(), lang: infoLang(m[3]), start: lineStart, from: Math.min(pos, note.length), lines: [] };
    }
  }
  if (open) {
    out.push({ lang: open.lang, code: open.lines.join('\n'), fence: open.fence, indent: open.indent, info: open.info, start: open.start, from: open.from, to: note.length, end: note.length, closed: false });
  }
  return out;
}

/**
 * A fence for `code`: at least `base` (``` by default), longer when the code itself holds a line that
 * would close it.
 */
export function fenceFor(code: string, base = '```'): string {
  const ch = base[0] === '~' ? '~' : '`';
  let len = Math.max(3, base.length);
  for (const line of code.split('\n')) {
    const m = new RegExp(`^ {0,3}(\\${ch}{3,})[ \\t]*$`).exec(line);
    if (m && m[1].length >= len) len = m[1].length + 1;
  }
  return ch.repeat(len);
}

function blockText(code: string, lang: string, info: string, base: string, indent: number): string {
  const pad = ' '.repeat(indent);
  const fence = fenceFor(code, base);
  // the language is the first word of the info string; the rest of it (e.g. title="a") is kept
  const rest = info.replace(/^\S*\s*/, '');
  const head = [lang, rest].filter(Boolean).join(' ');
  const body = code === '' ? '' : code.split('\n').map(l => (l ? pad + l : l)).join('\n') + '\n';
  return `${pad}${fence}${head}\n${body}${pad}${fence}`;
}

/** Replace the code (and language) of the i-th block of a note; the block keeps its fence style and indentation. */
export function replaceBlock(note: string, i: number, code: string, lang: string): string {
  const b = codeBlocks(note)[i];
  if (!b) return appendBlock(note, code, lang);
  return note.slice(0, b.start) + blockText(code, lang, b.info, b.fence, b.indent) + note.slice(b.end);
}

/** Add a code block at the end of a note. */
export function appendBlock(note: string, code: string, lang: string): string {
  const head = note.replace(/\s+$/, '');
  return (head ? head + '\n\n' : '') + blockText(code, lang, '', '```', 0);
}

/** Remove the i-th code block of a note. */
export function removeBlock(note: string, i: number): string {
  const b = codeBlocks(note)[i];
  if (!b) return note;
  return squeeze(note.slice(0, b.start) + note.slice(b.end));
}

/** Collapse runs of blank lines left behind by removed blocks and trim the ends. */
const squeeze = (s: string) => s.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n').replace(/^\s*\n|\s+$/g, '');

/** The note without its code blocks: what the note icon stands for once the code is on the map. */
export function noteProse(note: string): string {
  const blocks = codeBlocks(note);
  if (!blocks.length) return note.trim();
  let out = '';
  let at = 0;
  for (const b of blocks) {
    out += note.slice(at, b.start);
    at = b.end;
  }
  return squeeze(out + note.slice(at));
}

/**
 * Clean up a note when its editor closes: drop code blocks that hold nothing, and close a block that was
 * left open (it would otherwise swallow every topic after it when the Markdown is read again).
 */
export function tidyNote(note: string): string {
  const blocks = codeBlocks(note);
  if (!blocks.length) return note;
  let out = '';
  let at = 0;
  for (const b of blocks) {
    if (b.code.trim()) continue;
    out += note.slice(at, b.start);
    at = b.end;
  }
  out = at ? squeeze(out + note.slice(at)) : note;
  const last = codeBlocks(out).pop();
  if (last && !last.closed) out = out.replace(/\s+$/, '') + '\n' + last.fence;
  return out;
}

/** The language the code blocks in these notes use most (on a tie, the one used later), or ''. */
export function usualLang(notes: Iterable<string | undefined>): string {
  const count = new Map<string, number>();
  let best = '';
  for (const note of notes)
    if (note)
      for (const b of codeBlocks(note)) {
        if (!b.lang) continue;
        const c = (count.get(b.lang) ?? 0) + 1;
        count.set(b.lang, c);
        if (c >= (count.get(best) ?? 0)) best = b.lang;
      }
  return best;
}

/** The block whose code (not its fence lines) contains offset `at`. */
export function blockAt(note: string, at: number): CodeBlock | undefined {
  return codeBlocks(note).find(b => at >= b.from && at <= b.to);
}

/** Indentation unit of some code: the smallest indent it uses (2 to 8 spaces), a tab, or 4 spaces. */
export function indentUnit(code: string): string {
  let min = Infinity;
  for (const line of code.split('\n')) {
    if (!line.trim()) continue;
    if (line[0] === '\t') return '\t';
    const n = /^ */.exec(line)![0].length;
    if (n > 0 && n < min) min = n;
  }
  return min >= 2 && min <= 8 ? ' '.repeat(min) : '    ';
}

export interface Edit {
  text: string;
  start: number;
  end: number;
}

const lineStartOf = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;

/**
 * Tab / Shift+Tab in code. Without a selection Tab inserts spaces up to the next indent stop; with a
 * selection, or with Shift, every touched line is indented or outdented by one unit.
 */
export function indentLines(text: string, start: number, end: number, unit: string, outdent: boolean): Edit {
  if (!outdent && start === end) {
    const col = start - lineStartOf(text, start);
    const pad = unit === '\t' ? '\t' : ' '.repeat(unit.length - (col % unit.length));
    return { text: text.slice(0, start) + pad + text.slice(end), start: start + pad.length, end: start + pad.length };
  }
  const first = lineStartOf(text, start);
  // a selection that ends at the start of a line does not touch that line
  const last = end > start && end === lineStartOf(text, end) ? end - 1 : end;
  const lines = text.slice(first, Math.max(first, last)).split('\n');
  let tail = text.indexOf('\n', last);
  if (tail < 0) tail = text.length;
  const rest = text.slice(first + lines.join('\n').length, tail);
  lines[lines.length - 1] += rest;
  let delta0 = 0;
  let delta = 0;
  const changed = lines.map((line, i) => {
    let d: number;
    let next: string;
    if (outdent) {
      const m = unit === '\t' ? /^\t/.exec(line) ?? /^ {1,4}/.exec(line) : new RegExp(`^ {1,${unit.length}}|^\\t`).exec(line);
      next = m ? line.slice(m[0].length) : line;
      d = next.length - line.length;
    } else if (line.trim()) {
      next = unit + line;
      d = unit.length;
    } else {
      next = line;
      d = 0;
    }
    if (i === 0) delta0 = d;
    delta += d;
    return next;
  });
  const out = text.slice(0, first) + changed.join('\n') + text.slice(tail);
  return {
    text: out,
    start: Math.max(first, start + delta0),
    end: Math.max(first, end + delta),
  };
}

/** Languages where a line ending in `:` opens an indented block. */
const COLON_BLOCKS = /^(python|py|py3|ipython|pytorch|yaml|yml)$/i;

/**
 * Enter in code: a new line with the current line's indentation, one unit deeper after an opening bracket,
 * or after `:` in Python and YAML.
 */
export function newlineIndent(text: string, caret: number, unit: string, lang = ''): string {
  const line = text.slice(lineStartOf(text, caret), caret);
  const ws = /^[ \t]*/.exec(line)![0];
  const deeper = /[{([]\s*$/.test(line) || (COLON_BLOCKS.test(lang) && /:\s*$/.test(line));
  return '\n' + ws + (deeper ? unit : '');
}

/**
 * Typing ``` at the end of a topic's text turns it into a code block (as in Notion / Typora). With a
 * Chinese input method the key gives ··· or ｀｀｀, which count too. Returns the text without the three
 * marks, or null when the text does not end in exactly three of them.
 */
export function fenceTrigger(text: string): string | null {
  const m = /(```|···|｀｀｀)$/.exec(text);
  if (!m) return null;
  const before = text.slice(0, -3);
  // a fourth mark (pasted, say) is not a fence being typed
  if (/[`·｀]$/.test(before)) return null;
  return before.replace(/\s+$/, '');
}
