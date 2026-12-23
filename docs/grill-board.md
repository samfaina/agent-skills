---
title: grill-board
nav_order: 6
---

# grill-board
{: .no_toc }

`/grill-board` questions you about an idea until it is decided, on a local page instead of in the terminal. The page is the **board**. The agent asks in rounds, as Matt Pocock's `grilling` skill says, and you answer, discuss and put questions off on the board, with everything that is decided and everything still open in sight. It comes before there are any tickets, and stands on its own: it doesn't need Orca, `gh`, `shipping.md` or the shipping loop.

The agent follows [`skills/grill-board/SKILL.md`](https://github.com/samfaina/agent-skills/blob/main/skills/grill-board/SKILL.md). This page explains it for people. When the two disagree, the skill file is what runs.

1. TOC
{:toc}

## Why

A grilling in the terminal is hard to follow once it grows. Questions, answers and side discussions end up scattered through one long conversation, and you can't see what is decided, what is still open, or what depends on what. The board keeps each question in its place, with its state, its thread and the reasons behind what the agent recommends.

## What it needs

| What | Why |
| --- | --- |
| A [harness](harnesses) | Runs the skill. Claude Code is tested and the rest are best effort: see [Waiting for a send](harnesses#waiting-for-a-send). |
| [Node](https://nodejs.org/) 22 or later | Runs the board's server, which installs no packages. Without it, the skill says so and offers to run the grilling in the terminal. |
| [mattpocock/skills](https://github.com/mattpocock/skills) | `grilling` says what to ask and when, and `prototype` how to build the prototypes. The skill stops if either is missing, and tells you how to install them. |
| A desktop browser | Shows the board. The page isn't designed for small screens. |

It needs neither Orca nor `gh`, and no setup in the repo. It also works outside a repo. [Install](harnesses#install) has the commands for these skills and for Matt's.

## Running it

Give it your idea, in your own words:

```
/grill-board let customers return an order from the shop's website
```

Inside a repo, it first asks in the terminal whether to write the glossary terms you agree on and the ADRs you approve in the repo, or keep them only with the grilling. Then the board opens in your browser with the first round, in the language you wrote in.

| What you type | What it does |
| --- | --- |
| `/grill-board <idea>` | Starts a grilling about it. |
| `/grill-board` | Lists this repo's unfinished grillings, and the questions you split off whose grilling hasn't started, to pick one. |
| `/grill-board <name>` | Resumes that grilling, in this session or a new one. |
| `/grill-board <name>/q<number>` | Starts the grilling of a [question you split off](#taking-a-question-to-its-own-grilling). |

When you resume a grilling, the agent first compares what was decided with the repo as it is now. Where they disagree the repo wins, and it tells you what changed.

## Answering

Questions are listed by round. Behind them are the **foreseen** ones, which wait for another answer. Your answers can also open questions nobody foresaw. The dependencies view draws all of them, with an arrow from each question to the ones it helps open.

Each question comes with options, the one the agent recommends, its main reason and its weak point, and why it didn't pick each of the others. A pill marks the questions that are **key**, a matter of **taste** or **minor**. Except in questions of taste, the options are rated on a few axes, such as cost or risk. To change them for every question, use **Axes**, in the header of the board. The new axes are beside it, with their state, until the agent has rated the options on them. Once you send them, they can't be changed until the agent has rated the options on them.

The question and its options scroll together, and the question stays pinned at the top as you go through them: all of it while it fits in half the space, or its first line and title when it is longer. What it comes from, what it helps open and the decisions that depend on it scroll away with the options.

To give the options more room, the button beside the title hides the body of the question and what it comes from and helps open, and leaves its first line and title. A second press shows them again, and the options you were looking at stay in sight. Each question opens with its body shown.

For each question you can:

- **pick an option**, answer in your own words, or do both: with an option picked, what you write qualifies it, and the two are one answer;
- **comment** in its thread: ask for an explanation, or for a drawing with **Sketch**. A comment never decides a question;
- **defer** it, to go on without deciding it;
- **reopen** one you decided or deferred. The agent goes over the decisions that depend on it with you;
- ask for a [prototype](#prototypes) with **Prototype**, or [take it to a grilling of its own](#taking-a-question-to-its-own-grilling) with **Split off**.

Each of these buttons says what it does in full when you hover over it, and a screen reader reads it with its name.

What does something and what only takes you somewhere look different, and each kind looks the same wherever it is on the board: under the question, in the thread, beside a prototype, in the review, in the decisions, in the dependencies and in the dialogs.

- The **main button**, filled, moves the grilling on at that moment, such as **Done, next**, **Send all** or **Finish**. There is at most one in each part of the page.
- An **action**, a quieter box, changes something or prepares it for the send, such as **Defer**, **Split off**, **Prototype**, **Sketch**, **Approve** or **Axes**.
- A **link**, underlined, only takes you somewhere or shows something: another question, the decisions or the dependencies, a version of a prototype, a new reply.

A button you can't use yet is greyed out the same way whatever its kind, and still says why where it did. The questions in the list, the options, the cards of the decisions, the dependencies and the review, the choice of a variant and the crosses keep looks of their own.

The box you write in says whether the text is an answer of your own, a nuance to the option you picked or the variant you accepted, or what you want to see in a [prototype](#prototypes) you are asking for. It is kept as you type. **Done, next**, or Ctrl+Enter (Cmd+Enter on a Mac) in the box, takes you to the next question without an answer. With none left the button says only **Done**, and you stay where you are. To go to the next question without answering this one, **Next →**, at the end of the line under the question, takes you to the same question. It is a link, since it only takes you there. The list already shows which one it is, so its title is only in its tooltip, and a screen reader reads it with its name. With none left there is no **Next →**.

To save that click, turn on **Next on pick**, in the header beside **Axes**: it goes to the next question when you pick an option. Once you pick an option in a question you had prepared nothing for, the board shows it as chosen for a moment and goes on to the same question as **Done, next**. Nothing else moves you: not changing an answer or taking it back, deferring, or anything you do with a prototype. If you start doing something else in that moment, such as writing a nuance or a comment, you stay. It is off until you turn it on, and then it holds in every grilling on this computer. Both settings are in the header whatever is on screen, until you finish the grilling, and hovering over either one says what it does in full.

Nothing reaches the agent until you **send** it. You can send one thread alone, or everything you have prepared with **Send all**, at the end of the footer. What you leave out stays open. Until you send it, you take back what you prepared with the cross right after it, which says **Undo** when you hover over it: a comment in the thread, a move on a question such as deferring it, a prototype you asked for, what you said of a term, an ADR or an assumption, and each row of what is about to be sent. Once no question is open, **Send all** is there only while you have something prepared, such as a comment or a correction.

While the agent works, a line moves under the header of the board, which says what it is doing and for how long. The questions you sent are locked: their options are greyed out with a padlock, except the one you picked, and a spinner, in the list, in the graph and beside its answer, tells the one the agent is on from the ones in the queue, which have a still icon. The same spinner says when the agent builds or changes a prototype. If your system asks for less movement, the spinner and the line stay still, and the spinner's shape still tells it apart. An answer in your own words is a card before the options, titled **Your answer**, and a nuance is inside the option it qualifies. A variant you accepted that is none of the options is a card like that too, with its nuance in it. They stay there once the question is decided. You can go on answering and sending the rest: the agent takes it next.

Once you have sent an answer to everything that was open, a panel takes the place of the question. It says what the agent is preparing, with the foreseen questions your answers can open. You can still read, comment and open any question from the list, the thread, the decisions or the dependencies. When the next round arrives, its first question takes the panel's place, unless you opened another one or are writing in the thread.

When the agent replies to an answer, the thread shows the answer too, before the reply, so you can see what the reply is about. If you reopen the question and answer again, the earlier ones that had a reply stay there.

When the agent writes in a thread, its question gets a message icon beside its state, and its round says how many have a reply you haven't read. The footer also says it in every view, and takes you to the first one. Once you open the question the icon stays, in a quiet color, so the list still shows which questions have a reply in their thread, and it takes the accent color again when another reply comes. The new messages stay marked until you go to another question.

## Looking things up

The agent doesn't ask you for anything it can look up, in the repo or on the web. Subagents do it, and give back only the conclusion, its source and what they couldn't confirm, so what they read never fills the session that runs the grilling. In a harness without subagents, the agent of the grilling looks it up itself.

Only what depends on the fact waits for it. You get the rest of the round meanwhile, and the question appears when the fact arrives. A reply in the thread of a related one tells you that it is coming, since even a foreseen question can leave the list until then. If you asked something in a thread, a reply says that it is being looked up, and another gives you the answer.

Nothing is left in your repo. If you want to keep what was found, ask for it, and Matt's `research` writes it in a file there.

## Prototypes

When seeing something would settle a question better than reading about it, you can ask for a prototype, or the agent can propose one. It builds none until you ask for it on the board, with **Prototype** under the question, or under what the agent proposes.

When you ask for one, what you write in the box of the question is no longer your answer but your directions for the prototype: what you want to see in it. You can write them before or after asking, or leave them out. If you undo the request before sending it, the text is your answer again, with the option you had picked. Picking an option undoes it too, and the text is then a nuance to that option. Once sent, the directions are in the thread. The question stays open, and as soon as the agent has handled the request its box is back, empty, for your answer.

By default it is a page of its own, made to look like your app, which the board shows with your comments beside it. You switch between its variants, ask for as many changes as you want, and accept a variant or discard the prototype. Accepting a variant decides the question.

There are two ways to accept a variant, and they do the same: **Accept**, beside the prototype, or picking the option it shows in the question's list. Either way the board says **To be accepted**, with the cross that takes it back, and what you write in the box qualifies it. An option that the last version doesn't show, such as one added later, is only an option. Switching between the variants answers nothing. If a new version arrives before you send it, the variant is no longer accepted, since you haven't seen the new one, and what you wrote stays in the box.

A subagent builds each prototype and each new version, and looks at it in a browser before you see it. Its code and its pictures never reach the session that runs the grilling, which needs the room for the rest of it and for `/to-spec`. That session gives the subagent what it needs to know and publishes the result. While it is being built, the board says so and you can go on answering, but the agent takes what you send only once the prototype is ready. In a harness without subagents, the agent of the grilling builds it itself.

## Decisions, terms and ADRs

The decisions view groups what you decided by topic, with the glossary and the ADRs beside it. If you chose to have them in the repo, the agent writes each term as you agree on it, and you can correct it from the board. It writes an ADR only once you approve its text. It commits neither: that is up to you. Outside a repo it writes nothing.

## Taking a question to its own grilling

Some questions open a subject apart, or need someone else. Take one to a grilling of its own, and the questions that depend only on it go along. One that also depends on others stays, and the agent asks you about it: **Grill with Q…** on it sends it to that same grilling. The board then gives you the command that starts it, which you run in **another session**, whenever you want. That grilling starts from what was stored about the question, compared with the repo as it is then: what is still true, what changed, and what the repo doesn't say. What is still true or changed comes with where the repo shows it or, for a fact about something outside the repo that was checked again, such as what a service gives for free, with the address of its source.

## Pausing and finishing

Only you pause or finish. **Pause or finish** in the footer, called **Review and finish** once no question is open or while the grilling is paused, opens a review of what you decided, what the agent took as given without asking, the ADRs you haven't approved and what is still open. You can turn anything the agent took as given into a question. From there, the footer has:

- **Back**, to return to the questions. Escape does the same.
- **Pause**, to go on another day, unless it is already paused. Nothing changes, and `/grill-board <name>` resumes it.
- **Finish**, when you are done. Questions still open become deferred: the button says how many, and the review warns you if any of them is key. ADRs you haven't approved or discarded aren't written: the button says how many, the review warns you with a link to them, and **Finish** asks you first, offering **See them** or **Finish anyway**. An ADR on hold, waiting for its question to be decided again, is said apart. You can open a finished grilling again later, and answer them then.

While you have something prepared, **Send all** takes the place of **Finish**: send it or undo it first. Then the agent has to handle what you sent before you can finish, and the review says so.

When you finish, the agent writes every decision with its reason in the terminal, and asks whether to keep the prototypes you accepted on a branch apart. Then it recommends what to run next in that same session: Matt's `/to-spec` and then `/to-tickets`, or `/implement` if the work is small. If you split any question off, it recommends only `/to-spec`, so that the other grilling finds these decisions.

To answer what you left, **Go on with this grilling**, on the finished board, opens again the questions that finishing deferred. The agent stops listening once it is done, so the button says that it needs your agent, and pressing it then sends nothing: it gives beside it the command to type, `/grill-board <name>`, with a button that copies it. Once the agent is back, the command goes and the button works.

## When no agent is connected

The board says **No agent is connected** when the session closed or stopped listening. You can go on reading and preparing answers, but not send them. The warning has the command that resumes the grilling: type it in a session of your harness, in the repo or folder where the grilling started. What you had already sent is saved, and the agent reads it first. What you had only prepared waits for you to send it.

The board's server runs on your machine and only answers to it. It outlives the session, and stops by itself after half an hour with neither a page open nor an agent waiting. Resuming the grilling starts it again.

## Where grillings are saved

Each grilling is saved as you go, in a folder in your home, never in the repo:

```
~/.grill-board/<repo>-<id>/<name>/
```

- `~` is your user folder, such as `C:\Users\<you>` on Windows.
- `<repo>-<id>` is the repo's folder name and eight characters that tell it from another with the same name. All the worktrees of a repo share it. Outside a repo, it is the folder you ran the skill in.
- `<name>` is the grilling's name, the one `/grill-board <name>` takes.

The folder holds the questions, your answers, the threads, every version of the prototypes and what you have prepared and not sent. Whether [picking an option goes to the next question](#answering) is for all your grillings, so it is apart, in `~/.grill-board/settings.json`.

**Grillings don't move between computers.** Nothing syncs them, and they don't travel with the repo, so you can only resume one on the computer where you started it. What reaches the rest of the team is what the repo gets, the terms and ADRs, and the spec you write at the end. The `<id>` comes from the repo's path, so `/grill-board` stops listing a repo's grillings if you move or rename its folder.

### Deleting them

There is no command for it: close the board's page and delete the folder. Nothing in the repo changes, and it can't be undone.

- **One grilling:** delete its `<name>` folder.
- **All of a repo's:** delete its `<repo>-<id>` folder.
- **All of them:** delete `~/.grill-board`. What you chose for every grilling goes too.

Before you delete a grilling with a question you split off, start that question's grilling, or what was stored for it goes too. Your browser also keeps a copy of what you prepared on the page. To remove it, clear the browser's data for `127.0.0.1`.
