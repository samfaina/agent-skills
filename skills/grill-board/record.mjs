// The record of one grilling and its rules. The server runs every change through
// here, so neither the page nor the agent can break them.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { accepted, fits, hasNone, inWords, isAbout, isAboutPrototype, isAnswer, isLeft, lastVersion, titleIn } from './page/drafts.mjs';

// A change the rules don't allow. Its message is for whoever asked for it.
export class Refused extends Error {}
const refuse = message => { throw new Refused(message); };

const isText = value => typeof value === 'string' && value.trim() !== '';
const isList = Array.isArray;
const isObject = value => value !== null && typeof value === 'object' && !isList(value);

const ONLY_THE_USER = ' Only what the user sends decides, defers or reopens a question, splits it off, or finishes the grilling.';
const ONLY_THE_USER_ACCEPTS = ' Only what the user sends asks for a prototype, accepts a variant or discards it.';
const ONLY_THE_USER_APPROVES = ' Only what the user sends approves or discards an ADR.';
function onlyFields(what, value, allowed, why = '') {
  if (!isObject(value)) refuse(`${what} must be an object.`);
  const extra = Object.keys(value).filter(key => !allowed.includes(key));
  if (extra.length) refuse(`${what} can't have ${extra.join(', ')}, only ${allowed.join(', ')}.${why}`);
}

const find = (record, id) => record.questions.find(q => q.id === id);
function onBoard(record, id) {
  return find(record, id) ?? refuse(`Question "${id}" isn't on the board.`);
}
const stateOf = question => question.split ? 'split' : question.decision ? 'decided' : question.deferred ? 'deferred' : question.round ? 'open' : 'foreseen';
const idsIn = (record, state) => record.questions.filter(q => stateOf(q) === state).map(q => q.id);

// `commit` is the one the repo is at, if there is one, and `origin` the question
// it was split off from, with its grilling, or null.
export function create(input, { inRepo, commit, origin }) {
  onlyFields('The grilling', input, ['title', 'language', 'texts', 'axes', 'writes', 'questions', 'prototypes', 'split', 'brief']);
  const { title, language, texts = {}, writes = false, questions, prototypes } = input, axes = readAxes(input.axes);
  if (!isText(title)) refuse('The grilling needs a title.');
  if (inRepo && typeof input.writes !== 'boolean') refuse('Ask the user whether glossary terms and ADRs are written in the repo, and give their answer in "writes", true or false.');
  if (!inRepo && writes !== false) refuse('Outside a repo nothing is written, so leave "writes" out.');
  checkTexts(language, texts);
  checkBrief(input.brief, origin);
  if (!isList(questions) || !questions.length) refuse('The first round needs at least one question.');
  return publish({ id: randomUUID(), title, commit, origin, brief: input.brief ?? null, sessions: [], language, texts, axes, writes, paused: null, finished: false, lastNumber: 0, questions: [], terms: [], adrs: [], assumptions: [], proposesFinish: false, sends: [] }, { questions, prototypes });
}

// What a split-off question needed and how it compares with the repo as its
// grilling starts, for the user to see it: what is still true, what changed and
// what the repo doesn't say.
const BRIEF = { same: ['text', 'where'], changed: ['text', 'now', 'where'], unsaid: ['text'] };
function checkBrief(brief, origin) {
  if (!origin && brief === undefined) return;
  if (!origin) refuse('Only a grilling that starts from a split-off question has a "brief", and it says which one in "split".');
  onlyFields('"brief", what you found as you compared what was stored with the repo,', brief, Object.keys(BRIEF));
  for (const [group, fields] of Object.entries(BRIEF)) {
    if (!isList(brief[group])) refuse(`"brief" needs "${group}", a list that can be empty.`);
    for (const one of brief[group]) {
      onlyFields(`Each thing in "${group}"`, one, fields);
      const missing = fields.find(field => !isText(one[field]));
      if (missing) refuse(`Each thing in "${group}" needs ${missing}.`);
    }
  }
}

// What a question has before anything happens to it. `deferred` says what left it
// undecided, 'user' or 'finish', `previous` what was decided before it was
// reopened, and `split` is there once it was taken to a grilling of its own. `proposal` is why the agent would build a prototype, until the user
// asks for it.
const untouched = () => ({ round: null, decision: null, deferred: null, previous: null, split: null, proposal: null, prototype: null, thread: [] });

// An older record said only which questions had something new, not which message it was.
function withLastUnread(thread) {
  const last = thread.findLast(m => m.from === 'agent');
  return thread.map(m => m === last ? { ...m, unread: true } : m);
}

// A record as it was saved. An older one lacks what there wasn't yet.
export function load(saved) {
  const record = JSON.parse(saved);
  return {
    origin: null, brief: null, sessions: [], writes: false, paused: null, finished: false, terms: [], adrs: [], assumptions: [], proposesFinish: false, ...record,
    questions: record.questions.map(({ newReply, ...question }) => ({ topic: '', ...untouched(), ...question, ...(newReply && { thread: withLastUnread(question.thread) }) })),
    sends: record.sends.map(s => ({ corrections: [], adrs: [], asks: [], ...s })),
  };
}

// ── The axes ── What the options of every question are rated on, except the
// taste ones. The agent proposes them, and from then on only the user changes them.
function readAxes(axes) {
  if (!isList(axes) || !axes.length || !axes.every(isText)) refuse('"axes" must be a list with the name of each axis the options are rated on.');
  const names = axes.map(name => name.trim());
  if (new Set(names).size < names.length) refuse('Two axes have the same name.');
  return names;
}

const RATINGS = ['good', 'fair', 'poor'];
const needsRatings = question => question.importance !== 'taste' && ['open', 'foreseen'].includes(stateOf(question));
const missingAxes = (record, option) => record.axes.filter(axis => !Object.hasOwn(option.ratings, axis));
const keepAxes = (ratings, axes) => Object.fromEntries(axes.filter(axis => Object.hasOwn(ratings, axis)).map(axis => [axis, ratings[axis]]));

// Every option the user can still pick is rated on all the axes, and on no other.
function checkRatings(record) {
  for (const question of record.questions) for (const option of question.options) {
    const what = `Question "${question.id}": option "${option.key}"`;
    if (question.importance === 'taste' && Object.keys(option.ratings).length) refuse(`${what} can't have ratings: it is a question of taste.`);
    if (!needsRatings(question)) continue;
    const missing = missingAxes(record, option), extra = Object.keys(option.ratings).filter(axis => !record.axes.includes(axis));
    if (extra.length) refuse(`${what} is rated on "${extra.join('", "')}", and the axes are ${record.axes.join(', ')}.`);
    if (missing.length) refuse(`${what} needs "ratings" on ${missing.join(', ')}.`);
    if (!Object.values(option.ratings).every(rating => RATINGS.includes(rating))) refuse(`${what}: each of its ratings must be one of ${RATINGS.join(', ')}.`);
    option.ratings = keepAxes(option.ratings, record.axes);
  }
}

// ── The page's fixed texts ── The skill ships some languages, and the agent
// translates English for the rest.
function shippedTexts(language) {
  const file = new URL(`texts/${new Intl.Locale(language).language}.json`, import.meta.url);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function checkTexts(language, texts) {
  try {
    new Intl.Locale(language);
  } catch {
    refuse(`"${language}" isn't a language tag, such as "en" or "pt-BR".`);
  }
  const english = shippedTexts('en'), shipped = shippedTexts(language);
  onlyFields('texts', texts, Object.keys(english));
  const wrong = Object.entries(english).filter(([key, text]) => key in texts || !shipped)
    .map(([key, text]) => [key, (text.match(/\{\w+\}/g) ?? []).filter(gap => !texts[key]?.includes?.(gap)).join(', ')])
    .filter(([key, gaps]) => !isText(texts[key]) || gaps);
  if (wrong.length) refuse(`The page's texts in "${language}" need a translation of texts/en.json in "texts". Missing or wrong: ${wrong.map(([key, gaps]) => key + (gaps && ` (with ${gaps})`)).join(', ')}.`);
}

// ── What the user sends ── The only way to decide a question, and to defer it,
// reopen it or split it off, which go as more kinds of answer. An answer counts once the agent
// has handled its send, so that the questions it opens can first be rewritten in
// view of it. The agent works on one send at a time, the one it has taken, and
// what is sent meanwhile joins into the one that waits.
const firstUnhandled = record => record.sends.find(s => !s.handled);
const answerOf = ({ question, ...answer }) => answer;

const sendWith = (record, isIt) => record.sends.find(s => !s.handled && isIt(s));
const sendOf = (record, id) => sendWith(record, s => s.answers.some(a => a.question === id));
const sendOfCorrection = (record, id) => sendWith(record, s => s.corrections.some(c => c.term === id));
const sendOfAdr = (record, id) => sendWith(record, s => s.adrs.some(a => a.adr === id));
const sendOfAsk = (record, id) => sendWith(record, s => s.asks.includes(id));
const sendOfAxes = record => sendWith(record, s => s.axes);
const sendOfFinish = record => sendWith(record, s => s.finish);
const sendOfReopen = record => sendWith(record, s => s.reopen);
const progressOf = (s, { connected, working }) => !s ? null : s.taken && working ? 'working' : s.taken || !connected ? 'saved' : 'queued';

function sentAnswer(record, id) {
  const answer = sendOf(record, id)?.answers.find(a => a.question === id);
  return answer ? answerOf(answer) : null;
}

export function send(before, input) {
  const record = structuredClone(before);
  if (input?.finish !== undefined || input?.reopen !== undefined) return sendEnd(record, input);
  checkGoesOn(record);
  const { answers = [], comments = [], corrections = [], adrs = [], asks = [], axes } = input ?? {}, lists = [answers, comments, corrections, adrs, asks];
  if (!lists.every(isList) || (!lists.flat().length && axes === undefined)) refuse('A send needs at least one answer, a comment, a term corrected, an ADR approved or discarded, an assumption to ask about, or other axes.');
  if (axes !== undefined && sendOfAxes(record)) refuse('Other axes were already sent.');
  const sent = sendWith(record, s => !s.taken) ?? addSend(record);
  if (axes !== undefined) sent.axes = readAxes(axes);
  for (const answer of answers) {
    const { question: id } = answer ?? {}, question = onBoard(record, id), given = readAnswer(question, answer);
    if (!fits(given, { ...question, state: stateOf(question), joins: joins(record, question) })) refuse(`Question "${id}" ${given.split ? "can't be taken to that grilling" : given.reopen ? "is neither decided nor deferred, so it can't be reopened" : "isn't open, or its prototype isn't the one this answers"}.`);
    if (sentAnswer(record, id)) refuse(`Question "${id}" was already sent.`);
    sent.answers.push({ question: id, ...given });
    // It says which send it was in, as an answer does, so it isn't a comment.
    if (given.directions) question.thread.push({ id: randomUUID(), from: 'user', directionsIn: sent.id, text: given.directions });
  }
  for (const comment of comments) addComment(record, sent, comment);
  for (const correction of corrections) addCorrection(record, sent, correction);
  for (const verdict of adrs) addVerdict(record, sent, verdict);
  for (const id of asks) addAsk(record, sent, id);
  record.paused = null;
  return record;
}

function addSend(record, given) {
  const sent = { id: `s${record.sends.length + 1}`, handled: false, taken: null, answers: [], corrections: [], adrs: [], asks: [], ...given };
  record.sends.push(sent);
  return sent;
}

// ── The end ── Finishing defers what is open, so a finished grilling has no open
// questions, and from then on it is only read. The user can open it again, and
// with it only what finishing deferred. Either goes alone in its send: what is on
// its way can still open questions that the user hasn't seen.
function checkGoesOn(record) {
  if (sendOfFinish(record)) refuse('The grilling is being finished.');
  if (record.finished) refuse('The grilling is finished. Open it again first.');
}

function sendEnd(record, { finish, reopen, ...rest }) {
  if ((finish ?? reopen) !== true || (finish !== undefined && reopen !== undefined) || Object.values(rest).some(given => given !== undefined)) refuse('Finishing the grilling, or opening it again, goes alone in its send, as "finish" or "reopen", true.');
  if (finish) {
    checkGoesOn(record);
    if (hasSend(record)) refuse("The agent hasn't handled what you sent before.");
  } else {
    if (!record.finished) refuse("The grilling isn't finished.");
    if (sendOfReopen(record)) refuse('That was already sent.');
  }
  addSend(record, finish ? { finish } : { reopen });
  record.paused = null;
  return record;
}

// The questions that finishing the grilling, or opening it again, changes.
const changedByEnd = (record, { finish, reopen }) => record.questions.filter(q => finish ? stateOf(q) === 'open' : reopen && q.deferred === 'finish');

function readAnswer({ id, options }, { option, text, defer, reopen, split, with: joined, build, inPage, directions, discard, accept, version }) {
  // A text goes with an option or a variant, which it qualifies, or alone. An option and a variant don't go together.
  if ([option ?? accept ?? text, option && accept, defer, reopen, split, build, discard].filter(given => given !== undefined).length === 1) {
    if (defer === true) return { defer };
    if (reopen === true) return { reopen };
    if (split === true) return { split, ...(joined !== undefined && { with: joined }) };
    if (build === true && (directions === undefined || isText(directions))) return { build, ...(inPage === true && { inPage }), ...(directions && { directions: directions.trim() }) };
    if (discard === true) return { discard };
    const own = isText(text) && { text: text.trim() };
    if (isText(accept) && (own || text === undefined)) return { accept, version, ...own };
    if (options.some(o => o.key === option) && (own || text === undefined)) return { option, ...own };
    if (option === undefined && accept === undefined && own) return own;
  }
  refuse(`Question "${id}" needs one of its options or a variant of its prototype, with or without a text, a text alone, or to be deferred, reopened or split off.`);
}

// Whether a send takes up a question again, by itself or with the whole grilling.
const reopensIn = (before, send, id) => Boolean(send?.answers.some(a => a.question === id && a.reopen) || (send?.reopen && changedByEnd(before, send).some(q => q.id === id)));

// What an answer does to its question, once it is handled.
function apply(question, answer) {
  const { decision, previous } = question;
  if (answer.defer) question.deferred = 'user';
  else if (answer.split) Object.assign(question, { deferred: null, split: { with: answer.with ?? null, grilling: null } });
  else if (answer.build) Object.assign(question, { proposal: null, prototype: { state: 'asked', inPage: Boolean(answer.inPage), ...(answer.directions && { directions: answer.directions }), versions: question.prototype?.versions ?? [] } });
  else if (answer.discard) question.prototype.state = 'discarded';
  // In words, since the agent can write other options now.
  else if (answer.reopen) Object.assign(question, { decision: null, deferred: null, previous: decision ? inWords(question, decision) : previous });
  else Object.assign(question, { decision: answerOf(answer), previous: null });
}

// What a question depends on that has no answer, or no longer has one.
const undecidedIn = (record, ids) => ids.map(id => find(record, id)).filter(q => stateOf(q) !== 'decided');
const undecidedBase = (record, id) => undecidedIn(record, find(record, id).dependsOn);

// The decisions that depend on a question, directly or through others. They were
// taken with the answer it had, so they are in doubt when it changes.
function affectedBy(record, id) {
  const depends = question => question.dependsOn.some(other => other === id || depends(find(record, other)));
  return record.questions.filter(q => stateOf(q) === 'decided' && depends(q));
}

// ── The split-off questions ── One taken to a grilling of its own takes with it
// the ones that depend only on it, which say so in `with`. One that depends on
// others too goes with it only if the user says so. What the new grilling needs is
// stored in the one it is named after, the root, with nothing of the threads.
const rootOf = ({ id, split }) => split.with ?? id;
const groupOf = (record, root) => record.questions.filter(q => q.split && rootOf(q) === root);
const isStarted = (record, root) => Boolean(find(record, root).split.grilling);
const rootsIn = (record, { answers }) => [...new Set(answers.filter(a => a.split).map(a => rootOf(find(record, a.question))))];

// What depends only on those questions, directly or through others. One that the
// user is answering, or whose answer is on its way, stays.
function onlyOn(record, ids, { answering = [], isNew = () => false } = {}) {
  const stays = q => !isLeft(stateOf(q)) || answering.includes(q.id) || sentAnswer(record, q.id), group = [...ids];
  const goes = q => !group.includes(q.id) && q.dependsOn.length && q.dependsOn.every(id => group.includes(id)) && (isNew(q) || !stays(q));
  for (let next; (next = record.questions.find(goes));) group.push(next.id);
  return group.slice(ids.length);
}

function takeAlong(record, sent, answering) {
  // The grilling it was to go with may have started meanwhile.
  for (const { question: id } of sent.answers.filter(a => a.with && isStarted(record, a.with))) find(record, id).split.with = null;
  // One split off in the same send goes too, with what it had taken.
  const isNew = q => Boolean(q.split) && sent.answers.some(a => a.split && a.question === rootOf(q));
  for (const root of rootsIn(record, sent)) {
    if (find(record, root).split.with) continue;
    for (const id of onlyOn(record, groupOf(record, root).map(q => q.id), { answering, isNew })) find(record, id).split = { with: root, grilling: null };
  }
}

// The split-off questions that one can still go with: it depends on them, and their grilling hasn't started.
const joins = (record, { dependsOn }) => [...new Set(dependsOn.map(id => find(record, id)).filter(q => q.split).map(rootOf))].filter(root => !isStarted(record, root));

// The ones that a send leaves waiting for a question that won't be decided here.
function leftWaiting(before, after, answering) {
  const gone = after.questions.filter(q => q.split && !find(before, q.id).split).map(q => q.id);
  return after.questions.filter(q => isLeft(stateOf(q)) && !answering.includes(q.id) && !sentAnswer(after, q.id) && q.dependsOn.some(id => gone.includes(id)));
}

// Whether the agent changes nothing else in a question already asked than to leave out of what
// it depends on the ones split off.
function staysWithout(record, old, given) {
  const others = old.dependsOn.filter(id => !find(record, id).split);
  return isLeft(stateOf(old)) && Object.keys(given).every(field => ['id', 'dependsOn'].includes(field)) && others.length < old.dependsOn.length && JSON.stringify(others) === JSON.stringify(given.dependsOn);
}

// What the questions of a new grilling depend on, directly or through others.
function behind(record, root) {
  const ids = new Set(), add = ({ dependsOn }) => { for (const id of dependsOn) if (!ids.has(id)) { ids.add(id); add(find(record, id)); } };
  groupOf(record, root).forEach(add);
  return record.questions.filter(q => ids.has(q.id) && !(q.split && rootOf(q) === root));
}
const decisionsBehind = (record, root) => behind(record, root).filter(q => stateOf(q) === 'decided');

// What the agent stores of one, and stores again whenever something joins it.
function putSplit(record, input) {
  const { question: id, why, decisions = [], discarded = [], terms = [], adrs = [], commit = null } = input ?? {}, what = `The split-off question "${id}"`;
  onlyFields(what, input, ['question', 'why', 'decisions', 'discarded', 'terms', 'adrs', 'commit']);
  const { split } = onBoard(record, id);
  if (!split || split.with) refuse(`Question "${id}" ${split ? `goes with "${split.with}", so give that one in "splits"` : "isn't split off"}. Only what the user sends takes a question to a grilling of its own. You can suggest it in its thread.`);
  if (split.grilling) refuse(`${what} already has its grilling, "${split.grilling}", so what was stored can't change.`);
  if (!isText(why)) refuse(`${what} needs "why", the reason to take it to a grilling of its own.`);
  if (![decisions, discarded, terms, adrs].every(isList)) refuse(`${what}: "decisions", "discarded", "terms" and "adrs" must be lists.`);
  const stored = decisions.map(given => {
    onlyFields(`${what}: a decision`, given, ['question', 'reason']);
    const question = onBoard(record, given.question), { decision, options } = question;
    if (stateOf(question) !== 'decided') refuse(`${what}: question "${question.id}" isn't decided.`);
    if (!isText(given.reason)) refuse(`${what}: decision "${question.id}" needs "reason", why the user decided that.`);
    const others = options.filter(o => o.key !== (decision.option ?? decision.accept));
    return { question: question.id, answer: inWords(question, decision), reason: given.reason, discarded: others.map(({ title, whyNot = null }) => ({ title, whyNot })) };
  });
  const missing = decisionsBehind(record, id).filter(q => !stored.some(d => d.question === q.id)).map(q => `"${q.id}"`);
  if (missing.length) refuse(`${what} depends on ${missing.join(', ')}, so give each of them in "decisions", with its "reason".`);
  for (const given of discarded) {
    onlyFields(`${what}: something discarded`, given, ['what', 'why']);
    if (!isText(given.what) || !isText(given.why)) refuse(`${what}: each thing in "discarded" needs "what" and "why".`);
  }
  for (const [name, list, isThere] of [['Term', terms, findTerm], ['ADR', adrs, findAdr]]) for (const one of list) if (!isThere(record, one)) refuse(`${what}: ${name} "${one}" isn't on the board.`);
  Object.assign(split, { why: why.trim(), decisions: stored, discarded, terms, adrs, commit });
}

// What the session that starts the grilling of a split-off question reads: what
// was stored, and what changed in this grilling since then. Its version is another
// one as soon as any of it changes.
export function storedSplit(record, number, sessionId) {
  const question = record.questions.find(q => q.number === number), { split } = question ?? {};
  if (!split) refuse(`Question "q${number}" of this grilling isn't split off.`);
  if (split.with) refuse(`Question "q${number}" went with another one, so its grilling is that of "q${find(record, split.with).number}".`);
  if (sessionId && record.sessions.includes(sessionId)) refuse('This session took part in the grilling the question comes from, so the new one has to start in another session. Give the user the command to type there.');
  const asked = ({ title, body, topic, importance, options, recommended, why, weakPoint, wouldChange, previous }) => ({ title, body, topic, importance, options, recommended, why, weakPoint, wouldChange, ...(previous && { previous }) });
  const about = ({ id, number, title }) => ({ question: id, number, title }), answerNow = q => ({ state: stateOf(q), ...(q.decision && { answer: inWords(q, q.decision) }) });
  const decisions = split.decisions.map(({ question: id, ...stored }) => {
    const decided = find(record, id), now = answerNow(decided);
    return { ...about(decided), ...stored, ...(now.answer !== stored.answer && { now }) };
  });
  const pending = behind(record, question.id).filter(q => !split.decisions.some(d => d.question === q.id));
  const stored = {
    title: record.title, language: record.language, writes: record.writes, commit: split.commit,
    question: asked(question), along: groupOf(record, question.id).filter(q => q !== question).map(asked), why: split.why, decisions,
    pending: pending.map(q => ({ ...about(q), ...answerNow(q) })), discarded: split.discarded,
    terms: split.terms.map(id => findTerm(record, id)).filter(Boolean).map(term => ({ ...wordingOf(term), file: term.file })),
    adrs: split.adrs.map(id => findAdr(record, id)).map(({ title, text, state, file }) => ({ title, text, state, file })),
  };
  return { version: createHash('sha256').update(JSON.stringify(stored)).digest('hex').slice(0, 8), grilling: split.grilling, ...stored };
}

// Its grilling has started, from what its agent read, and there is only one.
export function startSplit(before, number, { version, grilling }) {
  const record = structuredClone(before), { split } = record.questions.find(q => q.number === number);
  if (split.grilling) refuse(`Question "q${number}" already has its grilling, "${split.grilling}". Resume that one.`);
  if (version !== storedSplit(record, number).version) refuse(`What was stored of question "q${number}" has changed since you read it, such as with another question that goes with it. Read it again with show, and give the "split" that it prints.`);
  split.grilling = grilling;
  return record;
}

// The sessions that took part in the grilling, for the ones that say who they are.
export const takesPart = (before, sessionId) => ({ ...before, sessions: [...before.sessions, sessionId] });

// Each grilling that the send starts or adds to is stored in the same step, and
// the user is asked about what is left waiting.
function checkSplits(record, sent, waiting, { splits, replies }) {
  const missing = rootsIn(record, sent).find(root => !splits.some(s => s.question === root));
  if (missing !== undefined) refuse(`The user took question "${missing}" to a grilling of its own, or another one with it, so give what that grilling needs in "splits".`);
  const silent = waiting.find(q => !replies.some(r => r.question === q.id));
  if (silent) refuse(`Question "${silent.id}" depends on one that was split off and also depends on others, so ask the user in a reply to it, in "replies", whether it goes too or stays without it.`);
}

// ── The threads ── The user comments on any question, whatever its state, and
// the agent replies. Nothing in a thread decides its question. A comment is in
// its thread as soon as it is sent, and says in which send it goes. One on a
// prototype says in `on` which version it is about, and which variant or, with
// null, that it is about all of them. What the agent says is `unread` until the
// user has its question on screen. An answer it replies to is there too, and so is
// what the user wants to see in a prototype, from when they ask for it.
function addComment(record, sent, comment) {
  const { question: id, id: commentId, text, on } = comment ?? {}, question = onBoard(record, id);
  if (!isText(commentId) || !isText(text)) refuse(`A comment on question "${id}" needs an id and a text.`);
  if (isCommentSent(record, commentId)) refuse('That comment was already sent.');
  const version = question.prototype?.versions[on?.version - 1];
  if (on !== undefined && !(version && (on.variant === null || version.variants.some(v => v.key === on.variant)))) refuse(`A comment on question "${id}" is about a prototype that isn't there.`);
  question.thread.push({ id: commentId, from: 'user', text: text.trim(), ...(on && { on: { version: on.version, variant: on.variant } }), send: sent.id });
}

export const isCommentSent = (record, commentId) => record.questions.some(q => q.thread.some(m => m.id === commentId));
const commentsIn = (record, s) => record.questions.flatMap(question => question.thread.filter(m => m.send === s.id).map(({ text, on }) => ({ question, text, ...(on && { on }) })));

function handle(record, answering) {
  const next = firstUnhandled(record);
  next.handled = true;
  for (const answer of next.answers) apply(find(record, answer.question), answer);
  takeAlong(record, next, answering);
  for (const { term, ...wording } of next.corrections) Object.assign(findTerm(record, term), wording);
  for (const { adr, approve } of next.adrs) findAdr(record, adr).state = approve ? 'approved' : 'discarded';
  // What was approved is no longer what is decided, so it is up to the user again.
  for (const adr of record.adrs) if (adr.state === 'approved' && isAdrOnHold(record, adr)) adr.state = 'proposed';
  if (next.axes) record.axes = next.axes;
  for (const question of changedByEnd(record, next)) question.deferred = next.finish ? 'finish' : null;
  if (next.finish || next.reopen) record.finished = Boolean(next.finish);
  record.proposesFinish = false;
  // One that is reopened can have the ratings of older axes.
  for (const question of record.questions.filter(needsRatings)) for (const option of question.options) option.ratings = keepAxes(option.ratings, record.axes);
}

export const hasSend = record => Boolean(firstUnhandled(record));
export const isTaken = record => Boolean(firstUnhandled(record)?.taken);
export const isBuilding = record => Boolean(firstUnhandled(record)?.taken?.building);

// The agent takes the send it has to handle: the same one until it publishes
// that it has. Reading it again starts the work on it over.
export function take(before) {
  const record = structuredClone(before);
  firstUnhandled(record).taken = { since: Date.now(), text: null };
  return record;
}

// What the agent says it is doing with the send it has taken. With `building`, it
// waits for a subagent, such as one that builds a prototype, and that holds until
// the send is handled.
export function report(before, { text, building = false } = {}) {
  const record = structuredClone(before), next = firstUnhandled(record);
  if (!next?.taken) refuse('You have no send to report on. Read one first, with wait.');
  if (!isText(text) || text.trim().length > 80 || /[\r\n]/.test(text.trim())) refuse('Say what you are doing in one line of up to 80 characters.');
  next.taken = { ...next.taken, text: text.trim(), ...(building && { building: true }) };
  return record;
}

// What the agent reads of the send it has taken. `answering` has the questions
// with an answer that the user has prepared and not sent.
export function takenSend(before, answering) {
  const record = structuredClone(before), next = firstUnhandled(before);
  handle(record, answering);
  const about = ({ id, number, title }) => ({ question: id, number, title });
  // What was decided before, what depends on it and what it was answered without, if anything.
  const history = ({ question: id, reopen }) => {
    const { previous } = find(reopen ? record : before, id), affects = affectedBy(record, id).map(q => ({ ...about(q), answer: inWords(q, q.decision) }));
    const undecided = stateOf(find(record, id)) === 'decided' ? undecidedBase(record, id).map(about) : [];
    const terms = record.terms.filter(t => t.from.includes(id)).map(t => ({ term: t.id, name: t.name }));
    const adrs = record.adrs.filter(a => a.from.includes(id)).map(a => ({ adr: a.id, title: a.title, state: a.state }));
    return { ...(previous && { previous }), ...(affects.length && { affects }), ...(undecided.length && { undecided }), ...(terms.length && { terms }), ...(adrs.length && { adrs }) };
  };
  const given = next.answers.map(answer => ({ answer, question: find(record, answer.question) }));
  const answers = given.filter(({ answer }) => isAnswer(answer))
    .map(({ answer, question }) => ({ ...about(question), ...(answer.option && { option: answer.option }), ...(answer.accept && { accept: answer.accept, version: answer.version }), ...((answer.option ?? answer.accept) && answer.text && { text: answer.text }), answer: inWords(question, answer), ...history(answer) }));
  const prototypes = given.filter(({ answer }) => isAboutPrototype(answer)).map(({ answer, question }) => ({ ...about(question), ...answerOf(answer) }));
  const ends = changedByEnd(before, next).map(({ id }) => ({ answer: { question: id, [next.finish ? 'defer' : 'reopen']: true }, question: find(record, id) }));
  const [defers, reopens] = ['defer', 'reopen'].map(kind => [...given, ...ends].filter(({ answer }) => answer[kind]).map(({ answer, question }) => ({ ...about(question), ...history(answer) })));
  const waiting = leftWaiting(before, record, answering), splits = given.filter(({ answer }) => answer.split).map(({ answer, question }) => {
    const root = rootOf(question), along = record.questions.filter(q => q.split?.with === root && !find(before, q.id).split && q !== question);
    const toAsk = waiting.filter(q => q.dependsOn.some(id => id === question.id || along.some(a => a.id === id)));
    return { ...about(question), ...(question.split.with && { with: root }), along: along.map(about), decisions: decisionsBehind(record, root).map(q => ({ ...about(q), answer: inWords(q, q.decision) })), toAsk: toAsk.map(about), ...history(answer) };
  });
  const comments = commentsIn(record, next).map(({ question, ...said }) => ({ ...about(question), ...said }));
  const corrections = next.corrections.map(({ term: id }) => ({ term: id, ...wordingOf(findTerm(record, id)), before: wordingOf(findTerm(before, id)), file: findTerm(before, id).file }));
  const judged = next.adrs.map(({ adr, approve }) => ({ approve, adr: findAdr(record, adr) }));
  const approves = judged.filter(j => j.approve).map(({ adr: { id, title, text, from } }) => {
    const undecided = undecidedIn(record, from).map(about);
    return { adr: id, title, text, ...(undecided.length && { undecided }) };
  });
  const gone = record.questions.filter(q => q.split).map(about);
  const asks = next.asks.map(id => findAssumption(before, id)).map(({ id, text, why }) => ({ assumption: id, text, why }));
  const discards = judged.filter(j => !j.approve).map(({ adr: { id, title } }) => ({ adr: id, title }));
  // With other axes, or with a question reopened since they changed, also what the agent has to rate again on them.
  const unrated = record.questions.filter(q => needsRatings(q) && q.options.some(o => missingAxes(record, o).length));
  return { send: next.id, ...(next.finish && { finish: true, ...(gone.length && { splitOff: gone }) }), ...(next.reopen && { reopen: true }), answers, defers, reopens, splits, prototypes, comments, corrections, approves, discards, asks, opens: ready(record).map(q => q.id), ...(next.axes && { axes: next.axes }), ...((next.axes || unrated.length) && { unrated: unrated.map(q => q.id) }) };
}

// ── The pause ── It changes no question, and lasts until an agent is back or the
// user sends something. `toTell` has the sessions that don't know yet: each one
// is told the next time it waits, so that it stops.
export function pause(before, toTell) {
  checkGoesOn(before);
  return { ...before, paused: { toTell } };
}
export const isToTell = ({ paused }, session) => Boolean(paused?.toTell.includes(session));
export const tell = (before, session) => ({ ...before, paused: { toTell: before.paused.toTell.filter(other => other !== session) } });
export const unpause = before => ({ ...before, paused: null });

// ── What the agent publishes ──
const REASONS = ['why', 'weakPoint', 'wouldChange'];
const IMPORTANCE = ['key', 'taste', 'minor', 'normal'];

function readQuestion(input, old) {
  const what = `Question "${input?.id}"`;
  onlyFields(what, input, ['id', 'title', 'body', 'topic', 'importance', 'options', 'recommended', ...REASONS, 'dependsOn'], ONLY_THE_USER);
  // Rewriting a question keeps what is left out, but new options need their own
  // recommendation, with its reasons.
  const kept = Object.entries(old ?? {}).filter(([field]) => !input.options || !['recommended', ...REASONS].includes(field));
  const { id, title, body = '', topic = '', importance = 'normal', options = [], recommended = null, why = '', weakPoint = '', wouldChange = '', dependsOn = [] } = { ...Object.fromEntries(kept), ...input };
  if (!isText(id)) refuse('Every question needs an id.');
  if (!isText(title)) refuse(`${what} needs a title.`);
  if (typeof body !== 'string') refuse(`${what}: its body must be a text.`);
  if (typeof topic !== 'string') refuse(`${what}: its topic must be a text.`);
  if (!IMPORTANCE.includes(importance)) refuse(`${what}: its importance must be one of ${IMPORTANCE.join(', ')}.`);
  if (!isList(options) || !options.every(o => isObject(o) && isText(o.key) && isText(o.title) && ['string', 'undefined'].includes(typeof o.detail))) refuse(`${what}: its options must be a list, each option with a key, a title and, if it needs one, a detail.`);
  for (const option of options) onlyFields(`${what}: an option`, option, ['key', 'title', 'detail', 'whyNot', 'ratings']);
  if (!options.every(o => o.ratings === undefined || isObject(o.ratings))) refuse(`${what}: the ratings of an option must be an object, with a rating for each axis.`);
  const keys = options.map(o => o.key);
  if (new Set(keys).size < keys.length) refuse(`${what}: two options have the same key.`);
  if (keys.length) {
    if (!isText(topic)) refuse(`${what} needs a topic, which groups its decision with others.`);
    if (!keys.includes(recommended)) refuse(`${what}: "recommended" must be the key of one of its options.`);
    if (!isText(why)) refuse(`${what} needs "why", the main reason for what you recommend.`);
    if (!isText(weakPoint)) refuse(`${what} needs "weakPoint", the weak point of what you recommend.`);
    if (importance === 'key' && !isText(wouldChange)) refuse(`${what} is key, so it needs "wouldChange", what would change your recommendation.`);
    if (typeof wouldChange !== 'string') refuse(`${what}: "wouldChange" must be a text.`);
  }
  for (const { key, detail = '', whyNot } of options) {
    if (key === recommended) {
      if (whyNot !== undefined) refuse(`${what}: option "${key}" is the one you recommend, so it can't have "whyNot".`);
      continue;
    }
    if (!isText(whyNot)) refuse(`${what}: option "${key}" needs "whyNot", what makes it worse than the one you recommend.`);
    if (plain(whyNot) === plain(detail)) refuse(`${what}: the "whyNot" of option "${key}" repeats its detail. Say what makes it worse than the one you recommend.`);
  }
  if (!isList(dependsOn)) refuse(`${what}: dependsOn must be a list of question ids.`);
  return { id, title, body, topic: topic.trim(), importance, options: options.map(o => ({ detail: '', ratings: {}, ...o })), recommended, why, weakPoint, wouldChange, dependsOn };
}
const plain = text => text.trim().toLowerCase();

// Every question can open sooner or later, whatever the user answers.
function checkDependencies(record) {
  const ids = record.questions.map(q => q.id);
  for (const { id, dependsOn } of record.questions) {
    const missing = dependsOn.find(d => !ids.includes(d));
    if (missing !== undefined) refuse(`Question "${id}" depends on "${missing}", which isn't on the board.`);
  }
  let left = record.questions;
  for (let before; before !== left.length;) {
    before = left.length;
    left = left.filter(q => q.dependsOn.some(id => left.some(other => other.id === id)));
  }
  if (left.length) refuse(`These questions wait for each other: ${left.map(q => `"${q.id}"`).join(', ')}.`);
}

// Ratings on the axes the user has just changed, or of what they have just
// reopened, by question and option. The axes they leave out keep the rating they had.
function rate(before, record, ratings, send) {
  if (Object.keys(ratings).some(id => !send?.axes && !reopensIn(before, send, id))) refuse('The ratings of what is on the board change only with a send that changes the axes, or that reopens the question.');
  for (const [id, byOption] of Object.entries(ratings)) {
    const question = find(record, id), what = `The ratings of question "${id}"`;
    if (!question || ['decided', 'deferred', 'split'].includes(stateOf(question))) refuse(`${what} can't change: it ${question ? `is ${stateOf(question)}` : "isn't on the board"}.`);
    if (!isObject(byOption)) refuse(`${what} must be an object, with the ratings of each option.`);
    for (const [key, given] of Object.entries(byOption)) {
      const option = question.options.find(o => o.key === key);
      if (!option) refuse(`${what}: it has no option "${key}".`);
      if (!isObject(given)) refuse(`${what}: those of option "${key}" must be an object, with a rating for each axis.`);
      option.ratings = { ...option.ratings, ...given };
    }
  }
}

// The page shows a drawing as an image, so that nothing in it can act on the
// board, and an image needs the namespace and its own proportions.
const isDrawing = value => isText(value) && /^<svg\s[^>]*>.*<\/svg>$/s.test(value.trim())
  && [/\sxmlns=["']http:\/\/www\.w3\.org\/2000\/svg["']/, /\sviewBox=["']\s*(-?[\d.]+[\s,]+){3}[\d.]+\s*["']/].every(needed => needed.test(value.match(/<svg[^>]*>/)[0]));

// `inHand` is the send the agent is on, if any.
function reply(record, input, inHand) {
  onlyFields('A reply', input, ['question', 'text', 'drawing'], ONLY_THE_USER);
  const { question: id, text, drawing } = input, question = onBoard(record, id);
  if (!isText(text)) refuse(`Your reply in question "${id}" needs a text.`);
  if (drawing !== undefined && !isDrawing(drawing)) refuse(`Your reply in question "${id}": its drawing must be a whole <svg>, with xmlns="http://www.w3.org/2000/svg" and a viewBox.`);
  putAnswer(record, question, inHand);
  say(record, question, { text: text.trim(), ...(drawing && { drawing: drawing.trim() }) });
}

// What the user answered goes in the thread once the agent replies to it, before
// the comments it came with, so that the reply comes after all it can be about. It
// keeps the words it had, since the options can change later. It says in `answerIn`
// which send it was in, and not in `send`, which is what makes a comment.
function putAnswer(record, question, inHand) {
  const given = inHand?.answers.find(a => a.question === question.id);
  if (!isAnswer(given) || question.thread.some(m => m.answerIn === inHand.id)) return;
  const { option, text, accept, version } = given, title = titleIn(question, given);
  addBefore(question, m => m.send === inHand.id || isUntaken(record, m), { from: 'user', answerIn: inHand.id, ...(option && { option }), ...(title && { title }), ...(text && { text }), ...(accept && { on: { version, variant: accept } }) });
}

// What the agent says goes before what the user wrote there and it hasn't read yet.
const say = (record, question, message) => addBefore(question, m => isUntaken(record, m), { from: 'agent', ...message, unread: true });

const sentIn = ({ send, answerIn, directionsIn }) => send ?? answerIn ?? directionsIn;
const isUntaken = (record, message) => Boolean(sentIn(message)) && !record.sends.find(s => s.id === sentIn(message)).taken;
function addBefore({ thread }, isLater, message) {
  const at = thread.findIndex(isLater);
  thread.splice(at < 0 ? thread.length : at, 0, { id: randomUUID(), ...message });
}

// The user has seen what was new in the thread.
export function read(before, { question: id } = {}) {
  const record = structuredClone(before);
  for (const message of onBoard(record, id).thread) delete message.unread;
  return record;
}

// Every comment of a send gets an answer, which can come before the rest of the
// work on it. A new version of a prototype answers only the changes asked for on it.
function checkReplies(record, sendId) {
  const silent = record.questions.find(({ thread }) => thread.some((asked, i) => asked.send === sendId && !thread.slice(i).some(m => m.from === 'agent' && (asked.on || !m.version))));
  if (silent) refuse(`The user commented on question "${silent.id}", so it needs a reply in "replies".`);
}

// When the answer to a question changes, or is left in the air, the agent goes
// over the decisions that came from it with the user, in the question's thread.
// So it does with a decision taken while what it comes from is in the air.
function checkReview(record, { answers }, replies) {
  for (const { question: id } of answers.filter(answer => !isAboutPrototype(answer))) {
    const affected = affectedBy(record, id).map(q => `"${q.id}"`).join(', ');
    if (affected && !replies.some(r => r.question === id)) refuse(`The decisions ${affected} depend on question "${id}", so go over them in a reply to it, in "replies".`);
    const undecided = undecidedBase(record, id).map(q => `"${q.id}"`).join(', ');
    if (undecided && stateOf(find(record, id)) === 'decided' && !replies.some(r => r.question === id)) refuse(`Question "${id}" was decided without ${undecided}, which it depends on, so say what that means in a reply to it, in "replies".`);
  }
}

// ── The prototypes ── What the user looks at to decide a question. The agent
// proposes one, or the user thinks of it, but none is built before they ask:
// `asked`, then `shown`, with a version each time the agent changes it, or
// `discarded`. A version is a page the server keeps beside the record or, only if
// the user asked for it, an address in the real one. It is said in the thread.
// What the user wants to see in it are its `directions`, for whoever builds it.
// Accepting a variant is an answer to the question.
function putPrototype(record, input) {
  const { question: id, propose, html, url, note } = input ?? {}, what = `The prototype of question "${id}"`;
  onlyFields(what, input, ['question', 'propose', 'html', 'url', 'variants', 'note'], ONLY_THE_USER_ACCEPTS);
  const question = onBoard(record, id), { prototype } = question, state = stateOf(question), old = lastVersion(prototype);
  if (propose !== undefined) {
    if (!isText(propose) || Object.keys(input).length > 2) refuse(`${what}: "propose" goes alone, and says why seeing it would settle the question.`);
    if (!['open', 'foreseen'].includes(state)) refuse(`${what} can't be proposed: the question is ${state}.`);
    if (!hasNone(prototype)) refuse(`${what} was already asked for.`);
    question.proposal = propose.trim();
    return;
  }
  if (state !== 'open') refuse(`${what} can't be shown: the question isn't open.`);
  if (hasNone(prototype)) refuse(`${what} can't be built until the user asks for it, with the button on the board. You can only "propose" it.`);
  if (sentAnswer(record, id)) refuse(`${what} can't change now: the user has sent an answer to the question meanwhile. Tell them so in a reply instead, and read that send next.`);
  if (!isText(note)) refuse(`${what} needs "note": what it shows or, in a new version, what changed.`);
  if (url === undefined ? !isText(html) : html !== undefined) refuse(`${what} needs "file", the path of the HTML that holds the whole of it.`);
  if (url !== undefined && !prototype.inPage) refuse(`${what} must be a "file" of its own: the user didn't ask for it inside the real page.`);
  if (url !== undefined && !(typeof url === 'string' && /^https?:\/\//.test(url) && URL.canParse(url))) refuse(`${what}: its "url" must be the whole address of the real page.`);
  const version = prototype.versions.length + 1, variants = input.variants === undefined && old ? old.variants : readVariants(what, question, input.variants);
  Object.assign(prototype, { state: 'shown', versions: [...prototype.versions, { version, variants, ...(url && { url }) }] });
  say(record, question, { text: note.trim(), version });
}

// What the user switches between. One with the key of an option is that option.
function readVariants(what, { options }, variants) {
  if (!isList(variants) || !variants.length) refuse(`${what} needs "variants", a list with the key of each one.`);
  const read = variants.map(variant => {
    onlyFields(`${what}: a variant`, variant, ['key', 'title']);
    const { key, title = options.find(o => o.key === key)?.title } = variant;
    if (!isText(key) || !isText(title)) refuse(`${what}: variant "${key}" needs a key, and a title unless it is one of the options.`);
    return { key, title };
  });
  if (new Set(read.map(v => v.key)).size < read.length) refuse(`${what}: two variants have the same key.`);
  return read;
}

// The one the user asked for is built in the same step, or they are told why not.
function checkPrototypes({ answers }, { prototypes, replies }) {
  const silent = answers.find(a => a.build && ![...prototypes, ...replies].some(p => p.question === a.question));
  if (silent) refuse(`The user asked for a prototype of question "${silent.question}", so give it in "prototypes", or say in a reply, in "replies", what stops you.`);
}

// ── The glossary ── The agent writes each term in the repo as it is agreed, and
// then publishes it here with the file it is in. With `writes` false nothing is
// written, and the terms are only here.
const findTerm = (record, id) => record.terms.find(t => t.id === id);
const wordingOf = ({ name, definition, avoid }) => ({ name, definition, avoid });

function checkFile(record, what, file) {
  if (file !== undefined && !record.writes) refuse(`${what} can't have "file": in this grilling nothing is written, and it stays only in the record.`);
  if (file !== undefined && !isText(file)) refuse(`${what}: "file" must be the path it is written in.`);
}

// What a term or an ADR comes from, which is shown with it.
function checkOrigin(record, what, from) {
  if (!isList(from) || !from.length) refuse(`${what} needs "from", a list with the questions it comes from.`);
  for (const id of from) if (stateOf(onBoard(record, id)) === 'foreseen') refuse(`${what} can't come from question "${id}", which hasn't been asked yet.`);
}

function putTerm(record, input) {
  const what = `Term "${input?.id}"`;
  onlyFields(what, input, ['id', 'name', 'definition', 'avoid', 'from', 'file']);
  const old = findTerm(record, input.id), { id, name, definition, avoid = [], from } = { ...old, ...input };
  if (!isText(id)) refuse('Every term needs an id.');
  checkWording(what, { name, definition, avoid });
  checkOrigin(record, what, from);
  checkFile(record, what, input.file);
  if (record.writes && !input.file) refuse(`${what}: write it in the glossary first, and say where in "file".`);
  const term = { id, name, definition, avoid, from, file: input.file ?? null };
  if (old) Object.assign(old, term); else record.terms.push(term);
}

function checkWording(what, { name, definition, avoid }) {
  if (!isText(name)) refuse(`${what} needs a name.`);
  if (!isText(definition)) refuse(`${what} needs a definition.`);
  if (!isList(avoid) || !avoid.every(isText)) refuse(`${what}: "avoid" must be a list of words.`);
}

// What the user changes in a term, which leaves alone what the agent changes
// meanwhile in the rest. It counts once the agent has handled it.
function addCorrection(record, sent, correction) {
  const { term: id, ...changed } = correction ?? {}, what = `The correction of term "${id}"`, term = findTerm(record, id);
  if (!term) refuse(`Term "${id}" isn't on the board.`);
  onlyFields(what, changed, ['name', 'definition', 'avoid']);
  if (!Object.keys(changed).length) refuse(`${what} changes nothing.`);
  checkWording(what, { ...term, ...changed });
  if (sendOfCorrection(record, id)) refuse(`${what} was already sent.`);
  sent.corrections.push({ term: id, ...changed });
}

// What the user corrected is written again in the same step. If the term goes
// instead, they are told why.
function checkCorrections(before, record, { corrections }, { terms, replies }) {
  for (const { term: id } of corrections) {
    if (!findTerm(record, id)) {
      const { from } = findTerm(before, id);
      if (!replies.some(r => from.includes(r.question))) refuse(`The user corrected term "${id}", so before dropping it say why in a reply to a question it comes from, in "replies".`);
    } else if (record.writes && !terms.some(t => t.id === id)) refuse(`The user corrected term "${id}", so write it again in the glossary and give it in "terms", with its "file".`);
  }
}

function dropTerm(record, id) {
  if (!findTerm(record, id)) refuse(`Term "${id}" isn't on the board.`);
  if (sendOfCorrection(record, id)) refuse(`Term "${id}" can't be dropped: the user corrected it, so read that send first.`);
  record.terms = record.terms.filter(t => t.id !== id);
}

// ── The ADRs ── The agent proposes each one with the text it will have, and writes
// it in the repo only once the user approves it: `proposed`, `approved` and then
// `written`, or `discarded`. Its version changes with its text, so that what the
// user approves is what they read. While a question it comes from has no answer
// it is on hold: it can't be approved, and an approval not yet written is lost.
const findAdr = (record, id) => record.adrs.find(a => a.id === id);
const isAdrOnHold = (record, { state, from }) => state !== 'written' && undecidedIn(record, from).length > 0;
const adrsToAnswer = record => record.adrs.filter(a => a.state === 'proposed' && !isAdrOnHold(record, a));

function putAdr(record, input) {
  const what = `ADR "${input?.id}"`;
  onlyFields(what, input, ['id', 'title', 'text', 'why', 'from', 'file'], ONLY_THE_USER_APPROVES);
  const old = findAdr(record, input.id), { file, ...given } = input, { id, title, text, why, from } = { ...old, ...given };
  if (!isText(id)) refuse('Every ADR needs an id.');
  if (!isText(title)) refuse(`${what} needs a title.`);
  if (!isText(text)) refuse(`${what} needs a text, the one it will have in the repo.`);
  if (!isText(why)) refuse(`${what} needs "why", the reason to record it.`);
  checkOrigin(record, what, from);
  checkFile(record, what, file);
  const adr = old ?? { id, version: 0, state: 'proposed', file: null };
  if (!old) record.adrs.push(adr);
  if (title !== old?.title || text !== old?.text) {
    if (adr.state === 'written') refuse(`${what} is already written. Propose another one, and say in it which one it replaces.`);
    if (sendOfAdr(record, id)) refuse(`${what} can't change now: the user has sent an answer to it, so read that send first.`);
    Object.assign(adr, { state: 'proposed', version: adr.version + 1 });
  }
  Object.assign(adr, { title, text, why, from });
  if (isAdrOnHold(record, adr)) refuse(`${what} can't be proposed or written until question "${undecidedIn(record, from)[0].id}" is decided.`);
  if (file === undefined) return;
  if (!['approved', 'written'].includes(adr.state)) refuse(`${what} can't be written: the user has to approve it first, as it is now.`);
  Object.assign(adr, { state: 'written', file });
}

function addVerdict(record, sent, verdict) {
  const { adr: id, approve, discard } = verdict ?? {}, adr = findAdr(record, id) ?? refuse(`ADR "${id}" isn't on the board.`);
  if ([approve, discard].filter(given => given !== undefined).length !== 1 || (approve ?? discard) !== true) refuse(`ADR "${id}" needs to be approved or discarded.`);
  const onHold = isAdrOnHold(record, adr);
  if (!isAbout(verdict, { ...adr, onHold })) refuse(approve && onHold ? `ADR "${id}" can't be approved until every question it comes from is decided.` : `ADR "${id}" is ${adr.state}, or its text has changed.`);
  if (sendOfAdr(record, id)) refuse(`An answer to ADR "${id}" was already sent.`);
  sent.adrs.push({ adr: id, ...(approve ? { approve } : { discard }) });
}

// One that is approved is written in the same step.
function checkAdrs(record) {
  const unwritten = record.adrs.find(a => a.state === 'approved');
  if (record.writes && unwritten) refuse(`The user approved ADR "${unwritten.id}", so write it and give it in "adrs", with its "file". If it no longer fits, give it another "text" and the user will have to approve it again.`);
}

// ── The assumptions ── What the agent took as given without asking, which the
// user sees before they finish. One becomes a question, with its same id, when
// the user wants to decide it, or when the agent thinks better of it.
const findAssumption = (record, id) => record.assumptions.find(a => a.id === id);

function putAssumption(record, input) {
  const what = `Assumption "${input?.id}"`;
  onlyFields(what, input, ['id', 'text', 'why']);
  const old = findAssumption(record, input.id), assumption = { ...old, ...input };
  if (!isText(input.id)) refuse('Every assumption needs an id.');
  if (find(record, input.id)) refuse(`${what}: there is a question with that id.`);
  if (!isText(assumption.text)) refuse(`${what} needs a text, what you took as given.`);
  if (!isText(assumption.why)) refuse(`${what} needs "why", what made you take it as given.`);
  if (old) Object.assign(old, assumption); else record.assumptions.push(assumption);
}

function dropAssumption(record, id) {
  if (!findAssumption(record, id)) refuse(`Assumption "${id}" isn't on the board.`);
  if (sendOfAsk(record, id)) refuse(`Assumption "${id}" can't go now: the user wants to decide it, so read that send first.`);
  record.assumptions = record.assumptions.filter(a => a.id !== id);
}

function addAsk(record, sent, id) {
  if (!findAssumption(record, id)) refuse(`Assumption "${id}" isn't on the board.`);
  if (sendOfAsk(record, id)) refuse(`Assumption "${id}" was already sent.`);
  sent.asks.push(id);
}

export function publish(before, input, answering = []) {
  onlyFields('What you publish', input, ['send', 'questions', 'drop', 'ratings', 'replies', 'terms', 'dropTerms', 'adrs', 'prototypes', 'splits', 'assumptions', 'dropAssumptions', 'proposeFinish'], ONLY_THE_USER);
  const record = structuredClone(before), { send: handledSend, questions = [], drop = [], ratings = {}, replies = [], terms = [], dropTerms = [], adrs = [], prototypes = [], splits = [], assumptions = [], dropAssumptions = [], proposeFinish = false } = input;
  if (![questions, drop, replies, terms, dropTerms, adrs, prototypes, splits, assumptions, dropAssumptions].every(isList)) refuse('"questions", "drop", "replies", "terms", "dropTerms", "adrs", "prototypes", "splits", "assumptions" and "dropAssumptions" must be lists.');
  if (typeof proposeFinish !== 'boolean') refuse('"proposeFinish" must be true or false.');
  if (!isObject(ratings)) refuse('"ratings" must be an object, with the ratings of each question.');
  const next = handledSend === undefined ? undefined : firstUnhandled(record);
  if (handledSend !== undefined) {
    if (next?.id !== handledSend) refuse(`There is no send "${handledSend}" to handle. ${next ? `The one to handle is "${next.id}".` : 'All of them are handled.'}`);
    if (!next.taken) refuse(`Read the send "${next.id}" first, with wait.`);
    handle(record, answering);
  }
  const waiting = leftWaiting(before, record, answering);
  if (!next && sendOfFinish(record)) refuse('The user is finishing the grilling, so read that send first, with wait.');
  if (next?.finish && (proposeFinish || [questions, drop, Object.keys(ratings), replies, terms, dropTerms, adrs, prototypes, splits, assumptions, dropAssumptions].flat().length)) refuse('The user has finished the grilling, so "send" goes alone.');
  if (record.finished && !next?.finish) refuse('The grilling is finished, and only the user opens it again, from the board.');
  rate(before, record, ratings, next);
  for (const id of drop) {
    if (!idsIn(record, 'foreseen').includes(id)) refuse(`Question "${id}" can't be dropped: it isn't a foreseen question.`);
    if (find(record, id).thread.some(m => m.from === 'user')) refuse(`Question "${id}" can't be dropped: the user commented on it.`);
    if (sentAnswer(record, id)) refuse(`Question "${id}" can't be dropped: the user takes it to a grilling of its own, so read that send first.`);
    record.questions.splice(record.questions.indexOf(find(record, id)), 1);
  }
  for (const given of questions) {
    const old = find(record, given?.id), question = readQuestion(given, old);
    const gone = given.dependsOn?.find(id => find(record, id)?.split);
    if (gone !== undefined) refuse(`Question "${question.id}" can't depend on "${gone}", which was taken to a grilling of its own: it would never open.`);
    if (findAssumption(record, question.id)) dropAssumption(record, question.id);
    if (!old) record.questions.push({ number: ++record.lastNumber, ...untouched(), ...question });
    // One the user has just reopened can be asked again in view of what changed.
    else if (stateOf(old) === 'foreseen' || reopensIn(before, next, old.id) || staysWithout(record, old, given)) Object.assign(old, question);
    else refuse(`Question "${question.id}" was already asked. Ask what is missing in a new question.`);
  }
  for (const id of dropAssumptions) dropAssumption(record, id);
  for (const given of assumptions) putAssumption(record, given);
  const unasked = next?.asks.find(id => !find(record, id));
  if (unasked !== undefined) refuse(`The user wants to decide assumption "${unasked}", so give a question with that id in "questions".`);
  const inHand = next ?? sendWith(record, s => s.taken);
  for (const given of replies) reply(record, given, inHand);
  for (const given of prototypes) putPrototype(record, given);
  const twice = prototypes.find((given, i) => prototypes.findIndex(p => p.question === given.question) < i);
  if (twice) refuse(`Question "${twice.question}" can only have one prototype at a time in "prototypes".`);
  for (const id of dropTerms) dropTerm(record, id);
  for (const given of terms) putTerm(record, given);
  for (const given of adrs) putAdr(record, given);
  for (const given of splits) putSplit(record, given);
  checkAdrs(record);
  checkRatings(record);
  checkDependencies(record);
  if (next) {
    checkSplits(record, next, waiting, { splits, replies });
    checkReplies(record, next.id);
    checkReview(record, next, replies);
    checkCorrections(before, record, next, { terms, replies });
    checkPrototypes(next, { prototypes, replies });
  }
  // What opens without a send joins the round the user is answering, if any.
  const last = Math.max(0, ...record.questions.map(q => q.round));
  const joins = handledSend === undefined && record.questions.some(q => q.round === last && stateOf(q) === 'open');
  for (const question of ready(record)) question.round = joins ? last : last + 1;
  const withoutOptions = record.questions.find(q => stateOf(q) === 'open' && !q.options.length);
  if (withoutOptions) refuse(`Question "${withoutOptions.id}" opens now, so it needs options and the one you recommend.`);
  const [open] = idsIn(record, 'open');
  if (proposeFinish && open !== undefined) refuse(`You can't propose finishing yet: question "${open}" is open.`);
  record.proposesFinish = open === undefined && (proposeFinish || record.proposesFinish);
  return record;
}

// The foreseen questions that can open: everything they depend on is decided.
function ready(record) {
  const decided = idsIn(record, 'decided');
  return record.questions.filter(q => stateOf(q) === 'foreseen' && q.dependsOn.every(id => decided.includes(id)));
}

// Whether a foreseen question waits for one that was deferred or split off,
// directly or through others, so that it can't open unless the user acts on it.
const isOnHold = (record, question) => stateOf(question) === 'foreseen' && question.dependsOn.map(id => find(record, id)).some(d => ['deferred', 'split'].includes(stateOf(d)) || isOnHold(record, d));

// What the agent needs to know after publishing.
export function summary(before, after) {
  const asked = before.questions.filter(q => q.round).map(q => q.id);
  const opened = after.questions.filter(q => q.round && !asked.includes(q.id)).map(q => q.id);
  const foreseen = idsIn(after, 'foreseen'), onHold = foreseen.filter(id => isOnHold(after, find(after, id)));
  return { opened, open: idsIn(after, 'open'), foreseen: foreseen.filter(id => !onHold.includes(id)), onHold, proposed: adrsToAnswer(after).map(a => a.id), nextSend: firstUnhandled(after)?.id ?? null };
}

// A grilling in the list, from its view, with the split-off questions that have none yet.
export function listed({ title, questions, adrs, unfinished }) {
  const count = state => questions.filter(q => q.state === state && !q.onHold).length;
  return { title, decided: count('decided'), open: count('open'), foreseen: count('foreseen'), deferred: count('deferred'), proposed: adrs.filter(a => a.state === 'proposed' && !a.onHold).length, unfinished,
    splits: questions.filter(q => q.split && !q.split.with && !q.split.grilling).map(({ number, title }) => ({ number, title })) };
}

// A round is finished when nothing in it is open. One that ends with nothing
// decided isn't: all it has are deferred questions.
function rounds(record) {
  const numbers = [...new Set(record.questions.map(q => q.round).filter(Boolean))].sort((a, b) => a - b);
  return numbers.map(number => {
    const states = record.questions.filter(q => q.round === number).map(stateOf);
    return { number, finished: !states.includes('open') && states.includes('decided') };
  });
}

// The record as the page and the agent read it. `agent` says whether one is
// connected and whether one works on the send that was taken. If nobody does, it
// is saved for the next one.
export function view(record, agent = { connected: false, working: false }) {
  const questions = record.questions.map(question => ({
    ...question, state: stateOf(question), sent: sentAnswer(record, question.id), progress: progressOf(sendOf(record, question.id), agent), onHold: isOnHold(record, question), affects: affectedBy(record, question.id).map(q => q.id),
    joins: isLeft(stateOf(question)) ? joins(record, question) : [], takes: isLeft(stateOf(question)) ? onlyOn(record, [question.id]) : [],
    newReply: question.thread.some(m => m.unread),
    thread: question.thread.map(({ send, ...message }) => ({ ...message, progress: progressOf(sendWith(record, s => s.id === send), agent) })),
  }));
  const terms = record.terms.map(term => {
    const sent = sendOfCorrection(record, term.id), { term: id, ...wording } = sent?.corrections.find(c => c.term === term.id) ?? {};
    return { ...term, sent: sent ? wording : null, progress: progressOf(sent, agent) };
  });
  const adrs = record.adrs.map(adr => {
    const sent = sendOfAdr(record, adr.id), { adr: id, ...verdict } = sent?.adrs.find(a => a.adr === adr.id) ?? {};
    return { ...adr, onHold: isAdrOnHold(record, adr), sent: sent ? verdict : null, progress: progressOf(sent, agent) };
  });
  return {
    id: record.id,
    title: record.title,
    commit: record.commit ?? null,
    origin: record.origin,
    brief: record.brief,
    language: record.language,
    texts: { ...shippedTexts('en'), ...shippedTexts(record.language), ...record.texts },
    axes: record.axes,
    sentAxes: sendOfAxes(record)?.axes ?? null,
    axesProgress: progressOf(sendOfAxes(record), agent),
    working: (agent.working && firstUnhandled(record)?.taken) || null,
    rounds: rounds(record),
    paused: Boolean(record.paused),
    assumptions: record.assumptions.map(assumption => {
      const sent = sendOfAsk(record, assumption.id);
      return { ...assumption, sent: Boolean(sent), progress: progressOf(sent, agent) };
    }),
    // It holds while the user sends nothing else.
    proposesFinish: record.proposesFinish && !hasSend(record),
    finished: record.finished,
    finishing: progressOf(sendOfFinish(record), agent),
    reopening: progressOf(sendOfReopen(record), agent),
    // Until the user finishes it, and from when they open it again.
    unfinished: !record.finished || hasSend(record),
    questions,
    writes: record.writes,
    terms,
    adrs,
  };
}
