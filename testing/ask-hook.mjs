// The answering hook of an answered release test run: the PreToolUse hook on
// AskUserQuestion that run.sh gives the coordinator through `--settings`, so
// that the case answers the coordinator's questions in place of a person.
//
//   node ask-hook.mjs --answers <file> --state <file> --log <file>   (the event on stdin)
//   node ask-hook.mjs --live <file>
//
// --answers is the case's answers entries, as JSON, and answers.mjs says how
// they answer a question. --state keeps how many matches each entry has had in
// the run, so that an entry moves on to its next intent. For each call it
// returns one of three things to Claude Code:
//
// - an answer: `permissionDecision: "allow"` with an `updatedInput` that
//   repeats `questions` and adds `answers`, keyed by each question's text, each
//   value an option's label or the free text of a `text:` intent. The
//   coordinator reads it as a person's answer.
// - the end of the session, for an `end` intent: `continue: false` together
//   with `permissionDecision: "deny"`. `continue: false` alone is ignored: the
//   question goes on to the permission host and the coordinator carries on.
// - a failure, for a question no entry fits or whose options don't include
//   the entry's intent: the same end, with the question and its options in the
//   reason, so the case fails and names them.
//
// Each decision is appended to --log, one JSON line each, for diagnosis: which
// entry fitted each question, or why none did. The case's checks read the
// coordinator's event log instead. --live writes the file it names, and
// nothing else: the liveness check runs it as a SessionStart hook, to see that
// hooks from --settings run.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

import { answerCall, END_MARK, entryProblems } from './answers.mjs';

const USAGE = 'node ask-hook.mjs --answers <file> --state <file> --log <file> | --live <file>';

// The options of the command line, or usage() when they are wrong.
function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]?.startsWith('--') ? args[i].slice(2) : null;
    if (!['answers', 'state', 'log', 'live'].includes(name) || args[i + 1] === undefined) usage(`bad option ${args[i]}`);
    options[name] = args[i + 1];
  }
  if (!options.live && !(options.answers && options.state && options.log)) usage('needs --answers, --state and --log, or --live');
  return options;
}

// Says what is wrong with the command line, and exits 2.
function usage(message) {
  process.stderr.write(`ask-hook.mjs: ${message}. Usage: ${USAGE}\n`);
  process.exit(2);
}

// A PreToolUse output with this permission decision and reason.
const output = (decision, reason, extra = {}) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason, ...extra },
});

// Ends the session at this call, the question unanswered.
const end = (reason) => ({ continue: false, stopReason: reason, ...output('deny', reason) });

// The hook's output for the PreToolUse event `event`, what the log keeps, and
// the matches each entry has had once it is answered.
function decide(event, entries, used) {
  const input = event?.tool_input ?? {};
  const questions = Array.isArray(input.questions) ? input.questions : [];
  const asked = questions.map((q) => q?.question);
  const problems = entryProblems(entries);
  if (problems) {
    const reason = `The release test's answers can't be read: ${problems.replace(/\n/g, '; ')}`;
    return { result: end(reason), entry: { asked, decision: 'fail', reason }, used };
  }
  const call = answerCall(entries, used, questions);
  if (call.action === 'answer') {
    return {
      result: output('allow', 'Answered by the release test.', { updatedInput: { ...input, questions, answers: call.answers } }),
      entry: { asked, decision: 'answer', picks: call.picks },
      used: call.used,
    };
  }
  if (call.action === 'end') {
    const reason = `${END_MARK} The release test ends the session at the question "${call.question}", unanswered (answer entry ${call.entry}).`;
    return { result: end(reason), entry: { asked, decision: 'end', entry: call.entry, reason }, used: call.used };
  }
  const reason = `The release test can't answer: ${call.reason}.`;
  return { result: end(reason), entry: { asked, decision: 'fail', reason }, used: call.used };
}

// The JSON in `file`, or `fallback` when there is no such file.
function readJson(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
}

// Answers the event on stdin, or writes the --live marker.
function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.live) {
    writeFileSync(options.live, `${new Date().toISOString()}\n`);
    return;
  }
  let event = null;
  let decided;
  try {
    event = JSON.parse(readFileSync(0, 'utf8'));
    decided = decide(event, readJson(options.answers, null), readJson(options.state, {}));
    writeFileSync(options.state, JSON.stringify(decided.used));
  } catch (error) {
    // A hook that crashes lets the question through to the permission host,
    // which denies it without saying why: end the session with the error.
    const reason = `The release test's answering hook failed: ${error.message}`;
    decided = { result: end(reason), entry: { decision: 'fail', reason } };
  }
  appendFileSync(options.log, `${JSON.stringify({ at: new Date().toISOString(), tool_use_id: event?.tool_use_id, ...decided.entry })}\n`);
  process.stdout.write(`${JSON.stringify(decided.result)}\n`);
}

main();
