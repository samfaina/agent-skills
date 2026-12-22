// The server of one grilling: it owns the record, shows it on the page and takes
// what the page and the agent's commands send. board.mjs starts it.
//
//   node server.mjs <the grilling's folder>
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, join } from 'node:path';
import { json as readJson } from 'node:stream/consumers';
import { isAlive } from './alive.mjs';
import { canAsk, canCorrect, canJudge, lastVersion, merge, stillGives } from './page/drafts.mjs';
import { hasSend, isBuilding, isCommentSent, isTaken, isToTell, load, pause, publish, read, Refused, report, send, startSplit, storedSplit, summary, take, takenSend, takesPart, tell, unpause, view } from './record.mjs';

const folder = process.argv[2];
const recordFile = join(folder, 'record.json'), addressFile = join(folder, 'server.json'), draftsFile = join(folder, 'drafts.json');
const idleAfter = Number(process.env.GRILL_BOARD_IDLE_SECONDS || 30 * 60) * 1000;
const POLL = 20_000;
// How long the agent can go without a command before it counts as gone: with a
// send to work on, and with nothing to do but wait for one. While it waits for a
// subagent, such as one that builds a prototype, it has nothing to say, so only
// the end of its session tells, when the session is known.
const silence = Number(process.env.GRILL_BOARD_SILENCE_SECONDS) * 1000;
const SILENCE = { working: silence || 10 * 60_000, idle: silence || 2 * 60_000 };

let record = load(readFileSync(recordFile, 'utf8'));
const pages = new Set(), waiting = new Set();

function write(file, value) {
  writeFileSync(`${file}.new`, JSON.stringify(value, null, 2));
  renameSync(`${file}.new`, file);
}

// Every change is on disk before anyone hears about it.
function save(changed) {
  write(recordFile, changed);
  record = changed;
  tellPages();
  for (const { answer } of waiting) answer();
}

// ── The agent ── It is connected while a command of its waits here, and between
// two commands for as long as the next one can take. Only what it posts counts:
// reading the grilling isn't listening to it. A session is the process its
// commands say, or 0 if they don't. Once that process is gone, so is the agent.
const lastSigns = new Map();
// The session that works on the send taken, if it is known. After another one
// left it half done, nobody does until it is read again.
let worker = null;
const isOpen = session => !session || isAlive(session);
function isHere(session) {
  if (!isOpen(session) || !lastSigns.has(session)) return false;
  const works = session === worker && isTaken(record);
  if (works && session && isBuilding(record)) return true;
  const limit = works ? SILENCE.working : SILENCE.idle;
  return [...waiting].some(waiter => waiter.session === session) || Date.now() - lastSigns.get(session) < limit;
}
const look = () => ({ connected: [...lastSigns.keys()].some(isHere), working: isHere(worker) });
let agent = look();
function tellPages() {
  agent = look();
  for (const page of pages) page.write(event());
}
function watchAgent() {
  // A command can outlive its session, and would take a send that nobody reads.
  for (const waiter of waiting) if (!isOpen(waiter.session)) waiter.leave();
  const { connected, working } = look();
  if (connected !== agent.connected || working !== agent.working) tellPages();
}
setInterval(watchAgent, 1000);

// What the user has prepared and not sent. It isn't in the record, so the agent
// doesn't see it. What was sent is taken out, even if the page says so late.
const readDrafts = () => merge({ axes: null }, existsSync(draftsFile) ? JSON.parse(readFileSync(draftsFile, 'utf8')) : {});
function keepDrafts({ answers, axes, comments, corrections, adrs, asks }) {
  const board = view(record), { questions, sentAxes } = board;
  const unsent = questions.map(q => [q.id, Object.entries(comments[q.id] ?? {}).filter(([id, comment]) => comment?.text.trim() && !isCommentSent(record, id))]);
  write(draftsFile, {
    answers: Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, stillGives(questions.find(q => q.id === id), answer)]).filter(([, answer]) => answer)),
    corrections: Object.fromEntries(Object.entries(corrections).filter(([id, wording]) => wording && canCorrect(board.terms.find(t => t.id === id), wording))),
    adrs: Object.fromEntries(Object.entries(adrs).filter(([id, verdict]) => verdict && canJudge(board.adrs.find(a => a.id === id), verdict))),
    asks: Object.fromEntries(Object.entries(asks).filter(([id, asked]) => asked && canAsk(board.assumptions.find(a => a.id === id)))),
    axes: sentAxes ? null : axes,
    comments: Object.fromEntries(unsent.filter(([, list]) => list.length).map(([id, list]) => [id, Object.fromEntries(list)])),
  });
}

// What the user chose for the board itself, in any grilling of any repo. It is kept beside
// the folders of the repos, since each grilling is served from a port of its own and the
// browser would forget it. Another server can write it, so it is read each time.
const settingsFile = join(folder, '..', '..', 'settings.json');
function readSettings() {
  let kept = null;
  try { kept = JSON.parse(readFileSync(settingsFile, 'utf8')); } catch { /* Nothing chosen, or nothing that can be read. */ }
  return { nextOnPick: kept?.nextOnPick === true };
}

// ── The prototypes ── Each version is a file beside the record, named by the
// number of its question. Its code is shut off twice: in the frame of the page,
// and by what it is served with, so that it has an origin of its own, loads
// nothing and sends nothing. The page's own policy keeps the frame from going
// anywhere else, which the prototype's can't. No request gets out. A browser can
// still connect to the address one was for, before it looks at the policy.
const prototypeFile = (number, version) => join(folder, 'prototypes', `q${number}-v${version}.html`);
const PROTOTYPE = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; webrtc 'block'";
const PAGE = "frame-src 'self'";

function writePrototypes(given, { questions }) {
  for (const { question: id, html } of given) {
    if (!html) continue;
    const { number, prototype } = questions.find(q => q.id === id);
    mkdirSync(join(folder, 'prototypes'), { recursive: true });
    writeFileSync(prototypeFile(number, prototype.versions.length), html);
  }
}

function showPrototype(path, response) {
  const [, number, version] = path.match(/^\/prototypes\/(\d+)\/(\d+)$/) ?? [], file = number && prototypeFile(number, version);
  if (!file || !existsSync(file)) return false;
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': PROTOTYPE });
  response.end(readFileSync(file));
  return true;
}

// The agent's view also says where each version is, for a session that didn't write it.
function agentView() {
  const board = view(record, look());
  for (const { number, prototype } of board.questions) for (const version of prototype?.versions ?? []) if (!version.url) version.file = prototypeFile(number, version.version);
  return board;
}

// A send that can ask for a new version of a prototype says where the last one is,
// so that the agent doesn't have to read the whole record for it.
function withLastVersions(sent) {
  const ids = [...sent.comments, ...sent.reopens].map(({ question }) => question);
  const lastVersions = agentView().questions.filter(q => ids.includes(q.id) && lastVersion(q.prototype)).map(({ id, prototype }) => {
    const { version, file, url, variants } = lastVersion(prototype);
    return { question: id, version, ...(url ? { url } : { file }), variants };
  });
  return { ...sent, ...(lastVersions.length && { lastVersions }) };
}

const event = () => `data: ${JSON.stringify({ ...view(record, agent), grilling: basename(folder), connected: agent.connected, settings: readSettings() })}\n\n`;

// The server outlives the agent's session and the page, and stops by itself
// after a while with neither.
let lastSeen = Date.now();
setInterval(() => {
  if (pages.size || waiting.size || (isBuilding(record) && isHere(worker))) lastSeen = Date.now();
  else if (Date.now() - lastSeen > idleAfter) process.exit();
}, Math.min(idleAfter / 4, 60_000));

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
  '/drafts.mjs': ['drafts.mjs', 'text/javascript; charset=utf-8'],
  '/graph.mjs': ['graph.mjs', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  ...Object.fromEntries([400, 500, 600].map(weight => [`/fira-sans-${weight}.woff2`, [`fira-sans-${weight}.woff2`, 'font/woff2']])),
};

const sessionOf = request => Number(request.headers['grill-board-session']) || 0;
// Unlike its process, it is never another's, and a resumed session keeps it.
const sessionIdOf = request => request.headers['grill-board-session-id'];

const routes = {
  // The page's
  'GET /events': (request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    watchAgent();
    // If the server goes, the page looks for it every second.
    response.write(`retry: 1000\n\n${event()}`);
    pages.add(response);
    response.on('close', () => pages.delete(response));
  },
  'POST /sends': async (request, response) => {
    const input = await readJson(request);
    watchAgent();
    if (!agent.connected) throw new Refused('No agent is connected.');
    save(send(record, input));
    keepDrafts(readDrafts());
    json(response, 200, { send: record.sends.at(-1).id });
  },
  'POST /pause': (request, response) => {
    watchAgent();
    // Who waits is told now, and who is at work, however long it has been silent, later.
    const now = [...waiting].map(waiter => waiter.session);
    const paused = pause(record, [...lastSigns.keys()].filter(session => isOpen(session) && !now.includes(session)));
    for (const waiter of waiting) waiter.pause();
    save(paused);
    json(response, 200, {});
  },
  'GET /drafts': (request, response) => json(response, 200, readDrafts()),
  'POST /drafts': async (request, response) => {
    // Only what changed. The rest may have been prepared in another browser.
    const change = await readJson(request);
    keepDrafts(merge(readDrafts(), change));
    json(response, 200, {});
  },
  'POST /settings': async (request, response) => {
    const nextOnPick = (await readJson(request))?.nextOnPick;
    if (typeof nextOnPick !== 'boolean') throw new Refused('"nextOnPick" has to be true or false.');
    write(settingsFile, { nextOnPick });
    tellPages();
    json(response, 200, {});
  },
  'POST /read': async (request, response) => {
    const input = await readJson(request);
    save(read(record, input));
    json(response, 200, {});
  },

  // The agent's
  'POST /agent/hello': (request, response) => {
    // It comes to resume the grilling, so what was taken was another's.
    worker = null;
    if (record.paused) save(unpause(record)); else tellPages();
    json(response, 200, {});
  },
  // For the session that starts the grilling of a split-off question, which isn't an agent of this one.
  'POST /agent/split': async (request, response) => {
    const { number, start } = await readJson(request), { title, version, ...stored } = storedSplit(record, number, sessionIdOf(request));
    if (start) save(startSplit(record, number, start));
    json(response, 200, { split: { question: `${basename(folder)}/q${number}`, version }, from: { grilling: basename(folder), title }, ...stored });
  },
  'GET /agent/grilling': (request, response) => json(response, 200, { folder, pid: process.pid }),
  'GET /agent/record': (request, response) => json(response, 200, agentView()),
  'POST /agent/publish': async (request, response) => {
    const input = await readJson(request), before = record, { answers, comments, corrections, asks } = readDrafts(), after = publish(before, input, Object.keys(answers));
    const apart = Object.keys(answers).find(id => !after.questions.some(q => q.id === id));
    if (apart !== undefined) throw new Refused(`Question "${apart}" can't be dropped: the user is about to take it to a grilling of its own.`);
    const lost = Object.keys(comments).find(id => !after.questions.some(q => q.id === id));
    if (lost !== undefined) throw new Refused(`Question "${lost}" can't be dropped: the user is writing a comment on it.`);
    const corrected = Object.keys(corrections).find(id => !after.terms.some(t => t.id === id));
    if (corrected !== undefined) throw new Refused(`Term "${corrected}" can't be dropped: the user is correcting it.`);
    const asked = (input.dropAssumptions ?? []).find(id => asks[id]);
    if (asked !== undefined) throw new Refused(`Assumption "${asked}" can't be dropped: the user is about to send that they want to decide it.`);
    writePrototypes(input.prototypes ?? [], after);
    // With the grilling finished, the agent waits for nothing else.
    if (after.finished) lastSigns.delete(sessionOf(request));
    save(after);
    // What the user had prepared on an ADR or a prototype doesn't go with a newer one.
    keepDrafts(readDrafts());
    json(response, 200, summary(before, record));
  },
  'POST /agent/report': async (request, response) => {
    const input = await readJson(request);
    const reported = report(record, input);
    // One whose session went and left a subagent behind doesn't take over from the one at work.
    if (!isHere(worker)) worker = sessionOf(request);
    save(reported);
    json(response, 200, view(record, agent).working);
  },
  // The agent takes a send as soon as there is one, or gets null after a while: the command asks
  // again, and finds out that way if the server is gone.
  'POST /agent/wait': async (request, response) => {
    const session = sessionOf(request), sign = lastSigns.get(session), { seconds } = await readJson(request);
    // It was there until now, however long ago it asked.
    const stop = () => { waiting.delete(waiter); lastSigns.set(session, Date.now()); };
    const waiter = {
      session,
      answer() {
        if (!hasSend(record)) return;
        stop();
        worker = session;
        save(take(record));
        json(response, 200, withLastVersions(takenSend(record, Object.keys(readDrafts().answers))));
      },
      // Told of the pause, the agent goes.
      pause() {
        waiting.delete(waiter);
        lastSigns.delete(session);
        json(response, 200, { paused: true });
      },
      leave() {
        waiting.delete(waiter);
        json(response, 409, { error: 'The session that was waiting has closed.' });
      },
    };
    if (isToTell(record, session)) {
      waiter.pause();
      return save(tell(record, session));
    }
    if (record.paused) save(unpause(record));
    const timer = setTimeout(() => { stop(); json(response, 200, null); }, Math.min(POLL, (seconds ?? Infinity) * 1000));
    response.on('close', () => {
      clearTimeout(timer);
      waiting.delete(waiter);
      // Cut before its answer, the command was stopped. If it was the session's last one, so was the agent.
      if (!response.writableEnded && lastSigns.get(session) === sign) lastSigns.delete(session);
      watchAgent();
    });
    waiting.add(waiter);
    waiter.answer();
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
    if (route && request.method === 'POST' && path.startsWith('/agent/') && path !== '/agent/split') {
      const sessionId = sessionIdOf(request);
      if (sessionId && !record.sessions.includes(sessionId)) save(takesPart(record, sessionId));
      lastSigns.set(sessionOf(request), Date.now());
      watchAgent();
    }
    if (route) return await route(request, response);
    if (request.method === 'GET' && showPrototype(path, response)) return;
    if (request.method !== 'GET' || !file) return json(response, 404, { error: 'Not found.' });
    response.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache', 'content-security-policy': PAGE });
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
