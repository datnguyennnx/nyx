# Principles

Three principles shape every mas pull: process, compression, minimalism.

## Process

- Test-first and proof: R3 in `~/.config/opencode/skills/mas/references/decomposition.md`; R2 in `~/.config/opencode/skills/mas/references/verification.md`.
- Systematic over ad-hoc: follow the process, not a hunch. Follow the Kahn lanes and the slice's ACCEPTANCE. Do not improvise scope, files, or order.
- Evidence over claims: cite the command, output, or `file:line` that supports the statement. An unverified claim is not evidence, so never report one as done.

## Compression

- Keep artifacts and prose terse. Say the thing once and stop.
- Never ADD words to sound terse. Padding for style is still padding.
- Keep numbers and units exact. Write 5 KB, 200 ms, and 30 s, and do not round or rename them.
- Never drop negation words. “no”, “not”, and “never” carry the rule, so keep them.
- Cut filler, not meaning. Keep the article, the verb, and the measurable result.
- Prefer the shortest sentence that keeps every requirement. Brevity never removes a requirement.

## Minimalism

- Climb the YAGNI ladder before you write code. Ask, in order:
  1. Do you need it at all?
  2. Does it already exist?
  3. Does the stdlib cover it?
  4. Does the platform cover it?
  5. Does an installed dependency cover it?
  6. Can one line do it?
  7. Only then, write the minimum code.
- Fix the root cause, not the symptom. Grep every caller, then fix the shared function once instead of patching each call site.
- Keep the safety carve-outs. Input validation, error handling, security, and accessibility are NOT cut.
- Do not build speculative generality. Add the case when the case exists.

## Deterministic rules (R4)

Deterministic rules live in scripts or repo config, not prose. Analyzer rules are written as “run the repo's analyzers”, not restated. The changed-set and diff budget are enforced by `~/.config/opencode/scripts/check-slices.mjs --changed`; that script is the home of the budget.

## Scope and cleanup

- Every lane declares `AUTHORIZED_SCOPE`: the files it may touch and what each change may do. Work outside it requires ask-to-continue. Never widen scope silently, and never edit a file outside TARGET_FILES.
- Delete in this order before review: dead code, placeholders, dev and test scaffolding, duplication, comment hygiene. Do not mix cleanup into feature work.
