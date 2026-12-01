# OpenCode is best effort, and its release test cases are optional

The skills are developed and used in Claude Code. The release test also ran every case of the loop with OpenCode as the coordinator or the workers, and a release got no tag until those passed. On 0.12.0 none could run, since the skills were written for OpenCode 1 and the test machine had OpenCode 2 (#96, #101). On 0.13.0 they ran on the only OpenCode model at hand, a local `qwen3.8`, and failed on its speed: 35 minutes to the coordinator's first command, and a fix worker still working after 30 minutes (#107). A model that does the work costs a subscription on top of the Anthropic one, for a harness nobody uses the skills in.

So OpenCode 2 is best effort. The skills keep what they have for it: the `npx skills add` install, `@` mentions, the `opencode2` agent id and its provenance check. The release test marks the OpenCode cases optional (1.2, `shadowed-tdd`, 3.2, 3.3, 3.4) and runs them when a capable model is at hand. Their result is written down, and a failure the skills or `run.sh` caused gets an issue, but none holds the tag. Case 3.1, the `ask` run by hand, moves from `opencode2` workers to `claude`, so the `ask` flow stays covered by a required case.

## Considered options

- **Pay for a cloud model for the OpenCode cases.** It is what passed them on 0.4.4 (#30), but it is a second subscription for a harness the skills aren't used in.
- **Keep OpenCode required on a local model.** The models tried on 0.4.4 and 0.13.0 can't coordinate, so every release would fail on the model, not the skills.
- **Drop OpenCode.** The OpenCode code paths cost little to keep and work on a capable model; dropping them would lose users who bring their own model, for no saving.

## Consequences

An OpenCode regression can now ship: nothing in the release blocks on OpenCode, and only a run with a capable model, or a user's report, finds it. `docs/harnesses.md` says so with the status "Best effort". The OpenCode-only parts of `run.sh` and the docs stay maintained as before, and `report-test.sh` still checks the OpenCode event log offline. The mixed-harness run, Claude Code coordinating OpenCode workers, is now only in the optional 3.3.
