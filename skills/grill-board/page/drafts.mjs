// What the page and the server both need to know of what the user prepares.

// What the user has prepared and not sent, and how a change to it joins what was
// kept. The page and the server keep it the same way: the answers by question,
// the comments by question and id, the terms corrected, the ADRs answered and the
// assumptions to decide by id, and the axes. A change has only what changed, with
// null for what the user undid, so that the rest can come from elsewhere.
export const merge = (kept, change) => ({
  ...kept, ...change,
  answers: { ...kept?.answers, ...change?.answers },
  corrections: { ...kept?.corrections, ...change?.corrections },
  adrs: { ...kept?.adrs, ...change?.adrs },
  asks: { ...kept?.asks, ...change?.asks },
  comments: Object.fromEntries(Object.keys({ ...kept?.comments, ...change?.comments }).map(id => [id, { ...kept?.comments?.[id], ...change?.comments?.[id] }])),
});

// The prototype of a question: whether there is none, the version on show, if
// any, the variant an answer accepts, and whether an answer is only about it.
export const hasNone = prototype => !prototype || prototype.state === 'discarded';
export const lastVersion = prototype => prototype?.state === 'shown' ? prototype.versions.at(-1) : null;
export const accepted = (prototype, { accept, version }) => prototype?.versions[version - 1]?.variants.find(v => v.key === accept);
// The variant that shows an option in the version on show, if any: one with its key can be called something else.
export const variantFor = ({ prototype }, { key, title }) => lastVersion(prototype)?.variants.find(v => v.key === key && v.title === title);
export const isAboutPrototype = answer => Boolean(answer?.build || answer?.discard);
// Whether it decides its question. What is kept with a request for a prototype doesn't.
export const isAnswer = answer => !isAboutPrototype(answer) && Boolean(answer?.option ?? answer?.text ?? answer?.accept);

// What the option picked or the variant accepted is called, if the answer has one.
export const titleIn = ({ options, prototype }, answer) => (answer.accept ? accepted(prototype, answer) : options.find(o => o.key === answer.option))?.title;

// An answer that decides its question, in words: the option picked or the variant
// accepted, with what the user wrote to qualify it, or what they wrote alone.
export function inWords(question, answer) {
  const title = titleIn(question, answer);
  return title && answer.text ? `${title} (${answer.text.trim()})` : title ?? answer.text;
}

// Whether a question is still to be decided in this grilling, now or later.
export const isLeft = state => ['open', 'deferred', 'foreseen'].includes(state);

// Whether the user can give that answer to a question as it is. They ask for a
// prototype when there is none, and discard the one there is or the one they asked for.
// `joins` has the questions already split off that it can go with.
export function fits(answer, { state, prototype, joins }) {
  if (answer.reopen) return ['decided', 'deferred'].includes(state);
  if (answer.split) return isLeft(state) && (answer.with === undefined || joins.includes(answer.with));
  if (state !== 'open') return false;
  if (isAboutPrototype(answer)) return hasNone(prototype) === Boolean(answer.build);
  // They accept what they saw, so not in an older version.
  return answer.accept === undefined || Boolean(lastVersion(prototype)?.version === answer.version && accepted(prototype, answer));
}
// The same for a question of the board, which takes none while it has one sent.
// One that finishing deferred keeps its own for when the grilling is opened again.
export const canGive = (question, answer) => Boolean(question) && !question.sent && fits(answer, question.deferred === 'finish' ? { ...question, state: 'open' } : question);
// What stays of an answer that was prepared, now that the question is as it is, or null.
// A variant of an older version goes, and what the user wrote to qualify it stays.
export const stillGives = (question, answer) => [answer, answer?.accept && answer.text && { text: answer.text }].find(one => one && canGive(question, one)) ?? null;

// Whether a correction, which has only what the user changed, still changes
// something in a term. The term takes none while it has one sent.
export const canCorrect = (term, changed) => Boolean(term) && !term.sent && Object.keys(changed).some(field => JSON.stringify(term[field]) !== JSON.stringify(changed[field]));

// Whether the user can answer that to an ADR as it is. What they approve or
// discard is a text, so it doesn't go with a newer one, and they can't approve
// one whose question is in the air.
export const isAbout = (verdict, { state, version, onHold }) => verdict.version === version && !(verdict.approve && onHold) && (state === 'proposed' || (state === 'discarded' && Boolean(verdict.approve)));
export const canJudge = (adr, verdict) => Boolean(adr) && !adr.sent && isAbout(verdict, adr);

// Whether the user can still ask to decide an assumption.
export const canAsk = assumption => Boolean(assumption) && !assumption.sent;
