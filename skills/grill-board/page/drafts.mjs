// What the user has prepared and not sent, and how a change to it joins what was
// kept. The page and the server keep it the same way: the answers by question,
// the comments by question and id, and the axes. A change has only what changed,
// with null for what the user undid, so that the rest can come from elsewhere.
export const merge = (kept, change) => ({
  ...kept, ...change,
  answers: { ...kept?.answers, ...change?.answers },
  comments: Object.fromEntries(Object.keys({ ...kept?.comments, ...change?.comments }).map(id => [id, { ...kept?.comments?.[id], ...change?.comments?.[id] }])),
});
