#!/usr/bin/env node
// MAS slice-graph checker: flat JSON array of lanes {id, level, targets, mode?}.
// Same-level write/idea lanes must not share a target, except two idea lanes
// may overlap (fork-join speculation); reuse at a later level is a legal
// serialised dependency. Read lanes only observe, so they take part in neither
// check. Usage: check-slices.mjs '<json>' | @<path> | --help.
// Zero dependencies, ESM, node: builtins only.

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const CONFIG_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CONFIG_PREFIX = `${path.basename(CONFIG_ROOT)}/`;
const DIFF_BUDGET = 400;
const USAGE =
  "usage: check-slices.mjs <lanes-json | @<path>> | check-slices.mjs -h\n" +
  "       check-slices.mjs --changed <lanes-json | @<path>>\n" +
  "  <lanes-json>  JSON array of {id, level, targets, mode?}\n" +
  "  @<path>       read the JSON array from a file\n" +
  '  mode          "write" (default): repo-relative, non-empty targets,\n' +
  '                overlap-checked. "idea": like "write", but two idea lanes\n' +
  '                may overlap; an idea/write overlap at one level is an\n' +
  '                error. "read": observe-only, so absolute, ".."-bearing\n' +
  "                or empty target lists are allowed and the lane never\n" +
  "                takes part in overlap detection\n" +
  "  --changed     every changed path must be a lane target and the diff\n" +
  `                must stay within ${DIFF_BUDGET} changed lines`;
const isStr = (v) => typeof v === "string" && v.length > 0;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isAbs = (p) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);
const findings = [];
const serialised = [];
function check(lanes) {
  const ids = new Set();
  const byLevel = new Map();
  const byTarget = new Map();
  lanes.forEach((lane, i) => {
    if (!isObj(lane)) return void findings.push(`shape lanes[${i}] must be an object`);
    const id = isStr(lane.id) ? lane.id : null;
    const who = id ? `lane "${id}"` : `lanes[${i}]`;
    if (!id) findings.push(`shape ${who}.id must be a non-empty string`);
    else if (ids.has(id)) findings.push(`shape duplicate lane id "${id}"`);
    else ids.add(id);
    const lvl = Number.isInteger(lane.level) && lane.level >= 0 ? lane.level : null;
    if (lvl === null) findings.push(`shape ${who}.level must be an integer >= 0`);
    const mode = lane.mode === undefined ? "write" : lane.mode;
    const readOnly = mode === "read";
    if (mode !== "read" && mode !== "write" && mode !== "idea")
      findings.push(`bad-mode ${who}.mode must be "read" or "write"`);
    if (!Array.isArray(lane.targets) || (lane.targets.length === 0 && !readOnly))
      return void findings.push(
        `shape ${who}.targets must be ${readOnly ? "an array" : "a non-empty array"}`
      );
    const own = new Set();
    for (const t of lane.targets) {
      if (!isStr(t)) {
        findings.push(`shape ${who} target must be a non-empty string`);
        continue;
      }
      if (!readOnly) {
        if (isAbs(t)) findings.push(`shape ${who} target "${t}" must be repo-relative`);
        else if (t.split(/[\\/]/).includes(".."))
          findings.push(`shape ${who} target "${t}" must not contain ".."`);
      }
      if (own.has(t)) findings.push(`shape ${who} duplicate target "${t}"`);
      own.add(t);
      if (readOnly || lvl === null) continue;
      if (!byLevel.has(lvl)) byLevel.set(lvl, new Map());
      const m = byLevel.get(lvl);
      if (!m.has(t)) m.set(t, []);
      const entries = m.get(t);
      if (id && !entries.some((e) => e.id === id))
        entries.push({ id, idea: mode === "idea" });
      if (!byTarget.has(t)) byTarget.set(t, new Set());
      byTarget.get(t).add(lvl);
    }
  });
  for (const m of byLevel.values())
    for (const [t, entries] of m) {
      if (entries.length < 2) continue;
      if (entries.every((e) => e.idea)) continue;
      findings.push(`slice-overlap ${entries.map((e) => e.id).join(" + ")} both target ${t}`);
    }
  for (const [t, ls] of byTarget)
    if (ls.size > 1)
      serialised.push(`serialised: ${t} (levels ${[...ls].sort((a, b) => a - b).join(" -> ")})`);
}
function configRelative(p) {
  if (!isStr(p)) return null;
  let rel = p.replace(/\\/g, "/");
  if (path.isAbsolute(rel)) rel = path.relative(CONFIG_ROOT, rel).replace(/\\/g, "/");
  if (rel.startsWith(CONFIG_PREFIX)) rel = rel.slice(CONFIG_PREFIX.length);
  const resolved = path.relative(CONFIG_ROOT, path.resolve(CONFIG_ROOT, rel));
  if (!resolved || resolved === ".." || resolved.startsWith(`..${path.sep}`)) return null;
  if (path.isAbsolute(resolved)) return null;
  return resolved.split(path.sep).join("/");
}
function statusPaths(status) {
  const paths = [];
  for (const line of status.split(/\r?\n/)) {
    if (line.length < 4) continue;
    let p = line.slice(3);
    const arrow = p.lastIndexOf(" -> ");
    if (arrow !== -1) p = p.slice(arrow + 4);
    if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
    paths.push(p);
  }
  return paths;
}
function changedLines(shortstat) {
  const insertions = /(\d+) insertions?\(\+\)/.exec(shortstat);
  const deletions = /(\d+) deletions?\(-\)/.exec(shortstat);
  return (insertions ? Number(insertions[1]) : 0) + (deletions ? Number(deletions[1]) : 0);
}
function evaluateChanged({ status, shortstat, lanes, budget = DIFF_BUDGET } = {}) {
  const declared = new Set();
  for (const lane of Array.isArray(lanes) ? lanes : []) {
    if (!isObj(lane) || !Array.isArray(lane.targets)) continue;
    for (const target of lane.targets) {
      const rel = configRelative(target);
      if (rel) declared.add(rel);
    }
  }
  const findings = [];
  for (const changed of new Set(statusPaths(isStr(status) ? status : ""))) {
    const rel = configRelative(changed);
    if (rel && !declared.has(rel)) findings.push(`changed ${rel} is not a target of any lane`);
  }
  const used = changedLines(isStr(shortstat) ? shortstat : "");
  if (used > budget) findings.push(`budget ${used} changed lines exceeds ${budget}`);
  return { exit: findings.length ? 1 : 0, findings };
}
const SELFTEST_CASES = [
  {
    name: "A4 undeclared path exits 1",
    input: {
      status: "?? stray.txt\n",
      shortstat: "",
      lanes: [{ id: "a4", level: 1, targets: ["scripts/check-slices.mjs"] }],
      budget: 400,
    },
    expect: 1,
  },
  {
    name: "A4 declared path exits 0",
    input: {
      status: " M scripts/check-slices.mjs\n",
      shortstat: "",
      lanes: [{ id: "a4", level: 1, targets: ["scripts/check-slices.mjs"] }],
      budget: 400,
    },
    expect: 0,
  },
  {
    name: "A4 over budget exits 1",
    input: {
      status: " M scripts/check-slices.mjs\n",
      shortstat: " 1 file changed, 250 insertions(+), 200 deletions(-)\n",
      lanes: [{ id: "a4", level: 1, targets: ["scripts/check-slices.mjs"] }],
      budget: 400,
    },
    expect: 1,
  },
  {
    name: "A4 clean exits 0",
    input: {
      status: "",
      shortstat: "",
      lanes: [{ id: "a4", level: 1, targets: ["scripts/check-slices.mjs"] }],
      budget: 400,
    },
    expect: 0,
  },
];
function resolveEvaluator() {
  try {
    return typeof evaluateChanged === "function" ? evaluateChanged : null;
  } catch {
    return null;
  }
}
function runSelftest() {
  const evaluate = resolveEvaluator();
  let failed = 0;
  for (const testCase of SELFTEST_CASES) {
    const problems = [];
    if (!evaluate) {
      problems.push("evaluateChanged is not implemented");
    } else {
      let result;
      try {
        result = evaluate(testCase.input);
      } catch (e) {
        problems.push(`evaluateChanged threw: ${e.message}`);
      }
      if (!problems.length) {
        if (!isObj(result)) problems.push("evaluateChanged must return an object");
        else {
          if (!Number.isInteger(result.exit)) problems.push("result.exit must be an integer");
          else if (result.exit !== testCase.expect)
            problems.push(`expected exit ${testCase.expect}, got ${result.exit}`);
          if (!Array.isArray(result.findings) || !result.findings.every(isStr))
            problems.push("result.findings must be a string array");
          else if (testCase.expect === 0 && result.findings.length)
            problems.push(`expected no findings, got ${result.findings.join("; ")}`);
          else if (testCase.expect === 1 && !result.findings.length)
            problems.push("expected at least one finding, got none");
        }
      }
    }
    if (problems.length) failed += 1;
    console.log(`selftest ${problems.length ? "FAIL" : "PASS"} ${testCase.name}`);
    for (const p of problems) console.log(`  ${p}`);
  }
  const passed = SELFTEST_CASES.length - failed;
  console.log(`selftest: ${passed}/${SELFTEST_CASES.length} passed`);
  return failed ? 1 : 0;
}
const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
if (argv.includes("--selftest")) process.exit(runSelftest());
const changedMode = argv.includes("--changed");
const operands = argv.filter((arg) => arg !== "--changed");
if (operands.length !== 1) {
  console.error(USAGE);
  process.exit(2);
}
let text = operands[0];
if (text.startsWith("@")) {
  const p = text.slice(1);
  try { text = fs.readFileSync(p, "utf8"); } catch {
    console.error(`check-slices: cannot read ${p}`);
    process.exit(2);
  }
}
let lanes;
try { lanes = JSON.parse(text); } catch (e) {
  findings.push(`shape payload is not valid JSON: ${e.message}`);
}
if (changedMode) {
  if (!Array.isArray(lanes)) {
    console.error(findings[0] ?? "check-slices: payload must be a JSON array of lanes");
    process.exit(2);
  }
  let status, shortstat;
  try {
    status = execFileSync("git", ["status", "--porcelain", "-uall", "--", "."], {
      cwd: CONFIG_ROOT, encoding: "utf8",
    });
    shortstat = execFileSync("git", ["diff", "--shortstat", "--", "."], {
      cwd: CONFIG_ROOT, encoding: "utf8",
    });
  } catch (e) {
    console.error(`check-slices: git failed: ${e.message}`);
    process.exit(2);
  }
  const result = evaluateChanged({ status, shortstat, lanes, budget: DIFF_BUDGET });
  for (const f of result.findings) console.log(f);
  console.log(`findings:${result.findings.length}`);
  process.exit(result.exit);
}
if (lanes !== undefined) {
  if (Array.isArray(lanes)) check(lanes);
  else findings.push("shape payload must be a JSON array of lanes");
}
for (const f of findings) console.log(f);
for (const s of serialised) console.log(s);
console.log(`findings:${findings.length}`);
process.exit(findings.length ? 1 : 0);
