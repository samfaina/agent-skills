---
name: grill-board
description: Grill the user about an idea on the board, a local page where they answer each round of questions and discuss any of them in its thread, resume a grilling saved by another session, or start the one of a question split off from another.
argument-hint: "[<idea> | <name of a saved grilling> | <name>/q<number> of a split-off question] (default: list the unfinished ones)"
disable-model-invocation: true
---

# Grill board

Run this skill only when the user invoked it by name. If you reached it any other way, stop and tell the user to run `grill-board` themselves.

The **board** is a local page where a grilling takes place. Matt Pocock's `grilling` says what to ask and when; this skill changes only where: you publish each round on the board, the user answers there, and each **send**, what they hand you from it, wakes you up. Only a send decides, defers or reopens a question, takes it to a grilling of its own, asks for a prototype, approves an ADR, or finishes the grilling, and only the page sends: everything you do on the board goes through `board.mjs`.

Once step 1 passes, what the user wrote after the skill name says where to go:

- **An idea:** grill them about it, from step 2.
- **A name with `/q` and a number**, such as `returns-in-the-shop/q3`: [start the grilling of that split-off question](#start-a-split-off-question).
- **Any other single word**, such as `returns-in-the-shop`: run `node <this skill's folder>/board.mjs show <word>`. If it finds a grilling, [resume it](#resume-a-grilling). If it doesn't, a word with hyphens is a name that isn't here, so go on as with nothing; any other is an idea.
- **Nothing:** run `node <this skill's folder>/board.mjs list`, which gives this repo's grillings that the user hasn't finished and, with `splitFrom`, the split-off questions whose grilling hasn't started. Show the user each one's name, title, when it was last used and how much is left to decide, ask which to resume or start, or what new idea to grill them about, and wait for the answer. When there are none, ask for the idea.

## 1. Check what it needs

This step looks at your skills and at Node, and nowhere else. What the user's project holds is a [fact](#facts), for step 2.

- **Matt's skills:** `grilling` and `prototype` are among the skills you can load, under those names or as `mattpocock-skills:grilling` and `mattpocock-skills:prototype`. If either is missing, say which and how to install them, then stop. In Claude Code, `/plugin marketplace add mattpocock/skills` and then `/plugin install mattpocock-skills@mattpocock`, each sent as its own message; in any other harness, `npx skills add mattpocock/skills`.
- **Node:** `node --version` gives 22 or later. Otherwise, say that the board needs it and offer to run the grilling in the terminal instead. If the user accepts, load `grilling` and follow it alone, without the rest of this skill.

## 2. Prepare the first round

Inside a repo, ask the user in the terminal before anything else, unless they have already said: should the glossary terms you agree on, and the ADRs they approve, be written in the repo, or stay only in the grilling's record? Recommend writing them. Outside a repo nothing is written, so don't ask.

Load `grilling` and follow it, with the board in place of its format for a round. Have the [facts](#facts) the first round needs looked up, what you need to know about the repo included, and map the design tree: the frontier is the first round, and the decisions you already see behind it are **foreseen questions**, which the board lists apart with what each one waits for. Start the board without the questions that still wait for a fact, unless they all do.

Write everything on the board in the language of the user's prompt, or in the one they ask for.

## 3. Start the board

`board.mjs` is in this skill's own folder, the one that holds this file. Run every command from the folder the user is working in, and keep that folder clean: the board saves the grilling in the user's home, and only [terms and approved ADRs](#terms-and-adrs) go in the repo, with what the user asks to have there: a [prototype](#prototypes) inside the real page, or the findings behind a [fact](#facts). Each command that reads JSON takes it on stdin, from a quoted heredoc, or from a file outside the repo whose path goes as the last argument.

```bash
node <this skill's folder>/board.mjs start <<'EOF'
{
  "title": "Returns in the shop",
  "language": "en",
  "axes": ["Customer", "Risk", "Cost"],
  "writes": true,
  "questions": [
    {
      "id": "refund-moment",
      "title": "When is the money returned?",
      "topic": "Money",
      "body": "Between the drop-off and the inspection, four to nine days go by.",
      "importance": "key",
      "options": [
        {
          "key": "A", "title": "When the warehouse inspects the parcel", "detail": "You never pay for something that arrived broken.",
          "whyNot": "It keeps the wait that most complaints are about.",
          "ratings": { "Customer": "poor", "Risk": "good", "Cost": "good" }
        },
        {
          "key": "B", "title": "When the carrier scans the parcel", "detail": "The customer is paid the same day.",
          "ratings": { "Customer": "good", "Risk": "fair", "Cost": "good" }
        }
      ],
      "recommended": "B",
      "why": "It ends the most common complaint, and the scan proves that the parcel was sent.",
      "weakPoint": "Some parcels will arrive empty or broken with the money already returned.",
      "wouldChange": "More than one parcel in twenty arriving broken."
    },
    { "id": "lost-parcel", "title": "Who claims a lost parcel?", "dependsOn": ["refund-moment"] }
  ]
}
EOF
```

- `title` names the grilling in a few words.
- `language` is a language tag. The page's own texts ship in English and Spanish. For any other language, add `"texts"`: every key of `texts/en.json`, in this skill's folder, translated, with the parts between braces as they are.
- `writes` is the user's answer about terms and ADRs, `true` or `false`. Outside a repo, leave it out.
- `topic` is the one or two words that group a question's decision with others when the user reviews them. Use few, and the same ones all along.
- `dependsOn` lists the questions whose answers this one needs. A question opens as soon as all of them are decided, so one that depends on nothing opens now.
- `axes` are what the options of every question are rated on: three or four names of one or two words, chosen for this grilling.
- `options`, with the `topic` and everything below that justifies them, are required when a question opens; a foreseen one can wait for them. The user can always answer in their own words, or pick an option and qualify it, so "something else" is never an option.
- `importance` tells the user where to spend their attention: `key` when changing the answer later is expensive and no option is clearly right, `taste` when it depends on what the user likes, `minor` when it can be changed later at no cost. Leave it out for any other question, which is most of them.
- `why` is the main reason for what you recommend and `weakPoint` the worst thing about it. Every other option has `whyNot`: what makes it worse than the recommended one here, never its `detail` in other words. A key question adds `wouldChange`, the fact that would make you recommend another option. Each is one or two sentences.
- `ratings` gives each option `good`, `fair` or `poor` on every axis. `good` always favours the option, so a low cost or a low risk is `good`. A taste question has no ratings: you can't rate what the user likes.
- The text is shown as it is, with its line breaks and without Markdown.
- `prototypes`, beside `questions`, [proposes one](#prototypes) when seeing it would settle a question.

It opens the page in the browser and prints the grilling's name and its address. Give the user both in one line: the address, in case the browser didn't open, and that `/grill-board <name>` resumes the grilling in another session. Then wait for a send.

## 4. Wait for a send

```bash
node <this skill's folder>/board.mjs wait <grilling>
```

It ends when there is a send, and prints it. The user can send only while an agent waits or works: once nobody does, the page says that no agent is connected and gives the command to resume. If `wait` ends without a send, such as when something stops it, run it again. If it prints `{ "paused": true }`, [stop](#pause).

- **Claude Code:** run it in the background, then end your turn. It wakes you when the user sends, with nothing typed in the terminal. Keep one waiting at a time: if the user writes in the terminal meanwhile, answer them and leave it running.
- **Any other harness:** run it in the foreground with the seconds your shell allows as a last argument, such as `wait <grilling> 100`. `null` means no send yet: publish what was waiting for a [fact](#facts) that has arrived, if any, and run it again.

## 5. Handle the send

From the moment you read a send, the page shows that you are working and for how long. Say on what, before anything else and again each time you move on to something else:

```bash
node <this skill's folder>/board.mjs report <grilling> <<'EOF'
Looking for who pays the carrier today
EOF
```

It is one line of up to 80 characters, in the language of the board, about what you are doing for the user and not which tool you run. After ten minutes without a command from you, the page takes you for gone and stops the user from sending until the next one, so on a long job report every few minutes, even with the same text. While you wait for a subagent with the send in hand, `building` covers you instead, as step 1 of [Prototypes](#prototypes) says.

The user goes on answering meanwhile. What they send waits, joined into one send, until you have handled this one: your next `wait` gives it to you at once.

The send gives its id, each question with its answer, in `defers` and `reopens` the questions the user [put off or took up again](#deferred-and-reopened-questions), in `splits` the ones they [took to a grilling of their own](#split-off-questions), in `prototypes` the ones they [ask for or discard](#prototypes), in `comments` what the user wrote in the threads, in `corrections`, `approves` and `discards` what they said of the [terms and ADRs](#terms-and-adrs), in `asks` the [assumptions](#assumptions) they want to decide, and in `opens` the foreseen questions that open once you have handled it. When the user changed the axes, it also gives the new ones in `axes`. `unrated` lists the questions you have to rate on them, which can also be reopened ones that only have older axes. `lastVersions` gives the last version of a prototype, with its `file` or `url` and its `variants`, when the user commented on its question or reopened it. One with `finish` or `reopen` beside its id goes alone: [finish](#6-finish), or [go on with a finished grilling](#a-finished-grilling). For any other, work out the new frontier as `grilling` says, have the [facts](#facts) it needs looked up, and publish at once all that doesn't wait for one:

```bash
node <this skill's folder>/board.mjs publish <grilling> <<'EOF'
{ "send": "s1", "replies": [], "questions": [], "drop": [] }
EOF
```

- `send` says this send is handled. Its questions are then decided, and the ones that waited only for them open as the next round.
- `replies` answers the comments, as [Threads](#threads) says.
- `terms`, `dropTerms` and `adrs` keep the glossary and the ADRs, as [Terms and ADRs](#terms-and-adrs) says.
- `prototypes` proposes or shows the [prototypes](#prototypes).
- `splits` stores what the grilling of a [split-off question](#split-off-questions) needs.
- `assumptions` and `dropAssumptions` keep what you [took as given](#assumptions).
- `questions` adds the ones nobody foresaw, and rewrites a foreseen one when it repeats its `id`: what you leave out stays as it was, but new options need their own recommendation and its reasons. Give every question in `opens` its final wording and its options here, in view of the answers.
- `drop` lists the ids of foreseen questions the answers made pointless, or that have to wait for a [fact](#facts). One the user commented on, or is writing a comment on, stays: when it opens, let them decide whether it still matters.
- `ratings` goes only with a send that changes the axes or reopens a question, and rates the options of questions already on the board, such as `{ "lost-parcel": { "A": { "Speed": "good" }, "B": { "Speed": "poor" } } }`. Give every question in `unrated` its rating on each new axis; the axes that stay keep the rating they had. The axes are the user's from then on: rate on them, and don't propose others.
- **An answer with `option` and `text`** is an option the user picked and qualified in their own words, and `answer` gives both, with the text between brackets. The option is decided. The text is its **nuance**: take it into account in what you ask and rewrite next, as much as the option. When it asks you something, or contradicts the option, say so in a reply in its thread. An answer with `accept` and `text` works the same way, with a [variant](#prototypes) in place of the option.
- An answer in the user's own words may leave something unsettled, or ask you something. Reply in its thread, and ask what is missing in a new question that depends on it.

A question the user was already asked stays as it is, apart from its ratings when the axes change, until they reopen it, and unanswered ones stay open. Without `send`, `publish` adds questions at any time, such as when a [fact](#facts) arrives. If a command is refused, it says why and changes nothing: fix the JSON and run it again.

Then wait for the next send, as in step 4. Repeat until the user [finishes](#6-finish) or [pauses](#pause): having nothing open ends nothing, and the user may still comment, reopen a question or answer an ADR.

**Propose finishing** with `"proposeFinish": true`, in the same `publish` that leaves nothing `open`, once no decision is left to ask about, no [fact](#facts) is being looked up and the [assumptions](#assumptions) on the board are up to date. In what `publish` prints, `onHold` waits for a question that was deferred or split off, so it isn't left to decide, `proposed` lists the ADRs that wait for the user, and `nextSend` is a send they made meanwhile, which your next `wait` gives you. The page then tells the user, and only they finish. Propose it again after each later send that leaves nothing open.

### Facts

**A subagent looks up every fact**, in the repo and on the web, listings and searches included, for any round and for what the user asks in a thread. What the first round needs to know about the repo is a fact like any other, however small the repo: you can't tell its size without looking. What the subagent reads then stays out of your context.

The one thing to look at yourself is a single place you knew without listing or searching for it, such as a file the user named or one a subagent's report pointed to. Several files at once aren't a single place.

In a harness without subagents, look everything up yourself.

Tell the subagent the fact to find, **what is to be decided with it**, and what you know of where it may be. Have it give back only the conclusion, its source (the file or the address) and what it couldn't confirm. Where you use something it couldn't confirm, say that it isn't confirmed.

Handle the send without the fact, [wait for the next one](#4-wait-for-a-send), and publish what was missing when the fact arrives, without `send` and with the `wait` still running:

- **A comment** gets a reply now, which says what is being looked up, and another with the answer.
- **A question** goes on the board when its fact arrives. Say now, in a reply to the question closest to it, what will be asked and which fact it waits for: the user then expects it, and another session can take it up.
- **A foreseen question in `opens`** would open now, without its options. Put it in `drop`, with the foreseen ones that depend on it, and publish them again with the same ids when the fact arrives.
- **One you can't leave out**, because the user commented on it or it is in `asks`, stays foreseen if its `dependsOn` has, besides its own, a question that is still open. Take that one out of `dependsOn` as you publish its options.
- **When a question waits and no other would be open,** keep the send in hand instead, so that the user isn't left with nothing to answer. Publish the replies now, without `send`, say with `building` what is being looked up, as for a [prototype](#prototypes), and handle the send when the fact arrives.

What was found stays in the grilling. When the user asks to keep the findings, load Matt's `research`, as `grilling` above, which leaves them in a file of the repo. Without it, have the subagent write the file. Take from it the same as from any other, and the path of the file.

### Threads

Every question has a thread, where the user asks and comments without deciding anything. They can send one thread alone, so a send may have only comments: publish the replies without waiting for the rest of the round.

```json
"replies": [
  { "question": "refund-moment", "text": "The carrier pays for a parcel it loses. This is the way a return goes:",
    "drawing": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 160'>…</svg>" }
]
```

- Give each question in `comments` one reply, which covers everything said there, in plain text. One that waits for a [fact](#facts) gets another later. A new version of its [prototype](#prototypes) is enough for the changes asked for on it. The board refuses to take the send as handled while one is missing. `replies` also goes without `send`, such as to tell something you found later.
- **A reply to an answer goes with its `send`, or before it.** The board then puts the answer in the thread, before your reply, so that the user sees what you reply to. In the record it is a message with `answerIn`, the id of that send. It isn't a comment, and asks for no reply. In one you write later, say what it is about.
- **A comment never decides its question**, not even "go with B". The question stays open: say in the reply which option that is, and that picking it and sending it decides it. Don't work from it meanwhile.
- When a comment shows that a question is badly put, publish a corrected one that says which one it replaces, and ask in the reply to defer the old one.
- **Drawings:** when the user asks for one, put it in `drawing`. **Sketch**, under the thread, asks for one with the comment "Sketch it for me", in the language of the board. When words fall short, such as for a flow, a layout or how parts relate, offer one in the reply and draw it once they ask. It is an SVG with `xmlns` and `viewBox`, shown as an image over white: about 400 wide, with text of 14 or more, everything inside the `viewBox`, and no scripts, links or outside files. Use single quotes for its attributes, so that they need no escaping in JSON, and write `&amp;` and `&lt;` in its texts.

### Prototypes

When seeing it would settle a question better than reading about it, propose a prototype. The user can also ask for one on any open question. **Build none until a send asks for it**, in `prototypes` with `build`. A comment that agrees isn't enough: tell them to ask for it with **Prototype**, under the question.

```json
"prototypes": [{ "question": "return-form", "propose": "Whether it fits on one screen only shows with a real order." }]
```

**A subagent builds it, and each new version of it**, so that the code and the images stay out of your context, which the rest of the grilling needs. You decide what to ask it for, and publish what it gives back:

1. Say that it is being built, with `building` in place of the first `report`:

   ```bash
   node <this skill's folder>/board.mjs building <grilling> <<'EOF'
   Building the two return forms
   EOF
   ```

   From then on, in Claude Code, you aren't taken for gone until you handle the send, however long it takes. In any other harness the board can't tell that your session is still open, so it goes by what the subagent reports every few minutes.

   With no send in hand, such as when you build one that was asked for earlier, `building` is refused. Keep a `wait` running instead, which tells the board that you are there, and say `building` if a send comes before the subagent ends.

2. Start one subagent for each prototype, with a [brief](#the-subagents-brief). Where it runs in the background, as in Claude Code, get the rest of the send ready and end your turn: it wakes you when it ends. Wait for it and not for the next send, which stays in the queue until this one is handled.
3. It gives back the path of the file, its variants, the note for the user, and what it couldn't do and why. Publish that as it is, **without opening the file**. When it couldn't do something that the user asked for, see whether it needs a reply as well.
4. What the board refuses about the file, its variants or its note goes back to the subagent to fix, or to a new one with the same brief, the file and the refusal.

In a harness without subagents, build it yourself as `prototypes.md`, in this skill's folder, says, and `report` as you go.

Publish it in the same step as the `send`:

```json
"prototypes": [
  { "question": "return-form", "file": "<temporary folder>/return-form.html", "note": "Both ways, with an order of two products.",
    "variants": [{ "key": "A" }, { "key": "B" }, { "key": "C", "title": "A chat with the shop" }] }
]
```

- `variants` lists what the user switches between. The variant of an option has the key of that option, and any other has a `title`.
- `note` is what the user reads beside it: what it shows or what changed, and what was left out and why.
- If something stops it from being built, reply to the question instead. You can publish it later without `send`, since the user has already asked. Until then its directions are in the record, in the `prototype` of the question.

**Changes:** a comment with `on` is about that `version` of the prototype, and about one `variant` or, with `null`, about all of them. Have every one made in a new version, and publish it; without `variants`, they stay as they were. Reply as well when they ask something, or when a change isn't possible. Asking for changes accepts nothing, and neither does silence. If the question is no longer open, the prototype can't change: say in a reply that they can reopen it.

**Only the user ends it.** An answer with `accept` decides the question with that variant, as it was in that `version`. The user gives it with the button beside the prototype, or by picking an option that the last version has as a variant, with its key and title. Any other option they pick is a plain `option`, and accepts nothing. After a `discard` the question stays open: don't propose another prototype unless something new justifies it. When you rewrite the options of a reopened question, have a version built that fits them too, and publish it with its `variants`. If the user has sent an answer to the question while it was being built, the board refuses the new version: say so in a reply, and read that send.

**To describe a variant later**, such as when you finish, go by the notes in its thread. If they don't say enough, have a subagent read the file and describe it in two or three sentences.

#### The subagent's brief

The subagent saw nothing of the grilling, whether it builds the first version or any other. Give it:

- **What to follow:** the whole path of `prototypes.md`, in this skill's folder, to read in full before anything else.
- The grilling's name, the language of the board and the folder the user is working in.
- **The question with its options**, each with its key, and what seeing it has to settle.
- **The decisions that affect it**, each with its answer.
- **What the user wants to see**, in their own words: their `directions`, which come beside `build`, and their `comments` on that question. Directions decide nothing, and in the thread they are a message with `directionsIn`, the id of the send, which asks for no reply. Comments still need theirs, from you.
- **Where to see what the app looks like:** the files with its styles and a page like this one, or the address where it runs.
- **Whether it goes [inside the real page](#inside-the-real-page)**, which is only when the send has `inPage`.
- **For a new version**, all of the above and also the file of the last one and its variants, which the send gives in `lastVersions`, and **every change asked for**, in the user's words and with the version and the variant it is about. One inside the real page has no file: give its address and the files it touched.

#### Inside the real page

With `inPage`, start the app yourself and leave it running, since what a subagent starts may stop with it, and give its address in the brief. In place of the path, the subagent gives back the address of the page and the files it touched. Publish `url`, that whole address without the variant, in place of `file`. The board adds `?variant=<key>` and opens it in a tab of its own.

That code is in the user's working tree: tell them which files were touched, and have a subagent take out what was added once they discard it. Once they accept a variant, leave it there, uncommitted: making it real is work for after the grilling. To have it in the real page, the user ticks a box as they ask for the prototype, so when there is already one, tell them to discard it and ask again with the box ticked.

### Deferred and reopened questions

Only the user defers a question or reopens it, from the page. You can suggest either in its thread.

- **Deferred:** go on without it, and don't ask it again or take an answer for granted. Each foreseen question that waits for it stays in `onHold`. When one can be asked without that answer, rewrite it with a `dependsOn` that leaves the deferred one out. The rest go on waiting, until the user reopens it and decides it.
- **Reopened:** it is open again once you handle the send, and `previous` is what they had decided. You can rewrite it in that same `publish`, in view of what changed since, and not later.

A question that the user reopens, answers again or defers can have `affects`: the decisions that depend on it, directly or through others, each with its answer. Go over them with the user in a reply to that question, which the board requires:

- **When it is reopened,** say what each of them takes from the old answer, and which ones would no longer fit with another.
- **When it has a new answer, or is deferred,** say of each one whether it still holds and why. Ask the user to reopen the ones that don't, and don't work from those meanwhile.

A question like that also has in `terms` and `adrs` the ones that came from it. Go over them too, as [Terms and ADRs](#terms-and-adrs) says.

The decisions stay decided until the user reopens them. The other way round, an answer with `undecided` was given while those questions, which it depends on, had none: say in a reply to it, also required, whether it holds whatever they end up being.

An open question that no longer fits can't be rewritten: publish a corrected one that says which one it replaces, and ask the user to defer the old one.

### Split-off questions

Some questions deserve a grilling of their own: they open a subject apart, need somebody else, or would take longer than all the rest. Suggest it in the question's thread, with the reason. Only the user does it, from the page.

`splits` in a send has each one they took, with the ones that go `along` because they depend only on it. Store what its grilling needs, in the same step as the `send`:

```json
"splits": [
  { "question": "lost-parcel", "why": "It needs the contract with the carrier, which another team handles.",
    "decisions": [{ "question": "refund-moment", "reason": "The user puts ending the wait before the risk of an empty parcel." }],
    "discarded": [{ "what": "The customer claims it", "why": "They have no contract with the carrier." }],
    "terms": ["refund"], "adrs": ["pay-on-scan"] }
]
```

- It is all that a session which never saw this grilling will know, weeks from now, so each text stands on its own: facts and reasons, and nothing of who said what.
- `decisions` has at least the ones the send lists, and any other that affects it. `reason` is why the user chose that, above all when it isn't what you recommended. For one decided on a prototype, describe the variant. The board adds the answer, the options discarded and the commit.
- `discarded` is what was already ruled out for this question, `why` the reason to split it off, and `terms` and `adrs` the ids of the ones it uses.
- **`toAsk`** has the questions that depend on it and on others too. Ask about each in a reply in its own thread, which the board requires: does it go too, with the button under it, or stay? If they say that it stays, publish it with a `dependsOn` that leaves the split-off one out: alone if it was already asked, since nothing else in it can change. Propose finishing once they have said it of every one.
- One with `with` goes with another, split off before or in this same send: store that other one, again if it was already stored, with what both need. You can do it at any time until its grilling starts.
- Go over what it `affects` as for a deferred question.

The page then gives the user the command that starts it. **Its grilling always starts in another session**, so go on with this one. A split-off question doesn't come back: if the user wants to decide it here after all, ask it in a new question.

With three or more split off, suggest Matt's `wayfinder`, which plans work too big for one session, and leave it to the user. Open an issue for a split-off question only if the user asks for it, with what you stored.

### Assumptions

An assumption is something you took as given without asking, and that the result would change with: a limit you set, something you read between the lines, a default nobody mentioned. A fact you checked in the code isn't one. Publish each as you make it, so that the user sees it before they finish, and not in a burst at the end:

```json
"assumptions": [{ "id": "abroad", "text": "Only orders sent inside Spain can be returned", "why": "Every email you shared was from there." }]
```

- `text` is what you took as given and `why` what made you, in the language of the board. Repeating an `id` changes it, and `dropAssumptions` lists the ids of the ones that no longer hold or that an answer settled.
- `asks` in a send has the ones the user wants to decide. Give each a question with **its same `id`** in `questions`, in the same step as the `send`: the question takes its place. Do the same by yourself when you think better of one.
- If it is key, it isn't an assumption: ask it.

### Terms and ADRs

The page shows the decisions by topic, with the glossary and the ADRs beside them. Load `domain-modeling`, also one of Matt's skills, as `grilling` above: it says which words deserve a term, which few decisions deserve an ADR, where each goes and in what format. Without it, follow the glossary and the ADRs the repo already has. What the board changes is when each one is written, and that you publish it too:

```json
"terms": [
  { "id": "refund", "name": "Refund", "definition": "The money that goes back to the customer.", "avoid": ["payback"], "from": ["refund-moment"], "file": "GLOSSARY.md" }
],
"adrs": [
  { "id": "pay-on-scan", "title": "Pay when the carrier scans the parcel", "text": "We pay on the scan and not on the inspection, because…",
    "why": "It is expensive to undo, and in a year somebody will ask why we pay before we look.", "from": ["refund-moment"] }
]
```

- `from` lists the questions each one comes from. Repeating an `id` changes it and keeps what you leave out, though a term you wrote always needs its `file`.
- What goes in the repo is in the language of the repo, even when the board is in another: a term's `name`, `definition` and `avoid`, and an ADR's `title` and `text`. `why` is only for the user, in the language of the board.
- **Terms:** as soon as one is agreed, write it in the glossary, and then publish it with the `file` it is in. `dropTerms` lists the ids of the ones nobody needs any more: once the board accepts it, take them out of the glossary.
- **Corrections:** `corrections` has the user's wording, and `before` what it replaces. Write it in the glossary as they put it, changing only what the repo's language asks for, and publish the term with its `file` in the same step as the `send`. To drop it instead, say why in a reply to a question it comes from. If it changes what the term means, go over the questions that use it.
- **ADRs:** propose one without `file` and **don't write it**. `text` is the whole body it will have, since that is what the user approves. `approves` has the ones they did: write each, with that title and text, and publish its `id` and `file` in the same step as the `send`. One in `discards` is not written, and you don't propose it again.
- Another `title` or `text` sends an ADR back to the user, even after they approved it. One already written doesn't change: propose another that says which one it replaces.
- An ADR whose question is reopened is on hold, and goes back to the user when the question is decided again. So one in `approves` with `undecided` isn't approved: don't write it. Once its question is decided, give it another `text` if it no longer says what was decided, or ask the user in a reply to discard it.
- **With `writes` false, or outside a repo,** publish them the same way without `file`, and write nothing: they stay in the record.

Paths in `file` start at the root of the repo. Don't commit any of it: the user does, or asks for it.

### Pause

`{ "paused": true }` means that the user leaves the grilling for another day. Nothing has changed, and what they sent is kept. Don't wait again: tell them in one line that `/grill-board <name>` goes on with it, and end your turn. If they come back in this same session, run `open` and wait. With a send still in hand, such as while a subagent builds a prototype, say `building` again and go on with that send and that subagent, with no `wait`. A [fact](#facts) that arrives during the pause still goes on the board, with no `wait` either.

## 6. Finish

Only the user finishes, from the board, where they see the decisions, your assumptions, the ADRs they haven't approved and what is still open. That is the confirmation `grilling` asks for, so don't ask for another in the terminal. A send with `finish` says they did, lists in `defers` the questions that were open, and in `splitOff` the ones [split off](#split-off-questions), if any:

1. Publish `{ "send": "<its id>" }` alone. Those questions are then deferred, and the board is only read.
2. Run `node <this skill's folder>/board.mjs show <grilling>` and read the whole record again: don't write from memory.
3. Write in the terminal, where `/to-spec` takes it from:
   - **Every decision with its reason**, by topic. One with `text` beside its `option` or its `accept` goes with both: the option or the variant, and how the user qualified it. For one decided on a prototype, describe the variant the user accepted, from the notes in its thread, and give its `file`, or its `url` and the files in the repo that hold its code. Where the repo overruled one when you [resumed](#resume-a-grilling), write what the repo says instead. Say which decisions no longer fit an answer that changed, if the user left any.
   - **The deferred questions, as undecided**, with the foreseen ones that were never asked because they wait for one of them or for a split-off one, and the ones that still waited for a [fact](#facts). Say which are `key`.
   - **The split-off questions, as out of scope**: each one in `splitOff`, with the reason and, unless it went with another, the command that starts its grilling, `/grill-board <grilling>/q<number>`.
   - **The assumptions** that the user left standing, as such.
   - **The ADRs** they approved, with their files, and the ones they didn't, which aren't written.
4. If a question was decided on a prototype and you are in a repo, ask whether to [keep it on a branch](#keep-the-accepted-prototypes), and wait for the answer.
5. Say what comes next, in this same session. The user types it: don't start it yourself, and change nothing else in the repo.
   - **With any question split off:** `/to-spec`, however small the work is, and it is the only one you recommend. Its grilling compares what it was given with the repo, and without a spec these decisions wouldn't be there.
   - **Otherwise:** `/to-spec` and then `/to-tickets`, or `/implement` when the work is small enough to do here. Recommend one of the two and say why.

Don't wait for another send after that. The board gives the command to go on with the grilling.

### Keep the accepted prototypes

Ask whether to commit them to a branch apart, `prototype/<grilling>`, so that the work after this can refer to them. **Without a yes, commit nothing.** With it:

- Work in a temporary worktree (`git worktree add -b prototype/<grilling> <temporary folder> HEAD`), so that the user's branch and their files stay as they are, and remove it when you finish. If the branch is there from an earlier finish, leave `-b` out and add to it.
- Commit there only the accepted version of each prototype: its `file`, in a `prototypes` folder and named after its question, or the files in the repo that hold the code of one with a `url`. Copy the file without reading it. Say in the commit message which question each settled and with which variant.
- Don't push it. Give the user the branch and the commit, for the spec to name.

## Start a split-off question

What was stored of it comes from another grilling, maybe from weeks ago. **The repo wins** here too, so the questions start from what is true today.

1. Run `node <this skill's folder>/board.mjs show <grilling>/q<number>`. If this session took part in that grilling, which the command refuses when it can tell, give the user the command to type in a new session, and stop. If it gives a `grilling`, it has already started: [resume that one](#resume-a-grilling).
2. Inside a repo, give a subagent everything it printed, and have it compare each decision, each thing discarded, each term and ADR, and what the question takes for granted with the repo as it is now: the code, the glossary, the ADRs, the specs and issues, and the commits since `commit`. It is done when each one is in one of three groups, with the file, ADR, issue or commit that shows it: **still true**, **changed**, or **not in the repo**. A fact about something outside the repo that the repo doesn't show, such as what a service gives for free, can be checked again in its own source: it is then **still true** or **changed**, with the address of that source. Unchecked, it is **not in the repo**. Only the repo shows whether something decided still stands. In a harness without subagents, do it yourself. Outside a repo, everything goes in the last group.
3. Prepare the first round as [step 2](#2-prepare-the-first-round) says, with the question, the ones that go `along`, and the facts just found. Work from what the repo says. Ask in that round about any doubt: a change that looks unfinished, two things that can't both be true, or something the repo doesn't say and the rest hangs on. A decision with `now`, which changed in the first grilling after the split, is a doubt too, and so is one in `pending` that has no answer there, or that has a grilling of its own, if you need it.
4. [Start the board](#3-start-the-board) with two more fields:

   ```json
   "split": { "question": "returns-in-the-shop/q3", "version": "5f1c09ab" },
   "brief": {
     "same": [{ "text": "The money is returned when the carrier scans the parcel", "where": "src/refunds.js" }],
     "changed": [{ "text": "There is one carrier", "now": "There are two, each with its own contract", "where": "docs/adr/0004-two-carriers.md" }],
     "unsaid": [{ "text": "The customer has no contract with the carrier" }]
   }
   ```

   `split` is the one that `show` printed. If the board says that what was stored has changed since, read it again and compare what is new. The page opens on `brief`, so write it for the user, in the language of the board. `where` is what shows it: the file, ADR, issue or commit, or the address of an outside fact's source.

Then go on as with any other grilling. The first one doesn't change.

## Resume a grilling

The record has everything that was asked and answered, but the repo may have moved on since. Where they disagree **the repo wins**, so check that first, while the page is still closed.

1. Load `grilling`, and read the record that `show <grilling>` prints. `title`, `language`, `axes` and `writes` still hold, and `commit` is where the repo was when the grilling started, or `null` if that isn't known. Outside a repo there is nothing to compare, so skip the next two.
2. Compare every decision, every term and ADR, and what each open or foreseen question takes for granted, with the repo as it is now: the code, the glossary, the ADRs and the commits since (`git log --oneline <commit>..HEAD`, and `git diff --stat <commit>` for the whole difference with the files as they are). Without a commit, or if git no longer has it, compare with the repo alone. You are done when you can say of each one whether the repo agrees, disagrees or says nothing. One it says nothing about stands.
3. Where the repo disagrees:
   - **It settles the matter:** tell the user in the terminal what was decided and what the repo says now, with the file, ADR or commit that shows it. The board goes on showing the old answer until they reopen it, but from here on work from what the repo says. Rewrite or drop the foreseen questions it changes. An open one can't be changed or taken back: publish a corrected question that says which one it replaces, and tell the user to defer the old one.
   - **A term or an ADR says something else in its `file` now:** the file stands. Publish the term as it is there, and tell the user about the ADR.
   - **It isn't in its `file`:** it may be uncommitted in another worktree or branch, so ask the user whether to write it here too or leave it out.
   - **You can't tell which should stand**, such as when the change looks unfinished or breaks another decision: publish a new question about it, without `send`, that depends on the decision in doubt and says what the repo does now.
4. Open the page and give the user its address:

   ```bash
   node <this skill's folder>/board.mjs open <grilling>
   ```

A question whose `prototype` has the `state` `asked` waits for one that the other session didn't build: [have it built](#prototypes) from its `directions`, if it has any, and the thread. One that another session built changes like any other, from the `file` of its last version. One inside the real page has a `url` instead, and its code may be in another worktree: find which files hold it, for the [brief](#the-subagents-brief).

A thread where the last reply says that a [fact](#facts) is being looked up still waits for it, and so does the question it announces, if any. Have it looked up again.

Then [wait for a send](#4-wait-for-a-send) and go on from there. When nothing is open and nothing sent is left to handle, [propose finishing](#5-handle-the-send) too. What the user had prepared and not sent is still on the page, and what was said in each thread is in the record. A send the other session left half done comes with your first `wait`: handle it in view of what you found.

### A finished grilling

When the record has `finishing`, the user finished and the other session didn't get to it: compare the record with the repo, as step 2 says, without publishing anything, `open` the page and `wait`, which gives you that send to [finish](#6-finish).

When it has `finished`, the board takes nothing from you, and only the user opens the grilling again. Load `grilling` and read the record, skip the rest of the steps above, `open` the page, tell them that its "Go on with this grilling" button, in the language of the board, does it, and wait. If what they want is only what was decided, read it from the record and write it, with no need for the board.

The send with `reopen` lists in `reopens` the questions that finishing deferred, and opens only those. Compare the record with the repo now, as steps 2 and 3 say, and publish what you find in the same step as the `send`: rewrite the questions in `reopens` that no longer fit, and add the ones about what changed. Then go on as with any other.
