// The record of one grilling and its rules. The server runs every change through
// here, so neither the page nor the agent can break them.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

// A change the rules don't allow. Its message is for whoever asked for it.
export class Refused extends Error {}
const refuse = message => { throw new Refused(message); };

const isText = value => typeof value === 'string' && value.trim() !== '';
const isList = Array.isArray;
const isObject = value => value !== null && typeof value === 'object' && !isList(value);

const ONLY_THE_USER = ' Only what the user sends decides a question.';
function onlyFields(what, value, allowed, why = '') {
  if (!isObject(value)) refuse(`${what} must be an object.`);
  const extra = Object.keys(value).filter(key => !allowed.includes(key));
  if (extra.length) refuse(`${what} can't have ${extra.join(', ')}, only ${allowed.join(', ')}.${why}`);
}

const find = (record, id) => record.questions.find(q => q.id === id);
const stateOf = question => question.decision ? 'decided' : question.round ? 'open' : 'foreseen';
const idsIn = (record, state) => record.questions.filter(q => stateOf(q) === state).map(q => q.id);

// `commit` is the one the repo is at, if there is one.
export function create(input, commit) {
  onlyFields('The grilling', input, ['title', 'language', 'texts', 'axes', 'questions']);
  const { title, language, texts = {}, questions } = input, axes = readAxes(input.axes);
  if (!isText(title)) refuse('The grilling needs a title.');
  checkTexts(language, texts);
  if (!isList(questions) || !questions.length) refuse('The first round needs at least one question.');
  return publish({ id: randomUUID(), title, commit, language, texts, axes, lastNumber: 0, questions: [], sends: [] }, { questions });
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
const needsRatings = question => question.importance !== 'taste' && stateOf(question) !== 'decided';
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
    .map(([key, text]) => [key, text.match(/\{\w+\}/)?.[0] ?? ''])
    .filter(([key, gap]) => !isText(texts[key]) || !texts[key].includes(gap));
  if (wrong.length) refuse(`The page's texts in "${language}" need a translation of texts/en.json in "texts". Missing or wrong: ${wrong.map(([key, gap]) => key + (gap && ` (with ${gap})`)).join(', ')}.`);
}

// ── What the user sends ── The only way to decide a question. It is decided
// once the agent has handled the send, so that the questions it opens can first
// be rewritten in view of the answer. The agent works on one send at a time, the
// one it has taken, and what is sent meanwhile joins into the one that waits.
const firstUnhandled = record => record.sends.find(s => !s.handled);
const answerOf = ({ option, text }) => option ? { option } : { text };

const sendWith = (record, isIt) => record.sends.find(s => !s.handled && isIt(s));
const sendOf = (record, id) => sendWith(record, s => s.answers.some(a => a.question === id));
const sendOfAxes = record => sendWith(record, s => s.axes);
const progressOf = (s, { connected, working }) => !s ? null : s.taken && working ? 'working' : s.taken || !connected ? 'saved' : 'queued';

function sentAnswer(record, id) {
  const answer = sendOf(record, id)?.answers.find(a => a.question === id);
  return answer ? answerOf(answer) : null;
}

export function send(before, input) {
  const record = structuredClone(before), { answers = [], axes } = input ?? {};
  if (!isList(answers) || (!answers.length && axes === undefined)) refuse('A send needs at least one answer, or other axes.');
  if (axes !== undefined && sendOfAxes(record)) refuse('Other axes were already sent.');
  let sent = sendWith(record, s => !s.taken);
  if (!sent) record.sends.push(sent = { id: `s${record.sends.length + 1}`, handled: false, taken: null, answers: [] });
  if (axes !== undefined) sent.axes = readAxes(axes);
  for (const answer of answers) {
    const { question: id, option, text } = answer ?? {};
    const question = find(record, id);
    if (!question || stateOf(question) !== 'open') refuse(`Question "${id}" isn't open.`);
    if (sentAnswer(record, id)) refuse(`Question "${id}" was already sent.`);
    if (question.options.some(o => o.key === option)) sent.answers.push({ question: id, option });
    else if (option === undefined && isText(text)) sent.answers.push({ question: id, text: text.trim() });
    else refuse(`Question "${id}" needs one of its options or a text.`);
  }
  return record;
}

function handle(record) {
  const next = firstUnhandled(record);
  next.handled = true;
  for (const answer of next.answers) find(record, answer.question).decision = answerOf(answer);
  if (!next.axes) return;
  record.axes = next.axes;
  for (const question of record.questions.filter(needsRatings)) for (const option of question.options) option.ratings = keepAxes(option.ratings, record.axes);
}

export const hasSend = record => Boolean(firstUnhandled(record));
export const isTaken = record => Boolean(firstUnhandled(record)?.taken);

// The agent takes the send it has to handle: the same one until it publishes
// that it has. Reading it again starts the work on it over.
export function take(before) {
  const record = structuredClone(before);
  firstUnhandled(record).taken = { since: Date.now(), text: null };
  return record;
}

// What the agent says it is doing with the send it has taken.
export function report(before, { text } = {}) {
  const record = structuredClone(before), next = firstUnhandled(record);
  if (!next?.taken) refuse('You have no send to report on. Read one first, with wait.');
  if (!isText(text) || text.trim().length > 80 || /[\r\n]/.test(text.trim())) refuse('Say what you are doing in one line of up to 80 characters.');
  next.taken.text = text.trim();
  return record;
}

// What the agent reads of the send it has taken.
export function takenSend(before) {
  const record = structuredClone(before), next = firstUnhandled(record);
  const answers = next.answers.map(({ question: id, option, text }) => {
    const { number, title, options } = find(record, id);
    return { question: id, number, title, ...(option ? { option, answer: options.find(o => o.key === option).title } : { answer: text }) };
  });
  handle(record);
  // With other axes, also the questions the agent has to rate again on them.
  const unrated = record.questions.filter(q => needsRatings(q) && q.options.some(o => missingAxes(record, o).length));
  return { send: next.id, answers, opens: ready(record).map(q => q.id), ...(next.axes && { axes: next.axes, unrated: unrated.map(q => q.id) }) };
}

// ── What the agent publishes ──
const REASONS = ['why', 'weakPoint', 'wouldChange'];
const IMPORTANCE = ['key', 'taste', 'minor', 'normal'];

function readQuestion(input, old) {
  const what = `Question "${input?.id}"`;
  onlyFields(what, input, ['id', 'title', 'body', 'importance', 'options', 'recommended', ...REASONS, 'dependsOn'], ONLY_THE_USER);
  // Rewriting a question keeps what is left out, but new options need their own
  // recommendation, with its reasons.
  const kept = Object.entries(old ?? {}).filter(([field]) => !input.options || !['recommended', ...REASONS].includes(field));
  const { id, title, body = '', importance = 'normal', options = [], recommended = null, why = '', weakPoint = '', wouldChange = '', dependsOn = [] } = { ...Object.fromEntries(kept), ...input };
  if (!isText(id)) refuse('Every question needs an id.');
  if (!isText(title)) refuse(`${what} needs a title.`);
  if (typeof body !== 'string') refuse(`${what}: its body must be a text.`);
  if (!IMPORTANCE.includes(importance)) refuse(`${what}: its importance must be one of ${IMPORTANCE.join(', ')}.`);
  if (!isList(options) || !options.every(o => isObject(o) && isText(o.key) && isText(o.title) && ['string', 'undefined'].includes(typeof o.detail))) refuse(`${what}: its options must be a list, each option with a key, a title and, if it needs one, a detail.`);
  for (const option of options) onlyFields(`${what}: an option`, option, ['key', 'title', 'detail', 'whyNot', 'ratings']);
  if (!options.every(o => o.ratings === undefined || isObject(o.ratings))) refuse(`${what}: the ratings of an option must be an object, with a rating for each axis.`);
  const keys = options.map(o => o.key);
  if (new Set(keys).size < keys.length) refuse(`${what}: two options have the same key.`);
  if (keys.length) {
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
  return { id, title, body, importance, options: options.map(o => ({ detail: '', ratings: {}, ...o })), recommended, why, weakPoint, wouldChange, dependsOn };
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

// Ratings on the axes the user has just changed, by question and option. The
// axes they leave out keep the rating they had.
function rate(record, ratings, changedAxes) {
  if (Object.keys(ratings).length && !changedAxes) refuse('The ratings of what is on the board change only with a send that changes the axes.');
  for (const [id, byOption] of Object.entries(ratings)) {
    const question = find(record, id), what = `The ratings of question "${id}"`;
    if (!question || stateOf(question) === 'decided') refuse(`${what} can't change: it ${question ? 'is decided' : "isn't on the board"}.`);
    if (!isObject(byOption)) refuse(`${what} must be an object, with the ratings of each option.`);
    for (const [key, given] of Object.entries(byOption)) {
      const option = question.options.find(o => o.key === key);
      if (!option) refuse(`${what}: it has no option "${key}".`);
      if (!isObject(given)) refuse(`${what}: those of option "${key}" must be an object, with a rating for each axis.`);
      option.ratings = { ...option.ratings, ...given };
    }
  }
}

export function publish(before, input) {
  onlyFields('What you publish', input, ['send', 'questions', 'drop', 'ratings'], ONLY_THE_USER);
  const record = structuredClone(before), { send: handledSend, questions = [], drop = [], ratings = {} } = input;
  if (!isList(questions) || !isList(drop)) refuse('"questions" and "drop" must be lists.');
  if (!isObject(ratings)) refuse('"ratings" must be an object, with the ratings of each question.');
  if (handledSend !== undefined) {
    const next = firstUnhandled(record);
    if (next?.id !== handledSend) refuse(`There is no send "${handledSend}" to handle. ${next ? `The one to handle is "${next.id}".` : 'All of them are handled.'}`);
    if (!next.taken) refuse(`Read the send "${next.id}" first, with wait.`);
    handle(record);
    rate(record, ratings, next.axes);
  } else rate(record, ratings);
  for (const id of drop) {
    if (!idsIn(record, 'foreseen').includes(id)) refuse(`Question "${id}" can't be dropped: it isn't a foreseen question.`);
    record.questions.splice(record.questions.indexOf(find(record, id)), 1);
  }
  for (const given of questions) {
    const old = find(record, given?.id), question = readQuestion(given, old);
    if (!old) record.questions.push({ number: ++record.lastNumber, round: null, decision: null, ...question });
    else if (stateOf(old) === 'foreseen') Object.assign(old, question);
    else refuse(`Question "${question.id}" was already asked. Ask what is missing in a new question.`);
  }
  checkRatings(record);
  checkDependencies(record);
  // What opens without a send joins the round the user is answering, if any.
  const last = Math.max(0, ...record.questions.map(q => q.round));
  const joins = handledSend === undefined && record.questions.some(q => q.round === last && stateOf(q) === 'open');
  for (const question of ready(record)) {
    if (!question.options.length) refuse(`Question "${question.id}" opens now, so it needs options and the one you recommend.`);
    question.round = joins ? last : last + 1;
  }
  return record;
}

// The foreseen questions that can open: everything they depend on is decided.
function ready(record) {
  const decided = idsIn(record, 'decided');
  return record.questions.filter(q => stateOf(q) === 'foreseen' && q.dependsOn.every(id => decided.includes(id)));
}

// What the agent needs to know after publishing.
export function summary(before, after) {
  const asked = before.questions.filter(q => q.round).map(q => q.id);
  const opened = after.questions.filter(q => q.round && !asked.includes(q.id)).map(q => q.id);
  return { opened, open: idsIn(after, 'open'), foreseen: idsIn(after, 'foreseen') };
}

// A grilling in the list, from its view. It is unfinished while it has something to decide.
export function listed({ title, questions }) {
  const count = state => questions.filter(q => q.state === state).length, open = count('open'), foreseen = count('foreseen');
  return { title, decided: count('decided'), open, foreseen, unfinished: open + foreseen > 0 };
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
  return {
    id: record.id,
    title: record.title,
    commit: record.commit ?? null,
    language: record.language,
    texts: { ...shippedTexts('en'), ...shippedTexts(record.language), ...record.texts },
    axes: record.axes,
    sentAxes: sendOfAxes(record)?.axes ?? null,
    axesProgress: progressOf(sendOfAxes(record), agent),
    working: (agent.working && firstUnhandled(record)?.taken) || null,
    rounds: rounds(record),
    questions: record.questions.map(question => ({ ...question, state: stateOf(question), sent: sentAnswer(record, question.id), progress: progressOf(sendOf(record, question.id), agent) })),
  };
}
