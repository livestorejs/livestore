# 0004 — Minimal Setup lint, generator check, and Compose Git

Date: 2026-12-28

## Question

A first-time-contributor acceptance pass on Minimal Setup reported that the
documented lint and generated-file checks looked Full-Setup-only, and that the
docs source check failed inside the Compose shell. Do format, type-aware lint,
and the generated-file freshness check work from Minimal Setup without another
tool layer, and what does the Compose shell need for the docs check?

## Method

- Ran `./scripts/bootstrap-minimal.sh` in a fresh worktree of `main` with
  Node v24.22.3, pnpm 12.17.0, and Bun 1.4.4, without Nix or devenv.
- Ran the exact binaries and flags of the Full Setup tasks
  `lint:check:format`, `lint:check:oxlint`, and `lint:check:genie` through
  `pnpm exec` and `bun`.
- Added the same three commands to the root Dockerfile oracle, ahead of any
  build step, and built it from a clean source copy. The sandbox egress policy
  blocks `deb.debian.org`, so the local build substituted the full
  `node:24-bookworm` base (which already ships Git and CA certificates) for the
  slim base plus `apt-get`; every other step was unchanged.
- Ran the docs source check in a container from that image with a fresh Git
  clone bind-mounted at `/workspace`, without `GITHUB_BRANCH_NAME`.
- Avoided deploy, publish, credentials, and external service writes.

## Result

| Capability | Result | Evidence |
| --- | --- | --- |
| oxfmt check (`packages tests scripts docs .github`) | PASS | Host 1.1s on 1,177 files; Docker 0.9s on 1,176 files |
| Type-aware oxlint (CI flags) | PASS | Host exit 0 in 8.3s; Docker 0 warnings, 0 errors, 1,034 files, 172 rules, 7.7s |
| `bun genie/generate.ts --check` | PASS | 90 generated files up to date; 1.4s host |
| Genie regeneration | WORKS, NOT ADMITTED | `bun genie/generate.ts` rewrote 0 of 90 files; LS.DEL.COMP.DEV-R04 keeps regeneration in Full Setup |
| madge circular-import check | PASS, NOT ADMITTED | Host 4.0s, no cycles; left with `lint:full` to keep this change to the `lint:check` trio |
| Nix format and dead-code lint | NOT ATTEMPTED | `nixfmt` and `deadnix` come from Nix |
| Docs check in Compose shell, no Git | FAIL | Acceptance pass: "Unable to determine the documentation branch" |
| Docs check in Compose shell, Git present | PASS | `GITHUB_BRANCH_NAME` unset; branch resolved from the mounted clone; 36 files, 0 errors, warnings, or hints |
| Docs check in a linked worktree mount | CONDITIONAL | The worktree's `.git` file points outside the mount; set `GITHUB_BRANCH_NAME` |

The expanded Docker oracle completed its single build-and-check step in 66.2s
on a warm image cache, including the stable core suite (21 files, 299 tests)
and a docs check with zero errors, warnings, or hints. These timings are
evidence, not performance requirements.

## Conclusion

Format, type-aware lint, and the generated-file freshness check are portable:
they use only lockfile-pinned binaries and Bun, so Minimal Setup can own them
and the Docker oracle can gate them. Regeneration stays a Full Setup
capability by contract, and the madge and Nix parts of `lint:full` stay there
too, so `devenv tasks run lint:full` remains the complete lint gate. The madge
check already runs from the Minimal Setup install and is a candidate for a
later admission.

The Compose shell needs the Git CLI to resolve the bind-mounted checkout's
branch for docs links; installing Git and CA certificates adds no Git history
to the image, whose build context still excludes `.git`.

## VRS Impact

This evidence admits the format, lint, and generated-file check rows into the
developer-environment spec's Minimal Setup capability table under
LS.DEL.COMP.DEV-R08, and records the image's Git CLI in the Docker mechanics.
It does not admit regeneration, the madge check, or Nix lint.
