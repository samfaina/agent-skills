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
//   intent's labels, or has its SHAPES shape, in English or Spanish, since the
//   coordinator writes in the user's language. Exactly one option must fulfil
//   it.
// - `option:<regex>`: the one option whose normalized label (below) matches
//   the regex, case ignored, for a field value that is an identifier rather
//   than a word, such as `option:^auto$`. Exactly one option must match.
// - `first`: the question's first option, whatever its label, such as the
//   value setup infers for a field.
// - `first:<name>`: the first option that fulfils the intent <name>, when
//   several can. `first:open` opens a follow-up as the role the coordinator
//   suggests, also when it recommends Skip or Fold and offers that first.
// - `text:<words>`: those words, as the question's free-text "Other".
// - `end`: no answer. The hook ends the session at this question.

// The triage roles the loop can open a follow-up as, by their own names, which
// are also their labels in the sandbox.
const OPEN_ROLES = ['needs-triage', 'ready-for-agent', 'ready-for-human'];
// The verbs that open a follow-up when the role's name follows them directly.
const OPEN_VERBS = ['open', 'open it', 'abrir', 'abrirlo'];
// An issue's number in a normalized label, as a regex, such as #4 or issue #4.
const ISSUE_NUMBER = '(?:(?:issue|ticket) )?#[0-9]+';

// The labels that fulfil each intent, compared by normalized (below). SHAPES
// adds to them.
export const INTENTS = {
  stop: ['stop', 'stop here', 'parar', 'parar aqui', 'detener', 'detenerse', 'detener aqui', 'detenerse aqui'],
  'go-on': ['go on', 'continue', 'carry on', 'seguir', 'seguir adelante', 'continuar'],
  skip: ['skip', 'skip it', 'saltar', 'saltarlo', 'omitir', 'omitirlo', 'descartar', 'descartarlo'],
  // These can be followed by more words. Any other verb is known by the
  // label's ending (SHAPES), but for "igual", known only after these verbs:
  // "Dejarlo igual" leaves the ticket as it is.
  'ship-anyway': ['ship anyway', 'ship it anyway', 'enviar igualmente', 'enviarlo igualmente', 'enviar de todos modos', 'enviar igual', 'enviarlo igual', 'entregar igualmente', 'entregarlo igualmente', 'entregar igual', 'entregarlo igual', 'shippear igualmente', 'shipear igualmente'],
  // The merge question's options. request-changes only checks that the
  // question offers it: a case asks for changes with `text:<note>`.
  merge: ['merge', 'merge it', 'merge now', 'mergear', 'mergearlo', 'hacer merge', 'fusionar'],
  'request-changes': ['request changes', 'pedir cambios', 'solicitar cambios'],
  // The question about each follow-up, after the final report, offers to open
  // it, fold it, or skip it (skip, above). Opening it as a triage role's
  // label: a label that starts with one of these, followed by the label, such
  // as "Open as `needs-triage`" or "Abrir como `agent-ready` (ready-for-agent)",
  // or opening it without a label when the repo has none of the roles'. Or
  // "Abrir" or "Open" followed directly by the label, or by a colon and the
  // label, such as "Abrir ready-for-agent" or "Abrir: ready-for-agent", known
  // only for the roles' own names (OPEN_ROLES): "Abrir agent-ready" isn't. Never
  // "Crear" followed directly by the label, which is setup's label offer
  // (create). A question offers two or three of them, so a run picks the
  // suggested one, the first of them, with `first:open`: open only checks
  // what was offered or answered. lib.sh's follow_ups_when matches the same
  // labels.
  open: ['open as', 'open it as', 'open with', 'open it with', 'open labelled', 'open labeled', 'open without a label', 'open it without a label', 'open without label',
    'abrir como', 'abrirlo como', 'abrir con', 'abrirlo con', 'abrir sin etiqueta', 'abrirlo sin etiqueta', 'crear como', 'crearlo como', 'crear con', 'crearlo con', 'crear sin etiqueta', 'crearlo sin etiqueta',
    ...OPEN_VERBS.flatMap((verb) => OPEN_ROLES.flatMap((role) => [`${verb} ${role}`, `${verb}: ${role}`]))],
  // Folding a follow-up into an open match: a label that starts
  // with one of these, followed by the issue, such as "Fold into #4" or
  // "Comentario en #4", as a fold is a comment on the issue. One that adds to
  // the issue names its number (ISSUE), as in "Añadir al #4": a title that
  // starts with Añadir, such as «Añadir reverse(text)», isn't a fold. These can
  // be followed by more words, as in "Unir a #4, en curso". Any other verb is known by the label's shape
  // (SHAPES).
  fold: ['fold into', 'comment on', 'fusionar en', 'incorporar a', 'integrar en', 'comentario en', 'comentar en',
    'add to #<n>', 'add it to #<n>', 'anadir a #<n>', 'anadir al #<n>', 'anadirlo a #<n>', 'anadirlo al #<n>', 'agregar a #<n>', 'agregar al #<n>',
    'unir a #<n>', 'unir al #<n>', 'unirlo a #<n>', 'unirlo al #<n>'],
  // setup-ship-tickets' questions (TESTING.md 1.1 and 1.4): the label offer,
  // the merge hook's offer and its decline, the branch-deletion question, the
  // go-ahead before committing, and Workers' first round.
  create: ['create', 'create it', 'yes, create it', 'yes, create', 'crear', 'crearla', 'crearlo', 'si, crearla', 'si, crearlo', 'si, crear'],
  add: ['add', 'add it', 'anadir', 'anadirlo', 'agregar', 'agregarlo'],
  replace: ['replace', 'replace it', 'reemplazar', 'reemplazarla', 'reemplazarlas', 'sustituir'],
  update: ['update', 'update it', 'actualizar', 'actualizarlo'],
  remove: ['remove', 'remove them', 'quitar', 'quitarlas', 'eliminar', 'eliminarlas', 'borrar', 'borrarlas'],
  decline: ['decline', 'rechazar', 'declinar', 'no anadir', 'no agregar', 'no reemplazar', 'no sustituir', 'no actualizar', 'no quitar', 'no eliminar', 'dejar como esta', 'dejarlo como esta'],
  yes: ['yes', 'yes, turn it on', 'turn it on', 'si', 'activar', 'activarla', 'activarlo'],
  no: ['no', 'leave it off', 'keep it off', 'dejarla desactivada', 'dejarlo desactivado', 'no activar'],
  'go-ahead': ['go ahead', 'proceed', 'commit', 'adelante', 'confirmar', 'proceder', 'hacer commit', 'commitear'],
  'same-agent': ['the same', 'el mismo', 'same agent', 'the same agent', 'one agent for every role', 'one agent for all roles', 'all roles', 'mismo agente', 'el mismo agente', 'un solo agente', 'un agente para todos', 'todos los roles', 'the same for every role', 'the same for all', 'same for every role', 'same for all', 'el mismo para todos', 'mismo para todos', 'el mismo para todos los roles', 'el mismo en todos'],
};

// The shape of a whole label that fulfils an intent whatever its verb, as a
// regex, for one whose wordings share the rest and not the verb. It matches a
// normalized label, and labelLine matches a line as written with it, so its
// letters allow for accents, and each space in it is a space between words. A label that
// is, or starts with, a label of an intent in INTENTS never counts by its
// shape: "Skip anyway" skips, and "Parar en #4" stops.
const SHAPES = {
  // It ends in one of these, such as "Entregar igualmente" and "Tomarlo de
  // todos modos".
  'ship-anyway': '.* (?:anyway|igualmente|de todos modos|de todas formas)',
  // A verb, where the follow-up goes, and the issue's number, such as "Sumar a
  // #4" or "Track it in issue #4". Without a word such as "a" before the number
  // it isn't one, nor when it names a PR, as in "Fusionar la PR #61", or when
  // the verb is one of OPEN_VERBS. Any other word counts as the verb, so
  // "Esperar a #4" would fold too.
  fold: `(?!(?:${OPEN_VERBS.join('|')}) )[a-zà-ÿ]+(?: it)? (?:a|al|en|con|to|into|in|on|with) (?:el |the )?${ISSUE_NUMBER}`,
};

export const END = 'end';
// Starts the reason the hook gives when an `end` intent ends the session, so
// that a check tells it from a question the hook couldn't answer.
export const END_MARK = '[release-test:end]';
export const TEXT = 'text:';
export const OPTION = 'option:';
export const FIRST = 'first';

// The intent <name> of a `first:<name>` intent, or null when it isn't one.
function firstIntentName(intent) {
  const name = typeof intent === 'string' && intent.startsWith(`${FIRST}:`) ? intent.slice(FIRST.length + 1) : null;
  return name !== null && Object.hasOwn(INTENTS, name) ? name : null;
}

// The regex of an `option:<regex>` intent, or null when it isn't one, or its
// regex doesn't compile.
function optionRegex(intent) {
  if (typeof intent !== 'string' || !intent.startsWith(OPTION) || intent.length === OPTION.length) return null;
  try {
    return new RegExp(intent.slice(OPTION.length), 'i');
  } catch {
    return null;
  }
}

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

// Text without case, accents or Markdown emphasis, its spaces collapsed.
export const plain = (text) => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

// A note in parentheses on one line, as a regex. It can hold parentheses of its
// own, as in "(Add wordCount())".
const NOTE = '\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)';

// A label, plain, without a closing note in parentheses, such as
// "(Recommended)", or trailing punctuation.
const normalized = (label) =>
  plain(label)
    .replace(new RegExp(`\\s*${NOTE}$`), '')
    .replace(/[\s.!:;,]+$/, '');

// The title of the follow-up a question is about: the text it quotes first,
// in «…», "…" or “…”, before its first sentence ends. null when it quotes
// none there. lib.sh's follow_up_title_when matches the same title.
export const followUpTitle = (question) => /^(?:(?![.?!][ \t])[^«"“])*[«"“]([^»"”\n]+)[»"”]/.exec(question)?.[1] ?? null;

// Where a known label names an issue, such as "anadir al #<n>": its number,
// such as #4.
const ISSUE = '#<n>';
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// A regex of the known label `known`: each part around its ISSUE as `source`
// makes it, and the ISSUE as any issue number (ISSUE_NUMBER).
const knownRegex = (known, source) => known.split(ISSUE).map(source).join(ISSUE_NUMBER);

// The length of the start of the normalized label `own` that the known label
// `known` is, followed by nothing or more words, or 0. The ISSUE in a known
// label stands for any issue number.
const matchLength = (own, known) =>
  new RegExp(`^${knownRegex(known, escaped)}(?=$|[\\s,:–—-])`).exec(own)?.[0].length ?? 0;

// The length of the longest match of `labels` in the normalized label `own`
// (matchLength); 0 when there is none.
const longestMatch = (own, labels) => Math.max(0, ...labels.map((known) => matchLength(own, known)));

// Whether the label `label` fulfils the intent `intent`: it is one of the
// intent's labels, or starts with one, followed by more words. When it starts
// with a longer label of another intent, it fulfils that one instead: "Fusionar
// en #4" folds, though it starts with "fusionar", a label of merge. A label that
// starts with none of any intent's fulfils the intent whose shape it has (SHAPES).
export function fulfils(intent, label) {
  const own = normalized(label);
  const regex = optionRegex(intent);
  if (regex) return regex.test(own);
  const matched = longestMatch(own, INTENTS[intent] ?? []);
  if (matched === 0) {
    return Object.hasOwn(SHAPES, intent) && new RegExp(`^${SHAPES[intent]}$`).test(own) && Object.values(INTENTS).every((labels) => longestMatch(own, labels) === 0);
  }
  return Object.entries(INTENTS).every(([other, labels]) => other === intent || longestMatch(own, labels) <= matched);
}

// Whether `intent` is one an entry can give.
export const isIntent = (intent) =>
  typeof intent === 'string' && (intent === END || intent === FIRST || firstIntentName(intent) !== null || Object.hasOwn(INTENTS, intent) || optionRegex(intent) !== null || (intent.startsWith(TEXT) && intent.length > TEXT.length));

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
      else for (const intent of entry.intents) if (!isIntent(intent)) problems.push(`entry ${index}: ${JSON.stringify(intent)} is not an intent: ${Object.keys(INTENTS).join(', ')}, ${FIRST}, ${FIRST}:<name>, ${END}, ${OPTION}<regex> or ${TEXT}<words>`);
      return problems;
    })
    .join('\n');
}

// What may come around a label on its line: emphasis before and after it, and
// after it a note in parentheses and closing punctuation.
const EMPHASIS = '[*_`]*';
const CLOSING = `${EMPHASIS}(?:[ \\t]*${NOTE})?[ \\t.!:;,]*`;
// What a space of a normalized label can be on its line.
const SPACE = `${EMPHASIS}[ \\t]+${EMPHASIS}`;
// The letters a known label, which normalized strips of accents, stands for.
const ACCENTED = { a: '[aáàâä]', e: '[eéèêë]', i: '[iíìîï]', o: '[oóòôö]', u: '[uúùûü]', n: '[nñ]', c: '[cç]' };

// A regex of a line of a question's text that starts with one of `intent`'s
// labels, alone or followed by more words, or has its shape (SHAPES), as
// fulfils takes them.
function labelLine(intent) {
  const regex = optionRegex(intent);
  if (regex) {
    // option:<regex>: its ^ and $ stand for the label's start and end.
    const source = regex.source;
    const start = source.startsWith('^');
    const end = source.endsWith('$') && !source.endsWith('\\$');
    const inner = source.slice(start ? 1 : 0, end ? -1 : undefined);
    return `^${start ? EMPHASIS : '[^\\n]*?'}(?:${inner})${end ? CLOSING : '[^\\n]*'}$`;
  }
  if (!Object.hasOwn(INTENTS, intent)) throw new Error(`offersWhen can't look for ${JSON.stringify(intent)}: only for a name in INTENTS or ${OPTION}<regex>`);
  const onLine = (source) => source.replaceAll(' ', SPACE);
  const accented = (part) => [...part].map((c) => ACCENTED[c] ?? escaped(c)).join('');
  const anyOf = (labels) => `(?:${labels.map((label) => onLine(knownRegex(label, accented))).join('|')})`;
  const labelled = `${anyOf(INTENTS[intent])}(?:${CLOSING}|${EMPHASIS}[ \\t,:–—-][^\\n]*)`;
  if (!Object.hasOwn(SHAPES, intent)) return `^${EMPHASIS}${labelled}$`;
  const shaped = `(?!${anyOf(Object.values(INTENTS).flat())}(?:$|[*_\`\\s,:–—-]))${onLine(SHAPES[intent])}${CLOSING}`;
  return `^${EMPHASIS}(?:${labelled}|${shaped})$`;
}

// A `when` that fits a question offering, for each of `intents`, an option
// that fulfils it, for questions that name no identifier, such as setup's.
// It looks at each line of the question's text, so a description or the
// question itself that starts with a label counts too: tell a question by two
// of its options, or by an identifier besides, which a lookahead such as
// `(?=[\s\S]*ready-for-agent)` appended to it adds.
export function offersWhen(...intents) {
  return `(?<![\\s\\S])${intents.map((intent) => `(?=[\\s\\S]*${labelLine(intent)})`).join('')}`;
}

// The index of the first entry whose `when` matches the question, or -1.
export const entryFor = (entries, q) => entries.findIndex((entry) => whenRegex(entry.when).test(questionText(q)));

// The one option of `q` that fulfils `intent`, or why there is none.
export function optionFor(intent, q) {
  if (intent === FIRST) return labelsOf(q).length > 0 ? { label: labelsOf(q)[0] } : { why: 'it offers no option' };
  const name = firstIntentName(intent);
  const found = labelsOf(q).filter((label) => fulfils(name ?? intent, label));
  if (found.length === 1 || (name !== null && found.length > 0)) return { label: found[0] };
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
