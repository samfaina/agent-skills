// What the page and the server both need to know of what the user prepares.

// What the user has prepared and not sent, and how a change to it joins what was
// kept. The page and the server keep it the same way: the answers by question,
// the comments by question and id, the terms corrected and the ADRs answered by
// id, and the axes. A change has only what changed, with null for what the user
// undid, so that the rest can come from elsewhere.
export const merge = (kept, change) => ({
  ...kept, ...change,
  answers: { ...kept?.answers, ...change?.answers },
  corrections: { ...kept?.corrections, ...change?.corrections },
  adrs: { ...kept?.adrs, ...change?.adrs },
  comments: Object.fromEntries(Object.keys({ ...kept?.comments, ...change?.comments }).map(id => [id, { ...kept?.comments?.[id], ...change?.comments?.[id] }])),
});

// Whether the user can see that prototype, and accept the variant they chose in
// the version they saw.
export const isShown = prototype => prototype?.state === 'shown';
const hasVariant = (prototype, { accept, version }) => isShown(prototype) && version === prototype.versions.length && prototype.versions.at(-1).variants.some(v => v.key === accept);

// Whether the user can give that answer to a question as it is. They ask for a
// prototype when there is none, and discard the one there is or the one they asked for.
export function fits(answer, { state, prototype }) {
  if (answer.reopen) return ['decided', 'deferred'].includes(state);
  const none = !prototype || prototype.state === 'discarded';
  return state === 'open' && (answer.build ? none : answer.discard ? !none : answer.accept === undefined || hasVariant(prototype, answer));
}
// The same for a question of the board, which takes none while it has one sent.
export const canGive = (question, answer) => Boolean(question) && !question.sent && fits(answer, question);

// Whether a correction, which has only what the user changed, still changes
// something in a term. The term takes none while it has one sent.
export const canCorrect = (term, changed) => Boolean(term) && !term.sent && Object.keys(changed).some(field => JSON.stringify(term[field]) !== JSON.stringify(changed[field]));

// Whether the user can answer that to an ADR as it is. What they approve or
// discard is a text, so it doesn't go with a newer one, and they can't approve
// one whose question is in the air.
export const isAbout = (verdict, { state, version, onHold }) => verdict.version === version && !(verdict.approve && onHold) && (state === 'proposed' || (state === 'discarded' && Boolean(verdict.approve)));
export const canJudge = (adr, verdict) => Boolean(adr) && !adr.sent && isAbout(verdict, adr);
