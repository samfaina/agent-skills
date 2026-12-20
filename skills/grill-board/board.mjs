// The agent's side of the board. Each command prints JSON, or what is wrong on
// stderr. [file] holds the JSON or the text to read; without it, it comes in on stdin.
//
//   node board.mjs start [file]                Create a grilling, publish its first round and open the page
//   node board.mjs publish <grilling> [file]   Publish questions, and that a send is handled
//   node board.mjs wait <grilling> [seconds]   End when there is a send, and print it, or null after those seconds. If the user pauses, say so
//   node board.mjs report <grilling> [file]    Tell the user what you are doing with the send you read
//   node board.mjs building <grilling> [file]  The same, and that a subagent builds a prototype, or finds a fact the send waits for: until the send is handled, your silence isn't taken for leaving while your session is known to be open
//   node board.mjs show <grilling>             Print every question with its state and its answer
//   node board.mjs show <grilling>/q<number>   Print what was stored of a split-off question, to start its grilling
//   node board.mjs list                        Print this repo's unfinished grillings, the last one used first, and the split-off questions with none yet
//   node board.mjs open <grilling>             Open the page of a grilling started before
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isAlive } from './alive.mjs';
import { create, listed, load, Refused, view } from './record.mjs';

const print = value => console.log(JSON.stringify(value, null, 2));

const readText = async file => (file ? readFileSync(file, 'utf8') : await text(process.stdin)).replace(/^\uFEFF/, '');

async function readInput(file) {
  const input = await readText(file);
  try {
    return JSON.parse(input);
  } catch (error) {
    throw new Refused(`That isn't valid JSON: ${error.message}`);
  }
}

// What the agent publishes, with the HTML of each prototype in place of its file,
// and the commit the repo is at in each split-off question.
async function readPublished(file) {
  const input = await readInput(file);
  for (const prototype of Array.isArray(input?.prototypes) ? input.prototypes : []) {
    if (prototype?.file === undefined) continue;
    try {
      prototype.html = readFileSync(String(prototype.file), 'utf8');
      delete prototype.file;
    } catch (error) {
      throw new Refused(`The "file" of the prototype of question "${prototype.question}" can't be read: ${error.message}`);
    }
  }
  for (const split of Array.isArray(input?.splits) ? input.splits : []) if (split) split.commit = head();
  return input;
}

// What a git command prints, or null outside a repo or without git.
function git(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  } catch {
    return null;
  }
}

const head = () => git('rev-parse', '--verify', 'HEAD');

// ── Where the records are ── In the user's home, grouped by repo. Every worktree
// of a repo has the same common git folder. Outside a repo, by folder.
function repoFolder() {
  const place = realpathSync.native(resolve(git('rev-parse', '--git-common-dir') ?? '.'));
  const name = basename(basename(place) === '.git' ? dirname(place) : place);
  return join(homedir(), '.grill-board', `${name}-${createHash('sha256').update(place).digest('hex').slice(0, 8)}`);
}

const recordOf = folder => join(folder, 'record.json');

function newFolder(title) {
  const name = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50).replace(/^-+|-+$/g, '') || 'grilling';
  mkdirSync(repoFolder(), { recursive: true });
  for (let n = 1; ; n++) {
    const folder = join(repoFolder(), n === 1 ? name : `${name}-${n}`);
    try {
      mkdirSync(folder);
      return folder;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

function folderOf(grilling = '') {
  const folder = join(repoFolder(), grilling);
  if (!/^[a-z0-9-]+$/.test(grilling) || !existsSync(recordOf(folder))) throw new Refused(`There is no grilling called "${grilling}" here.`);
  return folder;
}

// Where a split-off question is, by the name its grilling starts with, or null if it isn't one.
function splitAt(name) {
  const [, grilling, number] = /^([^/]*)\/q(\d+)$/.exec(name) ?? [];
  return number ? { folder: folderOf(grilling), number: Number(number) } : null;
}

// ── The server ──
async function address(folder) {
  try {
    const url = `http://127.0.0.1:${JSON.parse(readFileSync(join(folder, 'server.json'), 'utf8')).port}/`;
    const answer = await fetch(new URL('agent/grilling', url), { signal: AbortSignal.timeout(2000) });
    return (await answer.json()).folder === folder ? url : null;
  } catch {
    return null;
  }
}

// The address of the grilling's server, started first if it isn't running.
async function serverOf(folder) {
  const running = await address(folder);
  if (running) return running;
  const logFile = join(folder, 'server.log'), log = openSync(logFile, 'a');
  const child = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url)), folder],
    { cwd: homedir(), detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  closeSync(log);
  let gone = false;
  child.on('exit', () => { gone = true; }).on('error', () => { gone = true; }).unref();
  // One that exits may have found that another command's server was there first.
  for (let lastTry = false, end = Date.now() + 15_000; !lastTry; await sleep(50)) {
    lastTry = gone || Date.now() > end;
    const url = await address(folder);
    if (url) return url;
  }
  throw new Refused(`The board's server didn't start. Its log is ${logFile}`);
}

// The process of the agent's session, which Claude Code tells its commands, so
// that the server notices when it closes. Without one it goes by the agent's silence.
const session = isAlive(Number(process.env.CLAUDE_PID) || NaN) ? process.env.CLAUDE_PID : '';
// And its id, so that a split-off question doesn't start its grilling in the same one.
const sessionId = process.env.CLAUDE_CODE_SESSION_ID ?? '';

async function ask(folder, path, input) {
  const url = new URL(path, await serverOf(folder));
  const response = await fetch(url, input && { method: 'POST', headers: { 'content-type': 'application/json', 'grill-board-session': session, 'grill-board-session-id': sessionId }, body: JSON.stringify(input) });
  const answer = await response.json();
  if (!response.ok) throw new Refused(answer.error);
  return answer;
}

// A grilling as it is now, without starting its server. One that is running is
// asked, since it can't replace a file that is being read on Windows.
async function peek(folder) {
  const url = await address(folder);
  return url ? (await fetch(new URL('agent/record', url))).json() : view(load(readFileSync(recordOf(folder), 'utf8')));
}

// BROWSER, when set, is the command that opens an address.
function openBrowser(url) {
  const [command, args, options] = process.env.BROWSER ? [`${process.env.BROWSER} "${url}"`, [], { shell: true }]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  // The command prints the address too, for a machine with no browser.
  spawn(command, args, { detached: true, windowsHide: true, stdio: 'ignore', ...options }).on('error', () => {}).unref();
}

async function openBoard(folder) {
  const url = await serverOf(folder);
  // So that the page doesn't open saying that there is no agent.
  await ask(folder, 'agent/hello', {});
  openBrowser(url);
  print({ grilling: basename(folder), url });
}

function refuseSplit() {
  throw new Refused('"split" has to be the one that show prints for the split-off question.');
}

// ── Commands ──
const commands = {
  async start(file) {
    const input = await readInput(file), split = input?.split === undefined ? null : splitAt(String(input.split?.question)) ?? refuseSplit();
    const stored = split && await ask(split.folder, 'agent/split', { number: split.number });
    const origin = stored && { ...stored.from, question: stored.question.title, why: stored.why };
    const record = create(input, { inRepo: git('rev-parse', '--show-toplevel') !== null, commit: head(), origin }), folder = newFolder(record.title);
    writeFileSync(recordOf(folder), JSON.stringify(record, null, 2));
    if (split) {
      try {
        await ask(split.folder, 'agent/split', { number: split.number, start: { version: input.split.version, grilling: basename(folder) } });
      } catch (error) {
        rmSync(folder, { recursive: true });
        throw error;
      }
    }
    await openBoard(folder);
  },
  async publish(grilling, file) {
    const folder = folderOf(grilling);
    print(await ask(folder, 'agent/publish', await readPublished(file)));
  },
  async wait(grilling, seconds = 'Infinity') {
    const folder = folderOf(grilling), end = Date.now() + Number(seconds) * 1000;
    if (!(end > Date.now())) throw new Refused(`"${seconds}" isn't a number of seconds.`);
    let send = null;
    for (let left; !send && (left = end - Date.now()) > 0;) {
      // fetch fails with a TypeError when the server goes away. Asking again starts it.
      send = await ask(folder, 'agent/wait', { seconds: left / 1000 }).catch(error => { if (!(error instanceof TypeError)) throw error; });
    }
    print(send ?? null);
  },
  async report(grilling, file) {
    const folder = folderOf(grilling);
    print(await ask(folder, 'agent/report', { text: await readText(file) }));
  },
  async building(grilling, file) {
    const folder = folderOf(grilling);
    print(await ask(folder, 'agent/report', { text: await readText(file), building: true }));
  },
  async show(grilling) {
    const split = splitAt(grilling);
    print(split ? await ask(split.folder, 'agent/split', { number: split.number }) : await ask(folderOf(grilling), 'agent/record'));
  },
  async list() {
    const all = repoFolder(), folders = existsSync(all) ? readdirSync(all).map(name => join(all, name)).filter(folder => existsSync(recordOf(folder))) : [];
    const grillings = await Promise.all(folders.map(async folder => {
      const { unfinished, splits, ...grilling } = listed(await peek(folder));
      // The user may only have prepared something since the record changed.
      const times = [recordOf(folder), join(folder, 'drafts.json')].map(file => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      const name = basename(folder), lastUsed = new Date(Math.max(...times)).toISOString();
      return [...(unfinished ? [{ grilling: name, lastUsed, ...grilling }] : []), ...splits.map(({ number, title }) => ({ grilling: `${name}/q${number}`, lastUsed, title, splitFrom: name }))];
    }));
    print(grillings.flat().sort((a, b) => b.lastUsed.localeCompare(a.lastUsed)));
  },
  async open(grilling) {
    await openBoard(folderOf(grilling));
  },
};

try {
  const [name, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(commands, name ?? '')) throw new Refused(`Unknown command. The commands are: ${Object.keys(commands).join(', ')}.`);
  await commands[name](...args);
} catch (error) {
  console.error(error instanceof Refused ? error.message : error);
  process.exitCode = 1;
}
