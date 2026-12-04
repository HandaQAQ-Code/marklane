import type { Layout, LineStyle } from './model';

/** noProvider: no Claude Code, no Codex, no API key; noKey / badKey: the API key is missing or refused. */
export type AiErrorKind = 'notFound' | 'login' | 'limit' | 'timeout' | 'cancelled' | 'noProvider' | 'noKey' | 'badKey' | 'other';
/** Who answered: Claude Code, Codex (GPT), or the Anthropic API. */
export type AiProvider = 'claude' | 'codex' | 'anthropic';
/** What happened with one source when none could answer. */
export interface AiAttempt {
  provider: AiProvider;
  kind: AiErrorKind;
  message: string;
}

/**
 * A note pinned to a stretch of text inside a logic card.
 *
 * The Markdown is never touched: a note is kept beside the document, keyed by
 * the card's own text (and its rank among identical cards) plus character
 * offsets into the *rendered* text, so it survives re-parsing and re-layout.
 */
export interface LogicNote {
  id: string;
  /** The card's text as parsed, without the role tag and the reference parentheses. */
  card: string;
  /** 0 for the first card with that text, 1 for the next, … */
  dup: number;
  /** Character offsets into the card's rendered text. */
  start: number;
  end: number;
  /** The selected substring as it was rendered, to find the range again after an edit. */
  text: string;
  note: string;
}

export interface MindConfig {  defaultLayout: Layout;
  defaultTheme: string;
  defaultLineStyle: LineStyle;
  headingLevels: number;
  syncSelection: boolean;
  /** Wrap widths in em (≈ one CJK character each) for the central topic, main topics and deeper topics. */
  topicMaxWidth?: { central: number; main: number; sub: number };
  /** Mark misspelled English words while editing. */
  spellCheck?: boolean;
}

export type ToWebview =
  | { type: 'init'; text: string; baseUri: string | null; fileName: string; config: MindConfig; lang: string; canSaveImages: boolean; aiWidth?: number; notes?: LogicNote[] }
  | { type: 'update'; text: string }
  | { type: 'ack'; text: string }
  | { type: 'config'; config: MindConfig }
  /** A command or shortcut asked the logic reader to change how text behaves. */
  | { type: 'logicMode'; mode: 'read' | 'edit' | 'toggle' }
  | { type: 'imageReady'; nodeId: string; src: string }
  | { type: 'selectLine'; line: number }
  /** Answer to 'spellCheck': `bad` are the misspelled ones of `words`. */
  | { type: 'spellResult'; words: string[]; bad: string[] }
  | { type: 'spellSuggestions'; word: string; suggestions: string[] }
  /** Ask AI: a new piece of the answer, the whole reply, or why it failed. */
  | { type: 'aiText'; id: string; text: string }
  | { type: 'aiDone'; id: string; text: string; provider: AiProvider; model?: string }
  /** Who will answer the next question, and with which model (shown under the input). */
  | { type: 'aiInfo'; provider: AiProvider | null; model: string }
  | { type: 'aiKeySaved' }
  | { type: 'aiError'; id: string; kind: AiErrorKind; message: string; provider?: AiProvider; tried?: AiAttempt[] };

export type FromWebview =
  | { type: 'ready' }
  | { type: 'edit'; text: string }
  | { type: 'pickImage'; nodeId: string }
  | { type: 'saveImage'; nodeId: string; name: string; mime: string; data: string }
  | { type: 'linkImages'; nodeId: string; uris: string[] }
  | { type: 'openLink'; href: string }
  /** Open a source PDF at a page, a search phrase, or a vertical position (scanned pages). */
  | { type: 'openPdf'; href: string; page?: number; search?: string; pos?: number }
  | { type: 'openImage'; src: string }
  | { type: 'openSource' }
  | { type: 'cleanupImages' }
  | { type: 'revealLine'; line: number }
  | { type: 'notify'; level: 'info' | 'warn' | 'error'; message: string }
  | { type: 'spellCheck'; words: string[] }
  | { type: 'spellSuggest'; word: string }
  /** Add a word to the user's dictionary. */
  | { type: 'spellAdd'; word: string }
  /** Ask AI about a topic (the system prompt is the extension's); cancel a running question. */
  | { type: 'aiAsk'; id: string; prompt: string }
  | { type: 'aiCancel'; id: string }
  /** Store an Anthropic API key for Ask AI (VS Code secret storage). */
  | { type: 'aiSetKey'; key: string }
  | { type: 'aiInfo' }
  | { type: 'openAiSettings' }
  /** The Ask AI panel was resized: remember its width. */
  | { type: 'aiWidth'; width: number }
  /** Annotations added, changed or removed in the logic reader. */
  | { type: 'saveLogicNotes'; notes: LogicNote[] };
