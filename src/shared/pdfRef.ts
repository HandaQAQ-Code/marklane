/**
 * PDF provenance links inside a topic.
 *
 * The Markdown stays standard: `[P.4](./paper.pdf#page=4&search=cross-modal%20alignment)`.
 * A text PDF gets a search phrase, a scanned one a vertical position, and the
 * webview turns either into a chip that opens the page.
 */

export interface PdfRef {
  /** The link text as written, e.g. `P.4` or `P.9 · 62%`. */
  label: string;
  /** The whole Markdown link, so the renderer can strip it from the topic. */
  raw: string;
  /** The href as written, fragment included. */
  href: string;
  /** The path part, e.g. `./paper.pdf`. */
  file: string;
  page?: number;
  /** A 4-6 word phrase copied from a text PDF. */
  search?: string;
  /** 0-100: how far down a scanned page the passage sits. */
  pos?: number;
}

const LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+?)\)/g;

/** `./paper.pdf`, `../refs/x.PDF#page=2`: anything whose path ends in .pdf. */
export function isPdfHref(href: string): boolean {
  return /\.pdf$/i.test(href.split(/[?#]/)[0]);
}

function decode(s: string): string {
  const plus = s.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(plus);
  } catch {
    return plus;
  }
}

/** Page, search phrase and position out of a PDF fragment, tolerating common typos. */
export function parsePdfHref(href: string): Pick<PdfRef, 'page' | 'search' | 'pos'> {
  const at = href.indexOf('#');
  if (at < 0) return {};
  // `#page=3"e=word` is a typo for `#page=3&search=word`; treat the quote as a separator.
  const frag = href.slice(at + 1).replace(/["'](?=\w+=)/g, '&');
  const page = /(?:^|&)page=(\d+)/i.exec(frag)?.[1];
  // `quote=` is what several citation tools write, and `text=` what people guess;
  // all of them mean the phrase to look for on the page.
  const search = /(?:^|&)(?:search|quote|text|phrase|q|e)=([^&]*)/i.exec(frag)?.[1];
  const pos = /(?:^|&)pos=(\d+)/i.exec(frag)?.[1];
  const out: Pick<PdfRef, 'page' | 'search' | 'pos'> = {};
  if (page) out.page = Number(page);
  if (search && search.trim()) out.search = decode(search).trim();
  if (pos) out.pos = Math.max(0, Math.min(100, Number(pos)));
  return out;
}

/** The first PDF link in a topic's text, if it has one. */
export function parsePdfRef(text: string): PdfRef | null {
  return parsePdfRefs(text)[0] ?? null;
}

/**
 * Every PDF link in a topic, in the order written: a comparison leaf often cites
 * two or three passages of the same paper, one after the other.
 */
export function parsePdfRefs(text: string): PdfRef[] {
  const out: PdfRef[] = [];
  for (const m of text.matchAll(LINK_RE)) {
    const label = m[1].trim();
    const href = m[2].replace(/^<|>$/g, '');
    if (!isPdfHref(href)) continue;
    out.push({
      label,
      raw: m[0],
      href,
      file: href.split(/[?#]/)[0],
      ...parsePdfHref(href),
    });
  }
  return out;
}

/**
 * Build the fragment handed to `Uri.with({ fragment })`. Keep it raw: VS Code
 * encodes the fragment when it builds the URI, so pre-encoding turns `%20` into
 * `%2520` and the reader searches for the literal `%20`.
 */
export function pdfFragment(ref: Pick<PdfRef, 'page' | 'search' | 'pos'>): string {
  const parts: string[] = [];
  if (ref.page) parts.push(`page=${ref.page}`);
  if (ref.search) parts.push(`search=${ref.search}`);
  else if (ref.pos !== undefined) parts.push(`pos=${ref.pos}`);
  return parts.join('&');
}
