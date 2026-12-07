# An install gets a release, not `main`

The marketplace served the plugin from `"./"`, so a new Claude Code install cloned `main` as it was, and `npx skills add samfaina/agent-skills` did too. Every fix and feature merged since the last release reached new installs before any release test ran it, under the last release's version. On 0.13.0 the skills changed between the bump (`ed563b7`) and the tag (`1683200`), all as 0.13.0. Running the release test on the bump's branch before it merges protects installs that update, since an update needs a new version, but not new ones (#164).

So an install gets a release: a version whose release test passed and that carries the tag `v<version>`.

- The marketplace's plugin entry is `{"source": "github", "repo": "samfaina/agent-skills", "ref": "v<version>"}`. Claude Code takes the version from `plugin.json` at that tag, so moving `ref` to a new release's tag is what moves `claude plugin update` forward, and nothing merged to `main` reaches an install before that. `claude plugin update` pulls the marketplace from GitHub before it compares versions, so the update command stays one command. On Claude Code 2.1.337, an install from a local marketplace with `ref` `v0.4.4` got that tag's skills, not `main`'s; moving `ref` to `v0.13.0` and running `claude plugin update` moved it to 0.13.0; and the same command moved the `samfaina` marketplace's clone from `a1486d2` to `main`'s `0caad14`.
- A release tag never moves and is never deleted, and it is always `v` plus the `version` in `plugin.json` at the tagged commit, the bump's merge commit.
- `ref` moves in a PR of its own, `Release v<version>`, after the tag is pushed, never in the bump's PR.
- The version check reads the latest release from the marketplace on the default branch, as `ref` without its `v`, in one call.
- `npx skills add` names the tag too, `samfaina/agent-skills#v<version>`, in every install command in the docs, and the release PR moves them with `ref`. `testing/docs-test.sh` fails when one doesn't name the marketplace's tag.
- The release test installs the bump's branch through `testing/release-install.sh`, which writes its skills to a local marketplace that serves them from its own folder, since the worktree's marketplace now serves the tag on GitHub.

## Considered options

- **Pin a `sha` instead of a tag.** A sha can't move, but a diff that changes it says nothing to a reviewer, and it can drift from the tag it was meant to be. A tag that never moves gives the same guarantee and reads as the version it is.
- **Move `ref` in the bump's PR.** One PR fewer, but between the merge and the tag's push the marketplace names a tag that doesn't exist, and new installs fail. If the tag never comes, it stays broken.
- **Read `plugin.json` at the marketplace's `ref` for the version check.** It is what Claude Code computes, but it takes a second call. Since the tag is always `v` plus that version, the `ref` alone gives the same answer.
- **Read the newest tag for the version check.** A tag is pushed before the release PR merges, so for a while the newest tag isn't what an install gets.
- **Leave `npx skills add` on `main`.** It needs no change at each release, but it would keep handing out the untested work this decision is about. `npx skills update` stays on the tag it installed from, so a pinned copy updates only when its user runs the install command again; the docs say so.

## Consequences

A release now ends with two merges, the bump's and the release PR. Installs, updates and the version check name the new release only once the second merges. Work on `main` waits for the next release to reach anyone. A copy from `npx skills add` doesn't move forward with `npx skills update`, and its version check stays unknown ([ADR 0008](0008-opencode-is-best-effort.md)), so nothing tells its user a release is out.
