# Join: fork–join contract

Line: `fork(B) → {I1..Ik} → join(q) → trunk` — B base commit, Ii an idea lane on branch `draft/<slug>`, W(I) the set of targets it writes. See worktrees.md.
Line: join is serial (one candidate at a time, never octopus); merge uses `git merge --no-ff` (merge commit) — never rebase during join.
Line: dependency edges (producer→consumer) stay sequential; idea lanes are the antichain; build lanes stay file-disjoint; slots ≤ 4 concurrent worktrees.

# Outcome function

For candidate I popped from the queue against current trunk T:
- commute: W(I) ∩ W(T) = ∅ → merge is conflict-free; run trunk L0/L1 after the join.
- merge: W(I) ∩ W(T) ≠ ∅ → `git merge --no-ff`; conflict goes to Conflict recovery; success → run trunk L0/L1.
- select: two or more candidates compete for the same target → exactly ONE accepted by the rubric; the rest are rejected.
- reject: candidate failed L1, lost selection, conflicted twice, or the operator rejected it → discard; never merge.

Two hard rules: never merge two overlapping winners; never octopus.

# Join queue

1. Pop candidate (serial).
2. Candidate already passed its own L1 in its worktree.
3. Runner runs `git merge --no-ff <branch>` into trunk.
4. On conflict follow Conflict recovery.
5. On success run trunk gate (L0/L1); see verification.md.
6. Record outcome in ledger.
7. Next candidate.

# Selection rubric

- Each candidate gets its own single-envelope tester verdict plus diffstat (`git diff --stat`: insertions + deletions).
- Rank key, in order: (1) ACCEPTANCE fully PASS; (2) smallest diff (insertions+deletions); (3) operator tie-break via question gate.
- The tester returns a comparison table (candidate | ACCEPTANCE | diffstat | verdict) — never pairwise guesses.
- The winner merges; every loser is rejected/discarded.

# Conflict recovery

1. Runner runs the merge; on conflict, run `git diff --name-only --diff-filter=U` to list the conflicted paths, then immediately `git merge --abort` (trunk stays clean).
2. Orchestrator asks the operator ONE question gate: resolve in lane | reject candidate. Never auto-resolve.
3. resolve-in-lane: the candidate's implementer edits ONLY the conflicted paths inside its worktree, then re-runs L1; runner retries the join ONCE.
4. Second conflict, or operator reject → outcome reject.
5. This conflict question is NOT counted against the ≤ 3 clarification questions budget.

# Discard

- Loser/rejected: runner runs `git worktree remove <path>` (HITL-3, operator-approved; `--force` ONLY when the operator confirmed forced removal), then `git branch -D draft/<slug>`.
- Native `worktree_remove` was removed from the catalog; shell `git worktree remove` is the only path.

# Ledger

- File `mas-ledger.jsonl` at the repo root, append-only, one line per candidate.
- Schema: `{"idea":"<slug>","branch":"draft/<slug>","base":"<sha>","outcome":"commute|merge|select|reject","diffstat":{"ins":N,"del":N},"gate":"L0"|"L1"}`.
- Writer: the orchestrator. Never rewrite or truncate a line.
