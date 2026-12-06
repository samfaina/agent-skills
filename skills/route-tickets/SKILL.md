---
name: route-tickets
description: Lay out the route through a project's open tickets, triaged or not, in the order the project needs them now, with the reason for every ticket that moves ahead of the order it was opened in.
argument-hint: "[what to weigh, in your own words] (default: nothing extra)"
disable-model-invocation: true
---

# Route tickets

Run this skill only when the user invoked it by name. If you reached it any other way, stop and tell the user to run `route-tickets` themselves.

The **route** is every open ticket in the order to take it, given the project as it is right now. A ticket's number records when the work was found, not when it should be done: a bug found while building #12 may belong before #13. So the route starts from the **natural order**, oldest ticket first, and moves a ticket only for a reason it can point to.

The skill reads the tracker, the docs, the code and git history, and changes none of them. Every change it would make goes in the report as a suggestion for the user.

Whatever the user wrote after the skill name is **direction** for this run, such as "payments first" or "I'm on the editor this week". Weigh it as rule 2 of step 3 says.

## 1. Read the project

- `docs/agents/issue-tracker.md`: where tickets live and the commands to list and read them. Without it, use GitHub through `gh` when `git remote -v` points at GitHub; otherwise ask the user where the tickets live and wait for the answer.
- `docs/agents/triage-labels.md`: the label string for each triage role. Without it, each label is its role's name: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
- `docs/agents/domain.md` and the domain docs it names, or, without it, `GLOSSARY.md` (or `GLOSSARY-MAP.md` and the files it points to) and `docs/adr/`, where they exist. These hold the project's vocabulary and the decisions it has made. A repo set up with mattpocock/skills before 1.3.1 names its glossary `CONTEXT.md` (or `CONTEXT-MAP.md` and the files it points to): read that when neither `GLOSSARY.md` nor `GLOSSARY-MAP.md` exists. Read the glossary in full and every ADR's title; read an ADR in full when its title bears on a ticket.
- The project's own rules for tickets, wherever its docs give them: a kind of ticket they tell the maintainer to open, such as a release checklist, and how that kind is handled.
- The base branch's recent history: `git fetch`, then `git log --oneline -30 origin/<default branch>`, so a bug in code that just merged reads as one. `git symbolic-ref --short refs/remotes/origin/HEAD` names the default branch.

Done when you know the tracker and how to list and read its tickets, the label for each triage role, the project's vocabulary, decisions and rules for tickets, and what merged recently.

## 2. Gather the tickets

List every open ticket with its title, body, labels and comments, all of them: a tracker's default page size cuts the list short without a word. On GitHub, `gh issue list --state open --limit 1000 --json number,title,body,labels,comments,assignees` returns them all in one call. Then, for each one, settle:

- **Triage state**: the role whose label it carries. A ticket with none of the labels is `needs-triage`, unless the project's rules for its kind give its handling: then that handling is its state.
- **Open blockers**: the tracker's own dependencies, and every ticket in a `Blocked by:` line of its body. A closed blocker doesn't count. On GitHub, `gh api 'repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by' --jq '[.[] | select(.state == "open") | .number]'` lists the open ones (keep the quotes: PowerShell reads bare braces as a script block).
- **Parent**: the issue it is a sub-issue of (`parent_issue_url` in `gh api 'repos/{owner}/{repo}/issues/<n>'`), or the one a `Part of #<n>` line names. A parent whose work lives in its children, such as a PRD or a map, is context for its children, not a step.
- **In flight**: an open PR that closes it (on GitHub, one `gh pr list --state open --json number,url,headRefName,closingIssuesReferences` covers every ticket), a branch or worktree named after it (`git branch -a` and `git worktree list`, plus `orca worktree list --json` when the `orca` command exists), or an assignee.
- **Kind**: a bug, a follow-up found while working on another ticket, a slice of planned work, a chore, or a kind the project's rules name. Read it from the labels, the body and the comments.
- **Code it touches**: the files, modules and domain terms it names. When the body names no code, search the codebase for its terms. The reasons in step 3 rest on this, so dig until you find the code or are sure there is none.

Done when every open ticket has its triage state, its open blockers, its parent if any, whether it is in flight, its kind, and the code it touches or "none found".

## 3. Build the route

Start from the natural order: every open ticket, lowest number first. Leave out the `wontfix` tickets and the parents whose work lives in their children. Then apply these rules:

1. **Blockers first.** Move each ticket after all of its open blockers, and keep the natural order everywhere else. Tickets that block each other in a cycle keep their natural order and go in the report's suggestions.
2. **Promote** a ticket ahead of the natural order only for one of these reasons, and name its evidence: a ticket, a file, an ADR, a commit, or the user's words.
   - **Breaking now**: a bug in code already on the base branch that loses data, blocks users, or breaks the build or the tests. It goes to the front, behind only its own blockers.
   - **Same code, sooner**: a bug or follow-up in code that a ticket ahead of it will change or build on. It goes right before the first such ticket, so that ticket starts from correct code and the two changes don't collide.
   - **Direction**: the domain docs, a PRD, or the user's words for this run put this work first. It goes where that direction puts it.

   A reason its evidence doesn't support is no reason: the ticket stays in the natural order. That keeps the route stable from one run to the next.
3. **Action.** The triage state never moves a ticket; it sets what the step asks for:
   - `ready-for-agent`: an agent implements it.
   - `ready-for-human`: the user implements it.
   - `needs-triage`: triage it, then implement it. Its place is provisional, since triage can turn it into `wontfix`, a duplicate or `needs-info`.
   - `needs-info`: waiting on the answer the ticket asks for, and from whom.
   - In flight: finish the work already started, with its PR, branch or assignee.
   - **Likely done or replaced**: when a recent commit, an ADR, a newer ticket or the ticket's own comments already cover it or move its work elsewhere, the step is to check and close it, whatever its label.

Done when every open ticket is on the route or among those left out, every ticket ahead of its natural place has a reason that names its evidence, and no ticket comes before one of its open blockers.

## 4. Report

Give the route as one table, in the user's language, with one row per step:

| Step | Ticket | State | Action | Why here |
| --- | --- | --- | --- | --- |

- **Ticket**: `#<n>` and its title.
- **State**: the triage state, plus "in flight" or "blocked by #<n>" when they apply.
- **Action**: from rule 3.
- **Why here**: the promotion reason with its evidence, the blocker it waits for, or "natural order".

After the table:

- **Next**: the first step and what it takes, in one line. When it needs triage first, say so.
- **Left out**: each ticket left off the route and why.
- **Suggestions**: tracker changes the route turned up, for the user to make: a missing `Blocked by:` link, a ticket that looks done or duplicated, a blocker cycle, a ticket that contradicts an ADR.

Done when the table has a row for every ticket on the route, and every ticket left out or suggested on has its line.
