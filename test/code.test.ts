import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendBlock, blockAt, codeBlocks, fenceFor, indentLines, indentUnit, newlineIndent, noteProse, removeBlock, replaceBlock, tidyNote, usualLang, fenceTrigger } from '../src/shared/code';
import { escapeNote, parseMarkdown, serializeDoc } from '../src/shared/markdown';

const note = ['Why it matters.', '', '```python', 'import torch', '', 'x = torch.ones(2)', '```', '', 'More text.', '', '~~~', 'plain', '~~~'].join('\n');

test('finds fenced code blocks with their language and offsets', () => {
  const bs = codeBlocks(note);
  assert.equal(bs.length, 2);
  assert.deepEqual(
    bs.map(b => [b.lang, b.code, b.closed]),
    [
      ['python', 'import torch\n\nx = torch.ones(2)', true],
      ['', 'plain', true],
    ],
  );
  assert.equal(note.slice(bs[0].from, bs[0].to), bs[0].code);
  assert.equal(note.slice(bs[0].start, bs[0].end), '```python\nimport torch\n\nx = torch.ones(2)\n```');
});

test('reads the info string and fence rules like CommonMark', () => {
  assert.equal(codeBlocks('```{.py}\nx\n```')[0].lang, 'py');
  assert.equal(codeBlocks('``` js title="a"\nx\n```')[0].lang, 'js');
  // a closing fence must be at least as long and of the same character
  assert.equal(codeBlocks('````\na\n```\nb\n````')[0].code, 'a\n```\nb');
  assert.equal(codeBlocks('```\na\n~~~\n```')[0].code, 'a\n~~~');
  // backticks in a backtick info string: inline code, not a fence
  assert.equal(codeBlocks('```a`b```').length, 0);
  // indented fence: its indentation is removed from the code
  assert.equal(codeBlocks('  ```\n  x\n    y\n  ```')[0].code, 'x\n  y');
  // four spaces: an indented code block, not a fence
  assert.equal(codeBlocks('    ```\n    x').length, 0);
});

test('an open block runs to the end of the note', () => {
  const b = codeBlocks('text\n```py\na = 1\nb = 2')[0];
  assert.equal(b.closed, false);
  assert.equal(b.code, 'a = 1\nb = 2');
  assert.equal(codeBlocks('```py')[0].code, '');
});

test('prose is the note without its code', () => {
  assert.equal(noteProse(note), 'Why it matters.\n\nMore text.');
  assert.equal(noteProse('```\nx\n```'), '');
  assert.equal(noteProse('just text'), 'just text');
});

test('tidyNote closes an open block and drops empty ones', () => {
  assert.equal(tidyNote('a\n\n```python\nx = 1'), 'a\n\n```python\nx = 1\n```');
  assert.equal(tidyNote('a\n\n````\nx'), 'a\n\n````\nx\n````');
  assert.equal(tidyNote('a\n\n```python\n\n```'), 'a');
  assert.equal(tidyNote('```python\n\n```'), '');
  assert.equal(tidyNote('a\n\n```js\n   \n```\n\nb'), 'a\n\nb');
  assert.equal(tidyNote('a\n\n```py\n'), 'a');
  assert.equal(tidyNote(note), note);
});

test('a note with an open block no longer swallows the topics after it', () => {
  const doc = parseMarkdown('# Map\n\n## A\n\n## B\n', { rootText: 'x' });
  const a = doc.root.children[0];
  a.note = escapeNote(tidyNote('```python\n# a comment\nx = 1'));
  const md = serializeDoc(doc, { headingLevels: 2 }).text;
  const again = parseMarkdown(md, { rootText: 'x' });
  assert.deepEqual(again.root.children.map(n => n.text), ['A', 'B']);
  assert.equal(again.root.children[0].note, '```python\n# a comment\nx = 1\n```');
});

test('usualLang is the language used most, the later one on a tie', () => {
  assert.equal(usualLang(['```python\na\n```', '```python\nb\n```', '```markdown\nc\n```', '```\nd\n```']), 'python');
  assert.equal(usualLang([undefined, '```js\na\n```', 'x', '```python\nc\n```']), 'python');
  assert.equal(usualLang(['no code']), '');
});

test('blockAt only answers inside the code', () => {
  const at = (s: string) => blockAt(note, note.indexOf(s))?.lang;
  assert.equal(at('import'), 'python');
  assert.equal(at('x = torch'), 'python');
  assert.equal(at('Why'), undefined);
  assert.equal(at('```python'), undefined);
  // an empty block: the cursor sits on its empty line
  const empty = '```py\n\n```';
  assert.equal(blockAt(empty, 6)?.lang, 'py');
});

test('indentUnit follows the code', () => {
  assert.equal(indentUnit('def f():\n  return 1'), '  ');
  assert.equal(indentUnit('if x:\n    y\n        z'), '    ');
  assert.equal(indentUnit('a\n\tb'), '\t');
  assert.equal(indentUnit('a = 1'), '    ');
});

/** `|` marks the selection, as in format.test.ts. */
function indent(marked: string, outdent = false, unit = '    '): string {
  const start = marked.indexOf('|');
  const second = marked.indexOf('|', start + 1);
  const end = second < 0 ? start : second - 1;
  const text = marked.replace(/\|/g, '');
  const r = indentLines(text, start, end, unit, outdent);
  return r.start === r.end ? r.text.slice(0, r.start) + '|' + r.text.slice(r.start) : r.text.slice(0, r.start) + '|' + r.text.slice(r.start, r.end) + '|' + r.text.slice(r.end);
}

test('Tab without a selection pads to the next indent stop', () => {
  assert.equal(indent('x = 1\n|y'), 'x = 1\n    |y');
  assert.equal(indent('ab|c'), 'ab  |c');
  assert.equal(indent('ab|c', false, '\t'), 'ab\t|c');
});

test('Tab and Shift+Tab with a selection move whole lines', () => {
  assert.equal(indent('|a\nb|\nc'), '    |a\n    b|\nc');
  assert.equal(indent('a\n|b\n\nc|'), 'a\n    |b\n\n    c|');
  // a selection ending at the start of a line leaves that line alone
  assert.equal(indent('|a\n|b'), '    |a\n|b');
  assert.equal(indent('    |a\n    b|', true), '|a\nb|');
  assert.equal(indent('  a|', true), 'a|');
  assert.equal(indent('a|', true), 'a|');
  assert.equal(indent('x\n\t|y', true, '\t'), 'x\n|y');
});

test('Enter keeps the indentation and goes deeper after a bracket, or a colon in Python / YAML', () => {
  assert.equal(newlineIndent('def f(x):', 9, '    ', 'python'), '\n    ');
  assert.equal(newlineIndent('Use:', 4, '    ', 'markdown'), '\n');
  assert.equal(newlineIndent('key:', 4, '  ', 'yaml'), '\n  ');
  assert.equal(newlineIndent('    y = 1', 9, '    '), '\n    ');
  assert.equal(newlineIndent('    items = [', 13, '    '), '\n        ');
  assert.equal(newlineIndent('x', 1, '  '), '\n');
});

test('replaceBlock rewrites one block and keeps the rest of the note', () => {
  const n = 'Intro\n\n```python title="a"\nx = 1\n```\n\nAfter\n\n~~~\nplain\n~~~';
  assert.equal(replaceBlock(n, 0, 'x = 2\ny = 3', 'python'), 'Intro\n\n```python title="a"\nx = 2\ny = 3\n```\n\nAfter\n\n~~~\nplain\n~~~');
  assert.equal(replaceBlock(n, 0, 'x = 1', 'py'), 'Intro\n\n```py title="a"\nx = 1\n```\n\nAfter\n\n~~~\nplain\n~~~');
  assert.equal(replaceBlock(n, 1, 'still plain', ''), 'Intro\n\n```python title="a"\nx = 1\n```\n\nAfter\n\n~~~\nstill plain\n~~~');
  // an empty block gets its code; an open block gets closed
  assert.equal(replaceBlock('```js\n```', 0, 'a()', 'js'), '```js\na()\n```');
  assert.equal(replaceBlock('t\n```js\nold', 0, 'new', 'js'), 't\n```js\nnew\n```');
  // indented fence: the code lines get the indentation back
  assert.equal(replaceBlock('  ```\n  a\n  ```', 0, 'b\n\nc', ''), '  ```\n  b\n\n  c\n  ```');
  // the result reads back as the same code
  const back = codeBlocks(replaceBlock(n, 0, 'if x:\n    y', 'python'))[0];
  assert.deepEqual([back.lang, back.code], ['python', 'if x:\n    y']);
});

test('a fence grows when the code holds a line that would close it', () => {
  assert.equal(fenceFor('a\n```\nb'), '````');
  assert.equal(fenceFor('a\n```python\nb'), '```');
  assert.equal(fenceFor('~~~', '~~~'), '~~~~');
  const md = appendBlock('', 'Markdown:\n```\ncode\n```', 'markdown');
  assert.equal(md, '````markdown\nMarkdown:\n```\ncode\n```\n````');
  assert.equal(codeBlocks(md)[0].code, 'Markdown:\n```\ncode\n```');
});

test('appendBlock and removeBlock', () => {
  assert.equal(appendBlock('', 'x', 'py'), '```py\nx\n```');
  assert.equal(appendBlock('Text\n\n', '', 'py'), 'Text\n\n```py\n```');
  assert.equal(removeBlock('Text\n\n```py\nx\n```\n\nMore', 0), 'Text\n\nMore');
  assert.equal(removeBlock('```py\nx\n```', 0), '');
});

test('typing three backticks (or ··· / ｀｀｀ from a Chinese input method) starts a code block', () => {
  assert.equal(fenceTrigger('```'), '');
  assert.equal(fenceTrigger('训练循环 ```'), '训练循环');
  assert.equal(fenceTrigger('训练循环···'), '训练循环');
  assert.equal(fenceTrigger('｀｀｀'), '');
  assert.equal(fenceTrigger('``'), null);
  assert.equal(fenceTrigger('````'), null);
  assert.equal(fenceTrigger('a ``` b'), null);
  assert.equal(fenceTrigger('use `x`'), null);
});
