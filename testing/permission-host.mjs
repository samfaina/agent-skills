// The permission host of an answered release test run: a stdio MCP server
// whose one tool, `approve`, answers the coordinator's permission prompts in
// place of the person at its terminal. run.sh starts the coordinator with
// `--permission-prompts host` and `--permission-prompt-tool
// mcp__release_test__approve`, and Claude Code starts this server from
// run.sh's `--mcp-config`. Declaring it is also what makes `claude -p` offer
// AskUserQuestion at all (ADR 0009).
//
//   node permission-host.mjs --log <file> [--decision allow|deny]
//
// It answers every prompt with --decision, `allow` by default, as
// --dangerously-skip-permissions does in the other cases. It always denies
// AskUserQuestion: the answering hook (ask-hook.mjs) answers each question
// before any prompt, so a question that reaches the host means that hook
// didn't run. Every prompt it answers is appended to the log, one JSON line
// each: the time, the tool, the command or file it names, and the decision.

import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const SERVER = 'release_test';
const TOOL = 'approve';
const NOT_ANSWERED = "AskUserQuestion reached the permission host: the release test's answering hook should have answered it, so that hook didn't run";

const USAGE = 'node permission-host.mjs --log <file> [--decision allow|deny]';

// The decision for a prompt on `toolName` with `input`, when the host answers
// `decision` to every other prompt.
function decide(toolName, input, decision) {
  if (toolName === 'AskUserQuestion') return { behavior: 'deny', message: NOT_ANSWERED };
  if (decision === 'deny') return { behavior: 'deny', message: 'The release test answers No to this prompt.' };
  return { behavior: 'allow', updatedInput: input ?? {} };
}

// What the log keeps of a prompt: the command, or the file or pattern a tool
// names.
function detailOf(input) {
  const value = input?.command ?? input?.file_path ?? input?.notebook_path ?? input?.pattern ?? input?.url;
  return typeof value === 'string' ? { detail: value } : {};
}

// The options of the command line, or fail() when they are wrong.
function parseArgs(args) {
  const options = { decision: 'allow' };
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]?.startsWith('--') ? args[i].slice(2) : null;
    if (!['log', 'decision'].includes(name) || args[i + 1] === undefined) fail(`bad option ${args[i]}`);
    options[name] = args[i + 1];
  }
  if (!options.log) fail('needs --log');
  if (!['allow', 'deny'].includes(options.decision)) fail(`--decision is allow or deny, not ${options.decision}`);
  return options;
}

// Says what is wrong with the command line, and exits 2.
function fail(message) {
  process.stderr.write(`permission-host.mjs: ${message}. Usage: ${USAGE}\n`);
  process.exit(2);
}

// Answers MCP requests on stdin, one JSON-RPC message a line, until stdin
// closes: initialize, ping, tools/list, and tools/call on `approve`.
function serve({ log, decision }) {
  const approve = (args) => {
    const { tool_name: toolName, input, tool_use_id: toolUseId } = args ?? {};
    const result = decide(toolName, input, decision);
    const entry = { at: new Date().toISOString(), tool: toolName, tool_use_id: toolUseId, ...detailOf(input), decision: result.behavior };
    appendFileSync(log, `${JSON.stringify(result.behavior === 'deny' ? { ...entry, reason: result.message } : entry)}\n`);
    return result;
  };
  const tools = [
    {
      name: TOOL,
      description: "Answers a permission prompt of the release test's coordinator.",
      inputSchema: {
        type: 'object',
        properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
        required: ['tool_name', 'input'],
      },
    },
  ];
  const handle = ({ method, params }) => {
    if (method === 'initialize') {
      return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '1' } };
    }
    if (method === 'ping') return {};
    if (method === 'tools/list') return { tools };
    if (method === 'tools/call' && params?.name === TOOL) return { content: [{ type: 'text', text: JSON.stringify(approve(params.arguments)) }] };
    return { error: { code: -32601, message: `no method ${method}${params?.name ? ` for ${params.name}` : ''}` } };
  };
  const send = (value) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`);
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (line.trim() === '') return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'not JSON' } });
      return;
    }
    if (message.id === undefined) return; // a notification needs no answer
    const result = handle(message);
    send(result.error ? { id: message.id, error: result.error } : { id: message.id, result });
  });
}

serve(parseArgs(process.argv.slice(2)));
