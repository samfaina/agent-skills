---
name: grill-board
description: Grill the user about an idea on the board, a local page where they answer each round of questions by picking an option or writing their own answer.
argument-hint: "<idea>"
disable-model-invocation: true
---

# Grill board

Run this skill only when the user invoked it by name. If you reached it any other way, stop and tell the user to run `grill-board` themselves.

The **board** is a local page where a grilling takes place. Matt Pocock's `grilling` says what to ask and when; this skill changes only where: you publish each round on the board, the user answers there, and each **send**, the answers they hand you at once, wakes you up. Only a send decides a question, and only the page sends: everything you do on the board goes through `board.mjs`.

Whatever the user wrote after the skill name is the idea to grill them about. With nothing, ask for it and wait.

## 1. Check what it needs

- **Matt's skills:** `grilling` and `prototype` are among the skills you can load, under those names or as `mattpocock-skills:grilling` and `mattpocock-skills:prototype`. If either is missing, say which and how to install them, then stop. In Claude Code, `/plugin marketplace add mattpocock/skills` and then `/plugin install mattpocock-skills@mattpocock`, each sent as its own message; in any other harness, `npx skills add mattpocock/skills`.
- **Node:** `node --version` gives 22 or later. Otherwise, say that the board needs it and offer to run the grilling in the terminal instead. If the user accepts, load `grilling` and follow it alone, without the rest of this skill.

## 2. Prepare the first round

Load `grilling` and follow it, with the board in place of its format for a round. Find the facts the first round needs, then map the design tree: the frontier is the first round, and the decisions you already see behind it are **foreseen questions**, which the board lists apart with what each one waits for.

Write everything on the board in the language of the user's prompt, or in the one they ask for.

## 3. Start the board

`board.mjs` is in this skill's own folder, the one that holds this file. Run every command from the folder the user is working in, and keep that folder clean: the board saves the grilling in the user's home. Each command that reads JSON takes it on stdin, from a quoted heredoc, or from a file outside the repo whose path goes as the last argument.

```bash
node <this skill's folder>/board.mjs start <<'EOF'
{
  "title": "Returns in the shop",
  "language": "en",
  "questions": [
    {
      "id": "refund-moment",
      "title": "When is the money returned?",
      "body": "Between the drop-off and the inspection, four to nine days go by.",
      "options": [
        { "key": "A", "title": "When the warehouse inspects the parcel", "detail": "You never pay for something that arrived broken." },
        { "key": "B", "title": "When the carrier scans the parcel", "detail": "There is proof of shipping, and the customer is paid the same day." }
      ],
      "recommended": "B"
    },
    { "id": "lost-parcel", "title": "Who claims a lost parcel?", "dependsOn": ["refund-moment"] }
  ]
}
EOF
```

- `title` names the grilling in a few words.
- `language` is a language tag. The page's own texts ship in English and Spanish. For any other language, add `"texts"`: every key of `texts/en.json`, in this skill's folder, translated, with the parts between braces as they are.
- `dependsOn` lists the questions whose answers this one needs. A question opens as soon as all of them are decided, so one that depends on nothing opens now.
- `options` and `recommended` are required when a question opens; a foreseen one can wait for them. The user can always answer in their own words, so "something else" is never an option.
- The text is shown as it is, with its line breaks and without Markdown.

It opens the page in the browser and prints the grilling's name and its address. Give the user the address in one line, in case the browser didn't open, then wait for a send.

## 4. Wait for a send

```bash
node <this skill's folder>/board.mjs wait <grilling>
```

It ends when there is a send, and prints it.

- **Claude Code:** run it in the background, then end your turn. It wakes you when the user sends, with nothing typed in the terminal. Keep one waiting at a time: if the user writes in the terminal meanwhile, answer them and leave it running.
- **Any other harness:** run it in the foreground with the seconds your shell allows as a last argument, such as `wait <grilling> 100`. `null` means no send yet: run it again.

## 5. Handle the send

The send gives its id, each question with its answer, and in `opens` the foreseen questions that open once you have handled it. Work out the new frontier as `grilling` says, look up the facts it needs, and publish it all at once:

```bash
node <this skill's folder>/board.mjs publish <grilling> <<'EOF'
{ "send": "s1", "questions": [], "drop": [] }
EOF
```

- `send` says this send is handled. Its questions are then decided, and the ones that waited only for them open as the next round.
- `questions` adds the ones nobody foresaw, and rewrites a foreseen one when it repeats its `id`: what you leave out stays as it was. Give every question in `opens` its final wording and its options here, in view of the answers.
- `drop` lists the ids of foreseen questions the answers made pointless.
- An answer in the user's own words may leave something unsettled, or ask you something. Reply or ask what is missing in a new question that depends on it.

A question the user was already asked stays as it is, and unanswered ones stay open. Without `send`, `publish` adds questions at any time, such as when a fact you were looking for arrives. If a command is refused, it says why and changes nothing: fix the JSON and run it again.

Then wait for the next send, as in step 4. Repeat until nothing is open or foreseen.

## 6. Close

Run `node <this skill's folder>/board.mjs show <grilling>` to read every question again, and write each decision with its reason in the terminal. Ask the user there to confirm that this is the shared understanding, as `grilling` does, and change nothing in the repo until they do.
