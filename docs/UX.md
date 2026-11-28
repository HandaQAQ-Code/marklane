# UX notes

Design decisions behind features, written before building them.

## Code blocks (0.3.0)

**Goal.** Code is readable on the map itself, the way an image is: notes for a programming course should show the snippet next to the idea, not behind a note icon.

**Format.** Unchanged. A fenced code block under a topic is part of that topic's note, so old files show their code without any edit, and other Markdown tools see ordinary Markdown.

**On the map**
- Every non-empty fenced block of the note is drawn under the topic text, in order, inside the topic box (layout measures it like an image).
- Highlighted with highlight.js (core plus ~30 common languages, aliases such as `py`, `sh`, `zsh`). No language or an unknown one: plain text. No auto-detection: it guesses wrong on short snippets.
- Colors: GitHub light / dark token colors, picked by the theme's darkness; the block has its own background so it reads on filled main topics too.
- Lines wrap (no horizontal scroll: the wheel pans the map). Max width ~88 columns; a topic with a dragged width wraps the code at that width.
- A subtopic with code aligns its text to the code's edge (left, or right on the left side of the map); main and central topics stay centered.
- Language name and Copy appear only on hover, over the end of the first line, so the map carries no extra chrome. Copy copies the code without fences and says "Copied" for 1.2 s.
- The note icon stands for the rest of the note: hidden when the note is only code; its tooltip shows the prose without the code.
- No line limit and no per-block folding: fold the parent topic to hide a long snippet.

**Editing in place** (asked for after the first version opened the note panel: "直接在灰色代码块内部编辑")
- The block itself becomes the editor: a transparent textarea over the highlighted copy (same font, padding, wrapping), so it looks the same while typing; highlighting and the map layout update on every keystroke. Border turns the selection blue. A footer row inside the block holds the language field (suggestions from a datalist) and "Esc or ⌘↵ to finish". The hover bar (language / Copy) is hidden while editing.
- Ways in: double-click a block (cursor at the clicked character); right-click a block → Edit Code; toolbar **Code** → the topic's first block (cursor at the end), or a new empty block when it has none; right-click a topic → Insert Code Block → always a new block after its other code.
- Typing ``` at the end of a topic's text (he asked: "连续输入```的时候，就应该直接展示出代码块") turns it into a code block at once, as in Notion: the marks are removed, the text is saved and a new block under the topic opens for typing. With the Pinyin input method the backtick key gives `·`, so `···` and full-width `｀｀｀` count too. Typed over a selected topic (which would replace its text), the text is kept; on a new topic the text becomes empty and the topic is only code (its empty text line is hidden; F2 still edits it). Backspace in that empty block removes it and goes back to editing the text. Not inside a code block, the language field or the note editor. A fourth mark (pasted) does not trigger.
- No language guessing: highlight.js auto-detection got 3 of 26 real snippets right (0 of the 18 Python blocks of the PyTorch notes: Makefile, Lua, INI…), so a new block takes the file's usual language and the field is there to change it.
- A new block starts in the language used most in the file (a tie: the later one) — "the last one used" picked markdown for a Python file because of one later block.
- Keys: Tab / Shift+Tab indent / outdent (selected lines, or to the next stop); Enter keeps the indentation, one level deeper after `{` `(` `[`, and after `:` only in Python / YAML (in Markdown "Use:" must not indent). The indent unit is the smallest indent the block already uses (2–8 spaces or a tab), else 4. Cmd+Z / Shift+Cmd+Z / Cmd+A work inside the block. In the language field Enter goes back to the code.
- Finishing saves: Esc, Cmd+Enter, a click anywhere else on the map, the toolbar, starting another edit, or the focus leaving the block. Switching to another app does not finish. There is no cancel: Cmd+Z inside the block, or undo after.
- Saving is one document edit, only when the code or language changed. An empty block is removed. The fence keeps its style, indentation and the rest of its info string; it grows longer when the code holds a line that would close it.
- Right-click inside the editing block shows the webview's own Cut / Copy / Paste menu; right-click a block that is not being edited shows Edit Code (Double-click) / Copy Code / Delete Code Block.
- If the same note changes elsewhere (the Markdown edited beside the map) while a block is being edited, the file wins and the draft is dropped.

**Note editor (F4)** still edits the whole note, code included: it gets wider (580 × 340) while the note contains a fence, code blocks indent with the same keys, and on closing empty blocks are removed and a block without a closing fence is closed — otherwise it would take in every topic after it when the file is read again.

**Not done**
- No math rendering, no line numbers, no per-block folding.
