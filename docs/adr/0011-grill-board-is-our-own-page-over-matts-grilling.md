# grill-board is our own page over Matt Pocock's grilling

`grill-board` runs a grilling on a local page, the board, instead of in the terminal. The page and its server are written for this repo, and the skill holds only what the board needs: how the questions are asked stays in Matt Pocock's `grilling` skill, and prototypes are built with his `prototype`. The idea comes from [grill-with-ui](https://github.com/jasonku09/grill-with-ui), which centres each session on a prototype. We wanted a board for any grilling, where most questions have nothing to show and a prototype is built only when the user agrees to one.

## Considered options

- **Adapt grill-with-ui.** It already solves waking the agent on each send and resuming a session, and we use it as a reference for both. But the prototype is the centre of its page and its instructions, and those are the parts we would replace.
- **Copy the method into the skill.** It would work without Matt's skills installed, as the implement spec does with his `implement` ([ADR 0004](0004-the-implement-spec-copies-matts-implement-skill.md)). But `grilling` can be loaded by the model, so there is no need for a copy that drifts from it.

## Consequences

`grill-board` needs `grilling` and `prototype` from mattpocock/skills, and Node for the server, which installs no packages. A change to `grilling` upstream changes how the board asks. Without Node, the skill says so at the start and offers to run the grilling in the terminal.
