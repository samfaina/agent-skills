---
title: route-tickets
nav_order: 5
---

# route-tickets
{: .no_toc }

`/route-tickets` tells you which ticket to take next, and the ones after it, from the state the project is in when you run it. It reads the tracker, the project's docs, the code and the git history, and changes none of them. It stands on its own: it doesn't need Orca, `shipping.md` or the shipping loop.

The agent follows [`skills/route-tickets/SKILL.md`](https://github.com/samfaina/agent-skills/blob/main/skills/route-tickets/SKILL.md). This page explains it for people. When the two disagree, the skill file is what runs.

1. TOC
{:toc}

## Why

Ticket numbers record when work was found, not when it should be done. Building one ticket turns up bugs and follow-ups, and as new issues they land at the end of the list, even when the next ticket builds on the code they fix. The route puts that work back where the project needs it.

## Running it

```
/route-tickets
```

Anything after the name is direction for the run, in your own words, such as `/route-tickets the editor comes first this week`. The route weighs it the same way as a decision in the project's docs.

Run it again whenever the state changes: after a merge, after triage, or after opening follow-ups. Each run starts from the tracker as it is then.

## What it reads

| Source | What for |
| --- | --- |
| `docs/agents/issue-tracker.md` | Where the tickets live and how to read them. Without it, GitHub through `gh`. |
| `docs/agents/triage-labels.md` | The label for each triage role. Without it, the role names: `needs-triage`, `ready-for-agent` and so on. |
| The project's rules for tickets | How a kind of ticket its docs prescribe is handled, such as a release checklist, so it isn't read as untriaged. |
| `docs/agents/domain.md` and the docs it names, PRDs | The project's vocabulary and decisions, which can put some work first. Without `domain.md`, `GLOSSARY.md` (or `GLOSSARY-MAP.md` and the files it points to) and `docs/adr/`. When neither `GLOSSARY.md` nor `GLOSSARY-MAP.md` exists, as in a repo set up with mattpocock/skills before 1.3.1, the glossary is `CONTEXT.md` (or `CONTEXT-MAP.md` and the files it points to). |
| The base branch's recent commits | What just merged, so a bug in that code reads as one, and a ticket the code already covers reads as likely done. |
| Every open ticket | Its labels, body, comments, blockers, parent, open PR or branch, and the code it touches. |

These are the files [mattpocock/skills](https://github.com/mattpocock/skills) sets up, so a repo that uses its workflow needs nothing else.

## How it orders the tickets

1. **Natural order.** Every open ticket, oldest first. `wontfix` tickets stay off the route, and so do parents such as a PRD, whose work lives in their children.
2. **Blockers first.** A ticket moves after each of its open blockers.
3. **Promote**, only for a reason with evidence:
   - **Breaking now**: a bug in merged code that loses data, blocks users, or breaks the build or the tests. It goes to the front.
   - **Same code, sooner**: a bug or follow-up in code that a ticket ahead of it will change. It goes right before that ticket.
   - **Direction**: the project's docs, a PRD, or your words for the run put it first.

   Everything else keeps its natural place, so the route stays stable from one run to the next.

Triaged and untriaged tickets share one route. The triage state sets what a step asks for, never where it sits:

| State | Action |
| --- | --- |
| `ready-for-agent` | An agent implements it. |
| `ready-for-human` | You implement it. |
| `needs-triage`, or no triage label | Triage it, then implement it. Its place is provisional until triage. |
| `needs-info` | Waiting on the answer the ticket asks for. |
| In flight | Finish the open PR, branch or assignee's work. |
| Likely done or replaced | Check it against the code, the ADRs and its comments, and close it. |

## The report

A table with one row per step: the ticket, its state, the action, and why it sits there: a promotion, a blocker, or its natural order. Below it:

- **Next**: the first step, in one line.
- **Left out**: each ticket off the route, and why.
- **Suggestions**: tracker changes for you to make, such as a missing `Blocked by:` link, a ticket that looks done or duplicated, or one that contradicts an ADR.

```
| Step | Ticket                         | State           | Action                 | Why here                               |
| ---- | ------------------------------ | --------------- | ---------------------- | -------------------------------------- |
| 1    | #43 Config parser              | ready-for-agent | An agent implements it | natural order                          |
| 2    | #57 Crash saving while offline | needs-triage    | Triage, then implement | Same code, sooner: #44 changes save.ts |
| 3    | #44 Sync                       | ready-for-agent | An agent implements it | Blocked by #43                         |
| 4    | #60 Rename Job to Task         | needs-triage    | Triage, then implement | natural order                          |
```
