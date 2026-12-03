import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorsOfText, referenceContext } from '../src/shared/reference';

test('anchors: first bold phrases in order, without duplicates', () => {
  assert.deepEqual(anchorsOfText('**A** text **B** and **A**\n\n- **C**'), ['A', 'B', 'C']);
});

test('anchors ignore empty and multiline bold', () => {
  assert.deepEqual(anchorsOfText('**** **a**b** **x\ny**'), ['a']);
});

test('reference context after a full-width trigger', () => {
  assert.deepEqual(referenceContext('- **M**（针对：'), { partial: '', start: 11, close: '）' });
  assert.deepEqual(referenceContext('- **M**（针对：可见'), { partial: '可见', start: 11, close: '）' });
  assert.deepEqual(referenceContext('- **M**（针对：`可见'), { partial: '可见', start: 11, close: '）' });
});

test('reference context after a half-width trigger', () => {
  assert.deepEqual(referenceContext('(解决: A'), { partial: 'A', start: 5, close: ')' });
});

test('reference context is null outside a reference', () => {
  assert.equal(referenceContext('- **M**'), null);
  assert.equal(referenceContext('text (针对 A'), null);
  assert.equal(referenceContext('（针对：A）'), null);
});

test('the completion text closes the reference and replaces the partial', () => {
  const line = '- **M**（针对：可见';
  const ctx = referenceContext(line)!;
  assert.equal(line.slice(0, ctx.start) + '`可见光图像分辨率受限`' + ctx.close, '- **M**（针对：`可见光图像分辨率受限`）');
});
