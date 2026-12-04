import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPhrase, indexPage } from '../src/shared/pdfSearch';

/** A page as PDF.js reports it: one run per word, no spaces between them. */
function pageOf(...words: string[]) {
  return indexPage(words.map((str, i) => ({ str, transform: [1, 0, 0, 1, 0, 700 - i * 12], width: str.length * 6, height: 10 })));
}

test('a phrase split into one item per word still matches', () => {
  const page = pageOf('We', 'use', 'cross-modal', 'alignment');
  const hit = findPhrase(page, 'cross-modal alignment');
  assert.ok(hit);
  assert.deepEqual(hit.items, [2, 3]);
  assert.deepEqual(
    hit.spans.map(s => [s.item, s.from, s.to, s.length]),
    [
      [2, 0, 10, 11],
      [3, 0, 8, 9],
    ],
  );
  assert.equal(hit.loose, false);
});

test('a phrase inside one long line keeps its own character range', () => {
  const line = 'we use cross-modal alignment to bridge the gap';
  const page = indexPage([{ str: line, transform: [1, 0, 0, 1, 0, 700], width: 240, height: 10 }]);
  const hit = findPhrase(page, 'cross-modal alignment');
  assert.ok(hit);
  assert.equal(hit.spans.length, 1);
  assert.deepEqual([hit.spans[0].from, hit.spans[0].to], [5, 24]);
  assert.equal(hit.spans[0].length, line.replace(/\s/g, '').length);
});

test('a difference in spacing or case is ignored', () => {
  const page = pageOf('We use cross-modal', 'alignment here');
  const hit = findPhrase(page, 'cross modal   ALIGNMENT');
  assert.ok(hit);
  assert.deepEqual(hit.items, [0, 1]);
});

test('a hyphen added by a line break is ignored on the second pass', () => {
  const page = pageOf('cross-', 'modal', 'alignment');
  const hit = findPhrase(page, 'crossmodal alignment');
  assert.ok(hit, 'punctuation-free pass should match');
  assert.deepEqual(hit.items, [0, 1, 2]);
});

test('a ligature in the PDF matches the letters in the note', () => {
  const page = pageOf('e\ufb03cient', 'attention');
  const hit = findPhrase(page, 'efficient attention');
  assert.ok(hit);
  assert.deepEqual(hit.items, [0, 1]);
});

test('a Chinese sentence without spaces matches', () => {
  const page = indexPage([
    { str: '本文提出一种跨模态对齐方法，', transform: [1, 0, 0, 1, 0, 700], width: 120, height: 10 },
    { str: '在三个数据集上验证。', transform: [1, 0, 0, 1, 0, 688], width: 80, height: 10 },
  ]);
  const hit = findPhrase(page, '跨模态对齐方法');
  assert.ok(hit);
  assert.deepEqual(hit.items, [0]);
});

test('a phrase that is not on the page yields nothing', () => {
  const page = pageOf('We', 'use', 'cross-modal', 'alignment');
  assert.equal(findPhrase(page, 'contrastive pretraining'), null);
  assert.equal(findPhrase(page, '   '), null);
});
