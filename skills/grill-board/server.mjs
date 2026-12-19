// The server of one grilling: it owns the record, shows it on the page and takes
// what the page and the agent's commands send. board.mjs starts it.
//
//   node server.mjs <the grilling's folder>
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { json as readJson } from 'node:stream/consumers';
import { hasSend, publish, Refused, report, send, summary, take, takenSend, view } from './record.mjs';

const folder = process.argv[2];
const recordFile = join(folder, 'record.json'), addressFile = join(folder, 'server.json'), draftsFile = join(folder, 'drafts.json');
const idleAfter = Number(process.env.GRILL_BOARD_IDLE_SECONDS || 30 * 60) * 1000;
const POLL = 20_000;

let record = JSON.parse(readFileSync(recordFile, 'utf8'));
const pages = new Set(), waiting = new Set();

function write(file, value) {
  writeFileSync(`${file}.new`, JSON.stringify(value, null, 2));
  renameSync(`${file}.new`, file);
}

// Every change is on disk before anyone hears about it.
function save(changed) {
  write(recordFile, changed);
  record = changed;
  for (const page of pages) page.write(event());
  for (const answer of waiting) answer();
}

// What the user has prepared and not sent. It isn't in the record, so the agent
// doesn't see it. What was sent is taken out, even if the page says so late.
const readDrafts = () => existsSync(draftsFile) ? JSON.parse(readFileSync(draftsFile, 'utf8')) : { answers: {}, axes: null };
function keepDrafts({ answers, axes }) {
  const { questions, sentAxes } = view(record), unanswered = questions.filter(q => q.state === 'open' && !q.sent).map(q => q.id);
  write(draftsFile, { answers: Object.fromEntries(Object.entries(answers).filter(([id, answer]) => answer && unanswered.includes(id))), axes: sentAxes ? null : axes });
}

const event = () => `data: ${JSON.stringify(view(record))}\n\n`;

// The server outlives the agent's session and the page, and stops by itself
// after a while with neither.
let lastSeen = Date.now();
setInterval(() => {
  if (pages.size || waiting.size) lastSeen = Date.now();
  else if (Date.now() - lastSeen > idleAfter) process.exit();
}, Math.min(idleAfter / 4, 60_000));

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  ...Object.fromEntries([400, 500, 600].map(weight => [`/fira-sans-${weight}.woff2`, [`fira-sans-${weight}.woff2`, 'font/woff2']])),
};

const routes = {
  // The page's
  'GET /events': (request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    response.write(event());
    pages.add(response);
    response.on('close', () => pages.delete(response));
  },
  'POST /sends': async (request, response) => {
    const input = await readJson(request);
    save(send(record, input));
    keepDrafts(readDrafts());
    json(response, 200, { send: record.sends.at(-1).id });
  },
  'GET /drafts': (request, response) => json(response, 200, readDrafts()),
  'POST /drafts': async (request, response) => {
    // Only what changed, with null for what the user undid. The rest may have
    // been prepared in another browser.
    const { answers, axes } = await readJson(request), kept = readDrafts();
    keepDrafts({ answers: { ...kept.answers, ...answers }, axes: axes === undefined ? kept.axes : axes });
    json(response, 200, {});
  },

  // The agent's
  'GET /agent/grilling': (request, response) => json(response, 200, { folder }),
  'GET /agent/record': (request, response) => json(response, 200, view(record)),
  'POST /agent/publish': async (request, response) => {
    const input = await readJson(request), before = record;
    save(publish(before, input));
    json(response, 200, summary(before, record));
  },
  'POST /agent/report': async (request, response) => {
    const input = await readJson(request);
    save(report(record, input));
    json(response, 200, view(record).working);
  },
  // The agent takes a send as soon as there is one, or gets null after a while: the command asks
  // again, and finds out that way if the server is gone.
  'POST /agent/wait': async (request, response) => {
    const { seconds } = await readJson(request);
    const answer = () => {
      if (!hasSend(record)) return;
      waiting.delete(answer);
      save(take(record));
      json(response, 200, takenSend(record));
    };
    const timer = setTimeout(() => { waiting.delete(answer); json(response, 200, null); }, Math.min(POLL, (seconds ?? Infinity) * 1000));
    response.on('close', () => { clearTimeout(timer); waiting.delete(answer); });
    waiting.add(answer);
    answer();
  },
};

function json(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

// Only this machine, and only this page: another site can make the browser send
// requests here, and can even point a name of its own at this address.
function isForeign({ host = '', origin, 'sec-fetch-site': site = 'none' }) {
  return !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || (origin !== undefined && origin !== `http://${host}`) || !['same-origin', 'none'].includes(site);
}

const server = createServer(async (request, response) => {
  if (isForeign(request.headers)) return json(response, 403, { error: 'Only this board and its agent can ask.' });
  if (request.method === 'POST' && request.headers['content-type'] !== 'application/json') return json(response, 415, { error: 'Send JSON.' });
  lastSeen = Date.now();
  const [path] = request.url.split('?'), route = routes[`${request.method} ${path}`], file = FILES[path];
  // A browser always says where a POST comes from, and the agent's commands don't.
  if (route && request.method === 'POST' && !path.startsWith('/agent/') && !request.headers.origin) return json(response, 403, { error: 'Only the page can do that.' });
  try {
    if (route) return await route(request, response);
    if (request.method !== 'GET' || !file) return json(response, 404, { error: 'Not found.' });
    response.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' });
    response.end(readFileSync(new URL(`page/${file[0]}`, import.meta.url)));
  } catch (error) {
    const status = error instanceof Refused ? 409 : error instanceof SyntaxError ? 400 : 500;
    if (status === 500) console.error(error);
    json(response, status, { error: error.message });
  }
});

server.on('listening', () => writeFileSync(addressFile, JSON.stringify({ port: server.address().port })));
// The same port as last time, so that a page left open finds the board again. It
// can be taken: by another server of this grilling, when two commands start one
// at once, and then that one stays; or by something else, and then any port will do.
const port = existsSync(addressFile) ? JSON.parse(readFileSync(addressFile, 'utf8')).port : 0;
server.once('error', async () => {
  const holder = await fetch(`http://127.0.0.1:${port}/agent/grilling`, { signal: AbortSignal.timeout(2000) }).then(answer => answer.json()).catch(() => null);
  if (holder?.folder === folder) process.exit();
  server.listen(0, '127.0.0.1');
});
server.listen(port, '127.0.0.1');
