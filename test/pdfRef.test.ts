import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPdfHref, parsePdfHref, parsePdfRef, pdfFragment } from '../src/shared/pdfRef';

test('a text-PDF provenance link yields page and phrase', () => {
  const ref = parsePdfRef('原文溯源：[P.4](./paper.pdf#page=4&search=cross-modal%20alignment)');
  assert.ok(ref);
  assert.equal(ref.label, 'P.4');
  assert.equal(ref.file, './paper.pdf');
  assert.equal(ref.page, 4);
  assert.equal(ref.search, 'cross-modal alignment');
  assert.equal(ref.pos, undefined);
});

test('a scanned-page link yields its position', () => {
  const ref = parsePdfRef('[P.9 · 62%](../refs/paper.PDF#page=9&pos=62)');
  assert.ok(ref);
  assert.equal(ref.file, '../refs/paper.PDF');
  assert.equal(ref.page, 9);
  assert.equal(ref.pos, 62);
  assert.equal(ref.search, undefined);
});

test('a stray quote between fragments is read as a separator', () => {
  // The hand-written form `#page=3"e=word` appears in the wild.
  assert.deepEqual(parsePdfHref('x.pdf#page=3"e=attention%20is'), { page: 3, search: 'attention is' });
});

test('non-PDF links are ignored, the first PDF link wins', () => {
  assert.equal(parsePdfRef('[site](https://example.com)'), null);
  assert.equal(isPdfHref('https://example.com/paper.pdf'), true);
  assert.equal(isPdfHref('https://example.com/paper'), false);
  const ref = parsePdfRef('[site](https://example.com) and [P.2](./a.pdf#page=2) and [P.5](./b.pdf#page=5)');
  assert.equal(ref?.page, 2);
});

test('a link without a fragment is still a provenance link', () => {
  const ref = parsePdfRef('[paper](./paper.pdf)');
  assert.deepEqual({ page: ref?.page, search: ref?.search, pos: ref?.pos }, { page: undefined, search: undefined, pos: undefined });
  assert.equal(pdfFragment({}), '');
});

test('building a fragment prefers the phrase over a position', () => {
  // Raw on purpose: Uri.with() encodes the fragment. Pre-encoding would ship %2520.
  assert.equal(pdfFragment({ page: 4, search: 'a b' }), 'page=4&search=a b');
  assert.equal(pdfFragment({ page: 9, pos: 62 }), 'page=9&pos=62');
  assert.equal(pdfFragment({ search: 'a&b' }), 'search=a&b');
});

test('positions are clamped to the page', () => {
  assert.equal(parsePdfHref('x.pdf#page=1&pos=140').pos, 100);
});
