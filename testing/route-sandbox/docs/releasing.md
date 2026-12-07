# Releasing

Each release has a ticket titled `Release <version>`, opened when the release is planned. The maintainer does it by hand: bump `version` in `package.json`, move the `Unreleased` section of `CHANGELOG.md` under the version, tag `v<version>` and publish to npm.

A release ships the tickets its milestone holds. Give the ticket a milestone, or `Blocked by:` links to the tickets it ships, once its scope is decided.
