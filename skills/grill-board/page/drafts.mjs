// What the page and the server both need to know of what the user prepares.

// What the user has prepared and not sent, and how a change to it joins what was
// kept. The page and the server keep it the same way: the answers by question,
// the comments by question and id, the terms corrected and the ADRs answered by id, and the axes. A change has only what changed,
// with null for what the user undid, so that the rest can come from elsewhere.
export const merge = (kept, change) => ({
  ...kept, ...change,
  answers: { ...kept?.answers, ...change?.answers },
  corrections: { ...kept?.corrections, ...change?.corrections },
  adrs: { ...kept?.adrs, ...change?.adrs },
  comments: Object.fromEntries(Object.keys({ ...kept?.comments, ...change?.comments }).map(id => [id, { ...kept?.comments?.[id], ...change?.comments?.[id] }])),
});

// Whether the user can give that answer to a question in that state.
export const fits = (answer, state) => answer.reopen ? ['decided', 'deferred'].includes(state) : state === 'open';
// The same for a question of the board, which takes none while it has one sent.
export const canGive = (question, answer) => Boolean(question) && !question.sent && fits(answer, question.state);

// Whether a correction changes something in a term, which takes none while it has one sent.
export const wordingOf = ({ name, definition, avoid }) => ({ name, definition, avoid });
export const canCorrect = (term, wording) => Boolean(term) && !term.sent && JSON.stringify(wordingOf(term)) !== JSON.stringify(wordingOf(wording));

// Whether the user can answer that to an ADR as it is. What they approve or
// discard is a text, so it doesn't go with a newer one.
export const isAbout = (verdict, { state, version }) => verdict.version === version && (state === 'proposed' || (state === 'discarded' && Boolean(verdict.approve)));
export const canJudge = (adr, verdict) => Boolean(adr) && !adr.sent && isAbout(verdict, adr);
