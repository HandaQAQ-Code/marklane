/**
 * Three-lane "logic reader" model, built from the ordinary Markdown tree.
 *
 * Nothing new is required in the Markdown:
 *  - the single H1 is the paper / project, its H2s are the three lanes when their titles say
 *    Problem / Solve / Result (Chinese titles work too);
 *  - the first **bold** phrase of an item is its anchor;
 *  - `（针对：`anchor`）` / `（解决：…）` / `（验证：…）` / `（对应：…）` / `（->…）` are causal references,
 *    matched against the anchors (exact, then substring, then fuzzy);
 *  - `【Baseline】` and `【Ours】` / `【Ours · 替换】` mark the two comparison leaves.
 *
 * The Markdown is never rewritten: this module only reads the parsed tree, so a file stays a
 * perfectly ordinary note when the extension is not there.
 */
import type { MindDoc, MindNode } from './model';

export type LaneKind = 'problem' | 'solve' | 'result';
export type LogicRole = 'module' | 'baseline' | 'ours' | 'plain';

export interface LaneRef {
  /** 针对 / 解决 / 验证 / 对应 / -> */
  trigger: string;
  /** The anchor as written, without backticks. */
  anchor: string;
}

export interface LogicNode {
  id: string;
  /** Display text: role tag and reference parentheses removed, inline Markdown kept. */
  text: string;
  /** The first **bold** phrase, used as this node's logical id. */
  anchor?: string;
  /** A leading number such as `问题 P1` / `子方案 S1.2`, which is also a logical id. */
  numAnchor?: string;
  lane: LaneKind;
  role: LogicRole;
  /** For Ours: 替换 / 重构 / 新增 … (the part after ·). */
  variant?: string;
  refs: LaneRef[];
  children: LogicNode[];
  /** 0 for a direct child of the lane heading. */
  depth: number;
  line?: number;
}

export interface LogicEdge {
  id: string;
  /** The referenced (upstream) node. */
  from: string;
  /** The node carrying the reference (downstream). */
  to: string;
  fromLane: LaneKind;
  toLane: LaneKind;
  trigger: string;
  anchor: string;
}

export interface LogicLane {
  kind: LaneKind;
  /** Heading as written. */
  title: string;
  nodes: LogicNode[];
}

export interface LogicDoc {
  title: string;
  lanes: LogicLane[];
  edges: LogicEdge[];
  nodeById: Map<string, LogicNode>;
  /** Every anchor with the node that declares it, in document order. */
  anchors: { anchor: string; node: LogicNode }[];
}

const LANE_ORDER: LaneKind[] = ['problem', 'solve', 'result'];

const LANE_PATTERNS: { kind: LaneKind; re: RegExp }[] = [
  {
    kind: 'result',
    re: /(?:\bresults?\b|\bexperiments?\b|\bevaluation\b|\bvalidations?\b|\bbenchmarks?\b|\bablations?\b|结果|实验|验证|评估|性能|消融)/i,
  },
  {
    kind: 'problem',
    re: /(?:\bproblems?\b|\bchallenges?\b|\bmotivations?\b|\bbackground\b|\bpain\s*points?\b|问题|痛点|挑战|背景|动机)/i,
  },
  {
    kind: 'solve',
    re: /(?:\bsolves?\b|\bsolutions?\b|\bmethods?\b|\bapproach(?:es)?\b|\barchitectures?\b|\bdesigns?\b|\bcontributions?\b|\bframeworks?\b|解法|方法|架构|方案|创新|贡献|设计)/i,
  },
];

/** The lane a second-level heading belongs to, or undefined. */
export function laneOf(title: string): LaneKind | undefined {
  const t = title.replace(/[*_`~]/g, ' ').trim();
  return LANE_PATTERNS.find(p => p.re.test(t))?.kind;
}

const REF_RE = /[（(]\s*(针对|解决|验证|对应|回应|->|→)\s*[：:]?\s*([^）)]*)[）)]/g;
const BOLD_RE = /\*\*([^*\n]+)\*\*/;
/** `问题 P1` / `子问题 P1.2` / `方案 S1` / `子结果 R1.1` at the very start of a topic. */
const NUM_RE = /^((?:子)?(?:问题|方案|结果)\s*[A-Za-z]\d+(?:[.\-]\d+)*)/;
const BASELINE_RE = /^【\s*Baseline\s*】\s*/i;
const OURS_RE = /^【\s*Ours\s*(?:[·・:：-]\s*([^】]+?))?\s*】\s*/i;

function splitRefs(content: string): string[] {
  return content
    .split(/[、,，;；]/)
    .map(p => p.replace(/^[-–—>\s→]+/, '').replace(/[`"'“”‘’]/g, '').replace(/\*\*/g, '').trim())
    .filter(Boolean);
}

/** Pull the role tag and the causal references out of a topic's text. */
function readText(
  raw: string,
  allowRoles: boolean,
): { text: string; role: LogicRole; variant?: string; refs: LaneRef[]; anchor?: string; numAnchor?: string } {
  let s = raw.trim();
  let role: LogicRole = 'plain';
  let variant: string | undefined;
  const bm = allowRoles ? BASELINE_RE.exec(s) : null;
  const om = !bm && allowRoles ? OURS_RE.exec(s) : null;
  if (bm) {
    role = 'baseline';
    s = s.slice(bm[0].length);
  } else if (om) {
    role = 'ours';
    variant = om[1]?.trim() || undefined;
    s = s.slice(om[0].length);
  }
  const refs: LaneRef[] = [];
  s = s.replace(REF_RE, (_all, trigger: string, content: string) => {
    for (const anchor of splitRefs(content)) refs.push({ trigger, anchor });
    return ' ';
  });
  s = s.replace(/[ \t]{2,}/g, ' ').trim();
  const anchor = BOLD_RE.exec(s)?.[1].trim() || undefined;
  const numAnchor = NUM_RE.exec(s)?.[1].trim() || undefined;
  return { text: s, role, variant, refs, anchor, numAnchor };
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Sørensen–Dice similarity on character bigrams; good enough for short Chinese/English anchors. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const x = bigrams(a);
  const y = bigrams(b);
  let hit = 0;
  let total = 0;
  for (const [g, n] of x) {
    total += n;
    const m = y.get(g);
    if (m) hit += Math.min(n, m);
  }
  for (const n of y.values()) total += n;
  return total ? (2 * hit) / total : 0;
}

/** The nodes a reference points at: exact anchor, then substring, then the closest fuzzy matches. */
function resolve(anchor: string, all: LogicNode[]): LogicNode[] {
  const q = norm(anchor);
  if (!q) return [];
  // Both ids count: the bold phrase and the numbered prefix a topic may start with.
  const keys: { node: LogicNode; key: string }[] = [];
  for (const n of all) {
    if (n.anchor) keys.push({ node: n, key: norm(n.anchor) });
    if (n.numAnchor) keys.push({ node: n, key: norm(n.numAnchor) });
  }
  const uniq = (nodes: LogicNode[]) => [...new Set(nodes)];
  const exact = uniq(keys.filter(k => k.key === q).map(k => k.node));
  if (exact.length) return exact;
  const contains = uniq(
    keys
      .filter(k => k.key.length >= 2 && q.length >= 2 && (k.key.includes(q) || q.includes(k.key)))
      .map(k => k.node),
  );
  if (contains.length) return contains;
  let best = 0.62;
  let out: LogicNode[] = [];
  for (const k of keys) {
    const score = similarity(q, k.key);
    if (score > best) {
      best = score;
      out = [k.node];
    } else if (score === best && score > 0.62) out.push(k.node);
  }
  return uniq(out);
}

export interface ParseLogicOptions {
  /** Used when the H1 is empty. */
  fileName?: string;
}

/** The three-lane view of a document, or null when the document is not shaped that way (the map stays a map). */
export function parseSwimlane(doc: MindDoc, opts: ParseLogicOptions = {}): LogicDoc | null {
  const root = doc.root;
  if (!root || doc.virtualRoot) return null;
  const h2 = root.children.filter(n => n.kind === 'heading' && n.level === 2);
  if (h2.length < 3) return null;
  const byKind = new Map<LaneKind, MindNode>();
  for (const h of h2) {
    const kind = laneOf(h.text);
    if (kind && !byKind.has(kind)) byKind.set(kind, h);
  }
  if (LANE_ORDER.some(k => !byKind.has(k))) return null;

  const all: LogicNode[] = [];
  const toLogic = (n: MindNode, lane: LaneKind, depth: number): LogicNode => {
    const { text, role, variant, refs, anchor, numAnchor } = readText(n.text, lane !== 'problem');
    const node: LogicNode = {
      id: n.id,
      text,
      anchor,
      numAnchor,
      lane,
      role,
      variant,
      refs,
      children: [],
      depth,
      line: n.line,
    };
    all.push(node);
    node.children = n.children.map(c => toLogic(c, lane, depth + 1));
    return node;
  };

  const lanes: LogicLane[] = LANE_ORDER.map(kind => {
    const heading = byKind.get(kind)!;
    const nodes = heading.children.map(c => toLogic(c, kind, 0));
    return { kind, title: heading.text, nodes };
  });

  // A top-level node in Solve / Result that carries comparison leaves is a module.
  for (const lane of lanes) {
    if (lane.kind === 'problem') continue;
    for (const n of lane.nodes) {
      if (n.role === 'plain' && n.children.length && n.children.some(c => c.role === 'baseline' || c.role === 'ours')) n.role = 'module';
    }
  }

  const edges: LogicEdge[] = [];
  const seen = new Set<string>();
  let seq = 0;
  for (const node of all) {
    for (const ref of node.refs) {
      for (const target of resolve(ref.anchor, all)) {
        if (target.id === node.id) continue;
        const key = `${target.id}->${node.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({
          id: `lg${++seq}`,
          from: target.id,
          to: node.id,
          fromLane: target.lane,
          toLane: node.lane,
          trigger: ref.trigger,
          anchor: ref.anchor,
        });
      }
    }
  }

  const nodeById = new Map(all.map(n => [n.id, n]));
  const anchors = all.filter(n => n.anchor).map(n => ({ anchor: n.anchor!, node: n }));
  return {
    title: root.text.trim() || opts.fileName || 'This Paper',
    lanes,
    edges,
    nodeById,
    anchors,
  };
}

/** All descendants of a node (for the fold badge). */
export function countLogicDescendants(n: LogicNode): number {
  let count = 0;
  const walk = (x: LogicNode) => {
    for (const c of x.children) {
      count++;
      walk(c);
    }
  };
  walk(n);
  return count;
}
