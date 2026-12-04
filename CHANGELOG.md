# Changelog

## 0.9.0

- **Read / Edit mode on a keystroke.** `R` switches the logic reader to read mode (a drag pans, text cannot be selected) and `E` to edit mode (text can be selected, copied and annotated); the toolbar buttons now show the letter next to their label. A plain letter is only taken when no modifier is down and nothing is being typed into, so the annotation textarea and the map's own keys are untouched. Each switch flashes a one-line toast, because the two modes look identical otherwise.
- **The same switch as commands.** `marklane.logicMode.read` / `.edit` / `.toggle` are on `Ctrl/Cmd+Alt+R`, `Ctrl/Cmd+Alt+Shift+E` and `Ctrl/Cmd+Alt+E`, scoped to a Marklane editor, so the mode is reachable when the keyboard is in the PDF panel or a text editor — and rebindable like any other command.

## 0.8.0


- **Annotations on a stretch of text.** In Edit mode, select a phrase inside a card and press **Note**: the words get a highlighter mark with a dotted underline, and the note shows when the mouse rests on them; clicking the mark edits or deletes it. Notes are stored beside the document (workspace state), so the Markdown stays a plain note — at the cost of not travelling with the file.
- **Box selection and group moves.** Left-dragging the empty canvas used to do nothing; it now draws a dashed box that picks every card it touches. Dragging any picked card moves the whole set by the same delta, `Shift`-click adds or removes one, `Esc` or a click on empty space clears, and the count line reports `N selected`. Panning stays on the middle button.
- **Notes survive the layout.** A note is keyed by the card's text, its rank among identical cards and offsets into the rendered text, so folding, resizing, switching Ours/Baseline or re-parsing the document does not lose it; a note whose quote was edited away is skipped rather than misplaced.

## 0.7.0


- **Baseline diagnosis.** `【Baseline · 优秀】` / `【Baseline · 沿用】` now renders as a solid green card with a `✓ 优秀` badge: the part of the old method that is kept. `【Baseline · 待改进】` / `【Baseline · 瓶颈】` renders dashed coral with a `⚠ 待改进` badge: the bottleneck a new architecture has to answer. Plain `【Baseline】` keeps the neutral comparison box, and the badge repeats the writer's own word instead of forcing a fixed vocabulary.
- **`【Ref】` prior-work trees and `【印证】` evidence cards.** A `【Ref】` subtree is drawn as a literature rail — book badge, quieter background, its own lane position — and every `【印证】` / `【佐证】` child becomes a shield-badged evidence card, one paper per card, so several papers can back the same method. A Ref tree is not a Baseline: it stays on screen when the old method is hidden.
- **`替代：` and the evolution arrow.** A leaf can now say what it replaces and what backs it up in one parenthesis: ``（回应：`A`，替代：`旧模块`，引入：`Ref R1`）``. The replaced Baseline and the Ours get a light dotted coral arrow between them; hiding the Baseline fades the old cards and the arrow out together, leaving the new architecture plus its evidence. One parenthesis now parses several `key：anchor` pairs instead of treating the rest as more anchors of the first trigger.
- **Ours breaks out of the Baseline.** An `【Ours】` written *under* a `【Baseline】` is hoisted to sibling level while parsing, so it keeps its whole subtree and survives hiding the baseline — the old parenting no longer buries the replacement.

## 0.6.0


- **A reader of its own, split beside the diagram.** A page chip now opens Marklane's built-in PDF reader in the next column instead of handing the file to another extension: PDF.js runs in the panel (`media/pdfviewer.js`, bundled from `pdfjs-dist`), so the diagram stays visible on the left while the paper scrolls on the right. The panel is reused — clicking chip after chip retargets it rather than stacking one tab per page — and it opens with `preserveFocus`, so the map keeps the keyboard.
- **Line-accurate provenance.** `#page=4&search=cross-modal%20alignment` no longer stops at the page: the reader reads the text layer, matches the quote after folding away spacing, ligatures, punctuation and the hyphens PDF.js leaves in broken words, then scrolls to the sentence and underlines just its characters — not the whole line, which is what PDF.js reports as one run. `&pos=62` now scrolls inside the page instead of stopping at the top of it.
- **`&quote=` is `&search=`.** Links exported by citation tools spell the phrase `quote=`, which used to parse as a page-only link: the reader jumped and nothing was highlighted. `quote`, `text` and `phrase` are now accepted alongside `search`, and a topic may carry several provenance links (one chip each, `|`-separated) — the leaf decides which passage, not the first link on the line.
- **A wrong page is no longer a dead end.** If the phrase is not on the page written in the link, the reader keeps looking through the rest of the paper and says which page it actually found; `&pos=` is suggested when a page has no text layer at all.
- **Reader controls.** Page stepper, `⌘/Ctrl`-wheel or `−`/`+` zoom, fit-width, `◐` to invert the paper for a dark room, and `↗` to hand the file to the editor's PDF app for the tools the panel does not have.
- **`marklane.pdf.viewer`** — `panel` (default), `editor` (an installed PDF extension, in the column beside the note) or `external` (the system app). The old behaviour is one setting away, and the `editor` / `external` path is unchanged, deduplication included.

## 0.5.0

- **Three-lane logic reader.** A file with one H1 and three H2s meaning Problem / Solve / Result now opens as three macro lanes instead of a mind map: the H1 is the **This Paper** entry card at the left, each lane is a left-to-right tree, and anything else falls back to the ordinary mind map. The four cards form one sequence: This Paper feeds Problem, then one arrow per gutter carries the eye to Solve and to Result, so the lanes are steps rather than three children of the root.
- **Zero new syntax.** The first `**bold**` phrase of an item is its anchor; `【Baseline】` / `【Ours】` / `【Ours · 替换】` become the two comparison leaves, Baseline above Ours; `（针对：`anchor`）` / `（解决：…）` / `（验证：…）` / `（对应：…）` / `（->…）` become dashed causal arrows, with the parentheses hidden on the map. Fuzzy matching finds an anchor from a shorter phrase.
- **Ours / Baseline** view switch, **Show the original method** toggle, per-lane collapse (its causal arrows go with it), and per-topic fold badges that show the number of hidden topics. **Fold all** in the top bar collapses every branch in every lane in one click, and the same button opens them all again.
- **One card width for every topic**, at any depth, and it is adjustable: drag a lane's right edge to widen or narrow all the cards at once, or drag the This Paper card's own edge to resize just the title. Double-click a grip to return to the default; both widths are remembered.
- **Select / Edit.** Select (default) makes card text unselectable, so a drag anywhere pans the canvas instead of starting a text selection. Edit lets you select and copy text. Double-click a topic to fold or unfold its children; in Edit mode the double-click goes to the text instead.
- **Solve reads right to left.** The Solve lane is mirrored: modules sit on the right edge and their children step left toward Problem, so a method and the problem it answers line up on the same band. Because every tree is right-aligned, Solve's depth columns align exactly.
- **PDF provenance fixes.** The search phrase was encoded once when the link was parsed and again when VS Code built the URI, so the reader searched for `%20` instead of a space and never found the passage; fragments are now kept raw and encoded once by `Uri.with`. A PDF opens in one preview tab (and a double-click is debounced) instead of stacking a tab per page, and a missing `./paper.pdf` says so rather than opening a browser error page.
- **PDF provenance.** A topic may carry a normal Markdown link to the paper, `[P.4](./paper.pdf#page=4&search=...)`; the reader shows it as a page chip and opens the PDF at that page, using a search phrase for a text PDF or a vertical position for a scan. The Markdown is unchanged, and a relative `./paper.pdf` is resolved against the note.
- **References are links, not flows.** They are drawn in their own purple, with no arrowhead, and they join the two cards on whichever sides face each other — which is what keeps a mirrored Solve readable.
- **Fold a whole lane to one card.** Clicking a lane header collapses that column into a single parent card (number, name, count, +) instead of a thin strip; clicking the card brings the lane back. Hovering a module now lights everything under it — Baseline, Ours and their deeper children — together with the Problem → Result chain it belongs to.
- **Spotlight:** rest the mouse on any topic, down to a third-level leaf, or click it to trace the whole Problem → Solve → Result chain; unrelated topics and arrows fade to 15%.
- **Completion:** after `（针对：`, `（解决：`, `（验证：` or `（对应：`, a completion lists every bold anchor in the document and inserts it with its closing parenthesis.
- The logic view pans, zooms and fits like the map; light and dark themes, English and Simplified Chinese.
- **Cards can be moved.** Drag any card in the reader to nudge it out of its computed slot; its branch and reference links follow. **Reset layout** in the toolbar puts every card back. The wheel zooms around the cursor, middle-drag pans, and a left drag on empty canvas no longer moves the view.
- **Floating command bar.** The reader's top bar is now one rounded capsule over the canvas, icon over label, like the mind map's toolbar: Ours / Baseline, show baseline, select / edit, fold all, reset, Markdown, zoom and the node count.
- **Dark-theme contrast.** Cards used to be darker than the lane they sat on, so the reader read as a grid of holes. Page, lane and card now step up in luminance, cards get their own border, Baseline cards a faint fill and 0.92 text, and thin reference links are stronger. The light theme gets a pale grey lane so white cards separate too.
- **Anchors without bold.** A topic that starts with `问题 P1` / `子问题 P1.2` / `方案 S1` / `结果 R1` can be referenced by that number; `回应：` joins the trigger words. A topic may answer to both its bold phrase and its number.
- **Edges carry hierarchy.** A lane-to-lane link is drawn at 2 px, a link between deeper topics at 1.3 px and 45% opacity, so the argument stays readable while the detail recedes.
- **Folding never leaves a dangling line.** When a topic is folded, an edge that pointed at a hidden child re-attaches to the nearest visible parent and returns to the child when it is opened again.

## 0.4.0

- Ask AI: right-click a topic → **Ask AI…** (the first item) opens a panel where you ask about the topic. The answer streams in and ends with one suggested change to the topic, shown as a diff: **Apply** writes it as one undoable edit, **Dismiss** skips it. Conversations are kept per topic while the editor is open.
- Ask AI about several topics at once: select them (Shift/Cmd-click or drag), then right-click → **Ask AI…** or click **Ask AI** in the toolbar. The model sees each topic with where it is; its suggestion can rewrite any of them, shown as one diff per topic, and **Apply** changes them all in one undoable edit.
- **Ask AI** at the right end of the toolbar opens the panel for the selected topic, or brings back the conversation you hid. In the panel, » (top left, or `Esc`) hides it: the conversation is kept and an answer goes on, with a dot on the toolbar button; + (top right) clears every conversation and starts a new one, which is about the topic selected when you send the first question. Selecting another topic offers **Ask about this** above the input. The panel shows who will answer next and with which model, and can be widened by dragging its left edge (remembered).
- Notes are yellow stickies: resting the mouse on a note icon shows the note rendered (code highlighted, no Markdown marks) right under the icon; clicking the icon edits it in place.
- Only a note that is only code is drawn on the map; a note that mixes text and code stays a note, so its code no longer appears apart from the words about it.
- Who answers: Claude Code on your Claude login, then Codex on your ChatGPT login, then the Anthropic API with a key you enter (kept in VS Code's secret storage). Setting `marklane.ai.provider` picks one; the CLIs run without your local settings, memory, hooks, MCP servers or tools.

## 0.3.0

- Code blocks on the map: a fenced code block in a topic's note is shown under the topic, syntax-highlighted (highlight.js, light and dark colors), with the language and a **Copy** button on hover.
- Edit code in place: double-click a code block and type in it, with live highlighting, a language field, and `Tab` / `Shift+Tab` / `Enter` indenting like a code editor. `Esc`, `Cmd+Enter` or a click on the map saves.
- Type ```` ``` ```` (or `···` / `｀｀｀` from a Chinese input method) at the end of a topic's text and it becomes a code block, as in Notion; `Backspace` in the empty block goes back to the text.
- **Code** in the toolbar edits the topic's first code block or adds one; right-click a topic → **Insert Code Block**; right-click a code block to edit, copy or delete it. New blocks start in the language used most in the file.
- In the note editor (`F4`), code blocks indent like a code editor too, and a note with code gets a wider editor.
- Fixed: a code block left without its closing fence no longer takes in every topic after it when the note is saved; empty code blocks are removed.
- Fixed: **Note** and **Link** in the toolbar now put the cursor in the note or link field (typing went to the topic's text).

## 0.2.0

- Spell check for English while you edit a topic or a note: misspelled words get a wavy underline, and resting the mouse on one offers replacements and **Add to Dictionary**. The dictionary is part of the extension, so it works offline. Settings: `marklane.spellCheck.enabled`, `marklane.spellCheck.userWords`.
- Drag a topic's outer edge to set the width its text wraps at; double-click the edge to go back to the default.
- `Cmd+B` / `Cmd+I` / `Cmd+U` for bold, italic and underline: on the selected text while editing, or on the whole text of the selected topics.
- Topics grow wider before their text wraps, and the wrap widths are settings (`marklane.topicMaxWidth.*`).
- **Expand All** and **Collapse All** in the toolbar; narrow editors get an icon-only toolbar.
- Fixed: undo, redo and select-all now work inside the text being edited, and a topic's text can be cleared.
- Fixed: **Edit Note** and **Add Link** chosen from the right-click menu now put the cursor in the note or link field.
- Fixed: in the Ink theme, branch lines no longer run through the central topic's text.

## 0.1.0

First release.

- Open any Markdown file as a mind map; edits in the map are written back to the Markdown, and edits to the text show up in the map.
- Mind map, logic chart (right or left) and org chart structures; Rainbow, Fresh, Business, Ink, Midnight and Auto themes; curved, elbow or straight branch lines.
- Keyboard-first editing, drag and drop with explicit placement, box selection and group actions.
- Images in topics (insert, paste, drop, resize), notes, task checkboxes, links and inline formatting.
- Side-by-side source with synced selection.
- English and Simplified Chinese interface.
