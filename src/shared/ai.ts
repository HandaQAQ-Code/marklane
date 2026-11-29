/**
 * Ask AI about a topic (or several selected topics): the prompt, reading the answer back, and the
 * suggested change.
 *
 * The model answers in Markdown and ends with one suggestion: the topic and everything under it,
 * rewritten in full, in the same Markdown format it was given (with several topics, one rewrite per
 * topic it changes, by number). The map shows that as a line diff and applies it as one edit.
 */
import type { MindNode } from './model';
import { markdownToNodes, nodesToMarkdown } from './markdown';

/** Subtrees longer than this (all topics together) are not sent whole: the answer comes without a change to apply. */
export const MAX_SUBTREE_CHARS = 40000;

export const AI_SYSTEM = `You are the assistant inside ThinkMark, a mind-map editor whose maps are Markdown notes. The user asks about one topic of their map, or about several numbered topics they selected together.

1. Answer the question directly and concisely, in the language the user writes in. Use Markdown: short paragraphs, lists, fenced code blocks with a language. No preamble, no closing remarks.

2. Then propose one change to the topic (or topics) that follows from the question and your answer: adding content (subtopics, a note, a code example) or correcting and rewriting what is there. Write it after the answer, in exactly this form:

<suggestion>
<summary>one short line: what changes and why</summary>
<markdown>
the topic and everything under it, written out in full in the format you were given
</markdown>
</suggestion>

The format: the first line is the topic itself ("- topic text"); subtopics are list items nested two spaces deeper; a note (paragraphs, code blocks) goes directly under its topic's line, indented to that topic's text. Copy everything that should stay exactly as it is (same wording, same order, same notes); change only what the suggestion is about. Keep topics as short as the existing ones. A code example goes in a note of its own, nothing but the code block, under the topic it illustrates (the map shows such a note as code under that topic); put the words about it in topic texts or subtopics rather than in paragraphs around the code. Longer explanations without code can be notes. With several numbered topics, write one <markdown n="N"> for each topic you change, where N is its number, holding that topic and everything under it in full; leave out the topics that stay as they are. If nothing is worth changing, or you were told the topic is too large to rewrite, write <suggestion><summary>the reason, or the change described in words</summary></suggestion> without <markdown>.`;

export interface AiTurn {
  question: string;
  /** The answer as shown (without the suggestion). */
  answer: string;
}

export interface AiContext {
  fileName: string;
  /** Topic texts from the central topic down to the topic's parent. */
  path: string[];
  /** The topic and its subtree as Markdown, or null when it is too large to send whole. */
  subtree: string | null;
  /** The topic, its note and its direct subtopics only (used when the subtree is too large). */
  outline: string;
  siblings: string[];
}

/** What the model sees about the topic. */
export function topicContext(fileName: string, path: MindNode[], n: MindNode, siblings: MindNode[]): AiContext {
  const subtree = nodesToMarkdown([n]);
  const shallow: MindNode = { ...n, children: n.children.map(c => ({ ...c, note: undefined, children: [] })) };
  return {
    fileName,
    path: path.map(p => p.text),
    subtree: subtree.length <= MAX_SUBTREE_CHARS ? subtree : null,
    outline: nodesToMarkdown([shallow]),
    siblings: siblings.filter(s => s !== n).map(s => s.text),
  };
}

/** Whether the topics are too large to send whole (and so to rewrite). */
export function tooBig(ctxs: AiContext[]): boolean {
  if (ctxs.some(c => c.subtree === null)) return true;
  return ctxs.reduce((sum, c) => sum + (c.subtree?.length ?? 0), 0) > MAX_SUBTREE_CHARS;
}

/** The prompt for a question about one topic, or about several (numbered 1, 2, … in map order). */
export function buildPrompt(topics: AiContext | AiContext[], history: AiTurn[], question: string): string {
  const list = Array.isArray(topics) ? topics : [topics];
  const ctx = list[0];
  const parts = [`Map: ${ctx.fileName}`];
  if (list.length === 1) {
    if (ctx.path.length) parts.push(`Where the topic is: ${ctx.path.join(' › ')}`);
    if (ctx.siblings.length) parts.push(`Sibling topics: ${ctx.siblings.join(' | ')}`);
    if (ctx.subtree !== null) parts.push(`The topic and everything under it:\n<topic>\n${ctx.subtree}\n</topic>`);
    else
      parts.push(
        `The topic is too large to rewrite. Here is it with its direct subtopics only:\n<topic>\n${ctx.outline}\n</topic>\nDo not include <markdown> in your suggestion.`,
      );
  } else {
    const whole = !tooBig(list);
    parts.push(
      whole
        ? `The question is about ${list.length} topics, numbered, each with everything under it:`
        : `The question is about ${list.length} topics. They are too large to rewrite, so each is shown with its direct subtopics only; do not include <markdown> in your suggestion.`,
    );
    list.forEach((c, i) =>
      parts.push(`Topic ${i + 1}, ${c.path.length ? `under ${c.path.join(' › ')}` : 'the central topic'}:\n<topic n="${i + 1}">\n${whole ? c.subtree : c.outline}\n</topic>`),
    );
  }
  if (history.length) {
    parts.push('Conversation so far:\n' + history.map(t => `<question>\n${t.question}\n</question>\n<answer>\n${t.answer}\n</answer>`).join('\n'));
  }
  parts.push(`Question:\n${question}`);
  return parts.join('\n\n');
}

/** One rewritten topic: `n` is its number (1 when the question was about one topic). */
export interface AiEdit {
  n: number;
  markdown: string;
}

export interface AiSuggestion {
  summary: string;
  /** The rewritten topics; empty when the model proposes nothing to apply. */
  edits: AiEdit[];
}

const OPEN = '<suggestion';

/** The part of a (possibly still streaming) reply to show: everything before the suggestion. */
export function visibleAnswer(text: string): string {
  const at = text.indexOf(OPEN);
  let s = at >= 0 ? text.slice(0, at) : text;
  // while streaming, the start of the tag may have arrived without the rest
  for (let k = Math.min(OPEN.length - 1, s.length); k > 0; k--) {
    if (OPEN.startsWith(s.slice(-k))) {
      s = s.slice(0, -k);
      break;
    }
  }
  return s.replace(/\s+$/, '');
}

/** The suggestion at the end of a finished reply, if there is one. */
export function parseSuggestion(text: string): AiSuggestion | undefined {
  const m = /<suggestion>([\s\S]*?)(?:<\/suggestion>|$)/.exec(text);
  if (!m) return undefined;
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(m[1])?.[1].trim() ?? '';
  const edits: AiEdit[] = [];
  for (const e of m[1].matchAll(/<markdown(?:\s+n\s*=\s*["']?(\d+)["']?)?\s*>\n?([\s\S]*?)<\/markdown>/g)) {
    let markdown = e[2].replace(/\s+$/, '');
    // a model may wrap it in a code fence anyway
    const fenced = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(markdown.trim());
    if (fenced) markdown = fenced[1];
    if (markdown.trim()) edits.push({ n: e[1] ? parseInt(e[1], 10) : 1, markdown });
  }
  if (!summary && !edits.length) return undefined;
  return { summary, edits };
}

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

/** Line diff (longest common subsequence); subtrees are small, so the plain table is fine. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ kind: 'del', text: a[i++] });
    else out.push({ kind: 'add', text: b[j++] });
  }
  while (i < n) out.push({ kind: 'del', text: a[i++] });
  while (j < m) out.push({ kind: 'add', text: b[j++] });
  return out;
}

/** The suggested subtree read back as a topic, or an error message key. */
export function readSuggested(markdown: string, genId: () => string): MindNode | 'notOneTopic' {
  const nodes = markdownToNodes(markdown, genId);
  return nodes.length === 1 ? nodes[0] : 'notOneTopic';
}

/**
 * Put a suggested version of a topic in place of the topic's content. The topic keeps its identity and
 * how it is written (heading or list item, level, side, width); subtopics that are still there keep
 * theirs too (and their fold state), so only the changed lines of the Markdown change. New subtopics
 * follow the style of their siblings.
 */
export function applySuggested(target: MindNode, suggested: MindNode) {
  target.text = suggested.text;
  target.note = suggested.note;
  target.task = suggested.task;
  target.image = suggested.image;
  target.link = suggested.link;
  target.linkTitle = suggested.linkTitle;
  adoptChildren(target.children, suggested.children);
  target.children = suggested.children;
}

function adoptChildren(olds: MindNode[], news: MindNode[]) {
  const used = new Set<MindNode>();
  const pairs = news.map(n => {
    const o = olds.find(x => !used.has(x) && x.text === n.text);
    if (o) used.add(o);
    return o;
  });
  // what is left over, in order: most likely reworded topics
  const leftovers = olds.filter(o => !used.has(o));
  let li = 0;
  news.forEach((_, i) => {
    if (!pairs[i] && li < leftovers.length) pairs[i] = leftovers[li++];
  });
  news.forEach((n, i) => {
    const o = pairs[i];
    if (!o) return;
    n.id = o.id;
    n.kind = o.kind;
    n.level = o.level;
    n.marker = o.marker;
    n.indent = o.indent;
    n.side = o.side;
    n.width = o.width;
    n.collapsed = o.collapsed;
    adoptChildren(o.children, n.children);
  });
}

/** The topic's subtree in the form the model is given, for comparing with the suggestion. */
export const subtreeMarkdown = (n: MindNode) => nodesToMarkdown([n]);
