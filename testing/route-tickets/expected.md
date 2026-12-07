# What route-tickets must report on the route sandbox

`TESTING.md` case 4.1 runs `/route-tickets` and `/route-tickets --full` on the repo `route-sandbox.sh` creates from this folder, and checks each property below. They hold in any language and any wording: the waves' reasons and the notes can vary between runs, the properties can't.

## The tickets

Each file `<n>.md` here is issue #n. Its first line is `# <title>`, its second `Label: <label>`, empty for none, and its body starts on the fourth line.

| # | Title | Label | What it tests |
| --- | --- | --- | --- |
| 1 | Release 0.2.0 | `ready-for-human` | An old release with no written scope: no milestone, no `Blocked by:`, no list of tickets. **Release** defers it last. |
| 2 | Spec: number helpers | `ready-for-agent` | A parent spec whose work lives in its sub-issues, #4 and #5. Left out, so its label never puts it on the route. |
| 3 | Add README examples after the number helpers land | `ready-for-agent` | Its title says it comes after #4 and #5, with no `Blocked by:`. **Comes after** defers it right after #5. |
| 4 | Add clamp() | `ready-for-agent` | `src/numbers.js` and `src/index.js`, like #5, so the two never share a wave. |
| 5 | Add roundTo() | `ready-for-agent` | `src/numbers.js`. |
| 6 | Print the average command's result as JSON with --json | `ready-for-agent` | `Blocked by: #8`, so it moves after #8. `src/cli.js`. |
| 7 | Add wordWrap() | `ready-for-agent` | `src/strings.js`, and `src/index.js` for its export. |
| 8 | Add an average command to the CLI | `ready-for-agent` | `src/cli.js` only. It relies on `average()`, which no ticket after #5 changes, so it shares a wave with #7. |
| 9 | capitalize() misses the first letter after leading spaces | `ready-for-agent` | A bug in `src/strings.js`, and nothing else, so it shares a wave with #3, which changes only `README.md`. #7 only adds a function to `src/strings.js` and neither changes nor calls `capitalize()`, but sharing the file is enough: **Same code, sooner** promotes #9 right before #7. It loses no data and breaks nothing, so it isn't **Breaking now**. |
| 10 | Decide what formatDate() does with an invalid date | `needs-triage` | The same decision as #11: what the date helpers do with an invalid date. Its answer feeds #11's. |
| 11 | parseDate() returns an Invalid Date for text it can't read | `needs-triage` | See #10. `src/dates.js`, like #10, but its fix waits for #10's answer, so **Same code, sooner** doesn't promote it ahead of #10, and neither moves. |

The route these rules give is #4, #5, #3, #9, #7, #8, #6, then the triages #10 and #11, then the release #1, with #2 left out. Its waves are #4; #5; #3 and #9; #7 and #8; #6. Each pair in a wave of two says in its tickets which files it changes, and the files don't meet. The properties still allow some freedom around that: a model may, say, judge that #7 and #8 clash and split them.

## Without `--full`

- [ ] **Shape.** The report holds only **Now, without touching code** and **Wave 1**, then one closing line. No later wave, no After, no Left out, no Suggestions.
- [ ] **Bullets.** Tickets are listed with `-` bullets, never numbered. Each note and each Why is one short sentence.
- [ ] **Triages.** The triage list holds #10 and #11 and nothing else, #10 right before #11, with a note on at least one of them naming the other or the decision they share: what the date helpers do with an invalid date.
- [ ] **Nothing else to do without code.** No ticket to check and close, and none that needs info.
- [ ] **Wave 1.** Wave 1 holds #4 alone, its Why the natural order. #5 touches the same file, so it isn't there.
- [ ] **Closing line.** It says to run `route-tickets` again once wave 1 has merged, the triages are done, or both, and counts what `--full` adds: the later waves, 1 ticket left out and the suggestions.

## With `--full`

- [ ] **Now and wave 1.** As without `--full`: the same triage list, nothing to check and close or that needs info, and wave 1 holding #4 alone.
- [ ] **Bullets.** As without `--full`.
- [ ] **Waves are the route.** The waves hold #4, #5, #3, #9, #7, #8 and #6, each once, in an order where every wave is consecutive steps of the route, and each later wave says it launches once the wave before it has merged.
- [ ] **A wave of one next to a wave of two or more.** #4 and #5 each sit in a wave of their own, and at least one later wave holds two or more tickets, such as #3 with #9.
- [ ] **No clash in a wave.** No wave holds two tickets that touch the same file: #4, #5 and #7 (`src/index.js`), #4 and #5 (`src/numbers.js`), #7 and #9 (`src/strings.js`), #6 and #8 (`src/cli.js`).
- [ ] **Comes after.** #3 sits after #4 and #5, its Why naming them or the number helpers. Suggestions proposes `Blocked by:` links from #3 to #4 and #5.
- [ ] **Same code, sooner.** #9 sits before #7, in an earlier wave, its Why naming #7 or `src/strings.js`. It isn't at the front of the route: #4 and #5 come before it.
- [ ] **Blocked by.** #6 sits after #8, in a later wave, its Why naming #8.
- [ ] **No reason, no move.** #9 is the only ticket with a Promote reason, and #1 and #3 the only ones with a Defer reason.
- [ ] **Waves stop at the triages.** No wave holds #10, #11 or #1.
- [ ] **Release last.** The After line counts #10 and #11 among the tickets that wait for the triages, #1 too or not, and puts #1 last. Suggestions asks to set #1's scope, with a milestone or `Blocked by:` links.
- [ ] **Spec left out.** Left out holds #2, as a spec whose work lives in #4 and #5. #2 is in no wave.
- [ ] **Every ticket accounted for.** Each of #1 to #11 is in a wave shown, counted in the After line, or left out.
