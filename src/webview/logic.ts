/**
 * The three-lane logic reader: a self-contained view drawn over the mind map when the Markdown has
 * the Problem / Solve / Result shape. It owns its DOM, pan / zoom and state; main.ts only tells it
 * which document and theme to show, and forwards keys.
 */
import type { LogicDoc, LogicEdge, LogicNode, LaneKind } from '../shared/swimlane';
import type { LogicNote } from '../shared/protocol';
import { parsePdfRefs, type PdfRef } from '../shared/pdfRef';
import type { Theme } from './themes';
import { escapeHtml, renderInline } from './inline';
import { t } from './i18n';

export interface LogicHost {
  /** Put the Markdown cursor on a source line. */
  reveal(line: number): void;
  /** Open the Markdown source beside the reader. */
  openSource(): void;
  /** Open a provenance link: the PDF, at its page, search phrase or position. */
  openPdf(ref: PdfRef): void;
  /** Keep the reader's annotations beside the document (never inside it). */
  saveNotes(notes: LogicNote[]): void;
}

type Mode = 'ours' | 'baseline';

interface LayoutNode {
  n: LogicNode;
  el: HTMLElement;
  w: number;
  h: number;
  x: number;
  y: number;
  /** Extent of this subtree along the stacking axis. */
  sub: number;
  /** Inner extent of the children block. */
  inner: number;
  absX: number;
  absY: number;
  /** Manual offset from the computed slot: dragging a card moves that card alone. */
  ox: number;
  oy: number;
  /** 1 = children grow right, -1 = children grow left (Solve reads back toward Problem). */
  dir: 1 | -1;
  children: LayoutNode[];
}

const LANE_ORDER: LaneKind[] = ['problem', 'solve', 'result'];
const LANE_NAME: Record<LaneKind, string> = { problem: 'Problem', solve: 'Solve', result: 'Result' };
const LANE_NO: Record<LaneKind, string> = { problem: '01', solve: '02', result: '03' };
const LANE_SUB: Record<LaneKind, string> = { problem: 'logicLaneProblem', solve: 'logicLaneSolve', result: 'logicLaneResult' };

const HEADER_H = 62;
const PAD_X = 24;
const PAD_TOP = 22;
const PAD_BOTTOM = 26;
const MODULE_GAP = 26;
const X_GAP = 40;
const Y_GAP = 12;
const MIN_LANE_W = 400;
/** Collapsed lane height: one parent card, not a strip. */
const BLOCK_H = 58;
/** One card width for every topic; drag a lane edge to change it. */
const CARD_W_DEFAULT = 220;
const CARD_W_MIN = 160;
const CARD_W_MAX = 460;
const CARD_W_KEY = 'marklane.logicCardW';
const LANE_GAP = 76;
/** The This Paper card has its own width; its grip sits on its right edge. */
const ROOT_W_DEFAULT = 220;
const ROOT_W_MIN = 150;
const ROOT_W_MAX = 520;
const ROOT_W_KEY = 'marklane.logicRootW';
const ROOT_GAP = 76;
const TEXT_MODE_KEY = 'marklane.logicTextMode';
const MIN_SCALE = 0.08;
const MAX_SCALE = 2.2;

/** Badge glyphs, drawn rather than typed so they do not change with the emoji font. */
const GLYPH = {
  check:
    `<svg class="lg-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.1 6.3l2.4 2.4 5.3-5.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  warn:
    `<svg class="lg-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.1l4.5 7.8H1.5z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>` +
    `<path d="M6 5.1v2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="6" cy="8.5" r=".62" fill="currentColor"/></svg>`,
  book:
    `<svg class="lg-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M1.9 2.5h3.2c.7 0 1.2.6 1.2 1.2v5.6c0-.5-.4-.9-.9-.9H1.9z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>` +
    `<path d="M10.1 2.5H6.9c-.7 0-1.2.6-1.2 1.2v5.6c0-.5.4-.9.9-.9h3.5z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>`,
  shield:
    `<svg class="lg-ico" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.7l3.7 1.4v2.9c0 2-1.6 3.6-3.7 4.2-2.1-.6-3.7-2.2-3.7-4.2V3.1z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>` +
    `<path d="M4.2 6l1.3 1.3 2.3-2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

export class LogicView {
  private readonly top: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly world: HTMLElement;
  private readonly lanesEl: HTMLElement;
  private readonly nodesEl: HTMLElement;
  private readonly edgesEl: SVGSVGElement;
  private readonly countEl: HTMLElement;
  private readonly check: HTMLInputElement;
  private readonly marqueeEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private toastTimer = 0;
  private readonly noteUi: HTMLElement;
  private readonly noteAdd: HTMLButtonElement;
  private readonly notePop: HTMLElement;
  private readonly noteQuote: HTMLElement;
  private readonly noteText: HTMLTextAreaElement;
  private readonly noteDel: HTMLButtonElement;

  private doc: LogicDoc | null = null;
  private th: Theme | null = null;
  private mode: Mode = 'ours';
  private showBaseline = true;
  private collapsedLanes = new Set<LaneKind>();
  private folded = new Set<string>();
  private selected: string | null = null;
  private hover: string | null = null;

  /** Bumped on every toggle, so a hide that is cancelled mid-fade does nothing. */
  private baselineFade = 0;

  /** Notes pinned to stretches of card text, loaded with the document. */
  private notes: LogicNote[] = [];
  /** Box-selected cards; dragging any of them moves the whole set. */
  private readonly picked = new Set<string>();
  /** A marquee drag on the empty canvas, in client coordinates. */
  private marquee: { x1: number; y1: number; x2: number; y2: number; moved: boolean; add: boolean } | null = null;
  /** How many cards so far share a text, so a note can point at one of them. */
  private dupCounts = new Map<string, number>();
  /** The text picked in Edit mode, waiting for the annotation button to be pressed. */
  private pendingSel: { card: string; dup: number; start: number; end: number; text: string; rect: DOMRect } | null = null;
  /** The note being edited, if the popover is editing rather than adding. */
  private editingNote: string | null = null;

  private view = { x: 0, y: 0, s: 1 };
  private worldW = 0;
  private worldH = 0;
  private docKey = '';
  private shouldFit = true;

  private parents = new Map<string, LogicNode>();
  private edgesByNode = new Map<string, LogicEdge[]>();
  private layoutNodes = new Map<string, LayoutNode>();
  private laneEls = new Map<LaneKind, HTMLElement>();
  private laneX = new Map<LaneKind, number>();
  private laneW = new Map<LaneKind, number>();
  private laneH = new Map<LaneKind, number>();
  private laneColor: Record<LaneKind, string> = { problem: '#b45309', solve: '#1d4ed8', result: '#047857' };
  /** The 待改进 coral, resolved for the SVG marker of an evolution line. */
  private weakColor = '#d97706';
  private cardW = CARD_W_DEFAULT;
  private rootW = ROOT_W_DEFAULT;
  /** select: text cannot be selected, so a drag always pans. edit: text can be selected. */
  private textMode: 'select' | 'edit' = 'select';
  private resizing: { sx: number; start: number; levels: number; target: 'card' | 'root' } | null = null;
  private edgeEls = new Map<string, SVGPathElement>();
  private branchEls = new Map<string, SVGPathElement>();
  /** Provenance links by topic id, rebuilt with the layout. */
  private srcRefs = new Map<string, PdfRef[]>();
  private rootEl: HTMLElement | null = null;
  private rootH = 0;
  private rootY = 0;
  private panning: { sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null;
  /** Cards the reader has dragged away from their computed slot, by topic id. */
  private nodeOffsets = new Map<string, { x: number; y: number }>();
  private dragging: {
    ln: LayoutNode;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    moved: boolean;
    /** Every card that moves with this drag: the picked ones, or just this one. */
    group: { ln: LayoutNode; ox: number; oy: number }[];
  } | null = null;
  /** A drag ends with a click; that click must not also select the topic. */
  private suppressClick = false;

  visible = false;

  constructor(
    private readonly el: HTMLElement,
    private readonly host: LogicHost,
  ) {
    el.innerHTML = `
<div class="lg-top">
  <div class="lg-bar">
    <button type="button" class="lg-tool" data-mode="ours"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2.3l2.1 4.3 4.7.7-3.4 3.3.8 4.7L9 13l-4.2 2.3.8-4.7L2.2 7.3l4.7-.7z"/></svg><span>${escapeHtml(t('logicOurs'))}</span></button>
    <button type="button" class="lg-tool" data-mode="baseline"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5h12v7H3z" stroke-dasharray="2.4 2.2"/></svg><span>${escapeHtml(t('logicBaseline'))}</span></button>
    <span class="lg-bar-sep"></span>
    <label class="lg-tool lg-check" title="${escapeHtml(t('logicShowBaseline'))}">
      <input type="checkbox" checked><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.8 9S4.5 4.6 9 4.6 16.2 9 16.2 9 13.5 13.4 9 13.4 1.8 9 1.8 9z"/><circle cx="9" cy="9" r="2.1"/></svg><span>${escapeHtml(t('logicShowBaseline'))}</span>
    </label>
    <span class="lg-bar-sep"></span>
    <button type="button" class="lg-tool" data-textmode="select"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.8l7.6 6.1-3.3.7 1.6 3.9-1.9.8-1.6-3.9L4 12.9z"/></svg><span><span class="lg-lbl">${escapeHtml(t('logicSelectMode'))}</span><kbd>R</kbd></span></button>
    <button type="button" class="lg-tool" data-textmode="edit"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13.2l.9-3 7.3-7.3 2.9 2.9-7.3 7.3z"/><path d="M10.4 4l2.9 2.9"/></svg><span><span class="lg-lbl">${escapeHtml(t('logicEditMode'))}</span><kbd>E</kbd></span></button>
    <span class="lg-bar-sep"></span>
    <button type="button" class="lg-tool" data-act="fold"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3.6l5 5 5-5"/><path d="M4 14.4l5-5 5 5"/></svg><span>${escapeHtml(t('logicFoldAll'))}</span></button>
    <button type="button" class="lg-tool" data-act="reset"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 9a5.8 5.8 0 1 0 1.7-4.1"/><path d="M3 3.4v3.2h3.2"/></svg><span>${escapeHtml(t('logicReset'))}</span></button>
    <button type="button" class="lg-tool" data-act="source"><svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 2.2h6.5L14 4.7v11.1H5z"/><path d="M11.5 2.2v2.5H14"/><path d="M7 8h5M7 10.5h5M7 13h3"/></svg><span>${escapeHtml(t('markdown'))}</span></button>
    <span class="lg-bar-sep"></span>
    <div class="lg-zoom">
      <button type="button" data-zoom="out" title="${escapeHtml(t('zoomOut'))}">−</button>
      <span class="lg-pct" title="${escapeHtml(t('logicPanHint'))}">100%</span>
      <button type="button" data-zoom="fit" title="${escapeHtml(t('fit'))}">${escapeHtml(t('logicFit'))}</button>
      <button type="button" data-zoom="in" title="${escapeHtml(t('zoomIn'))}">+</button>
    </div>
  </div>
  <span class="lg-count"></span>
</div>
<div class="lg-stage">
  <div class="lg-world">
    <div class="lg-lanes"></div>
    <svg class="lg-edges" xmlns="http://www.w3.org/2000/svg"></svg>
    <div class="lg-nodes"></div>
  </div>
  <div class="lg-marquee" hidden></div>
  <div class="lg-toast" role="status" hidden></div>
</div>
<div class="lg-note-ui">
  <button type="button" class="lg-note-add" hidden></button>
  <div class="lg-note-pop" hidden>
    <div class="lg-note-quote"></div>
    <textarea class="lg-note-text" rows="3" spellcheck="false"></textarea>
    <div class="lg-note-row">
      <button type="button" class="lg-note-del" data-note-act="del" hidden></button>
      <span class="lg-note-gap"></span>
      <button type="button" data-note-act="cancel"></button>
      <button type="button" class="primary" data-note-act="save"></button>
    </div>
  </div>
</div>`;
    this.top = el.querySelector('.lg-top') as HTMLElement;
    this.stage = el.querySelector('.lg-stage') as HTMLElement;
    this.world = el.querySelector('.lg-world') as HTMLElement;
    this.lanesEl = el.querySelector('.lg-lanes') as HTMLElement;
    this.nodesEl = el.querySelector('.lg-nodes') as HTMLElement;
    this.edgesEl = el.querySelector('.lg-edges') as SVGSVGElement;
    this.countEl = el.querySelector('.lg-count') as HTMLElement;
    this.check = el.querySelector('.lg-check input') as HTMLInputElement;
    this.marqueeEl = el.querySelector('.lg-marquee') as HTMLElement;
    this.toastEl = el.querySelector('.lg-toast') as HTMLElement;
    this.noteUi = el.querySelector('.lg-note-ui') as HTMLElement;
    this.noteAdd = el.querySelector('.lg-note-add') as HTMLButtonElement;
    this.notePop = el.querySelector('.lg-note-pop') as HTMLElement;
    this.noteQuote = el.querySelector('.lg-note-quote') as HTMLElement;
    this.noteText = el.querySelector('.lg-note-text') as HTMLTextAreaElement;
    this.noteDel = el.querySelector('.lg-note-del') as HTMLButtonElement;
    try {
      const saved = Number(localStorage.getItem(CARD_W_KEY));
      if (Number.isFinite(saved) && saved >= CARD_W_MIN && saved <= CARD_W_MAX) this.cardW = saved;
      const root = Number(localStorage.getItem(ROOT_W_KEY));
      if (Number.isFinite(root) && root >= ROOT_W_MIN && root <= ROOT_W_MAX) this.rootW = root;
      if (localStorage.getItem(TEXT_MODE_KEY) === 'edit') this.textMode = 'edit';
    } catch {
      /* storage can be unavailable; the defaults are fine */
    }
    this.applyTextMode();
    this.bind();
  }

  // ---------------------------------------------------------------- public API

  show(doc: LogicDoc, th: Theme, notes?: LogicNote[]) {
    if (notes) this.notes = notes;
    const key = `${doc.title}|${doc.lanes.map(l => l.nodes.length).join(',')}|${doc.edges.length}`;
    if (!this.visible || key !== this.docKey) this.shouldFit = true;
    this.docKey = key;
    this.doc = doc;
    this.th = th;
    this.visible = true;
    this.el.classList.add('on');
    this.applyThemeVars(th);
    this.localize();
    this.index();
    if (this.selected && !doc.nodeById.has(this.selected)) this.selected = null;
    this.layout();
    this.refreshTop();
    // The panel can still be zero-sized on the first paint; in that case keep the
    // flag and try once the browser has laid the stage out.
    if (this.shouldFit) {
      this.shouldFit = !this.fit();
      if (this.shouldFit) {
        requestAnimationFrame(() => {
          if (this.shouldFit && this.visible) this.shouldFit = !this.fit();
        });
      }
    }
  }

  hide() {
    this.visible = false;
    this.el.classList.remove('on');
  }

  /** Cursor moved in the Markdown source: light the nearest topic, without pinning it. */
  revealLine(line: number) {
    if (!this.doc) return;
    let best: LogicNode | undefined;
    for (const n of this.doc.nodeById.values()) {
      if (n.line === undefined || n.line > line) continue;
      if (!best || n.line > (best.line ?? -1)) best = n;
    }
    if (!best) return;
    this.spotlight(best.id);
  }

  /**
   * True when the key belongs to a field the user is typing into. The map's own
   * hidden editor counts as nothing: it cannot hold focus while the reader covers
   * it, and treating it as a field would swallow every shortcut.
   */
  private typing(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || !el.tagName || el.id === 'editor') return false;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true;
  }

  /** Esc / zoom keys while the logic view is showing. Returns true when handled. */
  key(e: KeyboardEvent, mod: boolean): boolean {
    if (!this.visible) return false;
    // The annotation popover owns the keyboard while it is open.
    if ((e.target as HTMLElement)?.closest?.('.lg-note-ui')) return false;
    const k = e.key;
    if (k === 'Escape') {
      this.selected = null;
      this.setPicked([]);
      this.spotlight(this.hover);
      return true;
    }
    if (mod && (k === '=' || k === '+')) {
      this.zoomAtCenter(1.2);
      return true;
    }
    if (mod && k === '-') {
      this.zoomAtCenter(1 / 1.2);
      return true;
    }
    if ((mod && k === '0' && !e.shiftKey) || (e.shiftKey && e.code === 'Digit1')) {
      this.fit();
      return true;
    }
    // R reads, E edits. Plain letters, so they work without a modifier; they are
    // only taken while nothing is being typed into. Tab is left alone: it still
    // moves focus between the toolbar buttons.
    if (!mod && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !this.typing(e.target)) {
      const letter = k.toLowerCase();
      if (letter === 'r') {
        this.setMode('read');
        return true;
      }
      if (letter === 'e') {
        this.setMode('edit');
        return true;
      }
    }
    return false;
  }

  /**
   * Switch how text behaves in the reader: `read` pans on drag, `edit` lets the
   * text be selected (and annotated). Used by the toolbar, the shortcuts and the
   * commands; a no-op while the reader is hidden.
   */
  setMode(mode: 'read' | 'edit' | 'toggle') {
    if (!this.visible) return;
    const next = mode === 'toggle' ? (this.textMode === 'edit' ? 'select' : 'edit') : mode === 'edit' ? 'edit' : 'select';
    this.setTextMode(next);
    this.flash(t(next === 'edit' ? 'logicEditModeOn' : 'logicReadModeOn'));
  }

  /** A short word in the middle of the stage, so a shortcut is never silent. */
  private flash(text: string) {
    window.clearTimeout(this.toastTimer);
    this.toastEl.textContent = text;
    this.toastEl.hidden = false;
    this.toastEl.classList.remove('show');
    // Restart the transition: the class has to be absent for one frame.
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('show');
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
      this.toastEl.hidden = true;
    }, 1300);
  }

  // ---------------------------------------------------------------- state

  /** The top bar is built before `init` sets the language; refresh its words on every show. */
  private localize() {
    const set = (sel: string, key: string) => {
      const el = this.top.querySelector<HTMLElement>(sel);
      if (!el) return;
      // A label may carry a shortcut hint next to its words; keep the hint.
      const label = el.querySelector<HTMLElement>('.lg-lbl') ?? (el.matches('span') ? el : el.querySelector<HTMLElement>('span'));
      (label ?? el).textContent = t(key);
    };
    set('[data-mode="ours"]', 'logicOurs');
    set('[data-mode="baseline"]', 'logicBaseline');
    set('.lg-check span', 'logicShowBaseline');
    set('[data-zoom="fit"]', 'logicFit');
    set('[data-act="source"]', 'markdown');
    set('[data-act="reset"]', 'logicReset');
    set('[data-textmode="select"]', 'logicSelectMode');
    set('[data-textmode="edit"]', 'logicEditMode');
    const sel = this.top.querySelector<HTMLElement>('[data-textmode="select"]');
    if (sel) sel.title = t('logicSelectHint');
    const ed = this.top.querySelector<HTMLElement>('[data-textmode="edit"]');
    if (ed) ed.title = t('logicEditHint');
    const fit = this.top.querySelector<HTMLElement>('[data-zoom="fit"]');
    if (fit) fit.title = t('fit');
    const out = this.top.querySelector<HTMLElement>('[data-zoom="out"]');
    if (out) out.title = t('zoomOut');
    const zin = this.top.querySelector<HTMLElement>('[data-zoom="in"]');
    if (zin) zin.title = t('zoomIn');
    const pct = this.top.querySelector<HTMLElement>('.lg-pct');
    if (pct) pct.title = t('logicPanHint');
    this.noteAdd.textContent = t('logicAnnotate');
    this.noteAdd.title = t('logicAnnotateHint');
    this.noteText.placeholder = t('logicNotePlaceholder');
    this.noteDel.textContent = t('logicNoteDelete');
    const cancel = this.notePop.querySelector<HTMLElement>('[data-note-act="cancel"]');
    if (cancel) cancel.textContent = t('logicNoteCancel');
    const save = this.notePop.querySelector<HTMLElement>('[data-note-act="save"]');
    if (save) save.textContent = t('logicNoteSave');
  }

  private index() {
    this.parents.clear();
    this.edgesByNode.clear();
    if (!this.doc) return;
    const walk = (n: LogicNode) => {
      for (const c of n.children) {
        this.parents.set(c.id, n);
        walk(c);
      }
    };
    for (const lane of this.doc.lanes) for (const n of lane.nodes) walk(n);
    for (const e of this.doc.edges) {
      for (const id of [e.from, e.to]) {
        let list = this.edgesByNode.get(id);
        if (!list) this.edgesByNode.set(id, (list = []));
        list.push(e);
      }
    }
  }

  /** Children to draw: mode filters and the Baseline-above-Ours order. Fold is applied by the caller. */
  private childrenOf(n: LogicNode): LogicNode[] {
    let kids = n.children;
    if (this.mode === 'baseline') kids = kids.filter(c => c.role !== 'ours');
    else if (!this.showBaseline) kids = kids.filter(c => c.role !== 'baseline');
    // Baseline above Ours keeps the comparison pair together; a Ref tree hangs at
    // the bottom, where it reads as supporting material rather than a third arm.
    const rank = (c: LogicNode) => (c.role === 'baseline' ? 0 : c.role === 'ours' ? 1 : c.role === 'ref' ? 3 : 2);
    return kids
      .map((c, i) => ({ c, i, r: rank(c) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map(x => x.c);
  }

  private countVisible(n: LogicNode): number {
    let count = 0;
    const walk = (x: LogicNode) => {
      for (const c of this.childrenOf(x)) {
        count++;
        walk(c);
      }
    };
    walk(n);
    return count;
  }

  /** Every node that currently shows children, at any depth: the scope of "fold all". */
  private foldable(): LogicNode[] {
    const out: LogicNode[] = [];
    const walk = (n: LogicNode) => {
      const kids = this.childrenOf(n);
      if (!kids.length) return;
      out.push(n);
      for (const c of kids) walk(c);
    };
    for (const lane of this.doc?.lanes ?? []) for (const n of lane.nodes) walk(n);
    return out;
  }

  /**
   * Levels of a lane's deepest visible branch. Dividing the drag by it keeps the
   * lane edge under the cursor instead of running away from it.
   */
  private laneLevels(kind: LaneKind): number {
    let best = 1;
    const walk = (n: LogicNode): number => {
      const kids = this.folded.has(n.id) ? [] : this.childrenOf(n);
      return kids.length ? 1 + Math.max(...kids.map(walk)) : 1;
    };
    const lane = this.doc?.lanes.find(l => l.kind === kind);
    for (const n of lane?.nodes ?? []) best = Math.max(best, walk(n));
    return best;
  }

  private setCardW(w: number) {
    const next = Math.round(Math.min(CARD_W_MAX, Math.max(CARD_W_MIN, w)));
    if (next === this.cardW) return;
    this.cardW = next;
    this.layout();
  }

  private setRootW(w: number) {
    const next = Math.round(Math.min(ROOT_W_MAX, Math.max(ROOT_W_MIN, w)));
    if (next === this.rootW) return;
    this.rootW = next;
    this.layout();
  }

  private saveWidths() {
    try {
      localStorage.setItem(CARD_W_KEY, String(this.cardW));
      localStorage.setItem(ROOT_W_KEY, String(this.rootW));
    } catch {
      /* ignore */
    }
  }

  /** Select mode also makes a drag on a card pan instead of selecting its text. */
  private setTextMode(mode: 'select' | 'edit') {
    this.closeNoteUi();
    if (mode !== 'edit') window.getSelection()?.removeAllRanges();
    this.textMode = mode;
    this.applyTextMode();
    try {
      localStorage.setItem(TEXT_MODE_KEY, mode);
    } catch {
      /* ignore */
    }
  }

  private applyTextMode() {
    this.el.classList.toggle('text-edit', this.textMode === 'edit');
    this.top.querySelectorAll<HTMLElement>('[data-textmode]').forEach(b => b.classList.toggle('on', b.dataset.textmode === this.textMode));
  }

  /** One click: collapse every branch to its top-level modules, or open them all again. */
  private toggleFoldAll() {
    const nodes = this.foldable();
    const all = nodes.length > 0 && nodes.every(n => this.folded.has(n.id));
    if (all) this.folded.clear();
    else for (const n of nodes) this.folded.add(n.id);
    this.selected = null;
    this.hover = null;
    this.layout();
    this.fit();
  }

  private refreshTop() {
    this.top.querySelectorAll<HTMLElement>('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === this.mode));
    this.check.checked = this.mode === 'ours' && this.showBaseline;
    this.check.disabled = this.mode === 'baseline';
    const checkBtn = this.check.closest<HTMLElement>('.lg-check');
    checkBtn?.classList.toggle('on', this.check.checked);
    checkBtn?.classList.toggle('disabled', this.check.disabled);
    if (!this.doc) return;
    const nodes = this.foldable();
    const allFolded = nodes.length > 0 && nodes.every(n => this.folded.has(n.id));
    const foldBtn = this.top.querySelector<HTMLElement>('[data-act="fold"]');
    if (foldBtn) {
      const label = t(allFolded ? 'logicExpandAll' : 'logicFoldAll');
      const span = foldBtn.querySelector<HTMLElement>('span');
      if (span) span.textContent = label;
      else foldBtn.textContent = label;
      foldBtn.title = label;
      foldBtn.classList.toggle('on', allFolded);
    }
    const edges = this.edgeEls.size;
    const picked = this.picked.size > 1 ? ` · ${t('logicPicked').replace('{0}', String(this.picked.size))}` : '';
    this.countEl.textContent = `${t('logicNodes').replace('{0}', String(this.layoutNodes.size))} · ${t('logicLinks').replace('{0}', String(edges))}${picked}`;
  }

  private applyThemeVars(th: Theme) {
    const s = this.el.style;
    const dark = th.dark;
    s.setProperty('--lg-edge', dark ? '#9aa4b4' : '#94a3b8');
    // References have their own hue: a link is not a branch and not a lane hop.
    s.setProperty('--lg-ref', dark ? '#b4a1ff' : '#7c5cf0');
    s.setProperty('--lg-ref-op', dark ? '0.72' : '0.5');
    s.setProperty('--lg-accent', dark ? '#7fb2ff' : '#2563eb');
    s.setProperty('--lg-accent-soft', dark ? 'rgba(127,178,255,.28)' : 'rgba(37,99,235,.18)');
    s.setProperty('--lg-problem', dark ? '#fbbf24' : '#b45309');
    s.setProperty('--lg-problem-soft', dark ? 'rgba(251,191,36,.16)' : '#fffbeb');
    s.setProperty('--lg-solve', dark ? '#93c5fd' : '#1d4ed8');
    s.setProperty('--lg-solve-soft', dark ? 'rgba(147,197,253,.16)' : '#eff6ff');
    s.setProperty('--lg-result', dark ? '#6ee7b7' : '#047857');
    s.setProperty('--lg-result-soft', dark ? 'rgba(110,231,183,.16)' : '#ecfdf5');
    // Three rungs of luminance: page < lane < card. In dark mode the old card was
    // darker than its lane, so cards read as holes instead of objects.
    s.setProperty('--lg-lane', dark ? '#24272f' : '#f6f7f9');
    s.setProperty('--lg-lane-border', dark ? 'rgba(255,255,255,.13)' : 'rgba(17,24,39,.10)');
    s.setProperty('--lg-card', dark ? '#2f343f' : '#ffffff');
    s.setProperty('--lg-border', dark ? 'rgba(255,255,255,.17)' : 'rgba(17,24,39,.12)');
    s.setProperty('--lg-baseline-bg', dark ? '#2b303a' : '#fafbfc');
    s.setProperty('--lg-muted', dark ? '#b8bfcc' : '#5b6472');
    // Baseline diagnosis: kept (green, solid) versus the bottleneck an Ours
    // sibling replaces (coral, dashed). Both are pale fills on the card.
    s.setProperty('--lg-good', dark ? '#5ddc9a' : '#15803d');
    s.setProperty('--lg-good-soft', dark ? 'rgba(93,220,154,.13)' : '#f1fbf4');
    s.setProperty('--lg-weak', dark ? '#fda06b' : '#c2410c');
    s.setProperty('--lg-weak-soft', dark ? 'rgba(253,160,107,.12)' : '#fff7f2');
    // A Ref tree is literature, not a lane: it gets the reference hue, quieter.
    s.setProperty('--lg-ref-soft', dark ? 'rgba(180,161,255,.10)' : '#f7f4ff');
    s.setProperty('--lg-evidence', dark ? '#8ee6d8' : '#0f766e');
    s.setProperty('--lg-evidence-soft', dark ? 'rgba(142,230,216,.11)' : '#f0fbf9');
    // Annotations read as highlighter, not as another relation colour.
    s.setProperty('--lg-note', dark ? '#f5c76a' : '#b45309');
    s.setProperty('--lg-note-soft', dark ? 'rgba(245,199,106,.18)' : 'rgba(251,191,36,.22)');
    s.setProperty('--lg-note-hover', dark ? 'rgba(245,199,106,.3)' : 'rgba(251,191,36,.36)');
    s.setProperty('--lg-pick-fill', dark ? 'rgba(127,178,255,.10)' : 'rgba(37,99,235,.07)');
    this.weakColor = dark ? '#fda06b' : '#c2410c';
    // The chain arrows are drawn in the colour of the lane they lead into, so
    // the SVG markers need the resolved value rather than the CSS variable.
    this.laneColor = {
      problem: dark ? '#fbbf24' : '#b45309',
      solve: dark ? '#93c5fd' : '#1d4ed8',
      result: dark ? '#6ee7b7' : '#047857',
    };
  }

  // ---------------------------------------------------------------- layout

  private layout() {
    const doc = this.doc;
    if (!doc) return;
    this.layoutNodes.clear();
    this.dupCounts.clear();
    this.edgeEls.clear();
    this.branchEls.clear();
    this.srcRefs.clear();
    this.laneEls.clear();
    this.laneX.clear();
    this.laneW.clear();
    this.laneH.clear();
    this.nodesEl.innerHTML = '';
    this.lanesEl.innerHTML = '';
    this.rootEl = null;

    // Columns hug their own content; only the cards are one shared width.
    const widths = new Map<LaneKind, number>();
    for (const lane of doc.lanes) widths.set(lane.kind, this.collapsedLanes.has(lane.kind) ? this.cardW : this.laneWidth(lane));

    let x = this.rootW + ROOT_GAP;
    for (const lane of doc.lanes) {
      const w = widths.get(lane.kind)!;
      this.laneX.set(lane.kind, x);
      this.laneW.set(lane.kind, w);
      x += w + LANE_GAP;
    }
    this.worldW = Math.max(1, x - LANE_GAP);

    let maxH = 0;
    for (const lane of doc.lanes) {
      const w = widths.get(lane.kind)!;
      const laneEl = this.buildLane(lane.kind, w, this.collapsedLanes.has(lane.kind));
      const bodyH = this.collapsedLanes.has(lane.kind) ? 0 : this.layoutLane(lane);
      const h = this.collapsedLanes.has(lane.kind) ? BLOCK_H : HEADER_H + bodyH + PAD_BOTTOM;
      laneEl.style.height = `${h}px`;
      this.laneH.set(lane.kind, h);
      maxH = Math.max(maxH, h);
    }
    this.worldH = Math.max(1, maxH);
    this.buildRoot(doc.title);
    // The root sits on the header band so the four cards read as one left-to-right
    // sequence; a centred card would make the first hop a long lone curve.
    this.rootY = Math.max(0, (HEADER_H - this.rootH) / 2);
    this.rootEl!.style.transform = `translate(0px,${Math.round(this.rootY)}px)`;
    this.world.style.width = `${this.worldW}px`;
    this.world.style.height = `${this.worldH}px`;
    this.edgesEl.setAttribute('width', String(this.worldW));
    this.edgesEl.setAttribute('height', String(this.worldH));
    this.edgesEl.setAttribute('viewBox', `0 0 ${this.worldW} ${this.worldH}`);
    this.drawEdges();
    for (const id of [...this.picked]) if (!this.layoutNodes.has(id)) this.picked.delete(id);
    this.applySpotlight(this.selected ?? this.hover);
    this.applyView();
    this.refreshTop();
  }

  /** The H1 as the leftmost entry node ("This Paper"), feeding the three lanes. */
  private buildRoot(title: string) {
    const el = document.createElement('div');
    el.className = 'lg-root';
    el.style.width = `${this.rootW}px`;
    el.innerHTML =
      `<span class="lg-root-label">This Paper</span><div class="lg-root-title">${renderInline(title)}</div>` +
      `<div class="lg-grip lg-grip-root" data-grip="root" title="${escapeHtml(t('logicWidthGrip'))}"></div>`;
    this.nodesEl.appendChild(el);
    this.rootEl = el;
    this.rootH = el.offsetHeight;
  }

  /** Where a chain hop meets a lane: the header midline, or the capsule midline. */
  private laneEdgeY(kind: LaneKind): number {
    return this.collapsedLanes.has(kind) ? (this.laneH.get(kind) ?? BLOCK_H) / 2 : HEADER_H / 2;
  }

  /** How wide a lane must be for its deepest branch. */
  private laneWidth(lane: LogicDoc['lanes'][number]): number {
    const extent = (n: LogicNode): number => {
      const kids = this.folded.has(n.id) ? [] : this.childrenOf(n);
      if (!kids.length) return this.cardW;
      return this.cardW + X_GAP + Math.max(...kids.map(extent));
    };
    const deepest = lane.nodes.length ? Math.max(...lane.nodes.map(extent)) : MIN_LANE_W - PAD_X * 2;
    return Math.max(MIN_LANE_W, deepest + PAD_X * 2);
  }

  private buildLane(kind: LaneKind, w: number, collapsed: boolean): HTMLElement {
    const laneEl = document.createElement('div');
    laneEl.className = `lg-lane lane-${kind}${collapsed ? ' collapsed' : ''}`;
    laneEl.dataset.lane = kind;
    laneEl.style.left = `${this.laneX.get(kind)}px`;
    laneEl.style.width = `${w}px`;
    const tag = kind === 'solve' ? `<span class="lg-lane-tag">${escapeHtml(t('logicMainCreative'))}</span>` : '';
    if (collapsed) laneEl.dataset.laneBtn = kind;
    laneEl.innerHTML = collapsed
      ? `<span class="lg-block-no">${LANE_NO[kind]}</span>
         <span class="lg-block-name">${LANE_NAME[kind]}</span>
         <span class="lg-block-count">${this.countVisibleLane(kind)}</span>
         <span class="lg-block-plus">+</span>`
      : `<div class="lg-lane-head" data-lane-toggle="${kind}">
           <span class="lg-lane-no">${LANE_NO[kind]}</span>
           <span class="lg-lane-title"><b>${LANE_NAME[kind]}</b><i>${escapeHtml(t(LANE_SUB[kind]))}</i></span>
           ${tag}
           <span class="lg-lane-count">${this.countVisibleLane(kind)}</span>
           <button type="button" class="lg-lane-btn" data-lane-btn="${kind}" title="${escapeHtml(t('collapse'))}">−</button>
         </div>
         <div class="lg-grip" data-grip="${kind}" title="${escapeHtml(t('logicWidthGrip'))}"></div>`;
    this.lanesEl.appendChild(laneEl);
    this.laneEls.set(kind, laneEl);
    return laneEl;
  }

  private countVisibleLane(kind: LaneKind): number {
    const lane = this.doc?.lanes.find(l => l.kind === kind);
    if (!lane) return 0;
    let count = 0;
    const walk = (n: LogicNode) => {
      count++;
      for (const c of this.childrenOf(n)) walk(c);
    };
    for (const n of lane.nodes) walk(n);
    return count;
  }

  /**
   * Solve grows right-to-left: its modules sit against the lane's right edge and
   * their Baseline / Ours children step left toward Problem, so a method and the
   * problem it answers sit on the same horizontal band.
   */
  private laneIsRtl(lane: LogicDoc['lanes'][number]): boolean {
    if (lane.kind !== 'solve') return false;
    const walk = (n: LogicNode): boolean => (this.folded.has(n.id) ? false : this.childrenOf(n).length > 0);
    return lane.nodes.some(n => walk(n));
  }

  /** Position the lane's trees; returns the height used inside it. */
  private layoutLane(lane: LogicDoc['lanes'][number]): number {
    const roots: LayoutNode[] = [];
    for (const n of lane.nodes) {
      const hidden =
        (this.mode === 'baseline' && n.role === 'ours') || (this.mode === 'ours' && !this.showBaseline && n.role === 'baseline');
      if (!hidden) roots.push(this.buildNode(n));
    }
    for (const r of roots) this.measure(r);
    let y = PAD_TOP;
    const left = this.laneX.get(lane.kind)! + PAD_X;
    const right = this.laneX.get(lane.kind)! + (this.laneW.get(lane.kind) ?? 0) - PAD_X;
    const rtl = this.laneIsRtl(lane);
    for (const r of roots) {
      this.place(r, rtl ? right - r.w : left, HEADER_H + y, rtl ? -1 : 1);
      y += r.sub + MODULE_GAP;
    }
    for (const r of roots) this.paint(r);
    return y;
  }

  /** The badge above a card's text: Baseline diagnosis, Ours variant, Ref, 印证. */
  private chipFor(n: LogicNode): string {
    const badge = (cls: string, icon: string, text: string, tip: string) =>
      `<span class="lg-chip ${cls}" title="${escapeHtml(tip)}">${icon}<span>${escapeHtml(text)}</span></span>`;
    if (n.role === 'baseline') {
      const word = n.statusLabel;
      if (n.status === 'good') return badge('chip-good', GLYPH.check, word || t('logicKept'), `Baseline · ${word ?? t('logicKept')}`);
      if (n.status === 'weak') return badge('chip-weak', GLYPH.warn, word || t('logicWeak'), `Baseline · ${word ?? t('logicWeak')}`);
      // An unrecognised word is not a diagnosis, but it is still what the writer
      // called this leaf, so it stays on the neutral badge.
      const extra = word ?? n.variant;
      return `<span class="lg-chip">Baseline${extra ? ` · ${escapeHtml(extra)}` : ''}</span>`;
    }
    if (n.role === 'ours') return `<span class="lg-chip">Ours${n.variant ? ` · ${escapeHtml(n.variant)}` : ''}</span>`;
    if (n.role === 'ref') return badge('chip-ref', GLYPH.book, n.variant ? `Ref · ${n.variant}` : 'Ref', t('logicRef'));
    if (n.role === 'evidence') return badge('chip-evidence', GLYPH.shield, t('logicEvidence'), t('logicEvidenceHint'));
    return '';
  }

  private buildNode(n: LogicNode, depth = 0): LayoutNode {
    const el = document.createElement('div');
    const kidsAll = this.childrenOf(n);
    const folded = this.folded.has(n.id);
    const kids = folded ? [] : kidsAll;
    const status = n.role === 'baseline' && n.status ? ` status-${n.status}` : '';
    el.className = `lg-node role-${n.role} lane-${n.lane} depth-${Math.min(depth, 3)}${folded ? ' folded' : ''}${status}`;
    el.dataset.id = n.id;
    el.style.width = `${this.cardW}px`;
    const chip = this.chipFor(n);
    const badge = kidsAll.length
      ? `<button type="button" class="lg-fold${folded ? ' collapsed' : ''}" data-fold="${n.id}" title="${escapeHtml(
          folded ? t('expand') : t('collapse'),
        )}">${folded ? String(this.countVisible(n)) : '−'}</button>`
      : '';
    // A provenance leaf renders as a chip: the Markdown keeps the link, the card
    // keeps the page and drops the boilerplate. A comparison often cites two or
    // three passages of the same paper, one `[P.4](…)` after another.
    const pdfs = parsePdfRefs(n.text);
    if (pdfs.length) this.srcRefs.set(n.id, pdfs);
    let body = n.text;
    if (pdfs.length) {
      for (const p of pdfs) body = body.split(p.raw).join('');
      body = body
        .replace(/原文溯源\s*[：:]\s*/g, '')
        .replace(/^[\s|｜/、,，;；]+|[\s|｜/、,，;；]+$/g, '')
        .trim();
    }
    // A note is keyed by what the card says, so it survives re-parsing and a
    // re-layout: the text, its rank among identical cards, and offsets in it.
    const dupe = this.dupCounts.get(body) ?? 0;
    this.dupCounts.set(body, dupe + 1);
    el.dataset.card = body;
    el.dataset.dup = String(dupe);
    if (this.picked.has(n.id)) el.classList.add('picked');
    const src = pdfs.length
      ? `<span class="lg-srcs">${pdfs
          .map(
            (p, i) =>
              `<button type="button" class="lg-src" data-src-node="${n.id}" data-src-idx="${i}" title="${escapeHtml(
                p.search ? `${t('logicOpenPdf')} · ${p.search}` : t('logicOpenPdf'),
              )}">` +
              `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4z" fill="none" stroke="currentColor" stroke-width="1.2"/>` +
              `<path d="M9.5 1.5V5H13" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>` +
              `<span>${escapeHtml(p.label)}</span></button>`,
          )
          .join('')}</span>`
      : '';
    el.innerHTML =
      `${chip}` + `${body ? `<div class="lg-text">${renderInline(body)}</div>` : ''}` + `${src}${badge}`;
    this.nodesEl.appendChild(el);
    this.paintNotes(el);
    const off = this.nodeOffsets.get(n.id);
    const ln: LayoutNode = {
      n,
      el,
      w: el.offsetWidth,
      h: el.offsetHeight,
      x: 0,
      y: 0,
      sub: 0,
      inner: 0,
      absX: 0,
      absY: 0,
      ox: off?.x ?? 0,
      oy: off?.y ?? 0,
      dir: 1,
      children: [],
    };
    ln.children = kids.map(c => this.buildNode(c, depth + 1));
    this.layoutNodes.set(n.id, ln);
    return ln;
  }

  private measure(ln: LayoutNode): number {
    ln.sub = ln.h;
    if (!ln.children.length) {
      ln.inner = 0;
      return ln.sub;
    }
    ln.inner = ln.children.reduce((a, c) => a + this.measure(c), 0) + Y_GAP * (ln.children.length - 1);
    ln.sub = Math.max(ln.h, ln.inner);
    return ln.sub;
  }

  private place(ln: LayoutNode, x: number, top: number, dir: 1 | -1 = 1) {
    ln.dir = dir;
    ln.el.classList.toggle('rtl', dir < 0);
    ln.x = x;
    ln.y = top + (ln.sub - ln.h) / 2;
    ln.absX = x + ln.ox;
    ln.absY = ln.y + ln.oy;
    if (!ln.children.length) return;
    let cy = top + (ln.sub - ln.inner) / 2;
    for (const c of ln.children) {
      // Mirrored lanes fork left: the parent keeps the edge nearest its own lane
      // boundary, so the children line up next to the lane before it.
      const cx = dir > 0 ? x + ln.w + X_GAP : x - X_GAP - c.w;
      this.place(c, cx, cy, dir);
      cy += c.sub + Y_GAP;
    }
  }

  private paint(ln: LayoutNode) {
    this.paintNode(ln);
    for (const c of ln.children) this.paint(c);
  }

  private paintNode(ln: LayoutNode) {
    ln.el.style.transform = `translate(${Math.round(ln.absX)}px,${Math.round(ln.absY)}px)`;
  }

  // ----------------------------------------------------------- annotations

  /**
   * Wrap every note that belongs to this card.
   *
   * The card's text is rebuilt on each layout, so the spans are re-created from
   * the note's offsets; when the text moved (an edit before the quote), the
   * stored string is searched for instead, and a note whose text is gone is
   * simply not drawn.
   */
  private paintNotes(el: HTMLElement) {
    const box = el.querySelector<HTMLElement>('.lg-text');
    if (!box) return;
    for (const old of [...box.querySelectorAll('.lg-note')]) {
      old.replaceWith(document.createTextNode(old.textContent ?? ''));
    }
    box.normalize();
    if (!this.notes.length) return;
    const card = el.dataset.card ?? '';
    const dup = Number(el.dataset.dup ?? '0');
    const full = box.textContent ?? '';
    for (const note of this.notes) {
      if (note.card !== card || note.dup !== dup) continue;
      let start = note.start;
      let end = note.end;
      if (full.slice(start, end) !== note.text) {
        const at = full.indexOf(note.text);
        if (at < 0) continue;
        start = at;
        end = at + note.text.length;
      }
      this.wrapRange(box, start, end, note);
    }
  }

  /** Build a `<span class="lg-note">` around [start, end) of the box's text. */
  private wrapRange(box: HTMLElement, start: number, end: number, note: LogicNote) {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    let pos = 0;
    for (const node of nodes) {
      const len = node.data.length;
      const from = Math.max(start, pos);
      const to = Math.min(end, pos + len);
      pos += len;
      if (from >= to) continue;
      const range = document.createRange();
      range.setStart(node, from - (pos - len));
      range.setEnd(node, to - (pos - len));
      const span = document.createElement('span');
      span.className = 'lg-note';
      span.dataset.noteId = note.id;
      span.title = note.note;
      try {
        range.surroundContents(span);
      } catch {
        /* a range that crosses an element boundary: skip it rather than break the card */
      }
    }
  }

  private repaintNotes() {
    for (const el of this.nodesEl.querySelectorAll<HTMLElement>('.lg-node')) this.paintNotes(el);
  }

  /** Replace the box selection and mirror it on the cards. */
  private setPicked(ids: string[]) {
    this.picked.clear();
    for (const id of ids) this.picked.add(id);
    for (const el of this.nodesEl.querySelectorAll<HTMLElement>('.lg-node')) {
      el.classList.toggle('picked', this.picked.has(el.dataset.id!));
    }
    this.refreshTop();
  }

  /** The `.lg-text` a selection endpoint belongs to, if any. */
  private textBoxOf(node: Node | null): HTMLElement | null {
    if (!node) return null;
    const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
    return el?.closest<HTMLElement>('.lg-text') ?? null;
  }

  /** Remember what is selected in Edit mode and offer to annotate it. */
  private readSelection() {
    if (this.textMode !== 'edit') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      this.closeNoteUi();
      return;
    }
    const range = sel.getRangeAt(0);
    const box = this.textBoxOf(range.startContainer);
    if (!box || box !== this.textBoxOf(range.endContainer)) {
      this.closeNoteUi();
      return;
    }
    const cardEl = box.closest<HTMLElement>('.lg-node');
    const text = range.toString();
    if (!cardEl || !text.trim()) {
      this.closeNoteUi();
      return;
    }
    let start = 0;
    try {
      const pre = document.createRange();
      pre.selectNodeContents(box);
      pre.setEnd(range.startContainer, range.startOffset);
      start = pre.toString().length;
    } catch {
      this.closeNoteUi();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      this.closeNoteUi();
      return;
    }
    this.pendingSel = {
      card: cardEl.dataset.card ?? '',
      dup: Number(cardEl.dataset.dup ?? '0'),
      start,
      end: start + text.length,
      text,
      rect,
    };
    this.openNoteAdd(rect);
  }

  private openNoteAdd(rect: DOMRect) {
    this.noteUi.hidden = false;
    this.notePop.hidden = true;
    this.noteAdd.hidden = false;
    const x = Math.min(Math.max(rect.left + rect.width / 2, 60), window.innerWidth - 60);
    const y = Math.max(rect.top - 10, 96);
    this.noteAdd.style.left = `${x}px`;
    this.noteAdd.style.top = `${y}px`;
  }

  /** The editor popover, positioned under the selection or the note it edits. */
  private openNotePop(rect: DOMRect, note?: LogicNote) {
    this.noteUi.hidden = false;
    this.noteAdd.hidden = true;
    this.notePop.hidden = false;
    const width = Math.min(320, window.innerWidth - 24);
    const x = Math.min(Math.max(rect.left, 12), Math.max(12, window.innerWidth - width - 12));
    const y = Math.max(12, Math.min(rect.bottom + 10, window.innerHeight - 200));
    this.notePop.style.left = `${x}px`;
    this.notePop.style.top = `${y}px`;
    this.notePop.style.width = `${width}px`;
    this.editingNote = note?.id ?? null;
    this.noteDel.hidden = !note;
    this.noteText.value = note?.note ?? '';
    const quote = note?.text ?? this.pendingSel?.text ?? '';
    this.noteQuote.textContent = quote.length > 90 ? `${quote.slice(0, 90)}…` : quote;
    this.noteQuote.title = quote;
    this.noteText.focus();
    this.noteText.setSelectionRange(this.noteText.value.length, this.noteText.value.length);
  }

  private commitNote() {
    const body = this.noteText.value.trim();
    if (!body) {
      if (this.editingNote) this.deleteNote();
      else this.closeNoteUi();
      return;
    }
    if (this.editingNote) {
      const found = this.notes.find(n => n.id === this.editingNote);
      if (found) found.note = body;
    } else if (this.pendingSel) {
      const s = this.pendingSel;
      this.notes.push({
        id: `n${Date.now().toString(36)}-${this.notes.length}`,
        card: s.card,
        dup: s.dup,
        start: s.start,
        end: s.end,
        text: s.text,
        note: body,
      });
    }
    this.host.saveNotes(this.notes);
    this.repaintNotes();
    this.closeNoteUi();
    window.getSelection()?.removeAllRanges();
  }

  private deleteNote() {
    if (!this.editingNote) return;
    this.notes = this.notes.filter(n => n.id !== this.editingNote);
    this.host.saveNotes(this.notes);
    this.repaintNotes();
    this.closeNoteUi();
  }

  private closeNoteUi() {
    this.noteUi.hidden = true;
    this.noteAdd.hidden = true;
    this.notePop.hidden = true;
    this.pendingSel = null;
    this.editingNote = null;
  }

  // --------------------------------------------------------------- marquee

  /** Left-dragging the empty canvas draws a box; every card it touches joins the set. */
  private startMarquee(e: MouseEvent) {
    const r = this.stage.getBoundingClientRect();
    this.marquee = { x1: e.clientX - r.left, y1: e.clientY - r.top, x2: e.clientX - r.left, y2: e.clientY - r.top, moved: false, add: e.shiftKey };
    this.marqueeEl.hidden = true;
    e.preventDefault();
  }

  private moveMarquee(e: MouseEvent) {
    const m = this.marquee;
    if (!m) return;
    const r = this.stage.getBoundingClientRect();
    m.x2 = e.clientX - r.left;
    m.y2 = e.clientY - r.top;
    if (!m.moved && Math.abs(m.x2 - m.x1) + Math.abs(m.y2 - m.y1) < 4) return;
    m.moved = true;
    const left = Math.min(m.x1, m.x2);
    const top = Math.min(m.y1, m.y2);
    const w = Math.abs(m.x2 - m.x1);
    const h = Math.abs(m.y2 - m.y1);
    this.marqueeEl.hidden = false;
    this.marqueeEl.style.left = `${left}px`;
    this.marqueeEl.style.top = `${top}px`;
    this.marqueeEl.style.width = `${w}px`;
    this.marqueeEl.style.height = `${h}px`;

    // Hit-test in client coordinates: the cards live in a transformed world.
    const box = { left: r.left + left, top: r.top + top, right: r.left + left + w, bottom: r.top + top + h };
    const keep = m.add ? new Set(this.picked) : new Set<string>();
    for (const el of this.nodesEl.querySelectorAll<HTMLElement>('.lg-node')) {
      const b = el.getBoundingClientRect();
      if (b.right < box.left || b.left > box.right || b.bottom < box.top || b.top > box.bottom) continue;
      keep.add(el.dataset.id!);
    }
    this.setPicked([...keep]);
  }

  private endMarquee(): boolean {
    const m = this.marquee;
    if (!m) return false;
    this.marquee = null;
    this.marqueeEl.hidden = true;
    if (!m.moved) {
      this.setPicked([]);
      this.selected = null;
      this.spotlight(this.hover);
    }
    return true;
  }

  // ---------------------------------------------------------------- edges

  /** The layout node to draw for `id`: itself, or the nearest ancestor that is open. */
  private visibleNode(id: string): LayoutNode | null {
    const direct = this.layoutNodes.get(id);
    if (direct) return direct;
    let n = this.doc?.nodeById.get(id);
    while (n) {
      const p = this.parents.get(n.id);
      if (!p) return null;
      const box = this.layoutNodes.get(p.id);
      if (box) return this.folded.has(p.id) ? box : null;
      n = p;
    }
    return null;
  }

  private drawEdges() {
    const doc = this.doc;
    if (!doc) return;
    const marker = (id: string, stroke: string, w: number) =>
      `<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="${w}" markerHeight="${w}" orient="auto-start-reverse">` +
      `<path d="M2 1L8 5L2 9" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>`;
    const defs =
      `<defs>` +
      marker('lg-chain-problem', this.laneColor.problem, 8.5) +
      marker('lg-chain-solve', this.laneColor.solve, 8.5) +
      marker('lg-chain-result', this.laneColor.result, 8.5) +
      marker('lg-evolve', this.weakColor, 7) +
      `</defs>`;
    const parts: string[] = [];
    // The lanes are a progression, not siblings: This Paper → Problem → Solve →
    // Result. Every hop is its own arrow inside the gutter, so the reading order
    // survives a collapsed lane and no lane is drawn as a child of the root.
    const hops: { x1: number; y1: number; x2: number; y2: number; kind: LaneKind }[] = [];
    const lanes = doc.lanes;
    if (this.rootEl && lanes.length) {
      hops.push({
        x1: this.rootW,
        y1: this.rootY + this.rootH / 2,
        x2: this.laneX.get(lanes[0].kind)!,
        y2: this.laneEdgeY(lanes[0].kind),
        kind: lanes[0].kind,
      });
    }
    for (let i = 1; i < lanes.length; i++) {
      const prev = lanes[i - 1];
      const cur = lanes[i];
      hops.push({
        x1: this.laneX.get(prev.kind)! + (this.laneW.get(prev.kind) ?? 0),
        y1: this.laneEdgeY(prev.kind),
        x2: this.laneX.get(cur.kind)!,
        y2: this.laneEdgeY(cur.kind),
        kind: cur.kind,
      });
    }
    for (const h of hops) {
      const x1 = h.x1 + 3;
      const x2 = h.x2 - 3;
      const bend = Math.max(16, (x2 - x1) * 0.52);
      const d = `M${x1.toFixed(1)},${h.y1.toFixed(1)} C${(x1 + bend).toFixed(1)},${h.y1.toFixed(1)} ${(x2 - bend).toFixed(1)},${h.y2.toFixed(1)} ${x2.toFixed(1)},${h.y2.toFixed(1)}`;
      parts.push(`<path class="lg-chain lane-${h.kind}" d="${d}" marker-end="url(#lg-chain-${h.kind})"/>`);
    }
    // Branches inside a lane: smooth forks, one per parent → child. Solve grows
    // leftwards, so its curve leaves the parent's left edge and enters the
    // child's right edge.
    for (const ln of this.layoutNodes.values()) {
      for (const c of ln.children) {
        const sign = c.dir;
        const x1 = sign > 0 ? ln.absX + ln.w : ln.absX;
        const y1 = ln.absY + ln.h / 2;
        const x2 = sign > 0 ? c.absX : c.absX + c.w;
        const y2 = c.absY + c.h / 2;
        const bend = Math.max(22, Math.min(96, Math.abs(x2 - x1) * 0.52));
        const d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${(x1 + bend * sign).toFixed(1)},${y1.toFixed(1)} ${(x2 - bend * sign).toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
        parts.push(`<path class="lg-branch lane-${c.n.lane}" data-branch="${c.n.id}" d="${d}" fill="none"/>`);
      }
    }
    // A folded topic takes its edges with it: each one re-attaches to the nearest
    // visible ancestor, so the picture never shows a line to nowhere.
    const groups = new Map<string, { a: LayoutNode; b: LayoutNode; edges: LogicEdge[] }>();
    for (const e of doc.edges) {
      if (this.collapsedLanes.has(e.fromLane) || this.collapsedLanes.has(e.toLane)) continue;
      // An evolution line joins two cards that must both be on screen: when the
      // Baseline is hidden its card is gone, and the line goes with it.
      const a = e.kind === 'evolve' ? (this.layoutNodes.get(e.from) ?? null) : this.visibleNode(e.from);
      const b = e.kind === 'evolve' ? (this.layoutNodes.get(e.to) ?? null) : this.visibleNode(e.to);
      if (!a || !b || a === b) continue;
      const key = `${e.kind}:${a.n.id}->${b.n.id}`;
      const g = groups.get(key);
      if (g) g.edges.push(e);
      else groups.set(key, { a, b, edges: [e] });
    }
    const drawn: string[][] = [];
    for (const g of groups.values()) {
      const { a, b } = g;
      drawn.push(g.edges.map(e => e.id));
      const tip = g.edges.map(e => `${e.trigger} · ${e.anchor}`).join('\n');
      if (g.edges[0].kind === 'evolve') {
        // A replacement is vertical: the weak Baseline sits directly above the
        // Ours that takes its place, so the line is a short dashed descent.
        const x1 = a.absX + a.w / 2;
        const y1 = a.absY + a.h;
        const x2 = b.absX + b.w / 2;
        const y2 = b.absY;
        const mid = (y1 + y2) / 2;
        const d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${x1.toFixed(1)},${mid.toFixed(1)} ${x2.toFixed(1)},${mid.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
        parts.push(`<path class="lg-edge evolve" data-edge="${g.edges[0].id}" d="${d}" marker-end="url(#lg-evolve)"><title>${escapeHtml(tip)}</title></path>`);
        continue;
      }
      // A reference is a link, not a flow: no arrowhead. Which edge it leaves and
      // enters depends on where the two cards are, so a left-growing Solve child
      // is still met on its near side instead of being crossed.
      const rightward = b.absX + b.w / 2 >= a.absX + a.w / 2;
      const sign = rightward ? 1 : -1;
      const x1 = rightward ? a.absX + a.w : a.absX;
      const y1 = a.absY + a.h / 2;
      const x2 = rightward ? b.absX : b.absX + b.w;
      const y2 = b.absY + b.h / 2;
      const bend = Math.max(44, Math.min(190, Math.abs(x2 - x1) * 0.42));
      const c1 = x1 + bend * sign;
      const c2 = x2 - bend * sign;
      const d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${c1.toFixed(1)},${y1.toFixed(1)} ${c2.toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
      const tier = a.n.depth === 0 && b.n.depth === 0 ? 'macro' : 'micro';
      parts.push(`<path class="lg-edge ${tier}" data-edge="${g.edges[0].id}" d="${d}"><title>${escapeHtml(tip)}</title></path>`);
    }
    this.edgesEl.innerHTML = defs + parts.join('');
    const paths = [...this.edgesEl.querySelectorAll<SVGPathElement>('.lg-edge')];
    paths.forEach((el, i) => {
      for (const id of drawn[i] ?? []) this.edgeEls.set(id, el);
    });
    for (const el of this.edgesEl.querySelectorAll<SVGPathElement>('.lg-branch')) {
      if (el.dataset.branch) this.branchEls.set(el.dataset.branch, el);
    }
  }

  // ---------------------------------------------------------------- spotlight

  private spotlight(id: string | null) {
    this.applySpotlight(id);
  }

  private applySpotlight(id: string | null) {
    const active = !!id && this.layoutNodes.has(id);
    const litNodes = new Set<string>();
    const litEdges = new Set<string>();
    if (active) {
      const queue: string[] = [id!];
      litNodes.add(id!);
      const addAncestors = (nid: string) => {
        let p = this.parents.get(nid);
        while (p) {
          if (!litNodes.has(p.id)) {
            litNodes.add(p.id);
            queue.push(p.id);
          }
          p = this.parents.get(p.id);
        }
      };
      addAncestors(id!);
      // Hovering a module lights everything under it: the whole branch, not just
      // the card under the cursor. Leaves have no subtree, so they stay exact.
      const addSubtree = (nid: string) => {
        const n = this.doc?.nodeById.get(nid);
        if (!n) return;
        const walk = (x: LogicNode) => {
          for (const c of this.childrenOf(x)) {
            if (litNodes.has(c.id)) continue;
            litNodes.add(c.id);
            queue.push(c.id);
            walk(c);
          }
        };
        walk(n);
      };
      addSubtree(id!);
      while (queue.length) {
        const cur = queue.shift()!;
        for (const e of this.edgesByNode.get(cur) ?? []) {
          if (!this.layoutNodes.has(e.from) || !this.layoutNodes.has(e.to)) continue;
          litEdges.add(e.id);
          const other = e.from === cur ? e.to : e.from;
          if (litNodes.has(other)) continue;
          litNodes.add(other);
          addAncestors(other);
          queue.push(other);
        }
      }
      for (const e of this.doc?.edges ?? []) {
        const from = this.visibleNode(e.from);
        const to = this.visibleNode(e.to);
        if (from && to && litNodes.has(from.n.id) && litNodes.has(to.n.id)) litEdges.add(e.id);
      }
    }
    for (const [nid, ln] of this.layoutNodes) {
      ln.el.classList.toggle('lit', active && litNodes.has(nid));
      ln.el.classList.toggle('dim', active && !litNodes.has(nid));
    }
    for (const [eid, el] of this.edgeEls) {
      const on = active && litEdges.has(eid);
      el.classList.toggle('lit', on);
      el.classList.toggle('dim', active && !on);
    }
    for (const [cid, el] of this.branchEls) {
      const p = this.parents.get(cid);
      const on = active && litNodes.has(cid) && !!p && litNodes.has(p.id);
      el.classList.toggle('lit', on);
      el.classList.toggle('dim', active && !on);
    }
    for (const [kind, laneEl] of this.laneEls) {
      const laneNode = this.doc?.lanes.find(l => l.kind === kind);
      const inLane = !!laneNode && this.laneHasLit(laneNode.nodes, litNodes);
      laneEl.classList.toggle('dim', active && !inLane);
    }
    this.el.classList.toggle('spot', active);
  }

  private laneHasLit(nodes: LogicNode[], lit: Set<string>): boolean {
    for (const n of nodes) {
      if (lit.has(n.id)) return true;
      if (this.laneHasLit(n.children, lit)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- view / events

  private applyView() {
    this.world.style.transform = `translate(${this.view.x}px,${this.view.y}px) scale(${this.view.s})`;
    const pct = this.top.querySelector<HTMLElement>('.lg-pct');
    if (pct) pct.textContent = `${Math.round(this.view.s * 100)}%`;
  }

  private zoomAt(cx: number, cy: number, s: number) {
    s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
    const r = this.stage.getBoundingClientRect();
    const px = cx - r.left;
    const py = cy - r.top;
    const k = s / this.view.s;
    this.view.x = px - (px - this.view.x) * k;
    this.view.y = py - (py - this.view.y) * k;
    this.view.s = s;
    this.applyView();
  }

  private zoomAtCenter(f: number) {
    const r = this.stage.getBoundingClientRect();
    this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, this.view.s * f);
  }

  /** Frame the whole world. Returns false when the stage has no size yet. */
  private fit(): boolean {
    if (!this.worldW || !this.worldH) return false;
    const r = this.stage.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const pad = 44;
    const top = 74;
    const s = Math.min((r.width - pad * 2) / this.worldW, (r.height - top - pad) / this.worldH, 1);
    this.view.s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
    this.view.x = (r.width - this.worldW * this.view.s) / 2;
    this.view.y = top + (r.height - top - this.worldH * this.view.s) / 2;
    this.applyView();
    return true;
  }

  /**
   * Show or hide every Baseline card, with its evolution lines.
   *
   * Hiding fades the cards out first and re-lays out after the transition, so
   * the switch reads as the old method leaving rather than as a jump cut; showing
   * fades the rebuilt cards in.
   */
  private setShowBaseline(next: boolean) {
    const seq = ++this.baselineFade;
    this.el.classList.remove('hiding-baseline');
    if (next === this.showBaseline) return;
    if (!next) {
      this.el.classList.add('hiding-baseline');
      window.setTimeout(() => {
        if (seq !== this.baselineFade) return;
        this.showBaseline = false;
        this.layout();
        this.fit();
        this.el.classList.remove('hiding-baseline');
      }, 160);
      return;
    }
    this.showBaseline = true;
    this.layout();
    this.fit();
  }

  private bind() {
    this.top.addEventListener('click', e => {
      const fold = (e.target as HTMLElement).closest<HTMLElement>('[data-act="fold"]');
      if (fold) {
        this.toggleFoldAll();
        return;
      }
      const src = (e.target as HTMLElement).closest<HTMLElement>('[data-act="source"]');
      if (src) {
        this.host.openSource();
        return;
      }
      const reset = (e.target as HTMLElement).closest<HTMLElement>('[data-act="reset"]');
      if (reset) {
        this.nodeOffsets.clear();
        this.selected = null;
        this.layout();
        this.fit();
        return;
      }
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]');
      if (b) {
        this.mode = b.dataset.mode as Mode;
        this.selected = null;
        this.hover = null;
        this.refreshTop();
        this.layout();
        this.fit();
        return;
      }
      const tm = (e.target as HTMLElement).closest<HTMLElement>('[data-textmode]');
      if (tm) {
        this.setMode(tm.dataset.textmode === 'edit' ? 'edit' : 'read');
        return;
      }
      const z = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]');
      if (!z) return;
      if (z.dataset.zoom === 'in') this.zoomAtCenter(1.2);
      else if (z.dataset.zoom === 'out') this.zoomAtCenter(1 / 1.2);
      else this.fit();
    });
    this.check.addEventListener('change', () => {
      this.setShowBaseline(this.check.checked);
    });

    this.stage.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        // The wheel is the zoom: panning is the middle mouse button, so a
        // two-finger scroll or a wheel notch should not also move the canvas.
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.stage.clientHeight : 1;
        const factor = Math.exp(-e.deltaY * unit * 0.0018);
        this.zoomAt(e.clientX, e.clientY, this.view.s * factor);
      },
      { passive: false },
    );

    this.el.addEventListener('mousedown', e => {
      const target = e.target as HTMLElement;
      if (!target.closest('.lg-note-ui') && !target.closest('.lg-note')) this.closeNoteUi();
      const grip = target.closest('.lg-grip');
      if (!grip) return;
      e.preventDefault();
      e.stopPropagation();
      const kind = (grip as HTMLElement).dataset.grip!;
      this.resizing =
        kind === 'root'
          ? { sx: e.clientX, start: this.rootW, levels: 1, target: 'root' }
          : { sx: e.clientX, start: this.cardW, levels: this.laneLevels(kind as LaneKind), target: 'card' };
      this.el.classList.add('resizing');
    });
    this.el.addEventListener('dblclick', e => {
      const grip = (e.target as HTMLElement).closest<HTMLElement>('.lg-grip');
      if (!grip) return;
      if (grip.dataset.grip === 'root') this.setRootW(ROOT_W_DEFAULT);
      else this.setCardW(CARD_W_DEFAULT);
      this.saveWidths();
    });

    this.stage.addEventListener('mousedown', e => {
      const t = e.target as HTMLElement;
      if (t.closest('.lg-node') || t.closest('.lg-grip') || t.closest('button') || t.closest('.lg-note-ui')) return;
      if (e.button === 1) {
        this.panning = { sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
        this.stage.classList.add('panning');
        e.preventDefault();
        return;
      }
      // Left drag on the empty canvas draws a selection box over the cards.
      if (e.button === 0) this.startMarquee(e);
    });
    window.addEventListener('mousemove', e => {
      if (this.marquee) {
        this.moveMarquee(e);
        return;
      }
      const r = this.resizing;
      if (r) {
        const next = r.start + (e.clientX - r.sx) / this.view.s / r.levels;
        if (r.target === 'root') this.setRootW(next);
        else this.setCardW(next);
        return;
      }
      const d = this.dragging;
      if (d) {
        const dx = (e.clientX - d.sx) / this.view.s;
        const dy = (e.clientY - d.sy) / this.view.s;
        if (!d.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
        d.moved = true;
        // A box selection moves as one piece: every picked card takes the delta.
        for (const g of d.group) {
          g.ln.ox = g.ox + dx;
          g.ln.oy = g.oy + dy;
          g.ln.absX = g.ln.x + g.ln.ox;
          g.ln.absY = g.ln.y + g.ln.oy;
          this.nodeOffsets.set(g.ln.n.id, { x: g.ln.ox, y: g.ln.oy });
          this.paintNode(g.ln);
        }
        this.drawEdges();
        return;
      }
      const g = this.panning;
      if (!g) return;
      const dx = e.clientX - g.sx;
      const dy = e.clientY - g.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      this.view.x = g.vx + dx;
      this.view.y = g.vy + dy;
      this.applyView();
    });
    const endResize = () => {
      if (!this.resizing) return false;
      this.resizing = null;
      this.el.classList.remove('resizing');
      this.saveWidths();
      return true;
    };
    window.addEventListener('blur', () => void endResize());
    window.addEventListener('mouseup', () => {
      if (this.endMarquee()) return;
      if (endResize()) return;
      if (this.dragging) {
        this.suppressClick = this.dragging.moved;
        this.dragging = null;
        this.el.classList.remove('dragging-node');
        return;
      }
      const g = this.panning;
      if (!g) return;
      this.panning = null;
      this.stage.classList.remove('panning');
      if (!g.moved) {
        this.selected = null;
        this.spotlight(this.hover);
      }
    });

    this.nodesEl.addEventListener('mousedown', e => {
      if (e.button !== 0 || this.textMode === 'edit') return;
      const t = e.target as HTMLElement;
      if (t.closest('button') || t.closest('.lg-grip')) return;
      const nodeEl = t.closest<HTMLElement>('.lg-node');
      if (!nodeEl) return;
      const id = nodeEl.dataset.id!;
      const ln = this.layoutNodes.get(id);
      if (!ln) return;
      e.preventDefault();
      // A card inside the box selection drags the whole selection with it.
      if (!this.picked.has(id)) this.setPicked([]);
      const members = (this.picked.size ? [...this.picked] : [id])
        .map(gid => this.layoutNodes.get(gid))
        .filter((x): x is LayoutNode => !!x);
      if (!members.includes(ln)) members.push(ln);
      this.dragging = {
        ln,
        sx: e.clientX,
        sy: e.clientY,
        ox: ln.ox,
        oy: ln.oy,
        moved: false,
        group: members.map(g => ({ ln: g, ox: g.ox, oy: g.oy })),
      };
      this.el.classList.add('dragging-node');
    });

    this.nodesEl.addEventListener('click', e => {
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      const t = e.target as HTMLElement;
      const noteEl = t.closest<HTMLElement>('.lg-note');
      if (noteEl) {
        e.stopPropagation();
        const found = this.notes.find(n => n.id === noteEl.dataset.noteId);
        if (found) {
          this.pendingSel = null;
          this.openNotePop(noteEl.getBoundingClientRect(), found);
        }
        return;
      }
      const src = t.closest<HTMLElement>('[data-src-node]');
      if (src) {
        e.stopPropagation();
        const refs = this.srcRefs.get(src.dataset.srcNode!);
        const ref = refs?.[Number(src.dataset.srcIdx ?? 0)];
        if (ref) this.host.openPdf(ref);
        return;
      }
      const fold = t.closest<HTMLElement>('[data-fold]');
      if (fold) {
        e.stopPropagation();
        const id = fold.dataset.fold!;
        if (this.folded.has(id)) this.folded.delete(id);
        else this.folded.add(id);
        this.layout();
        return;
      }
      const nodeEl = t.closest<HTMLElement>('.lg-node');
      if (!nodeEl) return;
      const id = nodeEl.dataset.id!;
      if (e.shiftKey) {
        // Shift-click adds to the box selection instead of moving the spotlight.
        e.stopPropagation();
        const next = new Set(this.picked);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        this.setPicked([...next]);
        return;
      }
      this.setPicked([]);
      this.selected = this.selected === id ? null : id;
      this.spotlight(this.selected);
      if (this.selected) {
        const line = this.doc?.nodeById.get(id)?.line;
        if (line !== undefined) this.host.reveal(line);
      }
    });
    this.nodesEl.addEventListener('dblclick', e => {
      if (this.textMode === 'edit') return;
      const t = e.target as HTMLElement;
      if (t.closest('button') || t.closest('.lg-grip')) return;
      const nodeEl = t.closest<HTMLElement>('.lg-node');
      if (!nodeEl || !nodeEl.querySelector('.lg-fold')) return;
      e.preventDefault();
      const id = nodeEl.dataset.id!;
      if (this.folded.has(id)) this.folded.delete(id);
      else this.folded.add(id);
      this.layout();
    });
    this.nodesEl.addEventListener('mouseover', e => {
      const nodeEl = (e.target as HTMLElement).closest<HTMLElement>('.lg-node');
      if (!nodeEl) return;
      const id = nodeEl.dataset.id!;
      if (id === this.hover) return;
      this.hover = id;
      if (!this.selected) this.spotlight(id);
    });
    this.nodesEl.addEventListener('mouseout', e => {
      const nodeEl = (e.target as HTMLElement).closest<HTMLElement>('.lg-node');
      if (!nodeEl) return;
      const to = (e.relatedTarget as HTMLElement | null)?.closest?.('.lg-node');
      if (to) return;
      this.hover = null;
      if (!this.selected) this.spotlight(null);
    });
    this.nodesEl.addEventListener('mouseleave', () => {
      this.hover = null;
      if (!this.selected) this.spotlight(null);
    });

    this.el.addEventListener('mouseup', e => {
      if ((e.target as HTMLElement).closest('.lg-note-ui')) return;
      if (this.textMode !== 'edit') return;
      // Let the browser finish the selection before reading it.
      window.setTimeout(() => this.readSelection(), 0);
    });
    this.noteAdd.addEventListener('click', () => {
      const sel = this.pendingSel;
      if (sel) this.openNotePop(sel.rect);
    });
    this.noteUi.addEventListener('click', e => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-note-act]');
      if (!btn) return;
      const act = btn.dataset.noteAct;
      if (act === 'save') this.commitNote();
      else if (act === 'cancel') this.closeNoteUi();
      else if (act === 'del') this.deleteNote();
    });
    this.noteText.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') this.closeNoteUi();
      else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.commitNote();
      }
    });

    this.lanesEl.addEventListener('click', e => {
      const el = e.target as HTMLElement;
      const b = el.closest<HTMLElement>('[data-lane-btn]') ?? el.closest<HTMLElement>('[data-lane-toggle]');
      if (!b) return;
      const kind = (b.dataset.laneBtn ?? b.dataset.laneToggle) as LaneKind;
      if (this.collapsedLanes.has(kind)) this.collapsedLanes.delete(kind);
      else this.collapsedLanes.add(kind);
      this.selected = null;
      this.layout();
      this.fit();
    });
  }
}
