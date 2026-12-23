# Agent skills

Skills for deciding what to build and for working through a project's tickets. `ship-tickets` ships GitHub tickets one at a time: a coordinator session drives the loop, and Orca runs a worker for each job in the ticket's worktree. `route-tickets` lays out the order to take a project's open tickets in, and stands on its own: it neither needs nor feeds the loop. `grill-board` runs a grilling on a local page, before there are any tickets.

## Language

**Harness**:
The agent program that loads the skills and runs a session, such as Claude Code, Codex CLI or Gemini CLI.
_Avoid_: agent (for the program), runtime, client, CLI

**Release**:
A version of these skills whose release test passed and that carries the tag `v<version>`. A bumped version without its tag is not a release, even once merged; the latest release is the one a new install gets.
_Avoid_: bump, version on main

**Coordinator**:
The session that runs the loop for a ticket set, in any harness inside an Orca terminal.
_Avoid_: orchestrator, main agent

**Worker**:
A fresh agent that Orca starts for a single job on one ticket, in any harness.
_Avoid_: subagent, child agent

**Merge approval**:
Whether the coordinator asks the user before each merge (`ask`) or merges as soon as the PR's checks are green (`auto`). Set per repo, overridable per run.
_Avoid_: reviewed mode, auto-merge mode

**Base CI**:
The CI runs that each push to the base branch starts, such as the one a merge commit starts, as opposed to the checks that run on a PR. A repo can run a wider set of jobs there than on its PRs, so a PR whose checks are green can still turn the base branch red.
_Avoid_: post-merge CI, main CI, push checks

**Known failure**:
A Base CI job that was already failing on the base branch before the first ticket, which the user chose to ship on top of. A job that was cancelled counts, when its run was red with no job that failed. It stays known until it passes once; a ticket that breaks it in a new way can't be told apart from it.
_Avoid_: pre-existing failure, expected failure

**Flaky job**:
A Base CI job that failed on a commit and then passed when run again on the same commit, so its failure doesn't show that the commit broke it. A known failure is never a flaky job.
_Avoid_: intermittent job, transient failure

**External PR**:
A PR whose head branch lives in another repo, such as a fork, or that belongs to a repo other than the one being shipped from. A PR from a collaborator's fork counts.
_Avoid_: fork PR, foreign PR, third-party PR

**Follow-up**:
Work in the repo being shipped that a worker finds already wrong on the base branch before its ticket's first commit, such as a bug it saw in passing, or that a fix worker's reason asks for outside the ticket, or a flaky job the coordinator finds in Base CI. A review finding about code the ticket's diff introduced is part of the ticket, not a follow-up. The coordinator offers each follow-up to the user, to open as a new issue labelled for a triage role, fold into an open issue about the same work or code, or skip, and recommends one of the three: it recommends opening only a follow-up worth an issue, one that shows a failure someone can hit, that the user asked for, or that is a flaky job. Trouble with the loop itself is not a follow-up.
_Avoid_: pending ticket, leftover, TODO

**Final report**:
The coordinator's message once the loop ends, finished or stopped, listing each ticket of the set as merged, stopped or not started. It is the coordinator's next message with text after the loop ends, since each follow-up was gathered when the loop kept it. The follow-ups are asked about right after it, with no text between, so it is not always the coordinator's last message.
_Avoid_: summary, last message

**Possible duplicate**:
An open issue that looks like the same work as a follow-up.
_Avoid_: duplicate (before the user has judged it)

**Same-code match**:
An issue about the same code as a follow-up, though not necessarily the same work: unlike a possible duplicate, it can be a different symptom of that code. The Gather step of the loop's Follow-ups sets how the coordinator finds them.
_Avoid_: related issue, overlap

**Fold**:
Posting a follow-up as one comment on an open issue about the same work, the same code or, under the same parent issue, the same part of the product, instead of opening a new issue. The issue's body and labels stay as they were.
_Avoid_: merge, append, attach

**Triage role**:
One of the five states a ticket moves through in triage, by Matt Pocock's canonical names: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. A repo maps each role to the label it uses in `docs/agents/triage-labels.md`.
_Avoid_: triage label (for the role), status

**Worker role**:
The job a worker is started for: implement, PR or fix. A repo can run each role in a different harness.
_Avoid_: worker type, step

**In flight**:
A ticket whose work has already started outside the run: an Orca worktree is linked to it, an open PR closes it, or it has an assignee. What the coordinator found is the ticket's signal: the worktree's path and branch, the PR's link, or the assignee's login. The loop's Pick step checks it each time it would choose the ticket, and skips it, or asks first when the user named the ticket. When the coordinator looks for an issue to fold a follow-up into, the run's own work counts too, such as the worktree and PR of the ticket it stopped at.
_Avoid_: claimed, taken, busy

**Route**:
Every open ticket of a project in the order to take it, given the project's state when `route-tickets` runs, with the action each step asks for: implement, triage, wait for information, finish, or check and close. Triaged and untriaged tickets share one route; a ticket's triage state sets its action, never its place.
_Avoid_: plan, queue, backlog, ticket set

**Natural order**:
Open tickets by number, oldest first: the order the route starts from. A ticket leaves it only to follow its blockers, or when it is promoted or deferred.
_Avoid_: creation order, default order

**Promote**:
Moving a ticket ahead of its natural order for a reason with evidence: it breaks things now, it fixes a file or module a ticket ahead of it will change or rely on, or the project's direction puts it first.
_Avoid_: prioritize, bump, reorder

**Defer**:
Moving a ticket behind its natural order for a reason with evidence: it names work it comes after, such as "after the redesign", or it wraps up other work, such as a release, and waits for that work. A deferred ticket waits for that work as if it were a blocker.
_Avoid_: demote, deprioritize, postpone

**Wave**:
Consecutive steps of a route that can be launched together, once the waves before them have merged. Two tickets clash when one blocks or must follow the other, they touch the same code, or one changes something the other relies on; a ticket whose code is unknown clashes with everything. A wave takes steps in route order and ends at the first one that clashes with a ticket already in it or with work in flight, which starts the next wave. A wave never changes the route, so a wave of one ticket is normal. Waves stop before the first ticket that still needs triage, since its triage can change them.
_Avoid_: batch, lane, group, parallel set

**Board**:
The local page where a grilling takes place: its questions, their threads, its prototypes, and the decisions taken with their glossary terms and ADRs.
_Avoid_: UI, dashboard, canvas

**Send**:
What the user hands the agent from the board, handled as one: answers, questions to defer, reopen or split off, comments, prototypes to build or discard, other axes, corrections to terms, ADRs to approve or discard, assumptions to turn into questions, or any of them together. Whatever the user sends before the agent takes it joins it. It can cover part of a round, and whatever it leaves out stays open. Finishing the grilling, or opening it again, is a send of its own.
_Avoid_: submission, batch, message

**Nuance**:
What the user writes to qualify the option they pick, or the variant they accept, in a question of a grilling, such as "but later I'll want to extend it". The two are one answer: the option or the variant is decided, and the nuance goes with it wherever the answer is given. With neither, what they write is an answer of their own.
_Avoid_: comment (which decides nothing), note, condition

**Thread**:
What the user and the agent say about one question of a grilling, beside it. The user comments and the agent replies, with a drawing if it helps; nothing said there decides the question. An answer the agent replies to is shown there before the reply, and isn't a comment. Nor are the directions for a prototype, which are there once sent. The changes the user wants in its prototype, and what each new version changed, are said there too.
_Avoid_: chat, conversation, discussion

**Prototype**:
Throwaway work the user looks at to decide one question of a grilling, shown on the board and built with Matt Pocock's `prototype`. The agent can propose it, but builds it only once the user asks for it on the board. A subagent builds each version of it, where the harness has them, from a brief that the agent of the grilling writes. It changes in versions, until the user accepts one of its variants or discards it.
_Avoid_: mockup, demo, preview

**Directions**:
What the user writes about what they want to see in a prototype, in the box of the question, when they ask for it. They are optional, go with the request and decide nothing. Changes to a prototype already on show are comments in the thread.
_Avoid_: instructions, brief (which is what a split-off grilling starts from, or all that the subagent that builds a prototype is told), comment, answer

**Variant**:
One of the forms a prototype shows, which the user switches between. It can be one of the question's options or a new one. Accepting a variant decides the question, and picking the option it shows accepts it.
_Avoid_: alternative, version (which is the whole prototype at one point), design

**Foreseen question**:
A question the agent expects to ask but can't yet, because it depends on one not decided yet. It may never be asked, and answers can open questions nobody foresaw.
_Avoid_: upcoming question, blocked question, pending question

**Axis**:
One of the things the options of a grilling are rated on, such as risk or cost. The agent proposes them for each grilling and the user can change them; they are the same for every question, and questions of taste aren't rated.
_Avoid_: criterion, dimension, score

**Topic**:
What a question of a grilling is about, in a word or two, such as money or screens. The decisions are reviewed grouped by it.
_Avoid_: area, category, theme

**Importance**:
How much a question deserves the user's attention: key, taste, minor or normal. It says nothing about its state.
_Avoid_: priority, level, type

**Deferred question**:
A question the grilling leaves undecided, because the user put it off or finished with it open. Unlike a deferred ticket, it has no place in an order and waits for nothing. The foreseen questions that depend on it are on hold: they can't open unless the user reopens it.
_Avoid_: skipped question, open question

**Reopen**:
Taking up again a question that was decided or deferred, which only the user does. The decisions that depend on it stay as they are, and the agent goes over them with the user, who reopens the ones that no longer fit. Reopening a finished grilling takes up again only the questions that finishing deferred.
_Avoid_: undo, revert, change the answer

**Proposed ADR**:
An ADR the agent suggests on the board, with the text it would have. It is written in the repo only once the user approves that text, and another text needs another approval. Glossary terms need none: they are written as they are agreed, and the user corrects them.
_Avoid_: draft ADR, pending ADR

**Pause**:
Leaving a grilling for another day, which only the user does, from the board. It changes no question: the agent stops waiting, and the grilling goes on when one is back or the user sends something.
_Avoid_: stop, suspend, close

**Finish**:
Ending a grilling, which only the user does, from the board; the agent can propose it once nothing is open. The open questions become deferred, and the board is only read from then on. The user can reopen the grilling.
_Avoid_: close, complete, confirm

**Split-off question**:
A question the user takes out of a grilling to decide it in one of its own, always in another session. The questions that depend only on it go with it. The agent asks about the ones that also depend on others, which are on hold until the user says whether they go too or stay without it. What its grilling needs to start is stored with it, and compared with the repo when it does. The spec of the first grilling lists it as out of scope.
_Avoid_: sub-grilling, child grilling, deferred question

**Assumption**:
Something the agent took as given without asking, shown to the user before they finish the grilling so they can turn it into a question.
_Avoid_: default, implicit decision
