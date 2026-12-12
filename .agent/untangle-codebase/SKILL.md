---
name: untangle-codebase
description: Untangle and standardize a whole codebase, in any language or stack, in one pass: remove stubs, orphaned code, needless defensive code and other AI slop, break cycles, give every piece of data one owner, and replace checks that can never fail. Use when the user wants a deep structural refactor, consolidation of duplicated or inconsistent code, removal of special cases and workarounds, detection of unfinished or unused code, safely deleting dead weight, turning past bug fixes into property tests, finding and checking implicit invariants, a data-correctness pass, or a codebase that is "easier for agents to work in".
disable-model-invocation: true
argument-hint: "[optional path, area or concern to focus on]"
---

Start a thorough refactor of this codebase and complete it to the end. Treat this as a goal, not a task list.

"Codebase" means everything that is changed by hand and shipped or run: application code, scripts, build and CI files, infrastructure definitions, schemas and migrations, config, container files. The same questions apply to all of it.

Aim for three outcomes, each with its own proof of success:

- Delete everything that can be shown unnecessary, and show that nothing broke.
- Guard every bug ever fixed with a check that fails when that bug returns.
- Turn every implicit invariant into something explicit, proved, or shown false by a counterexample.

## The one idea

Every refactor decision comes from one question:

> **Should these two pieces change together?**

- If yes, they must live together or visibly point at each other.
- If no, nothing may tie them.
- Everything depends on what changes less than itself.

Code is easy to change when a typical change lands in one place and nothing else breaks silently. A **special case** (a branch for one value, a retry, a swallowed error, a parameter for one caller) is a symptom: a requirement the design never accounted for. Don't patch special cases one by one. Collect them, find what they have in common, and redesign so they stop being special.

Three tests apply the question:

- **Change test.** Pick a likely change and list every place you would edit. Several places for one idea is a hidden link. Unrelated places edited for one idea is a needless link.
- **Silence test.** If one of two linked pieces changes and the other doesn't, does something fail loudly, or does the system quietly do the wrong thing? Where a link must exist, make breaking it loud.
- **Reason test.** Name each piece's reason to change in a few words. Two reasons in one piece: split it. The same reason in two pieces: join them or make the link visible.

Two pieces that look alike but change for different reasons should stay separate; merging them creates a needless link. Unify only when you can state the shared reason to change in one sentence.

## The four criteria

The one idea says where code should live. Four criteria say whether the result is correct. Three describe the system. The fourth says whether any evidence about the system can be trusted.

| Criterion | Meaning in a codebase | The question |
| --- | --- | --- |
| **Liveness** | Something good eventually happens: every operation reaches an outcome, and every part of the system contributes to one. | Is every piece reached, and does every wait, loop, retry and state have a way to finish? |
| **Deadlock freedom** | No cycle of waiting: nothing needs something that, directly or through others, needs it first. | Is every "needs before" graph acyclic: imports, startup, calls, resources, deploys? |
| **Linearizability** | Each operation appears to take effect at one instant, and every observer agrees on the order. For data: one fact has one owner, and nobody sees it half-changed. | For each fact, who decides it, and can anyone read a stale, partial or conflicting version? |
| **Vacuous truth** | A claim that holds only because its premise never occurs, so it proves nothing. | Could this test, guard, validator, type, comment or "success" ever have been false? |

Vacuous truth is the meta-criterion: a check that can't fail gives false confidence about the other three. AI slop is mostly vacuous truth with good formatting: it has the form of a solution and nothing behind it.

None of these needs a particular language to check. Each reduces to a graph or a sabotage question:

- **Liveness** is reachability: start from the roots (what legitimately starts execution or is used from outside) and follow references. What is never reached never happens. For flows, ask whether every loop, wait and retry has a progress measure and a defined end.
- **Deadlock freedom** is cycle detection in each graph of "needs before".
- **Linearizability** is an ownership map: for each fact, list who writes it, who reads it and where copies live.
- **Vacuous truth** is sabotage: break the thing on purpose and see whether anything notices. Also check that every "for all" ranges over something that can be non-empty.

## Ground rules

- **Frozen surfaces.** By default, behavior and everything outside the repo depends on stays the same: public interfaces, command-line surface, wire and file formats, schemas and persisted data, event and topic names, config keys used by deployments, log and metric names used by dashboards and alerts. If the right fix needs one to change, don't change it silently: log it as "needs a decision", or add a shim with a removal condition if the user allowed it.
- **Don't edit what is regenerated or owned elsewhere:** generated files (fix the generator), vendored or third-party code, lockfiles (except for removed dependencies), recorded fixtures, applied migrations.
- **Unknown stays unknown.** If a fix needs a requirement you can't find in code, tests, docs or history, don't invent one. Log it as "needs a decision". A plausible guess is how slop is made.
- **Evidence over taste.** Every problem on the list must name what breaks when something changes. If you can't write that sentence, drop it. Formatting and naming preferences are not problems unless the same job is done several ways.
- **Safety net.** Work on a dedicated branch from a clean working tree (if it is not clean, ask). One commit per cluster. Never rewrite shared history or force-push. Without version control, copy a snapshot first.
- **Focus argument.** If the user passed an area or concern, start there and follow dependencies outward as far as the fixes need. Report findings outside that area; don't fix them.
- **Idioms.** Express each fix in the idiom of the stack in front of you. Don't import patterns from elsewhere.

## 1. Ask first

Ask once, in one message, and skip anything the user already answered. Offer the optional additions below, plus these questions: is the scope the whole repo or the focus area, and are there frozen surfaces beyond the defaults? Do only the chosen additions.

| Addition | What it does |
| --- | --- |
| **Comments** | Remove comments that only restate the code. |
| **Tests** | Remove tests that wouldn't catch a real bug, and fix the ones that fail without one. |
| **Agent notes** | Record the chosen standards, the verify commands and a short map of where things live in the repo's existing agent or contributor file. |
| **Invariants** | For each implicit invariant found, prove it within stated bounds or produce a counterexample. |

Vacuous guards, validators and health checks in the product code are always in scope. Vacuous tests are always found and logged; they are only edited if Tests was chosen. Deleting unreachable code and collecting the invariant inventory (3.7) are always in scope; proving or refuting invariants is done only if Invariants was chosen.

If no one can answer (non-interactive run), use the defaults: no additions, default frozen surfaces, whole repo. State this at the top of the decision log.

## 2. Prepare (before changing anything)

- **Detect the stack:** how the project is built, run, tested and checked. Read the contributor docs first; they often name these commands.
- **Skeleton:** script a view of the codebase with bodies stripped (signatures, types, exports) so the whole thing fits in context.
- **Roots:** write down what legitimately starts execution or is consumed from outside: entry points, registered handlers, routes, jobs and schedules, the public surface external consumers use, anything named in config or deploy files, scripts people run by hand. Reachability is measured from here: a missed root makes live code look dead, and a spurious root hides dead code.
- **Reference graph:** what references what, from the roots. Include dynamic edges: references by name string, config, naming convention, registration, reflection. Rerun it throughout.
- **Wait-for graphs:** one per kind of "needs before": imports, initialization and startup order, synchronous call chains, lock and resource acquisition order, service start order, build and deploy order, event emit-then-handle chains.
- **Data ownership map:** list the important facts (entities, config, derived quantities, caches) with who writes each, who reads it, and where copies live.
- **Change history:** use version control as evidence, not just structure. Files that change often are volatile; files nobody touched in a year are stable. Pairs of files that often change in the same commit but share no reference are hidden links. Change frequency times number of dependents is the hotspot score; start where it is highest. Commit messages and dates are also the best evidence of intent for the retention test in Section 3. If history is shallow or missing, say so and rely on structure.
- **Bug history:** every past bug fix records an invariant the code once violated. Mine fix commits, linked issues and incident notes for the areas you will restructure (for all areas if Tests was chosen). For each fix, state the violated invariant in one sentence and check that something would have failed before the fix. Prefer a property (a statement that must hold for every generated input of a kind) over a single example, since the bug was one instance of a class. Confirm each check by reintroducing the bug, or reverting the fix, in a scratch copy and seeing it fail; one that stays green was vacuous. Count how many generated cases actually met the property's precondition: if it is zero, the property proves nothing. These checks become the strongest part of the baseline. If history has no usable fix commits, say so.
- **Baseline:** record how to verify behavior (existing tests, build, type or lint checks, a few real command or request outputs). Run it twice to find flaky tests, and note what already fails, so later failures are attributable.
- **Trust check on the baseline:** the baseline is itself evidence, so apply vacuous truth to it. In each area you will restructure, break one behavior on purpose (reintroducing a past bug from the bug history is the strongest version). If the baseline stays green, it proves nothing there: add characterization tests that pin current behavior first. If the baseline can't run here (missing services or secrets), say so, and compensate with tighter characterization tests at the seams and smaller clusters.
- **Decision log:** keep one working file (e.g. `refactor-log.md`, kept out of commits) with scope, frozen surfaces, baseline results, problem list and fixes. Re-read it after any context compaction. Do not create other documents.
- **Subagents:** for a codebase too big to hold in context, give each subagent one module and have it return only `file:line | criterion | one-line why`. Merge and dedupe yourself. Machines find, you judge. Without subagents, sweep module by module and write findings to the log after each, so a lost context costs nothing.
- **Size budget:** for a very large codebase, work in rounds by hotspot score. Each round ends verified and committed. Don't leave a cluster half-done.
- **Tooling:** use whatever the stack offers: compiler and analyzer output, linters, language servers, dependency and call-graph tools, duplicate detectors, syntax-aware search, plain text search. If nothing fits, write a rough script; a script that finds candidates is enough, because you judge the results. Check every candidate with text search before acting on it.

## 3. List every problem (no edits yet)

Walk the codebase, area by area, through the five lenses below. The lines under "Look for" are concrete signals, not an exhaustive list: keep going until a sweep turns up nothing new.

### 3.1 Structure: the one question

**Hidden links: pieces that must change together, but nothing shows it**

- **Copies of logic or values.** Look for: the same literal (address, timeout, status string, magic number) in several places; parallel branch chains on the same discriminant; two lists of the same things (routes, actions, permissions, fields, flags); duplicated validation on both sides of a boundary; types or schemas redefined by hand; docs restating what the code already defines; a note saying "keep in sync with X". Copies of *data* are covered in 3.4.
- **Hand-maintained boundaries.** Look for: an interface and its clients, a schema and its models, producers and consumers of the same event, config keys and the code that reads them, each written separately with nothing generating or checking one from the other.
- **Same job done N ways.** Look for: several styles of error handling, fetching, logging, config reading, serialization, naming, time handling, ID generation, wiring, concurrency, or test setup. Each unstandardized way is a hidden link: someone fixing one forgets the others. Pick one standard per concern (prefer the dominant or most stable per history), migrate the rest, and note it in the log.
- **Hidden shared state.** Look for: module-level mutable state, singletons, globals, ambient config read deep inside functions, files, caches, tables or queues that one part writes and another reads, event names as bare strings, a flag set by one part to change another's behavior. Writers and readers are examined in 3.4.
- **Links by name only.** Look for: identifiers built from strings, registration by side effect or load order, discovery by an unwritten naming convention, reflection. Search and compilers can't see these, so renaming one end breaks the other silently.
- **Layout that hides the change.** Look for: one feature scattered across folders grouped by kind; related code far apart; a new feature needing edits in 5+ places; entry points a newcomer can't find. Group by feature or domain, colocate tests and types.
- **Order and convention callers must "just know".** Look for: "call `init` before X", "always call `track`", "must be inside a transaction", a function only safe after another ran, handlers or deploy steps that each repeat the same boilerplate. Make the right way the only way: encode it in a type, a single entry point, or middleware.

**Needless links: pieces tied together that change for different reasons**

- **Callers depending on internals.** Look for: deep reaches into another module's files; chains through objects; callers knowing a storage format, a table shape or a vendor's response shape; exports that exist for one outsider. Fix: a small interface that hides the internals.
- **Stable code depending on volatile code.** Look for: domain logic referencing a framework, storage layer, SDK, UI or vendor client; core types owned by a feature module. Fix: invert the dependency so the volatile side implements an interface the stable side owns.
- **Logic tied to its environment.** Look for: rules that read the clock, randomness, files, network, process environment or a database directly; tests of pure logic that need a real service. Fix: pass these in at the edge.
- **Callers' vocabulary leaking into general code.** Look for: a general function with a parameter, flag or branch only one workflow understands; boolean parameters; options bags that grow per caller. Fix: move the caller-specific part to the caller, or split the function.
- **Shallow modules.** Look for: an interface nearly as complex as its implementation; many tiny units that must be read together to understand one thing. Fix: merge, so a simple interface hides real work.
- **God modules.** Look for: units everything depends on, `utils`/`common`/`helpers` dumping grounds, files that change in almost every commit, files too large to read at once that mix reasons to change. Split by reason to change, not by kind.

**Surplus: pieces with no reason of their own to change**

- **Pass-through layers:** units that only forward calls. Remove the layer.
- **Speculative generality:** an abstraction with one implementation that will never have a second, config for things that never vary, extension points nothing extends, unused parameters.

### 3.2 Liveness: stubs, orphans, flows that never finish

Question: is every piece reached, and does every flow finish?

**Stubs.** A stub is a definition whose body does not realize its contract. The contract is its name, signature, documentation, and what its callers rely on. Detect the gap between contract and body:

- the output does not depend on the inputs; constant, empty or default returns;
- the body only logs, throws "not implemented", or does nothing;
- it reports success with no effect (the name says save, send, sync, validate, notify; the body does none of it);
- parameters are never read;
- literal sample data (example names, addresses, identifiers, round numbers) in non-test code;
- placeholder text or markers of incompleteness in the body or around it;
- the right shape (types, plausible names) with a hollow middle, or a fallback that silently substitutes made-up data for the real thing.

A stub on a live path is the worst case: the system reports success while the outcome never happens.

**Orphans.** Compute reachability from the roots. Candidates: definitions, files, exports, dependencies, config keys, flags, routes, CI steps, env vars, tables and columns with no inbound reference; things imported or declared but never used; things used but not declared. Before calling anything dead, check the dynamic edges (name strings, config, convention, reflection, external consumers, ops references such as schedules and dashboards).

**Retention test.** Every surviving thing needs a reason to exist: either it is reachable from a root, or a retention reason is recorded: an external consumer, a documented extension point, a compatibility obligation with an end date, an audit or legal need, or scheduled upcoming use with an owner. Evidence of intent: history (a commit that states a purpose, how recently it was touched), tests that assert its behavior, docs and issues that mention it. No reason found means it goes; version control keeps it.

| Reachable? | Body real? | Intent known? | Disposition |
| --- | --- | --- | --- |
| yes | yes | n/a | keep |
| yes | no (stub) | n/a | live stub: implement it if the requirement is known, otherwise make it fail loudly and log "needs a decision" |
| no | no (stub) | no | delete |
| no | yes | no | delete |
| no | either | yes | keep, and record the reason, owner and end date at the site or in the log |

**Reachable but never observed.** Reachability over-approximates: a path can be reachable and still never run. Look for features, routes, options, flags, branches and whole modules that tests, coverage data, logs, metrics or traffic never exercise; code kept for environments, clients or versions that no longer exist; two implementations of one job where only one is used in practice. Unobserved is weaker evidence than unreachable, so ask what window the evidence covers: a rare path (recovery, year-end, regulatory) looks unobserved but may be intended. Apply the retention test, and mark thin evidence as risk in the log.

**Flows that never finish.** Look for: loops, waits or retries with no exit and no defined failure outcome; queues filled faster than they drain, or never drained; states with no way out; started things (workers, subscriptions, handles, timers) with no stop path; error paths that leave work half-done and never retried or reported; flags permanently on or off; scheduled work with no trigger; progress that depends on a fixed delay.

### 3.3 Deadlock freedom: cycles of waiting

Question: does anything need something that needs it first?

Look for a cycle in every graph from Section 2: imports, initialization order, synchronous call chains, resource and lock acquisition, service start order, build and deploy order, migration order, event chains where handling an event re-triggers its emitter. Also look for:

- hold-and-wait: calling out to unknown code while holding a resource;
- the same resources acquired in different orders by different paths;
- two parts each waiting for the other to be ready first;
- ordering enforced by a fixed delay instead of a readiness signal;
- a wait with no timeout and no failure path (also a liveness problem).

Any cycle means two pieces that can't be understood, started or changed apart.

### 3.4 Linearizability: one owner per fact, correct data

Question: for each fact in the ownership map, who decides it, who can observe it, and in what order?

- **One owner.** Look for: a fact stored in two places with no rule for which wins; derived values stored and updated by hand; caches with no named owner of invalidation; the same entity in two stores with no reconciliation.
- **Atomicity.** Look for: multi-step updates across records or stores that can be seen half-done; check-then-act and read-modify-write with no arbitration; two writers with no agreed order; side effects performed before the commit they depend on.
- **Idempotence.** Look for: operations that are retried or delivered twice with no identity key or dedupe, so a repeat changes the result.
- **Order and time.** Look for: reliance on arrival order, wall-clock time or non-monotonic IDs; mixed time zones or units; precision-losing representations for exact quantities such as money.
- **Illegal states representable.** Look for: flags that must never both be set; a status that must agree with other fields but nothing enforces it; lifecycles with unreachable or inescapable states.
- **Boundaries.** Look for: external data trusted without validation at the edge; half-validated data flowing inward; missing constraints where data persists (uniqueness, references, ranges, nullability, encoding); totals that should equal the sum of their parts but are never checked.
- **Unknown disguised as a value.** Look for: defaults standing in for missing or failed data (zero, empty, the current time) so that "unknown" is read as a real answer; hard-coded samples on production paths.

Persisted data and schemas are frozen surfaces: a fix that changes them needs a migration plan and a decision, not a silent edit.

### 3.5 Vacuous truth: checks that can't fail, and slop

Question: could this have ever been false?

**Vacuous checks.** Look for:

- tests that loop over a collection that is never filled, or assert inside a branch that never runs;
- assertions on a mock's own return value, on constants, or with the expected value computed by the code under test;
- tests that pass against a stub, snapshots of everything, tests with no assertions;
- guards for states the types or earlier checks already rule out;
- validators and parsers that accept every input;
- health checks that don't contact what they claim to check;
- error handling that discards the error and reports success;
- escapes from the type or safety system, and suppression directives, that make a check pass by switching it off;
- skipped or disabled checks;
- a quantifier over a domain that is provably empty.

**Slop.** Slop is output with the form of a solution and no substance: it passes the superficial checks (reads well, builds, looks reviewed) while no requirement stands behind it and no observation could show it wrong. Test every suspect with two questions: *what requirement does this serve?* and *what observation would show it wrong?* If neither can be answered, it is slop. Look for:

- stubs and placeholders presented as finished work;
- tautological tests and comments or docs that restate the code, or describe behavior the code does not have;
- fabricated references: calls to things never wired, config keys nothing reads, documented options that aren't implemented;
- invented data: sample values, constants and enumerations with no source of truth;
- "just in case" code: fallbacks, retries, absence checks and conversions for situations that cannot occur, error swallowing that looks robust;
- speculative abstraction and options nobody uses;
- near-duplicates that differ by accident, each written without seeing the others, and neighboring files with different conventions for the same job;
- names that promise more than the body delivers, or are so generic they hide what the thing is;
- scaffolding left behind: demo code, template leftovers, unused scripts;
- logs and messages that narrate instead of informing.

### 3.6 Special cases (collect separately)

Search for each class and log every hit:

- a branch on one specific value, identity, tenant or environment;
- markers of incompleteness or temporariness in comments or names (to-do, workaround, temporary, for now, legacy, compatibility);
- fixed delays, timeouts and retries;
- error handling that discards the error or only logs it;
- escapes from the type or safety system, and suppression directives;
- skipped or disabled tests;
- parameters added for one caller, and feature-specific branches inside shared code;
- defensive checks for states the types already forbid;
- shims for versions, formats or clients no longer supported;
- tuned magic numbers with an explanation next to them.

Then ask of each: what requirement does this reveal? Groups of special cases that share a cause usually point at one missing concept.

### 3.7 Implicit invariants (collect)

An implicit invariant is something that must always hold, that the code relies on, and that nothing states or checks. Every lens above surfaces them; collect them in one inventory. Sources:

- comments and names saying must, always, never, only, before, after, unique, sorted, non-empty;
- defensive checks and assertions, and the special cases from 3.6: each guards an invariant someone once saw break;
- conventions callers must "just know" (3.1) and ordering assumptions;
- past bug fixes (see Bug history in Section 2);
- schema constraints, state machines and their legal transitions, units and ranges, conservation laws (totals equal their parts);
- concurrency assumptions: who may hold what, in what order, what may run at the same time;
- round trips: what is encoded decodes to the same value.

Record each as the precise statement (for all X, P), where it is assumed (`path:line`), what enforces it today (nothing, a comment, a check, a type, a constraint) and its status. Making invariants explicit goes through the ladder in Section 4 step 5. Proving them is optional (see Invariants in Section 5).

### Record format

Write each problem as `path:line`, a criterion tag (`structure`, `liveness`, `deadlock`, `linearizability` or `vacuous`) and one plain sentence about *what breaks when something changes*. See the example at the end.

## 4. Redesign from first principles

Imagine the system had known today's requirements from the start. For the whole list at once:

1. Cluster problems that share a cause. The best fix usually solves several and looks nothing like any of them (a command list, a provider interface, one schema that generates the rest, a single owner for a fact).
2. For each cluster, state the missing concept in one line and which pieces change together under it.
3. Sanity-check every fix against the one question and the three tests. A fix that looks tidier but ties together things that change apart, or separates things that change together, is wrong.
4. Check every fix against the four criteria. After the fix, everything is still reached and every flow finishes; every wait-for graph is still acyclic; every fact still has one owner and no new intermediate state is visible; and every check it adds or keeps could fail. A fix that weakens a criterion is rejected.
5. Choose the lightest mechanism that makes breakage loud: one source with derived copies, then a shared type or interface, then a lint rule, architecture test or schema constraint. A "keep in sync" comment is the last resort. Implicit invariants from 3.7 go up the same ladder.
6. For each stub, choose one of three: implement it (only if the requirement is known), delete it along with the path that calls it, or make the absence explicit with a named failure at the point of use. A hollow success is worse than an honest failure. Never replace a stub with another plausible-looking stub.
7. Break each cycle by extracting the concept both sides need, inverting the dependency, or imposing one order. Replace delays with explicit readiness signals, and give every wait a bound and a defined failure.
8. Hold your own fixes to Section 3: no new pass-through layers, no abstraction with one implementation, no config for things that never vary. The exception is a boundary between stable and volatile code (a vendor, a framework, I/O), where one implementation is a real seam.
9. Rank the clusters by leverage (how often the area changes times how many places a change touches) against risk (blast radius, coverage, frozen surfaces). Do high-leverage, low-risk clusters first. Clusters that touch a frozen surface or need a product decision are listed, not done.
10. Write each fix above the problems it solves in the decision log, with its risk and status.

Do not fix special cases one by one. Do not start editing until the fixes cover the list.

## 5. Fix everything on the list

- **Order:** characterization tests first, then mechanical standardization, then structural moves, then deletion last, because earlier fixes make more code dead.
- Apply fixes cluster by cluster, one commit per cluster, running the baseline after each. Revert a cluster that changes behavior unintentionally; compare against the failures recorded in the baseline, not against green.
- **Sabotage check.** For every guard, validator, health check or test you add or keep, break its subject on purpose and confirm it fails. Restore it. A check you haven't seen fail is not yet a check.
- **Keep moves separate from changes.** Pure renames and moves go in their own commits, apart from commits that change behavior.
- **Delete orphans outright**, in one cluster. Don't comment them out, rename them, or park them in a "misc" place; version control is the archive.
- **Delete by experiment.** For each batch of deletions, delete, run the trusted baseline, and keep the deletion only if nothing changes. On a failure, bisect the batch to find the part that was live, restore it, and record its reason (and any missed root) in the log. Lines removed is an outcome to report, never a quota: don't delete to reach a number.
- **Finish each migration.** When moving many sites to a standard, move all of them in the same cluster. Don't leave two ways. If a frozen surface forces a shim, mark it in the code and the log with its removal condition.
- Prefer mechanical, scripted changes (syntax-aware rewrites, codemods, reviewed bulk edits) for migrating many sites, so every site changes the same way.
- Remove the special cases the redesign makes unnecessary. Keep the ones the system still genuinely needs, and make them explicit and located in one place.
- **Lock in the standards** so they don't drift back: a lint rule, an import restriction, a schema constraint or an architecture test where one is cheap, run in CI if there is CI.
- Don't hunt for bugs separately. Bugs fixed along the way by a structural change are fine; mention them in the log. Other bugs you notice go into the report with `file:line`; fixing them changes behavior and is a separate decision.
- No drive-by edits unrelated to a cluster.

### If the user chose Comments

- **Remove** comments that restate the implementation. They change only when the code does, so they have no reason of their own to exist, even when phrased as a "why".
- **Remove** comments that describe behavior the code doesn't have.
- **Keep** comments about something outside the code ("the proxy drops long-lived connections, so we poll"). They change when that external fact does, and the code can't show it.
- **Workaround comments** go when the redesign removes the problem behind them; if the problem remains, keep them.

### If the user chose Tests (do this next to last: tests are your safety net until then)

A test should fail on a regression, and only then.

- **Remove** tests that repeat the implementation (mirroring its logic or mocking everything it calls): they check one interpretation against itself.
- **Remove or repair** vacuous tests: no assertions, assertions on mocks or constants, loops over empty fixtures, assertions inside branches that never run, tests that pass against a stub. Where a test ranges over a collection, assert the collection is non-empty.
- **Rewrite** tests tied to internals (private functions, call counts, mock wiring) so they depend on behavior, which changes less.
- **Merge** duplicate tests of the same behavior in different places.
- **Fix** tests that fail without a real bug (flaky timing, order dependence, shared state, hard-coded dates).
- Confirm each kept test with the sabotage check.

### If the user chose Invariants (do this next to last, alongside Tests)

Take each invariant in the inventory to exactly one status:

- **enforced by construction:** a type, schema constraint or single entry point makes a violation impossible;
- **checked at a boundary:** a runtime check where the data or call enters, failing loudly;
- **property-checked:** covered by a property confirmed non-vacuous (see Bug history);
- **proved:** shown to hold in all cases within stated bounds;
- **counterexample:** an input, state or trace that violates it;
- **open:** could not be decided, with the reason.

Use the cheapest method that can settle each one:

1. **Try to break it first.** Generate inputs, fuzz, or enumerate exhaustively within a small bound. A counterexample is the fastest answer; shrink it to the smallest failing case.
2. **Prove what is small, core and high-stakes:** state machines, protocols between concurrent parts, arithmetic and conversion rules, encoders and parsers, conservation laws. Model the part abstractly and check every reachable state, or prove it with a solver or proof tool, using whatever the stack or a standalone tool offers.
3. **For concurrency, check the criteria on the model:** no reachable cycle of waiting, every operation completes, and every observed history is explainable by some order in which each operation took effect at one instant.

Be honest about strength. "No counterexample found within bounds" is not "proved": state the tool, the bounds and the assumptions. Don't prove what you can make impossible by construction; that is cheaper and stronger.

Proofs and checks can be vacuous too. Produce a witness that satisfies the hypotheses (a reachable state where the premise holds), and confirm the check fails when the conclusion is negated or a key assumption is removed.

A counterexample is a bug: put it in the report with the smallest failing input or trace, and don't change behavior silently. If the fix is structural and already inside a cluster, fix it and record it.

### If the user chose Agent notes (do this last)

Add or update a short section (about 40 lines at most) in the repo's existing agent or contributor file; create one only if none exists.

- Where things live: one line per area, and where to start for the most common changes.
- The standard way for each concern this refactor settled, with a pointer to the code that shows it.
- The exact commands to build, test and check.
- The frozen surfaces and why they're frozen.

Leave out what a directory listing or the code already shows, and anything a lint rule now enforces. Notes are a copy of the code, so each line must earn its place.

## 6. Check, and repeat until done

After each round, sweep again with fresh eyes: spawn subagents (one per area, or one per lens) that have not seen your reasoning. Without subagents, re-sweep with the log closed and only Section 3 open. Re-run the scripted checks and compare the counts with the start. New problems often appear because earlier fixes exposed them. Add them to the log and repeat steps 3 to 5.

Exit checks, one per criterion:

- **Liveness:** every unreachable thing is deleted or has a recorded retention reason; no stub is on a reachable path unless it fails loudly; every wait, loop and retry has a bound and a defined failure.
- **Deadlock freedom:** every wait-for graph from Section 2 is acyclic.
- **Linearizability:** every fact in the ownership map has one owner or a derivation; multi-step changes are atomic or compensated; retried operations are idempotent; unknown is never stored as a value.
- **Vacuous truth:** every guard, validator, health check and kept test in the touched areas fails when its subject is broken; no check ranges over a provably empty domain; no slop signal in 3.5 remains unexplained; every bug-derived property fails when its original bug is reintroduced.

**Replay change scenarios.** Take 3 to 5 real past changes from history (or likely ones: add a field, add a variant, change a timeout) and walk through what each would touch now versus before. The number of places should drop, and a missed place should fail loudly.

**Stop** when a full round finds nothing worth fixing. If rounds keep finding new clusters past the third, check each finding against "what breaks when something changes"; stop and list the remainder in the report instead of polishing indefinitely.

**Done** means all of these hold:

- The four exit checks above pass.
- Every deletion was made by experiment: the trusted baseline was unchanged afterwards.
- Every invariant in the inventory has a status, and every counterexample is in the report.
- As few special cases remain as possible; each remaining one is justified by a real requirement. The count is the best measure of progress.
- A typical change lands in one place, as the replay shows.
- Every dependency is reasonable: nothing depends on something more volatile than itself.
- Each concern has one standard way of being done, and cheap lock-ins enforce it.
- Fresh subagents find nothing left that is worth fixing.
- Intended behavior matches the baseline, apart from bugs the refactor fixed. Run the full baseline one last time and report anything that differs.

Anything not worth fixing (high risk, low payoff, needs a product decision) is listed in the final report with a reason, not silently skipped.

## 7. Final report

Keep it short and put it in the reply, not in a new file:

- One line per cluster: the concept it introduced and the problems it absorbed.
- Before and after counts: special cases, stubs (implemented, deleted, made explicit), orphans removed, cycles broken, facts given one owner, vacuous checks repaired, bug-derived properties added (each confirmed red against its bug), invariants by status, places touched by the replayed scenarios, lines deleted and lines of code.
- Bugs fixed along the way, counterexamples found (each with its smallest failing input or trace), and any difference from the baseline.
- What was not fixed and why, including every "needs a decision" and every frozen-surface change that needs an owner.
- The commit range, so the whole refactor can be reviewed or reverted.

## Decision log example

The log starts with a header, then the problems, then the fixes.

```md
# Refactor log
Scope: whole repo. Frozen: public API, database schema, topic names. Additions: none.
Baseline: full test run, 412 pass, 3 known flaky (listed). Trust check: red when order totals were broken on purpose, but green when the export job was broken: export is uncovered.
Bug history: 31 fix commits in scope, 24 turned into properties and confirmed red with the bug reintroduced, 7 no longer reproducible.
Standards chosen: errors as values; config read once in `config/`.
```

The problems:

```md
- `ui/logout_dialog:30` [deadlock] waits a fixed delay after closing and hopes the message input can take focus by then.
- `ui/settings_dialog:61` [structure] sets a global flag to stop the logout dialog it opens from sending focus to the message input.
- `checkout/submit:9` [structure] depends directly on `payments/stripe`.
- `refunds/refund:22` [structure] wraps every call in a branch on the provider name.
- `ui/toolbar:40`, `ui/menu:22`, `ui/palette:55`, `shortcuts/keymap:18` and `history/undo:30` [structure] each keep their own list of actions or a case per action, and the palette misses the newer ones.
- `reports/export:14` [liveness] returns a fixed sample table and logs a to-do; the nightly job calls it and reports success.
- `legacy/csv_import` [liveness] has no inbound references and no change in two years.
- `billing/` and `accounts/` [deadlock] import each other, and each needs the other initialized first.
- `orders/status` [linearizability] is stored in the order record, the search index and a cache, each updated by its own handler with no owner.
- `orders/ship:40` [linearizability] reads stock, checks it and writes the decrement as separate steps, so two orders can take the last item.
- `orders/ship_test:20` [vacuous] loops over fixtures that are never loaded and asserts inside the loop.
- `health/check:8` [vacuous] returns OK without contacting anything.
- `util/safe_get:5` [linearizability] wraps every lookup so that failure returns an empty default, and callers read empty as "not found".
```

Then with the fixes written above the problems they solve:

```md
- Make the general `Dialog` give focus back to whatever had it before it opened, so the delay and the flag can both go. (risk: low, done in a1b2c3d)
  - `ui/logout_dialog:30` [deadlock] waits a fixed delay after closing and hopes the message input can take focus by then.
  - `ui/settings_dialog:61` [structure] sets a global flag to stop the logout dialog it opens from sending focus to the message input.
- Define a `PaymentProvider` interface that both providers implement, so checkout and refunds no longer know which one they're using. (risk: medium, done in d4e5f6a)
  - `checkout/submit:9` [structure] depends directly on `payments/stripe`.
  - `refunds/refund:22` [structure] wraps every call in a branch on the provider name.
- Make every user action a command with a name, a handler and an undo, so the toolbar, menu, shortcuts, palette and undo history all run from one list. (risk: medium, done in 7a8b9c0)
  - `ui/toolbar:40`, `ui/menu:22`, `ui/palette:55`, `shortcuts/keymap:18` and `history/undo:30` [structure] each keep their own list of actions or a case per action, and the palette misses the newer ones.
- Make `reports/export` fail with a named "not implemented" error so the nightly job reports failure; the real data source isn't in code, tests, docs or history. (risk: low, done in 3c4d5e6, needs a decision)
  - `reports/export:14` [liveness] returns a fixed sample table and logs a to-do; the nightly job calls it and reports success.
- Delete the unreferenced importer; no retention reason found. (risk: low, done in 9f8e7d6)
  - `legacy/csv_import` [liveness] has no inbound references and no change in two years.
- Extract the identity concept both sides need into `identity/`, so `billing/` and `accounts/` both depend on it and not on each other. (risk: medium, done in 2b3c4d5)
  - `billing/` and `accounts/` [deadlock] import each other, and each needs the other initialized first.
- Make the order record the only owner of status and stock changes: the index and cache derive from its change events, and reserving stock is one atomic step. (risk: high, touches persisted data, needs a decision)
  - `orders/status` [linearizability] is stored in the order record, the search index and a cache, each updated by its own handler with no owner.
  - `orders/ship:40` [linearizability] reads stock, checks it and writes the decrement as separate steps, so two orders can take the last item.
- Make the checks able to fail: the health check probes its dependencies, and the shipping test asserts its fixtures are loaded. Both were confirmed red by breaking their subject. (risk: low, done in 6e7f8a9)
  - `orders/ship_test:20` [vacuous] loops over fixtures that are never loaded and asserts inside the loop.
  - `health/check:8` [vacuous] returns OK without contacting anything.
- Let lookups return "found", "not found" or "failed" as different results, so unknown is never stored or read as a value. (risk: medium, done in b0c1d2e)
  - `util/safe_get:5` [linearizability] wraps every lookup so that failure returns an empty default, and callers read empty as "not found".
```

Notice the pattern: the fix names a missing concept, and one fix absorbs problems of different kinds (a delay, a flag, copies, a missing convention, duplicate tests). A fix for a stub never invents the missing requirement; it either finds it, removes the path, or makes the gap loud. A fix that touches a frozen surface says so, and waits for a decision.