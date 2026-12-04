/**
 * Marklane's PDF reader.
 *
 * It lives in a webview panel of its own, opened in the column beside the
 * diagram, so a provenance chip can put the *line* it quotes under the reader's
 * eye instead of merely the page: PDF.js exposes the position of every text
 * item, so `#search=` becomes a scroll and a highlight, and `#pos=` a scroll
 * inside the page. No other PDF extension is involved, and none is required.
 */

import { getDocument, GlobalWorkerOptions, Util } from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { findPhrase, indexPage, type TextItemLike } from '../shared/pdfSearch';
import type { ToPdfPanel } from '../shared/pdfProtocol';

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void };

const vscode = acquireVsCodeApi();
const post = (m: unknown) => vscode.postMessage(m);

const ZOOM_MIN = 0.35;
const ZOOM_MAX = 4;
const PAGE_GAP = 14;
const SIDE_PAD = 28;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PageView {
  num: number;
  el: HTMLDivElement;
  canvas: HTMLCanvasElement;
  /** Page size at scale 1, in PDF points. */
  base: { w: number; h: number };
  page?: PDFPageProxy;
  /** Scale the bitmap in `canvas` was drawn at; 0 means "draw me". */
  paintedAt: number;
  painting: boolean;
  task?: RenderTask;
  /** Highlight rectangles in page space (scale 1). */
  hits: Rect[];
}

const state = {
  doc: undefined as PDFDocumentProxy | undefined,
  url: '',
  name: '',
  pages: [] as PageView[],
  scale: 1,
  fit: true,
  invert: false,
  lang: 'en' as 'en' | 'zh',
  assets: { worker: '', cmaps: '', fonts: '' },
  /** The phrase the reader last asked for, so a zoom can repaint it. */
  hit: undefined as { num: number; phrase: string } | undefined,
};

/* ---------------------------------------------------------------- markup -- */

const root = document.getElementById('app') as HTMLDivElement;
root.innerHTML = `
  <header id="bar">
    <span id="name" title=""></span>
    <span id="spacer"></span>
    <div id="tools">
      <button data-act="prev" class="ico">‹</button>
      <span id="pager"><b id="pageNo">1</b> / <span id="pageTotal">1</span></span>
      <button data-act="next" class="ico">›</button>
      <span class="sep"></span>
      <button data-act="zoomOut" class="ico">−</button>
      <span id="zoom">100%</span>
      <button data-act="zoomIn" class="ico">+</button>
      <button data-act="fit" class="ico">⇔</button>
      <span class="sep"></span>
      <button data-act="invert" class="ico">◐</button>
      <button data-act="external" class="ico">↗</button>
    </div>
  </header>
  <div id="scroller"><div id="pages"></div></div>
  <div id="toast" role="status"></div>
`;

const bar = document.getElementById('bar') as HTMLElement;
const nameEl = document.getElementById('name') as HTMLElement;
const scroller = document.getElementById('scroller') as HTMLElement;
const pagesEl = document.getElementById('pages') as HTMLElement;
const pageNoEl = document.getElementById('pageNo') as HTMLElement;
const pageTotalEl = document.getElementById('pageTotal') as HTMLElement;
const zoomEl = document.getElementById('zoom') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLElement;

const STRINGS = {
  en: {
    prev: 'Previous page',
    next: 'Next page',
    fit: 'Fit width',
    actual: 'Actual size',
    invert: 'Invert colours',
    external: 'Open in the editor',
    notFound: (n: number) => `Phrase not found — stopped at page ${n}. A scanned page needs &pos= instead.`,
    foundElsewhere: (found: number, asked: number) => `Found on page ${found}, not ${asked}.`,
    failed: (why: string) => `Cannot open this PDF: ${why}`,
    loading: 'Loading PDF…',
  },
  zh: {
    prev: '上一页',
    next: '下一页',
    fit: '适合宽度',
    actual: '实际大小',
    invert: '反色',
    external: '用编辑器打开',
    notFound: (n: number) => `没找到这句话，已停在 P.${n}。扫描版请改用 &pos=。`,
    foundElsewhere: (found: number, asked: number) => `这句话在第 ${found} 页，不是链接里写的 P.${asked}。`,
    failed: (why: string) => `打不开这个 PDF：${why}`,
    loading: '正在加载 PDF…',
  },
};

const t = () => STRINGS[state.lang] ?? STRINGS.en;

function localize() {
  const s = t();
  const title = (act: string, key: 'prev' | 'next' | 'fit' | 'actual' | 'invert' | 'external') => {
    const el = bar.querySelector(`[data-act="${act}"]`);
    if (el) el.setAttribute('title', s[key]);
  };
  title('prev', 'prev');
  title('next', 'next');
  title('fit', state.fit ? 'actual' : 'fit');
  title('invert', 'invert');
  title('external', 'external');
  (bar.querySelector('[data-act="fit"]') as HTMLElement).classList.toggle('on', state.fit);
  (bar.querySelector('[data-act="invert"]') as HTMLElement).classList.toggle('on', state.invert);
}

let toastTimer = 0;
function toast(message: string, ms = 3200) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), ms);
}

/* --------------------------------------------------------------- loading -- */

/** PDF.js wants a worker URL it can construct from; a blob keeps it same-origin. */
async function prepareWorker(url: string, source?: string): Promise<void> {
  if (GlobalWorkerOptions.workerSrc) return;
  let text = source;
  if (!text) {
    try {
      text = await (await fetch(url)).text();
    } catch {
      GlobalWorkerOptions.workerSrc = url;
      return;
    }
  }
  GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
}

async function loadDocument(url: string): Promise<PDFDocumentProxy> {
  const opts = {
    url,
    cMapUrl: state.assets.cmaps,
    cMapPacked: true,
    standardFontDataUrl: state.assets.fonts,
    // The webview's CSP has no `unsafe-eval`; PDF.js only needs eval for a few
    // exotic font programs, and falls back to a slower path without it.
    isEvalSupported: false,
    useSystemFonts: true,
  };
  try {
    return await getDocument(opts).promise;
  } catch (err) {
    // A host that blocks cross-origin fetches still lets the extension read the
    // file, so ask for the bytes and parse them here.
    post({ type: 'needBytes' });
    const data = await waitForBytes();
    if (!data) throw err;
    return await getDocument({ ...opts, url: undefined, data }).promise;
  }
}

let byteWaiter: ((data: Uint8Array | null) => void) | undefined;
function waitForBytes(): Promise<Uint8Array | null> {
  return new Promise(resolve => {
    byteWaiter = resolve;
    window.setTimeout(() => {
      if (byteWaiter === resolve) {
        byteWaiter = undefined;
        resolve(null);
      }
    }, 20000);
  });
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ---------------------------------------------------------------- layout -- */

function makePage(num: number, base: { w: number; h: number }): PageView {
  const el = document.createElement('div');
  el.className = 'page';
  el.dataset.page = String(num);
  const canvas = document.createElement('canvas');
  el.append(canvas);
  pagesEl.append(el);
  return { num, el, canvas, base, paintedAt: 0, painting: false, hits: [] };
}

function applyScale(scale: number) {
  state.scale = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, scale));
  for (const p of state.pages) {
    p.el.style.width = `${Math.round(p.base.w * state.scale)}px`;
    p.el.style.height = `${Math.round(p.base.h * state.scale)}px`;
    paintHighlights(p);
  }
  zoomEl.textContent = `${Math.round(state.scale * 100)}%`;
  repaintVisible();
}

/** Redraw the pages on screen after a zoom; the rest keep their stretched bitmap. */
function repaintVisible() {
  const top = scroller.scrollTop - 700;
  const bottom = scroller.scrollTop + scroller.clientHeight + 700;
  for (const p of state.pages) {
    const y = p.el.offsetTop;
    if (y + p.el.offsetHeight < top || y > bottom) continue;
    void paint(p, true);
  }
}

function fitScale(): number {
  const widest = state.pages.reduce((w, p) => Math.max(w, p.base.w), 0) || 612;
  return Math.max(ZOOM_MIN, (scroller.clientWidth - SIDE_PAD * 2) / widest);
}

/** Page number at the reading line (40% down the viewport). */
function currentPage(): number {
  const line = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.4;
  let best = 1;
  for (const p of state.pages) {
    if (p.el.getBoundingClientRect().top <= line) best = p.num;
    else break;
  }
  return best;
}

function updatePager() {
  const n = currentPage();
  if (pageNoEl.textContent !== String(n)) pageNoEl.textContent = String(n);
}

/* --------------------------------------------------------------- render -- */

async function paint(p: PageView, force = false) {
  if (!p.page || p.painting) return;
  if (!force && p.paintedAt === state.scale) return;
  p.painting = true;
  const scale = state.scale;
  try {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = p.page.getViewport({ scale: scale * dpr });
    p.canvas.width = Math.max(1, Math.floor(viewport.width));
    p.canvas.height = Math.max(1, Math.floor(viewport.height));
    p.canvas.style.width = '100%';
    p.canvas.style.height = '100%';
    const ctx = p.canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    p.task = p.page.render({ canvasContext: ctx, viewport } as never);
    await p.task.promise;
    p.paintedAt = scale;
  } catch (err) {
    if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
      console.warn('marklane: page render failed', p.num, err);
    }
  } finally {
    p.painting = false;
    p.task = undefined;
    // A zoom landed while this page was being drawn: draw it again, but only if
    // it is still on screen.
    if (p.paintedAt !== state.scale) {
      const y = p.el.offsetTop;
      if (y < scroller.scrollTop + scroller.clientHeight + 700 && y + p.el.offsetHeight > scroller.scrollTop - 700) {
        window.setTimeout(() => void paint(p, true), 16);
      }
    }
  }
}

const observer = new IntersectionObserver(
  entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const p = state.pages[Number((e.target as HTMLElement).dataset.page) - 1];
      if (p) void paint(p);
    }
  },
  { root: scroller, rootMargin: '700px 0px' },
);

/* ------------------------------------------------------------ highlights -- */

/** Turn a phrase into page-space rectangles, using the text layer PDF.js hands us. */
async function rectsFor(p: PageView, phrase: string): Promise<Rect[]> {
  if (!p.page) return [];
  const content = await p.page.getTextContent();
  // `items` mixes text runs with marked-content markers; only the former carry a string.
  const items = content.items.filter(i => 'str' in i) as unknown as TextItemLike[];
  const hit = findPhrase(indexPage(items), phrase);
  if (!hit) return [];
  const viewport = p.page.getViewport({ scale: 1 });
  // PDF.js reports a whole line as one run, so the phrase has to be placed
  // inside it by character count before it can be underlined.
  const boxes = items.map(item => {
    const m = Util.transform(viewport.transform, item.transform);
    const h = Math.hypot(m[2], m[3]);
    return { x: m[4], y: m[5] - h, w: Math.max(item.width, h * 0.4), h };
  });
  const out: Rect[] = [];
  for (const span of hit.spans) {
    const box = boxes[span.item];
    if (!box) continue;
    const len = Math.max(1, span.length);
    const x0 = box.w * (span.from / len);
    const x1 = box.w * ((span.to + 1) / len);
    out.push({ x: box.x + x0, y: box.y + box.h * 0.06, w: Math.max(2, x1 - x0), h: box.h * 0.9 });
  }
  return out;
}

function paintHighlights(p: PageView) {
  for (const old of [...p.el.querySelectorAll('.hl')]) old.remove();
  for (const r of p.hits) {
    const d = document.createElement('div');
    d.className = 'hl';
    d.style.left = `${r.x * state.scale}px`;
    d.style.top = `${r.y * state.scale}px`;
    d.style.width = `${r.w * state.scale}px`;
    d.style.height = `${r.h * state.scale}px`;
    p.el.append(d);
  }
}

function flash(p: PageView) {
  p.el.classList.remove('flash');
  void p.el.offsetWidth;
  p.el.classList.add('flash');
  window.setTimeout(() => p.el.classList.remove('flash'), 1400);
}

/* -------------------------------------------------------------- navigate -- */

function scrollToPage(num: number, offset = 0) {
  const p = state.pages[num - 1];
  if (!p) return;
  scroller.scrollTop = Math.max(0, p.el.offsetTop - PAGE_GAP + offset);
  updatePager();
}

async function reveal(target: { page?: number; search?: string; pos?: number }) {
  if (!state.pages.length) return;
  const total = state.pages.length;
  let num = Math.max(1, Math.min(total, target.page ?? 1));

  if (target.search) {
    // The page in the link is a human's guess and is often off by one, so the
    // requested page and the one after it come first, then the rest of the paper.
    const order = [num, num + 1, ...state.pages.map(p => p.num)].filter(
      (n, i, all) => n >= 1 && n <= total && all.indexOf(n) === i,
    );
    for (const n of order.slice(0, 80)) {
      const p = state.pages[n - 1];
      const rects = await rectsFor(p, target.search);
      if (!rects.length) continue;
      num = n;
      p.hits = rects;
      await paint(p);
      paintHighlights(p);
      const first = rects[0];
      scroller.scrollTop = Math.max(0, p.el.offsetTop + first.y * state.scale - scroller.clientHeight * 0.3 - first.h * state.scale);
      updatePager();
      flash(p);
      state.hit = { num, phrase: target.search };
      const asked = target.page ?? num;
      if (num !== asked) toast(t().foundElsewhere(num, asked));
      return;
    }
    // Not found: still land on the page the Markdown pointed at.
    clearHighlights();
    state.hit = undefined;
    scrollToPage(num);
    const p = state.pages[num - 1];
    await paint(p);
    flash(p);
    toast(t().notFound(num), 5000);
    return;
  }

  clearHighlights();
  state.hit = undefined;
  if (target.pos !== undefined) {
    const p = state.pages[num - 1];
    scroller.scrollTop = Math.max(0, p.el.offsetTop + p.base.h * state.scale * (target.pos / 100) - scroller.clientHeight * 0.4);
    updatePager();
  } else {
    scrollToPage(num);
  }
  const p = state.pages[num - 1];
  await paint(p);
  flash(p);
}

function clearHighlights() {
  for (const p of state.pages) {
    p.hits = [];
    for (const old of [...p.el.querySelectorAll('.hl')]) old.remove();
  }
}

/* ------------------------------------------------------------------ open -- */

let openSeq = 0;

async function open(m: Extract<ToPdfPanel, { type: 'open' }>) {
  const seq = ++openSeq;
  state.lang = m.lang;
  state.assets = m.assets;
  localize();

  if (state.url !== m.url) {
    nameEl.textContent = m.name;
    nameEl.title = m.name;
    toast(t().loading);
    await prepareWorker(m.assets.worker, m.workerSource);
    let doc: PDFDocumentProxy;
    try {
      doc = await loadDocument(m.url);
    } catch (err) {
      toast(t().failed(String((err as Error)?.message ?? err)), 8000);
      return;
    }
    if (seq !== openSeq) {
      void doc.destroy();
      return;
    }
    if (state.doc) void state.doc.destroy();
    state.doc = doc;
    state.url = m.url;

    pagesEl.textContent = '';
    observer.disconnect();
    state.pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const view = makePage(n, { w: vp.width, h: vp.height });
      view.page = page;
      state.pages.push(view);
      observer.observe(view.el);
    }
    pageTotalEl.textContent = String(doc.numPages);
    state.fit = true;
    applyScale(fitScale());
    localize();
    toastEl.classList.remove('show');
  } else {
    nameEl.textContent = m.name;
  }

  if (seq !== openSeq) return;
  await reveal(m);
  // The first paint settles the heights; the pager reads them once more.
  requestAnimationFrame(updatePager);
}

/* ------------------------------------------------------------------- ui -- */

bar.addEventListener('click', e => {
  const btn = (e.target as HTMLElement).closest('button');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'prev') scrollToPage(Math.max(1, currentPage() - 1));
  else if (act === 'next') {
    const p = state.pages[currentPage() - 1];
    // Jump past the page top if we are still near it, like a paper reader.
    const atTop = p && scroller.scrollTop <= p.el.offsetTop + 4;
    scrollToPage(Math.min(state.pages.length, currentPage() + (atTop ? 1 : 0)));
  } else if (act === 'zoomIn' || act === 'zoomOut') {
    state.fit = false;
    const anchor = readingAnchor();
    applyScale(state.scale * (act === 'zoomIn' ? 1.15 : 1 / 1.15));
    restoreAnchor(anchor);
    localize();
  } else if (act === 'fit') {
    state.fit = !state.fit;
    const anchor = readingAnchor();
    applyScale(state.fit ? fitScale() : 1);
    restoreAnchor(anchor);
    localize();
  } else if (act === 'invert') {
    state.invert = !state.invert;
    document.body.classList.toggle('invert', state.invert);
    localize();
  } else if (act === 'external') {
    post({ type: 'external', url: state.url });
  }
});

function readingAnchor(): { num: number; ratio: number } | null {
  if (!state.pages.length) return null;
  const num = currentPage();
  const p = state.pages[num - 1];
  const ratio = (scroller.scrollTop - p.el.offsetTop) / Math.max(1, p.el.offsetHeight);
  return { num, ratio };
}

function restoreAnchor(a: { num: number; ratio: number } | null) {
  if (!a) return;
  const p = state.pages[a.num - 1];
  if (p) scroller.scrollTop = p.el.offsetTop + p.el.offsetHeight * a.ratio;
}

scroller.addEventListener('scroll', () => {
  if (scroller.dataset.raf) return;
  scroller.dataset.raf = '1';
  requestAnimationFrame(() => {
    delete scroller.dataset.raf;
    updatePager();
  });
});

window.addEventListener('resize', () => {
  if (!state.fit) return;
  const anchor = readingAnchor();
  applyScale(fitScale());
  restoreAnchor(anchor);
});

scroller.addEventListener(
  'wheel',
  e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const anchor = readingAnchor();
    state.fit = false;
    applyScale(state.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    restoreAnchor(anchor);
    localize();
  },
  { passive: false },
);

window.addEventListener('message', e => {
  const m = e.data as ToPdfPanel | { type: 'bytes'; data: string };
  if (m?.type === 'open') void open(m);
  else if (m?.type === 'bytes') {
    const wait = byteWaiter;
    byteWaiter = undefined;
    wait?.(m.data ? base64ToBytes(m.data) : null);
  } else if (m?.type === 'theme') {
    document.body.classList.toggle('vscode-dark', !!m.dark);
    document.body.classList.toggle('vscode-light', !m.dark);
  }
});

post({ type: 'ready' });
