---
title: route-tickets
nav_order: 5
---

# route-tickets
{: .no_toc }

`/route-tickets` tells you which tickets to take next, and the ones after them, from the state the project is in when you run it, and which of them you can launch at the same time. It reads the tracker, the project's docs, the code and the git history, and changes none of them. It stands on its own: it doesn't need Orca, `shipping.md` or the shipping loop.

The agent follows [`skills/route-tickets/SKILL.md`](https://github.com/samfaina/agent-skills/blob/main/skills/route-tickets/SKILL.md). This page explains it for people. When the two disagree, the skill file is what runs.

1. TOC
{:toc}

## Why

Ticket numbers record when work was found, not when it should be done. Building one ticket turns up bugs and follow-ups, and as new issues they land at the end of the list, even when the next ticket builds on the code they fix. The other way round, a release checklist opened on day one sits at the top of the list, though it can only happen once the rest has shipped. The route puts both back where the project needs them.

## Running it

```
/route-tickets
```

Anything after the name is direction for the run, in your own words, such as `/route-tickets the editor comes first this week`. The route weighs it the same way as a decision in the project's docs.

The report shows the first 3 waves. To see every wave, add `--full`:

```
/route-tickets --full the editor comes first this week
```

Run it again whenever the state changes: after a merge, after triage, or after opening follow-ups. Each run starts from the tracker as it is then.

## What it reads

| Source | What for |
| --- | --- |
| `docs/agents/issue-tracker.md` | Where the tickets live and how to read them. Without it, GitHub through `gh`. |
| `docs/agents/triage-labels.md` | The label for each triage role. Without it, the role names: `needs-triage`, `ready-for-agent` and so on. |
| The project's rules for tickets | How a kind of ticket its docs prescribe is handled, such as a release checklist, so it isn't read as untriaged. |
| `docs/agents/domain.md` and the docs it names, PRDs | The project's vocabulary and decisions, which can put some work first. Without `domain.md`, `GLOSSARY.md` (or `GLOSSARY-MAP.md` and the files it points to) and `docs/adr/`. When neither `GLOSSARY.md` nor `GLOSSARY-MAP.md` exists, as in a repo set up with mattpocock/skills before 1.3.1, the glossary is `CONTEXT.md` (or `CONTEXT-MAP.md` and the files it points to). |
| The base branch's recent commits | What just merged, so a bug in that code reads as one, and a ticket the code already covers reads as likely done. |
| Every open ticket | Its labels, milestone, body, comments, blockers, parent, open PR or branch, the work it says it follows, and the code it touches: files, shared files such as lockfiles or i18n strings, and the types, APIs and domain terms it changes or relies on. |
| Closed tickets | Only to find one that already settled part of a decision a triage asks about. |

These are the files [mattpocock/skills](https://github.com/mattpocock/skills) sets up, so a repo that uses its workflow needs nothing else.

## How it orders the tickets

1. **Natural order.** Every open ticket, oldest first. `wontfix` tickets stay off the route, and so do parents such as a PRD, whose work lives in their children.
2. **Blockers first.** A ticket moves after each of its open blockers, and after the work it is deferred behind.
3. **Promote**, only for a reason with evidence:
   - **Breaking now**: a bug in merged code that loses data, blocks users, or breaks the build or the tests. It goes to the front.
   - **Same code, sooner**: a bug or follow-up in code that a ticket ahead of it will change. It goes right before that ticket.
   - **Direction**: the project's docs, a PRD, or your words for the run put it first.
4. **Defer**, only for a reason with written evidence. A deferred ticket waits for that work as if it were a blocker:
   - **Comes after**: the ticket's own title, body or comments name the work it follows, such as "after the redesign" or "once #12 is done". When that work comes later on the route, it moves right after it; otherwise it keeps its place. Either way, the suggestions propose the `Blocked by:` links it inferred.
   - **Release**: the ticket is a release, and waits for its scope: a milestone, its `Blocked by:` links, its body or the project's docs. With no written scope, it goes last, and the suggestions ask you to set one.

   A ticket that only feels late-stage keeps its place. Everything without a reason keeps its natural place, so the route stays stable from one run to the next.

Triaged and untriaged tickets share one route. The triage state sets what a step asks for, never where it sits:

| State | Action |
| --- | --- |
| `ready-for-agent` | An agent implements it. |
| `ready-for-human` | You implement it. |
| `needs-triage`, or no triage label | Triage it, then implement it. Its place is provisional until triage. |
| `needs-info` | Waiting on the answer the ticket asks for. |
| In flight | Finish the open PR, branch or assignee's work. |
| Likely done or replaced | Check it against the code, the ADRs and its comments, and close it. |

## Waves

The route is cut into **waves**: consecutive steps you can launch together, through `/ship-tickets` or by hand, once the waves before them have merged.

Two tickets **clash** when one blocks the other or must follow it, when they touch the same code (the same files or modules, or a shared file such as a lockfile, design tokens, i18n strings or a route registry), or when one changes a type, an API or a domain term the other relies on. A ticket whose code the skill couldn't find clashes with everything.

A wave takes steps in route order and ends at the first step that clashes with a ticket already in it. That step starts the next wave. The first wave also ends at the first step that clashes with work already in flight, wherever that work sits on the route.

A wave never changes the route: a later ticket never moves into an earlier wave to fill it, even if it would fit. So a wave of one ticket is normal: you trade some parallel work for the project's order.

Waves stop at the first ticket that still needs triage. Its triage can change the code it touches, move it, or take it off the route, so any wave past it would be a guess. The report shows the waves before it, which don't depend on any triage, and leaves the rest for the next run, once you've triaged.

Before that point, a ticket waiting on information, or to be checked and closed, changes no code and launches with no wave: it doesn't end a wave, though a ticket that waits for it starts a later one. It shows at its step with its action.

## Triage order

You triage by hand, one ticket at a time, so the triages come as one ordered list. It follows the route, so the triages that free the earliest steps come first, with two changes: a ticket whose answer feeds another's goes right before it, and tickets that touch the same code or the same decision sit next to each other, so you make each decision once, with its context fresh. Such a ticket gets a short note: what its answer feeds or shares, and any ticket that already settled part of the decision.

## The report

No table and no run-on list: the report comes in blocks, each section under its own heading and each block closed by a divider, so you can jump from one ticket to the next. Empty blocks are left out. In order:

- **Now, without touching code**: the triages in order, closed by a reminder to run `route-tickets` again once they're done; the tickets to check and close; and the `needs-info` tickets with whom they wait on.
- **One section per wave**, the first 3, or all with `--full`, up to the first ticket that needs triage. Each step is a block headed by its step number on the route and the ticket, with its title, its state and action, and why it sits there: a promotion, a defer, a blocker, or its natural order. Wave 1 is what comes next. When the route's first step needs triage, there's no wave yet, and the report says so.
- **After**: how many tickets remain past the waves shown, how many of them wait for triage, where any release sits, and, when more waves remain, that `--full` shows them.
- **Left out**: each ticket off the route, and why.
- **Suggestions**: tracker changes for you to make, such as a `Blocked by:` link a defer inferred, a release's scope to set, a ticket that looks done or duplicated, or one that contradicts an ADR. These cover every open ticket, including those past the waves shown.

The agent writes it in Markdown, which your harness renders:

```
## Now, without touching code

**Triage, in this order:**
1. #58 Keep unsaved edits when the connection drops
   Goes before #61, whose warning depends on what it keeps. #39 already decided the warning's wording.
2. #61 Warn before discarding offline edits

Once these are triaged, run route-tickets again for the route past them.

---

**Check and close**
- #47: commit a1b2c3d already logs failed logins.

---

## Wave 1: launch now in parallel

**Step 1 · #43**
- **Title:** Config parser
- **State:** ready-for-agent · An agent implements it
- **Why:** natural order.

---

**Step 2 · #57**
- **Title:** Crash saving while offline
- **State:** ready-for-agent · An agent implements it
- **Why:** Same code, sooner: #44 changes save.ts.

---

## Wave 2: once wave 1 has merged

**Step 3 · #44**
- **Title:** Sync
- **State:** ready-for-agent, blocked by #43 · An agent implements it
- **Why:** it waits for #43.

---

**Step 4 · #47**
- **Title:** Log failed logins
- **State:** ready-for-agent · Check it and close it
- **Why:** natural order.

---

**Step 5 · #52**
- **Title:** Redesign the settings page
- **State:** ready-for-human · You implement it
- **Why:** natural order.

---

## Wave 3: once wave 2 has merged

**Step 6 · #45**
- **Title:** Settings screenshots after the redesign
- **State:** ready-for-agent, deferred behind #52 · An agent implements it
- **Why:** Comes after: its title says "after the redesign", which #52 does.

---

## After

3 more tickets wait for the triages, from #58 on. The release #40 goes last, since it has no written scope.

## Left out

- #41 Sync PRD: its work lives in its children.

## Suggestions

- Add `Blocked by: #52` to #45.
- Set the scope of the release #40 with a milestone or `Blocked by:` links.
```
