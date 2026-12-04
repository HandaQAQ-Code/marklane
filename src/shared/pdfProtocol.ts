/**
 * Messages between the extension and the Marklane PDF panel.
 *
 * The panel exists so a provenance link can land on the line it quotes rather
 * than on the page it quotes from: the extension hands over a webview URL and
 * the page / phrase / position written in the Markdown, and the panel does the
 * scrolling and the highlight itself.
 */

/** Where the extension keeps the reader's own files. */
export interface PdfAssets {
  /** `pdf.worker.min.mjs`, copied out of pdfjs-dist at build time. */
  worker: string;
  /** Folder of packed CMaps, needed by PDFs written with a CJK encoding. */
  cmaps: string;
  /** Folder of the standard 14 fonts, for PDFs that do not embed them. */
  fonts: string;
}

export type ToPdfPanel =
  | {
      type: 'open';
      url: string;
      name: string;
      page?: number;
      search?: string;
      pos?: number;
      lang: 'en' | 'zh';
      assets: PdfAssets;
      /**
       * The worker's source, read by the extension. A webview can only construct
       * a worker from its own origin, so the panel wraps this in a blob; handing
       * it over here keeps that independent of whether the panel may fetch.
       */
      workerSource?: string;
    }
  /** The reader could not fetch the file (an odd scheme, a locked-down host): send the bytes. */
  | { type: 'bytes'; data: string; error?: string }
  | { type: 'theme'; dark: boolean };

export type FromPdfPanel =
  | { type: 'ready' }
  | { type: 'needBytes' }
  | { type: 'external'; url: string };
