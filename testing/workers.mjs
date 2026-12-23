// run.sh's checks of the Claude Code workers' transcripts, in every run whose
// coordinator started workers, and of the workers' output a loop run's
// coordinator read. OpenCode workers are left out (ADR 0008).
//
//   node workers.mjs read <transcript>
//   node workers.mjs problems < <read's JSON>
//   node workers.mjs dispatches < <coordinator's event log>
//   node workers.mjs worker-reads < <coordinator's event log>
//   node workers.mjs find <projects> <since> <dispatch>
//
// read prints, as JSON, what a worker's transcript holds: `dispatch`, the
// dispatch id (ctx_…) in its brief, its first user message; `implement`,
// whether the brief, or the output of an `orca orchestration brief` call when
// the first message only points to it, carries the implement spec, the one
// that asks for the `tdd:` and `code-review:` lines; and `sends`, each Bash or PowerShell tool
// call that sends a worker_done, as its `tool`, its `command` and the
// `summary` written to .worker-done.md before it, null when none was.
//
// problems prints what is wrong with that transcript, one problem per line,
// or nothing: it sent no worker_done; a worker_done passes no --body-file
// with a path ending in .worker-done.md, or passes --body; or, in an
// implement worker's transcript, the summary before a worker_done has no
// `tdd:` or no `code-review:` line, or one with a control character (U+0000–
// U+001F or U+007F) after its label, as when a shell turned a backslash into
// a tab.
//
// dispatches prints each dispatch id in the coordinator's event log, from
// Claude Code or OpenCode, once, as `<dispatch> <agent>`: the agent the
// worker-start call that started it passed with --agent, the call whose
// result gives the id as its own dispatchId, or `unknown`, as when the
// coordinator kept worker-start's result in a variable. A dispatch under which
// a send call's result says Orca reopened a finished worker's session,
// `delivery=reopened followUpOf=<id>` as text or as --json, gets the first
// dispatch of that session, <id> or the one <id> reopened, as a third field:
// it runs in that session, so that dispatch's transcript holds its
// worker_done.
//
// worker-reads prints each `orca orchestration worker-read` the coordinator
// ran, in that log, as `<dispatch> <first> <command>`: the dispatch id it passed with
// --dispatch; the first dispatch of that one's session, itself unless Orca
// reopened it; and the whole shell command, on one line. Both ids are `hidden`
// when the call doesn't show one, as with a shell variable. A mention of
// worker-read, such as in a grep, counts too, rather than miss a call.
//
// find prints the path of each transcript of the worker <dispatch>: a .jsonl
// in any folder directly under Claude Code's projects folder <projects>,
// modified at or after <since>, an ISO time, whose brief, its first user
// message, holds the dispatch id. Orca reuses a worktree's folder name with
// -2, -3… suffixes, so a folder can hold many runs' transcripts, and the
// dispatch id, unlike the path, tells them apart.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

class Failure extends Error {}

const SHELLS = ['Bash', 'PowerShell'];
// A dispatch id in a text, a text that is one, and a command that starts a
// worker.
const DISPATCH = /ctx_[A-Za-z0-9]+/g;
const DISPATCH_ID = new RegExp(`^${DISPATCH.source}$`);
const WORKER_START = /orchestration\s+worker-start\b/;
// A command that sends a message, and one that prints a worker's brief.
const SEND = /orchestration\s+send\b/;
const BRIEF = /orchestration\s+brief\b/;
// Each worker-read in a command, with its arguments, up to the next command. It
// can come apart from `orchestration`, after a flag or a variable, but isn't
// part of a file's name.
const WORKER_READ = /(?<![\w./\\-])worker-read(?![\w./\\-])((?:>&|[^;|&)\n])*)/g;

// The events of a JSON Lines file, a line that isn't JSON aside.
function events(text) {
  const out = [];
  for (const line of text.split('\n')) {
    try {
      out.push(JSON.parse(line));
    } catch {
      // Not an event.
    }
  }
  return out;
}

// The text of a user message: a string, or its text blocks.
function messageText(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((c) => (c.type === 'text' ? c.text : '')).join('\n') : '';
}

// The text of a worker's brief, Orca's message that starts its session: its
// first user message with text, or '' when it has none.
function briefOf(all) {
  const brief = all.find((e) => e.type === 'user' && !e.isMeta && !e.isSidechain && messageText(e.message?.content).trim() !== '');
  return brief ? messageText(brief.message.content) : '';
}

// Whether <text> holds the dispatch id <dispatch> whole, not as the start of
// a longer id.
const holdsDispatch = (text, dispatch) => (text.match(DISPATCH) ?? []).includes(dispatch);

// The transcripts of the worker <dispatch> under Claude Code's projects folder
// <projects>, as paths below it: each .jsonl directly in one of its folders,
// modified at or after <since> (an ISO time), whose brief holds the dispatch
// id. A subagent's transcript, a folder deeper, never counts.
export function workerTranscripts(projects, since, dispatch) {
  const from = Date.parse(since);
  if (Number.isNaN(from)) throw new Failure(`${since} isn't a time`);
  if (!existsSync(projects)) return [];
  const out = [];
  for (const folder of readdirSync(projects, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const dir = `${projects}/${folder.name}`;
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith('.jsonl')) continue;
      const path = `${dir}/${file.name}`;
      if (statSync(path).mtimeMs < from) continue;
      if (holdsDispatch(briefOf(events(readFileSync(path, 'utf8'))), dispatch)) out.push(path);
    }
  }
  return out.sort();
}

// Whether a shell command sends a worker_done.
export function sendsWorkerDone(command) {
  return SEND.test(command) && /--type[=\s]+["']?worker_done\b/.test(command);
}

const isSummaryFile = (path) => /(^|[\\/])\.worker-done\.md$/.test(path ?? '');

// What a worker's transcript holds, from its text: see read above.
export function readTranscript(text) {
  const all = events(text);
  const briefText = briefOf(all);
  // The brief, and the output of each `orca orchestration brief` call, which
  // gives the brief when the first message only points to it.
  const specs = [briefText];
  const briefCalls = new Set();
  const sends = [];
  let summary = null;
  for (const e of all) {
    if (e.type === 'user' && !e.isSidechain && Array.isArray(e.message?.content)) {
      for (const c of e.message.content) if (c.type === 'tool_result' && briefCalls.has(c.tool_use_id)) specs.push(messageText(c.content));
    }
    if (e.type !== 'assistant' || e.isSidechain || !Array.isArray(e.message?.content)) continue;
    for (const c of e.message.content) {
      if (c.type !== 'tool_use') continue;
      const input = c.input ?? {};
      if (SHELLS.includes(c.name) && BRIEF.test(input.command ?? '')) briefCalls.add(c.id);
      if (c.name === 'Write' && isSummaryFile(input.file_path)) summary = input.content ?? '';
      else if (c.name === 'Edit' && isSummaryFile(input.file_path) && summary !== null && input.old_string) {
        summary = input.replace_all ? summary.split(input.old_string).join(input.new_string ?? '') : summary.replace(input.old_string, () => input.new_string ?? '');
      } else if (SHELLS.includes(c.name) && typeof input.command === 'string' && sendsWorkerDone(input.command)) {
        sends.push({ tool: c.name, command: input.command, summary });
      }
    }
  }
  return {
    dispatch: briefText.match(DISPATCH)?.[0] ?? null,
    implement: specs.some((spec) => spec.includes('`tdd:`') && spec.includes('`code-review:`')),
    sends,
  };
}

// A command of several lines, such as a PowerShell here-string, on one line,
// with \n for each line break.
const oneLine = (command) => command.replace(/\r?\n/g, '\\n');

// The path a command passes with --body-file, quoted or not, or null.
function bodyFile(command) {
  const m = /(?:^|\s)--body-file(?:=|\s+)(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(command);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

// U+0000–U+001F and U+007F.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

// What is wrong with a summary an implement worker sent with worker_done
// <n>: it lacks a tdd: or a code-review: line, or one has a control
// character after its label.
function summaryProblems(summary, n) {
  if (summary === null) return [`no .worker-done.md was written before worker_done ${n}`];
  const lines = summary.split(/\r?\n/);
  const out = [];
  for (const label of ['tdd:', 'code-review:']) {
    const line = lines.find((l) => l.trimStart().startsWith(label));
    if (line === undefined) out.push(`the summary before worker_done ${n} has no ${label} line`);
    else if (CONTROL.test(line.trimStart().slice(label.length))) {
      out.push(`the summary before worker_done ${n} has a control character in its ${label} line: ${JSON.stringify(line)}`);
    }
  }
  return out;
}

// What is wrong with a worker's transcript, from readTranscript's result,
// one problem per item: see worker_done_problems in lib.sh.
export function workerDoneProblems({ implement, sends }) {
  if (sends.length === 0) return ['sent no worker_done'];
  const out = [];
  sends.forEach(({ command, summary }, i) => {
    const n = i + 1;
    const wrong = [];
    if (!isSummaryFile(bodyFile(command))) wrong.push('passes no --body-file ending in .worker-done.md');
    if (/(^|\s)--body(=|\s|$)/.test(command)) wrong.push('passes --body');
    if (wrong.length > 0) out.push(`worker_done ${n} ${wrong.join(', and ')}: ${oneLine(command)}`);
    if (implement) out.push(...summaryProblems(summary, n));
  });
  return out;
}

// The agent a command that starts a worker passes with --agent, or null, as
// for any other command.
const startedAgent = (command) =>
  typeof command === 'string' && WORKER_START.test(command) ? (/(?:^|\s)--agent(?:=|\s+)["']?([A-Za-z0-9_.-]+)/.exec(command)?.[1] ?? null) : null;

// The parsed JSON of <text>, or null when it isn't JSON.
function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// The `result` object of each JSON object in an orca command's output <text>,
// the whole text or a line of it, as --json prints.
const jsonResults = (text) =>
  [text, ...text.split('\n')].map((t) => parsed(t)?.result).filter((r) => r !== null && typeof r === 'object');

// The dispatch ids a worker-start call's result <text> gives as the ones it
// started: the dispatchId of each JSON result in it with a taskId too, as
// worker-start's --json prints, and no delivery, which a send's has; with
// none, the text itself when it is a lone dispatch id, as when the
// coordinator filtered that JSON with `jq -r .result.dispatchId`. Any other
// id in the result, such as one in worker-list's or worker-release's output
// in the same call, isn't one it started.
function startedDispatches(text) {
  const ids = new Set();
  for (const { dispatchId, taskId, delivery } of jsonResults(text)) {
    if (DISPATCH_ID.test(dispatchId ?? '') && taskId !== undefined && delivery === undefined) ids.add(dispatchId);
  }
  if (ids.size === 0 && DISPATCH_ID.test(text.trim())) ids.add(text.trim());
  return ids;
}

// The `key=value` fields of a line of text.
const lineFields = (line) => Object.fromEntries([...line.matchAll(/(?:^|\s)(\w+)=(\S*)/g)].map(([, key, value]) => [key, value]));

// Each dispatch a send call's result <text> says Orca reopened, as
// [dispatch, reopens] pairs: Orca reopens a worker that had finished in its
// own session, under a new dispatch id, and says so as a line such as
// `delivery=reopened followUpOf=<reopens> dispatchId=<dispatch> …`, or with
// --json, as a result with the same fields.
function reopenedDispatches(text) {
  return [...jsonResults(text), ...text.split('\n').map(lineFields)]
    .filter(({ delivery, followUpOf, dispatchId }) => delivery === 'reopened' && DISPATCH_ID.test(followUpOf ?? '') && DISPATCH_ID.test(dispatchId ?? ''))
    .map(({ dispatchId, followUpOf }) => [dispatchId, followUpOf]);
}

// Each dispatch id in a coordinator's event log, from Claude Code or OpenCode,
// once, in the order it first appears, as { dispatch, agent, reopens }: the
// agent of the worker-start call that started it (startedDispatches), or null
// when none did; and, when a send call's result says Orca reopened a session
// under it (reopenedDispatches), the dispatch whose session that is, the
// first one, which no send reopened, or null.
export function coordinatorDispatches(text) {
  const order = [];
  const agents = {};
  // The dispatch each reopened dispatch reopened, by its id.
  const reopened = {};
  // The first dispatch of the session <id> runs in: <id>, or, for a reopened
  // dispatch, that of the one it reopened.
  const first = (id) => {
    const seen = new Set();
    while (id in reopened && !seen.has(id)) {
      seen.add(id);
      id = reopened[id];
    }
    return id;
  };
  // Records each dispatch id in <s>.
  const note = (s) => {
    for (const id of String(s ?? '').match(DISPATCH) ?? []) {
      if (!(id in agents)) {
        order.push(id);
        agents[id] = null;
      }
    }
  };
  // Records each dispatch id in the result <result> of the shell command
  // <command>; for a worker-start, its --agent as the agent of each dispatch
  // it started; and for a send, the dispatch each dispatch it reopened
  // reopens.
  const noteResult = (result, command) => {
    note(result);
    const agent = startedAgent(command);
    if (agent) for (const id of startedDispatches(result)) if (agents[id] === null) agents[id] = agent;
    if (typeof command === 'string' && SEND.test(command)) {
      for (const [id, reopens] of reopenedDispatches(result)) reopened[id] ??= reopens;
    }
  };
  // Claude Code: each call's command by its tool_use id, for its result.
  const commands = {};
  for (const e of events(text)) {
    if (e.type === 'assistant' && Array.isArray(e.message?.content)) {
      for (const c of e.message.content) {
        if (c.type !== 'tool_use') continue;
        commands[c.id] = c.input?.command;
        note(JSON.stringify(c.input));
      }
    } else if (e.type === 'user' && Array.isArray(e.message?.content)) {
      for (const c of e.message.content) {
        if (c.type === 'tool_result') noteResult(messageText(c.content), commands[c.tool_use_id]);
      }
    } else if (e.type === 'tool_use' && e.part?.state) {
      // OpenCode: the call and its result come in one event.
      const { input, ...result } = e.part.state;
      note(JSON.stringify(input));
      note(JSON.stringify(result));
      noteResult(typeof result.output === 'string' ? result.output : '', input?.command);
    }
  }
  return order.map((dispatch) => {
    const reopens = first(dispatch);
    return { dispatch, agent: agents[dispatch], reopens: reopens === dispatch ? null : reopens };
  });
}

// The dispatch id each worker-read in a shell command passes, or null for one
// that hides it. A line that ends in a shell's continuation, a backslash or a
// backtick, goes on in the next one.
function readsOf(command) {
  return [...command.replace(/[\\`]\r?\n/g, ' ').matchAll(WORKER_READ)]
    .filter(([, args]) => !/(^|\s)--help\b/.test(args))
    .map(([, args]) => /(?:^|\s)--dispatch(?:=|\s+)["']?(ctx_[A-Za-z0-9]+)/.exec(args)?.[1] ?? null);
}

// Each worker-read in a coordinator's event log, from Claude Code or OpenCode,
// in order, as { dispatch, first, command }: see worker-reads above. dispatch and
// first are null when the call hides the id.
export function coordinatorReads(text) {
  const reopens = Object.fromEntries(coordinatorDispatches(text).map((d) => [d.dispatch, d.reopens]));
  const commands = events(text).flatMap((e) => {
    if (e.type === 'assistant' && Array.isArray(e.message?.content)) return e.message.content.map((c) => c.input?.command);
    return e.type === 'tool_use' ? [e.part?.state?.input?.command] : [];
  });
  return commands
    .filter((command) => typeof command === 'string')
    .flatMap((command) => readsOf(command).map((dispatch) => ({ dispatch, first: reopens[dispatch] ?? dispatch, command })));
}

async function stdin() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

// Runs a subcommand and returns the lines to print.
async function main([subcommand, ...args]) {
  if (subcommand === 'read') {
    if (args.length !== 1) throw new Failure('usage: read <transcript>');
    return [JSON.stringify(readTranscript(readFileSync(args[0], 'utf8')))];
  }
  if (subcommand === 'problems') return workerDoneProblems(JSON.parse(await stdin()));
  if (subcommand === 'dispatches') {
    return coordinatorDispatches(await stdin()).map(({ dispatch, agent, reopens }) => `${dispatch} ${agent ?? 'unknown'}${reopens ? ` ${reopens}` : ''}`);
  }
  if (subcommand === 'worker-reads') {
    return coordinatorReads(await stdin()).map(({ dispatch, first, command }) => `${dispatch ?? 'hidden'} ${first ?? 'hidden'} ${oneLine(command)}`);
  }
  if (subcommand === 'find') {
    if (args.length !== 3) throw new Failure('usage: find <projects> <since> <dispatch>');
    return workerTranscripts(...args);
  }
  throw new Failure('usage: workers.mjs read|problems|dispatches|worker-reads|find …');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    for (const line of await main(process.argv.slice(2))) console.log(line);
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    console.error(`FAIL  ${error.message}`);
    process.exit(1);
  }
}
