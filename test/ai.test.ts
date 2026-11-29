import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySuggested, buildPrompt, lineDiff, MAX_SUBTREE_CHARS, parseSuggestion, readSuggested, subtreeMarkdown, tooBig, topicContext, visibleAnswer } from '../src/shared/ai';
import { parseMarkdown, serializeDoc } from '../src/shared/markdown';
import { renderMarkdown } from '../src/webview/md';

let seq = 0;
const genId = () => 'n' + ++seq;

test('the suggestion is hidden while the answer streams, even half-written', () => {
  assert.equal(visibleAnswer('ReLU 把负数变 0。'), 'ReLU 把负数变 0。');
  assert.equal(visibleAnswer('ReLU 把负数变 0。\n\n<sugg'), 'ReLU 把负数变 0。');
  assert.equal(visibleAnswer('答案\n<suggestion>\n<summary>加例子'), '答案');
  assert.equal(visibleAnswer('a < b'), 'a < b');
  assert.equal(visibleAnswer('x <'), 'x');
});

test('parseSuggestion reads summary and markdown, unwraps a code fence', () => {
  const full = '答案\n\n<suggestion>\n<summary>补一个例子</summary>\n<markdown>\n- ReLU\n  - 例：relu(-2) = 0\n</markdown>\n</suggestion>';
  assert.deepEqual(parseSuggestion(full), { summary: '补一个例子', edits: [{ n: 1, markdown: '- ReLU\n  - 例：relu(-2) = 0' }] });
  const fenced = '<suggestion><summary>s</summary><markdown>\n```markdown\n- A\n  - B\n```\n</markdown></suggestion>';
  assert.equal(parseSuggestion(fenced)?.edits[0].markdown, '- A\n  - B');
  assert.deepEqual(parseSuggestion('ok <suggestion><summary>没什么要改的</summary></suggestion>'), { summary: '没什么要改的', edits: [] });
  assert.equal(parseSuggestion('no tag at all'), undefined);
  // cut off mid-way: the summary is still usable
  assert.equal(parseSuggestion('a <suggestion><summary>x</summary><markdown>\n- A')?.summary, 'x');
  assert.deepEqual(parseSuggestion('a <suggestion><summary>x</summary><markdown>\n- A')?.edits, []);
});

test('with several topics, each changed topic comes back under its number', () => {
  const r = parseSuggestion('答\n<suggestion>\n<summary>两处</summary>\n<markdown n="2">\n- B\n  - b1\n</markdown>\n<markdown n=3>\n- C2\n</markdown>\n</suggestion>');
  assert.deepEqual(r?.edits, [
    { n: 2, markdown: '- B\n  - b1' },
    { n: 3, markdown: '- C2' },
  ]);
});

test('lineDiff marks added, removed and kept lines', () => {
  const d = lineDiff('- A\n  - B\n  - C', '- A\n  - B2\n  - C\n  - D');
  assert.deepEqual(
    d.map(l => l.kind[0] + l.text),
    ['s- A', 'd  - B', 'a  - B2', 's  - C', 'a  - D'],
  );
  assert.deepEqual(lineDiff('x', 'x'), [{ kind: 'same', text: 'x' }]);
});

const doc = `# 模块

## 1-6 激活函数

- ReLU：负数输出 0
  - 拐点在 x = −b/W
- Sigmoid

## 1-7 张量

- shape
`;

test('the model gets the topic subtree, where it is, and its siblings', () => {
  const d = parseMarkdown(doc, { rootText: 'f', genId });
  const lesson = d.root.children[0];
  const ctx = topicContext('notes.mm.md', [d.root], lesson, d.root.children);
  assert.equal(ctx.subtree, '- 1-6 激活函数\n  - ReLU：负数输出 0\n    - 拐点在 x = −b/W\n  - Sigmoid\n');
  assert.deepEqual(ctx.path, ['模块']);
  assert.deepEqual(ctx.siblings, ['1-7 张量']);
  const p = buildPrompt(ctx, [{ question: 'Q1', answer: 'A1' }], '举个例子');
  assert.ok(p.includes('Where the topic is: 模块') && p.includes('<topic>\n- 1-6 激活函数') && p.includes('<question>\nQ1') && p.endsWith('Question:\n举个例子'));

  const big = parseMarkdown(`# R\n\n- T\n${'  - x'.repeat(1).padEnd(0)}\n` + Array.from({ length: 2000 }, (_, i) => `  - item ${i} ${'y'.repeat(20)}`).join('\n'), { rootText: 'f', genId });
  const t = big.root.children[0];
  const bctx = topicContext('f', [big.root], t, big.root.children);
  assert.ok(subtreeMarkdown(t).length > MAX_SUBTREE_CHARS);
  assert.equal(bctx.subtree, null);
  assert.ok(buildPrompt(bctx, [], 'q').includes('too large to rewrite'));
});

test('several topics: numbered, each with where it is and its subtree', () => {
  const d = parseMarkdown(doc, { rootText: 'f', genId });
  const [l6, l7] = d.root.children;
  const a = topicContext('notes.mm.md', [d.root, l6], l6.children[1], l6.children);
  const b = topicContext('notes.mm.md', [d.root], l7, d.root.children);
  const p = buildPrompt([a, b], [], '它们有什么关系？');
  assert.ok(p.includes('about 2 topics, numbered'));
  assert.ok(p.includes('Topic 1, under 模块 › 1-6 激活函数:\n<topic n="1">\n- Sigmoid\n'));
  assert.ok(p.includes('Topic 2, under 模块:\n<topic n="2">\n- 1-7 张量\n  - shape\n'));
  assert.ok(!p.includes('Sibling topics'));
  assert.equal(tooBig([a, b]), false);
  const huge = { ...a, subtree: 'x'.repeat(MAX_SUBTREE_CHARS / 2 + 1) };
  assert.equal(tooBig([huge, huge]), true);
  assert.ok(buildPrompt([huge, huge], [], 'q').includes('too large to rewrite') && !buildPrompt([huge, huge], [], 'q').includes('xxxx'));
});

test('applying a suggestion keeps headings headings and only changes what changed', () => {
  const d = parseMarkdown(doc, { rootText: 'f', genId });
  const root = d.root;
  const reluId = root.children[0].children[0].id;
  root.children[0].children[0].collapsed = true;
  // the model rewrites the module: rewords one lesson's point and adds one
  const suggestion = `- 模块
  - 1-6 激活函数
    - ReLU：负数输出 0，正数原样
      - 拐点在 x = −b/W
    - Sigmoid
    - Tanh：压到 −1 到 1
  - 1-7 张量
    - shape`;
  const parsed = readSuggested(suggestion, genId);
  assert.notEqual(parsed, 'notOneTopic');
  applySuggested(root, parsed as Exclude<typeof parsed, string>);
  const out = serializeDoc(d, { headingLevels: 2 }).text;
  assert.equal(
    out,
    `# 模块

## 1-6 激活函数

- ReLU：负数输出 0，正数原样
  - 拐点在 x = −b/W
- Sigmoid
- Tanh：压到 −1 到 1

## 1-7 张量

- shape
`,
  );
  // the reworded topic is still the same topic (selection, fold state)
  assert.equal(root.children[0].children[0].id, reluId);
  assert.equal(root.children[0].children[0].collapsed, true);
});

test('a suggestion with more than one top topic is refused', () => {
  assert.equal(readSuggested('- A\n- B', genId), 'notOneTopic');
});

test('answers render as Markdown, and HTML in them stays text', () => {
  const html = renderMarkdown('Hi <script>alert(1)</script>\n\n- a\n  - b\n1. one\n\n```python\nx = 1\n```');
  assert.ok(!html.includes('<script>') && html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>'));
  assert.ok(html.includes('<ol><li><p>one</p></li></ol>'));
  assert.ok(html.includes('<pre class="md-code"><code>x = <span class="hljs-number">1</span></code></pre>'));
});
