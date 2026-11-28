/**
 * Syntax highlighting for the code blocks shown on the map (highlight.js core with a set of common
 * languages, to keep the webview bundle small). Colors come from webview.css, per light / dark theme.
 */
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import lua from 'highlight.js/lib/languages/lua';
import makefile from 'highlight.js/lib/languages/makefile';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import r from 'highlight.js/lib/languages/r';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const languages = {
  bash, c, cpp, csharp, css, diff, dockerfile, go, ini, java, javascript, json, kotlin, lua, makefile,
  markdown, php, plaintext, python, r, ruby, rust, scss, shell, sql, swift, typescript, xml, yaml,
};
for (const [name, lang] of Object.entries(languages)) hljs.registerLanguage(name, lang);
// a few names people write that highlight.js does not know as aliases
hljs.registerAliases(['zsh', 'sh', 'console', 'terminal'], { languageName: 'bash' });
hljs.registerAliases(['toml'], { languageName: 'ini' });
hljs.registerAliases(['ipython', 'py3', 'pytorch'], { languageName: 'python' });

/** Suggestions for the language field of the code editor. */
export const CODE_LANGS = [
  'python', 'javascript', 'typescript', 'bash', 'json', 'sql', 'java', 'c', 'cpp', 'csharp', 'go', 'rust', 'kotlin',
  'swift', 'ruby', 'php', 'r', 'lua', 'yaml', 'toml', 'html', 'xml', 'css', 'scss', 'markdown', 'diff', 'dockerfile',
  'makefile', 'plaintext',
];

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HTML for a code block: highlighted when the language is known, plain (escaped) otherwise. */
export function highlightCode(code: string, lang: string): string {
  const name = lang && hljs.getLanguage(lang.toLowerCase()) ? lang.toLowerCase() : '';
  if (!name) return escapeHtml(code);
  try {
    return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(code);
  }
}

/** The language's display name ("python" → "Python"), or the info string as written. */
export function languageLabel(lang: string): string {
  return hljs.getLanguage(lang.toLowerCase())?.name ?? lang;
}
