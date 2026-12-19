// The agent's side of the board. Each command prints JSON, or what is wrong on
// stderr. [file] holds the JSON or the text to read; without it, it comes in on stdin.
//
//   node board.mjs start [file]                Create a grilling, publish its first round and open the page
//   node board.mjs publish <grilling> [file]   Publish questions, and that a send is handled
//   node board.mjs wait <grilling> [seconds]   End when there is a send, and print it, or null after those seconds
//   node board.mjs report <grilling> [file]    Tell the user what you are doing with the send you read
//   node board.mjs show <grilling>             Print every question with its state and its answer
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { create, Refused } from './record.mjs';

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

// ── Where the records are ── In the user's home, grouped by repo. Every worktree
// of a repo has the same common git folder. Outside a repo, by folder.
function repoFolder() {
  let place = process.cwd();
  try {
    place = resolve(place, execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim());
  } catch { /* not in a repo, or no git */ }
  place = realpathSync.native(place);
  const name = basename(basename(place) === '.git' ? dirname(place) : place);
  return join(homedir(), '.grill-board', `${name}-${createHash('sha256').update(place).digest('hex').slice(0, 8)}`);
}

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
  if (!/^[a-z0-9-]+$/.test(grilling) || !existsSync(join(folder, 'record.json'))) throw new Refused(`There is no grilling called "${grilling}" here.`);
  return folder;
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

async function ask(folder, path, input) {
  const url = new URL(path, await serverOf(folder));
  const response = await fetch(url, input && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const answer = await response.json();
  if (!response.ok) throw new Refused(answer.error);
  return answer;
}

// BROWSER, when set, is the command that opens an address.
function openBrowser(url) {
  const [command, args, options] = process.env.BROWSER ? [`${process.env.BROWSER} "${url}"`, [], { shell: true }]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  // `start` prints the address too, for a machine with no browser.
  spawn(command, args, { detached: true, windowsHide: true, stdio: 'ignore', ...options }).on('error', () => {}).unref();
}

// ── Commands ──
const commands = {
  async start(file) {
    const record = create(await readInput(file)), folder = newFolder(record.title);
    writeFileSync(join(folder, 'record.json'), JSON.stringify(record, null, 2));
    const url = await serverOf(folder);
    openBrowser(url);
    print({ grilling: basename(folder), url });
  },
  async publish(grilling, file) {
    const folder = folderOf(grilling);
    print(await ask(folder, 'agent/publish', await readInput(file)));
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
  async show(grilling) {
    print(await ask(folderOf(grilling), 'agent/record'));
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
