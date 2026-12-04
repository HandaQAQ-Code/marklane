/**
 * Finding a quoted phrase on a PDF page.
 *
 * The phrase in a provenance link was copied out of the paper by hand, so it
 * rarely survives a naive `indexOf` on the page text: PDF.js splits a sentence
 * into dozens of items, drops or invents spaces, keeps the hyphen of a word
 * broken across two lines, and encodes `ﬁ` as one glyph. The index below folds
 * all of that away, and remembers which item every surviving character came
 * from so the caller can draw the hit.
 */

export interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

export interface PageIndex {
  /** Page text, lower-cased with every space and zero-width character removed. */
  text: string;
  /** The same, with punctuation dropped as well: a second, looser attempt. */
  loose: string;
  /** For each character of `text`, the item it came from. */
  owner: number[];
  /** For each character of `loose`, the item it came from. */
  looseOwner: number[];
  /** For each character of `text`, its index inside that item's own folded text. */
  offset: number[];
  /** For each character of `loose`, the same. */
  looseOffset: number[];
  /** Length of each item's folded text, spaces removed. */
  lengths: number[];
  /** The same, with punctuation removed. */
  looseLengths: number[];
}

/** One item's share of a match, so a hit inside a whole line can be underlined. */
export interface PhraseSpan {
  item: number;
  /** First folded character of the item that matched. */
  from: number;
  /** Last one, inclusive. */
  to: number;
  /** Folded length of the whole item, to turn the range into a width. */
  length: number;
}

export interface PhraseHit {
  /** Index of the first matched character in `text` (or `loose`). */
  from: number;
  to: number;
  /** Items the match covers, in reading order and without repeats. */
  items: number[];
  spans: PhraseSpan[];
  /** True when only the punctuation-insensitive pass matched. */
  loose: boolean;
}

/** Fold ligatures and full-width forms, lower-case, then drop what PDF.js sprinkles in. */
export function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

function isSpace(ch: string): boolean {
  return /\s/.test(ch) || ch === '\u00ad' || ch === '\u200b' || ch === '\ufeff';
}

function isPunctuation(ch: string): boolean {
  return !/[\p{L}\p{N}]/u.test(ch);
}

export function indexPage(items: readonly TextItemLike[]): PageIndex {
  const text: string[] = [];
  const owner: number[] = [];
  const offset: number[] = [];
  const loose: string[] = [];
  const looseOwner: number[] = [];
  const looseOffset: number[] = [];
  const lengths: number[] = [];
  const looseLengths: number[] = [];
  items.forEach((item, i) => {
    lengths[i] = 0;
    looseLengths[i] = 0;
    // `hasEOL` items are pure line breaks; their `str` is empty anyway.
    for (const ch of fold(item.str ?? '')) {
      if (isSpace(ch)) continue;
      text.push(ch);
      owner.push(i);
      offset.push(lengths[i]++);
      if (!isPunctuation(ch)) {
        loose.push(ch);
        looseOwner.push(i);
        looseOffset.push(looseLengths[i]++);
      }
    }
  });
  return { text: text.join(''), loose: loose.join(''), owner, looseOwner, offset, looseOffset, lengths, looseLengths };
}

function compactQuery(phrase: string, dropPunctuation: boolean): string {
  const out: string[] = [];
  for (const ch of fold(phrase)) {
    if (isSpace(ch)) continue;
    if (dropPunctuation && isPunctuation(ch)) continue;
    out.push(ch);
  }
  return out.join('');
}

function hitOf(
  page: PageIndex,
  from: number,
  to: number,
  loose: boolean,
): PhraseHit {
  const owner = loose ? page.looseOwner : page.owner;
  const offset = loose ? page.looseOffset : page.offset;
  const lengths = loose ? page.looseLengths : page.lengths;
  const spans: PhraseSpan[] = [];
  const items: number[] = [];
  for (let i = from; i <= to && i < owner.length; i++) {
    const item = owner[i];
    const at = offset[i];
    const last = spans[spans.length - 1];
    // A phrase that starts mid-line must underline only its own words.
    if (last && last.item === item && at === last.to + 1) last.to = at;
    else spans.push({ item, from: at, to: at, length: Math.max(1, lengths[item]) });
    if (items[items.length - 1] !== item) items.push(item);
  }
  return { from, to, items: [...new Set(items)], spans, loose };
}

/**
 * The match for `phrase` on an indexed page, or `null`. Tries the literal
 * whitespace-free text first, then the punctuation-free one.
 */
export function findPhrase(index: PageIndex, phrase: string): PhraseHit | null {
  const exact = compactQuery(phrase, false);
  if (!exact) return null;
  const at = index.text.indexOf(exact);
  if (at >= 0) return hitOf(index, at, at + exact.length - 1, false);

  const loose = compactQuery(phrase, true);
  if (loose.length >= 3) {
    const there = index.loose.indexOf(loose);
    if (there >= 0) return hitOf(index, there, there + loose.length - 1, true);
  }
  return null;
}
