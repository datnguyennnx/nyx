# nyx

MAS orchestrator for opencode. Model inherits runtime default; 8 custom agent defs: primary `ship-mas` + 7 subagents (discoverer, researcher, planner, implementer, tester, diagnostician, runner). Context-window preservation via file-disjoint Kahn/CPM scheduling, fork–join idea lanes, and an exit-0 gate.

## Quick Start

```bash
git clone https://github.com/datnguyennnx/nyx && cd nyx
./bootstrap.sh install
```

Syncs `opencode/` → `~/.config/opencode` and `.agent/` → `~/.agents/skills/`. Re-run after any update. One-direction only: this repo is the single source of truth; never sync global back to repo. `default_agent: "ship-mas"`; the `mas` skill auto-invokes (`metadata.opencode/autoinvoke: true`), so every session loads `~/.config/opencode/skills/mas/SKILL.md`.

## Workflow

```
User → ship-mas: Step 0/7 — Ground+Classify
  │ Step 1/7 — Scan (structure + evidence: discoverer → file:line)
  │ Step 2/7 — Plan (BUILD: Kahn levels + CPM, P-WRITE serial · IDEA: fork(B) → {I1..Ik})
  │ Step 3/7 — Spawn (BUILD WIP ≤2 · IDEA parallel, slots ≤4 worktrees)
  │ Step 4/7 — GATE ladder (tester: L0 ≤60s → L1 ≤3min → L2 ≤5min ship; k=1 default)
  │ Step 5/7 — Sufficiency (acceptance assertions + S-N/file:line)
  │ JOIN queue (serial): commute / merge / select / reject → mas-ledger.jsonl
  │ Step 6/7 — Auto Report
  │ Roster: ship-mas + discoverer, researcher, planner, implementer, tester, diagnostician, runner
  │ HITL gates: HITL-1 spec gate (after level-0 RED) · HITL-2 ship proof pack
  │   · HITL-3 destructive operations; join conflict = operator question gate
  │ Delegate if parallelizable / context gap / verify cheaper; else inline
  │ FAIL → diagnostician → clean-context re-spawn (max 3 attempts) → escalate
  │ Backpressure: oscillation / hesitation / budget RED → don't finalize
  │ Context: after compaction re-load skills; when tight delegate; when degraded re-read mode
  └─ a declared HITL gate is a legal pause point, not a failure
```

## Math Models

*Each model states the invariant its mechanism enforces.*

- **Well-founded decomposition** [1] — a task graph is schedulable if and only if acyclic; a cycle halts instead of emitting.

$$
\text{schedulable}(G) \iff \text{acyclic}(G), \qquad \text{cyclic}(G) \Rightarrow \text{halt}
$$

- **Level disjointness** [2] — writers in one level claim disjoint files, so concurrent writes cannot collide.

$$
\forall L, \forall a,b \in L : a \ne b \Rightarrow \text{write}(a) \cap \text{write}(b) = \varnothing
$$

- **Critical-path bound** [3] — makespan is at least the longest dependency chain; positive slack marks what may slip.

$$
T \ge \max_{p \in \Pi} \sum_{t \in p} d(t), \qquad \text{slack}(t) > 0 \Rightarrow t \text{ may slip}
$$

- **WIP cap** [4] — BUILD caps in-flight work at two and Little's Law bounds latency; IDEA lanes use a four-slot worktree semaphore.

$$
L = \lambda W, \qquad W_{\text{BUILD}} \le 2 \;\Rightarrow\; L \le 2\lambda, \qquad S_{\text{IDEA}} \le 4
$$

- **Fork–join** — write-set intersection chooses commute vs merge; selection is lexicographic by full PASS then smallest diffstat (operator breaks ties); a conflicting join retries at most once.

$$
\begin{aligned}
\text{outcome}(I,T) &= \begin{cases}\text{commute}, & W(I)\cap W(T)=\varnothing\\ \text{merge}, & \text{otherwise}\end{cases}\\
I \succ J &\iff (P_I, -d_I) >_{\text{lex}} (P_J, -d_J), \qquad \text{tie}\Rightarrow\text{operator}\\
r_{\text{join}} &\le 1, \qquad \text{second conflict}\Rightarrow\text{reject}
\end{aligned}
$$

- **Gate conjunction** [5] — ship requires every blocking predicate; one failure blocks.

$$
\text{ship} \iff \bigwedge_{i} P_i, \qquad \neg P_k \Rightarrow \neg \text{ship}
$$

- **Maker-checker independence** [6] — an independent verifier makes false accept the product of two error rates, far below either alone.

$$
P(\text{false accept}) = \epsilon_{maker} \cdot \epsilon_{checker} \ll \min(\epsilon_{maker}, \epsilon_{checker})
$$

- **Clean-context re-spawn** [7] — inherited context accumulates error linearly in the attempt index; a clean restart does not.

$$
e_n^{inh} \le n\epsilon \qquad \text{versus} \qquad e_n^{clean} = \epsilon
$$

- **Bounded retry** [8] — a finite attempt cap terminates the failure feedback edge instead of looping.

$$
n \le N_{max} < \infty \Rightarrow \text{the failure edge terminates}
$$

- **Sufficiency** [9] — the gate passes if and only if every declared assertion is matched; partial coverage fails.

$$
\text{gate} \iff \forall a \in A_{decl} : \text{match}(a), \qquad A_{matched} \subset A_{decl} \Rightarrow \neg \text{gate}
$$

- **Budget** [10] — total spend is bounded by the sum of per-spawn token caps.

$$
\text{spend} \le \sum_{i=1}^{n} \text{cap}_i
$$

## References

1. [Kahn (1962)](https://doi.org/10.1145/368996.369025) — topological order.
2. [Cognition (2025)](https://cognition.com/blog/dont-build-multi-agents) — single-threaded writers.
3. [Kelley & Walker (1959)](https://doi.org/10.1145/1460299.1460318) — critical path.
4. [Little (1961)](https://doi.org/10.1287/opre.9.3.383) — Little's Law.
5. [Jimenez et al. (2023)](https://arxiv.org/abs/2310.06770) — execution-grounded grading.
6. [McAleese et al. (2024)](https://arxiv.org/abs/2407.00215) — independent critic.
7. [Anthropic (2026)](https://www.anthropic.com/engineering/harness-design-long-running-apps) — context resets, structured handoff.
8. [LangChain (2025)](https://www.langchain.com/blog/fault-tolerance-in-langgraph) — bounded retry, recursion limit.
9. [Setlur et al. (2024)](https://arxiv.org/abs/2410.08146) — step-level process verification.
10. [Anthropic (2025)](https://www.anthropic.com/engineering/multi-agent-research-system) — effort scaled to task complexity.
