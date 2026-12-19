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

export function create(input) {
  onlyFields('The grilling', input, ['title', 'language', 'texts', 'questions']);
  const { title, language, texts = {}, questions } = input;
  if (!isText(title)) refuse('The grilling needs a title.');
  checkTexts(language, texts);
  if (!isList(questions) || !questions.length) refuse('The first round needs at least one question.');
  return publish({ id: randomUUID(), title, language, texts, lastNumber: 0, questions: [], sends: [] }, { questions });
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
// be rewritten in view of the answer.
const firstUnhandled = record => record.sends.find(s => !s.handled);
const answerOf = ({ option, text }) => option ? { option } : { text };

function sentAnswer(record, id) {
  const answer = record.sends.filter(s => !s.handled).flatMap(s => s.answers).find(a => a.question === id);
  return answer ? answerOf(answer) : null;
}

export function send(before, input) {
  const record = structuredClone(before), answers = input?.answers;
  if (!isList(answers) || !answers.length) refuse('A send needs at least one answer.');
  const sent = { id: `s${record.sends.length + 1}`, handled: false, answers: [] };
  record.sends.push(sent);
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
}

// The send the agent has to handle: the same one until it publishes that it has.
export function nextSend(before) {
  const record = structuredClone(before), next = firstUnhandled(record);
  if (!next) return null;
  const answers = next.answers.map(({ question: id, option, text }) => {
    const { number, title, options } = find(record, id);
    return { question: id, number, title, ...(option ? { option, answer: options.find(o => o.key === option).title } : { answer: text }) };
  });
  handle(record);
  return { send: next.id, answers, opens: ready(record).map(q => q.id) };
}

// ── What the agent publishes ──
function readQuestion(input, old) {
  const what = `Question "${input?.id}"`;
  onlyFields(what, input, ['id', 'title', 'body', 'options', 'recommended', 'dependsOn'], ONLY_THE_USER);
  // Rewriting a question keeps what is left out, but new options need their own
  // recommendation.
  const { recommended: oldRecommended, ...rest } = old ?? {};
  const { id, title, body = '', options = [], recommended = input.options ? null : oldRecommended ?? null, dependsOn = [] } = { ...rest, ...input };
  if (!isText(id)) refuse('Every question needs an id.');
  if (!isText(title)) refuse(`${what} needs a title.`);
  if (typeof body !== 'string') refuse(`${what}: its body must be a text.`);
  if (!isList(options) || !options.every(o => isObject(o) && isText(o.key) && isText(o.title) && typeof (o.detail ?? '') === 'string')) refuse(`${what}: its options must be a list, each option with a key, a title and, if it needs one, a detail.`);
  for (const option of options) onlyFields(`${what}: an option`, option, ['key', 'title', 'detail']);
  const keys = options.map(o => o.key);
  if (new Set(keys).size < keys.length) refuse(`${what}: two options have the same key.`);
  if (keys.length && !keys.includes(recommended)) refuse(`${what}: "recommended" must be the key of one of its options.`);
  if (!isList(dependsOn)) refuse(`${what}: dependsOn must be a list of question ids.`);
  return { id, title, body, options: options.map(o => ({ detail: '', ...o })), recommended, dependsOn };
}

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

export function publish(before, input) {
  onlyFields('What you publish', input, ['send', 'questions', 'drop'], ONLY_THE_USER);
  const record = structuredClone(before), { send: handledSend, questions = [], drop = [] } = input;
  if (!isList(questions) || !isList(drop)) refuse('"questions" and "drop" must be lists.');
  if (handledSend !== undefined) {
    const next = firstUnhandled(record);
    if (next?.id !== handledSend) refuse(`There is no send "${handledSend}" to handle. ${next ? `The one to handle is "${next.id}".` : 'All of them are handled.'}`);
    handle(record);
  }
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

// The record as the page and the agent read it.
export function view(record) {
  return {
    id: record.id,
    title: record.title,
    language: record.language,
    texts: { ...shippedTexts('en'), ...shippedTexts(record.language), ...record.texts },
    questions: record.questions.map(question => ({ ...question, state: stateOf(question), sent: sentAnswer(record, question.id) })),
  };
}
