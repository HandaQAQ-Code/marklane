# Changelog

## 0.3.0

- Code blocks on the map: a fenced code block in a topic's note is shown under the topic, syntax-highlighted (highlight.js, light and dark colors), with the language and a **Copy** button on hover.
- Edit code in place: double-click a code block and type in it, with live highlighting, a language field, and `Tab` / `Shift+Tab` / `Enter` indenting like a code editor. `Esc`, `Cmd+Enter` or a click on the map saves.
- Type ```` ``` ```` (or `···` / `｀｀｀` from a Chinese input method) at the end of a topic's text and it becomes a code block, as in Notion; `Backspace` in the empty block goes back to the text.
- **Code** in the toolbar edits the topic's first code block or adds one; right-click a topic → **Insert Code Block**; right-click a code block to edit, copy or delete it. New blocks start in the language used most in the file.
- In the note editor (`F4`), code blocks indent like a code editor too, and a note with code gets a wider editor.
- Fixed: a code block left without its closing fence no longer takes in every topic after it when the note is saved; empty code blocks are removed.
- Fixed: **Note** and **Link** in the toolbar now put the cursor in the note or link field (typing went to the topic's text).

## 0.2.0

- Spell check for English while you edit a topic or a note: misspelled words get a wavy underline, and resting the mouse on one offers replacements and **Add to Dictionary**. The dictionary is part of the extension, so it works offline. Settings: `thinkmark.spellCheck.enabled`, `thinkmark.spellCheck.userWords`.
- Drag a topic's outer edge to set the width its text wraps at; double-click the edge to go back to the default.
- `Cmd+B` / `Cmd+I` / `Cmd+U` for bold, italic and underline: on the selected text while editing, or on the whole text of the selected topics.
- Topics grow wider before their text wraps, and the wrap widths are settings (`thinkmark.topicMaxWidth.*`).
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
