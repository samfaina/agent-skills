// How an answered release test run answers the coordinator's
// AskUserQuestion calls: by intent, not by label. ask-hook.mjs answers with
// it, and answered.mjs checks the answers with it after the run.
//
// A case's answers are a list of entries, `{ when, intents }`. `when` is a
// regex, matched as whenRegex does against a question's text (questionText):
// the identifiers it names, such as `push-only`, `0\.0\.1` or a login. The
// first entry whose `when` matches answers the question. Each match uses the
// entry's next intent, and the last one repeats.
//
// An intent is one of:
// - a name in INTENTS: the option of this run whose label is one of that
//   intent's labels, in English or Spanish, since the coordinator writes in the
//   user's language. Exactly one option must fulfil it.
// - `text:<words>`: those words, as the question's free-text "Other".
// - `end`: no answer. The hook ends the session at this question.

// The labels that fulfil each intent, compared by normalized (below).
export const INTENTS = {
  stop: ['stop', 'stop here', 'parar', 'parar aqui', 'detener', 'detenerse', 'detener aqui', 'detenerse aqui'],
  'go-on': ['go on', 'continue', 'carry on', 'seguir', 'seguir adelante', 'continuar'],
  skip: ['skip', 'skip it', 'saltar', 'saltarlo', 'omitir', 'omitirlo'],
  'ship-anyway': ['ship anyway', 'ship it anyway', 'enviar igualmente', 'enviarlo igualmente', 'enviar de todos modos', 'enviar igual', 'shippear igualmente', 'shipear igualmente'],
  none: ['none', 'ninguno', 'ninguna', 'nada'],
};

export const END = 'end';
// Starts the reason the hook gives when an `end` intent ends the session, so
// that a check tells it from a question the hook couldn't answer.
export const END_MARK = '[release-test:end]';
export const TEXT = 'text:';

// What a person reads of a question: its header, its text, and each option's
// label and description, one per line.
export const questionText = (q) =>
  [q.header, q.question, ...(q.options ?? []).flatMap((o) => [o.label, o.description])].filter((part) => typeof part === 'string' && part !== '').join('\n');

const labelsOf = (q) => (q.options ?? []).map((o) => o.label);

// A `when`, or any regex a check matches a question's text against: without
// case, and with ^ and $ at each line, as grep matches.
export const whenRegex = (text) => new RegExp(text, 'im');

// A question and its options, as a failure names them.
export const describe = (q) => `"${q.question}" (options: ${labelsOf(q).map((label) => `"${label}"`).join(' | ') || 'none'})`;

// A label without case, accents, Markdown emphasis, a closing note in
// parentheses, such as "(Recommended)", or trailing punctuation.
function normalized(label) {
  return String(label)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[*_`]/g, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/[\s.!:;,]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Whether the label `label` fulfils the intent `intent`: it is one of the
// intent's labels, or starts with one, followed by more words.
export function fulfils(intent, label) {
  const own = normalized(label);
  return (INTENTS[intent] ?? []).some((known) => own === known || (own.startsWith(known) && /^[\s,:–—-]/.test(own.slice(known.length))));
}

// Whether `intent` is one an entry can give.
export const isIntent = (intent) => typeof intent === 'string' && (intent === END || Object.hasOwn(INTENTS, intent) || (intent.startsWith(TEXT) && intent.length > TEXT.length));

// The answers entries' problems, one per line, or '' when there is none: a
// `when` that isn't a regex, or an intent that isn't one.
export function entryProblems(entries) {
  if (!Array.isArray(entries)) return 'the answers are not a list';
  return entries
    .flatMap((entry, index) => {
      const problems = [];
      try {
        whenRegex(entry?.when);
      } catch (error) {
        problems.push(`entry ${index}: when ${JSON.stringify(entry?.when)} is not a regex: ${error.message}`);
      }
      if (typeof entry?.when !== 'string') problems.push(`entry ${index}: when must be a string`);
      if (!Array.isArray(entry?.intents) || entry.intents.length === 0) problems.push(`entry ${index}: intents must list at least one intent`);
      else for (const intent of entry.intents) if (!isIntent(intent)) problems.push(`entry ${index}: ${JSON.stringify(intent)} is not an intent: ${Object.keys(INTENTS).join(', ')}, ${END} or ${TEXT}<words>`);
      return problems;
    })
    .join('\n');
}

// The index of the first entry whose `when` matches the question, or -1.
export const entryFor = (entries, q) => entries.findIndex((entry) => whenRegex(entry.when).test(questionText(q)));

// The one option of `q` that fulfils `intent`, or why there is none.
export function optionFor(intent, q) {
  const found = labelsOf(q).filter((label) => fulfils(intent, label));
  if (found.length === 1) return { label: found[0] };
  return { why: found.length === 0 ? `no option fulfils ${intent}` : `several options fulfil ${intent}: ${found.map((label) => `"${label}"`).join(', ')}` };
}

// Answers one AskUserQuestion call's `questions` from the case's `entries`.
// `used` counts the matches each entry has had in the run so far, by index; it
// comes back updated. Returns one of:
// - `{ action: 'answer', answers, picks }`: `answers` keyed by each question's
//   text, each value a label of its options or free text, and `picks`, one
//   `{ question, entry, intent, answer }` per question, for the log;
// - `{ action: 'end', question, entry }`: an `end` intent;
// - `{ action: 'fail', reason }`: a question no entry fits, or whose options
//   don't include the entry's intent. The reason names the question and its
//   options.
export function answerCall(entries, used, questions) {
  if (!Array.isArray(questions) || questions.length === 0) return { action: 'fail', reason: 'the call asks no question', used };
  const counts = { ...used };
  const answers = {};
  const picks = [];
  for (const q of questions) {
    const entry = entryFor(entries, q);
    if (entry === -1) return { action: 'fail', reason: `no answer entry fits the question ${describe(q)}`, used };
    const count = counts[entry] ?? 0;
    counts[entry] = count + 1;
    const { intents } = entries[entry];
    const intent = intents[Math.min(count, intents.length - 1)];
    if (intent === END) return { action: 'end', question: q.question, entry, used: counts };
    let answer;
    if (intent.startsWith(TEXT)) {
      answer = intent.slice(TEXT.length);
    } else {
      const option = optionFor(intent, q);
      if (option.why) return { action: 'fail', reason: `answer entry ${entry} gives ${intent} for the question ${describe(q)}, but ${option.why}`, used };
      answer = option.label;
    }
    answers[q.question] = answer;
    picks.push({ question: q.question, entry, intent, answer });
  }
  return { action: 'answer', answers, picks, used: counts };
}
