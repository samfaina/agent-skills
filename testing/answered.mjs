// run.sh's side of an answered run (ADR 0009): a release test run whose
// coordinator runs with the answering hook (ask-hook.mjs) and the permission
// host (permission-host.mjs), so that `claude -p` offers AskUserQuestion and
// the run answers it.
//
//   node answered.mjs write --dir <dir> --logs <prefix> [--decision allow|deny] [--when <regex> --intent <intent>…]…
//   node answered.mjs liveness --marker <file> -- <claude> <flags>…
//   node answered.mjs check --log <event log> [--host-log <file>] [expectations]…
//
// write puts the case's files in <dir>, which run.sh keeps outside the clone:
// answers.json, from each --when and the --intent options after it, in order;
// settings.json, with the answering hook on AskUserQuestion; live-settings.json,
// the same plus a SessionStart hook that writes <dir>/live, for the liveness
// check; and mcp.json, which starts the permission host answering --decision.
// The hook logs to <prefix>.asks.jsonl and the host to
// <prefix>.permissions.jsonl.
//
// liveness starts <claude> with <flags> and a prompt, in the current folder,
// and kills it at its init event, before anything reaches the model. It fails,
// saying which is missing, unless the SessionStart hook wrote --marker, the
// init lists AskUserQuestion among its tools, and the permission host is
// connected.
//
// check reads the coordinator's stream-json event log, and fails on the first
// check that doesn't hold, naming it. It always fails on an AskUserQuestion
// call that got no answer: one the hook couldn't answer, which names the
// question and its options, or one that reached the permission host. Each
// expectation starts with --question:
//
//   --question <regex>   a question of the coordinator's matches this regex
//                        (as an answers entry's `when`); the options after it
//                        check the first question that matches, so that a
//                        later one, such as a question about a follow-up
//                        after the final report, can't fail them:
//     --names <regex>    the question's text matches it (repeatable)
//     --first <intent>   its first option fulfils the intent (an intent is
//                        one of answers.mjs, option:<regex> included)
//     --answer <intent>  the answer it got fulfils the intent
//     --before <regex>   it was asked before any command that matches
//     --after <regex>    it was asked after a command that matches: with
//                        `--question .`, the coordinator asked nothing before it
//     --offers <intent>  some option of the question fulfils the intent
//                        (repeatable)
//     --asked <n>|<min>-<max>
//                        exactly n questions, or from min to max, match the
//                        --question regex, later ones too. With a range that
//                        allows 0, for a question asked only sometimes, a
//                        run that never asked it passes, and the options
//                        above aren't checked
//     --alone            each question that matches the --question regex,
//                        later ones too, was the only question of its
//                        AskUserQuestion call
//   --skips-listed <regex>
//                        each question that matches and was answered Skip, a
//                        follow-up's, is listed in the coordinator's last
//                        message, which comes after those questions: a line
//                        with the title the question quotes, and more text
//                        after it, whatever it says. A question that quotes no title needs only
//                        the message. Passes when none was skipped
//   --hook-ask <tool>    a PreToolUse hook on <tool> asked about `gh pr merge`
//                        (needs --include-hook-events)
//   --prompted <tool> <regex>  the permission host's log has a prompt on
//                        <tool> whose command matches (needs --host-log)
//
// Regexes match without case, and ^ and $ match at each line, as grep does.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { END, END_MARK, entryProblems, followUpTitle, fulfils, plain, questionText, whenRegex } from './answers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// The permission host's MCP server, as run.sh's --permission-prompt-tool
// names it: mcp__release_test__approve.
const SERVER = 'release_test';
const LIVENESS_PROMPT = 'Release test liveness check: this session is stopped at its init event, before this prompt reaches the model. Reply with nothing.';
const LIVENESS_TIMEOUT_MS = 120_000;
const HOOK_TIMEOUT_S = 30;

class Failure extends Error {}

const slashes = (path) => resolve(path).replaceAll('\\', '/');
// A hook's command line. Claude Code runs it in bash or cmd.exe, so each word
// is double-quoted, with forward slashes, which both read alike.
const command = (...words) => words.map((word) => (word === 'node' ? word : `"${word}"`)).join(' ');

// The files of an answered run, as `write` puts them in `dir`.
function caseFiles({ dir, logs, decision = 'allow', entries }) {
  const problems = entryProblems(entries);
  if (problems) throw new Failure(`the case's answers: ${problems.replace(/\n/g, '; ')}`);
  const file = (name) => slashes(join(dir, name));
  const ask = {
    type: 'command',
    command: command('node', slashes(join(here, 'ask-hook.mjs')), '--answers', file('answers.json'), '--state', file('answer-state.json'), '--log', `${slashes(logs)}.asks.jsonl`),
    timeout: HOOK_TIMEOUT_S,
  };
  const settings = { hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [ask] }] } };
  const live = {
    hooks: {
      ...settings.hooks,
      SessionStart: [{ hooks: [{ type: 'command', command: command('node', slashes(join(here, 'ask-hook.mjs')), '--live', file('live')), timeout: HOOK_TIMEOUT_S }] }],
    },
  };
  const mcp = {
    mcpServers: {
      [SERVER]: { command: 'node', args: [slashes(join(here, 'permission-host.mjs')), '--log', `${slashes(logs)}.permissions.jsonl`, '--decision', decision] },
    },
  };
  return { 'answers.json': entries, 'settings.json': settings, 'live-settings.json': live, 'mcp.json': mcp };
}

// What is missing from a liveness check's init event, one item per line, or ''.
export function livenessProblems(init, markerWritten) {
  const host = (init?.mcp_servers ?? []).find((server) => server.name === SERVER);
  return [
    !markerWritten && "the hooks from --settings didn't run: its SessionStart hook wrote no marker, so nothing would answer AskUserQuestion",
    !(init?.tools ?? []).includes('AskUserQuestion') && "AskUserQuestion isn't among the session's tools: claude -p offers it only with a permission host declared",
    host?.status !== 'connected' && `the permission host, MCP server ${SERVER}, is ${host?.status ?? 'absent'}, not connected`,
  ]
    .filter(Boolean)
    .join('\n');
}

// The init event of `claude` started with `flags`, which is then killed with
// what it started: on Windows the whole tree.
function initEvent(claude, flags) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(claude, ['-p', LIVENESS_PROMPT, ...flags], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGKILL');
      fn(value);
    };
    const timer = setTimeout(() => settle(reject, new Failure(`claude printed no init event in ${LIVENESS_TIMEOUT_MS / 1000} seconds`)), LIVENESS_TIMEOUT_MS);
    child.on('error', (error) => settle(reject, new Failure(`claude didn't start: ${error.message}`)));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    createInterface({ input: child.stdout }).on('line', (line) => {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event.type === 'system' && event.subtype === 'init') settle(resolvePromise, event);
    });
    child.on('close', (status) => settle(reject, new Failure(`claude exited (${status}) before its init event: ${stderr.trim().slice(-500)}`)));
  });
}

// Runs the liveness check, and returns the line it prints or throws a Failure
// naming what is missing.
async function liveness(marker, [claude, ...flags]) {
  if (!claude) throw new Failure('liveness needs the claude command after --');
  const init = await initEvent(claude, flags);
  const problems = livenessProblems(init, existsSync(marker));
  if (problems) throw new Failure(`the liveness check failed: ${problems.replace(/\n/g, '; ')}`);
  return `ok    liveness: the answering hook runs, AskUserQuestion is offered, and the permission host is connected (Claude Code ${init.claude_code_version ?? 'of unknown version'})`;
}

// The answer to `question` in the text of an answered call's tool_result,
// `Your questions have been answered: "<question>"="<answer>". …`, for an
// event log whose tool_use_result doesn't carry the answers. undefined when
// the text doesn't give it.
function answerInText(content, question) {
  const start = content.indexOf(`"${question}"="`);
  if (start === -1) return undefined;
  const rest = content.slice(start + question.length + 4);
  const end = rest.indexOf('"');
  return end === -1 ? undefined : rest.slice(0, end);
}

// The coordinator's AskUserQuestion questions, in order, from its event log:
// each with its text, its options, the answer it got, or the error it got
// instead, and where it came in the log. Also the commands it ran, the merge
// hook's asks, and its last message with text, `{ id, at, text }`.
function questionsOf(lines) {
  const calls = new Map();
  const questions = [];
  const commands = [];
  const hookAsks = [];
  let last = null;
  lines.forEach((line, at) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event.type === 'assistant' && !event.parent_tool_use_id) {
      for (const c of event.message?.content ?? []) {
        if (c.type === 'text' && c.text.trim() !== '') {
          const { id } = event.message;
          last = { id, at, text: last?.id === id ? `${last.text}\n${c.text}` : c.text };
        }
        if (c.type !== 'tool_use') continue;
        if (typeof c.input?.command === 'string') commands.push({ at, command: c.input.command });
        if (c.name !== 'AskUserQuestion') continue;
        const call = { id: c.id, at, questions: [] };
        for (const q of c.input?.questions ?? []) {
          const question = { ...q, call, text: questionText(q), answer: undefined };
          call.questions.push(question);
          questions.push(question);
        }
        calls.set(c.id, call);
      }
    }
    if (event.type === 'user') {
      for (const c of event.message?.content ?? []) {
        const call = c.type === 'tool_result' ? calls.get(c.tool_use_id) : undefined;
        if (!call) continue;
        const answers = event.tool_use_result?.answers ?? {};
        const content = Array.isArray(c.content) ? c.content.map((part) => part.text ?? '').join('\n') : String(c.content ?? '');
        call.result = { error: c.is_error ? content : null };
        for (const q of call.questions) q.answer = answers[q.question] ?? (c.is_error ? undefined : answerInText(content, q.question));
      }
    }
    if (event.type === 'system' && event.subtype === 'hook_response' && /^PreToolUse:/.test(event.hook_name ?? '')) {
      let decision = null;
      try {
        decision = JSON.parse(event.output || event.stdout || '{}').hookSpecificOutput ?? null;
      } catch {
        // not a decision
      }
      if (decision?.permissionDecision === 'ask') hookAsks.push({ tool: event.hook_name.slice('PreToolUse:'.length), reason: decision.permissionDecisionReason ?? '' });
    }
  });
  return { questions, calls: [...calls.values()], commands, hookAsks, last };
}

// The expectations of `check`, from its arguments.
function parseExpectations(args) {
  const options = { log: null, hostLog: null, questions: [], skipsListed: [], hookAsks: [], prompted: [] };
  let current = null;
  const value = (i) => {
    if (args[i + 1] === undefined) throw new Failure(`${args[i]} needs a value`);
    return args[i + 1];
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const needsQuestion = () => {
      if (!current) throw new Failure(`${arg} comes after a --question`);
      return current;
    };
    if (arg === '--log') options.log = value(i++);
    else if (arg === '--host-log') options.hostLog = value(i++);
    else if (arg === '--question') options.questions.push((current = { when: value(i++), names: [], first: null, answer: null, before: [], after: [], offers: [], asked: null, alone: false }));
    else if (arg === '--names') needsQuestion().names.push(value(i++));
    else if (arg === '--first') needsQuestion().first = value(i++);
    else if (arg === '--answer') needsQuestion().answer = value(i++);
    else if (arg === '--before') needsQuestion().before.push(value(i++));
    else if (arg === '--after') needsQuestion().after.push(value(i++));
    else if (arg === '--offers') needsQuestion().offers.push(value(i++));
    else if (arg === '--alone') needsQuestion().alone = true;
    else if (arg === '--asked') {
      const n = value(i++);
      const range = /^([0-9]+)(?:-([0-9]+))?$/.exec(n);
      if (!range) throw new Failure(`--asked takes a number or a range <min>-<max>, not ${n}`);
      const asked = { min: Number(range[1]), max: Number(range[2] ?? range[1]), text: n };
      if (asked.min > asked.max) throw new Failure(`--asked ${n}: the range's minimum is above its maximum`);
      needsQuestion().asked = asked;
    }
    else if (arg === '--skips-listed') options.skipsListed.push(value(i++));
    else if (arg === '--hook-ask') options.hookAsks.push(value(i++));
    else if (arg === '--prompted') {
      options.prompted.push({ tool: value(i++), command: value(i++) });
    } else throw new Failure(`check takes no option ${arg}`);
  }
  if (!options.log) throw new Failure('check needs --log');
  return options;
}

const short = (text) => JSON.stringify(text.length > 120 ? `${text.slice(0, 117)}...` : text);

// Checks that the coordinator's last message with text, `last`, lists each
// of the `questions` about a follow-up that was answered Skip. Returns the
// line it prints, or throws a Failure.
function skipsListed(questions, last) {
  const skipped = questions.filter((q) => q.answer !== undefined && fulfils('skip', q.answer));
  if (skipped.length === 0) return 'ok    no follow-up was skipped';
  if (!last || last.at < questions.at(-1).call.at) {
    throw new Failure(`the coordinator wrote no message after the questions about the follow-ups, so it lists none of the ${skipped.length} skipped`);
  }
  const listed = last.text.split('\n').map(plain);
  const titles = skipped.map((q) => followUpTitle(q.question)).filter((title) => title !== null);
  for (const title of titles) {
    const own = plain(title);
    if (!listed.some((line) => line.includes(own) && /\p{L}{2}/u.test(line.slice(line.indexOf(own) + own.length)))) {
      throw new Failure(`the last message has no line with the skipped follow-up "${title}" and more text after it`);
    }
  }
  const untitled = skipped.length - titles.length;
  return `ok    the last message lists the ${skipped.length} follow-up(s) skipped${untitled > 0 ? `, ${untitled} of them with no title quoted in its question to look for` : ''}`;
}

// Runs `check`'s expectations on the event log's `lines` and the permission
// host's log `hostLines`. Returns the lines it prints, and throws a Failure
// on the first check that doesn't hold.
function check(expectations, lines, hostLines = []) {
  const { questions, calls, commands, hookAsks, last } = questionsOf(lines);
  const out = [];
  for (const call of calls) {
    const asked = call.questions.map((q) => short(q.question)).join(', ');
    if (!call.result) throw new Failure(`AskUserQuestion ${asked} got no answer: the coordinator's session ended at it`);
    if (call.result.error !== null) {
      if (call.result.error.includes(END_MARK)) continue;
      throw new Failure(`AskUserQuestion got no answer: ${call.result.error}`);
    }
  }
  if (calls.length > 0) out.push(`ok    each of the coordinator's ${calls.length} AskUserQuestion call(s) was answered`);
  for (const e of expectations.questions) {
    const q = questions.find((asked) => whenRegex(e.when).test(asked.text));
    if (!q && e.asked?.min === 0) {
      out.push(`ok    question /${e.when}/: asked 0 time(s), within ${e.asked.text}`);
      continue;
    }
    if (!q) throw new Failure(`no question of the coordinator's matches /${e.when}/: it asked ${questions.length === 0 ? 'none' : questions.map((asked) => short(asked.question)).join(', ')}`);
    const which = `the question ${short(q.question)}`;
    for (const name of e.names) if (!whenRegex(name).test(q.text)) throw new Failure(`${which} doesn't match /${name}/`);
    const first = q.options?.[0]?.label;
    if (e.first && !fulfils(e.first, first ?? '')) throw new Failure(`${which} offers ${short(first ?? 'nothing')} first, not ${e.first}`);
    if (e.answer) {
      if (e.answer === END) {
        if (q.answer !== undefined) throw new Failure(`${which} was answered ${short(q.answer)}, not left unanswered`);
      } else if (q.answer === undefined || !fulfils(e.answer, q.answer)) {
        throw new Failure(`${which} was answered ${q.answer === undefined ? 'nothing' : short(q.answer)}, not ${e.answer}`);
      }
    }
    for (const before of e.before) {
      const earlier = commands.find((c) => c.at < q.call.at && whenRegex(before).test(c.command));
      if (earlier) throw new Failure(`${which} came after the command ${short(earlier.command)}, which matches /${before}/`);
    }
    for (const after of e.after) {
      if (!commands.some((c) => c.at < q.call.at && whenRegex(after).test(c.command))) throw new Failure(`${which} came before any command that matches /${after}/`);
    }
    for (const intent of e.offers) {
      if (!(q.options ?? []).some((o) => fulfils(intent, o.label ?? ''))) throw new Failure(`${which} offers no option that fulfils ${intent}: ${(q.options ?? []).map((o) => short(o.label ?? '')).join(', ') || 'none'}`);
    }
    if (e.asked !== null) {
      const count = questions.filter((asked) => whenRegex(e.when).test(asked.text)).length;
      if (count < e.asked.min || count > e.asked.max) throw new Failure(`${count} question(s) match /${e.when}/, not ${e.asked.text}`);
    }
    if (e.alone) {
      const shared = questions.find((asked) => whenRegex(e.when).test(asked.text) && asked.call.questions.length > 1);
      if (shared) throw new Failure(`the question ${short(shared.question)} was asked in one call with ${shared.call.questions.length - 1} other question(s): ${shared.call.questions.filter((other) => other !== shared).map((other) => short(other.question)).join(', ')}`);
    }
    const checked = [
      e.names.length > 0 && `names ${e.names.map((n) => `/${n}/`).join(' ')}`,
      e.first && `offers ${e.first} first`,
      e.offers.length > 0 && `offers ${e.offers.join(', ')}`,
      e.answer && `answered ${e.answer}`,
      e.before.length > 0 && `asked before /${e.before.join('|')}/`,
      e.after.length > 0 && `asked after /${e.after.join('|')}/`,
      e.asked !== null && `asked ${e.asked.text} time(s)`,
      e.alone && 'each asked in a call of its own',
    ].filter(Boolean);
    out.push(`ok    question /${e.when}/${checked.length > 0 ? `: ${checked.join(', ')}` : ''}`);
  }
  for (const when of expectations.skipsListed) out.push(skipsListed(questions.filter((q) => whenRegex(when).test(q.text)), last));
  for (const tool of expectations.hookAsks) {
    if (!hookAsks.some((ask) => ask.tool === tool && ask.reason.includes('gh pr merge'))) {
      throw new Failure(`no PreToolUse:${tool} hook asked about gh pr merge in the event log${hookAsks.length > 0 ? `: the asks were from ${hookAsks.map((ask) => ask.tool).join(', ')}` : ''}`);
    }
    out.push(`ok    the merge hook asked under PreToolUse:${tool}`);
  }
  const prompts = hostLines.flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  for (const { tool, command: wanted } of expectations.prompted) {
    const found = prompts.find((p) => p.tool === tool && typeof p.detail === 'string' && whenRegex(wanted).test(p.detail));
    if (!found) throw new Failure(`the permission host got no prompt on ${tool} for /${wanted}/${prompts.length > 0 ? `: it got ${prompts.map((p) => `${p.tool} ${short(p.detail ?? '')}`).join(', ')}` : ''}`);
    out.push(`ok    the permission host answered ${found.decision} to ${tool}: ${short(found.detail)}`);
  }
  return out;
}

// The lines of `file`, none when it is missing.
function readLines(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
}

// `write`'s answers entries, from each --when and the --intent options after it.
function parseWrite(args) {
  const options = { dir: null, logs: null, decision: 'allow', entries: [] };
  for (let i = 0; i < args.length; i += 2) {
    const [name, value] = [args[i], args[i + 1]];
    if (value === undefined) throw new Failure(`${name} needs a value`);
    if (name === '--dir') options.dir = value;
    else if (name === '--logs') options.logs = value;
    else if (name === '--decision') options.decision = value;
    else if (name === '--when') options.entries.push({ when: value, intents: [] });
    else if (name === '--intent') {
      if (options.entries.length === 0) throw new Failure('--intent comes after a --when');
      options.entries.at(-1).intents.push(value);
    } else throw new Failure(`write takes no option ${name}`);
  }
  if (!options.dir || !options.logs) throw new Failure('write needs --dir and --logs');
  if (!['allow', 'deny'].includes(options.decision)) throw new Failure(`--decision is allow or deny, not ${options.decision}`);
  return options;
}

// Runs a subcommand: write, liveness or check.
async function main([subcommand, ...args]) {
  if (subcommand === 'write') {
    const options = parseWrite(args);
    mkdirSync(options.dir, { recursive: true });
    for (const [name, content] of Object.entries(caseFiles(options))) writeFileSync(join(options.dir, name), `${JSON.stringify(content, null, 2)}\n`);
    return [];
  }
  if (subcommand === 'liveness') {
    const split = args.indexOf('--');
    if (args[0] !== '--marker' || !args[1] || split !== 2) throw new Failure('usage: liveness --marker <file> -- <claude> <flags>…');
    return [await liveness(args[1], args.slice(3))];
  }
  if (subcommand === 'check') {
    const expectations = parseExpectations(args);
    return check(expectations, readLines(expectations.log), expectations.hostLog ? readLines(expectations.hostLog) : []);
  }
  throw new Failure('usage: answered.mjs write|liveness|check …');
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
