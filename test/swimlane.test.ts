import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../src/shared/markdown';
import { laneOf, parseSwimlane, type LogicDoc, type LogicNode } from '../src/shared/swimlane';

let seq = 0;
const parse = (md: string) => parseMarkdown(md, { rootText: 'file', genId: () => 's' + ++seq });

const DOC = `# Paper

## Problem

- **A** first problem
- **B** second problem

## Solve

- **M1**（针对：\`A\`）
  - 【Baseline】base one
  - 【Ours · 替换】ours one
    - detail
- **M2**（针对：\`B\`、\`A\`）
  - 【Baseline】base two
  - 【Ours】ours two

## Result

- **R1**（验证：\`M1\`）
  - 【Baseline】61
  - 【Ours · 新增】68
    - deep
      - deeper
`;

const logic = (md = DOC): LogicDoc => {
  const d = parseSwimlane(parse(md));
  assert.ok(d, 'expected a three-lane document');
  return d;
};

const node = (d: LogicDoc, anchor: string): LogicNode => {
  const n = [...d.nodeById.values()].find(x => x.anchor === anchor);
  assert.ok(n, `no node with anchor ${anchor}`);
  return n;
};

test('lane titles, English and Chinese', () => {
  assert.equal(laneOf('Problem'), 'problem');
  assert.equal(laneOf('Problems & Motivation'), 'problem');
  assert.equal(laneOf('Proposed Method'), 'solve');
  assert.equal(laneOf('Experimental Results'), 'result');
  assert.equal(laneOf('问题与痛点'), 'problem');
  assert.equal(laneOf('核心方法'), 'solve');
  assert.equal(laneOf('实验结果'), 'result');
  assert.equal(laneOf('Discussion'), undefined);
});

test('a document without the three lanes stays a mind map', () => {
  assert.equal(parseSwimlane(parse('# Paper\n\n## Problem\n\n- a\n\n## Solve\n\n- b\n')), null);
  assert.equal(parseSwimlane(parse('## Problem\n\n- a\n\n## Solve\n\n- b\n\n## Result\n\n- c\n')), null);
});

test('the three lanes are read in order, with the H1 as title', () => {
  const d = logic();
  assert.equal(d.title, 'Paper');
  assert.deepEqual(
    d.lanes.map(l => l.kind),
    ['problem', 'solve', 'result'],
  );
  assert.deepEqual(
    d.lanes.map(l => l.nodes.length),
    [2, 2, 1],
  );
  assert.equal(d.lanes[0].title, 'Problem');
});

test('the first bold phrase is the anchor, and it stays in the displayed text', () => {
  const d = logic();
  assert.equal(node(d, 'A').text, '**A** first problem');
  assert.equal(node(d, 'M1').anchor, 'M1');
});

test('Baseline / Ours tags become roles and are removed from the text', () => {
  const d = logic();
  const m1 = node(d, 'M1');
  assert.equal(m1.role, 'module');
  const [base, ours] = m1.children;
  assert.equal(base.role, 'baseline');
  assert.equal(base.text, 'base one');
  assert.equal(ours.role, 'ours');
  assert.equal(ours.variant, '替换');
  assert.equal(ours.text, 'ours one');
  assert.equal(ours.children[0].text, 'detail');
});

test('references are removed from the text and resolved to cross-lane edges', () => {
  const d = logic();
  const m1 = node(d, 'M1');
  assert.equal(m1.text, '**M1**');
  assert.deepEqual(m1.refs, [{ trigger: '针对', anchor: 'A' }]);

  const a = node(d, 'A');
  const m2 = node(d, 'M2');
  const b = node(d, 'B');
  const pairs = d.edges.map(e => `${d.nodeById.get(e.from)!.anchor}->${d.nodeById.get(e.to)!.anchor}`);
  assert.deepEqual(pairs.sort(), ['A->M1', 'A->M2', 'B->M2', 'M1->R1']);
  assert.ok(d.edges.every(e => e.fromLane && e.toLane));
  assert.ok(d.edges.some(e => e.from === a.id && e.to === m1.id));
  assert.ok(d.edges.some(e => e.from === b.id && e.to === m2.id));
});

test('one reference can fan out to several anchors', () => {
  const d = logic();
  const m2 = node(d, 'M2');
  const incoming = d.edges.filter(e => e.to === m2.id);
  assert.equal(incoming.length, 2);
  assert.deepEqual(incoming.map(e => e.anchor).sort(), ['A', 'B']);
});

test('substring references match a longer anchor (fuzzy, no backticks)', () => {
  const d = logic(`# Paper

## Problem

- **主干特征提取层** 细节

## Solve

- **模块**（针对：主干特征提取）

## Result

- **结果**（验证：主干特征提取层）
`);
  const mod = node(d, '模块');
  assert.equal(mod.refs[0].anchor, '主干特征提取');
  assert.ok(d.edges.some(e => e.to === mod.id));
  assert.equal(d.edges.length, 2);
});

test('half-width parentheses and colons work', () => {
  const d = logic(`# Paper

## Problem

- **A** problem

## Solve

- **模块** (解决: A)

## Result

- **结果** (验证: 模块)
`);
  assert.equal(d.edges.length, 2);
  assert.equal(node(d, '模块').text, '**模块**');
});

test('deeper leaves keep their depth', () => {
  const d = logic();
  const deeper = [...d.nodeById.values()].find(n => n.text === 'deeper');
  assert.ok(deeper);
  assert.equal(deeper.depth, 3);
});

test('Baseline / Ours tags are only special in Solve and Result', () => {
  const d = logic(`# Paper

## Problem

- 【Baseline】**P** still problem text

## Solve

- **M**（针对：\`P\`）
  - 【Ours】ours

## Result

- **R**（验证：\`M\`）
`);
  const p = node(d, 'P');
  assert.equal(p.role, 'plain');
  assert.ok(p.text.startsWith('【Baseline】'));
});

test('a numbered topic is an anchor too', () => {
  const d = logic(`# Paper

## Problem

- 问题 P1：感知受限
- 子问题 P1.2：夜间退化

## Solve

- 方案 S1（回应：\`问题 P1\`）
  - 子方案 S1.1（针对：\`子问题 P1.2\`）

## Result

- 结果 R1（验证：\`方案 S1\`）
`);
  const byNum = (n: string) => [...d.nodeById.values()].find(x => x.numAnchor === n);
  assert.equal(byNum('问题 P1')?.text, '问题 P1：感知受限');
  assert.equal(byNum('子问题 P1.2')?.depth, 0);
  assert.equal(byNum('子方案 S1.1')?.depth, 1);
  const pairs = d.edges.map(
    e => `${d.nodeById.get(e.from)!.numAnchor}->${d.nodeById.get(e.to)!.numAnchor}`,
  );
  assert.deepEqual(pairs.sort(), ['子问题 P1.2->子方案 S1.1', '方案 S1->结果 R1', '问题 P1->方案 S1']);
});

test('a reference can hit a numbered or a bold anchor with 回应', () => {
  const d = logic(`# Paper

## Problem

- 问题 P1：**感知受限**：夜间退化
- 问题 P2：**标注昂贵**

## Solve

- 方案 S1（回应：\`问题 P1\`、\`标注昂贵\`）

## Result

- 结果 R1（验证：\`方案 S1\`）
`);
  const src = [...d.nodeById.values()].find(n => n.numAnchor === '方案 S1')!;
  const from = d.edges.filter(e => e.to === src.id).map(e => d.nodeById.get(e.from)!.numAnchor?.replace('问题 ', ''));
  assert.deepEqual(from.sort(), ['P1', 'P2']);
});

/* ------------------------------------------------- Baseline diagnosis -- */

const STATUS_DOC = `# Paper

## Problem

- **A** first problem

## Solve

- **M1**（针对：\`A\`）
  - 【Baseline · 优秀】kept branch
  - 【Baseline · 待改进】weak branch
  - 【Baseline】neutral branch
  - 【Baseline · 瓶颈】another weak one

## Result

- **R1**（验证：\`M1\`）
  - 【Baseline】61
`;

test('a Baseline may carry a diagnosis after the dot', () => {
  const d = logic(STATUS_DOC);
  const kids = d.lanes[1].nodes[0].children;
  assert.deepEqual(
    kids.map(k => [k.role, k.status, k.statusLabel, k.text]),
    [
      ['baseline', 'good', '优秀', 'kept branch'],
      ['baseline', 'weak', '待改进', 'weak branch'],
      ['baseline', undefined, undefined, 'neutral branch'],
      ['baseline', 'weak', '瓶颈', 'another weak one'],
    ],
  );
});

test('an Ours written under a Baseline becomes its sibling', () => {
  const md = `# Paper

## Problem

- **A** problem

## Solve

- **M1**（针对：\`A\`）
  - 【Baseline · 待改进】old trunk
    - 【Ours · 替换】new trunk
      - own child

## Result

- **R1**（验证：\`M1\`）
  - 【Baseline】61
`;
  const d = logic(md);
  const kids = d.lanes[1].nodes[0].children;
  assert.deepEqual(
    kids.map(k => [k.role, k.text]),
    [
      ['baseline', 'old trunk'],
      ['ours', 'new trunk'],
    ],
  );
  assert.deepEqual(kids[1].children.map(c => c.text), ['own child']);
  assert.equal(kids[1].depth, kids[0].depth);
});

/* --------------------------------------------- Ref tree and evidence -- */

const REF_DOC = `# Paper

## Problem

- **A** problem

## Solve

- **M1**（针对：\`A\`）
  - 【Ref】Ref R1 · prior work
    - 【印证】Liu et al., 2023 · +3.2 mAP
    - 【佐证】Chen et al., 2024 · robust to blur
  - 【Baseline · 待改进】C2f trunk
  - 【Ours · 替换】DCA trunk（回应：\`A\`，替代：\`C2f trunk\`，引入：\`Ref R1\`）

## Result

- **R1**（验证：\`M1\`）
  - 【Baseline】61
`;

test('a Ref tree and its evidence cards are roles of their own', () => {
  const d = logic(REF_DOC);
  const kids = d.lanes[1].nodes[0].children;
  const ref = kids.find(k => k.role === 'ref');
  assert.ok(ref, 'expected a Ref node');
  assert.equal(ref.numAnchor, 'Ref R1');
  assert.equal(ref.text, 'Ref R1 · prior work');
  assert.deepEqual(ref.children.map(c => c.role), ['evidence', 'evidence']);
  assert.deepEqual(ref.children.map(c => c.text), ['Liu et al., 2023 · +3.2 mAP', 'Chen et al., 2024 · robust to blur']);
});

test('one parenthesis may hold 回应 / 替代 / 引入 at once', () => {
  const d = logic(REF_DOC);
  const ours = d.lanes[1].nodes[0].children.find(k => k.role === 'ours')!;
  assert.deepEqual(
    ours.refs.map(r => [r.trigger, r.anchor]),
    [
      ['回应', 'A'],
      ['替代', 'C2f trunk'],
      ['引入', 'Ref R1'],
    ],
  );
  assert.equal(ours.text, 'DCA trunk', 'the parentheses are gone from the card');
});

test('替代 becomes an evolution edge, 引入 a plain reference', () => {
  const d = logic(REF_DOC);
  const ours = d.lanes[1].nodes[0].children.find(k => k.role === 'ours')!;
  const baseline = d.lanes[1].nodes[0].children.find(k => k.role === 'baseline')!;
  const ref = d.lanes[1].nodes[0].children.find(k => k.role === 'ref')!;
  const evolve = d.edges.filter(e => e.kind === 'evolve');
  assert.equal(evolve.length, 1);
  assert.equal(evolve[0].from, baseline.id);
  assert.equal(evolve[0].to, ours.id);
  const intro = d.edges.filter(e => e.kind === 'ref' && e.trigger === '引入');
  assert.equal(intro.length, 1);
  assert.equal(intro[0].from, ref.id);
  assert.equal(intro[0].to, ours.id);
});

test('ordinary parentheses stay in the text', () => {
  const md = `# Paper

## Problem

- **A** problem（详见第 3 节）

## Solve

- **M1**（针对：\`A\`）
  - 【Baseline】base（2023）

## Result

- **R1**（验证：\`M1\`）
  - 【Baseline】61
`;
  const d = logic(md);
  assert.equal(d.lanes[0].nodes[0].text, '**A** problem（详见第 3 节）');
  assert.equal(d.lanes[1].nodes[0].children[0].text, 'base（2023）');
});
