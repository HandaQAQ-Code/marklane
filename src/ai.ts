/**
 * Ask AI: who answers, in this order (setting thinkmark.ai.provider = auto):
 *   1. Claude Code (`claude -p`) on the user's own login,
 *   2. Codex (`codex exec`, GPT) on the user's ChatGPT login,
 *   3. the Anthropic API with a key the user enters (kept in VS Code's secret storage).
 * The next one is tried when one is missing, signed out or out of usage, as long as nothing has been
 * shown yet. The CLIs are made to behave like a bare model call: no settings, memory, hooks, MCP or
 * tools of this machine.
 */
import Anthropic from '@anthropic-ai/sdk';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { AiAttempt, AiErrorKind, AiProvider } from './shared/protocol';

export class AiError extends Error {
  /** Which source failed; for noProvider, what happened with each. */
  provider?: AiProvider;
  tried?: AiAttempt[];
  constructor(
    readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface AiRun {
  done: Promise<{ text: string; provider: AiProvider; model?: string }>;
  cancel(): void;
}

interface ProviderRun {
  done: Promise<string>;
  cancel(): void;
}

const TIMEOUT_MS = 5 * 60_000;
const KEY_SECRET = 'thinkmark.ai.anthropicApiKey';
const config = () => vscode.workspace.getConfiguration('thinkmark');
const home = os.homedir();
const expand = (p: string) => p.trim().replace(/^~(?=\/|$)/, home);

let secrets: vscode.SecretStorage | undefined;
let memory: vscode.Memento | undefined;
export function initAi(store: vscode.SecretStorage, state: vscode.Memento) {
  secrets = store;
  memory = state;
}

/** The model Claude Code really used last time, by what was asked for (a setting or alias like "opus"). */
const SEEN = 'thinkmark.ai.seenModels';
const seen = () => memory?.get<Record<string, string>>(SEEN) ?? {};
function rememberModel(asked: string, actual: string) {
  if (actual && seen()[asked] !== actual) void memory?.update(SEEN, { ...seen(), [asked]: actual });
}

export async function setApiKey(key: string) {
  await secrets?.store(KEY_SECRET, key.trim());
}

export async function forgetApiKey() {
  await secrets?.delete(KEY_SECRET);
}

function executable(candidates: string[]): string | undefined {
  for (const c of candidates.filter(Boolean)) {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {
      /* next */
    }
  }
  return undefined;
}

const onPath = (name: string) => (process.env.PATH ?? '').split(path.delimiter).map(d => path.join(d, process.platform === 'win32' ? `${name}.exe` : name));

/** Environment without a parent Claude Code session, plus the usual bin folders. */
function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_') || k === 'CLAUDE_CONFIG_DIR' || k.startsWith('ANTHROPIC_')) continue;
    env[k] = v;
  }
  env.PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', env.PATH].filter(Boolean).join(path.delimiter);
  return env;
}

function classify(text: string): AiError {
  if (/usage limit|rate limit|hit your limit|limit reached|out of extra usage|quota/i.test(text)) return new AiError('limit', text.split('|')[0].trim().slice(0, 300));
  if (/not logged in|log ?in|api key|authenticat|unauthori[sz]ed/i.test(text)) return new AiError('login', text.slice(0, 300));
  return new AiError('other', text.slice(0, 500) || 'the model returned an error');
}

/** Run a CLI that reads the prompt on stdin and writes JSON lines; `onLine` sees each line. */
function runCli(file: string, args: string[], env: NodeJS.ProcessEnv, stdin: string, onLine: (line: string) => void, finish: (code: number | null, stderr: string) => string): ProviderRun {
  let child: ChildProcess | undefined;
  let cancelled = false;
  const done = new Promise<string>((resolve, reject) => {
    const sandbox = path.join(os.tmpdir(), 'thinkmark-ai');
    fs.mkdirSync(sandbox, { recursive: true });
    const proc = (child = spawn(file, args, { cwd: sandbox, env, stdio: ['pipe', 'pipe', 'pipe'] }));
    let buffered = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      reject(new AiError('timeout', 'timed out'));
    }, TIMEOUT_MS);
    // decode as a stream: a character split across two chunks would otherwise turn into "�"
    proc.stdout!.setEncoding('utf8');
    proc.stderr!.setEncoding('utf8');
    proc.stdout!.on('data', (d: string) => {
      buffered += d;
      let nl: number;
      while ((nl = buffered.indexOf('\n')) >= 0) {
        onLine(buffered.slice(0, nl));
        buffered = buffered.slice(nl + 1);
      }
    });
    proc.stderr!.on('data', (d: string) => (stderr += d));
    proc.on('error', e => {
      clearTimeout(timer);
      reject(new AiError((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'notFound' : 'other', e.message));
    });
    proc.on('close', code => {
      clearTimeout(timer);
      if (buffered.trim()) onLine(buffered);
      if (cancelled) return reject(new AiError('cancelled', 'cancelled'));
      try {
        resolve(finish(code, stderr));
      } catch (e) {
        reject(e);
      }
    });
    proc.stdin!.end(stdin);
  });
  return {
    done,
    cancel() {
      cancelled = true;
      child?.kill('SIGTERM');
    },
  };
}

// ---------------------------------------------------------------- Claude Code

function findClaude(): string | undefined {
  return executable([expand(config().get<string>('ai.claudePath', '')), path.join(home, '.local/bin/claude'), path.join(home, '.claude/local/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', ...onPath('claude')]);
}

/** The login the Claude Code extension uses (Tandem-style account switching sets CLAUDE_CONFIG_DIR there). */
function claudeConfigDir(): string | undefined {
  const vars = vscode.workspace.getConfiguration('claudeCode').get<{ name?: string; value?: string }[]>('environmentVariables', []);
  const dir = Array.isArray(vars) ? vars.find(v => v?.name === 'CLAUDE_CONFIG_DIR')?.value : undefined;
  return dir?.trim() ? expand(dir) : undefined;
}

/** The model Claude Code will be asked for: our setting, else its own settings' "model" (e.g. "opus"), else "". */
function claudeModelAsked(): string {
  const set = config().get<string>('ai.claudeModel', '').trim();
  if (set) return set;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(claudeConfigDir() ?? path.join(home, '.claude'), 'settings.json'), 'utf8')) as { model?: string };
    return typeof s.model === 'string' ? s.model : '';
  } catch {
    return '';
  }
}

function askClaudeCode(system: string, prompt: string, onText: (t: string) => void, onModel: (m: string) => void): ProviderRun {
  const file = findClaude();
  if (!file) throw new AiError('notFound', 'claude not found');
  const env = baseEnv();
  Object.assign(env, {
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
    CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1',
    // also keeps the server-side advisor tool off, which otherwise comes along even with --tools ""
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
  });
  const dir = claudeConfigDir();
  if (dir) env.CLAUDE_CONFIG_DIR = dir;
  const model = config().get<string>('ai.claudeModel', '').trim();
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--system-prompt', system,
    '--setting-sources', '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--settings', JSON.stringify({ advisorModel: null }),
    '--tools', '',
  ];
  if (model) args.push('--model', model);
  let streamed = '';
  let result: { text: string; isError: boolean } | undefined;
  return runCli(
    file,
    args,
    env,
    prompt,
    line => {
      let e: { type?: string; event?: { type?: string; delta?: { type?: string; text?: string } }; result?: string; is_error?: boolean; subtype?: string; model?: string };
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (e.type === 'system' && e.subtype === 'init' && e.model) onModel(e.model);
      else if (e.type === 'stream_event' && e.event?.type === 'content_block_delta' && e.event.delta?.type === 'text_delta' && e.event.delta.text) {
        streamed += e.event.delta.text;
        onText(e.event.delta.text);
      } else if (e.type === 'result') result = { text: e.result ?? streamed, isError: !!e.is_error || !!e.subtype?.startsWith('error') };
    },
    (code, stderr) => {
      if (result && !result.isError) return result.text;
      throw classify(result?.text || stderr.trim() || `claude exited with code ${code}`);
    },
  );
}

// ---------------------------------------------------------------- Codex (GPT)

/** The newest Codex CLI: the VS Code Codex extension's copy (kept current), the Codex app's, then PATH. */
function findCodex(): string | undefined {
  const ext = path.join(home, '.vscode/extensions');
  let bundled: string[] = [];
  try {
    bundled = fs
      .readdirSync(ext)
      .filter(d => d.startsWith('openai.chatgpt-'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .flatMap(d => {
        try {
          return fs.readdirSync(path.join(ext, d, 'bin')).map(p => path.join(ext, d, 'bin', p, process.platform === 'win32' ? 'codex.exe' : 'codex'));
        } catch {
          return [];
        }
      });
  } catch {
    /* no extensions folder */
  }
  return executable([expand(config().get<string>('ai.codexPath', '')), ...bundled, '/Applications/Codex.app/Contents/Resources/codex-cli/bin/codex', '/opt/homebrew/bin/codex', ...onPath('codex')]);
}

/** Everything local Codex could use: shell, apps, browser, computer use, plugins… (only the ones this version knows). */
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'browser_use', 'browser_use_external', 'browser_annotation_api', 'computer_use', 'plugins', 'multi_agent', 'hooks', 'view_image', 'goals', 'in_app_browser', 'skill_search', 'tool_suggest', 'sleep_tool', 'in_app_local_automation', 'workspace_dependencies', 'skill_mcp_dependency_install', 'remote_plugin', 'image_generation', 'web_search'];
const codexFeatures = new Map<string, Set<string>>();

function featuresOf(codex: string): Set<string> {
  let known = codexFeatures.get(codex);
  if (!known) {
    const out = spawnSync(codex, ['features', 'list'], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 15_000 });
    known = new Set((out.stdout ?? '').split('\n').map(l => l.trim().split(/\s+/)[0]).filter(Boolean));
    codexFeatures.set(codex, known);
  }
  return known;
}

function askCodex(system: string, prompt: string): ProviderRun {
  const file = findCodex();
  if (!file) throw new AiError('notFound', 'codex not found');
  const args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only'];
  const model = config().get<string>('ai.gptModel', '').trim();
  if (model) args.push('-m', model);
  const known = featuresOf(file);
  for (const f of CODEX_OFF) if (known.has(f)) args.push('--disable', f);
  let last: string | undefined;
  let failure: string | undefined;
  return runCli(
    file,
    args,
    baseEnv(),
    // codex has no separate system prompt: the instructions go first
    `<instructions>\n${system}\n</instructions>\n\n${prompt}`,
    line => {
      let e: { type?: string; item?: { type?: string; text?: string }; error?: { message?: string }; message?: string };
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (e.type === 'item.completed' && e.item?.type === 'agent_message') last = e.item.text;
      else if (e.type === 'turn.failed') failure = e.error?.message ?? 'turn failed';
      else if (e.type === 'error') failure = failure ?? e.message;
    },
    (code, stderr) => {
      if (last) return last;
      throw classify(failure || stderr.trim().slice(-300) || `codex exited with code ${code}`);
    },
  );
}

// ---------------------------------------------------------------- Anthropic API

/** Models that take the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1']);

function apiModel(): string {
  return config().get<string>('ai.apiModel', 'claude-opus-5-5').trim() || 'claude-opus-5-5';
}

function askAnthropic(system: string, prompt: string, onText: (t: string) => void, onModel: (m: string) => void, apiKey: string): ProviderRun {
  const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS });
  const model = apiModel();
  const fallback = FALLBACK_MODELS.has(model);
  const stream = client.beta.messages.stream({
    model,
    max_tokens: 64000,
    system,
    messages: [{ role: 'user', content: prompt }],
    // if the model declines on policy grounds, the API continues on a fallback model in the same call
    ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  });
  let cancelled = false;
  const done = (async () => {
    try {
      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onText(event.delta.text);
      }
      const message = await stream.finalMessage();
      onModel(message.model);
      if (message.stop_reason === 'refusal') throw new AiError('other', 'The model declined to answer this.');
      return message.content.map(b => (b.type === 'text' ? b.text : '')).join('');
    } catch (e) {
      if (e instanceof AiError) throw e;
      if (cancelled) throw new AiError('cancelled', 'cancelled');
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AiError('badKey', e.message);
      if (e instanceof Anthropic.RateLimitError) throw new AiError('limit', e.message);
      if (e instanceof Anthropic.APIConnectionError) throw new AiError('other', `Could not reach the Anthropic API: ${e.message}`);
      if (e instanceof Anthropic.APIError) throw new AiError('other', e.message);
      throw new AiError('other', e instanceof Error ? e.message : String(e));
    }
  })();
  return {
    done,
    cancel() {
      cancelled = true;
      stream.abort();
    },
  };
}

// ---------------------------------------------------------------- the chain

/** Ask one question; `onText` gets each new piece of the answer as it arrives (Codex answers all at once). */
export function askAI(system: string, prompt: string, onText: (text: string) => void): AiRun {
  const choice = config().get<string>('ai.provider', 'auto');
  const order: AiProvider[] = choice === 'claude' || choice === 'codex' || choice === 'anthropic' ? [choice] : ['claude', 'codex', 'anthropic'];
  let current: ProviderRun | undefined;
  let cancelled = false;
  let shown = false;
  let model: string | undefined;
  const done = (async () => {
    const tried: AiAttempt[] = [];
    for (const provider of order) {
      if (cancelled) throw new AiError('cancelled', 'cancelled');
      try {
        const forward = (t: string) => {
          shown = true;
          onText(t);
        };
        model = undefined;
        if (provider === 'claude') {
          const asked = claudeModelAsked();
          current = askClaudeCode(system, prompt, forward, m => {
            model = m;
            rememberModel(asked, m);
          });
        } else if (provider === 'codex') {
          current = askCodex(system, prompt);
          model = codexModel();
        } else {
          const key = await secrets?.get(KEY_SECRET);
          if (!key) throw new AiError('noKey', 'no API key');
          current = askAnthropic(system, prompt, forward, m => (model = m), key);
        }
        return { text: await current.done, provider, model };
      } catch (e) {
        const err = e instanceof AiError ? e : new AiError('other', e instanceof Error ? e.message : String(e));
        err.provider = provider;
        // once part of an answer is on screen, another source would start a different one
        if (err.kind === 'cancelled' || shown || order.length === 1) throw err;
        if (!['notFound', 'login', 'limit', 'noKey'].includes(err.kind)) throw err;
        tried.push({ provider, kind: err.kind, message: err.message });
      }
    }
    // nothing could answer and there is no API key: offer to enter one, saying what happened with each source
    const none = new AiError('noProvider', 'no AI available');
    none.tried = tried;
    throw none;
  })();
  return {
    done,
    cancel() {
      cancelled = true;
      current?.cancel();
    },
  };
}

// ---------------------------------------------------------------- who answers next

const codexDefaults = new Map<string, string>();

/** The model Codex will use: our setting, else the first model of the CLI's own catalog. */
function codexModel(): string {
  const set = config().get<string>('ai.gptModel', '').trim();
  if (set) return set;
  const file = findCodex();
  if (!file) return '';
  if (!codexDefaults.has(file)) {
    let name = '';
    try {
      const out = spawnSync(file, ['debug', 'models'], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 15_000, maxBuffer: 64 * 1024 * 1024 });
      const list = (JSON.parse(out.stdout) as { models?: { slug?: string; display_name?: string; priority?: number; visibility?: string }[] }).models ?? [];
      const shown = list.filter(m => m.visibility !== 'hide').sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
      name = shown[0]?.display_name ?? shown[0]?.slug ?? '';
    } catch {
      /* unknown */
    }
    codexDefaults.set(file, name);
  }
  return codexDefaults.get(file) ?? '';
}

/**
 * Who would answer the next question, and with which model, as far as can be told without asking: the
 * first source that is installed (or has a key), and the model it was last seen using.
 */
export async function aiInfo(): Promise<{ provider: AiProvider | null; model: string }> {
  const choice = config().get<string>('ai.provider', 'auto');
  const order: AiProvider[] = choice === 'claude' || choice === 'codex' || choice === 'anthropic' ? [choice] : ['claude', 'codex', 'anthropic'];
  for (const p of order) {
    if (p === 'claude' && findClaude()) {
      const asked = claudeModelAsked();
      return { provider: p, model: seen()[asked] ?? asked };
    }
    if (p === 'codex' && findCodex()) return { provider: p, model: codexModel() };
    if (p === 'anthropic' && (await secrets?.get(KEY_SECRET))) return { provider: p, model: apiModel() };
  }
  return { provider: null, model: '' };
}
