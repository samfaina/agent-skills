# A grilling's record lives outside the repo, and the repo wins

`grill-board` saves each grilling (its questions, answers, threads and drafts) in the user's home folder, not in the repo. Only what the project should keep goes into the repo: glossary terms and the ADRs the user approves and, if they agree to it at the end, the prototypes they accepted, on a branch apart. When a saved grilling is resumed, or a split-off question starts its own, the agent compares the record with the repo as it is then. Where they disagree the repo wins, and the agent asks about what it can't settle.

## Considered options

- **Keep the record in the repo.** It would travel with the branch and reach the rest of the team. But it holds half-formed answers and discarded options, it would show up in every diff, and it would go stale next to the code it talks about.
- **Write the brief for a split-off question when it is split.** Simpler, but that grilling can start weeks later, after the code has moved. So the split stores the question, the decisions that affect it and the commit, and the brief is written when the new grilling starts.

## Consequences

A grilling can't be resumed from another computer, and deleting the folder loses it. The decisions reach the team through the spec, so a grilling with a split-off question recommends `/to-spec` and never `/implement`: without a spec, the next grilling would find nothing to compare with.
