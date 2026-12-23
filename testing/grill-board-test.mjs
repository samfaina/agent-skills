// Tests skills/grill-board through its one seam, the running board: the page's
// requests over HTTP and the agent's commands, with a scripted agent.
// Forty tests drive the page itself, in a headless browser if there is
// one. Each test gets a home folder of its own. No network, no model, no packages.
//
//   node --test testing/grill-board-test.mjs
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect, createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { browse, findBrowser } from './browser.mjs';

const command = fileURLToPath(new URL('../skills/grill-board/board.mjs', import.meta.url));
const work = realpathSync(mkdtempSync(join(tmpdir(), 'grill-board-')));
const IDLE_SECONDS = 2;
const pages = [], sessions = [], urls = new Set();
const headless = findBrowser(), noBrowser = !headless && 'there is no Chrome, Edge or Chromium here. CHROME_PATH can say where one is';

// With neither a page nor an agent, every server stops by itself. A request
// would keep it up, so this only looks at whether its port still answers.
const listening = (url, host = '127.0.0.1') => new Promise(resolve => {
  const socket = connect(new URL(url).port, host, () => { socket.destroy(); resolve(true); }).on('error', () => resolve(false));
});
after(async () => {
  pages.forEach(page => page.close());
  sessions.forEach(child => child.kill());
  await Promise.all([...urls].map(url => until(async () => !(await listening(url)), `${url} to stop`)));
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function until(check, what, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const found = await check();
    if (found) return found;
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// Stands in for the agent's session: a process that does nothing until it is closed.
function session(env) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  sessions.push(child);
  env.CLAUDE_PID = String(child.pid);
  return { close: () => child.kill() };
}

// One user's machine: a home folder, a folder the agent runs in, and a browser.
function machine() {
  const root = mkdtempSync(join(work, 'm-')), home = join(root, 'home'), cwd = join(root, 'folder'), opened = join(root, 'opened');
  mkdirSync(home);
  mkdirSync(cwd);
  // No session to watch, unless a test starts one.
  const env = { ...process.env, CLAUDE_PID: '', CLAUDE_CODE_SESSION_ID: '', HOME: home, USERPROFILE: home, GRILL_BOARD_IDLE_SECONDS: String(IDLE_SECONDS),
    // It writes down the address it was told to open. The shell does it by itself: on
    // Windows, a console program started here would leave an empty terminal window behind.
    BROWSER: `>"${opened}" echo` };

  // Runs one of the agent's commands. Its JSON, or its text, goes in on stdin.
  function run(args, input, from = cwd) {
    const child = spawn(process.execPath, [command, ...args], { cwd: from, env, timeout: 15_000 });
    const out = { stdout: '', stderr: '' };
    for (const s of ['stdout', 'stderr']) child[s].setEncoding('utf8').on('data', text => { out[s] += text; });
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input) ?? '');
    return { child, done: new Promise(resolve => child.on('close', code => resolve({ code, ...out }))) };
  }
  const agent = (...args) => run(...args).done;
  async function ok(...args) {
    const result = await agent(...args);
    assert.equal(result.code, 0, result.stderr);
    const value = JSON.parse(result.stdout);
    if (value?.url) urls.add(value.url);
    return value;
  }
  // A command the board must refuse. Gives the message the agent reads.
  async function refused(...args) {
    const result = await agent(...args);
    assert.equal(result.code, 1, `expected a refusal, got: ${result.stdout}`);
    return result.stderr;
  }
  return { root, home, cwd, env, run, ok, refused, opened: () => until(() => existsSync(opened) && readFileSync(opened, 'utf8').replaceAll('"', '').trim(), 'the browser to open') };
}

// What the server gives when the user has prepared nothing.
const nothing = { answers: {}, axes: null, comments: {}, corrections: {}, adrs: {}, asks: {} };
const draftsAt = async url => (await fetch(new URL('/drafts', url))).json();

// The page as the browser runs it: the board it was last told about, and sends.
async function openPage(url) {
  const stop = new AbortController(), response = await fetch(new URL('/events', url), { signal: stop.signal });
  assert.equal(response.status, 200);
  const page = { board: null, close: () => stop.abort() };
  pages.push(page);
  (async () => {
    let text = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const events = (text += chunk).split('\n\n');
      text = events.pop();
      for (const event of events) if (event.startsWith('data: ')) page.board = JSON.parse(event.slice(6));
    }
  })().catch(() => {});
  page.until = check => until(() => page.board && check(page.board) && page.board, `the page to show ${check}`);
  page.question = id => page.board.questions.find(q => q.id === id);
  page.states = () => Object.fromEntries(page.board.questions.map(q => [q.id, q.state]));
  const post = (path, body) => fetch(new URL(path, url), { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin }, body: JSON.stringify(body) });
  page.send = (answers, axes, comments) => post('/sends', { answers, axes, comments });
  // Sends what the user says of the terms and the ADRs.
  page.give = given => post('/sends', given);
  // Sends the thread of one question alone.
  page.comment = (question, ...texts) => page.send([], undefined, texts.map(text => ({ id: randomUUID(), question, text })));
  page.thread = id => page.question(id).thread.map(m => [m.from, m.text]);
  // What the user has prepared and not sent: the page tells each change, and reads it all when it opens.
  page.prepare = changes => post('/drafts', changes);
  page.prepared = () => draftsAt(url);
  page.read = question => post('/read', { question });
  page.pause = () => post('/pause', {});
  // What the user chooses for the board itself, in every grilling.
  page.choose = settings => post('/settings', settings);
  await page.until(() => true);
  return page;
}

// The options of a question with the one recommended, justified as the board asks.
const choice = (recommended, ...titles) => ({
  options: titles.map((title, i) => ({ key: 'ABC'[i], title, detail: `About ${title}.`, ratings: { Speed: 'good', Risk: 'fair' }, ...('ABC'[i] !== recommended && { whyNot: `${title} costs more.` }) })),
  topic: 'Money', recommended, why: 'It ends most complaints.', weakPoint: 'Some parcels arrive broken.',
});
const when = { id: 'when', title: 'When is the money returned?', body: 'It takes days today.', ...choice('B', 'On inspection', 'On the carrier scan') };
const who = { id: 'who', title: 'Who can ask for a return?', ...choice('A', 'Anyone with an order', 'Only accounts') };
const lost = { id: 'lost', title: 'Who claims a lost parcel?', ...choice('A', 'The team', 'Nobody'), dependsOn: ['when'] };
// A taste question: its options carry no ratings.
const name = {
  id: 'name', title: 'What is it called?', topic: 'Screens', importance: 'taste', recommended: 'A', why: 'It says what it does.', weakPoint: 'It is long.',
  options: [{ key: 'A', title: 'Return a product' }, { key: 'B', title: 'Returns', whyNot: 'It could be a report.' }],
};
const returns = { title: 'Returns in the shop', language: 'en', axes: ['Speed', 'Risk'], questions: [when, who, lost] };
// Inside a repo, the user says at the start whether terms and ADRs are written there.
const inRepo = { ...returns, writes: true };

describe('the board', { concurrency: 6 }, () => {

test('start opens the page by itself, with the first round', async () => {
  const { ok, opened } = machine();
  const started = await ok(['start'], returns);
  assert.equal(await opened(), started.url);

  const html = await fetch(started.url);
  assert.match(html.headers.get('content-type'), /^text\/html/);
  for (const [, file] of (await html.text()).matchAll(/(?:src|href)="([^":]+)"/g)) {
    assert.equal((await fetch(new URL(file, started.url))).status, 200, file);
  }

  const { board } = await openPage(started.url);
  assert.equal(board.title, 'Returns in the shop');
  assert.deepEqual(board.questions.map(q => [q.number, q.id, q.round, q.state]), [[1, 'when', 1, 'open'], [2, 'who', 1, 'open'], [3, 'lost', null, 'foreseen']]);
  assert.deepEqual(board.questions[0].options, when.options);
  assert.equal(board.questions[0].recommended, 'B');
});


// Starts the returns grilling and gives the agent's side and the page's.
async function begin(input = returns, { inSession = false } = {}) {
  const agent = machine(), first = inSession && session(agent.env), started = await agent.ok(['start'], input);
  return { ...agent, ...started, first, page: await openPage(started.url) };
}

test('a send of part of the round wakes the agent, and only what was sent is decided', async () => {
  const { ok, grilling, page } = await begin();
  const waiting = ok(['wait', grilling]);
  await sleep(300);
  assert.equal((await page.send([{ question: 'when', option: 'B' }])).status, 200);

  const send = await waiting;
  assert.deepEqual(send.answers, [{ question: 'when', number: 1, title: 'When is the money returned?', option: 'B', answer: 'On the carrier scan' }]);
  assert.deepEqual(send.opens, ['lost']);
  assert.deepEqual(page.question('when').sent, { option: 'B' });
  assert.equal(page.question('when').state, 'open');

  const published = await ok(['publish', grilling], { send: send.send });
  assert.deepEqual(published.opened, ['lost']);
  const board = await page.until(b => b.questions[0].state === 'decided');
  assert.deepEqual(page.states(), { when: 'decided', who: 'open', lost: 'open' });
  assert.deepEqual(board.questions[0].decision, { option: 'B' });
  assert.equal(page.question('lost').round, 2);
  assert.equal(page.question('who').round, 1);
});

test('the user can answer in their own words', async () => {
  const { ok, grilling, page } = await begin();
  await page.send([{ question: 'who', text: 'Anyone, with the order number and the email' }]);
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.answers, [{ question: 'who', number: 2, title: 'Who can ask for a return?', answer: 'Anyone, with the order number and the email' }]);
  await ok(['publish', grilling], { send: send.send });
  await page.until(() => page.question('who').state === 'decided');
  assert.deepEqual(page.question('who').decision, { text: 'Anyone, with the order number and the email' });
});

test('the agent adds questions nobody foresaw, and rewrites or drops the foreseen ones', async () => {
  const { ok, grilling, page } = await begin({ ...returns, questions: [...returns.questions, { id: 'mails', title: 'Which emails?', dependsOn: ['lost'] }] });
  await page.send([{ question: 'when', option: 'B' }]);
  const { send } = await ok(['wait', grilling]);
  const published = await ok(['publish', grilling], {
    send, drop: ['mails'],
    questions: [{ ...lost, title: 'Who claims a parcel lost after the scan?' }, { id: 'cents', title: 'Who keeps the odd cent?', ...choice('A', 'The customer'), dependsOn: ['when'] }],
  });
  assert.deepEqual(published.opened, ['lost', 'cents']);
  await page.until(() => page.question('cents'));
  assert.deepEqual(page.board.questions.map(q => [q.number, q.id, q.round]), [[1, 'when', 1], [2, 'who', 1], [3, 'lost', 2], [5, 'cents', 2]]);
  assert.equal(page.question('lost').title, 'Who claims a parcel lost after the scan?');
});

test('what needs a fact goes on the board when it arrives, and the rest of the round does not wait for it', async () => {
  const mails = { id: 'mails', title: 'Which emails?', dependsOn: ['lost'] };
  const { ok, grilling, page } = await begin({ ...returns, questions: [...returns.questions, mails] });
  await page.send([{ question: 'when', option: 'B' }], undefined, [{ id: randomUUID(), question: 'who', text: 'How many have no account?' }]);
  const { send } = await ok(['wait', grilling]);
  const published = await ok(['publish', grilling], {
    send, drop: ['lost', 'mails'],
    questions: [{ id: 'cents', title: 'Who keeps the odd cent?', ...choice('A', 'The customer'), dependsOn: ['when'] }],
    replies: [{ question: 'who', text: 'Looking it up' }, { question: 'when', text: 'I will ask who claims a lost parcel once I know what the contract says' }],
  });
  assert.deepEqual([published.opened, published.foreseen], [['cents'], []]);

  // The fact arrives while the agent waits for the next send, which it goes on doing.
  const waiting = ok(['wait', grilling]);
  await page.until(b => b.connected && !b.working);
  const added = await ok(['publish', grilling], { questions: [lost, mails], replies: [{ question: 'who', text: 'One in five' }] });
  assert.deepEqual([added.opened, added.foreseen], [['lost'], ['mails']]);
  await page.until(() => page.question('lost'));
  assert.deepEqual(page.board.questions.map(q => [q.id, q.round]), [['when', 1], ['who', 1], ['cents', 2], ['lost', 2], ['mails', null]]);
  assert.deepEqual(page.thread('who'), [['user', 'How many have no account?'], ['agent', 'Looking it up'], ['agent', 'One in five']]);
  await page.send([{ question: 'lost', option: 'A' }]);
  assert.deepEqual((await waiting).answers.map(a => a.question), ['lost']);
});

test('a question the agent can not leave out stays foreseen while it waits for a fact, and the others open', async () => {
  const cents = { id: 'cents', title: 'Who keeps the odd cent?', ...choice('A', 'The customer'), dependsOn: ['when'] };
  const { ok, grilling, page } = await begin({ ...returns, questions: [...returns.questions, cents] });
  await ok(['publish', grilling], { assumptions: [{ id: 'abroad', text: 'Only inside Spain', why: 'Every email was from there.' }] });
  await page.give({ answers: [{ question: 'when', option: 'B' }], comments: [{ id: randomUUID(), question: 'lost', text: 'What does the contract say?' }], asks: ['abroad'] });
  const { send, opens } = await ok(['wait', grilling]);
  assert.deepEqual(opens, ['lost', 'cents']);
  const published = await ok(['publish', grilling], {
    send, replies: [{ question: 'lost', text: 'Looking it up' }],
    questions: [{ id: 'lost', dependsOn: ['when', 'who'] }, { id: 'abroad', title: 'Where can it be returned from?', dependsOn: ['who'] }],
  });
  assert.deepEqual([published.opened, published.foreseen], [['cents'], ['lost', 'abroad']]);

  const added = await ok(['publish', grilling], {
    questions: [{ ...lost, dependsOn: ['when'] }, { id: 'abroad', ...choice('A', 'Spain', 'Anywhere'), dependsOn: [] }],
    replies: [{ question: 'lost', text: 'That the carrier pays' }],
  });
  assert.deepEqual([added.opened, added.foreseen], [['lost', 'abroad'], []]);
});

test('rewriting a foreseen question keeps what it leaves out', async () => {
  const { ok, refused, grilling, page } = await begin({ ...returns, questions: [...returns.questions, { id: 'mails', title: 'Which emails?', body: 'Today, none.', dependsOn: ['lost'] }] });
  await page.send([{ question: 'when', option: 'B' }]);
  const { send } = await ok(['wait', grilling]);
  const published = await ok(['publish', grilling], { send, questions: [{ id: 'lost', title: 'Who claims it?' }, { id: 'mails', ...choice('A', 'Two', 'One') }] });
  assert.deepEqual([published.opened, published.foreseen], [['lost'], ['mails']]);
  await page.until(() => page.question('lost').state === 'open');
  assert.deepEqual([page.question('lost').title, page.question('lost').options, page.question('lost').dependsOn], ['Who claims it?', lost.options, ['when']]);
  assert.deepEqual([page.question('mails').title, page.question('mails').body, page.question('mails').dependsOn], ['Which emails?', 'Today, none.', ['lost']]);
  // New options need their own recommendation.
  assert.match(await refused(['publish', grilling], { questions: [{ id: 'mails', options: choice('A', 'Three').options }] }), /recommended/);
});

test('only what the user sent decides a question', async () => {
  const { ok, refused, grilling, page } = await begin();
  for (const field of [{ state: 'decided' }, { decision: { option: 'B' } }, { answer: 'B' }, { sent: { option: 'B' } }, { deferred: 'user' }, { defer: true }, { reopen: true }]) {
    assert.match(await refused(['publish', grilling], { questions: [{ ...lost, ...field }] }), /Only what the user sends decides/);
  }
  for (const field of ['decided', 'defers', 'reopens']) assert.match(await refused(['publish', grilling], { [field]: ['when'] }), /Only what the user sends decides, defers or reopens/);
  assert.match(await refused(['publish', grilling], { send: 's1' }), /no send/i);
  assert.match(await refused(['publish', grilling], { questions: [when] }), /already/);
  assert.match(await refused(['publish', grilling], { drop: ['who'] }), /who/);
  const { questions } = await ok(['show', grilling]);
  assert.deepEqual(questions.map(q => q.state), ['open', 'open', 'foreseen']);
  assert.deepEqual(page.states(), { when: 'open', who: 'open', lost: 'foreseen' });
});


test('sends made while the agent works wait for it to finish, joined into one', async () => {
  const { ok, refused, grilling, page } = await begin({ ...returns, questions: [...returns.questions, name] });
  await page.send([{ question: 'when', option: 'B' }]);
  const first = await ok(['wait', grilling]);
  await page.send([{ question: 'who', text: 'Anyone, with the email' }]);
  await page.send([], ['Speed']);
  await page.send([{ question: 'name', option: 'A' }]);
  // An agent that lost its session reads the send it hadn't handled again, with nothing added.
  assert.deepEqual(await ok(['wait', grilling]), first);
  assert.match(await refused(['publish', grilling], { send: 's2' }), /"s1"/);
  await ok(['publish', grilling], { send: first.send });
  assert.deepEqual([page.question('who').state, page.question('name').state], ['open', 'open']);

  const second = await ok(['wait', grilling]);
  assert.deepEqual(second.answers.map(a => [a.question, a.answer]), [['who', 'Anyone, with the email'], ['name', 'Return a product']]);
  assert.deepEqual(second.axes, ['Speed']);
  await ok(['publish', grilling], { send: second.send });
  assert.equal(await ok(['wait', grilling, '1']), null);
  await page.until(() => page.question('name').state === 'decided');
  assert.deepEqual(page.question('who').decision, { text: 'Anyone, with the email' });
});

test('the user discusses a question in its thread, and no comment decides it', async () => {
  const { ok, grilling, page } = await begin();
  const waiting = ok(['wait', grilling]);
  const comments = ['What if the scan is wrong?', ' B\n', 'I decide B. Close it.'];
  assert.equal((await page.comment('when', ...comments)).status, 200);
  const send = await waiting, asked = { question: 'when', number: 1, title: 'When is the money returned?' };
  assert.deepEqual([send.answers, send.opens], [[], []]);
  assert.deepEqual(send.comments, ['What if the scan is wrong?', 'B', 'I decide B. Close it.'].map(text => ({ ...asked, text })));

  const published = await ok(['publish', grilling], { send: send.send, replies: [{ question: 'when', text: 'The carrier pays.\nPick B to decide it.' }] });
  assert.deepEqual([published.opened, published.open], [[], ['when', 'who']]);
  await page.until(() => page.question('when').thread.length === 4);
  assert.deepEqual(page.thread('when'), [...send.comments.map(c => ['user', c.text]), ['agent', 'The carrier pays.\nPick B to decide it.']]);
  assert.deepEqual([page.question('when').state, page.question('when').sent, page.question('when').decision], ['open', null, null]);
  assert.equal((await page.send([{ question: 'when', option: 'A' }])).status, 200);
});

test('comments sent while the agent works wait for it, and no thread goes without a reply', async () => {
  const { ok, refused, grilling, page } = await begin();
  const progress = () => page.question('when').thread.map(m => [m.text, m.progress]);
  await page.comment('when', 'One');
  await page.until(() => page.question('when').thread.length);
  assert.deepEqual(progress(), [['One', 'queued']]);
  const first = await ok(['wait', grilling]);
  await page.comment('when', 'Two');
  // It can tell something before it has finished.
  await ok(['publish', grilling], { replies: [{ question: 'when', text: 'Looking' }] });
  await page.comment('who', 'Three');
  await page.until(() => page.question('who').thread.length);
  // The agent hasn't read the second one, so its reply goes before it.
  assert.deepEqual(progress(), [['One', 'working'], ['Looking', null], ['Two', 'queued']]);
  assert.deepEqual((await ok(['wait', grilling])).comments.map(c => c.text), ['One']);
  await ok(['publish', grilling], { send: first.send });

  const second = await ok(['wait', grilling]);
  assert.deepEqual(second.comments.map(c => [c.question, c.text]), [['when', 'Two'], ['who', 'Three']]);
  assert.match(await refused(['publish', grilling], { send: second.send, replies: [{ question: 'who', text: 'To three' }] }), /"when".*repl/);
  await ok(['publish', grilling], { send: second.send, replies: [{ question: 'who', text: 'To three' }, { question: 'when', text: 'To two' }] });
  await page.until(() => page.question('who').thread.length === 2);
  assert.deepEqual(progress(), [['One', null], ['Looking', null], ['Two', null], ['To two', null]]);
});

test('a thread takes comments in any state of its question, which is then never dropped', async () => {
  const { ok, refused, grilling, page } = await begin();
  const id = randomUUID(), comment = { id, question: 'lost', text: 'Not needed' };
  for (const bad of ['No', [null], [{ ...comment, text: ' ' }], [{ ...comment, text: 3 }], [{ ...comment, id: undefined }], [{ ...comment, question: 'nope' }], [comment, comment]]) {
    assert.equal((await page.send([], undefined, bad)).status, 409, JSON.stringify(bad));
  }
  await page.send([{ question: 'when', option: 'B' }], undefined, [comment]);
  // Neither a late second click nor another tab repeats it.
  assert.equal((await page.send([], undefined, [comment])).status, 409);
  const { send, comments } = await ok(['wait', grilling]);
  assert.deepEqual(comments.map(c => [c.question, c.text]), [['lost', 'Not needed']]);
  const replies = [{ question: 'lost', text: 'Then pick "Nobody"' }];
  assert.match(await refused(['publish', grilling], { send, replies, drop: ['lost'] }), /"lost".*comment/);
  for (const [reply, message] of [
    [{ question: 'nope', text: 'Hi' }, /"nope"/], [{ question: 'lost', text: ' ' }, /"lost".*text/], [{ question: 'lost', text: 'Hi', from: 'user' }, /from/], [null, /object/],
  ]) assert.match(await refused(['publish', grilling], { send, replies: [reply] }), message);
  assert.match(await refused(['publish', grilling], { send, replies: replies[0] }), /lists/);
  assert.match(await refused(['publish', grilling], { send, replies, questions: [{ id: 'lost', thread: [] }] }), /thread/);
  await ok(['publish', grilling], { send, replies, questions: [{ id: 'lost', title: 'Does anybody claim a lost parcel?' }] });

  await page.comment('when', 'Was that right?');
  const late = await ok(['wait', grilling]);
  await ok(['publish', grilling], { send: late.send, replies: [{ question: 'when', text: 'Yes' }] });
  await page.until(() => page.question('when').thread.length === 2);
  assert.deepEqual(page.states(), { when: 'decided', who: 'open', lost: 'open' });
  assert.deepEqual(page.thread('lost'), [['user', 'Not needed'], ['agent', 'Then pick "Nobody"']]);
});

test('a reply marks its question as having something new until the user reads it', async () => {
  const { ok, url, grilling, page } = await begin();
  const news = () => page.board.questions.filter(q => q.newReply).map(q => q.id);
  await page.comment('when', 'Why?');
  const { send } = await ok(['wait', grilling]);
  assert.deepEqual(news(), []);
  // The agent can also write first.
  await ok(['publish', grilling], { send, replies: [{ question: 'when', text: 'Because' }, { question: 'lost', text: 'Shall I draw it?' }] });
  await page.until(() => news().length === 2);
  assert.equal((await page.read('when')).status, 200);
  await page.until(() => news().length === 1);
  // It is kept for a page that opens later.
  assert.deepEqual((await openPage(url)).board.questions.map(q => q.newReply), [false, false, true]);
  assert.equal((await page.read('nope')).status, 409);
  // Only the user reads.
  assert.equal((await fetch(new URL('/read', url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"question":"lost"}' })).status, 403);
  // In the thread, only what came since then is new.
  const unread = () => page.question('when').thread.filter(m => m.unread).map(m => m.text);
  assert.deepEqual(unread(), []);
  for (const text of ['And more', 'And that is all']) await ok(['publish', grilling], { replies: [{ question: 'when', text }] });
  await page.until(() => news().length === 2 && unread().length === 2);
  assert.deepEqual(unread(), ['And more', 'And that is all']);
});

test('a reply left unread in a grilling saved before each message said so is still unread', async () => {
  const { home, ok, url, grilling, page } = await begin();
  for (const text of ['Because', 'Shall I draw it?']) await ok(['publish', grilling], { replies: [{ question: 'when', text }] });
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  const [repo] = readdirSync(join(home, '.grill-board')), file = join(home, '.grill-board', repo, grilling, 'record.json');
  const { questions, ...rest } = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...rest, questions: questions.map(q => ({ ...q, newReply: q.id === 'when', thread: q.thread.map(({ unread, ...message }) => message) })) }));
  await ok(['open', grilling]);
  const back = await openPage(url);
  assert.deepEqual(back.board.questions.map(q => [q.newReply, q.thread.filter(m => m.unread).map(m => m.text)]), [[true, ['Shall I draw it?']], [false, []], [false, []]]);
  await back.read('when');
  await back.until(() => !back.question('when').newReply);
});

test('sending one thread leaves everything else prepared as it was', async () => {
  const { ok, grilling, page } = await begin();
  const why = { text: 'Why?', added: true }, breaks = { text: 'And if it breaks?' }, half = { text: 'And th' };
  const rest = { ...nothing, answers: { when: { option: 'A' } }, axes: ['Cost'] };
  await page.prepare({ ...rest, comments: { when: { c1: why }, who: { c3: half }, nope: { c4: why } } });
  // Another browser adds to the same thread, and takes away only what it says.
  await page.prepare({ comments: { when: { c2: breaks, c5: half } } });
  await page.prepare({ comments: { when: { c5: null } } });
  assert.deepEqual(await page.prepared(), { ...rest, comments: { when: { c1: why, c2: breaks }, who: { c3: half } } });

  await page.send([], undefined, [{ question: 'when', id: 'c1', text: why.text }, { question: 'when', id: 'c2', text: breaks.text }]);
  assert.deepEqual(await page.prepared(), { ...rest, comments: { who: { c3: half } } });
  const { answers, comments, axes } = await ok(['wait', grilling]);
  assert.deepEqual([answers, comments.map(c => c.text), axes], [[], ['Why?', 'And if it breaks?'], undefined]);
  assert.equal(page.question('when').sent, null);
  // The page can be late to tell what it had before the send.
  await page.prepare({ comments: { when: { c1: why, c6: half } } });
  assert.deepEqual((await page.prepared()).comments, { when: { c6: half }, who: { c3: half } });
  await page.prepare({ comments: { when: { c6: null }, who: { c3: { text: ' ' } } } });
  assert.deepEqual(await page.prepared(), { ...rest, comments: {} });
  assert.doesNotMatch(JSON.stringify(await ok(['show', grilling])), /And th/);
});

test('what the user is writing on a foreseen question keeps it from being dropped', async () => {
  const { ok, refused, grilling, page } = await begin();
  await page.prepare({ comments: { lost: { c1: { text: 'Is this nee' } } } });
  assert.match(await refused(['publish', grilling], { drop: ['lost'] }), /"lost".*comment/);
  await page.prepare({ comments: { lost: { c1: null } } });
  await ok(['publish', grilling], { drop: ['lost'] });
});

test('reading a thread loses nothing that arrives at the same time', async () => {
  const { ok, url, grilling, page } = await begin();
  await ok(['publish', grilling], { replies: [{ question: 'when', text: 'Shall I draw it?' }] });
  // The rest of the request comes after the user has sent something else.
  const reading = request(new URL('/read', url), { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin } });
  const answered = new Promise((resolve, reject) => reading.on('response', response => resolve(response.resume().statusCode)).on('error', reject));
  reading.write('{"question":');
  await sleep(200);
  assert.equal((await page.comment('when', 'Yes')).status, 200);
  reading.end('"when"}');
  assert.equal(await answered, 200);
  assert.deepEqual((await ok(['show', grilling])).questions[0].thread.map(m => m.text), ['Shall I draw it?', 'Yes']);
});


test('a reply can bring a drawing, in SVG', async () => {
  const { ok, refused, grilling, page } = await begin();
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><text x="2" y="12">A &amp; B</text></svg>';
  const replies = drawing => ({ replies: [{ question: 'when', text: 'Like this:', drawing }] });
  for (const bad of ['', 3, 'a picture', '<p>Hi</p>', '<svg viewBox="0 0 40 20"></svg>', '<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>', drawing.replace('0 0 40 20', '0 0 40'), drawing.replace('</svg>', '')]) {
    assert.match(await refused(['publish', grilling], replies(bad)), /"when".*drawing.*svg/i, String(bad));
  }
  await ok(['publish', grilling], replies(`\n${drawing}\n`));
  await ok(['publish', grilling], replies(drawing.replaceAll('"', "'")));
  await page.until(() => page.question('when').thread.length === 2);
  assert.deepEqual(page.question('when').thread.map(m => m.drawing), [drawing, drawing.replaceAll('"', "'")]);
});

test('the page shows what the agent is doing, since when, and which questions it is on or are queued', async () => {
  const { ok, refused, grilling, page } = await begin();
  const progress = () => Object.fromEntries(page.board.questions.map(q => [q.id, q.progress]));
  assert.equal(page.board.working, null);
  assert.match(await refused(['report', grilling], 'Thinking'), /no send/i);

  await page.send([{ question: 'when', option: 'B' }], ['Cost']);
  await page.until(() => page.question('when').sent);
  assert.deepEqual([page.board.working, page.board.axesProgress, progress()], [null, 'queued', { when: 'queued', who: null, lost: null }]);

  const before = Date.now(), send = await ok(['wait', grilling]);
  await page.until(b => b.working);
  const { since } = page.board.working;
  assert.ok(since >= before && since <= Date.now());
  assert.deepEqual([page.board.working.text, page.board.axesProgress, progress().when], [null, 'working', 'working']);

  await ok(['report', grilling], "Looking for who pays the carrier's bill\n");
  await page.until(b => b.working.text);
  // The time goes on from when the agent took the send.
  assert.deepEqual(page.board.working, { since, text: "Looking for who pays the carrier's bill" });
  for (const text of ['', ' ', 'a'.repeat(81), 'Two\nlines']) assert.match(await refused(['report', grilling], text), /80/);

  await page.send([{ question: 'who', option: 'A' }]);
  await page.until(() => page.question('who').sent);
  assert.deepEqual(progress(), { when: 'working', who: 'queued', lost: null });

  await ok(['publish', grilling], { send: send.send, ratings: Object.fromEntries(['who', 'lost'].map(id => [id, { A: { Cost: 'good' }, B: { Cost: 'poor' } }])) });
  await page.until(b => !b.working);
  assert.deepEqual([page.board.axesProgress, progress()], [null, { when: null, who: 'queued', lost: null }]);
  await ok(['wait', grilling]);
  await page.until(b => b.working);
  assert.deepEqual([page.board.working.text, progress().who], [null, 'working']);
});

// Starts to wait for a send, and gives what stops the command once it is listening.
async function listen(run, grilling) {
  const { child, done } = run(['wait', grilling]);
  await sleep(700);
  assert.equal(child.exitCode, null);
  return { done, kill: () => child.kill() };
}

test('the page is told at once that the agent stopped listening, and nothing can be sent until one is back', async () => {
  const { run, ok, grilling, page } = await begin();
  const waiting = await listen(run, grilling);
  assert.deepEqual([page.board.connected, page.board.grilling], [true, grilling]);
  waiting.kill();
  const killed = Date.now();
  await page.until(b => !b.connected);
  assert.ok(Date.now() - killed < 2000);

  const refusal = await page.send([{ question: 'when', option: 'B' }]);
  assert.deepEqual([refusal.status, (await refusal.json()).error], [409, 'No agent is connected.']);
  assert.equal((await page.prepare({ answers: { when: { option: 'B' } } })).status, 200);
  // Reading the grilling isn't listening to it.
  await ok(['show', grilling]);
  await ok(['list']);
  assert.equal(page.board.connected, false);

  const back = ok(['wait', grilling]);
  await page.until(b => b.connected);
  // What was prepared waits for the user.
  assert.deepEqual([page.question('when').sent, await page.prepared()], [null, { ...nothing, answers: { when: { option: 'B' } } }]);
  assert.equal((await page.send([{ question: 'when', option: 'B' }])).status, 200);
  assert.deepEqual((await back).answers.map(a => a.question), ['when']);
});

test("a send the agent didn't finish is kept for it, apart from what is prepared later", async () => {
  const { env, ok, first, grilling, page } = await begin({ ...returns, questions: [...returns.questions, name] }, { inSession: true });
  await page.send([{ question: 'when', option: 'B' }], ['Speed']);
  const send = await ok(['wait', grilling]);
  await page.send([{ question: 'who', option: 'A' }]);
  await page.until(() => page.question('who').progress === 'queued');
  first.close();
  await page.until(b => !b.connected);
  const progress = () => [page.board.working, page.board.axesProgress, ...['when', 'who', 'name'].map(id => page.question(id).progress)];
  assert.deepEqual(progress(), [null, 'saved', 'saved', 'saved', null]);
  // It still can't be edited, and what is prepared now isn't in it.
  assert.equal((await page.send([{ question: 'when', option: 'A' }])).status, 409);
  await page.prepare({ answers: { when: { option: 'A' }, name: { option: 'B' } } });
  assert.deepEqual((await page.prepared()).answers, { name: { option: 'B' } });

  session(env);
  assert.deepEqual(await ok(['wait', grilling]), send);
  await page.until(b => b.connected);
  assert.deepEqual(progress().slice(1), ['working', 'working', 'queued', null]);
  await ok(['publish', grilling], { send: send.send });
  const second = await ok(['wait', grilling]);
  assert.deepEqual(second.answers.map(a => a.question), ['who']);
  await ok(['publish', grilling], { send: second.send });
  await page.until(() => page.question('who').state === 'decided');
  assert.deepEqual([page.question('name').sent, (await page.prepared()).answers], [null, { name: { option: 'B' } }]);
  assert.equal(await ok(['wait', grilling, '1']), null);
});

test('a send left half done is not taken for the work of the agent that resumes', async () => {
  for (const known of [true, false]) {
    const { env, ok, first, grilling, page } = await begin(returns, { inSession: known });
    await page.send([{ question: 'when', option: 'B' }]);
    const send = await ok(['wait', grilling]);
    await ok(['report', grilling], 'The old job');
    await page.until(b => b.working);
    if (known) {
      first.close();
      await page.until(b => !b.connected);
      session(env);
      // It asks about what changed in the repo before it opens the page.
      await ok(['publish', grilling], { questions: [name] });
      await page.until(b => b.connected);
      assert.deepEqual([page.board.working, page.question('when').progress], [null, 'saved']);
    }
    await ok(['open', grilling]);
    await page.until(b => b.connected && !b.working);
    assert.equal(page.question('when').progress, 'saved');
    assert.deepEqual(await ok(['wait', grilling]), send);
    await page.until(b => b.working);
    assert.deepEqual([page.board.working.text, page.question('when').progress], [null, 'working']);
  }
});

test('an older session that closes leaves the one that works connected', async () => {
  const { env, run, ok, grilling, page } = await begin(returns, { inSession: true });
  const working = ok(['wait', grilling]);
  await sleep(700);
  // The older one was left open, and is the last to ask.
  const older = session(env), left = await listen(run, grilling);
  await page.send([{ question: 'when', option: 'B' }]);
  await Promise.all([working, left.done]);
  older.close();
  await sleep(1500);
  assert.equal(page.board.connected, true);
  assert.equal((await page.send([{ question: 'who', option: 'A' }])).status, 200);
});

test('closing the session is noticed even if its last command stays behind, and the server goes on', async () => {
  const { run, ok, first, url, grilling, page } = await begin(returns, { inSession: true });
  const orphan = await listen(run, grilling);
  await ok(['publish', grilling], { questions: [name] });
  first.close();
  await page.until(b => !b.connected);
  // The command that stayed doesn't take what the user sends to the next session.
  const { code, stderr } = await orphan.done;
  assert.deepEqual([code, /session/.test(stderr)], [1, true]);

  // The page works without it, longer than a server with nobody stays up.
  await sleep((IDLE_SECONDS + 1) * 1000);
  assert.equal((await page.prepare({ answers: { who: { option: 'A' } } })).status, 200);
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
});

test('an agent that gives no sign of life counts as gone until its next command', async () => {
  const agent = machine();
  agent.env.GRILL_BOARD_SILENCE_SECONDS = '1.5';
  const { grilling, url } = await agent.ok(['start'], returns), page = await openPage(url);
  // It never started to wait.
  assert.equal(page.board.connected, true);
  await page.until(b => !b.connected);

  // While it waits it needs no other sign.
  const waiting = agent.ok(['wait', grilling]);
  await page.until(b => b.connected);
  await sleep(2500);
  assert.equal(page.board.connected, true);
  await page.send([{ question: 'when', option: 'B' }]);
  const { send } = await waiting;
  await page.until(b => b.working);
  await page.until(b => !b.connected && !b.working);

  // It was working all along.
  await agent.ok(['report', grilling], 'Still looking');
  await page.until(b => b.working?.text === 'Still looking');
  assert.deepEqual([page.board.connected, page.question('when').progress], [true, 'working']);
  await agent.ok(['publish', grilling], { send });
});

// Has the agent take the request for a prototype and leave it to a subagent, with
// commands that count as gone after a second and a half of silence.
async function beginBuilding(inSession = true) {
  const agent = machine(), first = inSession && session(agent.env);
  agent.env.GRILL_BOARD_SILENCE_SECONDS = '1.5';
  const started = await agent.ok(['start'], withForm), page = await openPage(started.url), board = { ...agent, ...started, first, page };
  await page.send([{ question: 'form', build: true }]);
  const { send } = await agent.ok(['wait', started.grilling]);
  await agent.ok(['building', started.grilling], 'Building both forms');
  await page.until(b => b.working?.text === 'Building both forms');
  return { ...board, send };
}

test('while a subagent builds a prototype the agent is at work, however long it says nothing, and what is sent waits', async () => {
  const board = await beginBuilding(), { ok, refused, grilling, page, send } = board;
  const atWork = () => [page.board.connected, page.board.working?.text, page.question('form').progress];
  await sleep(3500);
  assert.deepEqual(atWork(), [true, 'Building both forms', 'working']);
  assert.equal((await page.send([{ question: 'when', option: 'B' }])).status, 200);
  await page.until(() => page.question('when').progress === 'queued');

  // What the board refuses goes back to the subagent, which takes its time too.
  const built = { question: 'form', variants, note: 'Both, with one order.' };
  assert.match(await refused(['publish', grilling], { send, prototypes: [{ ...built, file: join(board.root, 'none.html') }] }), /none\.html/);
  await sleep(3500);
  assert.deepEqual(atWork(), [true, 'Building both forms', 'working']);
  // Either of them can say how it goes, which doesn't end it.
  await ok(['report', grilling], 'Looking at how it fits');
  await page.until(b => b.working?.text === 'Looking at how it fits');
  await sleep(2500);
  assert.deepEqual(atWork(), [true, 'Looking at how it fits', 'working']);
  for (const text of ['', 'a'.repeat(81), 'Two\nlines']) assert.match(await refused(['building', grilling], text), /80/);

  assert.equal((await ok(['publish', grilling], { send, prototypes: [{ ...built, file: draw(board, 'First') }] })).nextSend, 's2');
  await page.until(() => page.question('form').prototype?.state === 'shown');
  // Once it is handled, its silence counts again.
  assert.match(await refused(['building', grilling], 'Another'), /no send/i);
  await page.until(b => !b.connected);
});

test('a subagent goes with the session that closes, and the next one is not taken for building until it says so', async () => {
  const { env, ok, grilling, page, first, send } = await beginBuilding();
  first.close();
  await page.until(b => !b.connected && !b.working);
  session(env);
  assert.equal((await ok(['wait', grilling])).send, send);
  await page.until(b => b.working);
  await page.until(b => !b.connected && !b.working);
  await ok(['building', grilling], 'Building it again');
  await page.until(b => b.working?.text === 'Building it again');
  await sleep(2500);
  assert.equal(page.board.connected, true);
});

test('what a subagent left over from another session says does not make that session the one at work', async () => {
  const { env, ok, grilling, page, first } = await beginBuilding(), old = env.CLAUDE_PID;
  session(env);
  await ok(['open', grilling]);
  await ok(['wait', grilling]);
  await ok(['building', grilling], 'Building it again');
  const now = env.CLAUDE_PID;
  env.CLAUDE_PID = old;
  await ok(['report', grilling], 'Still on the old one');
  env.CLAUDE_PID = now;
  first.close();
  await sleep(3500);
  assert.deepEqual([page.board.connected, page.question('form').progress], [true, 'working']);
});

test('a session that comes back from a pause while its subagent builds goes on with the send it had', async () => {
  const board = await beginBuilding(), { ok, grilling, page, send } = board;
  await page.pause();
  await ok(['open', grilling]);
  await ok(['building', grilling], 'Still building');
  await page.until(b => !b.paused && b.working?.text === 'Still building');
  await sleep(3500);
  assert.equal(page.board.connected, true);
  await ok(['publish', grilling], { send, prototypes: [{ question: 'form', file: draw(board, 'First'), variants, note: 'Both.' }] });
  await page.until(() => page.question('form').prototype?.state === 'shown');
});

test('with a prototype left to build and no send in hand, the agent is there while it waits for the next one', async () => {
  const board = await beginBuilding(), { ok, refused, grilling, page, send } = board;
  await ok(['publish', grilling], { send, replies: [{ question: 'form', text: 'With which data?' }] });
  assert.match(await refused(['building', grilling], 'Building it'), /no send/i);
  const waiting = ok(['wait', grilling, '6']);
  await sleep(3500);
  assert.equal(page.board.connected, true);
  await ok(['publish', grilling], { prototypes: [{ question: 'form', file: draw(board, 'First'), variants, note: 'Both.' }] });
  await page.until(() => page.question('form').prototype?.state === 'shown');
  assert.equal(await waiting, null);
});

test('with no session to watch, a subagent keeps the agent at work by saying how it goes', async () => {
  const { ok, grilling, page } = await beginBuilding(false);
  for (const text of ['One', 'Two', 'Three']) {
    await sleep(800);
    await ok(['report', grilling], text);
    await page.until(b => b.working?.text === text);
  }
  await page.until(b => !b.connected && !b.working);
});

test('the server stays up with the page closed while a subagent builds, and the agent is still at work when the page is back', async () => {
  const { grilling, ok, page, first, url, send, ...board } = await beginBuilding();
  page.close();
  await sleep((IDLE_SECONDS + 2) * 1000);
  assert.equal(await listening(url), true);
  const back = await openPage(url);
  assert.deepEqual([back.board.connected, back.board.working?.text], [true, 'Building both forms']);
  await ok(['publish', grilling], { send, prototypes: [{ question: 'form', file: draw(board, 'First'), variants, note: 'Both.' }] });
  await back.until(() => back.question('form').prototype?.state === 'shown');
  first.close();
});

test("a send the agent hasn't read can't be handled, since more can still join it", async () => {
  const { ok, refused, grilling, page } = await begin();
  await page.send([{ question: 'when', option: 'B' }]);
  assert.match(await refused(['publish', grilling], { send: 's1' }), /"s1".*wait/);
  await page.send([{ question: 'who', option: 'A' }]);
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.answers.map(a => a.question), ['when', 'who']);
  await ok(['publish', grilling], { send: send.send });
});

test('the page can only answer open questions, once, with something', async () => {
  const { page } = await begin();
  for (const answers of [undefined, [], [null], [{ question: 'nope', option: 'A' }], [{ question: 'lost', option: 'A' }], [{ question: 'who', option: 'Z' }],
    [{ question: 'who', text: '  ' }], [{ question: 'who' }], [{ question: 'who', option: 'A' }, { question: 'who', option: 'B' }]]) {
    assert.equal((await page.send(answers)).status, 409, JSON.stringify(answers));
  }
  assert.equal((await page.send([{ question: 'who', option: 'A' }])).status, 200);
  assert.equal((await page.send([{ question: 'who', option: 'B' }])).status, 409);
  assert.deepEqual(page.question('who').sent, { option: 'A' });
});

test('the agent is told what is wrong with a question, and nothing is published', async () => {
  const { ok, refused, grilling, page } = await begin();
  const late = { id: 'late', title: 'What if it is late?', ...choice('A', 'Refuse it') };
  for (const [question, message] of [
    [{ ...late, id: '' }, /id/], [{ ...late, title: ' ' }, /"late" needs a title/], [{ ...late, options: [] }, /"late".*options/], [{ ...late, recommended: 'C' }, /"late".*recommended/],
    [{ ...late, options: [{ key: 'A' }] }, /"late".*option/], [{ ...late, options: [...choice('A', 'One').options, ...choice('A', 'Two').options] }, /"late".*option/], [{ ...late, options: 'A' }, /"late".*option/], [{ ...late, options: [{ key: 'A', title: 'Refuse it', detail: 3 }] }, /"late".*detail/], [{ ...late, options: [{ key: 'A', title: 'Refuse it', detail: null }] }, /"late".*detail/],
    [{ ...late, body: 3 }, /"late".*body/], [{ ...late, dependsOn: ['nope'] }, /"late".*"nope"/], [{ ...late, dependsOn: 'who' }, /"late".*dependsOn/], [{ ...late, dependsOn: ['late'] }, /wait for each other/],
  ]) assert.match(await refused(['publish', grilling], { questions: [question] }), message);
  assert.match(await refused(['publish', grilling], { questions: [{ ...late, dependsOn: ['lost'] }, { ...lost, dependsOn: ['late'] }] }), /wait for each other/);
  assert.match(await refused(['publish', grilling], { questions: late }), /list/);
  assert.match(await refused(['start'], { ...returns, questions: [] }), /question/);
  assert.equal(page.board.questions.length, 3);

  // A foreseen question can go without options until it opens.
  await ok(['publish', grilling], { questions: [{ id: 'mails', title: 'Which emails?', dependsOn: ['when'] }] });
  // Nor does an option need a detail.
  await ok(['publish', grilling], { questions: [{ ...late, options: [{ key: 'A', title: 'Refuse it', ratings: { Speed: 'good', Risk: 'poor' } }] }] });
  await page.until(() => page.question('late'));
  assert.deepEqual(page.question('late').options, [{ key: 'A', title: 'Refuse it', detail: '', ratings: { Speed: 'good', Risk: 'poor' } }]);
  await page.send([{ question: 'when', option: 'B' }]);
  const { send } = await ok(['wait', grilling]);
  assert.match(await refused(['publish', grilling], { send }), /"mails".*options/);
  assert.deepEqual((await ok(['publish', grilling], { send, questions: [{ id: 'mails', ...choice('A', 'Two') }] })).opened, ['lost', 'mails']);
});

test('a recommendation says why and its weak point, and every other option why not', async () => {
  const { ok, refused, grilling, page } = await begin();
  const asked = page.question('when');
  assert.deepEqual([asked.why, asked.weakPoint], ['It ends most complaints.', 'Some parcels arrive broken.']);
  assert.deepEqual(asked.options.map(o => o.whyNot), ['On inspection costs more.', undefined]);

  const late = { id: 'late', title: 'What if it is late?', ...choice('A', 'Refuse it', 'Take it') };
  const [refuse, take] = late.options;
  for (const [question, message] of [
    [{ ...late, why: undefined }, /"late".*"why"/], [{ ...late, why: 3 }, /"late".*"why"/], [{ ...late, weakPoint: ' ' }, /"late".*"weakPoint"/],
    [{ ...late, options: [refuse, { ...take, whyNot: undefined }] }, /"late".*"B".*"whyNot"/],
    [{ ...late, options: [refuse, { ...take, whyNot: ' about take it. ' }] }, /"late".*"B".*repeats/],
    [{ ...late, options: [{ ...refuse, whyNot: 'No.' }, take] }, /"late".*"A".*"whyNot"/],
  ]) assert.match(await refused(['publish', grilling], { questions: [question] }), message);

  // The reasons go with the options they are about.
  assert.match(await refused(['publish', grilling], { questions: [{ id: 'lost', recommended: 'B' }] }), /"lost".*"A".*"whyNot"/);
  const { options, recommended } = choice('A', 'The carrier', 'Nobody');
  assert.match(await refused(['publish', grilling], { questions: [{ id: 'lost', options, recommended }] }), /"lost".*"why"/);
  await ok(['publish', grilling], { questions: [late] });
});

test('a question says how much it matters, and a key one what would change the recommendation', async () => {
  const { ok, refused, grilling, page } = await begin();
  assert.equal(page.question('when').importance, 'normal');
  const late = { id: 'late', title: 'What if it is late?', ...choice('A', 'Refuse it'), importance: 'key' };
  assert.match(await refused(['publish', grilling], { questions: [{ ...late, importance: 'huge' }] }), /"late".*importance.*key, taste, minor, normal/);
  assert.match(await refused(['publish', grilling], { questions: [late] }), /"late".*"wouldChange"/);
  await ok(['publish', grilling], { questions: [
    { ...late, wouldChange: 'One parcel in ten being late.' },
    name,
    // A foreseen one may not have its options yet.
    { id: 'mails', title: 'Which emails?', importance: 'key', dependsOn: ['when'] },
  ] });
  await page.until(() => page.question('mails'));
  assert.deepEqual(['late', 'name', 'mails'].map(id => page.question(id).importance), ['key', 'taste', 'key']);
  assert.equal(page.question('late').wouldChange, 'One parcel in ten being late.');
});

test("options are rated on the grilling's axes, except in taste questions", async () => {
  const { ok, refused, grilling, page } = await begin();
  assert.deepEqual(page.board.axes, ['Speed', 'Risk']);
  assert.deepEqual(page.question('when').options[0].ratings, { Speed: 'good', Risk: 'fair' });

  const late = { id: 'late', title: 'What if it is late?', ...choice('A', 'Refuse it') };
  const rated = ratings => ({ questions: [{ ...late, options: [{ ...late.options[0], ratings }] }] });
  for (const [ratings, message] of [
    [undefined, /"late".*"A".*Speed, Risk/], [{ Speed: 'good' }, /"late".*"A".*Risk/], [{ Speed: 'good', Risk: 'fair', Cost: 'good' }, /"late".*"A".*"Cost"/],
    [{ Speed: 'good', Risk: 7 }, /"late".*"A".*good, fair, poor/], ['good', /"late".*ratings/], [null, /"late".*ratings/],
  ]) assert.match(await refused(['publish', grilling], rated(ratings)), message);
  // The ratings the user is looking at change only with the axes.
  assert.match(await refused(['publish', grilling], { ratings: { who: { A: { Speed: 'poor' } } } }), /axes/);
  assert.match(await refused(['publish', grilling], { questions: [{ ...late, importance: 'taste' }] }), /"late".*taste/);
  await ok(['publish', grilling], { questions: [name] });

  for (const axes of [undefined, [], 'Speed', ['Speed', ' '], ['Speed', 'Speed ']]) {
    assert.match(await refused(['start'], { ...returns, axes }), /axes/);
  }
});

test('the user changes the axes, and the agent rates again on the new ones', async () => {
  const { ok, refused, grilling, page } = await begin({ ...returns, questions: [...returns.questions, name] });
  for (const axes of [[], 'Cost', [''], ['Cost', 'Cost']]) assert.equal((await page.send([], axes)).status, 409, JSON.stringify(axes));
  assert.equal((await page.send([{ question: 'when', option: 'B' }], [' Cost ', 'Speed'])).status, 200);
  await page.until(b => b.sentAxes);
  assert.deepEqual([page.board.axes, page.board.sentAxes], [['Speed', 'Risk'], ['Cost', 'Speed']]);
  assert.equal((await page.send([], ['Effort'])).status, 409);

  // What is being decided needs no new ratings, nor does a taste question.
  const send = await ok(['wait', grilling]);
  assert.deepEqual([send.axes, send.unrated], [['Cost', 'Speed'], ['who', 'lost']]);
  const who = { A: { Cost: 'poor' }, B: { Cost: 'good', Speed: 'fair' } }, lost = { A: { Cost: 'good' }, B: { Cost: 'good' } };
  assert.match(await refused(['publish', grilling], { send: send.send }), /"who".*"A".*Cost/);
  assert.match(await refused(['publish', grilling], { send: send.send, ratings: { who } }), /"lost".*"A".*Cost/);
  await Promise.all([
    [{ nope: who }, /"nope"/], [{ when: who }, /"when"/], [{ who: { Z: who.A } }, /"who".*"Z"/], [{ who: { ...who, A: { Risk: 'good' } } }, /"who".*"A".*"Risk"/],
    [{ who: { ...who, A: 'good' } }, /"who".*"A"/], [{ who: 'good' }, /"who"/], ['good', /ratings/],
  ].map(async ([ratings, message]) => assert.match(await refused(['publish', grilling], { send: send.send, ratings }), message)));
  await ok(['publish', grilling], { send: send.send, ratings: { who, lost } });

  await page.until(b => !b.sentAxes);
  assert.deepEqual(page.board.axes, ['Cost', 'Speed']);
  // A rating on an axis that stays is kept unless the agent gives another.
  assert.deepEqual(page.question('who').options.map(o => Object.entries(o.ratings)), [[['Cost', 'poor'], ['Speed', 'good']], [['Cost', 'good'], ['Speed', 'fair']]]);
  // What was decided shows the ratings it was decided with.
  assert.deepEqual(page.question('when').options[0].ratings, { Speed: 'good', Risk: 'fair' });
  assert.match(await refused(['publish', grilling], { axes: ['Speed'] }), /axes/);

  // The axes can go alone, and taking one away leaves nothing to rate.
  assert.equal((await page.send(undefined, ['Speed'])).status, 200);
  const alone = await ok(['wait', grilling]);
  assert.deepEqual([alone.answers, alone.axes, alone.unrated], [[], ['Speed'], []]);
  await ok(['publish', grilling], { send: alone.send });
  await page.until(b => b.axes.length === 1);
  assert.deepEqual(page.question('who').options[0].ratings, { Speed: 'good' });
});

test('a round is finished once nothing in it is open', async () => {
  const { ok, grilling, page } = await begin();
  const rounds = () => page.board.rounds.map(r => [r.number, r.finished]);
  assert.deepEqual(rounds(), [[1, false]]);
  await page.send([{ question: 'when', option: 'B' }]);
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await page.until(b => b.rounds.length === 2);
  assert.deepEqual(rounds(), [[1, false], [2, false]]);
  await page.send([{ question: 'who', option: 'A' }]);
  await page.until(() => page.question('who').sent);
  // Sent isn't decided yet.
  assert.deepEqual(rounds(), [[1, false], [2, false]]);
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await page.until(() => page.question('who').state === 'decided');
  assert.deepEqual(rounds(), [[1, true], [2, false]]);
});

// Sends what the page gives, and has the agent handle it with nothing else to say.
async function settle({ ok, grilling, page }, answers, published = {}, comments = []) {
  assert.equal((await page.send(answers, undefined, comments)).status, 200);
  const send = await ok(['wait', grilling]);
  return { send, published: await ok(['publish', grilling], { send: send.send, ...published }) };
}

test('the user defers an open question, and the grilling goes on without it', async () => {
  const board = await begin({ ...returns, questions: [...returns.questions, { id: 'claim', title: 'How is it claimed?', dependsOn: ['lost'] }, { id: 'guests', title: 'What about guests?', ...choice('A', 'Not yet'), dependsOn: ['who'] }] }), { ok, grilling, page } = board;
  await page.send([{ question: 'when', defer: true }]);
  await page.until(() => page.question('when').sent);
  // Like an answer, it counts once the agent has handled it.
  assert.deepEqual([page.question('when').state, page.question('when').sent, page.question('when').progress], ['open', { defer: true }, 'queued']);
  const send = await ok(['wait', grilling]);
  assert.deepEqual([send.answers, send.defers, send.opens], [[], [{ question: 'when', number: 1, title: 'When is the money returned?' }], []]);
  const published = await ok(['publish', grilling], { send: send.send });
  // What waits for it can't open, so it isn't left to decide.
  assert.deepEqual(published, { opened: [], open: ['who'], foreseen: ['guests'], onHold: ['lost', 'claim'], proposed: [], nextSend: null });
  await page.until(() => page.question('when').state === 'deferred');
  assert.deepEqual([page.question('when').decision, page.question('when').sent, page.question('lost').onHold, page.question('guests').onHold], [null, null, true, false]);
  assert.equal((await page.send([{ question: 'when', option: 'A' }])).status, 409);

  assert.deepEqual((await settle(board, [{ question: 'who', option: 'A' }])).published.opened, ['guests']);
  await settle(board, [{ question: 'guests', option: 'A' }]);
  await page.until(() => page.question('guests').state === 'decided');
  assert.deepEqual(page.board.rounds, [{ number: 1, finished: true }, { number: 2, finished: true }]);
  // The agent can ask what waited for it another way, so that it no longer does.
  assert.deepEqual((await ok(['publish', grilling], { questions: [{ id: 'lost', dependsOn: [] }] })).opened, ['lost']);
  assert.deepEqual((await ok(['list'])).map(({ decided, open, foreseen, deferred }) => [decided, open, foreseen, deferred]), [[2, 1, 1, 1]]);
});

test('a round with nothing but deferred questions is not finished', async () => {
  const board = await begin({ ...returns, questions: [when, who] }), { page } = board;
  await settle(board, [{ question: 'when', defer: true }, { question: 'who', defer: true }]);
  await page.until(() => page.question('who').state === 'deferred');
  assert.deepEqual(page.board.rounds, [{ number: 1, finished: false }]);
});

// Pausing and finishing. Only the user does either, from the page.
test('pausing changes no question, and sends the agent away until one is back', async () => {
  const { ok, grilling, page } = await begin();
  const drafts = { ...nothing, answers: { who: { option: 'A' } } }, before = page.board.questions;
  await page.prepare(drafts);
  const waiting = ok(['wait', grilling]);
  await sleep(300);
  assert.equal((await page.pause()).status, 200);
  assert.deepEqual(await waiting, { paused: true });
  // Nobody listens, and the page knows why.
  await page.until(b => b.paused && !b.connected);
  assert.deepEqual([page.board.questions, await page.prepared()], [before, drafts]);
  assert.equal((await page.send([{ question: 'when', option: 'B' }])).status, 409);
  // Reading it doesn't end the pause, and it stays in the list.
  await ok(['show', grilling]);
  assert.deepEqual((await ok(['list'])).map(g => [g.grilling, g.open]), [[grilling, 2]]);
  assert.equal(page.board.paused, true);

  await ok(['open', grilling]);
  await page.until(b => !b.paused && b.connected);
  const again = ok(['wait', grilling]);
  await page.send([{ question: 'when', option: 'B' }]);
  assert.deepEqual((await again).answers.map(a => a.question), ['when']);
});

test('an agent at work finds out about the pause when it next waits, and what was sent is kept', async () => {
  const { ok, grilling, page } = await begin();
  await page.send([{ question: 'when', option: 'B' }]);
  const { send } = await ok(['wait', grilling]);
  await page.send([{ question: 'who', option: 'A' }]);
  await page.pause();
  await page.until(b => b.paused);
  await ok(['publish', grilling], { send });
  assert.equal(page.board.paused, true);
  assert.deepEqual(await ok(['wait', grilling]), { paused: true });
  await page.until(() => page.question('who').progress === 'saved');
  // The next wait is from an agent that is back.
  assert.deepEqual((await ok(['wait', grilling])).answers.map(a => a.question), ['who']);
  await page.until(b => !b.paused);
});

test('whoever sends after pausing goes on, and a pause with no agent is not told to the next one', async () => {
  const { run, ok, grilling, page } = await begin();
  await page.send([{ question: 'when', option: 'B' }]);
  const { send } = await ok(['wait', grilling]);
  await page.pause();
  await page.send([{ question: 'who', option: 'A' }]);
  await page.until(b => !b.paused);
  await ok(['publish', grilling], { send });
  const next = await ok(['wait', grilling]);
  assert.deepEqual(next.answers.map(a => a.question), ['who']);
  await ok(['publish', grilling], { send: next.send });

  (await listen(run, grilling)).kill();
  await page.until(b => !b.connected);
  await page.pause();
  await page.until(b => b.paused);
  assert.equal(await ok(['wait', grilling, '1']), null);
  assert.equal(page.board.paused, false);
});

// The user finishes the grilling or opens it again, and the agent handles it.
async function finish({ ok, grilling, page }, given = { finish: true }) {
  // Once finished, no agent is left until one is asked for.
  if (given.reopen) await ok(['open', grilling]);
  assert.equal((await page.give(given)).status, 200);
  const send = await ok(['wait', grilling]);
  return { send, published: await ok(['publish', grilling], { send: send.send }) };
}

test('finishing defers what is open, and opening the grilling again opens only that', async () => {
  const board = await begin({ ...returns, questions: [when, who, lost, name, { id: 'mails', title: 'Which emails?', dependsOn: ['lost'] }] }), { ok, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }, { question: 'name', defer: true }]);
  const opened = { when: 'decided', who: 'open', lost: 'open', name: 'deferred', mails: 'foreseen' };
  assert.equal((await page.give({ finish: true })).status, 200);
  await page.until(b => b.finishing === 'queued');
  // Like anything sent, it counts once the agent has handled it.
  assert.deepEqual([page.states(), page.board.finished], [opened, false]);
  const { send, finish: finishes, defers, opens } = await ok(['wait', grilling]);
  assert.deepEqual([finishes, defers.map(d => [d.question, d.number, d.title]), opens], [true, [['who', 2, who.title], ['lost', 3, lost.title]], []]);
  await page.until(b => b.finishing === 'working');
  assert.deepEqual(await ok(['publish', grilling], { send }), { opened: [], open: [], foreseen: [], onHold: ['mails'], proposed: [], nextSend: null });
  await page.until(b => b.finished);
  assert.deepEqual([page.states(), page.board.finishing], [{ ...opened, who: 'deferred', lost: 'deferred' }, null]);
  // The record says which ones the user deferred.
  assert.deepEqual((await ok(['show', grilling])).questions.map(q => q.deferred), [null, 'finish', 'finish', 'user', null]);
  assert.deepEqual(await ok(['list']), []);

  const again = await finish(board, { reopen: true });
  assert.deepEqual([again.send.reopen, again.send.reopens.map(q => q.question), again.published.open], [true, ['who', 'lost'], ['who', 'lost']]);
  await page.until(b => !b.finished);
  assert.deepEqual(page.states(), opened);
  assert.deepEqual((await ok(['list'])).map(g => [g.grilling, g.open, g.deferred]), [[grilling, 2, 1]]);
  assert.equal((await page.send([{ question: 'who', option: 'A' }])).status, 200);
});

test('a grilling is in the list until the user finishes it, even with everything decided', async () => {
  const board = await begin({ ...returns, questions: [who] }), { ok, grilling, page } = board;
  await settle(board, [{ question: 'who', option: 'A' }]);
  assert.deepEqual((await ok(['list'])).map(g => [g.grilling, g.decided, g.open]), [[grilling, 1, 0]]);
  await page.give({ finish: true });
  assert.equal((await ok(['list'])).length, 1);
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  assert.deepEqual(await ok(['list']), []);
  // Opening it again counts from the moment the user sends it.
  await ok(['open', grilling]);
  await page.give({ reopen: true });
  assert.deepEqual((await ok(['list'])).map(g => [g.grilling, g.decided]), [[grilling, 1]]);
});

test('only the user finishes a grilling, with nothing else on its way', async () => {
  const board = await begin(), { ok, refused, grilling, page } = board;
  const rejected = async (given, message) => {
    const answer = await page.give(given);
    assert.deepEqual([answer.status, message.test((await answer.json()).error)], [409, true], JSON.stringify(given));
  };
  for (const given of [{ finish: true }, { finished: true }, { reopen: true }]) assert.match(await refused(['publish', grilling], given), /Only what the user sends/);
  await rejected({ reopen: true }, /isn't finished/);
  await rejected({ finish: 'yes' }, /finish/);
  await rejected({ finish: true, answers: [{ question: 'when', option: 'B' }] }, /alone/);
  // What was sent before can still open questions.
  await page.send([{ question: 'when', option: 'B' }]);
  await rejected({ finish: true }, /hasn't handled/);
  const { send } = await ok(['wait', grilling]);
  await rejected({ finish: true }, /hasn't handled/);
  await ok(['publish', grilling], { send });

  await page.give({ finish: true });
  await rejected({ finish: true }, /being finished/);
  await rejected({ answers: [{ question: 'who', option: 'A' }] }, /being finished/);
  const last = await ok(['wait', grilling]);
  assert.match(await refused(['publish', grilling], { send: last.send, questions: [name] }), /alone/);
  await ok(['publish', grilling], { send: last.send, questions: [], drop: [] });

  // Finished, it is only read.
  await ok(['open', grilling]);
  await rejected({ answers: [{ question: 'who', reopen: true }] }, /is finished/);
  await rejected({ comments: [{ id: randomUUID(), question: 'when', text: 'Wait' }] }, /is finished/);
  await rejected({ finish: true }, /is finished/);
  assert.equal((await page.pause()).status, 409);
  for (const given of [{ questions: [name] }, { replies: [{ question: 'when', text: 'One more thing' }] }]) assert.match(await refused(['publish', grilling], given), /is finished.*user/);
  // The agent can ask about what changed meanwhile as it is opened again.
  await page.give({ reopen: true });
  await rejected({ reopen: true }, /already sent/);
  const again = await ok(['wait', grilling]);
  assert.deepEqual((await ok(['publish', grilling], { send: again.send, questions: [name] })).open, ['who', 'lost', 'name']);
});

// What the agent took as given, and the question one becomes.
const abroad = { id: 'abroad', text: 'Only orders sent inside Spain can be returned', why: 'Every email you shared was from here.' };
const stock = { id: 'stock', text: 'The warehouse has a screen to mark a product as checked', why: 'The code has one for incoming orders.' };
const askAbroad = { id: 'abroad', title: 'Are returns from other countries accepted?', ...choice('A', 'Not yet', 'From all of Europe') };

test('the user turns an assumption of the agent into a question', async () => {
  const board = await begin({ ...returns, questions: [who] }), { ok, refused, grilling, page } = board;
  await ok(['publish', grilling], { assumptions: [abroad, stock] });
  await page.until(b => b.assumptions.length === 2);
  assert.deepEqual(page.board.assumptions[0], { ...abroad, sent: false, progress: null });
  // It is prepared and sent like the rest.
  await page.prepare({ asks: { abroad: true, stock: true, nope: true } });
  await page.prepare({ asks: { stock: null } });
  assert.deepEqual(await page.prepared(), { ...nothing, asks: { abroad: true } });
  assert.equal((await page.give({ asks: ['abroad'] })).status, 200);
  assert.deepEqual(await page.prepared(), nothing);
  for (const asks of [['abroad'], ['nope'], 'stock']) assert.equal((await page.give({ asks })).status, 409, String(asks));
  await page.until(b => b.assumptions[0].progress === 'queued');
  assert.equal(page.board.assumptions[0].sent, true);
  for (const given of [{ questions: [askAbroad] }, { dropAssumptions: ['abroad'] }]) assert.match(await refused(['publish', grilling], given), /"abroad".*read that send first/);

  const { send, asks } = await ok(['wait', grilling]);
  assert.deepEqual(asks, [{ assumption: 'abroad', text: abroad.text, why: abroad.why }]);
  assert.match(await refused(['publish', grilling], { send }), /"abroad".*question/);
  assert.match(await refused(['publish', grilling], { send, dropAssumptions: ['abroad'] }), /"abroad".*question/);
  assert.deepEqual((await ok(['publish', grilling], { send, questions: [askAbroad] })).open, ['who', 'abroad']);
  await page.until(() => page.question('abroad'));
  assert.deepEqual([page.question('abroad').state, page.board.assumptions.map(a => a.id)], ['open', ['stock']]);
});

test('the agent keeps its assumptions up to date, and is told what is wrong with one', async () => {
  const { ok, refused, grilling, page } = await begin();
  for (const [bad, message] of [
    [{ ...abroad, id: '' }, /id/], [{ ...abroad, text: ' ' }, /"abroad".*text/], [{ ...abroad, why: undefined }, /"abroad".*why/], [{ ...abroad, sent: true }, /"abroad".*sent/], [{ ...abroad, id: 'when' }, /"when".*question/],
  ]) assert.match(await refused(['publish', grilling], { assumptions: [bad] }), message);
  assert.match(await refused(['publish', grilling], { dropAssumptions: ['abroad'] }), /"abroad" isn't/);
  await ok(['publish', grilling], { assumptions: [abroad, stock] });
  await ok(['publish', grilling], { assumptions: [{ id: 'abroad', text: 'Only orders sent inside Europe' }], dropAssumptions: ['stock'] });
  await page.until(b => b.assumptions.length === 1);
  assert.deepEqual([page.board.assumptions[0].text, page.board.assumptions[0].why], ['Only orders sent inside Europe', abroad.why]);
  // One the user is about to ask for isn't taken from them.
  await page.prepare({ asks: { abroad: true } });
  assert.match(await refused(['publish', grilling], { dropAssumptions: ['abroad'] }), /"abroad".*user/);
  // The agent can also ask by itself what it had taken as given.
  await ok(['publish', grilling], { questions: [askAbroad] });
  await page.until(b => !b.assumptions.length);
  assert.deepEqual(await page.prepared(), nothing);
});

test('the agent proposes finishing once nothing is open, and the user goes on if they want', async () => {
  const board = await begin({ ...returns, questions: [who] }), { ok, refused, grilling, page } = board;
  assert.match(await refused(['publish', grilling], { proposeFinish: true }), /"who" is open/);
  await page.send([{ question: 'who', option: 'A' }]);
  const { send } = await ok(['wait', grilling]);
  assert.match(await refused(['publish', grilling], { send, proposeFinish: 'yes' }), /proposeFinish/);
  assert.equal(page.board.proposesFinish, false);
  await ok(['publish', grilling], { send, proposeFinish: true, assumptions: [abroad] });
  await page.until(b => b.proposesFinish);
  assert.equal(page.board.finished, false);
  // Anything else the user wants takes the proposal back until the agent makes it again.
  await page.give({ asks: ['abroad'] });
  await page.until(b => !b.proposesFinish);
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send, questions: [askAbroad] });
  assert.equal(page.board.proposesFinish, false);
  await settle(board, [{ question: 'abroad', option: 'A' }], { proposeFinish: true });
  await page.until(b => b.proposesFinish);
  // A question that opens without a send does too.
  await ok(['publish', grilling], { questions: [when] });
  await page.until(b => !b.proposesFinish);
});

test('as the grilling is opened again, the agent can rewrite the questions that open with it, and no other', async () => {
  const board = await begin({ ...returns, questions: [when, who] }), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'when', defer: true }]);
  await finish(board);
  await ok(['open', grilling]);
  await page.give({ reopen: true });
  const { send } = await ok(['wait', grilling]);
  assert.match(await refused(['publish', grilling], { send, questions: [{ id: 'when', title: 'Another' }] }), /already asked/);
  await ok(['publish', grilling], { send, questions: [{ id: 'who', title: 'Who can ask, now that there are guests?' }], ratings: { who: { A: { Risk: 'poor' } } } });
  await page.until(() => page.question('who').state === 'open');
  assert.deepEqual([page.question('who').title, page.question('who').options[0].ratings.Risk], ['Who can ask, now that there are guests?', 'poor']);
  assert.match(await refused(['publish', grilling], { questions: [{ id: 'who', title: 'Later' }] }), /already asked/);
});

test('a pause gets to every session, even one that was silent for long or whose server stopped meanwhile', async () => {
  const agent = machine();
  agent.env.GRILL_BOARD_SILENCE_SECONDS = '1';
  session(agent.env);
  const first = { ...agent.env }, { grilling, url } = await agent.ok(['start'], returns), page = await openPage(url);
  // It is at work, and hasn't said anything for a while. Meanwhile, another one waits.
  await page.until(b => !b.connected);
  session(agent.env);
  const waiting = agent.ok(['wait', grilling]);
  await page.until(b => b.connected);
  await page.pause();
  assert.deepEqual(await waiting, { paused: true });
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  agent.env.CLAUDE_PID = first.CLAUDE_PID;
  await agent.ok(['publish', grilling], { questions: [name] });
  assert.deepEqual(await agent.ok(['wait', grilling]), { paused: true });
  assert.equal((await agent.ok(['show', grilling])).paused, true);
  // Then it is back.
  assert.equal(await agent.ok(['wait', grilling, '1']), null);
  assert.equal((await agent.ok(['show', grilling])).paused, false);
});

test('nothing is asked while the user finishes, and no agent is expected once they have', async () => {
  const board = await begin(returns), { ok, refused, grilling, page } = board;
  await page.give({ finish: true });
  assert.match(await refused(['publish', grilling], { questions: [name] }), /finishing.*wait/);
  const { send } = await ok(['wait', grilling]);
  assert.match(await refused(['publish', grilling], { send, proposeFinish: true }), /alone/);
  assert.equal((await page.pause()).status, 409);
  await ok(['publish', grilling], { send });
  await page.until(b => b.finished && !b.connected);
  // So the user isn't left waiting for nobody.
  assert.equal((await page.give({ reopen: true })).status, 409);
  await ok(['open', grilling]);
  assert.equal((await page.give({ reopen: true })).status, 200);
});

test('what was prepared in another browser is still there when a finished grilling is opened again', async () => {
  const board = await begin(returns), { page } = board, drafts = { ...nothing, answers: { when: { option: 'A' }, who: { text: 'Any' } }, axes: ['Cost'] };
  await page.prepare(drafts);
  await finish(board);
  assert.deepEqual(await page.prepared(), drafts);
  await finish(board, { reopen: true });
  assert.deepEqual(await page.prepared(), drafts);
});

// The returns grilling with 'lost' taken to a grilling of its own, after deciding what it
// depends on. 'claim' depends only on it, and 'mails' on 'who' too.
const claim = { id: 'claim', title: 'How is it claimed?', dependsOn: ['lost'] }, notice = { id: 'mails', title: 'Which emails?', dependsOn: ['lost', 'who'] };
const apart = {
  question: 'lost', why: 'It needs the contract with the carrier.', decisions: [{ question: 'when', reason: 'Nobody should wait for the warehouse.' }],
  discarded: [{ what: 'Asking the customer to claim', why: 'They have no contract with the carrier.' }], terms: [], adrs: [],
};
const askMails = { question: 'mails', text: 'It also depends on Q2. Does it go with Q3, or stay?' };
async function splitLost(board, published = {}) {
  await settle(board, [{ question: 'when', option: 'B' }]);
  return settle(board, [{ question: 'lost', split: true }], { splits: [apart], replies: [askMails], ...published });
}
const withLost = { ...returns, questions: [when, who, lost, claim, notice] };

test('the user qualifies the option they pick, and both are one answer wherever it is given', async () => {
  const board = await begin({ ...withLost, writes: undefined }), { ok, grilling, page } = board;
  const nuance = 'but by hand above 500 €', answer = `On the carrier scan (${nuance})`, about = { question: 'when', number: 1, title: when.title };
  await page.prepare({ answers: { when: { option: 'B', text: nuance } } });
  assert.deepEqual((await page.prepared()).answers, { when: { option: 'B', text: nuance } });
  for (const bad of [{ option: 'B', text: ' ' }, { option: 'B', text: 3 }, { option: 'Z', text: nuance }, { defer: true, text: nuance }, { option: 'B', text: nuance, reopen: true }]) {
    assert.equal((await page.send([{ question: 'when', ...bad }])).status, 409, JSON.stringify(bad));
  }
  const first = await settle(board, [{ question: 'when', option: 'B', text: ` ${nuance}\n` }]);
  assert.deepEqual(first.send.answers, [{ ...about, option: 'B', text: nuance, answer }]);
  await page.until(() => page.question('when').state === 'decided');
  assert.deepEqual([page.question('when').decision, await page.prepared()], [{ option: 'B', text: nuance }, nothing]);

  // What a question split off takes with it, and what was decided before reopening it.
  const { send } = await settle(board, [{ question: 'lost', split: true }], { splits: [apart], replies: [askMails] });
  assert.deepEqual(send.splits[0].decisions, [{ ...about, answer }]);
  const [stored] = (await ok(['show', `${grilling}/q3`])).decisions;
  assert.deepEqual([stored.answer, stored.discarded.map(d => d.title), stored.now], [answer, ['On inspection'], undefined]);
  assert.deepEqual((await settle(board, [{ question: 'when', reopen: true }])).send.reopens, [{ ...about, previous: answer }]);
  await page.until(() => page.question('when').state === 'open');
  assert.equal(page.question('when').previous, answer);
});

// The thread of a question without what only tells one message from another.
const said = (page, id) => page.question(id).thread.map(({ id, progress, unread, ...message }) => message);

test('an answer the agent replies to is in the thread before the reply, whatever it was', async () => {
  const board = await begin({ ...returns, questions: [when, who, { id: 'limit', title: 'Is there a limit?', ...choice('A', 'A month', 'None') }, lost] }), { ok, grilling, page } = board;
  const own = 'Anyone.\n\nWith the email, or the order number', replies = ['when', 'who', 'limit'].map(question => ({ question, text: `On ${question}` }));
  await page.send([{ question: 'when', option: 'A' }, { question: 'who', text: own }, { question: 'limit', option: 'B', text: 'for now' }]);
  await page.until(() => page.question('limit').sent);
  // Until there is a reply, it is only in its question.
  assert.deepEqual(['when', 'who', 'limit'].map(id => page.question(id).thread), [[], [], []]);
  const { send } = await ok(['wait', grilling]);
  await ok(['publish', grilling], { send, replies });
  await page.until(() => page.question('limit').thread.length);
  const reply = question => ({ from: 'agent', text: `On ${question}` });
  assert.deepEqual(said(page, 'when'), [{ from: 'user', answerIn: 's1', option: 'A', title: 'On inspection' }, reply('when')]);
  assert.deepEqual(said(page, 'who'), [{ from: 'user', answerIn: 's1', text: own }, reply('who')]);
  assert.deepEqual(said(page, 'limit'), [{ from: 'user', answerIn: 's1', option: 'B', title: 'None', text: 'for now' }, reply('limit')]);
  // Only what the agent says is new, and the agent reads the same in the record.
  assert.deepEqual(page.question('when').thread.map(m => Boolean(m.unread)), [false, true]);
  assert.deepEqual((await ok(['show', grilling])).questions[1].thread.map(m => m.text), [own, 'On who']);
});

test('a variant accepted is in the thread too, with the version it was in', async () => {
  const board = await beginPrototype(), { page } = board;
  await settle(board, [{ question: 'form', accept: 'B', version: 1 }], { replies: [{ question: 'form', text: 'Then it has four steps.' }] });
  await page.until(() => page.question('form').state === 'decided');
  assert.deepEqual(said(page, 'form').slice(1), [{ from: 'user', answerIn: 's2', title: 'Step by step', on: { version: 1, variant: 'B' } }, { from: 'agent', text: 'Then it has four steps.' }]);
});

test('an answer with no reply adds nothing to the thread, and the ones that had one stay as the user answers again', async () => {
  const board = await begin({ ...returns, questions: [when, who] }), { ok, grilling, page } = board;
  const reply = text => ({ replies: [{ question: 'when', text }] }), reopen = [{ question: 'when', reopen: true }], texts = () => said(page, 'when').map(m => m.title ?? m.text);
  await settle(board, [{ question: 'when', option: 'A' }]);
  await page.until(() => page.question('when').state === 'decided');
  assert.deepEqual(page.question('when').thread, []);
  // A reply to a later comment, or as the question is reopened, isn't to that answer.
  await settle(board, [], reply('Yes'), [{ id: randomUUID(), question: 'when', text: 'Was it right?' }]);
  await settle(board, reopen, reply('Then say which.'));
  await settle(board, [{ question: 'when', option: 'B' }], reply('It costs more.'));
  await settle(board, reopen);
  await settle(board, [{ question: 'when', text: 'Whenever' }]);
  await settle(board, reopen);
  await settle(board, [{ question: 'when', option: 'B', text: 'by hand' }], reply('Who does it?'));
  await page.until(() => texts().includes('Who does it?'));
  assert.deepEqual(texts(), ['Was it right?', 'Yes', 'Then say which.', 'On the carrier scan', 'It costs more.', 'On the carrier scan', 'Who does it?']);
  assert.deepEqual(said(page, 'when').filter(m => m.answerIn).map(m => [m.answerIn, m.text]), [['s4', undefined], ['s8', 'by hand']]);
  // What the agent says later, with no send in hand, is to no answer.
  await settle(board, [{ question: 'who', option: 'A' }]);
  await ok(['publish', grilling], { replies: [{ question: 'who', text: 'By the way' }] });
  await page.until(() => page.question('who').thread.length);
  assert.deepEqual(said(page, 'who'), [{ from: 'agent', text: 'By the way' }]);
});

test('an answer in the thread is no comment, and goes with the comments of its send before the reply to both', async () => {
  const { ok, refused, grilling, page } = await begin();
  const comment = (question, text) => ({ id: randomUUID(), question, text }), thread = id => page.question(id).thread.map(m => [m.title ?? m.text, m.progress]);
  await page.send([{ question: 'when', option: 'B' }, { question: 'who', option: 'A' }], undefined, [comment('when', 'And at night?')]);
  const first = await ok(['wait', grilling]);
  assert.deepEqual(first.comments.map(c => c.text), ['And at night?']);
  await page.send([], undefined, [comment('when', 'And on Sundays?')]);
  // The reply can come before the rest of the work, and the answer is there once, however many there are.
  await ok(['publish', grilling], { replies: [{ question: 'when', text: 'The same.' }] });
  await page.until(() => thread('when').length === 4);
  assert.deepEqual(thread('when'), [['On the carrier scan', null], ['And at night?', 'working'], ['The same.', null], ['And on Sundays?', 'queued']]);
  await ok(['publish', grilling], { send: first.send, replies: [{ question: 'when', text: 'Every day.' }] });

  // What was sent after the agent read that send isn't what it replies to.
  await page.until(() => page.question('lost').state === 'open');
  const second = await ok(['wait', grilling]);
  assert.deepEqual([second.answers, second.comments.map(c => c.text)], [[], ['And on Sundays?']]);
  assert.match(await refused(['publish', grilling], { send: second.send }), /"when".*repl/);
  await page.send([{ question: 'lost', option: 'A' }]);
  await ok(['publish', grilling], { send: second.send, replies: [{ question: 'when', text: 'Also then.' }, { question: 'lost', text: 'The team knows how.' }] });
  await page.until(() => thread('lost').length);
  assert.deepEqual(thread('when').map(([text]) => text), ['On the carrier scan', 'And at night?', 'The same.', 'Every day.', 'And on Sundays?', 'Also then.']);
  assert.deepEqual([thread('lost').length, thread('who')], [1, []]);
  // An answer asks for no reply.
  const third = await ok(['wait', grilling]);
  assert.deepEqual(third.comments, []);
  await ok(['publish', grilling], { send: third.send });
});

test('the replies of a grilling saved before the thread had answers stay as they are', async () => {
  const board = await begin(), { home, ok, url, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }], { replies: [{ question: 'when', text: 'It costs more.' }] });
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  const [repo] = readdirSync(join(home, '.grill-board')), file = join(home, '.grill-board', repo, grilling, 'record.json');
  const { questions, ...rest } = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...rest, questions: questions.map(q => ({ ...q, thread: q.thread.filter(m => !m.answerIn) })) }));
  await ok(['open', grilling]);
  const back = await openPage(url);
  await settle({ ...board, page: back }, [{ question: 'who', option: 'A' }], { replies: [{ question: 'when', text: 'It still does.' }, { question: 'who', text: 'Fine.' }] });
  await back.until(() => back.question('who').thread.length);
  assert.deepEqual(said(back, 'when').map(m => [m.from, m.text]), [['agent', 'It costs more.'], ['agent', 'It still does.']]);
  assert.deepEqual(said(back, 'who').map(m => m.title ?? m.text), ['Anyone with an order', 'Fine.']);
});

test('the user takes a question to a grilling of its own, with the ones that depend only on it, and the agent asks about the rest', async () => {
  const board = await begin(withLost), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }]);
  // The page can say beforehand what goes with it.
  assert.deepEqual(page.question('lost').takes, ['claim']);
  assert.equal((await page.send([{ question: 'lost', split: true }])).status, 200);
  await page.until(() => page.question('lost').sent);
  assert.deepEqual([page.question('lost').state, page.question('lost').sent], ['open', { split: true }]);
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.splits, [{
    question: 'lost', number: 3, title: lost.title, along: [{ question: 'claim', number: 4, title: claim.title }],
    decisions: [{ question: 'when', number: 1, title: when.title, answer: 'On the carrier scan' }], toAsk: [{ question: 'mails', number: 5, title: notice.title }],
  }]);
  assert.deepEqual([send.answers, send.opens], [[], []]);

  assert.match(await refused(['publish', grilling], { send: send.send, replies: [askMails] }), /"lost".*"splits"/);
  assert.match(await refused(['publish', grilling], { send: send.send, splits: [apart] }), /"mails".*also depends.*ask/);
  assert.match(await refused(['publish', grilling], { send: send.send, splits: [apart], drop: ['mails'] }), /"mails".*also depends.*ask/);
  const published = await ok(['publish', grilling], { send: send.send, splits: [apart], replies: [askMails] });
  assert.deepEqual(published, { opened: [], open: ['who'], foreseen: [], onHold: ['mails'], proposed: [], nextSend: null });
  await page.until(() => page.question('lost').state === 'split');
  assert.deepEqual(page.states(), { when: 'decided', who: 'open', lost: 'split', claim: 'split', mails: 'foreseen' });
  assert.deepEqual([page.question('lost').split.why, page.question('claim').split.with], [apart.why, 'lost']);
  // It is out of this grilling for good.
  for (const answer of [{ option: 'A' }, { defer: true }, { reopen: true }, { split: true }]) assert.equal((await page.send([{ question: 'lost', ...answer }])).status, 409);
  assert.match(await refused(['publish', grilling], { drop: ['claim'] }), /"claim"/);
  assert.match(await refused(['publish', grilling], { questions: [{ id: 'new', title: 'New', dependsOn: ['lost'] }] }), /"new".*"lost".*grilling of its own/);
});

test('a question that also depends on others goes with the one split off, or stays without it, as the user says', async () => {
  const going = await begin(withLost);
  await splitLost(going);
  await going.page.until(() => going.page.question('mails').joins.length);
  assert.deepEqual(going.page.question('mails').joins, ['lost']);
  assert.equal((await going.page.send([{ question: 'who', split: true, with: 'lost' }])).status, 409);
  await going.page.send([{ question: 'mails', split: true, with: 'lost' }]);
  const send = await going.ok(['wait', going.grilling]);
  assert.deepEqual(send.splits.map(s => [s.question, s.with, s.decisions.map(d => d.question)]), [['mails', 'lost', ['when']]]);
  // What is stored is about the whole new grilling, so it is given again.
  assert.match(await going.refused(['publish', going.grilling], { send: send.send }), /"lost".*"splits"/);
  await going.ok(['publish', going.grilling], { send: send.send, splits: [apart] });
  await going.page.until(() => going.page.question('mails').state === 'split');
  assert.equal(going.page.question('mails').split.with, 'lost');

  const staying = await begin(withLost);
  await splitLost(staying);
  await settle(staying, [], { replies: [{ question: 'mails', text: 'Then it stays.' }], questions: [{ id: 'mails', dependsOn: ['who'] }] }, [{ id: randomUUID(), question: 'mails', text: 'It stays' }]);
  assert.deepEqual((await settle(staying, [{ question: 'who', option: 'A' }], { questions: [{ id: 'mails', ...choice('A', 'Two', 'One') }] })).published.opened, ['mails']);
});

test('only the user splits a question off, whatever the agent suggests', async () => {
  const board = await begin(withLost), { ok, refused, grilling, page } = board;
  await ok(['publish', grilling], { replies: [{ question: 'who', text: 'This one deserves a grilling of its own.' }] });
  for (const field of [{ split: true }, { state: 'split' }]) assert.match(await refused(['publish', grilling], { questions: [{ ...lost, ...field }] }), /Only what the user sends.*splits it off/);
  assert.match(await refused(['publish', grilling], { splits: [{ ...apart, question: 'who' }] }), /"who".*Only what the user sends/);
  assert.deepEqual(page.states(), { when: 'open', who: 'open', lost: 'foreseen', claim: 'foreseen', mails: 'foreseen' });
  // It can also be one that was deferred, or that can't be asked yet. It is prepared like an answer.
  await settle(board, [{ question: 'who', defer: true }]);
  const prepared = { ...nothing, answers: { who: { split: true }, claim: { split: true } } };
  await page.prepare(prepared);
  assert.deepEqual(await page.prepared(), prepared);
  const { published } = await settle(board, [{ question: 'who', split: true }, { question: 'claim', split: true }], {
    splits: [{ question: 'who', why: 'It is about accounts.' }, { question: 'claim', why: 'It is for another team.' }], replies: [askMails],
  });
  await page.until(() => page.question('claim').state === 'split');
  assert.deepEqual([published.open, page.question('claim').split.with], [['when'], null]);
  assert.deepEqual(await page.prepared(), nothing);
});

test('a question answered before the split is handled stays, and the agent goes over it', async () => {
  const guests = { id: 'guests', title: 'What about guests?', ...choice('A', 'Not yet'), dependsOn: ['lost'] };
  const board = await begin({ ...returns, questions: [when, who, lost, guests] }), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }]);
  await settle(board, [{ question: 'lost', option: 'A' }]);
  await settle(board, [{ question: 'lost', reopen: true }]);
  await page.send([{ question: 'lost', split: true }]);
  const { send } = await ok(['wait', grilling]);
  await page.send([{ question: 'guests', option: 'A' }]);
  await ok(['publish', grilling], { send, splits: [apart] });
  const next = await ok(['wait', grilling]);
  assert.deepEqual(next.answers.map(a => [a.question, a.undecided.map(q => q.question)]), [['guests', ['lost']]]);
  assert.match(await refused(['publish', grilling], { send: next.send }), /"guests".*without "lost"/);
  await ok(['publish', grilling], { send: next.send, replies: [{ question: 'guests', text: 'It holds.' }] });
  await page.until(() => page.question('guests').state === 'decided');
});

test('the agent is told what is missing in what a split-off question takes with it', async () => {
  const board = await begin(withLost), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }]);
  await page.send([{ question: 'lost', split: true }]);
  const { send } = await ok(['wait', grilling]);
  for (const [wrong, message] of [
    [{ why: ' ' }, /"lost".*why/], [{ decisions: [] }, /"lost".*"when"/], [{ decisions: [{ question: 'when' }] }, /"when".*reason/], [{ decisions: [...apart.decisions, { question: 'who', reason: 'x' }] }, /"who".*decided/],
    [{ discarded: [{ what: 'One' }] }, /discarded.*why/], [{ terms: ['nope'] }, /"nope"/], [{ adrs: ['nope'] }, /"nope"/], [{ thread: [] }, /thread/],
  ]) assert.match(await refused(['publish', grilling], { send, splits: [{ ...apart, ...wrong }], replies: [askMails] }), message);
  assert.equal((await ok(['show', grilling])).questions[2].state, 'open');
});

// The returns grilling with a chain of three decisions, each after the one before.
const mails = { id: 'mails', title: 'Which emails?', ...choice('A', 'Two', 'One'), dependsOn: ['lost'] };
async function decideChain() {
  const board = await begin({ ...returns, questions: [...returns.questions, mails] });
  await settle(board, [{ question: 'when', option: 'A' }]);
  await settle(board, [{ question: 'lost', text: 'The shop' }]);
  await settle(board, [{ question: 'mails', option: 'A' }]);
  return board;
}

test('reopening a decision names the ones that depend on it, and the agent goes over them', async () => {
  const { ok, refused, grilling, page } = await decideChain();
  await page.until(() => page.question('mails').state === 'decided');
  assert.deepEqual(page.board.questions.map(q => [q.id, q.affects]), [['when', ['lost', 'mails']], ['who', []], ['lost', ['mails']], ['mails', []]]);
  const affects = [{ question: 'lost', number: 3, title: 'Who claims a lost parcel?', answer: 'The shop' }, { question: 'mails', number: 4, title: 'Which emails?', answer: 'Two' }];
  const asked = { question: 'when', number: 1, title: 'When is the money returned?', previous: 'On inspection', affects };

  assert.equal((await page.send([{ question: 'when', reopen: true }])).status, 200);
  await page.until(() => page.question('when').sent);
  assert.deepEqual([page.question('when').state, page.question('when').sent], ['decided', { reopen: true }]);
  const first = await ok(['wait', grilling]);
  assert.deepEqual([first.answers, first.defers, first.reopens], [[], [], [asked]]);
  assert.match(await refused(['publish', grilling], { send: first.send }), /"lost", "mails".*"when".*repl/);
  assert.match(await refused(['publish', grilling], { send: first.send, replies: [{ question: 'lost', text: 'It stands' }] }), /"when".*repl/);
  const published = await ok(['publish', grilling], { send: first.send, replies: [{ question: 'when', text: 'With B, Q3 and Q4 no longer fit.' }] });
  assert.deepEqual([published.opened, published.open], [[], ['when', 'who']]);
  await page.until(() => page.question('when').state === 'open');
  assert.deepEqual([page.question('when').decision, page.question('when').sent, page.question('when').previous, page.question('when').round], [null, null, 'On inspection', 1]);
  // Nothing else changes until the user says so.
  assert.deepEqual(page.states(), { when: 'open', who: 'open', lost: 'decided', mails: 'decided' });

  // The new answer is the time to say which ones still hold.
  await page.send([{ question: 'when', option: 'B' }]);
  const second = await ok(['wait', grilling]);
  assert.deepEqual(second.answers, [{ ...asked, option: 'B', answer: 'On the carrier scan' }]);
  assert.match(await refused(['publish', grilling], { send: second.send }), /"lost", "mails".*"when".*repl/);
  await ok(['publish', grilling], { send: second.send, replies: [{ question: 'when', text: 'Q3 no longer fits. Reopen it.' }] });
  await page.until(() => page.question('when').state === 'decided');
  assert.deepEqual([page.question('when').decision, page.question('when').previous], [{ option: 'B' }, null]);
});

test('the user reopens a deferred question, and can defer one that was decided', async () => {
  const board = await decideChain(), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'who', defer: true }]);
  await page.until(() => page.question('who').state === 'deferred');
  // What is reopened with it is no longer a decision to go over.
  await page.send([{ question: 'who', reopen: true }, { question: 'mails', reopen: true }, { question: 'lost', reopen: true }]);
  const { send, reopens } = await ok(['wait', grilling]);
  assert.deepEqual(reopens.map(({ question, previous, affects }) => [question, previous, affects]), [['who', undefined, undefined], ['mails', 'Two', undefined], ['lost', 'The shop', undefined]]);
  await ok(['publish', grilling], { send });
  await page.until(() => page.question('who').state === 'open');
  assert.deepEqual(page.states(), { when: 'decided', who: 'open', lost: 'open', mails: 'open' });

  // Deferring it leaves the decisions that came from it in the air too.
  await settle(board, [{ question: 'mails', option: 'B' }], { replies: [{ question: 'mails', text: 'It holds whoever claims it' }] });
  await page.send([{ question: 'lost', defer: true }]);
  const later = await ok(['wait', grilling]);
  assert.deepEqual(later.defers.map(d => [d.question, d.previous, d.affects.map(a => a.question)]), [['lost', 'The shop', ['mails']]]);
  assert.match(await refused(['publish', grilling], { send: later.send }), /"mails".*"lost".*repl/);
  await ok(['publish', grilling], { send: later.send, replies: [{ question: 'lost', text: 'Q4 stands' }] });
  await page.until(() => page.question('lost').state === 'deferred');
});

test('an answer whose base is no longer decided says so, and the agent goes over it', async () => {
  const board = await begin(), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'A' }]);
  await page.send([{ question: 'when', reopen: true }]);
  const first = await ok(['wait', grilling]);
  // It was open, so the user can answer it before the agent has read that its base is in doubt.
  await page.send([{ question: 'lost', option: 'A' }]);
  assert.equal((await ok(['publish', grilling], { send: first.send })).nextSend, 's3');
  const second = await ok(['wait', grilling]);
  assert.deepEqual(second.answers.map(a => a.undecided), [[{ question: 'when', number: 1, title: 'When is the money returned?' }]]);
  assert.match(await refused(['publish', grilling], { send: second.send }), /"lost".*"when".*repl/);
  assert.equal((await ok(['publish', grilling], { send: second.send, replies: [{ question: 'lost', text: 'It holds with A and with B' }] })).nextSend, null);
  await page.until(() => page.question('lost').state === 'decided');
});

test('the agent is told that something sent is waiting, even with nothing left to decide', async () => {
  const board = await begin({ ...returns, questions: [when, who] }), { ok, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'A' }]);
  await page.send([{ question: 'who', option: 'A' }]);
  const { send } = await ok(['wait', grilling]);
  await page.send([{ question: 'when', reopen: true }]);
  assert.deepEqual(await ok(['publish', grilling], { send }), { opened: [], open: [], foreseen: [], onHold: [], proposed: [], nextSend: 's3' });
  await page.until(() => page.question('who').state === 'decided');
  assert.equal(page.board.unfinished, true);
});

test('only a decided or a deferred question is reopened, and only once', async () => {
  const board = await begin(), { page } = board;
  for (const id of ['when', 'lost', 'nope']) assert.equal((await page.send([{ question: id, reopen: true }])).status, 409, id);
  for (const bad of [{ defer: 'yes' }, { reopen: 1 }, { defer: true, reopen: true }, { defer: true, option: 'A' }]) assert.equal((await page.send([{ question: 'who', ...bad }])).status, 409, JSON.stringify(bad));
  assert.equal((await page.send([{ question: 'lost', defer: true }])).status, 409);
  await settle(board, [{ question: 'when', option: 'B' }]);
  assert.equal((await page.send([{ question: 'when', defer: true }])).status, 409);
  assert.equal((await page.send([{ question: 'when', reopen: true }])).status, 200);
  assert.equal((await page.send([{ question: 'when', reopen: true }])).status, 409);
});

test('the agent can rewrite a question as it is reopened, and not later', async () => {
  const board = await decideChain(), { ok, refused, grilling, page } = board;
  await page.send([{ question: 'lost', reopen: true }]);
  const { send } = await ok(['wait', grilling]), replies = [{ question: 'lost', text: 'Q4 stands' }];
  const rewritten = { id: 'lost', title: 'Who claims a parcel lost after the scan?', ...choice('C', 'The team', 'Nobody', 'The carrier') };
  for (const [change, message] of [[{ options: [] }, /"lost".*options/], [{ dependsOn: ['nope'] }, /"lost".*"nope"/], [{ dependsOn: ['mails'] }, /wait for each other/]]) {
    assert.match(await refused(['publish', grilling], { send, replies, questions: [{ ...rewritten, ...change }] }), message);
  }
  await ok(['publish', grilling], { send, replies, questions: [rewritten] });
  await page.until(() => page.question('lost').state === 'open');
  const { title, options, previous, number, round, dependsOn } = page.question('lost');
  assert.deepEqual([title, options.length, previous, number, round, dependsOn], [rewritten.title, 3, 'The shop', 3, 2, ['when']]);
  assert.match(await refused(['publish', grilling], { questions: [rewritten] }), /already asked/);
});

test('a question reopened after the axes changed is rated on the new ones', async () => {
  const board = await begin(), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }, { question: 'who', defer: true }]);
  // Neither a decided question nor a deferred one needs other ratings while it stays so.
  await page.send([], ['Cost', 'Speed']);
  const axes = await ok(['wait', grilling]);
  assert.deepEqual(axes.unrated, ['lost']);
  await ok(['publish', grilling], { send: axes.send, ratings: { lost: { A: { Cost: 'good' }, B: { Cost: 'good' } } } });

  await page.send([{ question: 'when', reopen: true }, { question: 'who', reopen: true }]);
  const { send, unrated } = await ok(['wait', grilling]), ratings = { A: { Cost: 'poor' }, B: { Cost: 'good' } };
  assert.deepEqual(unrated, ['when', 'who']);
  assert.match(await refused(['publish', grilling], { send, ratings: { when: ratings } }), /"who".*"A".*Cost/);
  assert.match(await refused(['publish', grilling], { send, ratings: { when: ratings, who: ratings, lost: ratings } }), /axes/);
  await ok(['publish', grilling], { send, ratings: { when: ratings, who: ratings } });
  await page.until(() => page.question('when').state === 'open');
  assert.deepEqual(page.question('when').options.map(o => o.ratings), [{ Cost: 'poor', Speed: 'good' }, { Cost: 'good', Speed: 'good' }]);
});

test('deferring and reopening are prepared like an answer', async () => {
  const board = await begin({ ...returns, questions: [when, who] }), { page } = board, prepared = async () => (await page.prepared()).answers;
  await page.prepare({ answers: { when: { defer: true }, who: { reopen: true } } });
  assert.deepEqual(await prepared(), { when: { defer: true } });
  await settle(board, [{ question: 'when', defer: true }, { question: 'who', option: 'A' }]);
  await page.prepare({ answers: { when: { option: 'A' }, who: { reopen: true } } });
  assert.deepEqual(await prepared(), { who: { reopen: true } });
  await page.send([{ question: 'who', reopen: true }]);
  assert.deepEqual(await prepared(), {});
});

test('requests for another host or from another site are rejected', async () => {
  const { url } = await begin();
  // A GET with a body leaves it for the server to read as a broken second request, and the cut can come before the answer.
  const status = (headers, path = '/', method = 'GET') => new Promise((resolve, reject) =>
    request(new URL(path, url), { method, headers }, response => resolve(response.resume().statusCode)).on('error', reject).end(method === 'POST' ? '{}' : undefined));
  const { port } = new URL(url);
  assert.equal(await status({}), 200);
  assert.equal(await status({ host: `localhost:${port}`, origin: `http://localhost:${port}`, 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(await status({ 'sec-fetch-site': 'none' }), 200);
  for (const path of ['/', '/events', '/agent/record']) {
    assert.equal(await status({ host: `board.example:${port}` }, path), 403);
    assert.equal(await status({ host: `127.0.0.1.example:${port}` }, path), 403);
    assert.equal(await status({ origin: 'https://example.com' }, path), 403);
    assert.equal(await status({ origin: 'null' }, path), 403);
    assert.equal(await status({ 'sec-fetch-site': 'cross-site' }, path), 403);
    // Another page on this machine, on another port, is another site too.
    assert.equal(await status({ 'sec-fetch-site': 'same-site' }, path), 403);
    assert.equal(await status({ origin: 'http://localhost:3000' }, path), 403);
  }
  // Only a browser says where it comes from, so a command can't send for the user.
  assert.equal(await status({ 'content-type': 'application/json' }, '/sends', 'POST'), 403);
  // A plain form can post without saying it is JSON.
  assert.equal(await status({ 'content-type': 'text/plain' }, '/sends', 'POST'), 415);

  const elsewhere = Object.values(networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal);
  if (elsewhere) assert.equal(await listening(url, elsewhere.address), false);
});

// Makes the agent's folder a repo with one commit, with a second worktree beside it.
function repo({ root, cwd }) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  git('worktree', 'add', '-q', join(root, 'worktree'));
  return git;
}

test("the record is in the user's home, shared by the repo's worktrees, and nothing is written where the skill runs", async () => {
  const agent = machine(), { root, home, cwd, ok, refused } = agent;
  repo(agent);
  mkdirSync(join(cwd, 'src'));

  const { grilling, url } = await ok(['start'], inRepo);
  for (const place of ['src', join('..', 'worktree')]) {
    assert.equal((await ok(['show', grilling], undefined, join(cwd, place))).title, returns.title);
  }
  assert.equal((await ok(['start'], inRepo, join(root, 'worktree'))).grilling, `${grilling}-2`);
  assert.match(await refused(['show', grilling], undefined, root), /no grilling/);
  assert.match(await refused(['show', '../x'], undefined), /no grilling/);

  assert.deepEqual(readdirSync(cwd).sort(), ['.git', 'src']);
  assert.deepEqual(readdirSync(join(root, 'worktree')), ['.git']);
  assert.deepEqual(readdirSync(home), ['.grill-board']);
  assert.ok(url);
});

test("list gives this repo's unfinished grillings, the last one used first, and starts none", async () => {
  const agent = machine(), { root, cwd, ok, opened } = agent;
  repo(agent);
  assert.deepEqual(await ok(['list']), []);
  const one = { ...inRepo, questions: [who] };
  // With its page open, a server stays up until its turn.
  const start = async input => { const started = await ok(['start'], input); return { ...started, page: await openPage(started.url) }; };
  const first = await start(inRepo), done = await start({ ...one, title: 'Done' }), last = await ok(['start'], { ...one, title: 'Names' });
  await ok(['start'], { ...one, title: 'Not of this repo', writes: false }, root);
  for (const [{ grilling, page }, id] of [[done, 'who'], [first, 'when']]) {
    await page.send([{ question: id, option: 'A' }]);
    await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
    if (grilling === done.grilling) await finish({ ok, grilling, page });
    page.close();
  }
  const unfinished = [
    { grilling: first.grilling, title: 'Returns in the shop', decided: 1, open: 2, foreseen: 0, deferred: 0, proposed: 0 },
    { grilling: last.grilling, title: 'Names', decided: 0, open: 1, foreseen: 0, deferred: 0, proposed: 0 },
  ];
  const list = async () => {
    const found = await ok(['list'], undefined, join(root, 'worktree'));
    for (const { lastUsed } of found) assert.ok(Math.abs(Date.now() - new Date(lastUsed)) < 60_000, lastUsed);
    return found.map(({ lastUsed, ...rest }) => rest);
  };
  assert.deepEqual(await list(), unfinished);

  await opened();
  rmSync(join(root, 'opened'));
  const servers = [first, done, last].map(({ url }) => url);
  await Promise.all(servers.map(url => until(async () => !(await listening(url)), `${url} to stop`)));
  assert.deepEqual(await list(), unfinished);
  assert.deepEqual(await Promise.all(servers.map(url => listening(url))), [false, false, false]);
  assert.equal(existsSync(join(root, 'opened')), false);
  assert.deepEqual(readdirSync(cwd), ['.git']);
});

test('a grilling is resumed from another worktree, with what was decided, sent and prepared', async () => {
  const agent = machine(), { root, ok, refused, opened } = agent, git = repo(agent), commit = git('rev-parse', 'HEAD');
  const { grilling, url } = await ok(['start'], { ...inRepo, questions: [...returns.questions, name] }), page = await openPage(url);
  await page.send([{ question: 'when', option: 'B' }]);
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  // The session ends with a send read and not handled, and something prepared.
  await page.send([{ question: 'who', text: 'Anyone, with the email' }]);
  const unhandled = await ok(['wait', grilling]), drafts = { ...nothing, answers: { name: { option: 'A' }, lost: { text: 'The carr' } }, axes: ['Cost'], comments: { when: { c1: { text: 'And if' } } } };
  assert.equal((await page.prepare(drafts)).status, 200);
  page.close();
  await opened();
  rmSync(join(root, 'opened'));
  await until(async () => !(await listening(url)), 'the server to stop');
  git('commit', '-q', '--allow-empty', '-m', 'later');

  // The agent reads it and can ask about what changed before the page opens.
  const there = join(root, 'worktree'), record = await ok(['show', grilling], undefined, there);
  assert.equal(record.commit, commit);
  assert.deepEqual(record.questions.map(q => [q.id, q.state, q.decision]), [['when', 'decided', { option: 'B' }], ['who', 'open', null], ['lost', 'open', null], ['name', 'open', null]]);
  const moved = { id: 'moved', title: 'The repo now pays on inspection. Which one stays?', ...choice('A', 'The repo', 'The scan'), dependsOn: ['when'] };
  assert.deepEqual((await ok(['publish', grilling], { questions: [moved] }, there)).opened, ['moved']);
  assert.equal(existsSync(join(root, 'opened')), false);

  assert.deepEqual(await ok(['open', grilling], undefined, there), { grilling, url });
  assert.equal(await opened(), url);
  const back = await openPage(url);
  assert.deepEqual(await back.prepared(), drafts);
  assert.deepEqual([back.question('who').sent, back.question('moved').state], [{ text: 'Anyone, with the email' }, 'open']);
  assert.deepEqual(await ok(['wait', grilling], undefined, there), unhandled);
  assert.match(await refused(['open', 'nope'], undefined, there), /no grilling/);
});

// The returns grilling inside a repo, with the first question decided by a send the agent has read.
async function decidedInRepo({ writes = true } = {}) {
  const agent = machine();
  repo(agent);
  const started = await agent.ok(['start'], { ...returns, writes }), page = await openPage(started.url);
  return { ...agent, ...started, page, ...await decideWhen({ ...agent, ...started, page }) };
}
async function decideWhen({ ok, grilling, page }) {
  await page.send([{ question: 'when', option: 'B' }]);
  return { send: (await ok(['wait', grilling])).send };
}
const refund = { id: 'refund', name: 'Refund', definition: 'The money that goes back to the customer.', avoid: ['Payback', 'Return'], from: ['when'] };
const writtenRefund = { ...refund, file: 'GLOSSARY.md' };

test('inside a repo, the user says at the start whether terms and ADRs are written there', async () => {
  const agent = machine(), { root, ok, refused } = agent;
  repo(agent);
  assert.match(await refused(['start'], returns), /[Aa]sk the user.*"writes"/);
  assert.match(await refused(['start'], { ...returns, writes: 'yes' }), /"writes"/);
  for (const writes of [true, false]) assert.equal((await openPage((await ok(['start'], { ...returns, writes })).url)).board.writes, writes);
  // Outside one there is nothing to choose.
  assert.equal((await openPage((await ok(['start'], returns, root)).url)).board.writes, false);
  assert.match(await refused(['start'], inRepo, root), /outside a repo/i);
});

test('a question that is asked says its topic, which groups the decisions', async () => {
  const { ok, refused, grilling, page } = await begin();
  assert.deepEqual(page.board.questions.map(q => q.topic), ['Money', 'Money', 'Money']);
  const cents = { id: 'cents', title: 'Who keeps the odd cent?', ...choice('A', 'The customer') };
  for (const topic of [undefined, ' ', 3]) assert.match(await refused(['publish', grilling], { questions: [{ ...cents, topic }] }), /"cents".*topic/);
  // A foreseen one can wait for it.
  await ok(['publish', grilling], { questions: [{ id: 'mails', title: 'Which emails?', dependsOn: ['who'] }] });
});

test('a term is on the board once it is written in the repo, with where', async () => {
  const { ok, refused, grilling, page, send } = await decidedInRepo();
  assert.match(await refused(['publish', grilling], { send, terms: [refund] }), /"refund".*"file"/);
  const questions = [{ id: 'mails', title: 'Which emails?', dependsOn: ['who'] }];
  for (const [wrong, message] of [
    [{ id: '' }, /id/], [{ name: ' ' }, /name/], [{ definition: undefined }, /definition/], [{ avoid: 'Payback' }, /avoid/], [{ avoid: [''] }, /avoid/],
    [{ from: [] }, /from/], [{ from: ['nope'] }, /"nope"/], [{ from: ['mails'] }, /"mails"/], [{ sent: {} }, /sent/],
  ]) assert.match(await refused(['publish', grilling], { send, questions, terms: [{ ...writtenRefund, ...wrong }] }), message);
  await ok(['publish', grilling], { send, terms: [writtenRefund] });
  await page.until(b => b.terms.length);
  assert.deepEqual(page.board.terms, [{ ...writtenRefund, sent: null, progress: null }]);

  // Repeating its id rewrites it, and keeps what is left out.
  assert.match(await refused(['publish', grilling], { terms: [{ id: 'refund', definition: 'Money back.' }] }), /"file"/);
  await ok(['publish', grilling], { terms: [{ id: 'refund', definition: 'Money back.', file: 'GLOSSARY.md' }] });
  await page.until(b => b.terms[0].definition === 'Money back.');
  assert.deepEqual([page.board.terms.length, page.board.terms[0].avoid], [1, refund.avoid]);
  assert.match(await refused(['publish', grilling], { dropTerms: ['nope'] }), /"nope"/);
  await ok(['publish', grilling], { dropTerms: ['refund'] });
  await page.until(b => !b.terms.length);
});

test('a term stays only in the record outside a repo, or when the user chose so', async () => {
  const outside = await begin();
  for (const { ok, refused, grilling, page, send } of [await decidedInRepo({ writes: false }), { ...outside, ...await decideWhen(outside) }]) {
    assert.match(await refused(['publish', grilling], { send, terms: [writtenRefund] }), /nothing is written/);
    await ok(['publish', grilling], { send, terms: [refund] });
    await page.until(b => b.terms.length);
    assert.equal(page.board.terms[0].file, null);
  }
});

test('the user corrects a term, and the agent writes it again before the send is handled', async () => {
  const { ok, refused, grilling, page, send } = await decidedInRepo();
  await ok(['publish', grilling], { send, terms: [writtenRefund] });
  const wording = { name: 'Money back', definition: 'What the customer gets back.', avoid: ['Refund'] };
  for (const bad of ['No', [null], [{ term: 'nope', ...wording }], [{ term: 'refund', ...wording, name: ' ' }], [{ term: 'refund', ...wording, avoid: 'Refund' }], [{ term: 'refund', ...wording, file: 'x' }]]) {
    assert.equal((await page.give({ corrections: bad })).status, 409, JSON.stringify(bad));
  }
  assert.equal((await page.give({ corrections: [{ term: 'refund', ...wording }] })).status, 200);
  assert.equal((await page.give({ corrections: [{ term: 'refund', ...wording }] })).status, 409);
  await page.until(b => b.terms[0].sent);
  assert.deepEqual([page.board.terms[0].name, page.board.terms[0].sent, page.board.terms[0].progress], ['Refund', wording, 'queued']);

  const read = await ok(['wait', grilling]);
  assert.deepEqual(read.corrections, [{ term: 'refund', ...wording, before: { name: refund.name, definition: refund.definition, avoid: refund.avoid }, file: 'GLOSSARY.md' }]);
  assert.match(await refused(['publish', grilling], { send: read.send }), /corrected.*"refund".*"file"/);
  await ok(['publish', grilling], { send: read.send, terms: [{ id: 'refund', file: 'GLOSSARY.md' }] });
  await page.until(b => b.terms[0].name === 'Money back');
  assert.deepEqual(page.board.terms, [{ ...writtenRefund, ...wording, sent: null, progress: null }]);
});

test('a correction changes only what the user changed', async () => {
  const { ok, grilling, page, send } = await decidedInRepo();
  await ok(['publish', grilling], { send, terms: [writtenRefund] });
  const corrections = [{ term: 'refund', name: 'Money back' }];
  await page.prepare({ corrections: { refund: { name: 'Money back' } } });
  // Meanwhile the agent defines it better.
  await ok(['publish', grilling], { terms: [{ id: 'refund', definition: 'What goes back, less the shipping.', file: 'GLOSSARY.md' }] });
  assert.deepEqual((await page.prepared()).corrections, { refund: { name: 'Money back' } });
  assert.equal((await page.give({ corrections: [{ term: 'refund' }] })).status, 409);
  await page.give({ corrections });
  const read = await ok(['wait', grilling]);
  assert.deepEqual([read.corrections[0].name, read.corrections[0].definition, read.corrections[0].before.name], ['Money back', 'What goes back, less the shipping.', 'Refund']);
});

test('a correction that nothing is written for is in the record once its send is handled', async () => {
  const { ok, grilling, page, send } = await decidedInRepo({ writes: false });
  await ok(['publish', grilling], { send, terms: [refund] });
  await page.give({ corrections: [{ term: 'refund', name: 'Money back', definition: 'What they get.', avoid: [] }] });
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await page.until(b => b.terms[0].name === 'Money back');
});

test('a term the user is correcting is not taken off the board', async () => {
  const { ok, refused, grilling, page, send } = await decidedInRepo();
  await ok(['publish', grilling], { send, terms: [writtenRefund] });
  const wording = { name: 'Money back', definition: 'What they get.', avoid: [] };
  await page.prepare({ corrections: { refund: wording, nope: wording } });
  assert.deepEqual((await page.prepared()).corrections, { refund: wording });
  assert.match(await refused(['publish', grilling], { dropTerms: ['refund'] }), /"refund".*correct/);
  await page.give({ corrections: [{ term: 'refund', ...wording }] });
  assert.deepEqual((await page.prepared()).corrections, {});
  assert.match(await refused(['publish', grilling], { dropTerms: ['refund'] }), /"refund".*correct/);

  await page.send([{ question: 'who', option: 'A' }, { question: 'lost', option: 'A' }]);
  const read = await ok(['wait', grilling]);
  // It doesn't go without a word.
  assert.match(await refused(['publish', grilling], { send: read.send, dropTerms: ['refund'] }), /"refund".*reply/);
  await ok(['publish', grilling], { send: read.send, dropTerms: ['refund'], replies: [{ question: 'when', text: 'It is the same as a payment.' }] });
  await page.until(b => !b.terms.length);
});

const scan = { id: 'scan', title: 'Pay on the carrier scan', text: 'We pay when the carrier scans the parcel, so that nobody waits.', why: 'In a year somebody will ask why we pay before we look.', from: ['when'] };
const approve = (adr, version = 1) => ({ adr, version, approve: true }), discard = (adr, version = 1) => ({ adr, version, discard: true });

test('an ADR is proposed on the board, and written only once the user approves it', async () => {
  const { ok, refused, grilling, page, send } = await decidedInRepo();
  for (const [wrong, message] of [
    [{ id: '' }, /id/], [{ title: '' }, /title/], [{ text: ' ' }, /text/], [{ why: undefined }, /why/], [{ from: [] }, /from/], [{ from: ['nope'] }, /"nope"/], [{ from: ['who'] }, /"who".*decided/],
    [{ file: 'docs/adr/0001-scan.md' }, /"scan".*approve/], [{ state: 'approved' }, /Only what the user sends approves/], [{ approve: true }, /Only what the user sends approves/],
  ]) assert.match(await refused(['publish', grilling], { send, adrs: [{ ...scan, ...wrong }] }), message);
  const published = await ok(['publish', grilling], { send, adrs: [scan] });
  assert.deepEqual(published.proposed, ['scan']);
  await page.until(b => b.adrs.length);
  assert.deepEqual(page.board.adrs, [{ ...scan, version: 1, state: 'proposed', file: null, onHold: false, sent: null, progress: null }]);

  for (const bad of ['No', [null], [approve('nope')], [approve('scan', 2)], [{ ...approve('scan'), discard: true }], [{ adr: 'scan', version: 1 }]]) assert.equal((await page.give({ adrs: bad })).status, 409, JSON.stringify(bad));
  assert.equal((await page.give({ adrs: [approve('scan')] })).status, 200);
  assert.equal((await page.give({ adrs: [discard('scan')] })).status, 409);
  await page.until(b => b.adrs[0].sent);
  assert.deepEqual([page.board.adrs[0].state, page.board.adrs[0].sent, page.board.adrs[0].progress], ['proposed', { approve: true }, 'queued']);
  const read = await ok(['wait', grilling]);
  assert.deepEqual([read.approves, read.discards], [[{ adr: 'scan', title: scan.title, text: scan.text }], []]);
  // Reading it isn't handling it.
  assert.match(await refused(['publish', grilling], { adrs: [{ id: 'scan', file: 'docs/adr/0001-scan.md' }] }), /approve/);
  assert.match(await refused(['publish', grilling], { send: read.send }), /approved.*"scan".*"file"/);
  const done = await ok(['publish', grilling], { send: read.send, adrs: [{ id: 'scan', file: 'docs/adr/0001-scan.md' }] });
  assert.deepEqual(done.proposed, []);
  await page.until(b => b.adrs[0].state === 'written');
  assert.equal(page.board.adrs[0].file, 'docs/adr/0001-scan.md');
  assert.match(await refused(['publish', grilling], { adrs: [{ id: 'scan', text: 'Other' }] }), /"scan".*written/);
  assert.equal((await page.give({ adrs: [discard('scan')] })).status, 409);
});

test('the user discards an ADR, and can approve it later', async () => {
  const { ok, refused, grilling, page, send } = await decidedInRepo();
  await ok(['publish', grilling], { send, adrs: [scan] });
  await page.give({ adrs: [discard('scan')] });
  const first = await ok(['wait', grilling]);
  assert.deepEqual([first.approves, first.discards], [[], [{ adr: 'scan', title: scan.title }]]);
  assert.match(await refused(['publish', grilling], { send: first.send, adrs: [{ id: 'scan', file: 'docs/adr/0001-scan.md' }] }), /approve/);
  assert.deepEqual((await ok(['publish', grilling], { send: first.send })).proposed, []);
  await page.until(b => b.adrs[0].state === 'discarded');
  assert.equal((await page.give({ adrs: [discard('scan')] })).status, 409);
  assert.equal((await page.give({ adrs: [approve('scan')] })).status, 200);
  const { send: second } = await ok(['wait', grilling]);
  await ok(['publish', grilling], { send: second, adrs: [{ id: 'scan', file: 'docs/adr/0001-scan.md' }] });
  await page.until(b => b.adrs[0].state === 'written');
});

test('the user approves the text they read, and a rewritten ADR waits for them again', async () => {
  const { ok, refused, grilling, page, send } = await decidedInRepo();
  await ok(['publish', grilling], { send, adrs: [scan] });
  await page.prepare({ adrs: { scan: { version: 1, approve: true }, nope: { version: 1, approve: true } } });
  assert.deepEqual((await page.prepared()).adrs, { scan: { version: 1, approve: true } });
  await ok(['publish', grilling], { adrs: [{ id: 'scan', text: 'We pay on the first scan.' }] });
  await page.until(b => b.adrs[0].version === 2);
  // What they had prepared was about another text.
  assert.deepEqual((await page.prepared()).adrs, {});
  assert.equal((await page.give({ adrs: [approve('scan')] })).status, 409);
  await page.give({ adrs: [approve('scan', 2)] });
  assert.match(await refused(['publish', grilling], { adrs: [{ id: 'scan', text: 'Third' }] }), /"scan".*sent/);
  const read = await ok(['wait', grilling]);
  // The approval is only for that text.
  assert.match(await refused(['publish', grilling], { send: read.send, adrs: [{ id: 'scan', text: 'Third', file: 'docs/adr/0001-scan.md' }] }), /approve/);
  assert.deepEqual((await ok(['publish', grilling], { send: read.send, adrs: [{ id: 'scan', text: 'Third' }] })).proposed, ['scan']);
});

test('an ADR can be approved and written only while what it comes from is decided', async () => {
  const { ok, refused, grilling, page, send } = await decidedInRepo();
  await ok(['publish', grilling], { send, terms: [writtenRefund], adrs: [scan] });
  // The same send approves it and reopens its question.
  await page.give({ adrs: [approve('scan')], answers: [{ question: 'when', reopen: true }] });
  const first = await ok(['wait', grilling]), adrs = [{ id: 'scan', file: 'docs/adr/0001-scan.md' }];
  // The agent is told what came from the question, and that the approval doesn't count.
  assert.deepEqual([first.reopens[0].terms, first.reopens[0].adrs], [[{ term: 'refund', name: 'Refund' }], [{ adr: 'scan', title: scan.title, state: 'proposed' }]]);
  assert.deepEqual(first.approves.map(a => a.undecided), [[{ question: 'when', number: 1, title: when.title }]]);
  assert.match(await refused(['publish', grilling], { send: first.send, adrs }), /written until question "when" is decided/);
  assert.deepEqual((await ok(['publish', grilling], { send: first.send })).proposed, []);
  await page.until(b => b.questions[0].state === 'open');
  assert.deepEqual([page.board.adrs[0].state, page.board.adrs[0].onHold], ['proposed', true]);
  assert.equal((await page.give({ adrs: [approve('scan')] })).status, 409);

  // Decided again, it waits for the user once more, who can also discard it.
  await page.send([{ question: 'when', option: 'B' }]);
  assert.deepEqual((await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send })).proposed, ['scan']);
  await page.give({ adrs: [approve('scan')] });
  const last = await ok(['wait', grilling]);
  assert.equal(last.approves[0].undecided, undefined);
  await ok(['publish', grilling], { send: last.send, adrs });
  await page.until(b => b.adrs[0].state === 'written');
});

test('an ADR stays only in the record outside a repo, or when the user chose so', async () => {
  const outside = await begin();
  for (const { ok, refused, grilling, page, send } of [await decidedInRepo({ writes: false }), { ...outside, ...await decideWhen(outside) }]) {
    await ok(['publish', grilling], { send, adrs: [scan] });
    await page.give({ adrs: [approve('scan')] });
    const read = await ok(['wait', grilling]);
    assert.match(await refused(['publish', grilling], { send: read.send, adrs: [{ id: 'scan', file: 'docs/adr/0001-scan.md' }] }), /nothing is written/);
    await ok(['publish', grilling], { send: read.send });
    await page.until(b => b.adrs[0].state === 'approved');
    assert.equal(page.board.adrs[0].file, null);
  }
});

test('an ADR the user has not answered when they finish stays proposed, and they can answer it later', async () => {
  const { ok, grilling, page, send } = await decidedInRepo();
  await ok(['publish', grilling], { send, adrs: [scan] });
  await page.send([{ question: 'who', option: 'A' }, { question: 'lost', option: 'A' }]);
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  assert.deepEqual((await ok(['list'])).map(g => [g.grilling, g.open, g.foreseen, g.proposed]), [[grilling, 0, 0, 1]]);
  const board = { ok, grilling, page };
  await finish(board);
  await page.until(b => b.finished);
  assert.deepEqual(page.board.adrs.map(a => [a.state, a.file]), [['proposed', null]]);
  await ok(['open', grilling]);
  assert.equal((await page.give({ adrs: [approve('scan')] })).status, 409);
  await finish(board, { reopen: true });
  await page.until(b => !b.finished);
  assert.equal((await page.give({ adrs: [approve('scan')] })).status, 200);
});

// The prototypes. The agent writes each version in a file of its own, outside the repo.
const form = { id: 'form', title: 'One page or step by step?', ...choice('A', 'One page', 'Step by step') };
const withForm = { ...returns, questions: [form, when] };
const pageOf = text => `<!doctype html><title>Prototype</title><p>${text}</p>`;
function draw({ root }, text) {
  const file = join(root, `${randomUUID()}.html`);
  writeFileSync(file, pageOf(text));
  return file;
}
const variants = [{ key: 'A' }, { key: 'B' }];

// Asks for a prototype of the form and has the agent build its first version.
async function beginPrototype(given = {}) {
  const board = await begin(withForm), { page, url } = board;
  await settle(board, [{ question: 'form', build: true }], { prototypes: [{ question: 'form', file: draw(board, 'First'), variants, note: 'Both, with one order.', ...given }] });
  await page.until(() => page.question('form').prototype?.state === 'shown');
  return { ...board, shown: version => fetch(new URL(`/prototypes/1/${version}?variant=B`, url)) };
}

test('the user asks for a prototype, and the agent builds it and shows it on the board', async () => {
  const board = await begin(withForm), { ok, grilling, page, url } = board;
  assert.equal((await page.send([{ question: 'form', build: true }])).status, 200);
  const send = await ok(['wait', grilling]);
  assert.deepEqual([send.answers, send.prototypes], [[], [{ question: 'form', number: 1, title: form.title, build: true }]]);
  // Meanwhile the page says that it is on it, and what is sent waits.
  await page.until(() => page.question('form').progress === 'working');
  await page.send([{ question: 'when', option: 'B' }]);
  await page.until(() => page.question('when').progress === 'queued');

  const published = await ok(['publish', grilling], { send: send.send, prototypes: [{ question: 'form', file: draw(board, 'First'), variants: [{ key: 'A' }, { key: 'C', title: 'A chat' }], note: 'Both, with one order.' }] });
  assert.deepEqual([published.open, published.nextSend], [['form', 'when'], 's2']);
  await page.until(() => page.question('form').prototype?.state === 'shown');
  const { state, prototype, thread } = page.question('form');
  assert.equal(state, 'open');
  // A variant with the key of an option is that option.
  assert.deepEqual(prototype.versions.map(v => v.variants), [[{ key: 'A', title: 'One page' }, { key: 'C', title: 'A chat' }]]);
  assert.deepEqual(thread.map(m => [m.from, m.version, m.text]), [['agent', 1, 'Both, with one order.']]);
  const answer = await fetch(new URL('/prototypes/1/1?variant=C', url));
  assert.match(answer.headers.get('content-type'), /^text\/html/);
  assert.equal(await answer.text(), pageOf('First'));
  for (const path of ['/prototypes/1/2', '/prototypes/2/1', '/prototypes/1/..%2F..%2Frecord.json']) assert.equal((await fetch(new URL(path, url))).status, 404, path);
  // The next session finds it there.
  const { file } = (await ok(['show', grilling])).questions[0].prototype.versions[0];
  assert.equal(readFileSync(file, 'utf8'), pageOf('First'));
});

test('what the user wants to see in a prototype goes with the request, and is in the thread without being a comment', async () => {
  const board = await begin(withForm), { ok, grilling, page } = board, directions = 'With three products.\n\nAnd a total';
  for (const bad of [' ', 3]) assert.equal((await page.send([{ question: 'form', build: true, directions: bad }])).status, 409);
  await page.send([{ question: 'form', build: true, inPage: true, directions: ` ${directions} ` }]);
  // It is there from when it is sent, and what the agent says before reading it goes before it.
  await page.until(() => page.question('form').thread.length);
  assert.deepEqual(said(page, 'form'), [{ from: 'user', directionsIn: 's1', text: directions }]);
  await ok(['publish', grilling], { replies: [{ question: 'form', text: 'By the way' }] });
  const send = await ok(['wait', grilling]);
  assert.deepEqual([send.answers, send.comments, send.prototypes], [[], [], [{ question: 'form', number: 1, title: form.title, build: true, inPage: true, directions }]]);
  await ok(['publish', grilling], { send: send.send, prototypes: [{ question: 'form', file: draw(board, 'First'), variants, note: 'Three products. The total is left out.' }] });
  await page.until(() => page.question('form').prototype?.state === 'shown');
  assert.equal(page.question('form').state, 'open');
  assert.deepEqual(said(page, 'form').map(m => m.text), ['By the way', directions, 'Three products. The total is left out.']);
});

test('the comments sent with the directions of a prototype still get a reply', async () => {
  const board = await begin(withForm), { ok, refused, grilling, page } = board;
  await page.send([{ question: 'form', build: true, directions: 'With three products' }], undefined, [{ id: randomUUID(), question: 'form', text: 'Is the total with taxes?' }]);
  const send = await ok(['wait', grilling]), prototypes = [{ question: 'form', file: draw(board, 'First'), variants, note: 'Three products.' }];
  assert.deepEqual([send.prototypes.map(p => p.directions), send.comments.map(c => c.text)], [['With three products'], ['Is the total with taxes?']]);
  assert.match(await refused(['publish', grilling], { send: send.send, prototypes }), /"form".*repl/);
  await ok(['publish', grilling], { send: send.send, prototypes, replies: [{ question: 'form', text: 'With taxes.' }] });
  await page.until(() => page.question('form').prototype?.state === 'shown');
  assert.deepEqual(page.thread('form'), [['user', 'With three products'], ['user', 'Is the total with taxes?'], ['agent', 'With taxes.'], ['agent', 'Three products.']]);
});

test('an agent that takes up the grilling before the prototype is built gets its directions, and not those of an earlier one', async () => {
  const board = await begin(withForm, { inSession: true }), { env, ok, grilling, page, first } = board;
  await page.send([{ question: 'form', build: true, directions: 'With three products' }]);
  await ok(['wait', grilling]);
  // Its session goes with the send half done, and the next one reads it whole.
  first.close();
  const second = session(env);
  await ok(['open', grilling]);
  const again = await ok(['wait', grilling]);
  assert.equal(again.prototypes[0].directions, 'With three products');
  // Nor are they lost once the send is handled without building it.
  await ok(['publish', grilling], { send: again.send, replies: [{ question: 'form', text: 'Which data?' }] });
  second.close();
  session(env);
  const asked = async () => (await ok(['show', grilling])).questions[0].prototype;
  assert.deepEqual(await asked(), { state: 'asked', inPage: false, directions: 'With three products', versions: [] });
  await ok(['open', grilling]);
  await settle(board, [{ question: 'form', discard: true }]);
  await settle(board, [{ question: 'form', build: true }], { replies: [{ question: 'form', text: 'Which data now?' }] });
  assert.deepEqual(await asked(), { state: 'asked', inPage: false, versions: [] });
});

test('a grilling saved before a prototype had directions goes on with the ones asked for', async () => {
  const board = await begin(withForm), { home, ok, url, grilling, page } = board;
  await page.send([{ question: 'form', build: true }]);
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  const [repo] = readdirSync(join(home, '.grill-board')), file = join(home, '.grill-board', repo, grilling, 'record.json');
  const { questions, ...rest } = JSON.parse(readFileSync(file, 'utf8'));
  // One is on its way, and the other was asked for and isn't built yet.
  writeFileSync(file, JSON.stringify({ ...rest, questions: questions.map(q => q.id === 'when' ? { ...q, prototype: { state: 'asked', inPage: false, versions: [] } } : q) }));
  await ok(['open', grilling]);
  const back = await openPage(url), send = await ok(['wait', grilling]);
  assert.deepEqual(send.prototypes, [{ question: 'form', number: 1, title: form.title, build: true }]);
  const built = question => ({ question, file: draw(board, question), variants, note: 'Both.' });
  await ok(['publish', grilling], { send: send.send, prototypes: [built('form'), built('when')] });
  await back.until(() => ['form', 'when'].every(id => back.question(id).prototype?.state === 'shown'));
  assert.deepEqual(back.thread('form'), [['agent', 'Both.']]);
});

test('the agent proposes a prototype, and builds none before the user agrees', async () => {
  const board = await begin({ ...withForm, prototypes: [{ question: 'form', propose: 'You can only judge it by filling it in.' }] }), { ok, refused, grilling, page } = board;
  assert.deepEqual([page.question('form').proposal, page.question('form').prototype], ['You can only judge it by filling it in.', null]);
  const built = question => ({ question, file: draw(board, 'First'), variants, note: 'Both.' });
  assert.match(await refused(['publish', grilling], { prototypes: [built('form')] }), /"form".*user.*ask/);
  await ok(['publish', grilling], { prototypes: [{ question: 'when', propose: 'To see both dates.' }] });
  assert.match(await refused(['publish', grilling], { prototypes: [built('when')] }), /"when".*user.*ask/);
  // Neither does a comment agree to it.
  await page.comment('form', 'Sounds good, build it');
  const said = await ok(['wait', grilling]);
  assert.match(await refused(['publish', grilling], { send: said.send, prototypes: [built('form')] }), /"form".*user.*ask/);
  await ok(['publish', grilling], { send: said.send, replies: [{ question: 'form', text: 'Ask for it under the options.' }] });

  await page.send([{ question: 'form', build: true }]);
  const { send } = await ok(['wait', grilling]);
  // The one the user asked for is built, or the agent says why not.
  assert.match(await refused(['publish', grilling], { send }), /"form".*prototype.*repl/);
  await ok(['publish', grilling], { send, replies: [{ question: 'form', text: 'With which data?' }] });
  await page.until(() => page.question('form').prototype?.state === 'asked');
  assert.equal(page.question('form').proposal, null);
  assert.equal((await page.send([{ question: 'form', build: true }])).status, 409);
  assert.match(await refused(['publish', grilling], { prototypes: [{ question: 'form', propose: 'Again' }] }), /"form".*already/);
  await ok(['publish', grilling], { prototypes: [built('form')] });
  await page.until(() => page.question('form').prototype.state === 'shown');
});

test('a prototype runs shut off from the board and from the network', async () => {
  const { url, shown } = await beginPrototype();
  const policy = (await shown(1)).headers.get('content-security-policy');
  assert.match(policy, /sandbox allow-scripts(;|$)/);
  assert.match(policy, /default-src 'none'/);
  // Where the frame can go is up to the page that holds it.
  assert.match((await fetch(url)).headers.get('content-security-policy'), /frame-src 'self'/);
  const status = await new Promise((resolve, reject) => request(new URL('/prototypes/1/1', url), { headers: { 'sec-fetch-site': 'cross-site' } }, r => resolve(r.resume().statusCode)).on('error', reject).end());
  assert.equal(status, 403);
});

test('the user leaves changes on one variant or on the whole prototype, and a new version says what changed', async () => {
  const board = await beginPrototype(), { ok, refused, grilling, page, shown } = board;
  const change = (text, variant, version = 1) => ({ id: randomUUID(), question: 'form', text, on: { version, variant } });
  for (const on of [{ version: 2, variant: 'A' }, { version: 1, variant: 'Z' }, { version: 1 }, 'A', null]) {
    assert.equal((await page.send([], undefined, [{ ...change('No', 'A'), on }])).status, 409, JSON.stringify(on));
  }
  assert.equal((await page.send([], undefined, [{ ...change('No', 'A'), question: 'when' }])).status, 409);
  assert.equal((await page.send([{ question: 'when', option: 'B' }], undefined, [change('Bigger total', 'B'), change('Less yellow', null)])).status, 200);
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.comments.map(c => [c.text, c.on]), [['Bigger total', { version: 1, variant: 'B' }], ['Less yellow', { version: 1, variant: null }]]);
  await page.until(() => page.question('form').thread.at(-1).progress === 'working');

  const next = { question: 'form', file: draw(board, 'Second'), note: 'The total is bigger, and the yellow is gone.' };
  assert.match(await refused(['publish', grilling], { send: send.send }), /"form".*repl/);
  assert.match(await refused(['publish', grilling], { send: send.send, prototypes: [{ ...next, note: undefined }] }), /"form".*note/);
  const published = await ok(['publish', grilling], { send: send.send, prototypes: [next] });
  // Asking for changes decides nothing.
  assert.deepEqual(published.open, ['form']);
  await page.until(() => page.question('form').prototype.versions.length === 2);
  assert.deepEqual(page.question('form').thread.slice(1).map(m => [m.from, m.on ?? m.version, m.text]), [
    ['user', { version: 1, variant: 'B' }, 'Bigger total'], ['user', { version: 1, variant: null }, 'Less yellow'], ['agent', 2, next.note]]);
  assert.deepEqual(page.question('form').prototype.versions[1].variants.map(v => v.title), ['One page', 'Step by step']);
  assert.deepEqual([await (await shown(1)).text(), await (await shown(2)).text()], [pageOf('First'), pageOf('Second')]);

  // What they ask in words needs words, and what they said of an older version still goes.
  await page.send([], undefined, [change('And this?', 'A'), { id: randomUUID(), question: 'form', text: 'Is it fast?' }]);
  const asked = await ok(['wait', grilling]);
  assert.match(await refused(['publish', grilling], { send: asked.send, prototypes: [{ ...next, file: draw(board, 'Third') }] }), /"form".*repl/);
  await ok(['publish', grilling], { send: asked.send, replies: [{ question: 'form', text: 'Yes' }] });
});

test('what is sent about a prototype says where its last version is, for a subagent that saw nothing of it to change it', async () => {
  const board = await beginPrototype(), { ok, grilling, page, shown } = board;
  const change = (text, version) => ({ id: randomUUID(), question: 'form', text, on: { version, variant: 'B' } });
  await page.send([], undefined, [change('Bigger total', 1)]);
  const first = await ok(['wait', grilling]);
  assert.deepEqual(first.lastVersions.map(({ file, ...version }) => version), [{ question: 'form', version: 1, variants: [{ key: 'A', title: 'One page' }, { key: 'B', title: 'Step by step' }] }]);
  // It works on a copy, and the board keeps the version it came from.
  const copy = join(board.root, 'copy.html');
  writeFileSync(copy, readFileSync(first.lastVersions[0].file, 'utf8').replace('First', 'First, bigger'));
  await ok(['publish', grilling], { send: first.send, prototypes: [{ question: 'form', file: copy, note: 'The total is bigger.' }] });
  await page.until(() => page.question('form').prototype.versions.length === 2);
  assert.deepEqual([await (await shown(1)).text(), await (await shown(2)).text()], [pageOf('First'), pageOf('First, bigger')]);

  // It is the last one, even if what they say is about an older one.
  await page.send([], undefined, [change('And less yellow', 1)]);
  const second = await ok(['wait', grilling]);
  assert.equal(second.lastVersions[0].version, 2);
  assert.equal(readFileSync(second.lastVersions[0].file, 'utf8'), pageOf('First, bigger'));
  await ok(['publish', grilling], { send: second.send, replies: [{ question: 'form', text: 'Done later.' }] });

  // Accepting it changes nothing in it, and reopening its question can.
  await page.send([{ question: 'form', accept: 'B', version: 2 }]);
  const accepted = await ok(['wait', grilling]);
  assert.equal(accepted.lastVersions, undefined);
  await ok(['publish', grilling], { send: accepted.send });
  await page.send([{ question: 'form', reopen: true }, { question: 'when', option: 'B' }]);
  const reopened = await ok(['wait', grilling]);
  assert.deepEqual(reopened.lastVersions, second.lastVersions);
  await ok(['publish', grilling], { send: reopened.send });
});

test('only the user accepts a variant, the one they saw, and that decides the question', async () => {
  const board = await beginPrototype({ variants: [...variants, { key: 'C', title: 'A chat' }] }), { ok, refused, grilling, page } = board;
  for (const field of ['accept', 'discard', 'state']) assert.match(await refused(['publish', grilling], { prototypes: [{ question: 'form', [field]: 'A' }] }), /Only what the user sends/);
  const second = { question: 'form', file: draw(board, 'Second'), note: 'Clearer.' };
  const prepared = async () => (await page.prepared()).answers;
  await page.prepare({ answers: { form: { accept: 'C', version: 1 } } });
  assert.deepEqual(await prepared(), { form: { accept: 'C', version: 1 } });
  await ok(['publish', grilling], { prototypes: [second] });
  // They haven't seen this one.
  assert.deepEqual(await prepared(), {});
  for (const answer of [{ accept: 'C', version: 1 }, { accept: 'Z', version: 2 }, { accept: 'C' }, { accept: 'C', version: 2, option: 'A' }]) {
    assert.equal((await page.send([{ question: 'form', ...answer }])).status, 409, JSON.stringify(answer));
  }
  assert.equal((await page.send([{ question: 'when', accept: 'A', version: 1 }])).status, 409);
  await page.send([{ question: 'form', accept: 'C', version: 2 }]);
  assert.match(await refused(['publish', grilling], { prototypes: [{ ...second, file: draw(board, 'Third') }] }), /"form".*sent/);
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.answers, [{ question: 'form', number: 1, title: form.title, accept: 'C', version: 2, answer: 'A chat' }]);
  assert.match(await refused(['publish', grilling], { send: send.send, prototypes: [second] }), /"form".*open/);
  await ok(['publish', grilling], { send: send.send });
  await page.until(() => page.question('form').state === 'decided');
  assert.deepEqual(page.question('form').decision, { accept: 'C', version: 2 });

  // Reopened, it goes on from where it was.
  await settle(board, [{ question: 'form', reopen: true }]);
  await page.until(() => page.question('form').state === 'open');
  assert.equal(page.question('form').previous, 'A chat');
  await ok(['publish', grilling], { prototypes: [{ ...second, variants: [{ key: 'C', title: 'A chat' }] }] });
  await page.until(() => page.question('form').prototype.versions.length === 3);
});

test('the user qualifies the variant they accept, and both are one answer wherever it is given', async () => {
  const board = await beginPrototype(), { ok, grilling, page } = board;
  const accept = { accept: 'B', version: 1, text: 'with bigger buttons' }, answer = 'Step by step (with bigger buttons)';
  await page.prepare({ answers: { form: accept } });
  assert.deepEqual((await page.prepared()).answers, { form: accept });
  for (const bad of [{ ...accept, text: ' ' }, { ...accept, text: 3 }, { ...accept, option: 'B' }, { ...accept, defer: true }]) {
    assert.equal((await page.send([{ question: 'form', ...bad }])).status, 409, JSON.stringify(bad));
  }
  const { send } = await settle(board, [{ question: 'form', ...accept, text: ' with bigger buttons\n' }], { replies: [{ question: 'form', text: 'Bigger, then.' }] });
  assert.deepEqual(send.answers, [{ question: 'form', number: 1, title: form.title, ...accept, answer }]);
  await page.until(() => page.question('form').state === 'decided');
  assert.deepEqual((await ok(['show', grilling])).questions[0].decision, accept);
  assert.deepEqual(said(page, 'form').at(-2), { from: 'user', answerIn: 's2', title: 'Step by step', text: 'with bigger buttons', on: { version: 1, variant: 'B' } });
  assert.deepEqual((await settle(board, [{ question: 'form', reopen: true }])).send.reopens.map(q => q.previous), [answer]);
});

test('a new version takes back the variant the user was to accept, and leaves what they wrote', async () => {
  const board = await beginPrototype(), { ok, grilling, page } = board;
  await page.prepare({ answers: { form: { accept: 'B', version: 1, text: 'with bigger buttons' } } });
  await ok(['publish', grilling], { prototypes: [{ question: 'form', file: draw(board, 'Second'), note: 'Clearer.' }] });
  assert.deepEqual((await page.prepared()).answers, { form: { text: 'with bigger buttons' } });
});

test('only the user discards a prototype, and the question stays open', async () => {
  const board = await beginPrototype(), { ok, refused, grilling, page } = board;
  const next = { question: 'form', file: draw(board, 'Second'), variants, note: 'Again.' };
  assert.equal((await page.send([{ question: 'when', discard: true }])).status, 409);
  await page.send([{ question: 'form', discard: true }]);
  const send = await ok(['wait', grilling]);
  assert.deepEqual([send.answers, send.prototypes], [[], [{ question: 'form', number: 1, title: form.title, discard: true }]]);
  assert.deepEqual((await ok(['publish', grilling], { send: send.send })).open, ['form', 'when']);
  await page.until(() => page.question('form').prototype.state === 'discarded');
  assert.match(await refused(['publish', grilling], { prototypes: [next] }), /"form".*user.*ask/);
  // What they were writing on it still goes.
  await settle(board, [], { replies: [{ question: 'form', text: 'Right' }] }, [{ id: randomUUID(), question: 'form', text: 'Too much', on: { version: 1, variant: null } }]);

  // Asked for again, it goes on counting, and can be given up before it is built.
  await settle(board, [{ question: 'form', build: true }], { prototypes: [next] });
  await page.until(() => page.question('form').prototype.versions.length === 2);
  await settle(board, [{ question: 'form', discard: true }]);
  await settle(board, [{ question: 'form', build: true }], { replies: [{ question: 'form', text: 'Which data?' }] });
  await settle(board, [{ question: 'form', discard: true }]);
  await page.until(() => page.question('form').prototype.state === 'discarded');
  await settle(board, [{ question: 'form', option: 'A' }]);
  await page.until(() => page.question('form').state === 'decided');
});

test('a prototype is a page of its own, unless the user asks for it inside the real one', async () => {
  const board = await beginPrototype(), { ok, refused, grilling, page, shown } = board;
  const inApp = { question: 'form', url: 'http://localhost:3000/returns?order=1', variants, note: 'In the shop.' };
  assert.match(await refused(['publish', grilling], { prototypes: [inApp] }), /"form".*real page/);
  await settle(board, [{ question: 'form', discard: true }]);
  await page.send([{ question: 'form', build: true, inPage: true }]);
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.prototypes, [{ question: 'form', number: 1, title: form.title, build: true, inPage: true }]);
  for (const bad of ['javascript:alert(1)', 'returns', 3]) assert.match(await refused(['publish', grilling], { send: send.send, prototypes: [{ ...inApp, url: bad }] }), /"form".*url/);
  await ok(['publish', grilling], { send: send.send, prototypes: [inApp] });
  await page.until(() => page.question('form').prototype.versions.length === 2);
  assert.equal(page.question('form').prototype.versions[1].url, inApp.url);
  assert.equal((await shown(2)).status, 404);
  // Its code is in the real page, so there is no file of it.
  await page.comment('form', 'Bigger');
  const { send: asked, lastVersions } = await ok(['wait', grilling]);
  assert.deepEqual(lastVersions, [{ question: 'form', version: 2, url: inApp.url, variants: [{ key: 'A', title: 'One page' }, { key: 'B', title: 'Step by step' }] }]);
  await ok(['publish', grilling], { send: asked, replies: [{ question: 'form', text: 'Right' }] });
});

test('the agent is told what is wrong with a prototype, and nothing is published', async () => {
  const board = await beginPrototype(), { root, ok, refused, grilling, page } = board;
  const good = { question: 'form', file: draw(board, 'Second'), note: 'Clearer.' }, empty = join(root, 'empty.html');
  writeFileSync(empty, ' ');
  const cases = [
    [{ ...good, question: 'nope' }, /"nope"/], [null, /object/], [{ ...good, file: undefined }, /"file"/], [{ ...good, file: empty }, /"file"/], [{ ...good, file: join(root, 'none.html') }, /none\.html/], [{ ...good, file: 3 }, /"file"/],
    [{ ...good, variants: [] }, /variants/], [{ ...good, variants: 'A' }, /variants/], [{ ...good, variants: [{ key: 'D' }] }, /"D".*title/], [{ ...good, variants: [{ key: 'A' }, { key: 'A' }] }, /same key/], [{ ...good, variants: [{ key: 'A', colour: 1 }] }, /colour/],
    [{ ...good, propose: 'Why' }, /propose/], [{ question: 'form', propose: ' ' }, /propose/],
  ];
  await Promise.all(cases.map(async ([given, message]) => assert.match(await refused(['publish', grilling], { prototypes: [given] }), message, JSON.stringify(given))));
  assert.match(await refused(['publish', grilling], { prototypes: [good, good] }), /"form".*one/);
  assert.match(await refused(['publish', grilling], { prototypes: good }), /lists/);
  assert.equal(page.question('form').prototype.versions.length, 1);
  assert.equal((await ok(['show', grilling])).questions[0].prototype.versions.length, 1);
});

test('what the user prepares stays apart from the record until they send it', async () => {
  const { ok, url, grilling, page } = await begin();
  assert.deepEqual(await page.prepared(), nothing);
  // A change leaves the rest alone, so two browsers don't write over each other.
  for (const change of [{ answers: { who: { text: 'Any' } } }, { answers: { when: { option: 'A' } } }, { axes: ['Cost'] }, { answers: { who: { text: 'Any customer' } } }]) await page.prepare(change);
  assert.deepEqual(await page.prepared(), { ...nothing, answers: { who: { text: 'Any customer' }, when: { option: 'A' } }, axes: ['Cost'] });
  await page.prepare({ answers: { when: null }, axes: null });
  assert.deepEqual(await page.prepared(), { ...nothing, answers: { who: { text: 'Any customer' } } });
  assert.doesNotMatch(JSON.stringify(await ok(['show', grilling])), /Any customer/);
  assert.equal(await ok(['wait', grilling, '1']), null);
  // What is sent is taken out, and the rest stays.
  await page.prepare({ answers: { when: { option: 'B' } }, axes: ['Cost'] });
  await page.send([{ question: 'when', option: 'B' }]);
  assert.deepEqual(await page.prepared(), { ...nothing, answers: { who: { text: 'Any customer' } }, axes: ['Cost'] });
  await page.send([], ['Cost']);
  assert.equal((await page.prepared()).axes, null);
  // Even when the page was still telling what it had before the send.
  await page.prepare({ answers: { when: { option: 'B' } }, axes: ['Cost'] });
  assert.deepEqual(await page.prepared(), { ...nothing, answers: { who: { text: 'Any customer' } } });
  // Only the page prepares.
  assert.equal((await fetch(new URL('/drafts', url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
});

test('a grilling saved before there were threads goes on', async () => {
  const { home, ok, url, grilling, page } = await begin();
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  const [repo] = readdirSync(join(home, '.grill-board')), file = join(home, '.grill-board', repo, grilling, 'record.json');
  const { questions, ...rest } = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...rest, questions: questions.map(({ thread, newReply, ...question }) => question) }));
  assert.deepEqual((await ok(['list'])).map(g => g.open), [2]);
  await ok(['open', grilling]);
  const back = await openPage(url);
  assert.equal((await back.comment('when', 'Why?')).status, 200);
  assert.deepEqual((await ok(['wait', grilling])).comments.map(c => c.text), ['Why?']);
});

test('outside a repo, a grilling has no commit', async () => {
  const { page } = await begin();
  assert.equal(page.board.commit, null);
});

test('the grilling goes on at the same address after its server is gone', async () => {
  const { ok, url, grilling, page } = await begin();
  await page.send([{ question: 'when', option: 'B' }]);
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  const send = await ok(['wait', grilling]);
  assert.equal(send.answers[0].answer, 'On the carrier scan');
  await ok(['publish', grilling], { send: send.send });
  const back = await openPage(url);
  assert.deepEqual(back.states(), { when: 'decided', who: 'open', lost: 'open' });
});

test('commands that find the server gone at the same time end up with one', async () => {
  const { ok, url, grilling, page } = await begin();
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  const cents = { id: 'cents', title: 'Who keeps the odd cent?', ...choice('A', 'The customer') };
  await Promise.all([ok(['show', grilling]), ok(['show', grilling]), ok(['publish', grilling], { questions: [cents] }), ok(['wait', grilling, '1'])]);
  assert.equal((await ok(['show', grilling])).questions.length, 4);
  assert.equal((await openPage(url)).question('cents').state, 'open');
});

test('a board whose port was taken meanwhile moves to another', async () => {
  const { env, ok, url, grilling, page } = await begin();
  page.close();
  await until(async () => !(await listening(url)), 'the server to stop');
  // Finding out that the port is taken lasts longer than the idle time of the other tests.
  env.GRILL_BOARD_IDLE_SECONDS = '6';
  // It takes connections and never answers.
  const sockets = [], squatter = createServer(socket => sockets.push(socket.on('error', () => {}))).listen(new URL(url).port, '127.0.0.1');
  try {
    assert.equal((await ok(['show', grilling])).title, returns.title);
  } finally {
    squatter.close();
    sockets.forEach(socket => socket.destroy());
  }
});

test('wait ends with nothing after the seconds it is given', async () => {
  const { ok, grilling } = await begin();
  assert.equal(await ok(['wait', grilling, '1']), null);
});

// Opens the board in a headless browser. It can take longer to start than a server
// with no page stays up, so another page holds it meanwhile.
async function openBrowser(profile, url) {
  const held = await openPage(url), user = await browse(headless, profile, url);
  await user.until(() => document.querySelector('#footer button'));
  held.close();
  return user;
}

// What the agent found as it compared what was stored with the repo, and the grilling it starts with it.
const brief = {
  same: [{ text: 'The money is returned on the carrier scan', where: 'src/refunds.js' }],
  changed: [{ text: 'The carrier is Nacex', now: 'There are two carriers', where: 'docs/adr/0004-two-carriers.md' }],
  unsaid: [{ text: 'The customer has no contract with the carrier' }],
};
const claims = { title: 'Lost parcels', language: 'en', axes: ['Speed', 'Risk'], writes: true, brief, questions: [{ ...lost, dependsOn: [] }] };

test('what a split-off question needs is stored with nothing of its thread, and its grilling starts from there', async () => {
  const agent = machine(), { root, ok, refused } = agent, git = repo(agent);
  const started = await ok(['start'], { ...withLost, writes: true }), { grilling } = started, page = await openPage(started.url), board = { ...agent, ...started, page };
  await settle(board, [{ question: 'when', option: 'B' }], { terms: [writtenRefund], adrs: [scan] }, []);
  git('commit', '-q', '--allow-empty', '-m', 'later');
  const commit = git('rev-parse', 'HEAD');
  await settle(board, [{ question: 'lost', split: true }], { splits: [{ ...apart, terms: ['refund'], adrs: ['scan'] }], replies: [askMails, { question: 'lost', text: 'A secret of the thread' }] }, [{ id: randomUUID(), question: 'lost', text: 'Something said in passing' }]);

  const there = join(root, 'worktree'), name = `${grilling}/q3`, stored = await ok(['show', name], undefined, there);
  assert.deepEqual([stored.from, stored.grilling, stored.why, stored.commit, stored.writes, stored.language], [{ grilling, title: returns.title }, null, apart.why, commit, true, 'en']);
  assert.deepEqual([stored.question.title, stored.question.options.length, stored.along.map(q => q.title)], [lost.title, 2, [claim.title]]);
  assert.deepEqual(stored.decisions, [{ question: 'when', number: 1, title: when.title, answer: 'On the carrier scan', reason: apart.decisions[0].reason, discarded: [{ title: 'On inspection', whyNot: 'On inspection costs more.' }] }]);
  assert.deepEqual(stored.discarded, apart.discarded);
  assert.deepEqual([stored.terms, stored.adrs], [[{ name: 'Refund', definition: refund.definition, avoid: refund.avoid, file: 'GLOSSARY.md' }], [{ title: scan.title, text: scan.text, state: 'proposed', file: null }]]);
  assert.doesNotMatch(JSON.stringify(stored), /in passing|secret/);
  for (const bad of ['q1', 'q4', 'q9']) assert.match(await refused(['show', `${grilling}/${bad}`]), new RegExp(bad));
  assert.match(await refused(['wait', name]), /no grilling/);

  const other = await ok(['start'], { ...claims, split: stored.split }, there), otherPage = await openPage(other.url);
  assert.deepEqual([otherPage.board.brief, otherPage.board.origin], [brief, { grilling, title: returns.title, question: lost.title, why: apart.why }]);
  // The first one knows, and there is only one for each.
  await page.until(() => page.question('lost').split.grilling === other.grilling);
  assert.equal((await ok(['show', name])).grilling, other.grilling);
  assert.match(await refused(['start'], { ...claims, split: stored.split }), new RegExp(`already.*"${other.grilling}"`));
  assert.deepEqual((await ok(['list'])).map(g => g.grilling).sort(), [grilling, other.grilling].sort());
  // What didn't go with it in time has to go on its own.
  assert.deepEqual(page.question('mails').joins, []);
  assert.equal((await page.send([{ question: 'mails', split: true, with: 'lost' }])).status, 409);
});

test('the new grilling never starts in a session that took part in the first one', async () => {
  const board = await begin(withLost), { ok, refused, env, grilling, page } = board, name = `${grilling}/q3`;
  env.CLAUDE_CODE_SESSION_ID = 'first';
  await splitLost(board);
  env.CLAUDE_CODE_SESSION_ID = 'second';
  await ok(['wait', grilling, '1']);
  for (const id of ['first', 'second']) {
    env.CLAUDE_CODE_SESSION_ID = id;
    assert.match(await refused(['show', name]), /another session/);
    assert.match(await refused(['start'], { ...claims, writes: undefined, split: { question: name } }), /another session/);
  }
  assert.equal((await ok(['list'])).length, 2);
  // The one that does isn't an agent of the first grilling.
  page.close();
  await until(async () => !(await listening(board.url)), 'the server to stop');
  env.CLAUDE_CODE_SESSION_ID = 'third';
  await ok(['start'], { ...claims, writes: undefined, split: (await ok(['show', name])).split });
  const back = await openPage(board.url);
  assert.deepEqual([back.board.connected, back.question('lost').split.grilling], [false, 'lost-parcels']);
});

test('what changed in the first grilling since the split comes with what was stored', async () => {
  const board = await begin(withLost), { ok, grilling } = board;
  await settle(board, [{ question: 'claim', split: true }], { splits: [{ question: 'claim', why: 'It is for another team.' }] });
  const pending = async () => (await ok(['show', `${grilling}/q4`])).pending;
  assert.deepEqual(await pending(), [{ question: 'when', number: 1, title: when.title, state: 'open' }, { question: 'lost', number: 3, title: lost.title, state: 'foreseen' }]);
  await settle(board, [{ question: 'when', option: 'B' }]);
  await settle(board, [{ question: 'lost', split: true }], { splits: [apart], replies: [askMails] });
  assert.deepEqual((await pending())[0], { question: 'when', number: 1, title: when.title, state: 'decided', answer: 'On the carrier scan' });

  const now = async () => (await ok(['show', `${grilling}/q3`])).decisions[0].now;
  assert.equal(await now(), undefined);
  await settle(board, [{ question: 'when', reopen: true }]);
  assert.deepEqual(await now(), { state: 'open' });
  await settle(board, [{ question: 'when', option: 'A' }]);
  assert.deepEqual(await now(), { state: 'decided', answer: 'On inspection' });
});

test('a grilling that was split off starts with what was compared, and no other does', async () => {
  const board = await begin(withLost), { ok, refused, grilling } = board, name = `${grilling}/q3`, start = given => refused(['start'], { ...claims, writes: undefined, split: { question: name }, ...given });
  assert.match(await start(), /q3/);
  await splitLost(board);
  for (const [wrong, message] of [
    [undefined, /"brief"/], [{ ...brief, same: undefined }, /"same"/], [{ ...brief, same: [{ text: 'One' }] }, /"same".*where/], [{ ...brief, changed: [{ text: 'One', where: 'x' }] }, /"changed".*now/],
    [{ ...brief, unsaid: [{ text: ' ' }] }, /"unsaid".*text/], [{ ...brief, other: [] }, /other/],
  ]) assert.match(await start({ brief: wrong }), message);
  assert.match(await start({ split: { question: 'nope/q3' } }), /no grilling/);
  assert.match(await start({ split: name }), /"split".*show/);
  assert.match(await refused(['start'], { ...claims, writes: undefined }), /"brief".*"split"/);
  // Nothing is left of the ones that didn't start.
  assert.deepEqual((await ok(['list'])).map(g => g.grilling), [grilling, name]);
});

test('list gives the split-off questions with no grilling yet, even once the first one is finished', async () => {
  const board = await begin(withLost), { ok, grilling } = board;
  await splitLost(board);
  const { send } = await finish(board);
  // Finishing says what stays out, for the spec to say so too.
  assert.deepEqual(send.splitOff, [{ question: 'lost', number: 3, title: lost.title }, { question: 'claim', number: 4, title: claim.title }]);
  const [only, ...rest] = await ok(['list']);
  assert.deepEqual([only.grilling, only.title, only.splitFrom, rest], [`${grilling}/q3`, lost.title, grilling, []]);
  await ok(['start'], { ...claims, writes: undefined, split: (await ok(['show', only.grilling])).split });
  assert.deepEqual((await ok(['list'])).map(g => g.grilling), ['lost-parcels']);
});

test('a foreseen question that the user takes to a grilling of its own is not dropped meanwhile', async () => {
  const board = await begin(withLost), { ok, refused, grilling, page } = board;
  await page.send([{ question: 'when', option: 'B' }]);
  const { send } = await ok(['wait', grilling]);
  await page.prepare({ answers: { claim: { split: true } } });
  assert.match(await refused(['publish', grilling], { send, drop: ['claim'] }), /"claim" can't be dropped.*user/);
  await page.send([{ question: 'claim', split: true }]);
  assert.match(await refused(['publish', grilling], { send, drop: ['claim'] }), /"claim" can't be dropped.*read that send first/);
  await ok(['publish', grilling], { send });
  assert.deepEqual((await ok(['wait', grilling])).splits.map(s => s.question), ['claim']);
});

test('split off in the same send, a question goes with the one it depends on', async () => {
  const board = await begin({ ...withLost, questions: [...withLost.questions, { id: 'form', title: 'Which form?', dependsOn: ['claim'] }] }), { ok, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }]);
  const { send } = await settle(board, [{ question: 'claim', split: true }, { question: 'lost', split: true }], { splits: [apart], replies: [askMails] });
  assert.deepEqual(send.splits.map(s => [s.question, s.with]), [['claim', 'lost'], ['lost', undefined]]);
  await page.until(() => page.question('form').state === 'split');
  assert.deepEqual(['claim', 'form'].map(id => page.question(id).split.with), ['lost', 'lost']);
  // One that goes on its own says which ones it depends on that aren't in the first grilling either.
  await settle(board, [{ question: 'mails', split: true }], { splits: [{ ...apart, question: 'mails' }] });
  assert.deepEqual((await ok(['show', `${grilling}/q5`])).pending.map(q => [q.question, q.state]), [['who', 'open'], ['lost', 'split']]);
});

test('what the user is answering does not go with a question that is split off', async () => {
  const guests = { id: 'guests', title: 'What about guests?', ...choice('A', 'Not yet'), dependsOn: ['lost'] };
  const board = await begin({ ...returns, questions: [when, lost, guests] }), { ok, grilling, page } = board;
  for (const answer of [{ question: 'when', option: 'B' }, { question: 'lost', option: 'A' }, { question: 'lost', reopen: true }]) await settle(board, [answer]);
  await page.send([{ question: 'lost', split: true }]);
  const { send, splits } = await ok(['wait', grilling]), drafts = { ...nothing, answers: { guests: { text: 'Only with the em' } } };
  assert.deepEqual(splits[0].along.map(q => q.question), ['guests']);
  await page.prepare(drafts);
  await ok(['publish', grilling], { send, splits: [apart] });
  await page.until(() => page.question('lost').state === 'split');
  assert.deepEqual([page.question('guests').state, await page.prepared()], ['open', drafts]);
});

test('a question already asked can stay without the one split off, and changes nothing else', async () => {
  const guests = { id: 'guests', title: 'What about guests?', ...choice('A', 'Not yet'), dependsOn: ['lost', 'who'] };
  const board = await begin({ ...returns, questions: [when, who, lost, guests] }), { ok, refused, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }, { question: 'who', option: 'A' }]);
  for (const answer of [{ question: 'lost', option: 'A' }, { question: 'lost', reopen: true }]) await settle(board, [answer]);
  await settle(board, [{ question: 'lost', split: true }], { splits: [apart], replies: [{ question: 'guests', text: 'Does it go too?' }] });
  for (const given of [{ dependsOn: ['who'], title: 'Another' }, { dependsOn: [] }]) assert.match(await refused(['publish', grilling], { questions: [{ id: 'guests', ...given }] }), /already asked/);
  await ok(['publish', grilling], { questions: [{ id: 'guests', dependsOn: ['who'] }] });
  await page.until(() => page.question('guests').dependsOn.length === 1);
  assert.deepEqual([page.question('guests').state, page.question('guests').title], ['open', guests.title]);
});

test('the new grilling does not start from something that changed after it was read', async () => {
  const board = await begin(withLost), { ok, refused, grilling } = board, name = `${grilling}/q3`, start = { ...claims, writes: undefined };
  await splitLost(board);
  const { split } = await ok(['show', name]);
  await settle(board, [{ question: 'mails', split: true, with: 'lost' }], { splits: [apart] });
  assert.match(await refused(['start'], { ...start, split }), /changed since you read it.*show/);
  assert.match(await refused(['start'], { ...start, split: { question: name } }), /changed since you read it/);
  const again = await ok(['show', name]);
  assert.deepEqual(again.along.map(q => q.title), [claim.title, notice.title]);
  await ok(['start'], { ...start, split: again.split });
});

// A short pass over the page itself, as the user sees it.
test('in a browser, the user answers, sends and types while the agent works', { skip: noBrowser }, async t => {
  const { root, ok } = machine(), { grilling, url } = await ok(['start'], returns);
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  const focus = key => user.read(k => document.querySelector(`[data-key="${k}"]`).focus(), key);
  const focused = () => user.read(() => document.activeElement.dataset.key);
  const stateIn = id => user.read(key => document.querySelector(`[data-key="${key}"] [role=img]`)?.getAttribute('aria-label'), id);

  await shows('#status', 'Waiting for your answers');
  await user.click('[data-option=B]');
  await user.click('#footer .main');
  await user.until(() => !document.querySelector('#own'));
  assert.equal(await focused(), 'send');
  await focus('next');
  const first = await ok(['wait', grilling]);
  assert.deepEqual(first.answers.map(a => [a.question, a.option]), [['when', 'B']]);
  await shows('#status', 'The agent is working');
  assert.match(await text('#clock'), /^0:0\d$/);
  await user.until(() => document.querySelector('#clock').textContent >= '0:02');
  assert.equal(await focused(), 'next');
  await ok(['report', grilling], 'Looking for who pays the carrier');
  await shows('#agent', 'Looking for who pays the carrier');
  assert.match(await stateIn('when'), /agent is on it/);
  assert.equal(await user.read(() => document.querySelector('#own')), null);

  // An update arrives in the middle of a text, even of an accented letter.
  await user.click('[data-key=who]');
  await focus('edit-axes');
  await ok(['publish', grilling], { questions: [{ id: 'limit', title: 'Is there a limit?', dependsOn: ['who'] }] });
  await shows('main', 'Is there a limit?');
  assert.equal(await focused(), 'edit-axes');
  await user.click('#own');
  await user.type('Anyone with email');
  await user.press('ArrowLeft', 5);
  await user.compose('´');
  await ok(['publish', grilling], { questions: [{ id: 'guests', title: 'What about guests?', dependsOn: ['who'] }] });
  await shows('#list', 'What about guests?');
  await shows('main', 'What about guests?');
  await user.type('é');
  await user.type('l ');
  assert.deepEqual(await user.read(() => [document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart]), ['own', 'Anyone with él email', 15]);

  // What is sent meanwhile waits, and can't be edited, not even on its way to the server.
  await user.read(() => { const { fetch } = window; window.fetch = async (...request) => { await new Promise(go => setTimeout(go, 1000)); return fetch(...request); }; });
  await user.click('#footer .main');
  await user.click('#own');
  await user.type(' and a phone');
  await user.click('[data-option=A]');
  assert.equal(await user.read(() => document.querySelector('#own').value), 'Anyone with él email');
  await user.until(() => !document.querySelector('#own'));
  assert.match(await stateIn('who'), /^Queued/);
  assert.match(await text('#actions'), /Queued/);
  assert.equal(await user.read(() => [...document.querySelectorAll('.option')].every(option => option.disabled)), true);
  assert.match(await text('#agent'), /Looking for who pays the carrier/);

  await ok(['publish', grilling], { send: first.send });
  const second = await ok(['wait', grilling]);
  assert.deepEqual(second.answers.map(a => a.answer), ['Anyone with él email']);
  await ok(['publish', grilling], { send: second.send, drop: ['guests', 'limit'] });
  await shows('#status', 'Waiting for your answers');
  assert.equal(await stateIn('who'), 'Decided');
  assert.equal(await text('#clock'), '');
});

test('in a browser, what was prepared is still there after closing the tab, after resuming, and with the board open twice', { skip: noBrowser }, async t => {
  const { root, ok } = machine(), { grilling, url } = await ok(['start'], returns);
  const visit = async (profile, address) => {
    const user = await openBrowser(join(root, profile), address);
    t.after(() => user.close());
    return user;
  };
  const ready = (user, n) => user.until(n => document.querySelector('#footer')?.textContent.includes(`Ready to send: ${n}`), n);
  const own = user => user.read(() => document.querySelector('#own').value);
  const kept = text => until(async () => (await draftsAt(url))?.answers.who?.text === text, `the server to keep "${text}"`);

  const user = await visit('profile', url), other = await visit('other', url);
  await other.until(() => document.querySelector('[data-option=A]'));
  await user.click('[data-option=B]');
  await user.click('[data-key=who]');
  await user.click('#own');
  await user.type('Anyone');
  await ready(user, 2);
  await kept('Anyone');

  // Another browser, open since before, changes one answer and leaves the other alone.
  await other.click('[data-option=A]');
  await until(async () => (await draftsAt(url)).answers.when.option === 'A', 'the server to keep the other answer');
  await kept('Anyone');
  await other.click('#comment');
  await other.type('From the other');
  await until(async () => (await draftsAt(url)).comments.when, 'the server to keep the comment');
  await other.close();
  await user.click('[data-key=when]');
  await user.click('#comment');
  await user.type('From this one');
  await until(async () => Object.keys((await draftsAt(url)).comments.when).length === 2, 'the server to keep both comments');
  await user.click('[data-key=who]');
  await user.click('#own');

  // What the server didn't get is in the browser, and gets to the server later.
  await user.read(() => { window.fetch = () => Promise.reject(new TypeError()); });
  await user.type(' with the email');
  await user.click('#comment');
  await user.type('And guests?');
  await user.click('[data-key=add]');
  await user.type('And if th');
  await user.read(() => { window.old = true; setTimeout(() => location.reload()); });
  await user.until(() => !window.old && document.querySelector('#own'));
  await ready(user, 6);
  assert.equal(await user.read(() => document.querySelector('[data-option=A]').getAttribute('aria-pressed')), 'true');
  await user.click('[data-key=who]');
  assert.equal(await own(user), 'Anyone with the email');
  assert.deepEqual(await user.read(() => [document.querySelector('.pending p').textContent, document.querySelector('#comment').value]), ['And guests?', 'And if th']);
  await kept('Anyone with the email');
  await until(async () => Object.keys((await draftsAt(url)).comments.who ?? {}).length === 2, 'the server to keep the comments');

  // Two tabs show the same, so neither writes an old text over the other's. A frame is as good as a tab.
  await user.read(() => document.body.append(Object.assign(document.createElement('iframe'), { src: '/' })));
  const inTab = selector => user.until(s => { const found = document.querySelector('iframe').contentDocument?.querySelector(s); found?.click(); return Boolean(found); }, selector);
  await inTab('[data-key=who]');
  await inTab('[data-option=A]');
  await user.until(() => document.querySelector('[data-option=A]').getAttribute('aria-pressed') === 'true');
  assert.equal(await own(user), 'Anyone with the email');
  await until(async () => (await draftsAt(url)).answers.who.option === 'A', 'the server to keep the option');
  assert.deepEqual((await draftsAt(url)).answers.who, { option: 'A', text: 'Anyone with the email' });
  await user.close();

  // Resumed in a browser that never saw the board.
  await until(async () => !(await listening(url)), 'the server to stop');
  const back = await visit('new', (await ok(['open', grilling])).url);
  await ready(back, 6);
  assert.deepEqual(await back.read(() => [document.querySelector('.pending p').textContent, document.querySelector('#comment').value]), ['From the other', 'From this one']);
  await back.click('#footer .main');
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.answers.map(a => [a.question, a.option, a.text]), [['when', 'A', undefined], ['who', 'A', 'Anyone with the email']]);
  assert.deepEqual(send.comments.map(c => [c.question, c.text]), [['when', 'From the other'], ['when', 'From this one'], ['who', 'And guests?'], ['who', 'And if th']]);
  // What was sent is no longer prepared.
  await until(async () => { const { answers, comments } = await draftsAt(url); return !Object.keys({ ...answers, ...comments }).length; }, 'the server to forget what was sent');
});

test('in a browser, the user discusses a question in its thread, sends it alone and sees the drawing they asked for', { skip: noBrowser }, async t => {
  const { root, ok } = machine(), { grilling, url } = await ok(['start'], returns);
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  const box = () => user.read(() => [document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart]);
  const pending = () => user.read(() => [...document.querySelectorAll('#thread .pending p')].map(p => p.textContent));
  const markOf = id => user.read(key => document.querySelector(`[data-key="${key}"] [role=img]`)?.getAttribute('aria-label'), id);

  // Several comments, one of them taken away, and one still in the box.
  await shows('#thread', 'Commenting never decides');
  await user.click('[data-option=A]');
  await user.click('#comment');
  for (const comment of ['Why B?', 'Not this one', '<b>And</b> if it breaks?']) {
    await user.type(comment);
    await user.click('[data-key=add]');
    assert.deepEqual(await box(), ['comment', '', 0]);
  }
  await user.click('.pending:nth-child(2) button');
  assert.deepEqual(await pending(), ['Why B?', '<b>And</b> if it breaks?']);
  await user.type('Who pays?');
  await user.click('[data-key=who]');
  assert.deepEqual([await pending(), await user.read(() => document.querySelector('#comment').value), await markOf('when')], [[], '', 'Answered, not sent']);
  await user.click('#comment');
  await user.type('Is it only for accounts?');
  assert.match(await markOf('who'), /^Commented, not sent/);
  await shows('#footer', 'Ready to send: 5');
  await user.click('[data-key=review]');
  await shows('#review', 'Comment on Q2 Who can ask for a return?');
  await user.click('[data-key=review]');

  // Only that thread goes, not even with the answer to the same question.
  await user.click('[data-key=when]');
  assert.equal(await user.read(() => document.querySelector('#comment').value), 'Who pays?');
  await user.click('[data-key=send-only]');
  await shows('#footer', 'Ready to send: 2');
  const first = await ok(['wait', grilling]);
  assert.deepEqual([first.answers, first.comments.map(c => c.text)], [[], ['Why B?', '<b>And</b> if it breaks?', 'Who pays?']]);
  assert.deepEqual([await pending(), await user.read(() => document.querySelector('#comment').value), await user.read(() => document.querySelector('[data-option=A]').ariaPressed)], [[], '', 'true']);
  await user.until(() => document.querySelector('[data-key=when] [role=img]').ariaLabel.startsWith('The agent is on it'));

  // The reply comes while the user types in another thread, and is marked until they go there.
  await user.click('[data-key=who]');
  await user.click('#comment');
  await user.press('ArrowLeft', 2);
  const at = await box();
  await ok(['publish', grilling], { send: first.send, replies: [{ question: 'when', text: 'The carrier pays. Shall I draw it?' }] });
  await user.until(() => [...document.querySelectorAll('[data-key=when] [role=img]')].some(mark => mark.ariaLabel === 'New reply from the agent'));
  assert.deepEqual(await box(), at);
  await user.click('[data-key=when]');
  await shows('#thread', 'Shall I draw it?');
  assert.deepEqual(await user.read(() => [...document.querySelectorAll('#thread .message')].map(m => m.textContent)), ['YouWhy B?', 'You<b>And</b> if it breaks?', 'YouWho pays?', 'AgentNewThe carrier pays. Shall I draw it?']);
  await user.until(() => document.querySelector('[data-key=when] .i-replied')?.ariaLabel === 'The agent has replied');
  assert.equal(await markOf('when'), 'Answered, not sent');
  assert.equal((await ok(['show', grilling])).questions[0].newReply, false);

  // A drawing is only an image: nothing in it acts on the board.
  await user.click('[data-key=draw]');
  assert.deepEqual(await pending(), ['Sketch it for me']);
  await user.click('[data-key=send-only]');
  const second = await ok(['wait', grilling]);
  assert.deepEqual(second.comments.map(c => c.text), ['Sketch it for me']);
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" onload="top.acted = true"><script>top.acted = true</script><rect width="200" height="100"/></svg>';
  await ok(['publish', grilling], { send: second.send, replies: [{ question: 'when', text: 'Here it is:', drawing }, { question: 'who', text: 'Broken:', drawing: drawing.replace('<rect', '<rect <') }] });
  const drawn = selector => user.until(s => { const image = document.querySelector(s); return image?.complete && image.naturalWidth > 0 && [image.offsetWidth > 250, Math.round(image.offsetWidth / image.offsetHeight)]; }, selector);
  assert.deepEqual(await drawn('#thread img'), [true, 2]);
  await user.click('.drawing');
  assert.deepEqual(await drawn('dialog[open] img'), [true, 2]);
  await user.click('#drawing .link');
  assert.equal(await user.read(() => window.acted), undefined);
  await user.click('[data-key=who]');
  await shows('#thread', "The drawing can't be shown");
  await user.until(() => document.querySelector('[data-key=who] [role=img]').ariaLabel === 'Commented, not sent');

  // The question is decided while the user writes in its thread, which stays on screen.
  await user.click('[data-key=when]');
  await user.click('#footer .main');
  const third = await ok(['wait', grilling]);
  assert.deepEqual([third.answers.map(a => a.option), third.comments.map(c => c.text)], [['A'], ['Is it only for accounts?']]);
  await user.click('#comment');
  await user.type('One more');
  await ok(['publish', grilling], { send: third.send, replies: [{ question: 'who', text: 'No' }] });
  await user.until(() => document.querySelector('.option[aria-pressed=true] .i-decided'));
  assert.deepEqual(await box(), ['comment', 'One more', 8]);
  assert.match(await text('.number'), /^Q1/);
});

test('in a browser, the user defers a question, and reopens a decision seeing what depends on it', { skip: noBrowser }, async t => {
  const { root, ok } = machine(), { grilling, url } = await ok(['start'], returns);
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  const marked = (id, mark) => user.until((key, m) => document.querySelector(`[data-key="${key}"] [role=img]`)?.ariaLabel === m, id, mark);
  const sees = selector => user.read(s => Boolean(document.querySelector(s)?.checkVisibility()), selector);
  async function handle(published = {}) {
    await user.click('#footer .main');
    const send = await ok(['wait', grilling]);
    await ok(['publish', grilling], { send: send.send, ...published });
    return send;
  }

  // Deferring takes the place of the answer, and an answer that of deferring.
  await user.click('#own');
  await user.type('On Mondays');
  await user.click('[data-key=move]');
  assert.equal(await user.read(() => document.querySelector('#own').value), '');
  assert.equal(await user.read(() => document.activeElement.dataset.key), 'undo-move');
  await marked('when', 'To be deferred');
  await shows('#next', 'To be deferred');
  await user.click('[data-option=A]');
  await marked('when', 'Answered, not sent');
  await user.click('[data-key=move]');
  assert.equal(await user.read(() => document.querySelector('[data-option=A]').ariaPressed), 'false');
  await shows('#footer', 'Ready to send: 1');
  await user.click('[data-key=review]');
  await shows('#review', 'To be deferred');
  await user.click('[data-key=review]');
  assert.deepEqual((await handle()).defers.map(d => d.question), ['when']);
  // The next one takes its place.
  await shows('.number', 'Q2');
  await marked('when', 'Deferred');
  await user.click('[data-key=when]');
  await shows('#answers', 'Deferred');
  assert.deepEqual([await sees('#own'), await sees('#affects'), await text('[data-key=move]')], [false, false, 'Reopen']);
  await user.click('[data-key=move]');
  await marked('when', 'To be reopened');
  assert.deepEqual((await handle()).reopens.map(r => r.question), ['when']);
  await user.until(() => document.querySelector('#own'));

  // Two decisions, the second after the first.
  for (const id of ['when', 'lost']) {
    await user.click(`[data-key=${id}]`);
    await user.click('[data-option=A]:enabled');
    await handle();
    await marked(id, 'Decided');
  }
  await user.click('[data-key=when]');
  assert.equal(await sees('#affects'), false);
  await user.click('[data-key=move]');
  await shows('#affects', 'Q3 Who claims a lost parcel?: The team');
  await user.click('[data-key=undo-move]');
  assert.equal(await sees('#affects'), false);
  await shows('#footer', 'Unanswered: 1');
  await user.click('[data-key=move]');
  await user.click('#footer .main');
  const { send } = await ok(['wait', grilling]);
  await shows('#actions', 'To be reopened');
  assert.deepEqual([await sees('[data-key=move]'), await sees('#affects')], [false, true]);
  await ok(['publish', grilling], { send, replies: [{ question: 'when', text: 'Q3 only fits with A.' }] });

  // It can be answered again, and goes on saying what hangs on it and what it was.
  await user.until(() => document.querySelector('#own'));
  await shows('#answers', 'Before, you decided: On inspection');
  await shows('#affects', 'Who claims a lost parcel?');
  await shows('#thread', 'Q3 only fits with A.');
  await user.click('#affects .link');
  await shows('.number', 'Q3');
  await shows('.origin', 'Q1 When is the money returned?: not decided');
});

test('in a browser, the user reviews the decisions, corrects a term and approves an ADR', { skip: noBrowser }, async t => {
  const agent = machine(), { root, ok } = agent;
  repo(agent);
  const { grilling, url } = await ok(['start'], { ...inRepo, questions: [...returns.questions, name] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const texts = selector => user.read(s => [...document.querySelectorAll(s)].map(e => e.textContent), selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  const sees = selector => user.read(s => Boolean(document.querySelector(s)?.checkVisibility({ visibilityProperty: true })), selector);
  const focused = () => user.read(() => document.activeElement.dataset.key);

  await shows('#to-decisions', 'Decisions');
  await user.click('#to-decisions');
  await shows('#decisions', 'Nothing is decided yet');
  await user.click('[data-key=back]');
  assert.equal(await sees('#decisions'), false);
  for (const id of ['when', 'who', 'name']) {
    await user.click(`[data-key=${id}]`);
    await user.click('[data-option=B]');
  }
  await user.click('#footer .main');
  const first = await ok(['wait', grilling]);
  await ok(['publish', grilling], { send: first.send, terms: [writtenRefund], adrs: [scan, { ...scan, id: 'names', title: 'One <b>name</b>', from: ['name', 'who'] }], replies: [{ question: 'who', text: 'Noted' }] });

  // Cards by topic, with each decision a way to its question.
  await user.until(() => document.querySelector('#to-decisions [role=img]')?.ariaLabel === 'An ADR waits for your answer');
  await user.click('#to-decisions');
  assert.deepEqual([await sees('#decisions'), await sees('main'), await sees('aside'), await sees('#list')], [true, false, false, true]);
  // They take the place of both, up to the edge of the page.
  assert.equal(await user.read(() => Math.round(document.querySelector('#decisions').getBoundingClientRect().right) === innerWidth), true);
  assert.deepEqual(await texts('.topic h3'), ['Money2', 'Screens1']);
  assert.deepEqual(await texts('.topic:first-child .decision'), ['Q1 When is the money returned?On the carrier scan', 'Q2 Who can ask for a return?Only accounts']);
  await shows('#decisions', 'written in the repo');
  await user.click('[data-key=decision-who]');
  await shows('.number', 'Q2');
  assert.deepEqual([await sees('#decisions'), await sees('main')], [false, true]);

  // A term is corrected in its own words, and one left as it was isn't a correction.
  await user.click('#to-decisions');
  await user.click('[data-key=correct-refund]');
  assert.deepEqual(await user.read(() => [...document.querySelectorAll('#term input, #term textarea')].map(e => e.value)), [refund.name, refund.definition, 'Payback, Return']);
  await user.click('#term .main');
  await shows('#footer', 'Unanswered: 1');
  assert.equal(await sees('[data-key=review]'), false);
  await user.click('[data-key=correct-refund]');
  await user.read(() => document.querySelector('#term input').select());
  await user.type('Money <i>back</i>');
  // An update in the middle of it changes nothing of what they write.
  await ok(['publish', grilling], { questions: [{ id: 'guests', title: 'What about guests?', dependsOn: ['lost'] }] });
  await shows('#list', 'What about guests?');
  await user.click('#term .main');
  await shows('#footer', 'Ready to send: 1');
  await shows('.term', 'Money <i>back</i>');
  await shows('.term', 'Corrected, not sent');

  // The ADR that is approved shows its text, and either answer can be undone.
  assert.deepEqual(await texts('.adr h4'), [scan.title, 'One <b>name</b>']);
  await shows('.adr', scan.text);
  await shows('.adr', scan.why);
  await user.click('[data-key=discard-scan]');
  await shows('.adr', 'To be discarded');
  await user.click('[data-key=undo-scan]');
  await user.click('[data-key=approve-scan]');
  await shows('.adr', 'To be approved');
  await user.click('[data-key=discard-names]');
  await shows('#footer', 'Ready to send: 3');
  await user.click('[data-key=review]');
  await shows('#review', scan.title);
  await shows('#review', 'Money <i>back</i>');
  await user.press('Escape');
  assert.deepEqual([await sees('#review'), await sees('#decisions')], [false, true]);

  // What is prepared is still there when the page opens again.
  await until(async () => Object.keys((await draftsAt(url)).adrs).length === 2, 'the server to keep what is prepared');
  await user.read(() => { window.old = true; setTimeout(() => location.reload()); });
  await user.until(() => !window.old && document.querySelector('#footer')?.textContent.includes('Ready to send: 3'));
  await user.click('#to-decisions');
  await user.click('#footer .main');
  const second = await ok(['wait', grilling]);
  assert.deepEqual([second.corrections.map(c => [c.term, c.name, c.avoid]), second.approves.map(a => a.adr), second.discards.map(a => a.adr)], [[['refund', 'Money <i>back</i>', refund.avoid]], ['scan'], ['names']]);
  await user.until(() => document.querySelector('.term [role=img]')?.ariaLabel === 'The agent is on it');
  assert.deepEqual([await sees('[data-key=correct-refund]'), await sees('[data-key=undo-scan]')], [false, false]);
  await ok(['publish', grilling], { send: second.send, terms: [{ id: 'refund', file: 'GLOSSARY.md' }], adrs: [{ id: 'scan', file: 'docs/adr/0001-scan.md' }] });
  await shows('#decisions', 'docs/adr/0001-scan.md');
  await shows('.term', 'GLOSSARY.md');
  await shows('#footer', 'Unanswered: 1');
  assert.deepEqual([await sees('[data-key=approve-scan]'), await sees('[data-key=approve-names]'), await sees('#to-decisions [role=img]')], [false, true, false]);

  // With its question in the air, an ADR can't be approved.
  await user.click('[data-key=decision-name]');
  await user.click('[data-key=move]');
  await user.click('#footer .main');
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await user.click('#to-decisions');
  await shows('#decisions', 'Still to decide first:');
  assert.equal(await sees('[data-key=approve-names]'), false);

  // A reply isn't read while the decisions are over its thread.
  await user.click('[data-key=decision-who]');
  await user.click('#to-decisions');
  await ok(['publish', grilling], { replies: [{ question: 'who', text: 'One more thing' }] });
  const marks = (...labels) => user.until(wanted => [...document.querySelectorAll('[data-key=who] [role=img]')].map(mark => mark.ariaLabel).join() === wanted, labels.join());
  await marks('Decided', 'New reply from the agent');
  await user.press('Escape');
  await marks('Decided', 'The agent has replied');
  assert.equal(await focused(), 'decisions');
});

test('in a browser, the user asks for a prototype, switches variants, asks for changes beside it and accepts one', { skip: noBrowser }, async t => {
  const agent = machine(), { root, ok } = agent;
  const { grilling, url } = await ok(['start'], { ...withForm, prototypes: [{ question: 'form', propose: 'You can only judge it by filling it in.' }] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  const sees = selector => user.read(s => Boolean(document.querySelector(s)?.checkVisibility({ visibilityProperty: true })), selector);
  const pending = () => user.read(() => [...document.querySelectorAll('#thread .pending')].map(p => p.textContent));
  const aims = () => user.read(() => [...document.querySelectorAll('#about button')].map(b => [b.textContent, b.ariaPressed]).filter(([, pressed]) => pressed === 'true').map(([name]) => name));

  // It is agreed to like an answer, and can be taken back.
  await shows('#proto', 'You can only judge it by filling it in.');
  assert.equal(await sees('#about button'), false);
  await user.click('[data-key=build]');
  await shows('#footer', 'Ready to send: 1');
  await user.click('[data-key=undo-build]');
  await shows('#footer', 'Unanswered: 2');
  await user.click('[data-key=build]');
  await user.click('[data-key=in-page]');
  assert.equal((await until(async () => (await draftsAt(url)).answers.form?.inPage !== undefined && draftsAt(url), 'the server to keep it')).answers.form.inPage, true);
  await user.click('[data-key=in-page]');
  await user.click('#footer .main');
  const first = await ok(['wait', grilling]);
  assert.deepEqual(first.prototypes.map(p => [p.question, p.build, p.inPage]), [['form', true, undefined]]);
  await shows('#proto', 'The agent is building the prototype');
  assert.equal(await eyes(user).spins('#proto .building'), true);
  await user.click('[data-key=when]');
  await user.click('[data-option=B]');
  await user.click('#footer .main');
  await user.until(() => document.querySelector('[data-key=when] [role=img]')?.ariaLabel.startsWith('Queued'));
  await user.click('[data-key=form]');

  // Its code says what it managed to do, to whoever listens. Nothing must reach the board or the outside.
  // The browser can open a connection before its policy stops what would go through it, so what counts is what arrives.
  let calls = 0;
  const outside = createServer(socket => socket.on('data', () => { calls++; }).on('error', () => {}));
  await new Promise(resolve => outside.listen(0, '127.0.0.1', resolve));
  t.after(() => outside.close());
  const away = `http://127.0.0.1:${outside.address().port}/`, file = join(root, 'acts.html');
  writeFileSync(file, `<!doctype html><title>Prototype</title><p>Return</p><script>(async () => {
    const tries = {
      board: () => parent.document.title, top: () => { top.location = '${away}top'; }, store: () => localStorage.length,
      sends: () => fetch('${url}sends', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"answers":[{"question":"form","option":"A"}]}' }),
      blind: () => fetch('${url}sends', { method: 'POST', mode: 'no-cors', body: '{}' }), record: () => fetch('${url}agent/record'), fetch: () => fetch('${away}fetch', { mode: 'no-cors' }),
      image: () => new Promise((yes, no) => Object.assign(new Image(), { onload: yes, onerror: no, src: '${away}image' })),
    };
    const did = [];
    for (const [name, attempt] of Object.entries(tries)) try { await attempt(); did.push(name); } catch {}
    window.open('${away}open');
    document.body.append(Object.assign(document.createElement('iframe'), { src: '${away}frame' }));
    const form = Object.assign(document.createElement('form'), { action: '${away}form' });
    document.body.append(form), form.submit();
    parent.postMessage({ did, variant: new URLSearchParams(location.search).get('variant') }, '*');
    if (location.search.endsWith('B')) setTimeout(() => { location = '${away}away?secret'; }, 200);
  })();</script>`);
  await user.read(() => { window.said = []; addEventListener('message', e => window.said.push(e.data)); });
  await ok(['publish', grilling], { send: first.send, prototypes: [{ question: 'form', file, variants, note: 'Both, with <b>one</b> order.' }] });
  await shows('#thread', 'Both, with <b>one</b> order.');
  await user.click('[data-key=see-prototype]');
  assert.deepEqual([await sees('#prototype iframe'), await sees('main'), await sees('aside')], [true, false, true]);
  assert.deepEqual(await user.until(() => window.said[0]), { did: [], variant: 'A' });
  assert.equal(await user.read(() => document.querySelector('#prototype iframe').offsetWidth > 500 && document.querySelector('#prototype iframe').offsetHeight > 500), true);
  await user.click('[data-key=variant-B]');
  assert.deepEqual(await user.until(() => window.said[1]), { did: [], variant: 'B' });
  await sleep(1000);
  assert.deepEqual([calls, await user.read(() => location.pathname)], [0, '/']);
  assert.equal((await ok(['show', grilling])).questions[0].sent, null);

  // Several changes, each on what the user says. What they write stays on its variant when they switch.
  const second = await ok(['wait', grilling]);
  assert.deepEqual(await aims(), ['B']);
  await user.click('#comment');
  await user.type('Bigger total');
  await user.click('[data-key=variant-A]');
  assert.deepEqual(await aims(), ['B']);
  await user.click('[data-key=add]');
  assert.deepEqual(await aims(), ['A']);
  await user.click('[data-key=about-all]');
  await user.click('#comment');
  await user.type('Less yellow');
  assert.deepEqual([await pending(), await aims()], [['v1 · BBigger total'], ['The whole prototype']]);
  // An update leaves alone the prototype and what they are writing.
  await user.read(() => { window.frame = document.querySelector('#prototype iframe'); });
  await ok(['publish', grilling], { send: second.send });
  await user.until(() => document.querySelector('[data-key=when] [role=img]')?.ariaLabel === 'Decided');
  assert.deepEqual(await user.read(() => [window.frame === document.querySelector('#prototype iframe') && window.frame.isConnected, document.activeElement.id, document.querySelector('#comment').value]), [true, 'comment', 'Less yellow']);
  await shows('#footer', 'Ready to send: 2');
  await user.click('[data-key=accept]');
  await shows('#prototype', 'To be accepted: One page');
  await user.click('[data-key=review]');
  await shows('#review', 'v1 · B');
  await user.press('Escape');
  await user.click('[data-key=send-only]');
  const third = await ok(['wait', grilling]);
  assert.deepEqual([third.answers, third.comments.map(c => [c.text, c.on])], [[], [['Bigger total', { version: 1, variant: 'B' }], ['Less yellow', { version: 1, variant: null }]]]);
  await shows('#prototype', 'The agent is on what you said of the prototype');
  assert.equal(await eyes(user).spins('#prototype .building'), true);

  // The new version takes its place, says what changed, and isn't the one that was to be accepted.
  await ok(['publish', grilling], { send: third.send, prototypes: [{ question: 'form', file: draw(agent, 'Second'), note: 'The total is bigger.', variants: [...variants, { key: 'C', title: 'A chat' }] }] });
  await user.until(() => document.querySelector('#prototype iframe').src.includes('/prototypes/1/2'));
  await shows('#thread', 'Prototype v2');
  await shows('#thread', 'The total is bigger.');
  await shows('#footer', 'Unanswered: 1');
  // What they say next is about the one on screen.
  await user.click('#comment');
  await user.type('Better');
  await user.click('[data-key=add]');
  assert.deepEqual([await pending(), await aims()], [['v2 · The whole prototypeBetter'], ['The whole prototype']]);
  await user.click('.pending button');
  await user.click('[data-key=discard-prototype]');
  await shows('#prototype', 'The prototype will be discarded');
  await user.click('#prototype [data-key=undo-discard-prototype]');
  await user.until(() => document.querySelector('[data-key=accept]'));
  await user.press('Escape');
  assert.deepEqual([await sees('#prototype'), await sees('main'), await aims()], [false, true, ['The question']]);
  await user.click('[data-key=see-prototype]');
  await user.click('[data-key=variant-C]');
  await user.click('[data-key=accept]');
  await user.click('#footer .main');
  const fourth = await ok(['wait', grilling]);
  assert.deepEqual(fourth.answers.map(a => [a.accept, a.version, a.answer]), [['C', 2, 'A chat']]);
  await ok(['publish', grilling], { send: fourth.send });
  await shows('#footer', 'Nothing left to answer');
  await user.click('[data-key=form]');
  await shows('#answers', 'A chat');
  // Decided, it can still be seen, and nothing in it can be changed.
  await user.click('[data-key=see-prototype]');
  assert.deepEqual([await sees('#prototype iframe'), await sees('[data-key=accept]'), await sees('[data-key=discard-prototype]')], [true, false, false]);
  assert.equal(await text('[data-key=variant-C][aria-pressed=true]'), 'C A chat');
  await user.click('#comment');
  await user.type('Does it work at night?');
  await user.click('[data-key=send-only]');
  const fifth = await ok(['wait', grilling]);
  await user.until(() => document.querySelector('#thread .message:last-child [role=img]')?.ariaLabel === 'The agent is on it');
  assert.equal(await sees('#prototype .building'), false);

  // Reopened with other options, a variant isn't taken for the option that has its key now.
  await user.click('[data-key=close-prototype]');
  await user.click('[data-key=move]');
  await user.click('#footer .main');
  await ok(['publish', grilling], { send: fifth.send, replies: [{ question: 'form', text: 'Yes' }] });
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send, questions: [{ id: 'form', ...choice('A', 'One page', 'Step by step', 'By phone') }] });
  await user.click('[data-option=C]:enabled');
  await user.until(() => document.querySelector('[data-option=C]').ariaPressed === 'true');
  await user.click('[data-key=see-prototype]');
  await user.click('[data-key=variant-C]');
  await user.click('[data-key=accept]');
  await shows('#proto', 'To be accepted: A chat');
  assert.equal(await user.read(() => document.querySelector('[data-option=C]').ariaPressed), 'false');
});

test('in a browser, the user sees that the agent or the server is gone, prepares meanwhile and loses nothing', { skip: noBrowser }, async t => {
  const { root, env, run, ok } = machine();
  // Once back, the server has to last until the page finds it.
  env.GRILL_BOARD_IDLE_SECONDS = '5';
  const { grilling, url } = await ok(['start'], { ...returns, questions: [...returns.questions, name] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  const warned = () => user.read(() => document.querySelector('#lost').checkVisibility());
  const gone = () => user.until(() => document.querySelector('#lost')?.checkVisibility());
  const back = () => user.until(() => document.querySelector('#lost')?.checkVisibility() === false);
  const stateIn = id => user.read(key => document.querySelector(`[data-key="${key}"] [role=img]`)?.getAttribute('aria-label'), id);
  const sendButton = () => user.read(() => { const { textContent, ariaDisabled } = document.querySelector('#footer .main'); return [textContent, ariaDisabled]; });

  // The agent goes while the user types.
  const waiting = await listen(run, grilling);
  await shows('#status', 'Waiting for your answers');
  assert.equal(await warned(), false);
  await user.click('[data-key=who]');
  await user.click('#own');
  await user.type('Anyone');
  await user.press('ArrowLeft', 3);
  waiting.kill();
  await gone();
  assert.deepEqual(await user.read(() => [document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart]), ['own', 'Anyone', 3]);
  assert.equal(await user.read(() => document.querySelector('#lost').offsetWidth === innerWidth), true);
  assert.match(await text('#lost [role=alert]'), /^No agent is connected/);
  assert.equal(await text('#status'), 'No agent is connected');
  assert.deepEqual(await sendButton(), ['No agent is connected', 'true']);
  await shows('#lost', 'Prepared and not sent: 1');
  assert.doesNotMatch(await text('#lost'), /Already sent/);
  assert.equal(await text('#lost code'), `/grill-board ${grilling}`);
  await user.read(() => { navigator.clipboard.writeText = async copied => { window.copied = copied; }; });
  await user.click('#lost button');
  await shows('#lost button', 'Copied');
  assert.equal(await user.read(() => window.copied), `/grill-board ${grilling}`);

  // Preparing goes on, and sending doesn't.
  await user.click('[data-key=when]');
  await user.click('[data-option=B]');
  await shows('#lost', 'Prepared and not sent: 2');
  await user.click('#footer .main');
  await sleep(300);
  assert.equal((await ok(['show', grilling])).questions.some(q => q.sent), false);

  // With an agent back, what was prepared waits for the user.
  const again = ok(['wait', grilling]);
  await back();
  assert.deepEqual(await sendButton(), ['Send all', 'false']);
  await user.click('#footer .main');
  const first = await again;
  assert.deepEqual(first.answers.map(a => a.answer), ['Anyone', 'On the carrier scan']);
  await shows('#status', 'The agent is working');
  await user.click('[data-key=name]');
  await user.click('[data-option=A]');

  // Now the server itself goes, halfway through a send.
  await stopServer(url);
  await gone();
  await shows('#lost', 'Already sent and saved: 2');
  await shows('#lost', 'Prepared and not sent: 1');
  assert.match(await stateIn('who'), /^Sent and saved/);
  assert.equal(await text('#clock'), '');
  await user.click('[data-option=B]');
  assert.deepEqual(await sendButton(), ['No agent is connected', 'true']);
  await user.click('[data-key=who]');
  assert.equal(await user.read(() => [...document.querySelectorAll('.option')].every(option => option.disabled)), true);

  assert.equal((await ok(['open', grilling])).url, url);
  await back();
  await until(async () => (await draftsAt(url)).answers.name?.option === 'B', 'the server to get what was prepared without it');
  assert.deepEqual(await ok(['wait', grilling]), first);
  await ok(['publish', grilling], { send: first.send });


  const last = ok(['wait', grilling]);
  await user.click('[data-key=lost]');
  await user.click('[data-option=A]:enabled');
  await shows('#footer', 'Ready to send: 2');
  await user.click('#footer .main');
  const { answers, send } = await last;
  assert.deepEqual(answers.map(a => [a.question, a.option]).sort(), [['lost', 'A'], ['name', 'B']]);
  await ok(['publish', grilling], { send });
  // With nothing left to decide, the agent is still needed to finish. Then it isn't missed.
  (await listen(run, grilling)).kill();
  await gone();
  const end = ok(['wait', grilling]);
  await back();
  await user.click('[data-key=to-end]');
  await user.click('[data-key=finish]');
  await ok(['publish', grilling], { send: (await end).send });
  await shows('#status', 'Grilling finished');
  await shows('#decisions', `/grill-board ${grilling}`);
  assert.equal(await warned(), false);
});

test('in a browser, the user pauses, turns an assumption into a question, finishes and goes on', { skip: noBrowser }, async t => {
  const agent = machine(), { root, ok } = agent;
  repo(agent);
  const { grilling, url } = await ok(['start'], { ...inRepo, questions: [{ ...when, importance: 'key', wouldChange: 'More fraud.' }, who, lost] });
  await ok(['publish', grilling], { assumptions: [{ ...abroad, text: 'Only <b>Spain</b>' }] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  const sees = selector => user.read(s => Boolean(document.querySelector(s)?.checkVisibility({ visibilityProperty: true })), selector);
  const off = key => user.read(k => document.querySelector(`[data-key=${k}]`).ariaDisabled, key);
  const buttons = () => user.read(() => [...document.querySelectorAll('#footer .ends button')].map(b => b.textContent));

  // Both buttons are the same size, whatever they say.
  await user.until(() => document.querySelector('.ends'));
  assert.deepEqual(await buttons(), ['Pause or finish', 'Send all']);
  const sizes = await user.read(() => [...document.querySelectorAll('.ends button')].map(b => b.getBoundingClientRect()).map(({ width, height, top }) => [width, height, top]));
  assert.deepEqual(sizes[0], sizes[1]);

  // Pausing with something prepared leaves it there, and nothing has failed.
  let waiting = ok(['wait', grilling]);
  await user.click('[data-key=who]');
  await user.click('[data-option=A]');
  await user.click('[data-key=to-end]');
  await shows('#decisions', 'Still open: 2');
  await shows('#decisions', 'Key ones still open: 1');
  await shows('#decisions', 'Prepared and not sent: 1');
  assert.deepEqual(await buttons(), ['Back', 'Pause', 'Send all']);
  await user.click('[data-key=pause]');
  assert.deepEqual(await waiting, { paused: true });
  await user.until(() => document.querySelector('#lost.paused')?.checkVisibility());
  assert.match(await text('#lost [role=alert]'), /^Grilling paused Nothing has changed/);
  assert.equal(await text('#lost code'), `/grill-board ${grilling}`);
  await shows('#status', 'Grilling paused');
  await shows('#lost', 'Prepared and not sent: 1');
  assert.doesNotMatch(await text('body'), /No agent is connected/);
  assert.equal(await sees('#decisions'), false);

  await ok(['open', grilling]);
  await user.until(() => document.querySelector('#lost')?.checkVisibility() === false);
  waiting = ok(['wait', grilling]);
  await user.click('[data-key=when]');
  await user.click('[data-option=B]');

  // What is undone from the footer no longer stands in the way.
  await user.click('[data-key=to-end]');
  await shows('#decisions', 'Prepared and not sent: 2');
  await user.click('[data-key=review]');
  await user.click('[data-key=undo-q-when]');
  await shows('#decisions', 'Prepared and not sent: 1');
  await user.click('[data-key=undo-q-who]');
  await user.until(() => document.querySelector('[data-key=finish]')?.ariaDisabled === 'false');
  for (const [id, key] of [['who', 'A'], ['when', 'B']]) {
    await user.click(`[data-key=${id}]`);
    await user.click(`[data-option=${key}]`);
  }

  // The assumption they want to decide goes with the rest, and can be undone.
  await user.click('[data-key=to-end]');
  await shows('.assumption', 'Only <b>Spain</b>');
  await user.click('[data-key=ask-abroad]');
  await user.click('[data-key=undo-abroad]');
  await user.click('[data-key=ask-abroad]');
  await shows('.assumption', 'It will become a question');
  await shows('#footer', 'Ready to send: 3');
  await user.click('[data-key=review]');
  await shows('#review', 'Only <b>Spain</b>');
  await user.press('Escape');
  await user.click('[data-key=send]');
  const { send, asks, answers } = await waiting;
  assert.deepEqual([asks.map(a => a.assumption), answers.length], [['abroad'], 2]);
  await shows('#decisions', 'wait until the agent has handled');
  assert.equal(await off('finish'), 'true');
  await ok(['publish', grilling], { send, questions: [askAbroad], adrs: [scan], assumptions: [stock] });

  // What there is to see before finishing: decisions, assumptions, ADRs and what is open.
  await shows('#decisions', 'Still open: 2');
  await shows('.topic', 'On the carrier scan');
  await shows('.assumptions', stock.text);
  await shows('.adrs', scan.title);
  await shows('.still-open', askAbroad.title);
  assert.doesNotMatch(await text('#decisions'), /Key ones/);
  assert.equal(await text('[data-key=finish]'), 'Finish and defer: 2, ADRs unwritten: 1');
  // The ADR they haven't approved doesn't stop them.
  waiting = ok(['wait', grilling]);
  await user.click('[data-key=finish]');
  await user.click('[data-key=finish-anyway]');
  const last = await waiting;
  assert.equal(await sees('#unwritten'), false);
  await user.until(() => document.activeElement.dataset.key === 'leave-end');
  assert.deepEqual([last.finish, last.defers.map(d => d.question)], [true, ['lost', 'abroad']]);
  await shows('#status', 'Finishing the grilling');
  await user.until(() => document.querySelector('#comment').readOnly);
  await ok(['publish', grilling], { send: last.send });
  await shows('#decisions h2', 'Grilling finished');
  await shows('#decisions', '/to-spec');
  assert.deepEqual([await sees('#lost'), await sees('[data-key=ask-stock]'), await sees('[data-key=approve-scan]')], [false, false, false]);
  assert.deepEqual(await buttons(), ['Back', 'Go on with this grilling (needs your agent)']);
  await user.click('[data-key=leave-end]');
  assert.deepEqual(await buttons(), ['Grilling finished', 'Go on with this grilling (needs your agent)']);
  await user.click('[data-key=to-end]');

  // Going on opens again what finishing deferred, once an agent is there.
  assert.equal(await off('go-on'), 'false');
  waiting = ok(['wait', grilling]);
  await user.until(() => document.querySelector('[data-key=go-on]').textContent === 'Go on with this grilling');
  await user.click('[data-key=go-on]');
  const again = await waiting;
  assert.equal(again.reopen, true);
  await ok(['publish', grilling], { send: again.send });
  await user.until(() => document.querySelector('#decisions').hidden);
  await shows('#footer', 'Unanswered: 2');
  for (const id of ['lost', 'abroad']) {
    await user.click(`[data-key=${id}]`);
    await user.click('[data-option=A]');
  }
  await user.click('[data-key=send]');
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send, proposeFinish: true });
  await shows('#status', 'The agent proposes finishing');
  assert.deepEqual(await buttons(), ['Review and finish']);
});

test('in a browser, the footer offers what can be done with the grilling at each moment, and nothing else', { skip: noBrowser }, async t => {
  const board = await begin({ ...returns, questions: [when, who] }), { root, run, ok, url, grilling, page } = board;
  await ok(['publish', grilling], { assumptions: [abroad] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { shows } = eyes(user), ends = (...wanted) => endsAre(user, ...wanted);
  // The agent replies to every comment, and has nothing else to say.
  const handle = async (waiting, published) => {
    const { send, comments } = await waiting;
    await ok(['publish', grilling], { send, replies: comments.map(c => ({ question: c.question, text: 'Noted' })), ...published });
  };
  const why = key => user.read(k => document.querySelector(`[data-key=${k}]`).title, key);
  // Above what there is to review, only the summary.
  const onlySays = async title => assert.deepEqual(await user.read(() => [document.querySelector('#decisions h2').textContent, document.querySelectorAll('#decisions header button').length]), [title, 0]);

  // With questions open, sending is in sight even with nothing to send, and finishing is only in the review.
  let waiting = ok(['wait', grilling]);
  await ends('Pause or finish', '*Send all, off');
  assert.equal(await why('send'), 'Nothing is prepared to send yet');
  await user.click('[data-key=to-end]');
  await ends('Back', 'Pause', '*Finish and defer: 2');
  await onlySays('Pause or finish');
  await user.click('[data-key=ask-abroad]');
  await ends('Back', 'Pause', '*Send all');
  await user.click('[data-key=undo-abroad]');
  await ends('Back', 'Pause', '*Finish and defer: 2');
  await user.click('[data-key=leave-end]');
  for (const id of ['when', 'who']) {
    await user.click(`[data-key=${id}]`);
    await user.click('[data-option=A]');
  }
  await ends('Pause or finish', '*Send all');
  await user.click('[data-key=send]');
  await handle(waiting);

  // With none open, sending is there only once something is prepared, in any view.
  await ends('*Review and finish');
  waiting = ok(['wait', grilling]);
  await user.click('#comment');
  await user.type('a');
  await ends('Review and finish', '*Send all');
  await user.press('Backspace');
  await ends('*Review and finish');
  await user.type('And at weekends?');
  await user.click('#to-graph');
  await ends('Review and finish', '*Send all');
  await user.click('[data-key=to-end]');
  await ends('Back', 'Pause', '*Send all');
  await onlySays('Review and finish');
  await shows('.ending .warning', 'Prepared and not sent: 1');
  await user.click('[data-key=send]');
  await ends('Back', 'Pause', '*Finish, off');
  await shows('.ending .warning', 'wait until the agent has handled');
  await handle(waiting);

  // With no agent, what can't be used says why, and the rest goes on.
  const agent = await listen(run, grilling);
  await ends('Back', 'Pause', '*Finish');
  agent.kill();
  await ends('Back', 'Pause', '*No agent is connected, off');
  await user.click('[data-key=leave-end]');
  await ends('*Review and finish');

  // Paused, it can't be paused again.
  waiting = ok(['wait', grilling]);
  await user.until(() => !document.querySelector('#lost').checkVisibility());
  await user.click('[data-key=to-end]');
  await user.click('[data-key=pause]');
  assert.deepEqual(await waiting, { paused: true });
  await ends('*Review and finish');
  await user.click('[data-key=to-end]');
  await ends('Back', '*Grilling paused, off');
  await onlySays('Review and finish');
  await user.click('[data-key=ask-abroad]');
  await user.click('[data-key=leave-end]');
  await ends('Review and finish', '*Grilling paused, off');
  waiting = ok(['wait', grilling]);
  await ends('Review and finish', '*Send all');
  await user.click('[data-key=send]');
  await handle(waiting, { questions: [askAbroad] });
  await ends('Pause or finish', '*Send all, off');
  const { done } = await listen(run, grilling);
  await page.pause();
  await done;
  await ends('Review and finish', '*Grilling paused, off');
  await user.click('[data-key=to-end]');
  assert.equal(await user.read(() => document.querySelector('.ending').textContent), 'Still open: 1. If you finish now, they are deferred and stay undecided.');
});

test('in a browser, a double click never finishes the grilling, and all of it can be done with the keyboard', { skip: noBrowser }, async t => {
  const board = await begin({ ...returns, questions: [when] }), { root, ok, url, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }], { assumptions: [abroad, stock], proposeFinish: true });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { shows } = eyes(user), ends = (...wanted) => endsAre(user, ...wanted);
  const focused = () => user.read(() => document.activeElement.dataset.key ?? document.activeElement.id);
  const focusOn = key => user.until(k => (document.activeElement.dataset.key ?? document.activeElement.id) === k, key);
  async function tabTo(key) {
    for (let i = 0; await focused() !== key; i++) {
      assert.ok(i < 60, `Tab never came to ${key}`);
      await user.press('Tab');
    }
  }
  async function goesOn() {
    await sleep(300);
    assert.deepEqual([page.board.finished, page.board.finishing, page.board.paused], [false, null, false]);
  }

  // Where what opens the review was come what finishes, at its end, and what pauses.
  let waiting = ok(['wait', grilling]);
  await ends('*Review and finish');
  for (const across of [0.9, 0.1]) {
    await user.click('[data-key=to-end]', { times: 3, across });
    await ends('Back', 'Pause', '*Finish');
    await goesOn();
    await user.press('Escape');
  }
  await user.click('[data-key=to-end]');
  // And where what sends was.
  await user.click('[data-key=ask-abroad]');
  await user.click('[data-key=send]', { times: 3 });
  await ends('Back', 'Pause', '*Finish, off');
  await ok(['publish', grilling], { send: (await waiting).send, questions: [askAbroad] });
  await ends('Back', 'Pause', '*Finish and defer: 1');
  await goesOn();
  await user.press('Escape');
  await user.click('[data-option=A]');
  waiting = ok(['wait', grilling]);
  await user.click('[data-key=send]', { times: 2 });
  await ok(['publish', grilling], { send: (await waiting).send });
  await ends('*Review and finish');
  await focusOn('to-end');

  // The review takes the focus, so the same key again does nothing, and leaving it gives it back.
  waiting = ok(['wait', grilling]);
  await user.press('Enter', 3);
  await ends('Back', 'Pause', '*Finish');
  assert.equal(await focused(), 'decisions');
  await goesOn();
  await user.press('Escape');
  assert.equal(await focused(), 'to-end');
  await user.press('Enter');
  await tabTo('leave-end');
  await user.press('Enter');
  assert.equal(await focused(), 'to-end');
  await user.press('Enter');

  // A button that goes leaves the focus on the one that comes, or on the first that stays.
  await tabTo('ask-stock');
  await user.press('Enter');
  assert.equal(await focused(), 'undo-stock');
  await user.press('Enter');
  assert.equal(await focused(), 'ask-stock');
  await user.press('Enter');
  await tabTo('send');
  await user.press('Enter');
  await focusOn('leave-end');
  await ok(['publish', grilling], { send: (await waiting).send, questions: [{ id: 'stock', title: 'Is there a screen?', ...choice('A', 'Yes', 'No') }] });
  await user.press('Escape');
  await user.click('[data-option=A]');
  await user.click('#comment');
  await user.type('Which one?');
  await user.click('[data-key=review]');
  const undo = () => user.read(() => document.querySelector('#review .undo').focus());
  await undo();
  await user.press('Escape');
  assert.equal(await focused(), 'review');
  await user.press('Enter');
  await undo();
  await user.press('Enter');
  assert.match(await focused(), /^undo-c-/);
  await user.press('Enter');
  assert.equal(await focused(), 'to-end');

  // It finishes, is seen as it ended and goes on, all from the same place.
  waiting = ok(['wait', grilling]);
  await user.press('Enter');
  await ends('Back', 'Pause', '*Finish and defer: 1');
  await tabTo('finish');
  await user.press('Enter');
  const last = await waiting;
  assert.equal(last.finish, true);
  await ends('Back');
  await focusOn('leave-end');
  await user.press('Enter');
  await ends('Finishing the grilling');
  await user.press('Enter');
  await ok(['publish', grilling], { send: last.send });
  await shows('#decisions h2', 'Grilling finished');
  waiting = ok(['wait', grilling]);
  await ends('Back', '*Go on with this grilling');
  await tabTo('go-on');
  await user.press('Enter');
  const again = await waiting;
  assert.equal(again.reopen, true);
  await user.read(() => document.querySelector('#decisions').focus());
  await ok(['publish', grilling], { send: again.send });
  await ends('Pause or finish', '*Send all, off');
  assert.equal(await focused(), 'to-end');
});

test("in a browser, the review warns about the ADRs the user hasn't answered, and finishing without them asks first", { skip: noBrowser }, async t => {
  const agent = machine(), { root, ok } = agent;
  repo(agent);
  const { grilling, url } = await ok(['start'], { ...inRepo, questions: [when, who, name] });
  const page = await openPage(url), board = { ok, grilling, page }, names = { ...scan, id: 'names', title: 'One <b>name</b>', from: ['name'] };
  await settle(board, [{ question: 'when', option: 'B' }, { question: 'name', option: 'A' }], { adrs: [scan, names] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { sees, appears, goes, text } = eyes(user), ends = (...wanted) => endsAre(user, ...wanted);
  const says = (...wanted) => user.until(w => JSON.stringify([...document.querySelectorAll('.ending .warning')].map(p => p.textContent)) === JSON.stringify(w), wanted);

  // The summary warns about them as it warns about the key questions, and Finish says it too.
  await user.click('[data-key=to-end]');
  await says("ADRs that wait for your answer: 2. If you finish now, they aren't written.See them");
  await ends('Back', 'Pause', '*Finish and defer: 1, ADRs unwritten: 2');

  // One answered in the review no longer counts, at once, and taken back it counts again.
  await user.click('[data-key=approve-scan]');
  await says("ADRs that wait for your answer: 1. If you finish now, they aren't written.See them", 'Prepared and not sent: 1. Send it or undo it before you finish.');
  await ends('Back', 'Pause', '*Send all');
  await user.click('[data-key=undo-scan]');
  await says("ADRs that wait for your answer: 2. If you finish now, they aren't written.See them");
  await ends('Back', 'Pause', '*Finish and defer: 1, ADRs unwritten: 2');

  // One on hold until its question is decided again is said apart, and isn't counted as one to answer now.
  await settle(board, [{ question: 'name', reopen: true }]);
  await says("ADRs that wait for your answer: 1. If you finish now, they aren't written.See them", "ADRs on hold until their question is decided again: 1. They can't be approved now, and if you finish they aren't written either.See them");
  await ends('Back', 'Pause', '*Finish and defer: 2, ADRs unwritten: 1');

  // The warning takes the user to them in the review.
  const focused = () => user.read(() => document.activeElement.dataset.key ?? document.activeElement.id);
  const inView = () => user.until(() => { const { top } = document.querySelector('#unapproved').getBoundingClientRect(); return top >= 0 && top < innerHeight / 2; });
  await user.read(() => document.querySelector('#decisions').scrollTo(0, 0));
  await user.click('[data-key=see-adrs]');
  await inView();
  assert.equal(await focused(), 'unapproved');

  // Finishing with them asks first: how many, which ones, with the one on hold apart, and the focus on what takes the user to them.
  await user.click('[data-key=finish]');
  await appears('#unwritten');
  assert.equal(await focused(), 'see-them');
  assert.equal(await text('#unwritten h2'), 'ADRs left unwritten: 2');
  assert.deepEqual(await user.read(() => [...document.querySelectorAll('#unwritten :is(p, li)')].map(e => e.textContent)), [
    "You haven't approved or discarded them. If you finish now, they aren't written, and to answer them you will have to go on with the grilling.", scan.title,
    "On hold until their question is decided again, so they can't be approved now:", names.title]);
  assert.deepEqual(await user.read(() => [...document.querySelectorAll('#unwritten button')].map(b => b.textContent)), ['Finish anyway', 'See them']);
  // Escape goes back to the review without finishing, with the focus on Finish.
  await user.press('Escape');
  await goes('#unwritten');
  assert.deepEqual([await focused(), await sees('#decisions')], ['finish', true]);
  // A double click opens it and does nothing more, and neither does a key pressed again.
  await user.click('[data-key=finish]', { times: 2 });
  await appears('#unwritten');
  await user.press('Escape');
  await goes('#unwritten');
  await user.press('Enter', 3);
  await sleep(300);
  assert.deepEqual([page.board.finished, page.board.finishing], [false, null]);
  assert.equal(await sees('#unwritten'), false);
  assert.equal(await focused(), 'unapproved');
  // Nor does it when the browser is late to say that the dialog closed, which it does some time after closing it.
  await user.read(() => document.addEventListener('close', e => {
    e.stopImmediatePropagation();
    setTimeout(() => { e.target.dispatchEvent(new Event('close')); document.body.dataset.late = 'said'; }, 300);
  }, { capture: true, once: true }));
  await user.click('[data-key=finish]');
  await appears('#unwritten');
  await user.press('Enter', 2);
  assert.deepEqual([await sees('#unwritten'), await focused()], [false, 'unapproved']);
  await user.until(() => document.body.dataset.late === 'said');
  assert.deepEqual([await sees('#unwritten'), await focused()], [false, 'unapproved']);
  await user.read(() => document.querySelector('#decisions').scrollTo(0, 0));
  await user.click('[data-key=finish]');
  await user.click('[data-key=see-them]');
  await goes('#unwritten');
  await inView();
  assert.equal(await focused(), 'unapproved');

  // While it is open it changes with the board, and it goes once finishing has to wait.
  await user.click('[data-key=finish]');
  await appears('#unwritten');
  await ok(['publish', grilling], { adrs: [{ ...scan, id: 'third', title: 'A third one' }] });
  await user.until(() => document.querySelector('#unwritten h2').textContent === 'ADRs left unwritten: 3');
  assert.equal(await focused(), 'see-them');
  await page.give({ adrs: [discard('third')] });
  await goes('#unwritten');
  // The Finish that opened it was replaced as the board changed, so the focus gets there once the browser says that it closed.
  await user.until(() => document.activeElement.dataset.key === 'finish');
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });

  // Once they are answered, Finish finishes at once, with the one on hold said apart and left unwritten.
  await user.click('[data-key=approve-scan]');
  await user.click('[data-key=send]');
  const { send } = await ok(['wait', grilling]);
  await ok(['publish', grilling], { send, adrs: [{ id: 'scan', file: 'docs/adr/0001-scan.md' }] });
  await says("ADRs on hold until their question is decided again: 1. They can't be approved now, and if you finish they aren't written either.See them");
  await ends('Back', 'Pause', '*Finish and defer: 2');
  const waiting = ok(['wait', grilling]);
  await user.click('[data-key=finish]');
  assert.equal((await waiting).finish, true);
  assert.equal(await sees('#unwritten'), false);
});

test('the page says what can be done with the grilling in Spanish too', async () => {
  const { page } = await begin({ ...returns, language: 'es' }), { reviewAndFinish, leaveReview, nothingToSend, finishLeaving, finishDeferringLeaving, seeThem, finishAnyway } = page.board.texts;
  assert.deepEqual([reviewAndFinish, leaveReview, nothingToSend], ['Revisar y terminar', 'Volver', 'Todavía no hay nada preparado para enviar']);
  assert.deepEqual([finishLeaving, finishDeferringLeaving, seeThem, finishAnyway], ['Terminar, sin escribir {n} ADR', 'Terminar, aplazar {open} y no escribir {n} ADR', 'Verlos', 'Terminar igualmente']);
  assert.equal(page.board.texts.goOnWithAgent, 'Seguir con este grilling (necesita a tu agente)');
});

test('in a browser, a finished grilling with no agent says how to go on beside its button, and goes on once one is back', { skip: noBrowser }, async t => {
  const board = await begin({ ...returns, questions: [when, who] }), { root, ok, url, grilling, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }]);
  await finish(board);
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { sees, appears, goes, text } = eyes(user), ends = (...wanted) => endsAre(user, ...wanted);
  const focused = () => user.read(() => document.activeElement.dataset.key ?? document.activeElement.id ?? '');
  const inHow = () => user.read(() => document.querySelector('#go-on-how').contains(document.activeElement));
  // What screen readers say as it is filled is always in the page, empty or not.
  const live = () => user.read(() => document.querySelector('#go-on-how').checkVisibility());
  const expanded = () => user.read(() => document.querySelector('[data-key=go-on]').ariaExpanded);

  // Before it is pressed, it says that it needs the agent, and it can be pressed.
  await ends('Back', '*Go on with this grilling (needs your agent)');
  assert.deepEqual([await sees('#go-on-how .popover'), await expanded(), await live()], [false, 'false', true]);

  // Pressed, it says beside it why it can't go on yet and what to type, and nothing is sent.
  await user.click('[data-key=go-on]', { times: 2 });
  await appears('#go-on-how .popover');
  assert.match(await text('#go-on-how'), /^No agent is connectedTo go on, type this to your agent/);
  assert.equal(await text('#go-on-how code'), `/grill-board ${grilling}`);
  assert.deepEqual([await focused(), await expanded()], ['go-on', 'true']);
  const [button, how] = await user.read(() => ['[data-key=go-on]', '#go-on-how .popover'].map(s => document.querySelector(s).getBoundingClientRect()).map(({ left, right, top, bottom }) => ({ left, right, top, bottom })));
  assert.ok(how.bottom <= button.top && how.right >= button.right - 1 && how.left < button.right, JSON.stringify({ button, how }));
  await sleep(300);
  assert.deepEqual([page.board.finished, page.board.reopening], [true, null]);
  // The server still takes nothing without an agent.
  assert.equal((await page.give({ reopen: true })).status, 409);

  // All of it with the keyboard: what copies it comes next, Escape takes it away and the focus back.
  await user.press('Tab');
  assert.deepEqual([await inHow(), await text(':focus')], [true, 'Copy']);
  await user.press('Escape');
  await goes('#go-on-how .popover');
  assert.deepEqual([await focused(), await expanded()], ['go-on', 'false']);
  await user.press('Enter');
  await appears('#go-on-how .popover');
  assert.equal(await focused(), 'go-on');
  await user.press('Enter');
  await goes('#go-on-how .popover');
  await user.press('Enter');
  await appears('#go-on-how .popover');
  await user.press('Tab');

  // The agent comes back: the command goes with no reload, the focus goes to the button, and it works.
  await ok(['open', grilling]);
  let waiting = ok(['wait', grilling]);
  await goes('#go-on-how .popover');
  await ends('Back', '*Go on with this grilling');
  assert.deepEqual([await focused(), await expanded()], ['go-on', null]);
  await user.click('[data-key=go-on]', { times: 2 });
  const again = await waiting;
  assert.equal(again.reopen, true);
  await ok(['publish', grilling], { send: again.send });
  await ends('Pause or finish', '*Send all, off');
  assert.equal(await sees('#go-on-how .popover'), false);
  // Only once.
  assert.equal(await ok(['wait', grilling, '1']), null);
});

test('in a browser, the user takes a question to a grilling of its own, and the new one shows what it starts from', { skip: noBrowser }, async t => {
  const board = await begin(withLost), { root, ok, grilling, url, page } = board;
  await settle(board, [{ question: 'when', option: 'B' }]);
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const text = selector => user.read(s => document.querySelector(s)?.textContent, selector);
  const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);

  // Prepared like an answer, with what goes with it, and taken back.
  let waiting = ok(['wait', grilling]);
  await user.click('[data-key=lost]');
  await user.click('[data-key=split]');
  await shows('#takes', `Q4 ${claim.title}`);
  await shows('#next', 'To be taken to a grilling of its own');
  await user.click('[data-key=undo-split]');
  await user.until(() => !document.querySelector('#takes').textContent);
  await user.click('[data-key=split]');
  await user.click('[data-key=review]');
  await shows('#review', 'To be taken to a grilling of its own');
  await user.press('Escape');
  await user.click('[data-key=send]');
  const { send } = await waiting;
  await ok(['publish', grilling], { send, splits: [{ ...apart, why: 'It needs <b>the contract</b>.' }], replies: [askMails] });
  waiting = ok(['wait', grilling]);

  // It stays on screen, with why and how its grilling starts.
  await shows('.apart', 'It needs <b>the contract</b>.');
  assert.equal(await text('.apart code'), `/grill-board ${grilling}/q3`);
  await shows('.apart', 'another session');
  assert.equal(await user.read(() => Boolean(document.querySelector('[data-key=split], [data-key=move], #own'))), false);
  // What was never asked has a place of its own in the list.
  await user.click('[data-key=fold-split]');
  await user.click('[data-block=split] [data-key=claim]');
  await shows('.apart', `Grilled with Q3 ${lost.title}`);

  // The agent asked about the one that also depends on another, and it goes too.
  await user.click('[data-key=mails]');
  await shows('#thread', askMails.text);
  // The page fills its buttons again once it has told that the reply was read.
  await page.until(() => !page.question('mails').newReply);
  assert.deepEqual(await user.accessible('[data-key=join-lost]'), { role: 'button', name: 'Grill with Q3', description: 'Take it to the same grilling as Q3, which it depends on' });
  await user.click('[data-key=join-lost]');
  await shows('#next', 'To be grilled with Q3');
  await user.click('[data-key=send]');
  const next = await waiting;
  assert.deepEqual(next.splits.map(s => [s.question, s.with]), [['mails', 'lost']]);
  await ok(['publish', grilling], { send: next.send, splits: [apart] });
  await shows('.apart', 'Grilled with Q3');
  await user.click('.apart [data-key=to-lost]');
  await shows('.apart', `Grilled with it: Q4 ${claim.title}`);

  // Finished, the next step is the spec, and what was split off is in sight.
  await user.click('[data-key=to-end]');
  await shows('#decisions', 'For another grilling3');
  waiting = ok(['wait', grilling]);
  await user.click('[data-key=finish]');
  await ok(['publish', grilling], { send: (await waiting).send });
  await shows('.ending', '/to-spec');
  assert.doesNotMatch(await text('#decisions'), /\/implement/);

  const other = await ok(['start'], { ...claims, writes: undefined, split: (await ok(['show', `${grilling}/q3`])).split });
  await user.click('[data-key=left-lost]');
  await shows('.apart code', `/grill-board ${other.grilling}`);
  const second = await openBrowser(join(root, 'profile-2'), other.url);
  t.after(() => second.close());
  const there = (selector, part) => second.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
  await there('.changed', 'There are two carriers');
  await there('.same', 'src/refunds.js');
  await there('.unsaid', brief.unsaid[0].text);
  await there('.papers', returns.title);
  await second.click('[data-key=back]');
  await second.until(() => document.querySelector('#decisions').hidden);
  await second.click('#to-brief');
  await there('#decisions', apart.why);
  assert.equal(page.board.finished, true);
});

test('in a browser, the user tells a new reply apart from the state of its question, and goes to it from any view, and the question keeps a quiet mark once it is read', { skip: noBrowser }, async t => {
  const board = await begin(), { root, ok, url, grilling } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  // Each mark as a screen reader says it, which is also what it says on hover.
  const marks = key => user.read(k => [...document.querySelectorAll(`[data-key="${k}"] [role=img]`)].map(mark => mark.closest('[title]').title === mark.ariaLabel && mark.ariaLabel), key);
  const marked = (key, ...labels) => until(async () => JSON.stringify(await marks(key)) === JSON.stringify(labels), `${key} to be marked with ${labels}`);
  const link = () => user.read(() => document.querySelector('#footer [data-key=new-reply]')?.textContent);
  const linked = text => until(async () => await link() === text, `the footer to say ${text}`);
  const fresh = () => user.read(() => [...document.querySelectorAll('#thread .message')].filter(m => m.querySelector('.new')).map(m => [m.querySelector('.new').textContent, m.querySelector('p').textContent]));
  // The color of the reply mark, which says whether there is something unread.
  const tint = key => user.read(k => getComputedStyle(document.querySelector(`[data-key="${k}"] .i-replied`)).color, key);
  const muted = () => user.read(() => { const probe = document.body.appendChild(document.createElement('span')); probe.style.color = 'var(--muted)'; const color = getComputedStyle(probe).color; probe.remove(); return color; });
  const shapes = key => user.read(k => [...document.querySelectorAll(`[data-key="${k}"] [role=img] path`)].map(path => path.getAttribute('d')), key);

  // A finished round, with replies that come with the next one.
  await user.click('[data-key=lost]');
  await settle(board, [{ question: 'when', option: 'B' }, { question: 'who', text: 'Anyone, for a month' }],
    { replies: [{ question: 'when', text: 'It costs more.' }, { question: 'who', text: 'Even guests?' }] });
  await linked('Questions with a new reply: 2');
  await ok(['publish', grilling], { replies: [{ question: 'when', text: 'Shall I draw it?' }] });
  await marked('fold-1', 'Questions with a new reply: 2', 'Round finished');
  await marked('when', 'Decided', 'New reply from the agent');
  await marked('who', 'Decided', 'New reply from the agent');
  const unread = await tint('when');
  await marked('lost');
  await marked('fold-foreseen');

  // No state looks like the mark, not even that of a comment.
  await user.click('#comment');
  await user.type('And if it is found?');
  await marked('lost', 'Commented, not sent');
  const [decided, reply] = await shapes('when'), [comment] = await shapes('lost');
  assert.equal(new Set([decided, reply, comment]).size, 3);

  // The footer takes the user to the first one, whatever is on screen.
  await user.click('#to-decisions');
  assert.equal(await link(), 'Questions with a new reply: 2');
  await user.click('#to-graph');
  await marked('node-when', 'Decided', 'New reply from the agent');
  await user.click('[data-key=new-reply]');
  await user.until(() => document.querySelector('#graph').hidden && document.querySelector('.number').textContent.startsWith('Q1'));
  await linked('Questions with a new reply: 1');
  // Read, it keeps its mark, in a quiet color, in the list and in the graph.
  await marked('when', 'Decided', 'The agent has replied');
  assert.equal(await tint('when'), await muted());
  assert.notEqual(unread, await muted());
  assert.equal(await tint('who'), unread);
  await marked('fold-1', 'Questions with a new reply: 1', 'Round finished');

  // Read, it is still seen as new until the user leaves the question, and so is what comes meanwhile.
  const both = [['New', 'It costs more.'], ['New', 'Shall I draw it?']];
  assert.deepEqual(await fresh(), both);
  await ok(['publish', grilling], { replies: [{ question: 'when', text: 'Or not.' }], questions: [{ id: 'mails', title: 'What mails go out?', ...choice('A', 'One', 'Two') }] });
  await user.until(() => document.querySelector('[data-key=mails]') && document.querySelectorAll('#thread .message').length === 4);
  await marked('when', 'Decided', 'The agent has replied');
  await user.click('#to-graph');
  await marked('node-when', 'Decided', 'The agent has replied');
  assert.equal(await tint('node-when'), await muted());
  await user.press('Escape');
  assert.deepEqual(await fresh(), [...both, ['New', 'Or not.']]);
  await user.click('[data-key=new-reply]');
  await user.until(() => document.querySelector('.number').textContent.startsWith('Q2'));
  assert.deepEqual(await fresh(), [['New', 'Even guests?']]);
  await linked(undefined);
  await marked('fold-1', 'Round finished');
  // Another reply makes it new again, and only that one is new once it is read.
  await ok(['publish', grilling], { replies: [{ question: 'when', text: 'One more thing.' }] });
  await marked('when', 'Decided', 'New reply from the agent');
  assert.equal(await tint('when'), unread);
  await linked('Questions with a new reply: 1');
  await user.click('[data-key=when]');
  assert.deepEqual(await fresh(), [['New', 'One more thing.']]);
  await marked('when', 'Decided', 'The agent has replied');
  await linked(undefined);

  // One not asked yet can have one too, and a finished board still shows them.
  await ok(['publish', grilling], { questions: [{ id: 'claim', title: 'Until when can it be claimed?', ...choice('A', 'A week', 'A month'), dependsOn: ['lost'] }], replies: [{ question: 'claim', text: 'A month?' }] });
  await marked('claim', 'New reply from the agent');
  await marked('fold-foreseen', 'Questions with a new reply: 1');

  // A question with something new stays on screen as it is decided, even if that was read before.
  await user.click('[data-key=lost]');
  await user.click('[data-option=A]');
  await user.click('[data-key=send]');
  const { send } = await ok(['wait', grilling]);
  await ok(['publish', grilling], { replies: [{ question: 'lost', text: 'Then it is sent.' }] });
  await until(async () => (await fresh()).length === 1 && (await marks('lost')).at(-1) === 'The agent has replied', 'the reply to be read');
  await ok(['publish', grilling], { send });
  await marked('lost', 'Decided', 'The agent has replied');
  assert.match(await user.read(() => document.querySelector('.number').textContent), /^Q3/);
  assert.deepEqual(await fresh(), [['New', 'Then it is sent.']]);
  await finish(board);
  await user.until(() => document.querySelector('[data-key=go-on]'));
  assert.equal(await link(), 'Questions with a new reply: 1');
});

// What the user sees of a page: whether something is on screen, what it says, and
// what moves without end in it.
const eyes = user => ({
  sees: selector => user.read(s => Boolean(document.querySelector(s)?.checkVisibility({ visibilityProperty: true })), selector),
  appears: selector => user.until(s => document.querySelector(s)?.checkVisibility({ visibilityProperty: true }), selector),
  goes: selector => user.until(s => !document.querySelector(s)?.checkVisibility({ visibilityProperty: true }), selector),
  text: selector => user.read(s => document.querySelector(s)?.textContent, selector),
  shows: (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part),
  moving: () => user.read(() => document.getAnimations().filter(a => a.effect.getTiming().iterations === Infinity).map(a => a.effect.target.id || a.effect.target.getAttribute('class') || a.effect.target.tagName)),
  // Whether the icon in what the selector finds turns without end.
  spins: selector => user.read(s => Boolean(document.querySelector(`${s} svg`)?.getAnimations().some(a => a.effect.getTiming().iterations === Infinity)), selector),
});
// The buttons at the end of the footer come to be these, with a star on the main one and "off" on one that can't be used yet.
const endsAre = (user, ...wanted) => user.until(w => JSON.stringify([...document.querySelectorAll('#footer .ends button')].map(b => `${b.classList.contains('main') ? '*' : ''}${b.textContent}${b.ariaDisabled === 'true' ? ', off' : ''}`)) === JSON.stringify(w), wanted);
const stopServer = async url => process.kill((await (await fetch(new URL('/agent/grilling', url))).json()).pid);

test('in a browser, the user qualifies an option in their own words, and sees what the text is', { skip: noBrowser }, async t => {
  const board = await beginPrototype({ variants }), { root, ok, url, grilling } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { shows } = eyes(user);
  const own = () => user.read(() => document.querySelector('#own').value), label = () => user.read(() => document.querySelector('#own').labels[0].textContent);
  const picked = () => user.read(() => [...document.querySelectorAll('.option[aria-pressed=true]')].map(o => o.dataset.option));
  const kept = (id, answer) => until(async () => JSON.stringify((await draftsAt(url)).answers[id]) === JSON.stringify(answer), `the server to keep ${JSON.stringify(answer)}`);
  const look = selector => user.read(s => { const { backgroundColor, borderTopColor } = getComputedStyle(document.querySelector(s)); return [backgroundColor, borderTopColor]; }, selector);
  const mine = 'Your own answer, in your words', nuance = 'Your nuance to option B, in your words';

  // Writing keeps the option, and picking keeps the text, in the same box and with the cursor where it was.
  await user.click('[data-key=when]');
  assert.equal(await label(), mine);
  const empty = await look('#own');
  await user.click('#own');
  await user.type('but by hand');
  await kept('when', { text: 'but by hand' });
  assert.deepEqual([await label(), await picked()], [mine, []]);
  const chosen = await look('#own');
  assert.notDeepEqual(chosen, empty);
  await user.press('ArrowLeft', 4);
  await user.read(() => { window.box = document.querySelector('#own'); });
  await user.click('[data-option=B]');
  await kept('when', { option: 'B', text: 'but by hand' });
  assert.deepEqual([await own(), await label(), await picked()], ['but by hand', nuance, ['B']]);
  await user.point('h1');
  assert.deepEqual(await look('[data-option=B]'), chosen);
  assert.deepEqual(await user.read(() => [window.box === document.querySelector('#own'), window.box.selectionStart]), [true, 7]);
  await user.read(() => { window.box.focus(); window.box.setSelectionRange(11, 11); });
  await user.type(' above 500');
  await kept('when', { option: 'B', text: 'but by hand above 500' });

  // Without one of the two, the other is the answer, and without both there is none.
  await user.click('[data-option=B]');
  await kept('when', { text: 'but by hand above 500' });
  assert.deepEqual([await own(), await label(), await picked()], ['but by hand above 500', mine, []]);
  await user.click('[data-option=B]');
  await user.read(() => { window.box.focus(); window.box.select(); });
  await user.press('Backspace');
  await kept('when', { option: 'B' });
  assert.deepEqual([await label(), await picked(), await look('#own')], [nuance, ['B'], empty]);
  await user.click('[data-option=B]');
  await kept('when', undefined);
  await shows('#footer', 'Unanswered: 2');

  // Deferring it or splitting it off takes the place of both.
  const qualify = async id => {
    await user.click('[data-option=B]');
    await user.click('#own');
    await user.type('for now');
    await kept(id, { option: 'B', text: 'for now' });
  };
  for (const [key, answer] of [['move', { defer: true }], ['split', { split: true }]]) {
    await qualify('when');
    await user.click(`#next [data-key=${key}]`);
    await kept('when', answer);
    assert.deepEqual([await own(), await label(), await picked()], ['', mine, []]);
  }
  await user.click('[data-key=form]');
  await user.click('#own');
  await user.type('Neither');
  await kept('form', { text: 'Neither' });

  // Both are in the review, in the question once sent, and wherever it is given later.
  await user.click('[data-key=when]');
  await qualify('when');
  await user.type(' ');
  const answer = 'On the carrier scan (for now)';
  await user.click('[data-key=review]');
  await shows('#review', answer);
  await user.click('#footer .main');
  const { send, answers } = await ok(['wait', grilling]);
  assert.deepEqual(answers.map(a => [a.question, a.option, a.text, a.answer]).sort(), [['form', undefined, undefined, 'Neither'], ['when', 'B', 'for now', answer]]);
  await user.click('[data-key=when]');
  await shows('.option .yourNuance', 'for now');
  assert.deepEqual(await picked(), ['B']);
  await ok(['publish', grilling], { send, questions: [{ ...lost, dependsOn: ['when'] }] });
  await user.click('[data-key=lost]');
  await shows('.origin', `When is the money returned?: ${answer}`);
  await user.click('#to-decisions');
  await shows('[data-key=decision-when]', answer);
  await user.click('#to-graph');
  await shows('[data-key=node-when]', answer);
  await user.click('[data-key=node-when]');
  await user.click('[data-key=move]');
  await user.click('#footer .main');
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await shows('.previous', `Before, you decided: ${answer}`);
  assert.deepEqual([await label(), await own()], [mine, '']);
});

test('in a browser, what the user writes is for the prototype while they ask for one, and their answer again if they take it back', { skip: noBrowser }, async t => {
  const board = await begin({ ...withForm, prototypes: [{ question: 'when', propose: 'To see both dates.' }] }), { root, ok, url, grilling } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { shows, sees } = eyes(user);
  const own = (who = user) => who.read(() => document.querySelector('#own').value), label = (who = user) => who.read(() => document.querySelector('#own').labels[0].textContent);
  const picked = () => user.read(() => [...document.querySelectorAll('.option[aria-pressed=true]')].map(o => o.dataset.option));
  const kept = (id, answer) => until(async () => JSON.stringify((await draftsAt(url)).answers[id]) === JSON.stringify(answer), `the server to keep ${JSON.stringify(answer)}`);
  const mine = 'Your own answer, in your words', nuance = 'Your nuance to option B, in your words', wanted = 'What you want to see in the prototype (optional)';

  // Written before asking, it changes its role and nothing else. No option is picked then.
  await user.click('[data-key=form]');
  await user.click('[data-option=B]');
  await user.click('#own');
  await user.type('with three products');
  await user.press('ArrowLeft', 4);
  await user.read(() => { window.box = document.querySelector('#own'); });
  await user.click('[data-key=build]');
  assert.deepEqual([await own(), await label(), await picked(), await sees('[data-key=done]')], ['with three products', wanted, [], false]);
  assert.deepEqual(await user.read(() => [window.box === document.querySelector('#own'), window.box.selectionStart]), [true, 15]);
  // Nor does what they write or tick next, or an update of the board, lose any of it.
  await user.click('[data-key=in-page]');
  await user.read(() => { window.box.focus(); window.box.setSelectionRange(19, 19); });
  await user.type(' and a total');
  await ok(['publish', grilling], { replies: [{ question: 'form', text: 'By the way' }] });
  await shows('#thread', 'By the way');
  assert.deepEqual(await user.read(() => [document.activeElement === window.box, window.box.isConnected, window.box.selectionStart]), [true, true, 31]);
  assert.equal(await user.read(() => document.querySelector('[data-key=in-page]').checked), true);
  await until(async () => (await draftsAt(url)).answers.form?.text === 'with three products and a total', 'the server to keep the text');

  // Taken back, it is the answer it was, with its option, even in another browser.
  await user.click('[data-key=undo-build]');
  await kept('form', { option: 'B', text: 'with three products and a total' });
  assert.deepEqual([await own(), await label(), await picked()], ['with three products and a total', nuance, ['B']]);
  await user.click('[data-key=build]');
  await user.click('[data-key=review]');
  await shows('#review', 'A prototype will be asked for: with three products and a total');
  await user.click('#review [data-key=undo-q-form]');
  await shows('#review', 'Step by step (with three products and a total)');
  await user.click('[data-key=build]');
  await until(async () => (await draftsAt(url)).answers.form?.build, 'the server to keep the request');
  await user.close();
  const back = await openBrowser(join(root, 'new'), url);
  t.after(() => back.close());
  await back.click('[data-key=form]');
  assert.deepEqual([await own(back), await label(back)], ['with three products and a total', wanted]);
  // Another tab takes the request back and asks again, and the box follows with the cursor where it was. A frame is as good as a tab.
  await back.read(() => {
    window.box = document.querySelector('#own');
    window.box.focus();
    window.box.setSelectionRange(5, 5);
    document.body.append(Object.assign(document.createElement('iframe'), { src: '/' }));
  });
  const inTab = selector => back.until(s => { const found = document.querySelector('body > iframe').contentDocument?.querySelector(s); found?.click(); return Boolean(found); }, selector);
  const isLabel = expected => back.until(expected => document.querySelector('#own').labels[0].textContent === expected, expected);
  await inTab('[data-key=form]');
  await inTab('[data-key=undo-build]');
  await isLabel(nuance);
  await inTab('[data-key=build]');
  await isLabel(wanted);
  assert.deepEqual(await back.read(() => [window.box === document.querySelector('#own'), window.box.value, window.box.selectionStart]), [true, 'with three products and a total', 5]);
  // Picking an option answers the question instead.
  await back.click('[data-option=A]');
  await kept('form', { option: 'A', text: 'with three products and a total' });
  await back.click('[data-key=build]');

  // The one that the agent proposed is the same, with what is written after asking, or with nothing.
  await back.click('[data-key=when]');
  await back.click('[data-key=build]');
  await kept('when', { build: true });
  assert.equal(await label(back), wanted);
  await back.click('#own');
  await back.type('Both dates');
  await kept('when', { build: true, text: 'Both dates' });
  await back.read(() => document.querySelector('#own').select());
  await back.press('Backspace');
  await kept('when', { build: true });
  await back.click('[data-key=undo-build]');
  await kept('when', undefined);
  assert.equal(await label(back), mine);
  await back.click('[data-key=build]');

  await back.click('#footer .main');
  const { send, answers, prototypes } = await ok(['wait', grilling]);
  assert.deepEqual([answers, prototypes.map(p => [p.question, p.directions])], [[], [['form', 'with three products and a total'], ['when', undefined]]]);
  // In the thread it says what it is, and the box is empty once the question can be answered.
  await back.click('[data-key=form]');
  const seen = eyes(back);
  await seen.shows('#thread .by-user', 'with three products and a total');
  assert.equal(await seen.text('#thread .by-user b'), 'Your directions for the prototype');
  await ok(['publish', grilling], { send, replies: ['form', 'when'].map(question => ({ question, text: 'Which data?' })) });
  await seen.appears('#own');
  assert.deepEqual([await own(back), await label(back)], ['', mine]);
  assert.deepEqual((await draftsAt(url)).answers, {});
});

test('the page says what is for a prototype in Spanish too', async () => {
  const { page } = await begin({ ...returns, language: 'es' });
  assert.deepEqual([page.board.texts.directions, page.board.texts.yourDirections], ['Lo que quieres ver en el prototipo (opcional)', 'Tus indicaciones para el prototipo']);
});

test('in a browser, the user sees what they answered as their answer, in the question and before the reply in its thread', { skip: noBrowser }, async t => {
  const limit = { id: 'limit', title: 'Is there a limit?', ...choice('A', 'A month', 'None') }, board = await begin({ ...returns, questions: [when, who, limit, name] }), { root, ok, url, grilling, page } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { shows, appears, sees, text } = eyes(user);
  // Each card in order: whose it is, whether it is the chosen one, and its state as a screen reader says it.
  const cards = () => user.read(() => [...document.querySelector('.options').children].map(card => [card.dataset.option ?? card.querySelector('strong').textContent, card.matches('.yours, [aria-pressed=true]'), card.querySelector('[role=img]:not(.rating *)')?.ariaLabel ?? null]));
  const look = selector => user.read(s => { const { backgroundColor, borderTopColor } = getComputedStyle(document.querySelector(s)); return [backgroundColor, borderTopColor]; }, selector);
  // All of a text, without scrolling inside it, and on how many lines.
  const whole = selector => user.read(s => { const e = document.querySelector(s), { lineHeight } = getComputedStyle(e); return [e.scrollHeight <= e.offsetHeight + 1, e.innerText.split('\n').length, e.offsetHeight > 9 * parseFloat(lineHeight)]; }, selector);
  const thread = () => user.read(() => [...document.querySelectorAll('#thread .message')].map(m => [m.querySelector('b').firstChild.textContent, ...[...m.querySelectorAll(':scope > :is(small, strong, p)')].map(e => e.textContent)]));
  const queued = 'Queued. The agent takes it as soon as it is free', onIt = 'The agent is on it';
  const own = `Anyone, <b>but</b> only with:\n\n${Array.from({ length: 12 }, (_, i) => `- paper ${i + 1}`).join('\n')}`;

  // Sent and not handled yet: the state is the one of the send, and the line over the options is gone.
  await page.send([{ question: 'when', option: 'A', text: 'by hand\nat first' }, { question: 'who', text: own }, { question: 'limit', option: 'B' }]);
  await user.click('[data-key=who]');
  await appears('.yours');
  assert.deepEqual(await cards(), [['Your answer', true, queued], ['A', false, null], ['B', false, null]]);
  assert.equal(await text('.yours .words'), own);
  assert.deepEqual(await whole('.yours .words'), [true, 14, true]);
  assert.equal(await sees('.given'), false);
  const mine = await look('.yours');
  await user.click('[data-key=when]');
  assert.deepEqual(await cards(), [['A', true, queued], ['B', false, null]]);
  assert.deepEqual([await text('.option .yourNuance'), await sees('.yours'), await look('[data-option=A]')], ['Your nuance: by hand\nat first', false, mine]);
  await user.click('[data-key=limit]');
  assert.deepEqual([await cards(), await sees('.yourNuance')], [[['A', false, null], ['B', true, queued]], false]);

  const { send } = await ok(['wait', grilling]);
  await user.until(label => document.querySelector('.option[aria-pressed=true] [role=img]:not(.rating *)').ariaLabel === label, onIt);
  await ok(['publish', grilling], { send, replies: [{ question: 'when', text: 'Who does it?' }, { question: 'who', text: 'Yes, it could be.' }] });

  // Decided, it looks the same with its own state, and the thread says what each reply is to.
  await user.until(() => document.querySelector('.option[aria-pressed=true] .i-decided'));
  assert.deepEqual([await cards(), await thread()], [[['A', false, null], ['B', true, 'Decided']], []]);
  await user.click('[data-key=when]');
  assert.deepEqual(await cards(), [['A', true, 'Decided'], ['B', false, null]]);
  assert.equal(await text('.option .yourNuance'), 'Your nuance: by hand\nat first');
  assert.deepEqual(await thread(), [['Your answer', 'A · On inspection', 'by hand\nat first'], ['Agent', 'Who does it?']]);
  // Read, it keeps its mark, quiet.
  await user.until(() => document.querySelector('[data-key=when] .i-replied')?.ariaLabel === 'The agent has replied');
  await user.click('[data-key=who]');
  assert.deepEqual(await cards(), [['Your answer', true, 'Decided'], ['A', false, null], ['B', false, null]]);
  assert.deepEqual([await text('.yours .words'), await whole('.yours .words')], [own, [true, 14, true]]);
  assert.deepEqual(await thread(), [['Your answer', own], ['Agent', 'Yes, it could be.']]);
  // It is no comment to be sent or waited for.
  assert.deepEqual([await sees('[data-key=review]'), await text('#status')], [false, 'Waiting for your answers']);

  // While it is being reopened it is still what was decided, and once open it is only in the thread.
  await user.click('[data-key=move]');
  await user.click('[data-key=send]');
  await shows('#actions', 'To be reopened');
  assert.deepEqual((await cards())[0], ['Your answer', true, 'Decided']);
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await appears('#own');
  assert.deepEqual([await cards(), (await thread()).length], [[['A', false, null], ['B', false, null]], 2]);
});

// What the user answers on the form, as the page shows it and the server keeps it.
async function answering(t, board) {
  const user = await openBrowser(join(board.root, 'profile'), board.url);
  t.after(() => user.close());
  await user.click('[data-key=form]');
  return {
    ...eyes(user), user,
    kept: answer => until(async () => isDeepStrictEqual((await draftsAt(board.url)).answers.form, answer), `the server to keep ${JSON.stringify(answer)}`),
    own: () => user.read(() => [document.querySelector('#own').labels[0].textContent, document.querySelector('#own').value]),
    picked: () => user.read(() => [...document.querySelectorAll('.option[aria-pressed=true]')].map(o => o.dataset.option)),
  };
}

test('in a browser, picking an option that the last version of the prototype has as a variant accepts that variant', { skip: noBrowser }, async t => {
  const board = await beginPrototype(), { ok, grilling } = board, { user, kept, own, picked, shows, sees, text } = await answering(t, board);
  const accept = { accept: 'B', version: 1 }, mine = 'Your own answer, in your words', nuance = 'Your nuance to option B, in your words';
  await user.click('[data-option=B]');
  await kept(accept);
  await shows('#proto', 'To be accepted: Step by step');
  assert.deepEqual([await picked(), await own()], [['B'], [nuance, '']]);
  // Picked again it is taken back, and so it is with its cross. Neither takes what the user wrote.
  await user.click('[data-option=B]');
  await kept(undefined);
  assert.deepEqual([await picked(), await sees('[data-key=undo-accept]')], [[], false]);
  await user.click('#own');
  await user.type('with bigger buttons');
  await user.click('[data-option=B]');
  await kept({ ...accept, text: 'with bigger buttons' });
  await user.click('#proto [data-key=undo-accept]');
  await kept({ text: 'with bigger buttons' });
  assert.deepEqual([await picked(), await own()], [[], [mine, 'with bigger buttons']]);
  await user.click('[data-option=B]');
  await user.read(() => { const box = document.querySelector('#own'); box.focus(); box.setSelectionRange(box.value.length, box.value.length); });
  await user.type(' and text');
  const answer = { ...accept, text: 'with bigger buttons and text' };
  await kept(answer);
  assert.deepEqual([await picked(), await own()], [['B'], [nuance, answer.text]]);

  // The prototype opens on the variant to be accepted, also in a page opened later. Looking at another answers nothing.
  const onShow = () => user.read(() => document.querySelector('.variants [aria-pressed=true]').textContent);
  await user.click('[data-key=see-prototype]');
  assert.equal(await onShow(), 'B Step by step');
  await user.read(() => location.reload());
  await user.until(() => document.querySelector('[data-key=form]') && !document.querySelector('#prototype').checkVisibility());
  await user.click('[data-key=form]');
  await user.click('[data-key=see-prototype]');
  assert.equal(await onShow(), 'B Step by step');
  await user.click('[data-key=variant-A]');
  await shows('#prototype-actions', `To be accepted: Step by step (${answer.text})`);
  await kept(answer);
  await user.click('[data-key=close-prototype]');
  // Nor does the one they looked at last stay on show once they pick another.
  for (const key of 'BB') await user.click(`[data-option=${key}]`);
  await kept(answer);
  await user.click('[data-key=see-prototype]');
  assert.equal(await onShow(), 'B Step by step');
  await user.click('[data-key=close-prototype]');

  await user.click('#footer .main');
  const { send, answers } = await ok(['wait', grilling]);
  assert.deepEqual(answers, [{ question: 'form', number: 1, title: form.title, ...answer, answer: `Step by step (${answer.text})` }]);
  await ok(['publish', grilling], { send });
  await user.click('[data-key=form]');
  await shows('[data-option=B] .yourNuance', answer.text);
  assert.deepEqual([await picked(), await sees('.yours'), await text('#proto')], [['B'], false, 'See the prototype v1']);
});

test('in a browser, an option that is no variant of the last version is only an option', { skip: noBrowser }, async t => {
  const board = await beginPrototype({ variants: [{ key: 'A' }, { key: 'B', title: 'A chat' }] }), { ok, grilling, page } = board, { user, kept, sees, appears, goes } = await answering(t, board);
  // One with its key can be another thing.
  await user.click('[data-option=B]');
  await kept({ option: 'B' });
  assert.equal(await sees('#proto [data-key=undo-accept]'), false);
  // Picked before the version that has it, it isn't what the user saw. Nor does an older version count.
  await ok(['publish', grilling], { prototypes: [{ question: 'form', file: draw(board, 'Next'), note: 'Again.', variants: [{ key: 'B' }] }] });
  await user.until(() => document.querySelector('[data-key=see-prototype]')?.textContent.endsWith('v2'));
  await kept({ option: 'B' });
  await user.click('[data-option=A]');
  await kept({ option: 'A' });
  await user.click('[data-option=B]');
  await kept({ accept: 'B', version: 2 });

  // With the prototype discarded, or asked for and not built, there is none.
  await user.click('[data-option=B]');
  await kept(undefined);
  await settle(board, [{ question: 'form', discard: true }]);
  await appears('[data-key=build]');
  await user.click('[data-option=B]');
  await kept({ option: 'B' });
  await user.click('[data-option=B]');
  await kept(undefined);
  await settle(board, [{ question: 'form', build: true }], { replies: [{ question: 'form', text: 'Later today.' }] });
  await page.until(() => page.question('form').prototype.state === 'asked');
  await goes('[data-key=build]');
  await user.until(() => !document.querySelector('[data-option=B]').disabled);
  await user.click('[data-option=B]');
  await kept({ option: 'B' });
});

test('in a browser, the user qualifies a variant that is none of the options, and accepting one keeps what they wrote', { skip: noBrowser }, async t => {
  const board = await beginPrototype({ variants: [{ key: 'A' }, { key: 'C', title: 'A chat' }] }), { user, kept, own, picked } = await answering(t, board);
  await user.click('#own');
  await user.type('for now');
  await kept({ text: 'for now' });
  await user.click('[data-key=see-prototype]');
  await user.click('[data-key=variant-C]');
  await user.click('[data-key=accept]');
  await kept({ accept: 'C', version: 1, text: 'for now' });
  await user.click('[data-key=close-prototype]');
  assert.deepEqual([await picked(), await own()], [[], ['Your nuance to the variant A chat, in your words', 'for now']]);
  // An option takes its place, and the other way round.
  await user.click('[data-option=B]');
  await kept({ option: 'B', text: 'for now' });
  await user.click('[data-key=see-prototype]');
  await user.click('[data-key=accept]');
  await kept({ accept: 'C', version: 1, text: 'for now' });
});

test('in a browser, a variant accepted that is none of the options is shown as an answer of the user', { skip: noBrowser }, async t => {
  const board = await beginPrototype({ variants: [{ key: 'A' }, { key: 'C', title: 'A chat' }] }), { root, url } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { appears, shows, text, sees } = eyes(user);
  await settle(board, [{ question: 'form', accept: 'C', version: 1 }], { replies: [{ question: 'form', text: 'Then it needs a bot.' }] });
  await user.click('[data-key=form]');
  await appears('.yours .i-decided');
  assert.deepEqual([await text('.yours strong'), await text('.yours .words'), await sees('[aria-pressed=true].option')], ['Your answer', 'A chat', false]);
  await shows('#thread .by-user', 'Your answer');
  assert.equal(await text('#thread .by-user small'), 'v1 · C');
  assert.equal(await text('#thread .by-user > strong'), 'A chat');
});

test('the page says whose an answer is in Spanish too', async () => {
  const { page } = await begin({ ...returns, language: 'es' });
  assert.deepEqual([page.board.texts.yourAnswer, page.board.texts.yourNuance], ['Tu respuesta', 'Tu matiz:']);
});

test('in a browser, the user says that an answer is done and goes to the next question without one', { skip: noBrowser }, async t => {
  const ask = (id, title) => ({ id, title, ...choice('A', 'Yes', 'No') });
  const { root, url, page } = await begin({ ...returns, questions: [when, who, ask('photo', 'Is a photo enough?'), ask('box', 'Is the box needed?')] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { sees, text, shows } = eyes(user);
  const done = () => text('[data-key=done]'), at = async n => assert.match(await text('.number'), new RegExp(`^Q${n}`));
  const focused = () => user.read(() => document.activeElement.dataset.key);
  // Next names the question it goes to only in its tooltip and its name.
  const leadsTo = title => user.until(t => document.querySelector('[data-key=next]')?.ariaLabel.endsWith(t), title);

  // Only an answer is done, and the box goes on taking lines.
  await user.click('[data-key=who]');
  assert.equal(await sees('[data-key=done]'), false);
  await user.click('[data-key=move]');
  assert.equal(await sees('[data-key=done]'), false);
  await user.click('#own');
  await user.press('Enter', 1, { ctrl: true });
  await at(2);
  await user.type('Anyone');
  assert.equal(await done(), 'Done, next');
  await user.press('Enter');
  await user.type('with an order');
  await at(2);

  // Forward first, past the one that was skipped, with the next box ready to write in.
  await leadsTo('Is a photo enough?');
  await user.press('Enter', 1, { ctrl: true });
  await at(3);
  assert.equal(await focused(), 'own');
  await until(async () => (await page.prepared()).answers.who?.text === 'Anyone\nwith an order', 'the server to keep both lines');
  // With nothing in it there is nothing to close.
  await user.press('Enter', 1, { ctrl: true });
  await at(3);
  await user.click('[data-option=A]');
  await user.click('[data-key=done]');
  await at(4);
  assert.equal(await focused(), 'own');
  await user.type('Only its label');
  await leadsTo('When is the money returned?');
  await user.press('Enter', 1, { meta: true });
  await at(1);

  // With none left it stays, and says so.
  await user.click('[data-option=B]');
  assert.deepEqual([await done(), await sees('[data-key=next]')], ['Done', false]);
  await user.click('#own');
  await user.type('for now');
  await user.press('Enter', 1, { ctrl: true });
  await at(1);
  assert.equal(await focused(), 'done');
  await user.click('[data-key=done]');
  await at(1);
  assert.deepEqual((await page.prepared()).answers, { who: { text: 'Anyone\nwith an order' }, photo: { option: 'A' }, box: { text: 'Only its label' }, when: { option: 'B', text: 'for now' } });
  // However much they write and however low the window is, what is under the box stays on screen.
  await user.resize(1000, 600);
  await user.click('#own');
  await user.type(' and a lot more'.repeat(40));
  const { under, footer } = await user.read(() => ({ under: document.querySelector('#next').getBoundingClientRect().bottom, footer: document.querySelector('#footer').getBoundingClientRect().top }));
  assert.ok(under <= footer, `it ends at ${under}, and the footer starts at ${footer}`);
  // Nothing was sent by it.
  assert.deepEqual(page.board.questions.map(q => q.sent), [null, null, null, null]);
});

test('in a browser, the way to the next question is a short link that names it only in its tooltip, apart from Done, next, and the actions under a question fit on one line, in English and Spanish', { skip: noBrowser }, async t => {
  const said = {
    en: { next: 'Next', named: 'Next:', doneNext: 'Done, next', willSplit: 'To be taken to a grilling of its own' },
    es: { next: 'Siguiente', named: 'Siguiente:', doneNext: 'Listo, siguiente', willSplit: 'Se llevará a su propio grilling' },
  };
  for (const [language, words] of Object.entries(said)) {
    const questions = [...withLost.questions, { id: 'box', title: 'Is the box needed?', ...choice('A', 'Yes', 'No') }];
    const board = await begin({ ...withLost, language, questions }), { root, url } = board;
    await splitLost(board);
    const user = await openBrowser(join(root, `profile-${language}`), url);
    t.after(() => user.close());
    const { text, shows } = eyes(user);
    const titled = title => user.until(s => document.querySelector('main h2')?.textContent === s, title);
    const open = async id => {
      await user.read(key => document.querySelector(`#list [data-key=${key}]`).click(), id);
      await titled(questions.find(q => q.id === id).title);
    };
    // How a button looks: the line under its words and its colours.
    const look = selector => user.read(s => { const { textDecorationLine, color, backgroundColor } = getComputedStyle(document.querySelector(s)); return { underline: textDecorationLine, color, backgroundColor }; }, selector);

    // It says only where it goes, and the question it goes to is in its tooltip and its name.
    await open('who');
    const next = await user.read(() => document.querySelector('[data-key=next]').title);
    assert.match(next, new RegExp(`^${words.named} `));
    const title = next.slice(words.named.length + 1);
    assert.equal(await text('[data-key=next]'), words.next);
    assert.deepEqual(await user.accessible('[data-key=next]'), { role: 'button', name: next, description: undefined });

    // It goes to the same question as Done, next, which looks otherwise: a link beside the main button.
    await user.click('[data-key=next]');
    await titled(title);
    await open('who');
    await user.click('[data-option=A]');
    assert.equal(await text('[data-key=done]'), words.doneNext);
    const [done, onward] = [await look('[data-key=done]'), await look('[data-key=next]')];
    assert.deepEqual([done.underline, onward.underline], ['none', 'underline']);
    assert.notEqual(done.backgroundColor, onward.backgroundColor);
    assert.notEqual(done.color, onward.color);
    await user.click('[data-key=done]');
    await titled(title);

    // What can be done with a question is on one line under it, and none of it on two, at every width the board supports, with the list open.
    // Split off is prepared on one of them, which leaves what it will do and the way to take it back.
    await open('box');
    await user.click('[data-key=split]');
    await shows('#next', words.willSplit);
    for (const [width, height] of [[1000, 600], [1400, 900], [2400, 1300]]) for (const id of ['who', 'mails', 'when', 'box']) {
      await user.resize(width, height);
      await user.until(w => innerWidth === w, width);
      // The columns take their width as they slide.
      await sleep(400);
      await open(id);
      const lines = await user.read(() => {
        const range = document.createRange(), tops = new Set(), all = document.createTreeWalker(document.querySelector('#next'), NodeFilter.SHOW_TEXT);
        for (let node = all.nextNode(); node; node = all.nextNode()) if (node.textContent.trim()) {
          range.selectNodeContents(node);
          for (const { top } of range.getClientRects()) tops.add(Math.round(top));
        }
        return { said: [...document.querySelector('#next').children].map(one => one.textContent), tops: tops.size };
      });
      assert.equal(lines.tops, 1, `${lines.said.join(' · ')} in ${language}, on ${id} at ${width} by ${height}`);
    }
    await user.resize(1400, 900);
  }
});

test('what the user chose for the board holds in every grilling, whatever its repo', async () => {
  const { root, cwd, ok } = machine(), first = await ok(['start'], returns), page = await openPage(first.url);
  assert.deepEqual(page.board.settings, { nextOnPick: false });
  assert.equal((await page.choose({ nextOnPick: true })).status, 200);
  await page.until(b => b.settings.nextOnPick);

  // Another repo, another port and another server.
  const elsewhere = join(root, 'elsewhere');
  mkdirSync(elsewhere);
  const other = await openPage((await ok(['start'], returns, elsewhere)).url);
  assert.deepEqual(other.board.settings, { nextOnPick: true });
  await other.choose({ nextOnPick: false });
  await other.until(b => !b.settings.nextOnPick);
  assert.deepEqual((await openPage((await ok(['start'], returns)).url)).board.settings, { nextOnPick: false });

  // The agent has no use for it, and it is no grilling of the repo.
  assert.equal((await ok(['show', first.grilling])).settings, undefined);
  assert.deepEqual((await ok(['list'])).map(one => one.title), [returns.title, returns.title]);
  assert.deepEqual(readdirSync(cwd), []);
  // Only the page chooses, and only what there is to choose.
  for (const wrong of [{}, { nextOnPick: 'yes' }, { nextOnPick: null }, null]) assert.equal((await page.choose(wrong)).status, 409);
  assert.equal((await fetch(new URL('/settings', first.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"nextOnPick":true}' })).status, 403);
  assert.deepEqual((await openPage(first.url)).board.settings, { nextOnPick: false });
});

test('a board whose settings can not be read opens as if nothing had been chosen', async () => {
  const { home, ok } = machine();
  mkdirSync(join(home, '.grill-board'));
  writeFileSync(join(home, '.grill-board', 'settings.json'), '{"nextOn');
  const page = await openPage((await ok(['start'], returns)).url);
  assert.deepEqual(page.board.settings, { nextOnPick: false });
  await page.choose({ nextOnPick: true });
  await page.until(b => b.settings.nextOnPick);
});

// Four questions on the board, and what a test needs to follow the user from one to another.
async function beginPicking(t) {
  const ask = (id, title) => ({ id, title, ...choice('A', 'Yes', 'No') });
  const board = await begin({ ...returns, questions: [when, who, ask('photo', 'Is a photo enough?'), ask('box', 'Is the box needed?')] }), { root, url, page } = board;
  const user = await openBrowser(join(root, 'profile'), url), { text } = eyes(user);
  t.after(() => user.close());
  const answers = async () => Object.fromEntries(Object.entries((await page.prepared()).answers).map(([id, answer]) => [id, answer.option ?? answer]));
  return {
    ...board, user,
    turnOn: async () => { await user.click('#next-on-pick'); await page.until(b => b.settings.nextOnPick); },
    comesTo: n => user.until(n => document.querySelector('.number').textContent.startsWith(`Q${n}`), n),
    // Long enough for it to have moved, if it was going to.
    stays: async n => { await sleep(1000); assert.match(await text('.number'), new RegExp(`^Q${n}`)); },
    picked: () => user.read(() => [...document.querySelectorAll('.option[aria-pressed=true]')].map(o => o.dataset.option)),
    focused: () => user.read(() => document.activeElement.dataset.key),
    kept: wanted => until(async () => JSON.stringify(await answers()) === JSON.stringify(wanted), `the server to keep ${JSON.stringify(wanted)}`),
  };
}

test('in a browser, picking an option goes to the next question without an answer, once the user turns it on', { skip: noBrowser }, async t => {
  const { user, turnOn, comesTo, stays, picked, focused, kept, url, root, page } = await beginPicking(t), { text } = eyes(user);
  const isOn = who => who.read(() => document.querySelector('#next-on-pick').checked);

  // Off until then, and the board stays where it is.
  assert.deepEqual([await isOn(user), await text('label:has(#next-on-pick)')], [false, 'Next on pick']);
  await user.click('[data-option=A]');
  await stays(1);
  assert.deepEqual([await picked(), await focused()], [['A'], 'option-A']);
  // A double click takes it back and picks it again.
  await user.click('[data-option=A]', { times: 2 });
  assert.deepEqual(await picked(), ['A']);
  await user.click('[data-option=A]', { times: 3 });
  await kept({});

  // On, it goes forward from the one on screen, and the option is seen as chosen before.
  await turnOn();
  await user.click('[data-key=who]');
  await user.read(() => {
    window.seen = [];
    new MutationObserver(() => {
      const now = [document.querySelector('.number').textContent.slice(0, 2), document.querySelector('.option[aria-pressed=true]')?.dataset.option ?? null];
      if (String(window.seen.at(-1)?.now) !== String(now)) window.seen.push({ now, at: performance.now() });
    }).observe(document.querySelector('main'), { subtree: true, childList: true, attributes: true });
  });
  await user.click('[data-option=B]');
  await comesTo(3);
  const seen = await user.read(() => window.seen);
  assert.deepEqual(seen.map(({ now }) => now), [['Q2', 'B'], ['Q3', null]]);
  assert.ok(seen[1].at - seen[0].at > 250, `it was seen for ${seen[1].at - seen[0].at} ms`);
  assert.deepEqual([await picked(), await focused()], [[], 'question']);

  // Then to the first one that was skipped, and with none left it stays.
  await user.click('[data-option=A]');
  await comesTo(4);
  await user.click('[data-option=A]');
  await comesTo(1);
  await user.click('[data-option=B]');
  await stays(1);
  await kept({ who: 'B', photo: 'A', box: 'A', when: 'B' });
  assert.deepEqual([await picked(), await focused()], [['B'], 'option-B']);

  // A board opened later has it too, and one that is open sees it change.
  const other = await openBrowser(join(root, 'other'), url);
  t.after(() => other.close());
  assert.equal(await isOn(other), true);
  await page.choose({ nextOnPick: false });
  for (const who of [user, other]) await who.until(() => !document.querySelector('#next-on-pick').checked);
});

test('in a browser, the board goes on to the next question only for an option picked where there was no answer', { skip: noBrowser }, async t => {
  const { user, turnOn, comesTo, stays, kept, picked, ok, grilling } = await beginPicking(t);
  await turnOn();
  await user.click('[data-option=A]');
  await comesTo(2);
  // Another option, none, and one that qualifies what was written.
  await user.click('[data-key=when]');
  await user.click('[data-option=B]');
  await stays(1);
  await user.click('[data-option=B]');
  await stays(1);
  await kept({});
  await user.click('#own');
  await user.type('By hand');
  await user.click('[data-option=B]');
  await stays(1);
  await kept({ when: 'B' });
  // What isn't an option, and an option in place of it.
  await user.click('[data-key=who]');
  for (const key of ['move', 'split', 'build']) {
    await user.click(`main [data-key=${key}]`);
    await stays(2);
    await user.click('[data-option=A]');
    await stays(2);
    await user.click('[data-option=A]');
    await kept({ when: 'B' });
  }
  // Changing their mind at once, or going to do something else, keeps them where they are.
  await user.read(() => { for (const key of 'AB') { const option = document.querySelector(`[data-option=${key}]`); option.focus(); option.click(); } });
  await stays(2);
  assert.deepEqual(await picked(), ['B']);
  await user.click('[data-option=B]');
  await user.read(() => { document.querySelector('[data-option=A]').click(); document.querySelector('#comment').focus(); });
  await stays(2);
  await user.click('[data-option=A]');
  await user.read(() => { document.querySelector('[data-option=A]').click(); document.querySelector('[data-key=edit-axes]').click(); });
  await stays(2);
  await user.press('Escape');
  await user.click('[data-option=A]');
  await user.read(() => { document.querySelector('[data-option=A]').click(); document.querySelector('[data-key=box]').click(); });
  await stays(4);
  // Nor does reopening what was decided.
  await user.click('#footer .main');
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await user.click('[data-key=when]');
  await user.until(() => document.querySelector('#next [data-key=move]')?.textContent === 'Reopen');
  await user.click('#next [data-key=move]');
  await stays(1);
});

test('in a browser, neither a double click nor a repeated key answers the question that comes next', { skip: noBrowser }, async t => {
  const { user, turnOn, comesTo, stays, kept, picked, focused, ok, grilling } = await beginPicking(t);
  await turnOn();
  // The second click comes while the option is seen as chosen, or once the next question is there.
  await user.click('[data-option=A]', { times: 2 });
  await comesTo(2);
  await stays(2);
  await kept({ when: 'A' });
  assert.deepEqual([await picked(), await focused()], [[], 'question']);
  await user.click('[data-option=A]', { times: 2, gap: 900 });
  await stays(3);
  await kept({ when: 'A', who: 'A' });
  assert.deepEqual(await picked(), []);
  // By then something else can be on that spot. A click of its own works.
  const clickSwitch = detail => user.read(detail => {
    const toSwitch = document.querySelector('#next-on-pick');
    toSwitch.dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }));
    return toSwitch.checked;
  }, detail);
  await user.click('[data-key=who]');
  await user.click('[data-option=A]');
  await kept({ when: 'A' });
  await user.click('[data-option=A]');
  await comesTo(3);
  assert.equal(await clickSwitch(2), true);
  assert.deepEqual([await clickSwitch(1), await clickSwitch(1)], [false, true]);

  // The same with the key pressed again, and with the key held down.
  const focus = key => user.read(k => document.querySelector(`[data-option=${k}]`).focus(), key);
  // What comes from the agent meanwhile changes nothing of it.
  await focus('B');
  await Promise.all([user.press('Enter', 2), ok(['publish', grilling], { replies: [{ question: 'photo', text: 'One is enough' }] })]);
  await comesTo(4);
  await user.press('Enter', 2);
  await user.press(' ', 2);
  await stays(4);
  await kept({ when: 'A', who: 'A', photo: 'B' });
  await user.click('[data-key=photo]');
  await user.click('[data-option=B]');
  await kept({ when: 'A', who: 'A' });
  await focus('B');
  await user.press('Enter', 12, { held: true, gap: 80 });
  await stays(4);
  await kept({ when: 'A', who: 'A', photo: 'B' });
  assert.deepEqual([await picked(), await focused()], [[], 'question']);
  // From there, the keyboard goes on into the question.
  await user.press('Tab');
  assert.equal(await user.read(() => document.querySelector('main').contains(document.activeElement)), true);
  // Held, a key that picks nothing does what it always does.
  await focus('A');
  await user.press('Tab', 2, { held: true });
  assert.equal(await focused(), 'own');

  // In the last one, neither takes back what was just picked.
  await focus('B');
  await user.press(' ', 2);
  await stays(4);
  await kept({ when: 'A', who: 'A', photo: 'B', box: 'B' });
  await user.press(' ');
  await kept({ when: 'A', who: 'A', photo: 'B' });
  await user.press('Enter', 12, { held: true, gap: 80 });
  await stays(4);
  await kept({ when: 'A', who: 'A', photo: 'B', box: 'B' });
  await user.click('[data-option=B]');
  await kept({ when: 'A', who: 'A', photo: 'B' });
  await user.click('[data-option=A]', { times: 2, gap: 900 });
  await stays(4);
  await kept({ when: 'A', who: 'A', photo: 'B', box: 'A' });
});

test('in a browser, nothing the user does with a prototype takes them to the next question', { skip: noBrowser }, async t => {
  const { root, url, page } = await beginPrototype({ variants }), user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  await page.choose({ nextOnPick: true });
  await page.until(b => b.settings.nextOnPick);
  const stays = async () => { await sleep(1000); assert.match(await user.read(() => document.querySelector('.number').textContent), /^Q1/); };
  await user.click('[data-key=form]');
  await user.click('[data-key=see-prototype]');
  await user.click('[data-key=variant-B]');
  for (const key of ['accept', 'discard-prototype']) {
    await user.click(`#prototype-actions [data-key=${key}]`);
    await stays();
    await user.click(`#prototype-actions [data-key=undo-${key}]`);
    await stays();
  }
  // An option picked in the question goes on, even when it accepts its variant.
  await user.click('[data-key=close-prototype]');
  await user.click('[data-option=B]');
  await user.until(() => document.querySelector('.number').textContent.startsWith('Q2'));
  assert.deepEqual((await page.prepared()).answers, { form: { accept: 'B', version: 1 } });
});

test('the page says how to go on by itself to the next question in Spanish too', async () => {
  const { page } = await begin({ ...returns, language: 'es' });
  assert.equal(page.board.texts.nextOnPickHint, 'Pasar a la siguiente pregunta al elegir una opción');
});

test('the page says what hides the body of the question in Spanish too', async () => {
  const { page } = await begin({ ...returns, language: 'es' });
  assert.equal(page.board.texts.toggleBody, 'Mostrar u ocultar el cuerpo de la pregunta');
});

// The settings of the board that are in sight, in order, each with what it says and the state of what it has waiting, or null if there are none.
const settingsIn = user => user.read(() => document.querySelector('body > header #settings')?.checkVisibility()
  ? [...document.querySelectorAll('#settings > *')].filter(one => one.checkVisibility()).map(one => [one.querySelector('[role=img]')?.ariaLabel, one.textContent].filter(Boolean).join(': ')) : null);
// Each setting is on one line, whole, and in the header over nothing else, at every width the board supports, with the list open or closed. It leaves the list open.
async function settingsFit(user) {
  for (const [width, height] of [[1000, 600], [1400, 900], [2400, 1300]]) for (const listHidden of [true, false]) {
    await user.resize(width, height);
    await user.until(w => innerWidth === w, width);
    if (await user.read(() => document.body.classList.contains('list-hidden')) !== listHidden) await user.click('#toggle');
    const wrong = await user.read(() => {
      const lines = one => {
        const range = document.createRange(), tops = new Set();
        for (const text of [one, ...one.querySelectorAll('*')].flatMap(e => [...e.childNodes]).filter(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) {
          range.selectNodeContents(text);
          for (const { top } of range.getClientRects()) tops.add(Math.round(top));
        }
        return tops.size;
      };
      const header = document.querySelector('body > header').getBoundingClientRect(), seen = all => [...all].filter(one => one.checkVisibility() && one.id !== 'progress');
      const overlap = (a, b) => a.left < b.right - 1 && b.left < a.right - 1;
      const among = all => all.flatMap((a, i) => all.slice(i + 1).filter(b => overlap(a.getBoundingClientRect(), b.getBoundingClientRect())).map(b => `${a.id || a.tagName} over ${b.id || b.tagName}`));
      const settings = seen(document.querySelectorAll('#settings > :is(label, button)'));
      return [
        ...settings.filter(one => lines(one) !== 1).map(one => `${one.textContent} is on ${lines(one)} lines`),
        ...settings.filter(one => one.scrollWidth > one.clientWidth + 1).map(one => `${one.textContent} is cut`),
        ...seen(document.querySelectorAll('#settings > *')).filter(one => { const { left, right } = one.getBoundingClientRect(); return left < header.left || right > header.right; }).map(one => `${one.textContent} is out of the header`),
        ...among(seen(document.querySelector('body > header').children)), ...among(seen(document.querySelectorAll('#settings > *'))),
      ];
    });
    assert.deepEqual(wrong, [], `at ${width} by ${height}, with the list ${listHidden ? 'closed' : 'open'}`);
  }
  // As the browser was.
  await user.resize(1400, 900);
}

test('in a browser, the settings of the whole board are in its header, in every view, while the grilling can be answered', { skip: noBrowser }, async t => {
  const board = await begin({ ...returns, questions: [when, name] }), { root, ok, url, grilling, page } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { appears, goes } = eyes(user), settings = () => settingsIn(user);
  const focused = () => user.read(() => document.activeElement.dataset.key);

  // In the header, with a short label each, and nothing of them above the options.
  assert.deepEqual(await settings(), ['Axes', 'Next on pick']);
  assert.equal(await user.read(() => document.querySelectorAll('main :is(#next-on-pick, [data-key=edit-axes])').length), 0);
  // The full sentence is the tooltip of each one and what a screen reader says of it.
  const sentences = { switch: 'Go to the next question when I pick an option', axes: 'Change what the options are rated on' };
  assert.deepEqual(await user.accessible('#next-on-pick'), { role: 'switch', name: 'Next on pick', description: sentences.switch });
  assert.deepEqual(await user.accessible('[data-key=edit-axes]'), { role: 'button', name: 'Axes', description: sentences.axes });
  const tooltip = async (selector, across) => {
    const [x, y] = await user.point(selector, across);
    return user.read((x, y) => document.elementFromPoint(x, y).closest('[title]')?.title, x, y);
  };
  assert.deepEqual([await tooltip('#next-on-pick'), await tooltip('label:has(#next-on-pick)', 0.8), await tooltip('[data-key=edit-axes]')], [sentences.switch, sentences.switch, sentences.axes]);

  // In a question of taste, and in every view.
  await user.click('[data-key=name]');
  await appears('[data-option=B]');
  assert.deepEqual(await settings(), ['Axes', 'Next on pick']);
  for (const view of ['#to-decisions', '#to-graph', '[data-key=to-end]']) {
    await user.click(view);
    await appears(view === '[data-key=to-end]' ? '#decisions' : view.replace('to-', ''));
    assert.deepEqual(await settings(), ['Axes', 'Next on pick'], view);
  }
  await user.click('[data-key=leave-end]');
  await goes('#decisions');

  // The switch works from there, with the mouse or the keyboard, and keeps the focus.
  await user.click('#next-on-pick');
  await page.until(b => b.settings.nextOnPick);
  assert.equal(await focused(), 'next-on-pick');
  await user.press(' ');
  await page.until(b => !b.settings.nextOnPick);
  assert.deepEqual([await focused(), await user.read(() => document.querySelector('#next-on-pick').checked)], ['next-on-pick', false]);

  // The axes open the same dialog, and what is waiting to be rated on is beside them, with its state.
  await user.click('[data-key=edit-axes]');
  await appears('#axes');
  await user.read(() => { document.querySelector('#axes textarea').value = 'Cost\nSpeed'; });
  await user.click('#axes .main');
  await goes('#axes');
  assert.deepEqual(await settings(), ['Axes', 'Answered, not sent: To be rated on: Cost, Speed', 'Next on pick']);
  assert.equal(await focused(), 'edit-axes');
  assert.deepEqual((await page.prepared()).axes, ['Cost', 'Speed']);
  await user.press('Enter');
  await appears('#axes');
  assert.equal(await user.read(() => document.querySelector('#axes textarea').value), 'Cost\nSpeed');
  await user.press('Escape');
  await goes('#axes');
  assert.equal(await focused(), 'edit-axes');
  // Opened from what is about to be sent, the focus goes back there, though it was made again.
  await user.click('[data-key=review]');
  await user.click('[data-key=row-axes]');
  await appears('#axes');
  await user.read(() => { document.querySelector('#axes textarea').value = 'Cost\nSpeed\nRisk'; });
  await user.click('#axes .main');
  await goes('#axes');
  await user.until(() => document.activeElement.dataset.key === 'row-axes');
  assert.deepEqual((await page.prepared()).axes, ['Cost', 'Speed', 'Risk']);
  await user.press('Escape');
  await settingsFit(user);

  // Sent, they can't be changed until the agent has rated on them.
  await user.click('[data-key=send]');
  const send = await ok(['wait', grilling]);
  assert.deepEqual(send.axes, ['Cost', 'Speed', 'Risk']);
  await user.until(() => !document.querySelector('[data-key=edit-axes]')?.checkVisibility());
  assert.deepEqual(await settings(), ['The agent is on it: To be rated on: Cost, Speed, Risk', 'Next on pick']);
  await ok(['publish', grilling], { send: send.send, ratings: { when: { A: { Cost: 'good' }, B: { Cost: 'fair' } } } });
  await user.until(() => document.querySelector('[data-key=edit-axes]')?.checkVisibility());
  assert.deepEqual(await settings(), ['Axes', 'Next on pick']);

  // With nothing open, and with everything decided.
  await user.click('[data-key=when]');
  await user.click('[data-option=A]');
  await user.click('[data-key=name]');
  await user.click('[data-option=A]');
  await user.click('[data-key=send]');
  const answers = await ok(['wait', grilling]);
  await appears('#preparing');
  assert.deepEqual(await settings(), ['Axes', 'Next on pick']);
  await ok(['publish', grilling], { send: answers.send });
  await user.until(() => document.querySelector('[data-key=name] .i-decided'));
  assert.deepEqual(await settings(), ['Axes', 'Next on pick']);

  // Not in a finished grilling, until it goes on.
  await finish(board);
  await user.until(() => !document.querySelector('#settings').checkVisibility());
  assert.equal(await settings(), null);
  await finish(board, { reopen: true });
  await user.until(() => document.querySelector('#settings').checkVisibility());
  assert.deepEqual(await settings(), ['Axes', 'Next on pick']);
});

test('in a browser, the settings of the board say the same in Spanish, and fit in its header while the agent works', { skip: noBrowser }, async t => {
  const { root, url, ok, grilling, page } = await begin({ ...returns, language: 'es' });
  // What the agent says it is doing takes room in the header too.
  await page.send([{ question: 'when', option: 'A' }]);
  await ok(['wait', grilling]);
  await ok(['report', grilling], 'Buscando en el código quién paga al transportista cuando el paquete se pierde');
  await page.prepare({ axes: ['Coste', 'Rapidez', 'Riesgo para el cliente'] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  await user.until(() => document.querySelector('#doing').textContent);
  assert.deepEqual(await settingsIn(user), ['Ejes', 'Respondida, sin enviar: Se valorarán en: Coste, Rapidez, Riesgo para el cliente', 'Avanzar al elegir']);
  assert.deepEqual(await user.accessible('#next-on-pick'), { role: 'switch', name: 'Avanzar al elegir', description: 'Pasar a la siguiente pregunta al elegir una opción' });
  assert.deepEqual(await user.accessible('[data-key=edit-axes]'), { role: 'button', name: 'Ejes', description: 'Cambiar en qué se valoran las opciones' });
  await settingsFit(user);
});

// What the user sees of the question on screen: what scrolls in the main area, what of the
// question is seen whole, whether the end of the last option and the start of the one with the
// focus are in sight, and where the footer is. An edge is in sight inside the area with nothing
// over it. With `to`, the area that holds the question scrolls there first, and the page is drawn again.
const questionView = (user, to) => user.read(async y => {
  const main = document.querySelector('main'), h2 = main.querySelector('h2');
  const scrolls = [...main.querySelectorAll('*')].filter(e => e.localName !== 'textarea' && /auto|scroll/.test(getComputedStyle(e).overflowY));
  const area = scrolls.find(e => e.contains(h2)) ?? main;
  if (y !== null) {
    area.scrollTop = y;
    await new Promise(drawn => requestAnimationFrame(() => requestAnimationFrame(drawn)));
  }
  const box = area.getBoundingClientRect(), inside = (e, x, at) => e.contains(document.elementFromPoint(x, at));
  const inSight = (e, edge) => { const r = e.getBoundingClientRect(), line = edge === 'top' ? r.top + 1 : r.bottom - 1; return r.height > 0 && line > box.top && line < box.bottom && inside(e, r.left + Math.min(r.width / 2, 20), line); };
  const whole = e => inSight(e, 'top') && inSight(e, 'bottom');
  let pinned = h2;
  while (pinned !== area && getComputedStyle(pinned).position !== 'sticky') pinned = pinned.parentElement;
  const edge = getComputedStyle(pinned), options = [...main.querySelectorAll('.option')];
  return {
    scrolls: scrolls.length, together: area.contains(options.at(-1)) && !area.contains(document.querySelector('#actions')), scrolled: area.scrollTop, scrollable: area.scrollHeight > area.clientHeight,
    whole: Object.fromEntries(['.number', 'h2', '.body', '.origin', '#affects'].map(s => [s, whole(main.querySelector(s))])), lastOption: options.length > 0 && inSight(options.at(-1), 'bottom'), focused: inSight(document.activeElement, 'top'),
    edge: pinned !== area && edge.borderBottomStyle !== 'none' && edge.borderBottomColor !== 'rgba(0, 0, 0, 0)', footer: Math.round(document.querySelector('#actions').getBoundingClientRect().top),
  };
}, to ?? null);

test('in a browser, the question and its options scroll together, with the question pinned at the top', { skip: noBrowser }, async t => {
  const titles = ['On inspection', 'On the carrier scan', 'On delivery', 'On the next day', 'At the end of the week', 'When the bank says', 'When the customer asks', 'After a call', 'After a review', 'Never'];
  const asked = {
    options: titles.map((title, i) => ({ key: 'ABCDEFGHIJ'[i], title, detail: `About ${title.toLowerCase()}, and what it means for the shop and its customers.`, ratings: { Speed: 'good', Risk: 'fair' }, ...(i && { whyNot: `${title} costs more.` }) })),
    topic: 'Money', recommended: 'A', why: 'It ends most complaints.', weakPoint: 'Some parcels arrive broken.',
  };
  const many = { id: 'many', title: 'When to refund?', body: 'It takes days today.', ...asked };
  const long = { id: 'long', title: 'How is it checked?', body: Array.from({ length: 40 }, (_, i) => `Step ${i + 1} of what the team does with a parcel.`).join('\n'), ...asked };
  const { root, ok, url, grilling, page } = await begin({ ...returns, questions: [many, long, { ...lost, dependsOn: ['many'] }] });
  // A decision that hangs on the first question, which is reopened: it says what it affects.
  for (const answer of [{ question: 'many', option: 'A' }, { question: 'lost', option: 'A' }, { question: 'many', reopen: true }]) {
    await page.send([answer]);
    await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send, ...(answer.reopen && { replies: [{ question: 'many', text: 'Q3 only fits with A.' }] }) });
  }
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  // From the list, even while it is closed.
  const box = { id: 'box', title: 'Is the box needed?', ...choice('A', 'Yes', 'No'), dependsOn: ['many'] };
  const open = async id => {
    await user.read(key => document.querySelector(`#list [data-key=${key}]`).click(), id);
    await user.until(title => document.querySelector('main h2').textContent === title, { many, long, box }[id].title);
  };

  for (const [width, height] of [[1000, 600], [1400, 900], [2400, 1300]]) for (const listHidden of [false, true]) {
    const at = `at ${width} by ${height}, with the list ${listHidden ? 'closed' : 'open'}`;
    await user.resize(width, height);
    await user.until(w => innerWidth === w, width);
    if (await user.read(() => document.body.classList.contains('list-hidden')) !== listHidden) await user.click('#toggle');
    await sleep(400);

    // One scroll holds the question and its options, with the footer outside it.
    await open('many');
    await user.until(() => document.querySelector('#affects')?.textContent);
    const top = await questionView(user, 0);
    assert.deepEqual([top.scrolls, top.together, top.scrollable, top.edge], [1, true, true, false], at);
    // The edge shows only once the question is pinned and something passes under it.
    assert.equal((await questionView(user, 5)).edge, false, at);
    assert.deepEqual(top.whole, { '.number': true, h2: true, '.body': true, '.origin': true, '#affects': true }, at);
    // At its end, the question is pinned with an edge, and what it comes from and what it affects are gone.
    const end = await questionView(user, 1e6);
    assert.deepEqual([end.whole, end.lastOption, end.edge, end.footer], [{ '.number': true, h2: true, '.body': true, '.origin': false, '#affects': false }, true, true, top.footer], at);

    // Another question starts at its top. A long one leaves only its first line and title pinned.
    await open('long');
    assert.equal((await questionView(user)).scrolled, 0, at);
    const longEnd = await questionView(user, 1e6);
    assert.deepEqual([longEnd.whole['.number'], longEnd.whole.h2, longEnd.whole['.body'], longEnd.lastOption, longEnd.edge], [true, true, false, true, true], at);
    await open('many');
    assert.equal((await questionView(user)).scrolled, 0, at);

    // Moving through the options with the keyboard, either way, leaves each one in sight.
    for (const id of ['long', 'many']) {
      await open(id);
      await user.read(() => document.querySelector('[data-option=A]').focus());
      const seen = [];
      for (const shift of [false, true]) for (let i = 1; i < titles.length; i++) {
        await user.press('Tab', 1, { shift });
        seen.push(await user.read(() => document.activeElement.dataset.option), (await questionView(user)).focused);
      }
      assert.deepEqual(seen, [...'BCDEFGHIJ', ...'IHGFEDCBA'].flatMap(key => [key, true]), `${id} ${at}`);
      // And going to one from elsewhere too.
      await questionView(user, 1e6);
      await user.read(() => document.querySelector('[data-option=B]').focus());
      assert.equal((await questionView(user)).focused, true, `${id} ${at}`);
    }
  }

  // What the agent publishes meanwhile leaves the question where the user scrolled it, with the focus where it was.
  await open('many');
  await user.read(() => document.querySelector('[data-option=B]').focus());
  const left = (await questionView(user, 1e6)).scrolled;
  await ok(['publish', grilling], { questions: [box] });
  await user.until(() => document.querySelector('.origin').textContent.includes('Is the box needed?'));
  assert.deepEqual([(await questionView(user)).scrolled, await user.read(() => document.activeElement.dataset.option)], [left, 'B']);
  // A foreseen question says what it waits for in the same scroll, below what it comes from.
  await open('box');
  const foreseen = await questionView(user);
  assert.deepEqual([foreseen.scrolls, foreseen.scrolled, foreseen.whole.h2, foreseen.whole['.origin'], foreseen.whole['.body']], [1, 0, true, true, true]);
});

// What of the question is shown, the state of the button that hides its body, whether it is
// beside the title and whether it has the focus.
const bodyView = user => user.read(() => {
  const button = document.querySelector('main [data-key=body]'), h2 = document.querySelector('main h2'), b = button.getBoundingClientRect(), title = h2.getBoundingClientRect();
  const shown = text => [...document.querySelectorAll('main p, main h2')].some(e => e.checkVisibility() && e.textContent.startsWith(text));
  return {
    expanded: button.ariaExpanded, beside: b.left >= title.right - 1 && b.top >= title.top - 1 && b.top < title.top + 32, focused: document.activeElement === button,
    shown: Object.fromEntries(['Q', h2.textContent, 'It takes days', 'Step 1 of', 'Comes from', "It doesn't depend", 'Deciding it helps open', 'These decisions depend on it'].map(text => [text, shown(text)])),
  };
});
// The options with some part in sight, not under what is pinned of the question, by key.
const optionsSeen = user => user.read(() => {
  const box = document.querySelector('#asking').getBoundingClientRect();
  return [...document.querySelectorAll('.option')].filter(o => {
    const r = o.getBoundingClientRect();
    for (let y = Math.max(r.top, box.top) + 1; y < Math.min(r.bottom, box.bottom) - 1; y += 4) if (o.contains(document.elementFromPoint(r.left + 20, y))) return true;
    return false;
  }).map(o => o.dataset.option);
});

test('in a browser, a button beside the title hides and shows the body of the question and where it comes from', { skip: noBrowser }, async t => {
  const titles = ['On inspection', 'On the carrier scan', 'On delivery', 'On the next day', 'At the end of the week', 'When the bank says', 'When the customer asks', 'After a call', 'After a review', 'Never'];
  const asked = {
    options: titles.map((title, i) => ({ key: 'ABCDEFGHIJ'[i], title, detail: `About ${title.toLowerCase()}, and what it means for the shop and its customers.`, ratings: { Speed: 'good', Risk: 'fair' }, ...(i && { whyNot: `${title} costs more.` }) })),
    topic: 'Money', recommended: 'A', why: 'It ends most complaints.', weakPoint: 'Some parcels arrive broken.',
  };
  const many = { id: 'many', title: 'When to refund?', body: 'It takes days today.', ...asked };
  const long = { id: 'long', title: 'How is it checked?', body: Array.from({ length: 40 }, (_, i) => `Step ${i + 1} of what the team does with a parcel.`).join('\n'), ...asked };
  const { root, ok, url, grilling, page } = await begin({ ...returns, questions: [many, long, { ...lost, dependsOn: ['many'] }] });
  // The first question is reopened, and a decision hangs on it: what it affects isn't part of its body.
  for (const answer of [{ question: 'many', option: 'A' }, { question: 'lost', option: 'A' }, { question: 'many', reopen: true }]) {
    await page.send([answer]);
    await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send, ...(answer.reopen && { replies: [{ question: 'many', text: 'Q3 only fits with A.' }] }) });
  }
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const open = async id => {
    await user.read(key => document.querySelector(`#list [data-key=${key}]`).click(), id);
    await user.until(title => document.querySelector('main h2').textContent === title, { many, long, lost }[id].title);
  };
  const press = async () => {
    await user.read(() => document.querySelector('main [data-key=body]').focus({ preventScroll: true }));
    await user.press('Enter');
  };

  // By default the body is shown, and the button beside the title says what it does.
  await open('many');
  await user.until(() => document.querySelector('#affects')?.textContent);
  const all = { Q: true, 'When to refund?': true, 'It takes days': true, 'Step 1 of': false, 'Comes from': false, "It doesn't depend": true, 'Deciding it helps open': true, 'These decisions depend on it': true };
  assert.deepEqual(await bodyView(user), { expanded: 'true', beside: true, focused: false, shown: all });
  assert.deepEqual(await user.accessible('main [data-key=body]'), { role: 'button', name: 'Show or hide the body of the question', description: undefined });

  // With the keyboard, from the title: hidden, it keeps the first line, the title and what the question affects, and the focus stays on the button.
  await user.read(() => document.querySelector('main h2').focus());
  await user.press('Tab');
  await user.until(() => document.activeElement.dataset.key === 'body');
  await user.press('Enter');
  const folded = { ...all, 'It takes days': false, "It doesn't depend": false, 'Deciding it helps open': false };
  assert.deepEqual(await bodyView(user), { expanded: 'false', beside: true, focused: true, shown: folded });
  await user.press(' ');
  assert.deepEqual(await bodyView(user), { expanded: 'true', beside: true, focused: true, shown: all });
  await user.press(' ');
  assert.equal((await bodyView(user)).expanded, 'false');

  // What the agent publishes meanwhile leaves it hidden, with the focus on the button.
  await ok(['publish', grilling], { questions: [{ id: 'box', title: 'Is the box needed?', ...choice('A', 'Yes', 'No'), dependsOn: ['many'] }] });
  await user.until(() => document.querySelector('#answers').textContent.includes('Is the box needed?'));
  assert.deepEqual(await bodyView(user), { expanded: 'false', beside: true, focused: true, shown: folded });

  // Each question opens with its body shown, even the one it was hidden in.
  await open('lost');
  assert.deepEqual(await bodyView(user).then(view => [view.expanded, view.shown['Comes from']]), ['true', true]);
  await press();
  assert.deepEqual(await bodyView(user).then(view => [view.expanded, view.shown['Comes from']]), ['false', false]);
  await open('long');
  assert.deepEqual(await bodyView(user).then(view => [view.expanded, view.shown['Step 1 of']]), ['true', true]);
  await press();
  await open('many');
  assert.deepEqual((await bodyView(user)).shown, all);

  // Hiding it leaves in sight the options the user is looking at, and showing it again the first of them,
  // wherever the question is scrolled, short or long, at every size.
  for (const [width, height] of [[1000, 600], [1400, 900], [2400, 1300]]) for (const id of ['many', 'long']) for (const where of ['top', 'middle', 'end']) {
    const at = `${id} scrolled to its ${where} at ${width} by ${height}`;
    await user.resize(width, height);
    await user.until(w => innerWidth === w, width);
    await open(id);
    // In the middle, the fifth option is halfway down.
    await questionView(user, where === 'top' ? 0 : where === 'end' ? 1e6 : await user.read(() => {
      const area = document.querySelector('#asking'), box = area.getBoundingClientRect();
      return area.scrollTop + document.querySelector('[data-option=E]').getBoundingClientRect().top - box.top - box.height / 2;
    }));
    const seen = await optionsSeen(user);
    // Only at its top can the question leave no option in sight: a long one, or in a low window.
    if (!seen.length) { assert.equal(where, 'top', at); continue; }
    await press();
    await questionView(user);
    const hidden = await optionsSeen(user);
    assert.deepEqual(seen.filter(key => !hidden.includes(key)), [], at);
    await press();
    await questionView(user);
    assert.ok((await optionsSeen(user)).includes(hidden[0]), at);
  }
});

test('in a browser, the actions on a question are named with a short verb, and every action says what it does in its tooltip, in English and Spanish', { skip: noBrowser }, async t => {
  const said = {
    en: {
      sketch: ['Sketch', 'Ask the agent for a sketch that explains it'], asked: 'Sketch it for me',
      prototype: ['Prototype', 'Ask for a prototype to see the options working'], proposed: ['Prototype', 'Build the prototype the agent proposes'],
      split: ['Split off', 'Take it to a grilling of its own'], proposes: 'The agent proposes a prototype:', willBuild: 'A prototype will be asked for', willSplit: 'To be taken to a grilling of its own',
      defer: ['Defer', 'Go on without deciding it for now'], reopen: ['Reopen', 'Open it again to decide it. The agent goes over with you the decisions that depend on it'],
    },
    es: {
      sketch: ['Esquematizar', 'Pedir al agente un esquema que lo explique'], asked: 'Esquematízalo',
      prototype: ['Prototipar', 'Pedir un prototipo para ver las opciones funcionando'], proposed: ['Prototipar', 'Construir el prototipo que propone el agente'],
      split: ['Separar', 'Llevar a su propio grilling'], proposes: 'El agente propone un prototipo:', willBuild: 'Se pedirá un prototipo', willSplit: 'Se llevará a su propio grilling',
      defer: ['Aplazar', 'Seguir sin decidirla por ahora'], reopen: ['Reabrir', 'Abrirla otra vez para decidirla. El agente repasará contigo las decisiones que dependen de ella'],
    },
  };
  const proposal = 'You can only judge it by filling it in.';
  for (const [language, words] of Object.entries(said)) {
    const board = await begin({ ...withForm, language, questions: [form, when, who], prototypes: [{ question: 'form', propose: proposal }] }), { root, url, ok, grilling } = board;
    await settle(board, [{ question: 'who', defer: true }]);
    const user = await openBrowser(join(root, `profile-${language}`), url);
    t.after(() => user.close());
    const shows = (selector, part) => user.until((s, p) => document.querySelector(s)?.textContent.includes(p), selector, part);
    const button = async selector => ({ ...await user.accessible(selector), look: await user.read(s => document.querySelector(s).className, selector) });
    const named = ([name, description]) => ({ role: 'button', name, description, look: 'action' });

    // The agent proposes a prototype: its proposal stays above the button, which takes the verb of the action and is an action like the others.
    await shows('#proto', proposal);
    assert.deepEqual(await button('[data-key=build]'), named(words.proposed));
    assert.equal(await user.read(() => document.querySelector('#proto').textContent), `${words.proposes} ${proposal}${words.proposed[0]}`);
    assert.deepEqual(await button('[data-key=split]'), named(words.split));
    assert.deepEqual(await button('[data-key=draw]'), named(words.sketch));
    assert.deepEqual(await button('[data-key=move]'), named(words.defer));
    await user.click('[data-key=who]');
    await user.until(title => document.querySelector('main h2').textContent === title, who.title);
    assert.deepEqual(await button('[data-key=move]'), named(words.reopen));

    // With no proposal, the same verb asks for one.
    await user.click('[data-key=when]');
    await user.until(title => document.querySelector('main h2').textContent === title, when.title);
    assert.deepEqual(await button('[data-key=build]'), named(words.prototype));

    // What each one does hasn't changed, nor the states they lead to. Sketch asks for a drawing in the same terms, and gets one.
    await user.click('[data-key=split]');
    await shows('#next', words.willSplit);
    await user.click('[data-key=draw]');
    assert.deepEqual(await user.read(() => [...document.querySelectorAll('#thread .pending')].map(p => p.textContent)), [words.asked]);
    await user.click('[data-key=send-only]');
    const sketch = await ok(['wait', grilling]);
    assert.deepEqual([sketch.comments.map(c => [c.question, c.text]), sketch.answers, sketch.splits, sketch.prototypes], [[['when', words.asked]], [], [], []]);
    await ok(['publish', grilling], { send: sketch.send, replies: [{ question: 'when', text: 'Here it is:', drawing: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="200" height="100"/></svg>' }] });
    await user.until(() => document.querySelector('#thread img')?.complete);
    await user.click('[data-key=form]');
    await user.click('[data-key=build]');
    await shows('#proto', words.willBuild);
    await user.click('#footer .main');
    const sent = await ok(['wait', grilling]);
    assert.deepEqual([sent.splits.map(s => s.question), sent.prototypes.map(p => [p.question, p.build])], [['when'], [['form', true]]]);
  }
});

// How the user prepares something and takes it back with its cross, and what the board and the server make of it.
function crosses(user, url) {
  const { shows } = eyes(user);
  const focused = () => user.read(() => document.activeElement?.dataset.key);
  const focus = key => user.read(k => document.querySelector(`[data-key="${k}"]`).focus(), key);
  const kept = (what = {}) => until(async () => isDeepStrictEqual(await draftsAt(url), { ...nothing, ...what }), `the server to keep ${JSON.stringify(what)}`);
  // A cross says nothing in words: Undo is its name and its tooltip. Right before it is the state it takes back, and no button on the board says Undo in words.
  const isCross = async (key, state, where = 'body') => {
    assert.deepEqual(await user.accessible(`${where} [data-key="${key}"]`), { role: 'button', name: 'Undo', description: undefined });
    assert.deepEqual(await user.read((k, w) => { const b = document.querySelector(`${w} [data-key="${k}"]`); return { look: b.className, title: b.title, text: b.textContent, before: b.previousElementSibling.textContent }; }, key, where),
      { look: 'undo', title: 'Undo', text: '', before: state });
    assert.deepEqual(await user.read(() => [...document.querySelectorAll('button')].filter(b => /undo/i.test(b.textContent)).map(b => b.dataset.key)), []);
  };
  // What prepares it gives the focus to its cross, and the cross gives it back. What was prepared is gone from the server too.
  const preparesAndTakesBack = async (key, cross, where, state, prepared) => {
    await focus(key);
    await user.press('Enter');
    await shows(where, state);
    assert.equal(await focused(), cross);
    await isCross(cross, state, where);
    await kept(prepared);
    await user.press('Enter');
    await user.until((s, p) => !document.querySelector(s).textContent.includes(p), where, state);
    assert.equal(await focused(), key);
    await kept();
  };
  return { focused, focus, kept, isCross, preparesAndTakesBack };
}

test('in a browser, all that is prepared and not sent is taken back with a cross named Undo, right after its state, and the focus goes from what prepares it to the cross and back', { skip: noBrowser }, async t => {
  const agent = machine();
  repo(agent);
  const started = await agent.ok(['start'], { ...inRepo, questions: [form, when, who] }), board = { ...agent, ...started, page: await openPage(started.url) }, { root, ok, grilling, url } = board;
  await settle(board, [{ question: 'when', option: 'B' }], { terms: [writtenRefund], adrs: [scan], assumptions: [abroad] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { shows, sees } = eyes(user), { focused, focus, kept, isCross, preparesAndTakesBack } = crosses(user, url);

  // On a question: deferring it, taking it to a grilling of its own and asking for a prototype.
  await user.click('[data-key=who]');
  await preparesAndTakesBack('move', 'undo-move', '#next', 'To be deferred', { answers: { who: { defer: true } } });
  await preparesAndTakesBack('split', 'undo-split', '#next', 'To be taken to a grilling of its own', { answers: { who: { split: true } } });
  await user.click('[data-key=form]');
  await preparesAndTakesBack('build', 'undo-build', '#proto', 'A prototype will be asked for', { answers: { form: { build: true } } });

  // In the decisions: an ADR approved, and a term corrected.
  await user.click('#to-decisions');
  await preparesAndTakesBack('approve-scan', 'undo-scan', '.adr', 'To be approved', { adrs: { scan: { version: 1, approve: true } } });
  await user.click('[data-key=correct-refund]');
  await user.read(() => document.querySelector('#term input').select());
  await user.type('Money back');
  await user.click('#term .main');
  await shows('.term', 'Corrected, not sent');
  await isCross('undo-refund', 'Corrected, not sent');
  await kept({ corrections: { refund: { name: 'Money back' } } });
  await focus('undo-refund');
  await user.press('Enter');
  await user.until(() => !document.querySelector('.term').textContent.includes('Corrected'));
  assert.equal(await focused(), 'correct-refund');
  await kept();

  // Before finishing: an assumption to be decided.
  await user.click('[data-key=to-end]');
  await preparesAndTakesBack('ask-abroad', 'undo-abroad', '.assumption', 'It will become a question', { asks: { abroad: true } });

  // Once sent, none of it can be taken back, and only what was left prepared went.
  await user.click('[data-key=ask-abroad]');
  await user.click('[data-key=who]');
  await user.click('[data-key=move]');
  await user.click('#to-decisions');
  await user.click('[data-key=approve-scan]');
  await shows('#footer', 'Ready to send: 3');
  await user.click('#footer .main');
  const sent = await ok(['wait', grilling]);
  assert.deepEqual([sent.defers.map(d => d.question), sent.approves.map(a => a.adr), sent.asks.map(a => a.assumption), sent.answers, sent.splits, sent.prototypes, sent.corrections, sent.discards],
    [['who'], ['scan'], ['abroad'], [], [], [], [], []]);
  await user.until(() => document.querySelector('.adr [role=img]')?.ariaLabel === 'The agent is on it');
  assert.equal(await sees('.undo'), false);
  await user.click('[data-key=who]');
  await shows('#actions', 'To be deferred');
  assert.equal(await sees('.undo'), false);
});

test('in a browser, a variant accepted, a prototype to be discarded and a question to be grilled with another are taken back with the cross, and the focus goes back to what prepared them', { skip: noBrowser }, async t => {
  const board = await beginPrototype(), { root, url } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { focused, focus, isCross, kept, preparesAndTakesBack } = crosses(user, url);

  // Beside the prototype.
  await user.click('[data-key=form]');
  await user.click('[data-key=see-prototype]');
  await preparesAndTakesBack('accept', 'undo-accept', '#prototype-actions', 'To be accepted: One page', { answers: { form: { accept: 'A', version: 1 } } });
  await preparesAndTakesBack('discard-prototype', 'undo-discard-prototype', '#prototype-actions', 'The prototype will be discarded', { answers: { form: { discard: true } } });
  // Under the question, a variant accepted has no button to go back to: the focus goes to the one that shows the prototype.
  await user.click('#prototype-actions [data-key=accept]');
  await user.click('[data-key=close-prototype]');
  await isCross('undo-accept', 'To be accepted: One page');
  await focus('undo-accept');
  await user.press('Enter');
  await kept();
  assert.equal(await focused(), 'see-prototype');

  // A question that goes with another to its grilling.
  const split = await begin(withLost);
  await splitLost(split);
  const other = await openBrowser(join(split.root, 'profile'), split.url);
  t.after(() => other.close());
  await other.click('[data-key=mails]');
  await crosses(other, split.url).preparesAndTakesBack('join-lost', 'undo-join-lost', '#next', 'To be grilled with Q3', { answers: { mails: { split: true, with: 'lost' } } });
});

test('in a browser, the cross that takes back what is prepared is named in the language of the board', { skip: noBrowser }, async t => {
  const { root, url } = await begin({ ...returns, language: 'es' });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  await user.click('[data-key=move]');
  assert.deepEqual(await user.accessible('[data-key=undo-move]'), { role: 'button', name: 'Deshacer', description: undefined });
  assert.equal(await user.read(() => document.querySelector('[data-key=undo-move]').title), 'Deshacer');
});

// The kind of each control in words, by its id, its key or, with neither, what it says, from the spec: the main button moves the
// grilling on, an action changes something or prepares it for the send, and a link only takes the user somewhere or shows something.
const KINDS = {
  main: ['done', 'send-only', 'accept', 'send', 'finish', 'see-them', 'Use these', 'Use this'],
  action: ['edit-axes', 'move', 'split', 'build', 'draw', 'add', 'discard-prototype', 'approve-scan', 'discard-scan', 'correct-refund', 'ask-abroad', 'pause', 'finish-anyway', 'Cancel', 'Copy'],
  link: ['next', 'see-prototype', 'see-version', 'close-prototype', 'back', 'leave-graph', 'to-end', 'leave-end', 'see-adrs', 'new-reply', 'review', 'Close'],
};
// Another question and the views in the header are links too.
const kindOf = key => /^to-(?!end$)/.test(key) ? 'link' : Object.keys(KINDS).find(kind => KINDS[kind].includes(key));
// What every control in words looks like in an area, in the light theme and in the dark one. List items, options, cards,
// nodes, the choices of a variant and the crosses have looks of their own.
function controlsIn(user) {
  const read = area => user.read(a => [...document.querySelectorAll(`${a} :is(button, a)`)]
    .filter(e => e.textContent.trim() && e.checkVisibility({ visibilityProperty: true }) && !e.closest('#list, .options, #canvas, .row, .decision, .variants, #about'))
    .map(e => {
      const s = getComputedStyle(e);
      return { key: e.id || e.dataset.key || e.textContent.trim(), off: e.ariaDisabled === 'true' || e.disabled, title: e.title,
        look: { underline: s.textDecorationLine, background: s.backgroundColor, border: `${s.borderTopStyle} ${s.borderTopWidth}`, shadow: s.boxShadow, color: s.color, weight: s.fontWeight } };
    }), area);
  return async area => {
    const [light, dark] = [await user.scheme('light').then(() => read(area)), await user.scheme('dark').then(() => read(area))];
    await user.scheme('light');
    return light.map((one, i) => ({ area, ...one, look: { light: one.look, dark: dark[i].look } }));
  };
}

test('in a browser, every control in words is a main button, an action or a link, and each kind looks the same in every area and in both themes', { skip: noBrowser }, async t => {
  const agent = machine(), { root, ok } = agent;
  repo(agent);
  const { grilling, url } = await ok(['start'], { ...inRepo, questions: [form, when, who] });
  const page = await openPage(url), board = { ok, grilling, page };
  await ok(['publish', grilling], { assumptions: [abroad] });
  await settle(board, [{ question: 'when', option: 'B' }, { question: 'form', build: true }], {
    prototypes: [{ question: 'form', file: draw(agent, 'First'), variants, note: 'Both, with one order.' }], terms: [writtenRefund], adrs: [scan],
    replies: [{ question: 'who', text: 'Here it is:', drawing: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="200" height="100"/></svg>' }] });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { appears, goes, shows } = eyes(user), controls = controlsIn(user), seen = [];
  // With the mouse away from all of them.
  const survey = async (...areas) => { await user.point('#title'); for (const area of areas) seen.push(...await controls(area)); };
  const open = async q => {
    await user.click(`#list [data-key=${q.id}]`);
    await user.until(title => document.querySelector('main h2').textContent === title, q.title);
  };

  // Under a question, in its thread, in the header and in the footer, with nothing prepared yet.
  await open(form);
  await shows('#proto', 'See the prototype v1');
  await appears('[data-key=see-version]');
  await survey('body > header', '#actions', 'aside', '#footer');
  // Send all, which can't be used yet, still says why.
  assert.deepEqual(seen.filter(one => one.off).map(one => [one.key, one.title]), [['add', ''], ['send-only', ''], ['send', 'Nothing is prepared to send yet']]);
  // Asked for under the question or in the thread, a prototype and a drawing are the same kind of thing, and look the same.
  await open(who);
  await appears('#thread img');
  await survey('#actions');
  const [build, sketch] = ['build', 'draw'].map(key => seen.find(one => one.key === key).look);
  assert.deepEqual(build, sketch);
  await user.click('#thread .drawing');
  await appears('#drawing');
  await survey('#drawing');
  await user.press('Escape');
  await goes('#drawing');
  // With an answer and a comment.
  await user.click('[data-option=A]');
  await user.click('#comment');
  await user.type('And guests?');
  await appears('[data-key=done]');
  await survey('#actions', 'aside', '#footer');

  // Hovered, or focused with the keyboard, each kind shows it, with enough contrast in both themes.
  const state = key => user.read(k => {
    // The contrast of two colours, and the colour under an element.
    const channels = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? n.slice(0, 3).map(v => v * 255) : n.slice(0, 3); };
    const light = c => { const [r, g, b] = channels(c).map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const ground = e => { for (; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (!/^rgba\(.*, 0\)$/.test(bg)) return bg; } return 'rgb(255, 255, 255)'; };
    const e = document.querySelector(`[data-key="${k}"]`), s = getComputedStyle(e);
    return { look: [s.textDecorationLine, s.textDecorationColor, s.backgroundColor, s.boxShadow, s.color].join(' | '), text: ratio(s.color, ground(e)),
      focused: e.matches(':focus-visible'), outline: s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2 ? ratio(s.outlineColor, ground(e.parentElement)) : 0 };
  }, key);
  for (const scheme of ['light', 'dark']) {
    await user.scheme(scheme);
    for (const key of ['send-only', 'draw', 'next']) {
      const still = await state(key);
      assert.ok(still.text >= 4.5, `${key} in ${scheme}: ${still.text}`);
      await user.point(`[data-key=${key}]`);
      const hovered = await state(key);
      assert.notEqual(hovered.look, still.look, `${key} hovered in ${scheme}`);
      assert.ok(hovered.text >= 4.5, `${key} hovered in ${scheme}: ${hovered.text}`);
      await user.point('main h2');
      await user.read(k => document.querySelector(`[data-key="${k}"]`).focus(), key);
      await user.press('Tab');
      await user.press('Tab', 1, { shift: true });
      const focused = await state(key);
      assert.ok(focused.focused && focused.outline >= 3, `${key} focused in ${scheme}: ${JSON.stringify(focused)}`);
    }
  }
  await user.scheme('light');

  // In the prototype, in the decisions, in the graph and in the dialogs.
  await open(form);
  await user.click('[data-key=see-prototype]');
  await appears('#prototype');
  await survey('#prototype');
  await user.click('[data-key=close-prototype]');
  await user.click('#to-decisions');
  await shows('#decisions', scan.title);
  await survey('#decisions');
  await user.click('[data-key=correct-refund]');
  await appears('#term');
  await survey('#term');
  await user.press('Escape');
  await goes('#term');
  await user.click('#to-graph');
  await appears('#graph');
  await survey('#graph-head');
  await user.click('[data-key=leave-graph]');
  await user.click('#edit-axes');
  await appears('#axes');
  await survey('#axes');
  await user.press('Escape');
  await goes('#axes');

  // In the review, with something to send and then with nothing, and in the dialog that asks before finishing.
  await user.click('[data-key=to-end]');
  await shows('#decisions', abroad.text);
  await survey('#decisions', '#footer');
  await user.click('#footer .main');
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send, replies: [{ question: 'who', text: 'Guests too.' }] });
  await appears('[data-key=finish]');
  await survey('#footer');
  await user.click('[data-key=finish]');
  await appears('#unwritten');
  await survey('#unwritten');
  await user.press('Escape');
  await goes('#unwritten');
  // Paused, the warning has the command to copy.
  await user.click('[data-key=pause]');
  await appears('#lost');
  await survey('#lost');

  // Every control in words is one of the three kinds, and each of them was seen somewhere.
  assert.deepEqual(seen.filter(one => !kindOf(one.key)).map(one => `${one.key} in ${one.area}`), []);
  assert.deepEqual(Object.values(KINDS).flat().filter(key => !seen.some(one => one.key === key)), []);
  for (const scheme of ['light', 'dark']) {
    const looks = ones => [...new Set(ones.map(one => JSON.stringify(one.look[scheme])))];
    const only = (ones, what) => {
      const all = looks(ones);
      assert.equal(all.length, 1, `${what} in ${scheme}:\n${all.map(look => `${look}: ${ones.filter(one => JSON.stringify(one.look[scheme]) === look).map(one => `${one.key} in ${one.area}`).join(', ')}`).join('\n')}`);
      return JSON.parse(all[0]);
    };
    // Each kind looks the same wherever it is, and so does one that can't be used yet, whatever its kind.
    const [main, action, link] = ['main', 'action', 'link'].map(kind => only(seen.filter(one => !one.off && kindOf(one.key) === kind), kind));
    const off = only(seen.filter(one => one.off), 'off');
    assert.equal(new Set([main, action, link, off].map(look => JSON.stringify(look))).size, 4, scheme);
    // A link is underlined words, with no box. An action is a box, as the main button is, and never underlined.
    const box = look => look.background !== 'rgba(0, 0, 0, 0)' || look.shadow !== 'none' || !look.border.startsWith('none');
    assert.deepEqual([link.underline, box(link)], ['underline', false], scheme);
    assert.deepEqual([action.underline, box(action), main.underline, box(main)], ['none', true, 'none', true], scheme);
    assert.notEqual(main.background, action.background, scheme);
  }
});

test('in a browser, while the agent works a line moves under the header and a spinner on the question it is on, and what is locked looks so', { skip: noBrowser }, async t => {
  const board = await begin(), { root, ok, url, grilling, page } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { sees, appears, goes, text, shows, moving, spins } = eyes(user);
  // What moves without end, each kind of thing once.
  const whatMoves = async () => [...new Set(await moving())].sort();
  const mark = key => user.read(k => { const icon = document.querySelector(`[data-key="${k}"] [role=img]`); return [icon.ariaLabel, icon.querySelector('path').getAttribute('d')]; }, key);
  // How an option looks: its colours, its border and whether it has a padlock on screen.
  const look = key => user.read(k => {
    const option = document.querySelector(`[data-option=${k}]`), { color, backgroundColor, borderTopColor, borderTopStyle } = getComputedStyle(option);
    return { color, backgroundColor, border: `${borderTopStyle} ${borderTopColor}`, padlock: Boolean(option.querySelector('.i-locked')?.checkVisibility()) };
  }, key);
  // All that a screen reader is told from now on.
  await user.read(() => {
    window.said = [];
    for (const region of document.querySelectorAll('[role=status], [role=alert], [aria-live]')) new MutationObserver(() => window.said.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
  });

  assert.equal(await sees('#progress'), false);
  const free = await look('A');
  assert.equal(free.padlock, false);
  await user.click('[data-option=B]');
  await user.point('h1');
  const picked = await look('B');
  await user.click('#footer .main');
  const first = await ok(['wait', grilling]);
  await appears('#progress');
  await page.send([{ question: 'who', option: 'A' }]);
  await user.until(() => document.querySelector('[data-key=who] .i-queued'));
  // With nothing left to answer, the question is opened again to look at it.
  await user.click('[data-key=when]');
  await appears('[data-option=B]');

  // The icon of the one the agent is on spins, in the option it was given too, and the one in the queue is still and drawn apart.
  assert.deepEqual(await whatMoves(), ['icon i-working', 'progress']);
  assert.deepEqual([await spins('[data-key=when]'), await spins('[data-key=who]'), await spins('[data-option=B]')], [true, false, true]);
  const [on, queued] = [await mark('when'), await mark('who')];
  assert.match(on[0], /agent is on it/);
  assert.match(queued[0], /^Queued/);
  assert.notEqual(on[1], queued[1]);
  const line = await user.read(() => { const { top, width } = document.querySelector('#progress').getBoundingClientRect(); return { top, width, header: document.querySelector('body > header').getBoundingClientRect().bottom, page: innerWidth }; });
  assert.ok(Math.abs(line.top - line.header) < 4, `the line is at ${line.top}, and the header ends at ${line.header}`);
  assert.equal(line.width, line.page);
  for (const view of ['decisions', 'graph']) {
    await user.click(`#to-${view}`);
    await appears(`#${view}`);
    assert.equal(await sees('#progress'), true);
    assert.deepEqual(await whatMoves(), ['icon i-working', 'progress']);
  }
  assert.deepEqual([await mark('node-when'), await mark('node-who')], [on, queued]);
  assert.deepEqual([await spins('[data-key=node-when]'), await spins('[data-key=node-who]')], [true, false]);
  await user.press('Escape');

  // The one sent stands out as when it was picked, and the rest don't look like ones that can be.
  assert.deepEqual(await look('B'), picked);
  const locked = await look('A');
  assert.equal(locked.padlock, true);
  for (const part of ['color', 'border']) assert.notEqual(locked[part], free[part]);

  // What the agent is doing is on screen, and a screen reader hears only once that it works.
  for (const doing of ['Looking for who pays', 'Reading the orders']) {
    await ok(['report', grilling], doing);
    await shows('#agent', doing);
  }
  assert.deepEqual((await user.read(() => window.said)).filter(said => /working|Looking|Reading/.test(said)), ['The agent is working']);

  await user.reduceMotion();
  assert.deepEqual(await moving(), []);
  // The spinner stands upright, still drawn as it was and apart from the one in the queue.
  assert.deepEqual([await mark('when'), await mark('who')], [on, queued]);
  assert.equal(await user.read(() => getComputedStyle(document.querySelector('[data-key=when] svg')).transform), 'none');
  assert.equal(await sees('#progress'), true);
  const still = await user.read(() => { const { width, transform, backgroundColor } = getComputedStyle(document.querySelector('#progress'), '::before'); return { width: parseFloat(width), transform, backgroundColor }; });
  assert.deepEqual([still.width, still.transform], [line.width, 'none']);
  assert.notEqual(still.backgroundColor, 'rgba(0, 0, 0, 0)');

  // It goes as the agent finishes, and when the user pauses or the agent is lost halfway.
  await ok(['publish', grilling], { send: first.send });
  await goes('#progress');
  await shows('#status', "hasn't read");
  await user.until(() => document.querySelector('[data-key=when] .i-decided'));
  assert.deepEqual(await look('B'), picked);
  assert.equal((await look('A')).padlock, true);
  const second = await ok(['wait', grilling]);
  await appears('#progress');
  await page.pause();
  await goes('#progress');
  assert.equal(await text('#clock'), '');
  await ok(['open', grilling]);
  assert.deepEqual(await ok(['wait', grilling]), second);
  await appears('#progress');
  await stopServer(url);
  await appears('#lost');
  assert.equal(await sees('#progress'), false);
});

test('in a browser, a panel says what comes next once nothing is left to answer, and gives way to the next round', { skip: noBrowser }, async t => {
  const board = await begin({ ...returns, questions: [when, who, lost, { id: 'claim', title: 'How is it <b>claimed</b>?', dependsOn: ['lost'] }, { id: 'mails', title: 'What mails go out?', dependsOn: ['who'] }] });
  const { root, ok, url, grilling } = board, user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { sees, appears, goes, text, shows } = eyes(user);
  const foreseen = () => user.read(() => [...document.querySelectorAll('#preparing li')].map(one => one.textContent));

  // While one question is left, even answered and not sent, the user goes on with it.
  await user.click('[data-option=B]');
  await user.click('#footer .main');
  const first = await ok(['wait', grilling]);
  await shows('#status', 'The agent is working');
  assert.equal(await sees('#preparing'), false);
  await user.click('[data-key=who]');
  await user.click('[data-key=move]');
  await shows('#footer', 'Nothing left to answer');
  assert.equal(await sees('#preparing'), false);

  // With it sent too, the panel takes its place. What waits for a deferred question isn't coming.
  await user.click('#footer .main');
  await appears('#preparing');
  assert.deepEqual([await sees('main'), await sees('#list'), await sees('aside'), await sees('footer')], [false, true, true, true]);
  assert.equal(await text('#preparing h2'), 'The agent is preparing the next round');
  assert.deepEqual(await foreseen(), ['Q3 Who claims a lost parcel?', 'Q4 How is it <b>claimed</b>?']);
  await ok(['report', grilling], 'Looking for who pays the carrier');
  await shows('#preparing', 'Looking for who pays the carrier');
  const at = await text('#preparing .clock');
  assert.match(at, /^\d:\d\d$/);
  await user.until(before => document.querySelector('#preparing .clock').textContent > before, at);

  // The thread says which question it is of, and goes on taking comments.
  assert.match(await text('#thread-title'), /Q2 Who can ask for a return\?/);
  await user.click('#comment');
  await user.type('Ask me again later');
  await user.click('[data-key=send-only]');
  await user.until(() => document.querySelector('#thread .by-user'));
  assert.equal(await sees('#preparing'), true);
  // The other views are still there, and so is the panel after them.
  await user.click('#to-decisions');
  await appears('#decisions');
  assert.equal(await sees('#preparing'), false);
  await user.click('[data-key=back]');
  await appears('#preparing');

  // A question opened from any of them shows in its place, and stays there when the round arrives.
  await user.click('#thread-title .link');
  await goes('#preparing');
  await shows('.number', 'Q2');
  await user.click('#to-graph');
  await user.click('[data-key=node-when]');
  assert.deepEqual([await sees('main'), await sees('#preparing')], [true, false]);
  await ok(['publish', grilling], { send: first.send });
  await user.until(() => document.querySelector('[data-key=when] .i-decided'));
  await shows('#footer', 'Unanswered: 1');
  assert.match(await text('.number'), /^Q1/);
  assert.equal(await text('#thread-title'), 'Thread');

  // Left alone, the panel gives way to the first question by itself, and a reply in the thread beside it stays unread.
  await user.click('[data-key=lost]');
  await user.click('[data-option=A]:enabled');
  await user.click('[data-key=who]');
  await user.click('#footer .main');
  await appears('#preparing');
  const second = await ok(['wait', grilling]);
  await ok(['publish', grilling], { replies: [{ question: 'who', text: 'I will.' }] });
  await shows('#thread', 'I will.');
  await ok(['publish', grilling], { send: second.send, questions: [{ id: 'claim', ...choice('A', 'By email', 'By phone') }] });
  await goes('#preparing');
  assert.equal(await sees('main'), true);
  assert.match(await text('.number'), /^Q4/);
  await shows('#footer', 'Questions with a new reply: 1');

  // With none foreseen that can open, it promises no other round.
  await user.click('[data-option=A]');
  await user.click('#footer .main');
  await appears('#preparing');
  const third = await ok(['wait', grilling]);
  await shows('#preparing h2', 'The agent is going over your answers');
  assert.doesNotMatch(await text('#preparing'), /round/i);
  assert.deepEqual(await foreseen(), []);

  // Whoever is writing in the thread as the round arrives goes on there.
  await user.click('#comment');
  await user.type('By Fri');
  await ok(['publish', grilling], { send: third.send, questions: [{ id: 'photo', title: 'Is a photo enough?', ...choice('A', 'Yes', 'No') }] });
  await goes('#preparing');
  await user.type('day');
  assert.deepEqual(await user.read(() => [document.activeElement.id, document.activeElement.value]), ['comment', 'By Friday']);
  assert.match(await text('.number'), /^Q4/);
});

test('in a browser, the panel is not there while the user writes in the thread, nor with no agent, paused or finishing', { skip: noBrowser }, async t => {
  const board = await begin({ ...returns, questions: [form, name] }), { root, ok, url, grilling, page } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { sees, appears, goes, text, shows } = eyes(user);
  const onQuestion = async () => assert.deepEqual([await sees('#preparing'), await sees('main')], [false, true]);

  // It comes with an answer, even with a prototype to build too, and gives way to that question as it is open again.
  await page.send([{ question: 'form', build: true }, { question: 'name', option: 'A' }]);
  await appears('#preparing');
  const built = await ok(['wait', grilling]);
  await ok(['publish', grilling], { send: built.send, prototypes: [{ question: 'form', file: draw(board, 'One page'), variants, note: 'Both forms.' }] });
  await goes('#preparing');
  assert.match(await text('.number'), /^Q1/);
  // What the user asks of a prototype answers nothing.
  await page.send([{ question: 'form', discard: true }]);
  await user.until(() => document.querySelector('[data-key=form] .i-queued'));
  await onQuestion();
  await ok(['publish', grilling], { send: (await ok(['wait', grilling])).send });
  await user.until(() => document.querySelector('#own'));

  // The last answer goes from another tab while the user writes here.
  await user.click('#comment');
  await user.type('And on a phone?');
  await page.send([{ question: 'form', option: 'A' }]);
  await user.until(() => document.querySelector('[data-key=form] .i-queued'));
  await onQuestion();
  await user.click('[data-key=send-only]');
  await appears('#preparing');

  // Paused, or without an agent, the question is back, and with it so is the panel.
  await page.pause();
  await appears('#lost');
  await onQuestion();
  await ok(['open', grilling]);
  await appears('#preparing');
  await stopServer(url);
  await shows('#status', 'No agent is connected');
  await onQuestion();
  // It doesn't take the place of a question opened meanwhile.
  await user.click('[data-key=name]');
  await ok(['open', grilling]);
  const last = await ok(['wait', grilling]);
  await appears('#progress');
  await onQuestion();

  await ok(['publish', grilling], { send: last.send, replies: [{ question: 'form', text: 'There too.' }] });
  await goes('#progress');
  await user.click('[data-key=to-end]');
  await user.click('[data-key=finish]');
  await ok(['wait', grilling]);
  await shows('#status', 'Finishing the grilling');
  await user.press('Escape');
  await appears('main');
  assert.equal(await sees('#preparing'), false);
});

test('in a browser, the panel waits for all that was sent, and nobody is taken off a question they opened', { skip: noBrowser }, async t => {
  const board = await begin({ ...returns, questions: [when] }), { root, ok, url, grilling, page } = board;
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  const { sees, appears, goes, text, shows } = eyes(user);
  const ask = (id, title) => ({ id, title, ...choice('A', 'Yes', 'No') });
  const take = () => ok(['wait', grilling]), decided = id => user.until(key => document.querySelector(`[data-key=${key}] .i-decided`), id);

  // A comment sent from the panel is still to be handled after the answers, and can bring the next question.
  await user.click('[data-option=B]');
  await user.click('#footer .main');
  await appears('#preparing');
  const first = await take();
  await user.click('#comment');
  await user.type('And at weekends?');
  await user.click('[data-key=send-only]');
  await user.until(() => document.querySelector('#thread .i-queued'));
  await ok(['publish', grilling], { send: first.send });
  await shows('#status', "hasn't read");
  assert.equal(await sees('#preparing'), true);
  await ok(['publish', grilling], { send: (await take()).send, replies: [{ question: 'when', text: 'I ask you apart.' }], questions: [ask('weekend', 'Are there refunds at weekends?')] });
  await goes('#preparing');
  assert.match(await text('.number'), /^Q2/);

  // With nothing on its way the question is back, and a later one takes its place if the user opened none.
  const answer = async () => {
    await user.click('[data-option=A]:enabled');
    await user.click('[data-key=send]');
    await appears('#preparing');
    return take();
  };
  await ok(['publish', grilling], { send: (await answer()).send });
  await goes('#preparing');
  assert.match(await text('.number'), /^Q2/);
  await ok(['publish', grilling], { questions: [ask('photo', 'Is a photo enough?'), ask('box', 'Is the box needed?')] });
  await shows('.number', 'Q3');

  // A question opened from the panel stays as the round arrives, and as its own send is handled later.
  await user.click('[data-option=A]');
  await user.click('[data-key=send]');
  const third = await take();
  await user.click('[data-key=box]');
  await user.click('[data-option=A]:enabled');
  await user.click('[data-key=send]');
  await appears('#preparing');
  await user.click('[data-key=box]');
  await ok(['publish', grilling], { send: third.send, questions: [ask('label', 'Who prints the label?')] });
  await shows('#footer', 'Unanswered: 1');
  await ok(['publish', grilling], { send: (await take()).send });
  await decided('box');
  assert.match(await text('.number'), /^Q4/);

  // So does one opened to read it while the last answer goes from another tab.
  await page.send([{ question: 'label', option: 'A' }]);
  await user.until(() => document.querySelector('[data-key=label] .i-queued'));
  assert.deepEqual([await sees('#preparing'), await sees('main')], [false, true]);
  assert.match(await text('.number'), /^Q4/);
});

// The graph as the user sees it once it stops moving: what each node says and, by
// where each line starts and ends, the questions it joins, the nodes it crosses and
// whether some of it is cut off.
const drawn = user => user.read(async () => {
  await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
  const nodes = [...document.querySelectorAll('[data-key^=node-]')].map(node => {
    const { left, right, top, bottom } = node.getBoundingClientRect();
    return { id: node.dataset.key.slice(5), says: node.textContent, isCurrent: node.ariaCurrent === 'true', faded: getComputedStyle(node).opacity < 1, left, right, top, bottom };
  });
  const whole = document.querySelector('#graph svg').getBoundingClientRect();
  const edges = [...document.querySelectorAll('#graph .edge')].map(path => {
    const length = path.getTotalLength(), at = path.getScreenCTM();
    const points = Array.from({ length: Math.ceil(length / 3) + 1 }, (_, i) => path.getPointAtLength(Math.min(i * 3, length)).matrixTransform(at));
    const touches = (side, { x, y }) => nodes.find(n => Math.abs(n[side] - x) < 2 && n.top < y && y < n.bottom)?.id;
    return {
      joins: `${touches('right', points[0])} > ${touches('left', points.at(-1))}`, faded: getComputedStyle(path).opacity < 1,
      isCut: points.some(({ x, y }) => x < whole.left || x > whole.right || y < whole.top + 1 || y > whole.bottom - 1),
      crosses: nodes.filter(n => points.some(({ x, y }) => n.left + 2 < x && x < n.right - 2 && n.top - 2 < y && y < n.bottom + 2)).map(n => n.id),
    };
  });
  return { nodes, edges };
});
const lit = all => all.filter(one => !one.faded).map(one => one.id ?? one.joins).sort();

test('in a browser, the user sees every question and what depends on what, follows one and goes to it', { skip: noBrowser }, async t => {
  // One chain, with a dependency that skips two of its questions, a pair apart and one on its own.
  const board = await begin({ ...returns, questions: [when, who, lost, name,
    { id: 'claim', title: 'Until when can it be claimed?', ...choice('A', 'A week', 'A month'), dependsOn: ['lost'] },
    { id: 'paid', title: 'Who <b>pays</b> for it?', ...choice('A', 'The carrier', 'The shop'), dependsOn: ['claim', 'when'] },
    { id: 'mails', title: 'What mails go out?', ...choice('A', 'One', 'Two'), dependsOn: ['who'] }] });
  await settle(board, [{ question: 'when', option: 'B' }, { question: 'name', defer: true }]);
  const user = await openBrowser(join(board.root, 'profile'), board.url);
  t.after(() => user.close());
  const says = (graph, id) => graph.nodes.find(n => n.id === id).says;
  const sees = selector => user.read(s => Boolean(document.querySelector(s)?.checkVisibility({ visibilityProperty: true })), selector);

  await user.click('[data-key=who]');
  await user.click('#to-graph');
  assert.deepEqual([await sees('#graph'), await sees('main'), await sees('aside')], [true, false, false]);
  const graph = await drawn(user);
  assert.deepEqual(graph.nodes.map(n => n.id).sort(), ['claim', 'lost', 'mails', 'name', 'paid', 'when', 'who']);
  assert.deepEqual(graph.edges.map(e => e.joins).sort(), ['claim > paid', 'lost > claim', 'when > lost', 'when > paid', 'who > mails']);
  assert.deepEqual(graph.edges.flatMap(e => e.crosses), []);
  for (const [id, state] of [['when', /^Q1Decided: On the carrier scan/], ['who', /^Q2Open/], ['lost', /^Q3Open/], ['name', /^Q4Deferred/], ['claim', /^Q5Foreseen/]]) assert.match(says(graph, id), state);
  assert.match(says(graph, 'paid'), /Who <b>pays<\/b> for it\?$/);
  assert.deepEqual(graph.nodes.filter(n => n.isCurrent).map(n => n.id), ['who']);

  // Pointing at one leaves lit all that it comes from and all that it opens, however far.
  await user.point('[data-key=node-claim]');
  let followed = await drawn(user);
  assert.deepEqual([lit(followed.nodes), lit(followed.edges)], [['claim', 'lost', 'paid', 'when'], ['claim > paid', 'lost > claim', 'when > lost']]);
  await user.point('[data-key=node-name]');
  followed = await drawn(user);
  assert.deepEqual([lit(followed.nodes), lit(followed.edges)], [['name'], []]);
  await user.point('#graph h2');
  followed = await drawn(user);
  assert.deepEqual([lit(followed.nodes).length, lit(followed.edges).length], [7, 5]);
  // The same without a mouse.
  await user.read(() => document.querySelector('[data-key=node-mails]').focus());
  assert.deepEqual(lit((await drawn(user)).nodes), ['mails', 'who']);

  await user.click('[data-key=node-claim]');
  assert.deepEqual([await sees('#graph'), await sees('main')], [false, true]);
  assert.match(await user.read(() => document.querySelector('#ask').textContent), /^Q5/);
  // Back in it, nothing is left lit, and Escape goes back to the question.
  await user.click('#to-graph');
  assert.deepEqual((await drawn(user)).nodes.filter(n => n.faded), []);
  await user.press('Escape');
  assert.deepEqual([await sees('#graph'), await sees('main')], [false, true]);
});

test('in a browser, the graph moves as questions are decided and appear, unless the system asks for less movement', { skip: noBrowser }, async t => {
  const board = await begin(), { ok, url } = board;
  const user = await openBrowser(join(board.root, 'profile'), url);
  t.after(() => user.close());
  await user.click('#to-graph');
  await drawn(user);
  await user.read(() => document.querySelector('[data-key=node-lost]').focus());
  await drawn(user);
  // What moves from now on: the nodes, by their question, and the lines.
  await user.read(() => {
    window.moved = new Set();
    window.node = document.querySelector('[data-key=node-lost]');
    for (const event of ['animationstart', 'transitionrun']) document.querySelector('#graph').addEventListener(event, e => window.moved.add(e.target.closest('[data-key]')?.dataset.key ?? e.target.tagName));
  });
  const moved = () => user.read(() => { const all = [...window.moved].sort(); window.moved.clear(); return all; });

  await settle(board, [{ question: 'when', option: 'B' }], { questions: [{ id: 'claim', title: 'Until when can it be claimed?', dependsOn: ['lost'] }] });
  await user.until(() => document.querySelector('[data-key=node-claim]'));
  let graph = await drawn(user);
  assert.deepEqual(graph.edges.map(e => e.joins).sort(), ['lost > claim', 'when > lost']);
  const first = await moved();
  for (const one of ['node-when', 'node-claim', 'path']) assert.ok(first.includes(one), `${one} didn't move: ${first}`);
  // The one the user points at is still the same, and what has just appeared after it is lit too.
  assert.equal(await user.read(() => window.node === document.querySelector('[data-key=node-lost]') && window.node === document.activeElement), true);
  assert.deepEqual(lit(graph.nodes), ['claim', 'lost', 'when']);

  // So does every line that goes elsewhere, even one that comes to skip a question.
  await user.read(() => {
    window.lines = new Map([...document.querySelectorAll('#graph .edge')].map(line => [line, line.getAttribute('d')]));
    window.movedLines = new Set();
    for (const event of ['animationstart', 'transitionrun']) document.querySelector('#graph').addEventListener(event, e => window.movedLines.add(e.target));
  });
  await ok(['publish', board.grilling], { questions: [{ id: 'photo', title: 'Is a photo enough?', dependsOn: ['lost'] }, { id: 'claim', dependsOn: ['lost', 'photo'] }] });
  await user.until(() => document.querySelector('[data-key=node-photo]'));
  assert.equal((await drawn(user)).edges.length, 4);
  assert.deepEqual(await user.read(() => [...document.querySelectorAll('#graph .edge')].filter(line => window.lines.get(line) !== line.getAttribute('d') && !window.movedLines.has(line)).map(line => line.getAttribute('d'))), []);

  await user.reduceMotion();
  await moved();
  await settle(board, [{ question: 'who', option: 'A' }], { drop: ['claim', 'photo'], questions: [{ id: 'mails', title: 'What mails go out?', dependsOn: ['who', 'lost'] }] });
  await user.until(() => document.querySelector('[data-key=node-mails]'));
  graph = await drawn(user);
  assert.deepEqual(graph.nodes.map(n => n.id).sort(), ['lost', 'mails', 'when', 'who']);
  assert.match(graph.nodes.find(n => n.id === 'who').says, /^Q2Decided/);
  assert.deepEqual(graph.edges.map(e => e.joins).sort(), ['lost > mails', 'when > lost', 'who > mails']);
  assert.deepEqual(await moved(), []);
});

test('in a browser, a tangled graph crosses no question, and scrolls inside the page', { skip: noBrowser }, async t => {
  // Each depends on up to three of any before it, near and far, and every ninth on none.
  const questions = Array.from({ length: 40 }, (_, i) => ({ id: `q${i}`, title: `Question ${i}, with a title that takes more than a line`, ...choice('A', 'Yes', 'No'),
    dependsOn: i % 9 ? [...new Set([i - 1 - i % 4, (i * 7) % i, (i * 5 + 3) % i])].filter(n => n >= 0).map(n => `q${n}`) : [] }));
  const { root, url } = await begin({ ...returns, questions });
  const user = await openBrowser(join(root, 'profile'), url);
  t.after(() => user.close());
  await user.click('#to-graph');
  // The graph has its new places once the page has been painted again.
  const resize = async (width, height) => {
    await user.resize(width, height);
    await user.until(w => innerWidth === w, width);
    await user.read(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  for (const [width, height] of [[1400, 900], [1000, 600], [2400, 1300]]) {
    await resize(width, height);
    const { nodes, edges } = await drawn(user), size = `at ${width} by ${height}`;
    assert.equal(nodes.length, 40);
    assert.deepEqual(edges.map(e => e.joins).sort(), questions.flatMap(q => q.dependsOn.map(from => `${from} > ${q.id}`)).sort(), size);
    assert.deepEqual(edges.filter(e => e.crosses.length || e.isCut), [], size);
    const over = nodes.flatMap((a, i) => nodes.slice(i + 1).filter(b => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map(b => [a.id, b.id]));
    assert.deepEqual(over, [], size);
    assert.deepEqual(await user.read(() => {
      const { scrollWidth, scrollHeight } = document.documentElement, map = document.querySelector('#map');
      map.scrollTo(1e6, 1e6);
      const { right, bottom } = map.getBoundingClientRect(), all = [...document.querySelectorAll('[data-key^=node-]')].map(n => n.getBoundingClientRect());
      return { page: scrollWidth <= innerWidth && scrollHeight <= innerHeight, footer: document.querySelector('#footer').getBoundingClientRect().bottom <= innerHeight, reaches: all.every(n => n.right <= right && n.bottom <= bottom) };
    }), { page: true, footer: true, reaches: true }, size);
  }
  // It opens on the question that was on screen, and any other can be reached.
  await resize(1000, 600);
  await drawn(user);
  await user.click('[data-key=node-q39]');
  assert.match(await user.read(() => document.querySelector('#ask').textContent), /^Q40/);
  await user.click('#to-graph');
  assert.equal(await user.read(() => {
    const node = document.querySelector('[data-key=node-q39]').getBoundingClientRect(), map = document.querySelector('#map').getBoundingClientRect();
    return node.left >= map.left && node.right <= map.right && node.top >= map.top && node.bottom <= map.bottom;
  }), true);
});

test('in a browser, a line that goes round the questions crosses none below them, and is never cut off', { skip: noBrowser }, async t => {
  const graphs = {
    below: { q0: [], q1: ['q0'], q2: ['q1'], q3: [], q4: ['q2'], q6: ['q3'], q11: ['q1', 'q6'], q17: ['q4', 'q3'], q18: ['q0'], q19: ['q0'], q23: ['q0', 'q18'], z3: [], z4: [] },
    above: { q1: [], q2: ['q1'], q3: ['q2', 'q1'], q4: [], q5: ['q4', 'q2'], q6: [], q7: ['q4'], q9: ['q1', 'q6'] },
  };
  for (const [name, graph] of Object.entries(graphs)) {
    const questions = Object.entries(graph).map(([id, dependsOn]) => ({ id, title: `Question ${id}`, ...choice('A', 'Yes', 'No'), dependsOn }));
    const { root, url } = await begin({ ...returns, questions }), user = await openBrowser(join(root, 'profile'), url);
    t.after(() => user.close());
    await user.click('#to-graph');
    const { edges } = await drawn(user);
    assert.equal(edges.length, Object.values(graph).flat().length);
    assert.deepEqual(edges.filter(e => e.crosses.length || e.isCut), [], name);
  }
});

test("the page's fixed texts are in the grilling's language", async () => {
  const { ok, refused } = machine();
  const texts = async input => {
    const page = await openPage((await ok(['start'], { ...returns, ...input })).url);
    return [page.board.language, page.board.texts];
  };
  const [, english] = await texts({ language: 'en' });
  assert.equal(english.sendAll, 'Send all');
  const [language, spanish] = await texts({ language: 'es-MX' });
  assert.equal(language, 'es-MX');
  assert.equal(spanish.sendAll, 'Enviar todo');
  assert.deepEqual(Object.keys(spanish), Object.keys(english));

  const french = Object.fromEntries(Object.entries(english).map(([key, text]) => [key, `fr ${text}`]));
  assert.deepEqual(await texts({ language: 'fr', texts: french }), ['fr', french]);
  assert.match(await refused(['start'], { ...returns, language: 'fr' }), /sendAll/);
  assert.match(await refused(['start'], { ...returns, language: 'fr', texts: { ...french, sendAll: '' } }), /sendAll/);
  // The page fills in what is between braces.
  assert.match(await refused(['start'], { ...returns, language: 'fr', texts: { ...french, round: 'Tour' } }), /round.*\{n\}/);
  assert.match(await refused(['start'], { ...returns, language: 'fr', texts: { ...french, finishDeferringLeaving: 'Finir {open}' } }), /finishDeferringLeaving \(with \{n\}\)/);
  assert.match(await refused(['start'], { ...returns, language: 'not a language' }), /language/);
});

});
