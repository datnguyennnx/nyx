# Worktrees

Worktrees isolate files only: one lane's working tree. Runtime stays shared (ports, databases, caches, fixtures), and opencode has no native sandbox for shell or toolchains. Two kinds of lanes:

- BUILD lanes: dependency-ordered and file-disjoint; a same file in two BUILD lanes means sequence, not isolate.
- IDEA lanes: fork(B) → {I1..Ik} in parallel; a same file in two IDEA lanes is allowed parallel (they converge at join).
- Dependency (producer→consumer) is never parallel, for either kind.

## Native surface

Code Mode is ON (`execute *` is allowed); the native tools and the Code Mode names below are both available.

| Tool | Code Mode name | Behavior |
|---|---|---|
| `opencode_worktree_create` | `opencode.worktree_create` | Takes only `{name}`. Creates a worktree; actual dir from `worktree_list`. Not permission-gated. |
| `opencode_worktree_list` | `opencode.worktree_list` | Lists worktrees. Not permission-gated. |
| `opencode_session_move` | `opencode.session.move` | Moves a session and its subagents at a step boundary; asks `external_directory` when it leaves the project. |

Rules:

- Take the actual path from `worktree_list`; never assume a path.
- Native create takes no directory/from/branch args; there is no new-branch-name field, no `lock` field, and no merge or apply-back tool. To name a branch, use the runner (`git switch -c`).
- Config `worktree.directory` is `.worktrees`. A relative value resolves against the canonical checkout, so `.worktrees/` can be gitignored.
- `experimental.subagent_depth` is set to 1 explicitly.

## Lifecycle

1. Gitignore `.worktrees/` first.
2. Create/remove/merge actions are performed by the runner (operator-approved HITL-3); the orchestrator cannot shell. Native create and list are not permission-gated (policy still requires approval); there is no native remove tool — the runner removes worktrees via shell `git worktree remove`.
3. Create one worktree per lane with `opencode_worktree_create({name})` before spawn. Never copy secrets.
4. Read the actual path from `worktree_list`. Require a GREEN baseline test before you spawn.
5. After join, remove rejected lanes with runner shell `git worktree remove <path>` (`--force` only when the operator confirmed forced removal; HITL-3, operator-approved), then `git branch -D draft/<slug>`.

`worktree_list` is the live board of work in flight. Report status as `path branch state`. Never narrate git operations. Spell out anything irreversible or destructive in full.

## Branch and base

- Start from `origin/main`, or the current trunk; fork base B = trunk.
- One lane equals one worktree equals one branch. Never run two lanes on one branch.
- If the created tree is on a shared branch, STOP and create the lane branch via a runner shell step (`git switch -c`) before any write.
- BUILD branch name `<kind>/<id>-<slug>`. `kind` is one of `feat`, `fix`, `chore`, `docs`, `test`. `id` is the lane id, for example `X-3` or `S-W6`. `slug` is at most five kebab words. Example: `feat/X-3-config-rewrite`.
- IDEA branch name `draft/<slug>` with a unique slug per idea. `draft/` may WIN selection and merge.
- A follow-up fix to the same lane after a gate failure appends `-changes` (or `-r2`) to the same branch stem: `feat/X-3-config-rewrite-changes`.
- Traceability chain: worktree path (from `worktree_list`) to branch to lane id to gate evidence (`S-N -> file:line`) to commit. Any change must trace back to one lane id.

## Fork–join lifecycle

Fork–join is for IDEA lanes; BUILD lanes stay dependency-ordered and file-disjoint. Dependency (producer→consumer) is always sequential.

1. Pick base B = trunk.
2. Fork(B) → {I1..Ik} IDEA lanes in parallel: `opencode_worktree_create({name})` per idea. Native create takes only `{name}`; no directory/from/branch args exist in the live catalog. Take the actual dir from `opencode_worktree_list`.
3. Each lane gets branch `draft/<slug>`. If native create landed it on another branch, the runner runs `git switch -c draft/<slug>` (orchestrator cannot shell).
4. `opencode_session_move` moves the session into the worktree.
5. Lanes run; overlapping targets are ALLOWED (same file converges at join).
6. Join queue is serial (see Merge queue). Outcomes: commute / merge / select / reject.

IDEA lanes form an antichain, bounded by the ≤4-slot semaphore (see Scheduler).

## Runtime isolation (the failures)

A worktree does not isolate runtime. Ports, databases, caches, and fixtures stay shared. Never parallelize dependent interfaces; serialize lanes that share runtime state. Give each lane its own slot (0–3 for the default 4 slots):

- PORT = base + 100 * slot.
- DB name suffix `_l<slot>`.
- Cache dirs per worktree, for example `TURBO_CACHE_DIR`.
- Fixtures per lane.
- Install dependencies inside the worktree. Never symlink or copy `node_modules`.
- Never weaken the lockfile. Lockfile drift causes a merge failure, and a lockfile change is operator-owned.
- Kill dev servers before the gate.

## Merge queue

Runner performs `git merge` (merge commit, not rebase) one candidate at a time; the orchestrator cannot shell. Never octopus.

- Serial join queue: one candidate at a time onto the current trunk. `draft/` may be selected and merged.
- BUILD lanes merge in dependency (Kahn) order; before join the L1 gate in the lane is PASS.
- Outcomes: `commute` (disjoint candidates both land), `merge` (accepted candidate merged), `select` (overlapping candidates, one winner), `reject` (dropped, not merged).
- Selection rubric: ACCEPTANCE fully PASS, then smallest diff; tie → operator.
- Never merge two overlapping candidates; overlapping ideas are resolved by select.
- Conflict → reject back to the lane (operator may resolve).
- After every accepted join run the trunk gate (L0/L1).
- Rejected → runner shell `git worktree remove <path>` (HITL-3, operator-approved; `--force` only when operator confirmed) + branch delete.
- Record idea id / branch / outcome in the ledger.
- Post-merge failure: bisect to the offending merge and revert or drop that branch. Never fix forward silently.

## Sandbox

Shell has no sandbox: "shell runs with the host user's filesystem, process, and network authority". Code Mode VM only isolates JavaScript.

Option: the `lang_ts`/`lang_rust`/`lang_go` plugin tools (permission `lang`) run TS/Rust/Go toolchains in a `--network none` container with no host env. Native shell still has no sandbox; the whole-server container remains the other option.

The only isolation recipe is to run the whole opencode server inside the official container image `ghcr.io/anomalyco/opencode:<version>`, with only the repo mounted at `/workspace` and no host secrets. Without that, shell runs with host authority: python/perl refused by shell deny; node prompts, while cargo is routed via the `lang_rust` container. `plugins/mas-guard.js` scrubs env secrets before every shell command.

## Scheduler

Kahn levels are the frontier. Inside one level, order by critical path, heaviest first (longest processing time). Gate concurrency with a hard semaphore on worktree slots. Slots are the scarce resource, not CPU count.

Slots: ≤4 concurrent worktrees by default (semaphore); BUILD lanes keep their dependency order; IDEA lanes form an antichain.

## Conflict graph

Applies to BUILD lanes. Build a graph from each lane write-set: add an edge on a shared write, and an edge on a write paired with a read. Compute connected components. Parallelize ONLY across components. When one component must fan out, assign bipartite (Hungarian or Hopcroft-Karp) or partition k-way (METIS). IDEA lanes are exempt: overlapping targets are allowed and converge at join.

## Best-of-K

Best-of-K is fork–join for high-uncertainty tasks. The tester is the verifier. Select by the rubric (ACCEPTANCE fully PASS, then smallest diff, tie → operator), not full pairwise. `draft/` may win selection and merge.

## Rollback

Discarding the branch is the rollback primitive; it is cheap. Retry under a per-lane cap, then re-insert the lane into the frontier. Reserve compensation for effects that escaped the worktree.
