---
name: finish-milestone
description: Close a Readback milestone (or a coherent feature) properly - verify, update the handoff and scope docs, and propose the commit. Use when the work of a milestone in docs/HANDOFF.md looks complete.
---

# Finishing a milestone

1. **Verify**: run the `build-and-verify` skill. All unit tests, type check and (if touched) installer tests green.
2. **Coverage**: new pure logic in `src/app/` or `src/datalink/` has Vitest tests; no real secrets anywhere
   (`git diff` and grep for anything that looks like a logon code or API key).
3. **Docs**:
   - `docs/HANDOFF.md`: update the milestone table, "Last commit at handoff", the list of things not yet checked in
     the sim, and the open protocol questions (remove the ones confirmed).
   - `docs/SCOPE.md`: mark the milestone with ✅ and note what still needs the sim.
   - `efb/README.md` / `installer/README.md` if the build or layout changed.
4. **Sim checklist**: use the `sim-test` skill to give the maintainer what to try.
5. **Commit** (only when the maintainer agrees): message in English like the history (`git log`), summary line
   `Milestone N: <what>`, blank line, bullets. Do not commit `dist/`, `build/`, `efb/Packages/`, `efb/sdk/`.
6. Report to the maintainer in Spanish: what was done, what was verified, what needs the sim, next milestone.
