# Little's law

Cap WIP ≤2. Single-implementer fallback: ~/.config/opencode/skills/mas/SKILL.md. Readers fan out only when no P-BLOCKING or P-WRITE task exists.

Load dependency: this file is consumed with `~/.config/opencode/skills/mas/references/verification.md` (budgets and caps), `~/.config/opencode/skills/mas/references/decomposition.md` (bounds), and `~/.config/opencode/skills/mas/references/diagnosis.md` (failure patterns); it defines no retry numbers of its own.

# Backpressure

Keep one flow: EDIT→BUILD→LINT→REPORT before the next pull. Never open a pull while a gate is unresolved. Gate commands and blocking statuses are in `~/.config/opencode/skills/mas/references/verification.md` Gate + Retry budget.

# Work-stealing

Idle agents steal from loaded queues. Keep batches balanced, and keep same-level tasks disjoint.

# Supervision

Silence-first: speak on Step N/7 boundaries only — batch stop, escalation, handoff. Steer in ≤3 sentences. A declared HITL gate is a legal turn boundary.

# State

R6: State is derived, never stored. Resume from git state and by re-running checks.

# Human gates

R5: Three human gates. HITL-1 spec gate, after level-0 RED: requirements, test file:line, RED output, HUMAN-CHECK list. HITL-2 ship: the proof pack. HITL-3 destructive operations. A first gate failure is not a gate: diagnostician, then clean re-spawn. Retry exhaustion ends as a FAIL Auto Report.

# Risk classes and escalation

Classify every capability into exactly one class. The classes are `read` (observing), `write` (mutating a file), and `execute` (running a command or reaching the network).

**TWO-OF-THREE**: a persona MAY hold at most two of {read of private data, untrusted input, egress (fetch, webfetch, websearch, or shell with network)}. A reader that also holds egress MUST be split into two personas.

When a capability's class is not obvious, escalate to the operator. Never guess downward. Deny any capability you cannot classify rather than assume it safe.

# Feedback to re-entry

Feedback → re-entry is the ONLY statement of each rule:

- **approach change**: redesign, re-spawn.
- **implementation redo**: re-spawn affected files.
- **verification add**: add check.
- **scope/feature add**: re-decompose.
- **decision override**: re-decompose corrected.

# Loop guardrails (cap + autocycle)

Budget, oscillation, re-spawn seeding, and retry cap are in `~/.config/opencode/skills/mas/references/verification.md` Retry budget + Loop budget; that file owns the numbers. Bounds are in `~/.config/opencode/skills/mas/references/decomposition.md` Breadth rule. Autocycle is in `~/.config/opencode/skills/mas/references/diagnosis.md` Failure patterns.

**STALL-BUDGET**: a stall that outlives the wall-clock budget is FAILED. A command that moves to the background (opencode v2.3.1 no longer kills on timeout) is NOT a stall until that budget expires. Never stall on a bare question. Ask a clarifying question only when the answer would change the route or the plan. Otherwise proceed. A named artifact absent from a scan is a scope question, not a license to reinterpret. Surface it before proceeding.

Confirm-when-unsure: if information is insufficient, spawn a scoped discoverer or researcher, and never guess. If you weaken a gate, restore the baseline, then re-spawn per `~/.config/opencode/skills/mas/references/verification.md` Retry budget and `~/.config/opencode/skills/mas/references/diagnosis.md` Failure patterns.

# Context discipline

Keep a session log plus per-delegate summaries. Compact ONLY at step boundaries, never mid-derivation. Emit a pressure warning before eviction.

The session log is append-only. Never re-summarize a summary.

Prefer focused re-contextualization over full-history or raw dumps. Strip distractors. Early wrong turns persist, so handoffs stay minimal and targeted.

# Contested artifacts

The contested-artifact cross-check, its ship-blocker rule, and its one bounded round are in `~/.config/opencode/skills/mas/references/verification.md`.
