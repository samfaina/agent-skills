---
name: ship-tickets
description: Ship GitHub tickets one at a time with Orca workers (implement, PR, CI, merge), merging each PR on your approval or as soon as its checks are green, and stopping when a merge turns the base branch red.
argument-hint: "[ask|auto] [issue numbers…] (default: Merge approval from shipping.md, every open issue with the ready-for-agent role's label from triage-labels.md)"
disable-model-invocation: true
---

# Ship tickets

Run this skill only when the user invoked it by name. If you reached it any other way, stop and tell the user to run `ship-tickets` themselves.

Run the loop in `ship-tickets-loop.md`, in this skill's own folder, with the arguments below. Read it in full before your first command.

## Arguments

Whatever the user wrote after the skill name, read as words separated by spaces. Every argument is optional:

- **Merge approval override:** a first word of `ask` or `auto` sets the merge approval for this run, over the **Merge approval** field in `docs/agents/shipping.md`.
- **Issue numbers:** the remaining words, with or without a leading `#`. Their order sets the order the tickets ship in, except that a ticket waits until its blockers close, and that the coordinator asks before it takes a ticket already in flight. With none, the ticket set is every open issue with the label of the `ready-for-agent` triage role, which `docs/agents/triage-labels.md` maps to the repo's own label (`ready-for-agent` without the file), shipped lowest number first, skipping any ticket already in flight.

So `ship-tickets auto 43 41 42` ships #43, #41 and #42, in that order, and merges each one without asking, and `ship-tickets` alone ships every ready ticket with the approval `shipping.md` sets.
