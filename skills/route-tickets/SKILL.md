---
name: route-tickets
description: Lay out the route through a project's open tickets, triaged or not, in the order the project needs them now, with the reason for every ticket that moves off the order it was opened in, cut into waves of tickets that can be launched in parallel.
argument-hint: "[--full] [what to weigh, in your own words] (default: only what to do next, nothing extra)"
disable-model-invocation: true
---

# Route tickets

Run this skill only when the user invoked it by name. If you reached it any other way, stop and tell the user to run `route-tickets` themselves.

The **route** is every open ticket in the order to take it, given the project as it is right now. A ticket's number records when the work was found, not when it should be done: a bug found while building #12 may belong before #13, and a release opened on day one belongs after the work it ships. So the route starts from the **natural order**, oldest ticket first, and moves a ticket only for a reason it can point to. Then it cuts the route into **waves**: runs of consecutive steps that can be launched together.

The skill reads the tracker, the docs, the code and git history, and changes none of them. Every change it would make goes in the report as a suggestion for the user.

The arguments are `[--full] [direction]`. Without `--full`, the report gives only what to do next; `--full` gives the whole analysis. Whatever else the user wrote after the skill name is **direction** for this run, such as "payments first" or "I'm on the editor this week". Weigh it as rule 2 of step 3 says.

## 1. Read the project

- `docs/agents/issue-tracker.md`: where tickets live and the commands to list and read them. Without it, use GitHub through `gh` when `git remote -v` points at GitHub; otherwise ask the user where the tickets live and wait for the answer.
- `docs/agents/triage-labels.md`: the label string for each triage role. Without it, each label is its role's name: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
- `docs/agents/domain.md` and the domain docs it names, or, without it, `GLOSSARY.md` (or `GLOSSARY-MAP.md` and the files it points to) and `docs/adr/`, where they exist. These hold the project's vocabulary and the decisions it has made. A repo set up with mattpocock/skills before 1.3.1 names its glossary `CONTEXT.md` (or `CONTEXT-MAP.md` and the files it points to): read that when neither `GLOSSARY.md` nor `GLOSSARY-MAP.md` exists. Read the glossary in full and every ADR's title; read an ADR in full when its title bears on a ticket.
- The project's own rules for tickets, wherever its docs give them: a kind of ticket they tell the maintainer to open, such as a release checklist, and how that kind is handled.
- The base branch's recent history: `git fetch`, then `git log --oneline -30 origin/<default branch>`, so a bug in code that just merged reads as one. `git symbolic-ref --short refs/remotes/origin/HEAD` names the default branch.

Done when you know the tracker and how to list and read its tickets, the label for each triage role, the project's vocabulary, decisions and rules for tickets, and what merged recently.

## 2. Gather the tickets

List every open ticket with its title, body, labels, milestone and comments, all of them: a tracker's default page size cuts the list short without a word. On GitHub, `gh issue list --state open --limit 1000 --json number,title,body,labels,milestone,comments,assignees` returns them all in one call. Then, for each one, settle:

- **Triage state**: the role whose label it carries. A ticket with none of the labels is `needs-triage`, unless the project's rules for its kind give its handling: then that handling is its state.
- **Open blockers**: the tracker's own dependencies, and every ticket in a `Blocked by:` line of its body. A closed blocker doesn't count. On GitHub, `gh api 'repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by' --jq '[.[] | select(.state == "open") | .number]'` lists the open ones (keep the quotes: PowerShell reads bare braces as a script block).
- **Parent**: the issue it is a sub-issue of (`parent_issue_url` in `gh api 'repos/{owner}/{repo}/issues/<n>'`), or the one a `Part of #<n>` line names. A parent whose work lives in its children, such as a PRD or a map, is context for its children, not a step.
- **In flight**: an open PR that closes it (on GitHub, one `gh pr list --state open --json number,url,headRefName,closingIssuesReferences` covers every ticket), a branch or worktree named after it (`git branch -a` and `git worktree list`, plus `orca worktree list --json` when the `orca` command exists), or an assignee.
- **Kind**: a bug, a follow-up found while working on another ticket, a slice of planned work, a chore, a release, or a kind the project's rules name. Read it from the labels, the body and the comments.
- **Work it follows**: any work its own title, body or comments say it comes after, such as "after the redesign" or "once #12 is done", and the open tickets that do that work.
- **Code it touches**: the files, modules and domain terms it names, the shared hot files it would change, such as lockfiles, design tokens, i18n strings or route registries, and the contracts it changes or relies on: a type, an API, a domain term. When the body names no code, search the codebase for its terms. The reasons in step 3 and the waves in step 4 rest on this, so dig until you find the code or are sure there is none.

Done when every open ticket has its triage state, its open blockers, its parent if any, whether it is in flight, its kind, the work it follows if any, and the code it touches or "none found".

## 3. Build the route

Start from the natural order: every open ticket, lowest number first. Leave out the `wontfix` tickets and the parents whose work lives in their children. Then apply these rules:

1. **Blockers first.** Move each ticket after all of its open blockers, and after the work it is deferred behind (rule 3). Keep the natural order everywhere else. Tickets that block each other in a cycle keep their natural order and go in the report's suggestions.
2. **Promote** a ticket ahead of the natural order only for one of these reasons, and name its evidence: a ticket, a file, an ADR, a commit, or the user's words.
   - **Breaking now**: a bug in code already on the base branch that loses data, blocks users, or breaks the build or the tests. It goes to the front, behind only its own blockers.
   - **Same code, sooner**: a bug or follow-up in code that a ticket ahead of it will change or build on. That ticket counts when it changes a file or module the bug or follow-up touches, as step 2 found them, even when it only adds new code there: sharing the file is enough, whatever each one does inside it. It counts too when it relies on that code through a contract, such as a function it calls, even from another file. Shared hot files don't count here, only for clashes in step 4. Neither does a ticket ahead of it that decides how that code should behave: the fix waits for that answer. It goes right before the first ticket that counts, so the fix lands before anything changes or builds on that code.
   - **Direction**: the domain docs, a PRD, or the user's words for this run put this work first. It goes where that direction puts it.
3. **Defer** a ticket behind the natural order only for one of these reasons, and name its evidence. A deferred ticket waits for that work as if it were a blocker.
   - **Comes after**: the ticket's own title, body or comments name the work it follows, such as "after the redesign" or "once #12 is done". When an open ticket that does that work comes later on the route, it moves right after the last such ticket; otherwise it keeps its place. Each one adds a suggestion to write the `Blocked by:` links it inferred.
   - **Release**: the ticket is a release. It waits for its scope, as written in a milestone, its `Blocked by:` links, its body or the project's docs. With no written scope, it goes **last**, behind every other ticket on the route, and the suggestions ask the user to set its scope with a milestone or `Blocked by:` links.

   For both Promote and Defer, a reason its evidence doesn't support is no reason, and Defer takes only written evidence: a ticket that merely feels late-stage keeps its natural place. That keeps the route stable from one run to the next.
4. **Action.** The triage state never moves a ticket; it sets what the step asks for:
   - `ready-for-agent`: an agent implements it.
   - `ready-for-human`: the user implements it.
   - `needs-triage`: triage it, then implement it. Its place is provisional, since triage can turn it into `wontfix`, a duplicate or `needs-info`.
   - `needs-info`: waiting on the answer the ticket asks for, and from whom.
   - In flight: finish the work already started, with its PR, branch or assignee.
   - **Likely done or replaced**: when a recent commit, an ADR, a newer ticket or the ticket's own comments already cover it or move its work elsewhere, the step is to check and close it, whatever its label.

Done when every open ticket is on the route or among those left out, every ticket ahead of its natural place has a Promote reason that names its evidence, every ticket moved behind it waits for an open blocker or has a Defer reason that names its evidence, and no ticket comes before one of its open blockers or the work it is deferred behind.

## 4. Cut the route into waves

A **wave** is a run of consecutive steps that can be launched together, through `ship-tickets` or by hand, once the waves before it have merged.

Two tickets **clash** when any of these holds:

- one blocks the other or must follow it, by a blocker or by Defer;
- they touch the same code, as step 2 found it, shared hot files included;
- one changes a contract the other relies on: a type, an API, a domain term.

A ticket whose code is "none found" or uncertain clashes with everything.

Cut the waves in one pass down the route. A wave takes steps in route order and ends at the first step that clashes with a ticket already in it; that step starts the next wave. Work in flight counts too: wave 1 also ends at the first step that clashes with work in flight, wherever that work sits on the route. The in-flight ticket itself keeps its own step and the wave it falls in.

**A wave never changes the route.** Each wave is the next consecutive steps of the route, exactly as step 3 ordered them. A later ticket never moves into an earlier wave to fill it, even when it clashes with nothing there, so a wave of one ticket is normal. Fewer tickets in parallel is the price of keeping the project's order.

**Waves stop at the first `needs-triage` step.** Its triage can change the code it touches, move it, or take it off the route, so any wave from that step on would be a guess. Cut waves only over the steps before it. The steps from there on wait for the triages and the next run of this skill.

Before that point, a `needs-info` or check-and-close step changes no code and launches with no wave. Leave it out of the cut, except that a ticket that waits for it, as a blocker or by Defer, starts a later wave. It shows at its step, inside the wave around it, with its action.

Done when every step before the first `needs-triage` step belongs to exactly one wave, each wave is consecutive steps of the route, no two tickets in a wave clash, and nothing in wave 1 clashes with work in flight.

## 5. Order the triages

The user triages by hand, one ticket at a time, so the triages form one ordered list. Start from route order, so the triages that free the earliest steps come first. Then:

- Move a ticket whose answer feeds another's right before that one, and keep tickets that touch the same code or the same decision, such as what the user sees when a tab closes, next to each other, so each decision is made once, with its context fresh.
- Give such a ticket a note of one short sentence: whose triage its answer feeds, or what decision it shares and with whom, naming in that same sentence any ticket, open or closed, that already settled part of that decision. Search the closed tickets for the decision's terms (on GitHub, `gh issue list --state closed --search "<terms>" --json number,title`). When the search finds none, the note says nothing about it.

Done when every `needs-triage` ticket is on the list once, and each one whose answer feeds or shares another's has its note.

## 6. Report

Write the report in the user's language, and nothing else: no line before it to sum up the work or the route, and nothing after its last section. It comes in one of two modes:

- **Default**: only what to do next, every line of it something the user can act on now and that holds until the triages are done or wave 1 merges.
- **`--full`**: the whole analysis, for when the user wants to see the rest of the route and tidy the tracker.

Keep both lean. Each note and each Why is one short sentence that names its evidence, with no second sentence after it, nor one joined to it by a semicolon. A Why gives only its own step's reason: nothing about other steps, and never why the wave ends after it, since the cut needs no words. So `Same code, sooner: #44 changes save.ts.`, not `Same code, sooner: #44 changes save.ts. #45 changes it too, so it starts the next wave.` When there is more to say, fit it in the same sentence or leave it out, but keep the evidence.

Give each section a `##` heading, and put a `---` divider, a blank line before it, between sections and between the steps of a wave. Leave out a section with nothing in it. List tickets with `-` bullets: a ticket's number already identifies it, so a numbered list only adds noise.

In both modes, in this order:

1. **Now, without touching code**:
   - **Triage, in this order**: the list from step 5, one bullet per ticket with its title, and its note on the next line when it has one.
   - **Check and close**: one bullet per ticket, with what already covers it.
   - **Needs info**: one bullet per ticket, with whom it waits on.
2. **Wave 1: launch now in parallel**: one block per step, in route order, headed by the ticket and its title, `**#308** Keep a reopened pull dialog apart`, with these fields as a list, one per line:
   - **State**: the triage state, plus "in flight", "blocked by #<n>" or "deferred behind #<n>" when they apply, then the action from rule 4 of step 3.
   - **Why**: the Promote or Defer reason with its evidence, the blocker it waits for, or "natural order", just those words, even when the tickets numbered before it moved or were left out.

   With no wave yet, because the route's first step needs triage, one line in its place naming that triage.

In the default mode, end with one line: when to run `route-tickets` again (once wave 1 has merged, once the triages are done, or both), and how much `--full` adds: the waves after wave 1, the tickets left out, and the suggestions for the tracker, each with its count.

With `--full`, go on after wave 1 with:

3. **Each later wave** before the first `needs-triage` step, the same way, its heading saying it launches once the wave before it has merged.
4. **After**: one line with how many tickets wait for the triages, and where any release sits.
5. **Left out**: each ticket left off the route and why, one bullet each.
6. **Suggestions**: tracker changes the analysis turned up, for the user to make, one bullet each: a `Blocked by:` link a Comes after defer inferred, a release scope to set, a missing `Blocked by:` link, a ticket that looks done or duplicated, a blocker cycle, a ticket that contradicts an ADR. They cover every open ticket.

The default shape:

```
## Now, without touching code

**Triage, in this order**
- #310 Decide what the user sees while a Project tab closes
  Before #311, whose message depends on the closing state it decides.
- #311 Say that a dialog's action was cancelled as its tab was closing
- #292 Show the branch's upstream in the status bar

---

## Wave 1: launch now in parallel

**#208** Keep the date picker in the user's time zone
- **State:** ready-for-agent · An agent implements it
- **Why:** natural order.

---

**#210** Open the remaining forms as modal dialogs
- **State:** ready-for-agent · An agent implements it
- **Why:** natural order.

---

Run route-tickets again once wave 1 has merged and these triages are done. `--full` adds 2 more waves, 1 ticket left out and 4 suggestions.
```

Done when, in the default mode, every `needs-triage` ticket is in the triage list, every step of wave 1 has its block, and the closing line is there; with `--full`, also when every ticket on the route sits in a wave shown or is counted in the After line, and every ticket left out or suggested on has its line.
