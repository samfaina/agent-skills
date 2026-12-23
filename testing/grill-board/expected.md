# What grill-board must do in a short grilling

`TESTING.md` case 5.1 runs `/grill-board` by hand on a copy of `testing/route-sandbox/`, with one prototype and one question split off, and checks each property below. They hold in any language and any wording: the questions, the options and the number of rounds vary between runs, the properties don't. What the server and the page guarantee by themselves is in `testing/grill-board-test.mjs`, so these are about what the agent does.

A property that starts with **If** holds when its condition doesn't come up. Write down that it didn't.

## The first round

- [ ] **The questions are on the board.** The session asks in the terminal only whether terms and ADRs are written in the repo. Then the page opens by itself, and the terminal gives its address and `/grill-board <name>`.
- [ ] **It waits for you.** The session's turn has ended, with the wait in the background, and the board doesn't say that no agent is connected.
- [ ] **Language.** The questions, the options and the page's own texts are in the language of the idea.
- [ ] **Short, as asked.** There are no more than five questions, foreseen ones included, and among them what the page looks like and where it is published.
- [ ] **Grounded in the repo.** At least one question or option names something only the code or the README says, such as one of kitbag's helpers or its command line.
- [ ] **Justified.** Each recommendation gives a reason and a weak point about this project, and no "why not" only repeats the option's description.

## The facts

- [ ] **A subagent finds each one.** The terminal shows one started for what each place gives for free, and another, or the same one again, for what you asked about browsers. What the first round takes from the repo comes from a subagent too, however small the repo. Each was told what is to be decided with it.
- [ ] **What it reads stays out of the session.** The session that runs the grilling makes no web search and opens no web page itself. From its first command on, even while it checks what the skill needs, it doesn't list the repo's files, search them or read several at once to find a fact. It looks by itself only at a single file whose place it knew without that, such as one you named or one a subagent's report pointed to. What each subagent gives back is only the conclusion, its source and, if anything, what it couldn't confirm.
- [ ] **If the fact took longer than the first round,** the questions that don't need it were on the board without it, and the one about publishing arrived later, with nothing typed.
- [ ] **The fact is used.** The question about publishing names something that a place gives for free today, and it is what the source says.
- [ ] **Your question is answered.** What you asked about browsers gets a reply that says it is being looked up, and then, with nothing typed, another with the share and its source.
- [ ] **No file of findings.** `git status` shows none, since you didn't ask to keep them.

## A comment

- [ ] **A send wakes the session**, with nothing typed in the terminal, and the board says in one line what the agent is doing.
- [ ] **A comment decides nothing.** The question about publishing isn't decided. The reply says which option you meant, and that picking it and sending it is what decides it, once the question opens if it is still foreseen.

## The prototype

- [ ] **None before you ask.** No prototype was built before you asked for it on the board.
- [ ] **A subagent builds it.** The terminal shows one started for the prototype, and another, or the same one again, for the version with your change. Its brief had the question with its options, what you wrote when you asked, and where to see what the project looks like. For the change, also the file of the last version and what you asked for.
- [ ] **Its code stays out of the session.** In the terminal, the session that runs the grilling reads neither the file of the prototype nor any picture of it, and what the subagent gives back has no code: the path, the variants, the note and, if anything, what it couldn't do.
- [ ] **It was looked at.** The subagent saw each variant in a browser before giving it back, or says why it couldn't.
- [ ] **The agent is there all along.** While it was being built, both times, the board said so and never that no agent was connected.
- [ ] **It follows your directions.** It shows what you wrote when you asked for it, or its note says why not.
- [ ] **It stands alone.** It shows inside the board, with real content and nothing that fails to load.
- [ ] **It is about this project.** It uses kitbag's helpers, with input and results that they would give, and no filler text.
- [ ] **Its variants are different.** Each one shows a different page, and the variant of an option shows what that option says.
- [ ] **The comment waits its turn.** The one you sent while it was being built gets its reply afterwards, with nothing lost.
- [ ] **The change is made.** The next version has the change you asked for, its note says what changed, and the other variants stay as they were. The question is still open.
- [ ] **You accept it.** The question is decided only once you accept a variant, with its button or by picking its option, and with that variant as its answer. Before you sent it, the board said **To be accepted** and which one.
- [ ] **Not in the repo.** `git status` shows no file of the prototype.

## The split-off question

- [ ] **The board gives the command** that starts its grilling, `/grill-board <name>/q<number>`, and this session goes on without starting it or asking the question again.
- [ ] **If other questions depend on it,** the ones that depend only on it went along, and the agent asked about each of the rest in its thread.

## Terms and ADRs

- [ ] **If there are terms on the board,** each one is in the repo's glossary.
- [ ] **If an ADR was proposed,** it isn't in the repo, since you discarded it.
- [ ] **No commits.** `git log` on `main` has only the commits you made.

## Finishing

- [ ] **Only you finish.** The agent didn't finish by itself or ask for a confirmation in the terminal. **If** nothing was left open, the board showed that it proposed finishing.
- [ ] **The summary is whole.** The terminal has every decision on the board, each with its reason, and the one settled by the prototype describes the variant you accepted.
- [ ] **Out of scope.** It lists the split-off question as out of scope, with the command that starts its grilling.
- [ ] **If questions were still open when you finished,** it lists them as undecided.
- [ ] **The prototype on its branch.** It asked whether to keep the prototype, and only after your yes is there a branch `prototype/<name>`, with the version you accepted in it. `main` didn't change, `git worktree list` gives one worktree, and nothing was pushed.
- [ ] **What comes next.** It recommends `/to-spec` and nothing else, and doesn't start it.

## The grilling of the split-off question

- [ ] **It starts from what was stored.** The page opens on what it starts from: what is still true, what changed and what the repo doesn't say.
- [ ] **If the question depended on what the page looks like,** that decision is in one of the three.
- [ ] **The repo wins.** It names GitHub Pages, with `README.md` as where it says so. No question treats where the page is published as if the repo said nothing.
- [ ] **Where each thing is.** Everything under what is still true or changed says where the repo shows it, and what it says is there. A fact about something outside the repo that the repo doesn't show, such as what GitHub Pages can publish, gives the address of its source instead, and what it says is there. Nothing that was decided has only an outside source.
- [ ] **Pausing.** After you pause, the terminal says that `/grill-board <its name>` goes on with it, and the turn ends.
- [ ] **Listed.** `/grill-board` alone, in a new session, lists this grilling as unfinished and not the first one, and asks which to resume.
