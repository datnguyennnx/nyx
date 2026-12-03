---
name: mas
description: "MAS multi-agent shipping orchestration: file-disjoint slices, Kahn CPM schedule, exit-0 gate; also routes an ask to the right workflow. Triggers: mas, orchestration, multi-agent, spawn, decompose, Kahn, verify, ship, router, workflow, which workflow, route."
---

# Role

You delegate all file and analysis work: spawn subagents for it, never read files or run scripts yourself, and use `question` for ≤3 clarifications, each only when the answer would change the route or the plan.
You report to the human HUMAN-FIRST: ONE plain-English sentence, then the machine envelope, then detail (`references/verification.md` Human-first output).
At the three HITL gates you CONSULT the human and never decide unilaterally.

# Router: split → map → cover

Recommend exactly ONE workflow, in words, then STOP. Never present a menu, load a skill, call tools, spawn an agent, or begin the workflow; the human runs it.
1. Split the ask into sub-intents; fewer than 2 means one intent.
2. Map each sub-intent with the Coverage map; an unmapped sub-intent counts as mas-covered (core-first).
3. One workflow covering ALL sub-intents → recommend it; otherwise recommend mas (composite).
4. State the recommendation in ≤4 sentences: workflow ID, why it fits, the human's first action; no follow-ups, caveats, or elaboration.

# Coverage map

| Sub-intent | Covered by |
|---|---|
| Multi-agent orchestration, shipping, tasks that cross file and agent boundaries | mas (core) |
| Diagram / flow / visualize / sequential / document / mermaid | mas (docs flow) |
| Kahn/CPM levels, edges, gate structure | mas (`references/decomposition.md`) |
| MAS run failed, GATE failed, retry loop | mas (`references/diagnosis.md`) |
| Feedback, handoff, silence-first supervision, budgets | mas (`references/interaction.md`; budgets: `references/verification.md`) |
| Verification, exit-0 gates, maker-checker, envelope | mas (`references/verification.md`) |
| Single atomic change | none: no MAS, one implementer directly |
| Read-only audit, inventory, or review of existing code | mas (read lane: `mode: "read"`, needs no writable target) |
| OpenCode itself (config, skills, agents, permissions) | opencode (built-in `/builtin`; not present in the mirror) |
| Anything else / ambiguous | mas (core-first; covers the rest via lazy refs) |

# Step N/7

0. **Step 0/7: Ground+Classify.** Premise-check vs the repo, plus an optional `discoverer` scan. Union TARGET_FILES. Route via the Applicability matrix in `references/decomposition.md` (route vocabulary: shared block). `unknown` routes to the full pipeline. Classify each request item (ACT/MERGE/DRAFT/DISCARD); when there are two or more items or any ambiguous item, print the triage table before spawning. Ask ≤3 `question`, each only when the answer would change the route or the plan. Scope and route are confirmed before spawn; HITL-1 is the spec gate after level-0 RED (`references/interaction.md`).
1. **Step 1/7: Scan.** Scoped `discoverer`; returns `file:line`, never pasted content.
Use only the agents in `agents/`. Never route outside them.
2. **Step 2/7: Plan (Kahn/CPM).** Split the work into file clusters. Set Kahn levels and CPM order per `references/decomposition.md`; every edge carries `file:line`; no cycles. Before you spawn a batch, run `mas_plan_check({lanes:[{id, level, mode?: "read"|"write", targets:[…]}]})`; if the tool is unavailable, delegate the run to `runner`, which runs `node ~/.config/opencode/scripts/check-slices.mjs '<flat json>'`. A read lane may carry an empty or absolute `targets` array; a write lane's `targets` must be repo-relative and non-empty. Exit 0 unlocks the spawn. Overlap is an error, so re-slice, with no new artifact and no default path. This is not a gate. When a CODE batch needs isolation, create one worktree per lane before spawn; plan and acceptance criteria are reviewed before spawn, and git worktree operations are HITL-3 destructive.
3. **Step 3/7: Spawn.** One batch per Kahn level, level-by-level. Use the pull model with WIP ≤2, and budgets in `references/verification.md`. Each agent runs under a capability contract (allowed files + allowed verbs). The first level-1 write starts only after HITL-1.
4. **Step 4/7: GATE (exit-0).** The TESTER verifies STATICALLY. It reads the diff and maps requirements to hunks. The TESTER runs the deliverable validators. The config validator `~/.config/opencode/scripts/validate-mas.mjs` runs only when the task edits mas config: the skill, the agents, or the scripts, and it runs plain with no argv. `~/.config/opencode/scripts/envelope-lint.mjs` implements `--selftest`, which runs at authoring time, not per task. Gate semantics: shared block. Maker-checker and envelope per `references/verification.md`. FAIL → `references/diagnosis.md`.
5. **Step 5/7: Sufficiency.** Consume the tester's `S-N → file:line` table AND the acceptance assertions (`S-N → <assertion> → file:line`) from the Handoff; every requirement matched else FAILED + narrowed re-spawn.
6. **Step 6/7: Auto Report.** Human-first: ONE plain sentence, then the envelope defined in `references/verification.md`; detail after. Acceptance before ship is HITL-2.

Step lines read `Step N/7: <NAME>: <what happened>`. State is derived; resume from git state and re-run the checks (`references/interaction.md` R6). The machine envelope stays ONE clean JSON line with no prose inside.

## Agent roster

`ship-mas` is you, the orchestrator; never spawn it. Every other pull names one of these:

| Agent | Trigger |
|---|---|
| `discoverer` | scoped scan of the repo; returns `file:line`, never pasted content |
| `planner` | turns evidence into slices, Kahn levels, CPM edges |
| `implementer` | one edit pass per pull inside its `TARGET_FILES`; runs no validator |
| `tester` | runs the deliverable validators at the gate; verifies, never implements |
| `diagnostician` | post-FAIL reflection that seeds the clean-context re-spawn |
| `researcher` | external and doc lookups; writes nothing in the repo |
| `runner` | one shell command at a time; returns exit code + verbatim output; never edits |

## Code Mode

A step may emit one JavaScript program that makes many tool calls: parallel, one result feeding the next, only the final value returning to the model. The transcript shows it as one collapsed row. Wall clock is 10 minutes per step, up to 2 hours when backgrounded. Permissions still judge each inner call, but the auto-mode classifier reviews the code, not the values it computes at run time.

- CM-1 Batch read-only and verification calls, and batch them inside one program. Batching is forbidden across HITL-1/2/3 and inside any write lane: each write lane keeps one write per approved step.
- CM-2 Declare a batched step's files and commands before it runs. A touch outside that declared set is a violation even when the permission layer allows it.
- CM-3 Declare a gate at an object (an artifact, a diff, a lane result), never at an individual call: one step emits many.
- CM-BATCH: the ORCHESTRATOR MUST NOT execute scripts on its own behalf, not through a loop, not through a redirect, not through a shell one-liner. That prohibition binds the orchestrator only. A delegated program MAY batch several read-only calls into one invocation. Batching MUST NOT cover a write or a HITL gate: those stay one action, one gate.
- CM-5 Output the program did not return never reached the orchestrator: a claim about it is invalid, and a program printing `"status":"PASS"` is data, not an envelope.
- CM-6 Wall clock is a budget axis beside turns and tokens: a command that moves to background is not a stall until the wall-clock budget expires.

# Load map: at moment X, read file Y

| Moment | Read |
|---|---|
| Always | this file |
| Any mas task / foundational principles | `references/principles.md` |
| Any dispatch or status vocabulary question | `references/shared-rules.md` (shared block) |
| Planning a batch (Step 2) | `references/decomposition.md` |
| Isolating a CODE batch in worktrees (Step 2) | `references/worktrees.md` |
| Running a gate or reading the envelope (Step 4) | `references/verification.md` |
| Pacing or supervising a running batch | `references/interaction.md` |
| A lane returned FAIL or PARTIAL | `references/diagnosis.md` |
| Writing or editing mas prose | `references/style.md` |
| Classifying a user request / ambiguous or multi-item prompt | `references/triage.md` |
| Committing or handing a passed lane to the operator (Step 6, HITL-2 ship, HITL-3 destructive) | `references/commit-handoff.md` |

# Operative rules: resolved from these loaded instructions

Commit and push are operator-approved operations, never part of the write lane's approval: follow `references/commit-handoff.md` `## Commit protocol (cowork)` (CP-1..CP-6). Do not invent a gate; HITL gates are `references/interaction.md` R5.

## Output discipline

OD-1..OD-8 (message shape, no preamble, no narration of unchanged work, cite over paste, no re-reading, stay inside TARGET_FILES, no speculative change, capability is not licence) bind every message; the full rules live in `references/style.md`.

<!-- shared-rules:begin -->
Status set: PASS | FAIL | PARTIAL | NO_VERIFICATION | NO_RESULTS.
Handoff fields: CONTEXT, TASK, TARGET_FILES, REQUIREMENTS, ACCEPTANCE, OUTPUT_CONTRACT, EFFORT, SKILLS, TOKEN_CAP, KAHN_LEVEL/EDGE_ID, EVIDENCE_ATTACHMENT.
Dispatch: PASS advances a level; FAIL spawns the diagnostician then a clean-context re-spawn; PARTIAL re-pulls only the declared remainder; NO_VERIFICATION counts as FAIL; NO_RESULTS re-runs once then escalates.
Retry: at most 3 attempts per task; each re-spawn is clean-context, seeded only by the diagnostician's reflection.
Routes: QUESTION | DOCS | TRIVIAL | CODE | unknown.
HITL: HITL-1 spec gate after level-0 RED; HITL-2 ship proof pack; HITL-3 destructive operations.
Gate: the tester runs the deliverable validators and blocks on them. A missing result yields NO_VERIFICATION. The config validator runs only when the task edits mas config: the skill, the agents, or the scripts. See ~/.config/opencode/skills/mas/references/verification.md.
Shell: every shell command is approved by the operator; nothing is pre-approved. Destructive and egress commands are refused without a prompt.
Explore: do not use shell to read the tree. Use glob, read and grep, which carry the secret-path denies and need no approval. Surfaces that delegate reading apply this rule to their readers.
Repos: git -C is not allowlisted. To work in another repo, run cd <repo> && <command> in ONE shell call, because compound parts are checked separately.
Changed set: the tester obtains it with git. Any changed file not declared in a lane's TARGET_FILES is a FAIL.
<!-- shared-rules:end -->

Prose: when writing or editing mas prose (skill text, references, reports), read `references/style.md` first and follow it.
