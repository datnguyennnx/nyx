#!/usr/bin/env node
// validate-mas.mjs: S-13 validator for the OpenCode MAS surface.
// Zero dependencies, pure ESM, Node stdlib only.
//
// Checks:
//   1. agents/*.md frontmatter keys, mode, and permissions shape
//   2. skills/*/SKILL.md frontmatter has name + description
//   3. references/... and skills/... links resolve (file dir, then repo root)
//   4. skills/mas/SKILL.md, skills/mas/references/interaction.md, agents/ship-mas.md
//      use the current step phrasing; the retired loop-range and step-count forms are rejected
//   5. permission ordering is deliberately NOT judged: matching is
//      last-match-wins, so a broad `external_directory *` deny before a
//      narrower `external_directory ~/.config/opencode/** allow` is correct
//      and the ordered array is accepted exactly as written.
//   6. absolute paths in skills/** + agents/**: only absolute
//      `~/.config/opencode/{scripts,skills}/…`; agents must not use
//      `references/`, `./`, `repo opencode/`, or bare `scripts/`|`skills/`
//   7. status vocab outside verification.md: envelope
//      PASS|FAIL|PARTIAL|NO_VERIFICATION|NO_RESULTS only
//   8. actions that must never appear (`bash`,`task`,`write`,`patch`,
//      `doom_loop`, `lsp`) anywhere in a permission entry
//   9. config keys rejected by this schema + rejected `mcp` shape
//  10. `instructions` top-level key (accepted but not loaded)
//  11. permission coverage: `execute` and a `.env` `read` are denied (each
//      with the required resource), and at least 20 deny entries total; the
//      shell invariant lives in check 13.
//  12. exactly one skill owns each `Triggers:` token (a skill without the
//      marker is not an error)
//  13. shell policy: no `shell` entry in opencode.json may have effect
//      `allow` (nothing is pre-approved any more), the broad `shell *` entry
//      must be `ask` so the capability is never silently open, the required
//      destructive/egress/interpreter denies are present, the primary denies
//      `shell`, and no subagent denies it. `node` is deliberately NOT denied,
//      because the project's own validator scripts are `node` invocations and
//      the tester must be able to run them, so a `node` command reaches the
//      operator as a prompt rather than a refusal. `git -C` is deliberately denied:
//      `*` matches spaces, so no `-C` allow pattern can ever be written safely,
//      and an explicit deny is the only correct expression that survives any
//      later widening of what an operator will approve.
//  14. shared-rules mirrors: agents/ship-mas.md and skills/mas/SKILL.md each
//      carry, strictly between their begin/end sentinels, the full text of the
//      canonical skills/mas/references/shared-rules.md; the block is non-empty
//      and the two hosts agree.
//  15. plugins: the `plugins` config array (the accepted key; singular
//      `plugin` stays rejected) holds non-empty package strings or
//      `{package}` objects, and every plugin entry file in plugins/ is
//      non-empty; a file importing `@opencode/plugin` needs that package
//      installed either in the repo or in the global config root.
//  16. egress persona policy (two-of-three): `researcher` is the only agent
//      that holds network egress, so it must NOT deny `webfetch` or
//      `websearch`, and every other agent must deny both.
//  17. git ask gate: `git commit` and `git push` each need a shell `ask`, and
//      that ask must sit after every shell `git` allow, because matching is
//      last-match-wins and an earlier ask would be overridden.
//  18. shell allowlist breadth: no shell `allow` may be `*` or a bare `node`
//      command; only the three validator script paths, the read-only git
//      verbs, and the plain read-only utilities (cd, echo, pwd, shasum, test,
//      true) are narrow enough to allow.
//  19. grep scope: the `grep` rule with resource `*` must exist and be either
//      `ask`, or `allow` with the secret-path grep deny set intact and placed
//      after it. An `allow` is safe only that way: matching is
//      last-match-wins, so the 18 secret denies are what actually protect.
//  20. git diff hole: `git diff --no-index` escapes the repo and reads any
//      path, so its shell deny must follow the `git diff*` allow
//      (last-match-wins).
//  21. read/glob/edit fallback order: the `*` fallback of each action must be
//      `ask` and precede that action's last scoped allow (a resource containing
//      `/`), because last-match-wins otherwise lets the fallback override every
//      scoped allow and prompt on every edit.
//
// Prints one `file:line reason` line per finding, a per-rule count, then a
// final `findings:N` line; exit 1 on any finding, 0 when clean.
// Missing files/dirs are reported, never thrown.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const AGENT_KEYS = new Set([
  "description", "mode", "model", "system", "permissions", "steps",
  "hidden", "disabled", "request", "color",
]);
const KNOWN_ILLEGAL = new Set([
  "name", "prompt", "permission", "tools", "disable",
  "maxSteps", "max-iterations",
]);
const MODES = new Set(["primary", "subagent", "all"]);
const EFFECTS = new Set(["allow", "deny", "ask"]);
const PERM_KEYS = new Set(["action", "resource", "effect"]);

// Actions that must never appear as `action` values.
const FORBIDDEN_ACTIONS = new Set([
  "bash", "task", "write", "patch", "doom_loop", "lsp",
]);
// Config keys rejected by this opencode.json schema.
const REJECTED_CONFIG_KEYS = [
  "permission", "agent", "mode", "provider", "command", "reference", "plugin",
  "snapshot", "attachment", "autoshare", "small_model", "enabled_providers",
  "disabled_providers", "autoupdate", "tools", "logLevel", "server",
  "subagent_depth",
];
// Keys accepted by the parser but not loaded.
const WARN_CONFIG_KEYS = ["instructions"];

// `plugins/` may live in the config dir or at the repo root; either one, when
// present, must hold valid plugin entries.
const PLUGIN_DIRS = [path.join(ROOT, "plugins"), path.resolve(ROOT, "..", "plugins")];
// An `@opencode/plugin` import resolves from either install location.
const PLUGIN_INSTALLS = [
  path.join(ROOT, "node_modules", "@opencode", "plugin", "package.json"),
  path.join(os.homedir(), ".config", "opencode", "node_modules", "@opencode", "plugin", "package.json"),
];
const PLUGIN_ENTRY_RE = /\.(?:js|mjs|ts)$/;
const PLUGIN_IMPORT_RE = /(?:from\s*|require\()\s*["']@opencode\/plugin["']/;

const findings = [];

function isForbiddenAction(action) {
  const a = String(action || "").toLowerCase();
  return FORBIDDEN_ACTIONS.has(a);
}

function rel(abs) {
  const r = path.relative(ROOT, abs);
  return !r || r.startsWith("..") ? abs : r.split(path.sep).join("/");
}
function report(abs, line, reason, rule = "io") {
  findings.push({ file: rel(abs), line, reason, rule });
}
function readText(abs) {
  try {
    return fs.readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}
function listDir(abs) {
  try {
    return fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    report(abs, 0, "missing directory", "io");
    return null;
  }
}
const unquote = (s) =>
  s.replace(/\s+#.*$/, "").trim().replace(/^["']|["']$/g, "");

// --- tiny line-based YAML frontmatter parser ------------------------------
// kind: null => missing file (already reported); ok:false => no frontmatter
function frontmatter(abs) {
  const text = readText(abs);
  if (text === null) {
    report(abs, 0, "missing file", "io");
    return null;
  }
  const lines = text.split(/\r?\n/);
  const start = 2;
  if ((lines[0] || "").trim() !== "---") {
    return { ok: false, text, lines, content: [], start };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      end = i;
      break;
    }
  }
  if (end === -1) return { ok: false, text, lines, content: lines.slice(1), start };
  return { ok: true, text, lines, content: lines.slice(1, end), start };
}

function topKeys(fm) {
  const out = [];
  fm.content.forEach((line, i) => {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (m) out.push({ key: m[1], value: m[2].trim(), line: fm.start + i });
  });
  return out;
}

// permissions: block -> list entries, each split into joined key/value text
function permEntries(fm) {
  const idx = fm.content.findIndex((l) => /^permissions:\s*$/.test(l));
  if (idx === -1) return null;
  const entries = [];
  let cur = null;
  for (let i = idx + 1; i < fm.content.length; i++) {
    const line = fm.content[i];
    if (/^[A-Za-z0-9_-]+:/.test(line)) break; // next top-level key
    const m = line.match(/^\s*-\s*(.*)$/);
    if (m) {
      cur = { line: fm.start + i, parts: [m[1]] };
      entries.push(cur);
    } else if (cur && line.trim()) {
      cur.parts.push(line.trim());
    }
  }
  return entries;
}

function validatePerm(abs, entry) {
  const blob = entry.parts.join(" ");
  const fields = {};
  const re = /(action|resource|effect):\s*("[^"]*"|'[^']*'|\S+)/g;
  let m;
  while ((m = re.exec(blob))) fields[m[1]] = m[2].replace(/^["']|["']$/g, "");
  const keyRe = /(?:^|\s)([A-Za-z][A-Za-z0-9_-]*):/g;
  const seen = new Set();
  while ((m = keyRe.exec(blob))) {
    if (PERM_KEYS.has(m[1])) {
      seen.add(m[1]);
    } else {
      report(abs, entry.line, `unexpected permissions key "${m[1]}"`, "permissions");
    }
  }
  for (const k of ["action", "resource", "effect"]) {
    if (!seen.has(k)) report(abs, entry.line, `permissions entry missing "${k}"`, "permissions");
  }
  if (isForbiddenAction(fields.action)) {
    report(abs, entry.line, `forbidden action "${fields.action}"`, "forbidden-action");
  }
  if (fields.effect !== undefined && !EFFECTS.has(fields.effect)) {
    report(abs, entry.line, `invalid permissions effect "${fields.effect}"`, "permissions");
  }
}

function checkAgent(abs) {
  const fm = frontmatter(abs);
  if (!fm) return;
  if (!fm.ok) {
    report(abs, 1, "missing YAML frontmatter", "agent-frontmatter");
    return;
  }
  const byKey = new Map();
  for (const k of topKeys(fm)) {
    byKey.set(k.key, k);
    if (KNOWN_ILLEGAL.has(k.key)) {
      report(abs, k.line, `illegal frontmatter key "${k.key}"`, "agent-frontmatter");
    } else if (!AGENT_KEYS.has(k.key)) {
      report(abs, k.line, `unknown frontmatter key "${k.key}"`, "agent-frontmatter");
    }
  }
  const mode = byKey.get("mode");
  if (mode && !MODES.has(unquote(mode.value))) {
    report(abs, mode.line, `invalid mode "${unquote(mode.value)}" (expected primary|subagent|all)`, "agent-frontmatter");
  }
  const entries = permEntries(fm);
  if (entries !== null) {
    for (const e of entries) validatePerm(abs, e);
  } else if (byKey.has("permissions")) {
    report(abs, byKey.get("permissions").line, "permissions is not a list of {action,resource,effect}", "agent-frontmatter");
  }
}

function checkSkill(abs) {
  const fm = frontmatter(abs);
  if (!fm) return;
  if (!fm.ok) {
    report(abs, 1, "missing YAML frontmatter", "skill-frontmatter");
    return;
  }
  const keys = new Set(topKeys(fm).map((k) => k.key));
  if (!keys.has("name")) report(abs, fm.start, 'missing frontmatter key "name"', "skill-frontmatter");
  if (!keys.has("description")) report(abs, fm.start, 'missing frontmatter key "description"', "skill-frontmatter");
}

// --- skill frontmatter keys (permissive: allows "." and "/") ---------------
// The strict topKeys() regex cannot see dotted/slashed keys such as
// `metadata.opencode/autoinvoke`, so they would otherwise be invisible.
const SKILL_KEYS = new Set([
  "name", "description", "metadata", "metadata.opencode/autoinvoke",
]);
function checkSkillKeys(abs) {
  const fm = frontmatter(abs);
  if (!fm || !fm.ok) return;
  fm.content.forEach((line, i) => {
    const m = line.match(/^([A-Za-z0-9_.\/-]+):/);
    if (!m) return;
    if (!SKILL_KEYS.has(m[1])) {
      report(abs, fm.start + i, `unknown skill key "${m[1]}"`, "skill-key");
    }
  });
}

// --- one owner per skill trigger token ------------------------------------
// A trigger surface is the comma-separated token list that follows the
// literal marker below inside a skill's frontmatter `description:`. Exactly
// one skill may claim a token; later claimers are reported against the first.
const TRIGGER_MARKER = "Triggers:";
const MIN_TRIGGER_LEN = 3;

// The description value plus its indented continuation lines, with the line
// of the `description:` key itself. null when there is no description key.
function descriptionBlock(fm) {
  const idx = fm.content.findIndex((l) => /^description:\s*(.*)$/.test(l));
  if (idx === -1) return null;
  const m = fm.content[idx].match(/^description:\s*(.*)$/);
  const parts = [m[1]];
  for (let i = idx + 1; i < fm.content.length; i++) {
    const line = fm.content[i];
    if (/^[A-Za-z0-9_.\/-]+:/.test(line)) break; // next top-level key
    if (line.trim()) parts.push(line.trim());
  }
  return { text: parts.join(" "), line: fm.start + idx };
}

// Tokens after the marker, or null when the marker is absent. Surrounding
// quote marks and trailing sentence punctuation belong to the frontmatter
// syntax, not to the token, so they are stripped like the link check does.
function triggerTokens(desc) {
  const at = desc.indexOf(TRIGGER_MARKER);
  if (at === -1) return null;
  return desc
    .slice(at + TRIGGER_MARKER.length)
    .split(",")
    .map((t) =>
      t
        .trim()
        .replace(/^["']|["']$/g, "")
        .replace(/[.,;:]+$/, "")
        .toLowerCase(),
    );
}

function checkSkillTriggerOwnership(files) {
  const owners = new Map();
  for (const abs of files) {
    const fm = frontmatter(abs);
    if (!fm || !fm.ok) continue;
    const desc = descriptionBlock(fm);
    if (!desc) continue;
    const tokens = triggerTokens(desc.text);
    if (tokens === null) continue; // no marker is not a finding
    const seen = new Set();
    for (const raw of tokens) {
      const token = raw.trim();
      if (token.length < MIN_TRIGGER_LEN || seen.has(token)) continue;
      seen.add(token);
      const first = owners.get(token);
      if (!first) {
        owners.set(token, { file: abs, line: desc.line });
        continue;
      }
      report(
        abs,
        desc.line,
        `trigger token '${token}' also claimed by ${rel(first.file)}`,
        "skill-trigger-ownership",
      );
    }
  }
}

// --- shared-rules canonical mirrors ----------------------------------------
// The canonical contract is the full content of
// skills/mas/references/shared-rules.md (no markers). Every host surface
// mirrors that text verbatim between the sentinels:
//   <!-- shared-rules:begin -->
//   ...exactly the canonical text...
//   <!-- shared-rules:end -->
// Each host block must be non-empty and equal the canonical text, comparing
// while ignoring only a single trailing newline. Missing markers, an empty
// block, or any other difference is a finding, and the hosts must also agree
// with each other.
const SHARED_RULES_CANONICAL = path.join(
  ROOT,
  "skills",
  "mas",
  "references",
  "shared-rules.md",
);
const SHARED_RULES_HOSTS = [
  path.join(ROOT, "agents", "ship-mas.md"),
  path.join(ROOT, "skills", "mas", "SKILL.md"),
];
const SHARED_BEGIN = "<!-- shared-rules:begin -->";
const SHARED_END = "<!-- shared-rules:end -->";

// Drop exactly one trailing newline (LF or CRLF); this is the only
// normalisation the mirror comparison allows.
function stripOneTrailingNewline(text) {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n")) return text.slice(0, -1);
  return text;
}

// The block strictly between the sentinels. Returns null (missing file) or
// { ok:true, text, line } | { ok:false, line, reason }.
function sharedBlock(abs) {
  const text = readText(abs);
  if (text === null) return null;
  const lines = text.split(/\r?\n/);
  const begin = lines.findIndex((l) => l.trim() === SHARED_BEGIN);
  if (begin === -1) {
    return { ok: false, line: 1, reason: "missing shared-rules:begin marker" };
  }
  let end = -1;
  for (let i = begin + 1; i < lines.length; i++) {
    if (lines[i].trim() === SHARED_END) {
      end = i;
      break;
    }
  }
  if (end === -1) {
    return { ok: false, line: begin + 1, reason: "missing shared-rules:end marker" };
  }
  return { ok: true, text: lines.slice(begin + 1, end).join("\n"), line: end + 1 };
}

// 1-based line numbers spanning the block, markers included; empty when the
// file carries no begin marker. The canonical contract names paths in prose
// (the gate line names skills/mas/, agents/, and scripts/), so its mirrored
// region is exempt from the path scans; the canonical file is exempt whole.
function sharedBlockLines(abs) {
  const exempt = new Set();
  const text = readText(abs);
  if (text === null) return exempt;
  const lines = text.split(/\r?\n/);
  const begin = lines.findIndex((l) => l.trim() === SHARED_BEGIN);
  if (begin === -1) return exempt;
  exempt.add(begin + 1);
  for (let i = begin + 1; i < lines.length; i++) {
    exempt.add(i + 1);
    if (lines[i].trim() === SHARED_END) break;
  }
  return exempt;
}

function isSharedRulesCanonical(abs) {
  return path.resolve(abs) === path.resolve(SHARED_RULES_CANONICAL);
}

function checkSharedRules() {
  const canonicalRaw = readText(SHARED_RULES_CANONICAL);
  if (canonicalRaw === null) {
    report(SHARED_RULES_CANONICAL, 0, "missing canonical shared-rules file", "shared-rules-mirror");
    return;
  }
  const canonical = stripOneTrailingNewline(canonicalRaw);
  const blocks = [];
  for (const abs of SHARED_RULES_HOSTS) {
    const block = sharedBlock(abs);
    if (block === null) {
      report(abs, 0, "missing file", "shared-rules-mirror");
      continue;
    }
    if (!block.ok) {
      report(abs, block.line, block.reason, "shared-rules-mirror");
      continue;
    }
    const body = stripOneTrailingNewline(block.text);
    if (body.trim().length === 0) {
      report(abs, block.line, "empty shared-rules block", "shared-rules-mirror");
      continue;
    }
    if (body !== canonical) {
      report(
        abs,
        block.line,
        `shared-rules block differs from canonical ${rel(SHARED_RULES_CANONICAL)}`,
        "shared-rules-mirror",
      );
    }
    blocks.push({ abs, line: block.line, body });
  }
  if (blocks.length !== SHARED_RULES_HOSTS.length) return;
  const first = blocks[0];
  for (const b of blocks.slice(1)) {
    if (b.body === first.body) continue;
    report(b.abs, b.line, `shared-rules block differs from ${rel(first.abs)}`, "shared-rules-mirror");
  }
}

// --- requirement 4: step/loop phrasing ------------------------------------
const MAS_FILES = [
  path.join(ROOT, "skills", "mas", "SKILL.md"),
  path.join(ROOT, "skills", "mas", "references", "interaction.md"),
  path.join(ROOT, "agents", "ship-mas.md"),
];
// Narrow, negative-only scan: forbidden denominators and legacy loop phrasing.
// Safe for every agent file because it never demands a `Step N/7` literal.
function checkStepPhrasingNegative(abs) {
  const text = readText(abs);
  if (text === null) return;
  text.split(/\r?\n/).forEach((line, i) => {
    const loop = line.match(/\bLoop 0[-\u2013]6\b/);
    if (loop) report(abs, i + 1, `forbidden phrasing "${loop[0]}" (expected Step N/7)`, "step-phrasing");
    const m = line.match(/\bN\/[89]\b/);
    if (m) report(abs, i + 1, `forbidden phrasing "${m[0]}" (expected Step N/7)`, "step-phrasing");
  });
}
function checkStepPhrasing(abs) {
  const text = readText(abs);
  if (text === null) {
    report(abs, 0, "missing file", "io");
    return;
  }
  if (!/\bStep N\/7\b/.test(text)) {
    report(abs, 1, 'missing "Step N/7" phrasing', "step-phrasing");
  }
  checkStepPhrasingNegative(abs);
}

// --- requirement 3: resolve references/... and skills/... links -----------
// bases: the file's own directory, the enclosing skill dir (nearest ancestor
// holding SKILL.md), then repo root. `references/...` is skill-root relative,
// while `skills/...` is repo-root relative.
function linkBases(abs) {
  const bases = [path.dirname(abs)];
  let dir = path.dirname(abs);
  while (dir.startsWith(ROOT)) {
    if (fs.existsSync(path.join(dir, "SKILL.md"))) bases.push(dir);
    if (dir === ROOT) break;
    dir = path.dirname(dir);
  }
  bases.push(ROOT);
  return bases;
}

function checkLinks(abs) {
  const text = readText(abs);
  if (text === null) return;
  const bases = linkBases(abs);
  text.split(/\r?\n/).forEach((line, i) => {
    const re = /(?:\.{0,2}\/)?((?:references|skills)\/[\w./*-]+)/g;
    let m;
    while ((m = re.exec(line))) {
      const p = m[1].replace(/[.,;:]+$/, "");
      if (!p || p.includes("*")) continue;
      if (!bases.some((b) => fs.existsSync(path.resolve(b, p)))) {
        report(abs, i + 1, `unresolved reference "${p}"`, "links");
      }
    }
  });
}

function permFields(blob) {
  const fields = {};
  const re = /(action|resource|effect):\s*("[^"]*"|'[^']*'|\S+)/g;
  let m;
  while ((m = re.exec(blob))) fields[m[1]] = m[2].replace(/^["']|["']$/g, "");
  return fields;
}

// The array is read in order and never reordered or judged for ordering: the
// match rule is last-match-wins, so a broad deny followed by a narrower allow
// is the correct expression of a scoped reopening.
function checkJsonPerms(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) {
    report(abs, at, '"permissions" must be an array of {action,resource,effect}', "perm-shape");
    return;
  }
  const lines = text.split(/\r?\n/);
  const actionLines = [];
  lines.forEach((ln, i) => {
    if (/"action"\s*:/.test(ln)) actionLines.push(i + 1);
  });
  arr.forEach((e, k) => {
    const action = String((e && e.action) || "");
    if (isForbiddenAction(action)) {
      report(abs, actionLines[k] || 1, `forbidden action "${action}"`, "forbidden-action");
    }
  });
}

// --- check D: rejected opencode.json keys / mcp shape ------------------------
// Returns a Map of top-level key -> line by scanning the raw JSON text.
function topLevelKeyLines(text) {
  const map = new Map();
  let depth = 0;
  let inStr = false;
  let esc = false;
  let line = 1;
  let strStart = 0;
  let strLine = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") line++;
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') {
        inStr = false;
        if (depth === 1) {
          let j = i + 1;
          while (j < text.length && /\s/.test(text[j])) j++;
          if (text[j] === ":") map.set(text.slice(strStart, i), strLine);
        }
      }
      continue;
    }
    if (c === '"') {
      inStr = true;
      esc = false;
      strStart = i + 1;
      strLine = line;
    } else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
  }
  return map;
}

function checkConfigKeys(abs) {
  const text = readText(abs);
  if (text === null) {
    report(abs, 0, "missing file", "io");
    return;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const keyLines = topLevelKeyLines(text);
  const at = (k) => keyLines.get(k) || 1;
  for (const k of REJECTED_CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(data, k)) {
      report(abs, at(k), `rejected config key "${k}"`, "config-key");
    }
  }
  for (const k of WARN_CONFIG_KEYS) {
    if (Object.prototype.hasOwnProperty.call(data, k)) {
      report(abs, at(k), `warning: "${k}" is accepted but not loaded`, "instructions");
    }
  }
  if (data.mcp && typeof data.mcp === "object" && !Array.isArray(data.mcp)) {
    const keys = Object.keys(data.mcp);
    if (keys.length && (!keys.includes("servers") || keys.some((k) => k !== "servers"))) {
      report(abs, at("mcp"), 'rejected "mcp" shape (server entries must be under mcp.servers)', "config-key");
    }
  }
}

// --- check I: plugin surface --------------------------------------------------
// The schema key is `plugins` (array); singular `plugin` stays in
// REJECTED_CONFIG_KEYS. Each entry is a package string or `{package, options}`.
function checkPluginsConfig(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  if (!Object.prototype.hasOwnProperty.call(data, "plugins")) return;
  const line = topLevelKeyLines(text).get("plugins") || 1;
  const list = data.plugins;
  if (!Array.isArray(list)) {
    report(abs, line, '"plugins" must be an array', "plugin-config");
    return;
  }
  list.forEach((entry, i) => {
    if (typeof entry === "string") {
      if (!entry.trim()) report(abs, line, `plugins[${i}] is an empty package string`, "plugin-config");
      return;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      report(abs, line, `plugins[${i}] must be a package string or {package} object`, "plugin-config");
      return;
    }
    if (typeof entry.package !== "string" || !entry.package.trim()) {
      report(abs, line, `plugins[${i}] needs a non-empty "package" string`, "plugin-config");
    }
  });
}

// Entry files only: `.js`/`.mjs`/`.ts` modules. Dotfiles and `*.d.ts` type
// stubs are not entries; anything else in the directory is ignored.
function pluginEntryFiles(dir) {
  return (listDir(dir) || [])
    .filter((e) => e.isFile())
    .map((e) => path.join(dir, e.name))
    .filter((f) => {
      const base = path.basename(f);
      return !base.startsWith(".") && !base.endsWith(".d.ts") && PLUGIN_ENTRY_RE.test(base);
    });
}

function checkPluginFiles() {
  const installResolvable = PLUGIN_INSTALLS.some((p) => fs.existsSync(p));
  for (const dir of PLUGIN_DIRS.filter((d) => fs.existsSync(d) && fs.statSync(d).isDirectory())) {
    const entries = pluginEntryFiles(dir);
    if (!entries.length) {
      report(dir, 0, "plugin directory has no .js/.mjs/.ts entry file", "plugin-files");
      continue;
    }
    for (const f of entries) {
      const text = readText(f);
      if (text === null) {
        report(f, 0, "unreadable plugin entry", "plugin-files");
        continue;
      }
      if (!text.trim()) {
        report(f, 0, "empty plugin entry", "plugin-files");
        continue;
      }
      if (!installResolvable && PLUGIN_IMPORT_RE.test(text)) {
        report(
          f,
          0,
          `imports @opencode/plugin but no install at ${PLUGIN_INSTALLS.map(rel).join(" or ")}`,
          "plugin-files",
        );
      }
    }
  }
}

// --- check E: permission coverage -------------------------------------------
// A config that denies nothing must not pass. `execute` must be denied with
// resource "*", `read` must deny `.env`, and the deny list must stay
// substantial. The shell invariant (no allow, broad `ask`) is owned by
// checkShellPolicy (check H).
const REQUIRED_DENIES = [
  { action: "execute", reason: "missing deny execute *", match: (r) => r === "*" },
  { action: "read", reason: "missing deny read **/*.env*", match: (r) => r.includes(".env") },
];
const MIN_DENIES = 20;

function checkPermissionCoverage(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) {
    report(abs, at, '"permissions" must be an array of {action,resource,effect}', "perm-shape");
    return;
  }
  const denies = arr.filter((e) => e && e.effect === "deny");
  for (const req of REQUIRED_DENIES) {
    const ok = denies.some(
      (e) =>
        String((e && e.action) || "") === req.action &&
        req.match(String((e && e.resource) || "")),
    );
    if (!ok) report(abs, at, req.reason, "perm-coverage");
  }
  if (denies.length < MIN_DENIES) {
    report(abs, at, `deny list < ${MIN_DENIES}: secrets unprotected`, "perm-coverage");
  }
}

// --- check G: orchestrator-only capabilities ---------------------------------
// `skill` and `subagent` are globally allowed and held by the primary
// orchestrator alone; every subagent file must deny both, except that the agent
// which loads a protocol skill (researcher) may hold `skill`. Reuses the shared
// frontmatter helpers (frontmatter/permEntries/permFields) and the trailing-
// comma normalisation, because the inline entry form otherwise yields
// `action === "skill,"` and a false negative.
function checkOrchestratorOnly(abs) {
  const fm = frontmatter(abs);
  if (!fm || !fm.ok) return;
  const modeKey = topKeys(fm).find((k) => k.key === "mode");
  if (!modeKey) return;
  const mode = unquote(modeKey.value);
  if (mode !== "subagent" && mode !== "primary") return;
  const entries = permEntries(fm);
  const norm = (v) => (typeof v === "string" ? v.trim().replace(/,$/, "") : v);
  const perms = (entries || []).map((e) => {
    const p = permFields(e.parts.join(" "));
    return { action: norm(p.action), effect: norm(p.effect), line: e.line };
  });
  const keyLine = topKeys(fm).find((k) => k.key === "permissions");
  const at = (keyLine && keyLine.line) || 1;
  const loadsProtocolSkill = path.basename(abs, ".md") === "researcher";
  for (const action of ["skill", "subagent"]) {
    const denied = perms.find((p) => p.action === action && p.effect === "deny");
    if (mode === "subagent") {
      // researcher loads its protocol skill before its first query; the deny stays for every other subagent
      if (loadsProtocolSkill && action === "skill") continue;
      if (!denied) report(abs, at, `subagent must deny ${action}`, "orchestrator-only");
    } else if (denied) {
      report(abs, denied.line, `primary must hold ${action}`, "orchestrator-only");
    }
  }
}

// --- check H: shell policy ---------------------------------------------------
// A shell `allow` is acceptable only for the exact read-only git prefixes, the
// exact plain read-only utilities (navigation, printing, hashing, file tests),
// the project gate commands (bun test/run <script>, npx/bunx react-doctor) with
// their trailing wildcard, and the three validator script invocations listed
// below; every other shell allow is a finding, as is any allow resource that
// smuggles a shell operator.
// The broad `shell *` entry must be `ask` so the capability is never silently
// open.
// Permission matching is LAST-match-wins, so a later `shell *` allow would win
// over everything. It also requires a `shell` deny for every destructive,
// egress or interpreter resource, keeps the primary orchestrator denying
// shell, and keeps subagents from denying it. Reuses the shared frontmatter
// helpers (frontmatter/permEntries/permFields) and the trailing-comma
// normalisation below, because the inline entry form otherwise yields
// `action === "shell,"` and a false negative. `git -C` stays explicitly
// denied: `*` matches spaces, so no `-C` pattern can ever be written safely.

// Destructive/egress/interpreter shell resources that must each carry an
// explicit deny. Permissions are matched LAST-match-wins; a backstop that
// silently disappears is worse than none.
const SHELL_REQUIRED_DENIES = new Set([
  "rm *", "rmdir *", "mv *", "dd *", "truncate *", "shred *",
  "chmod *", "chown *", "curl *", "wget *", "nc *", "ssh *", "scp *",
  "git clean *", "git reset *", "git checkout *", "git restore *",
  "git -C *",
  "python *", "python3 *", "sh -c *", "bash -c *",
]);

function checkShellPolicy(abs) {
  const SHELL_ALLOW_GIT = new Set([
    "git status*", "git diff*", "git log*", "git show*", "git worktree list*",
    "git rev-parse*", "git ls-files*", "git blame*", "git stash list*",
    "git remote -v*",
  ]);
  const SHELL_ALLOW_PLAIN = new Set([
    "cd *", "echo *", "pwd", "shasum *", "test *", "true",
  ]);
  const SHELL_ALLOW_TOOL = new Set([
    "bun test*", "bun run typecheck*", "bun run build*", "bun run lint*",
    "bun run lint:strict*", "bun run format:check*", "bun run knip*",
    "bun run doctor*", "npx react-doctor*", "bunx react-doctor*",
  ]);
  const SHELL_ALLOW_SCRIPT =
    /^node (?:~|\/Users\/[^ ]*)\/\.config\/opencode\/scripts\/[A-Za-z0-9._-]+\.mjs\*$/;
  const SHELL_ALLOW_INJECTION = /[;&|<>`]|\$\(/;
  const allowed = (resource) =>
    SHELL_ALLOW_GIT.has(resource) ||
    SHELL_ALLOW_PLAIN.has(resource) ||
    SHELL_ALLOW_TOOL.has(resource) ||
    SHELL_ALLOW_SCRIPT.test(resource);

  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) {
    report(abs, at, '"permissions" must be an array of {action,resource,effect}', "perm-shape");
    return;
  }
  for (const e of arr) {
    if (!e || e.action !== "shell" || e.effect !== "allow") continue;
    const resource = String((e && e.resource) || "");
    if (SHELL_ALLOW_INJECTION.test(resource)) {
      report(abs, at, `shell-allow-injection: ${resource}`, "shell-allow-injection");
      continue;
    }
    if (!allowed(resource)) {
      report(
        abs,
        at,
        `shell allow must not exist: ${resource} (not in the approved allowlist)`,
        "shell-policy",
      );
    }
  }

  const askDefault = arr.some(
    (e) =>
      e && e.action === "shell" && e.effect === "ask" &&
      String((e && e.resource) || "") === "*",
  );
  if (!askDefault) {
    report(abs, at, "shell default must be ask", "shell-policy");
  }

  for (const resource of SHELL_REQUIRED_DENIES) {
    const ok = arr.some(
      (e) =>
        e && e.action === "shell" && e.effect === "deny" &&
        String((e && e.resource) || "") === resource,
    );
    if (!ok) report(abs, at, `missing destructive deny: ${resource}`, "shell-policy");
  }

  for (const f of agentFiles) {
    const fm = frontmatter(f);
    if (!fm || !fm.ok) continue;
    const modeKey = topKeys(fm).find((k) => k.key === "mode");
    if (!modeKey) continue;
    const mode = unquote(modeKey.value);
    const entries = permEntries(fm);
    const norm = (v) => (typeof v === "string" ? v.trim().replace(/,$/, "") : v);
    const perms = (entries || []).map((e) => {
      const p = permFields(e.parts.join(" "));
      return { action: norm(p.action), effect: norm(p.effect), line: e.line };
    });
    const keyLine = topKeys(fm).find((k) => k.key === "permissions");
    const pat = (keyLine && keyLine.line) || 1;
    const denied = perms.find((p) => p.action === "shell" && p.effect === "deny");
    if (mode === "primary") {
      if (!denied) report(f, pat, "primary must deny shell", "shell-policy");
    } else if (mode === "subagent" && denied) {
      report(f, denied.line, "subagent must not deny shell", "shell-policy");
    }
  }
}

// --- check L: grep scope -----------------------------------------------------
// A grep permission's resource is the regex, not the path, so `grep *` is
// either `ask` (per-call prompt, which is noise) or `allow` backed by the
// secret-path deny set. The denies are the real protection: last-match-wins
// means they must all follow the allow to be effective.
const GREP_SECRET_DENIES = [
  "**/*.env*", "**/*secret*", "**/*credential*", "**/*.pem", "**/*.key",
  "**/.ssh/**", "**/.aws/**", "**/.gnupg/**", "**/service.json",
  "**/auth.json",
];
const GREP_MIN_SECRET_DENIES = 18;

function checkGrepScope(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) return; // shape is reported by the permission checks
  const resource = (e) => String((e && e.resource) || "");
  const ruleIndex = arr.findIndex(
    (e) => e && e.action === "grep" && resource(e) === "*",
  );
  if (ruleIndex === -1) {
    report(abs, at, "grep * rule missing", "grep-scope");
    return;
  }
  const effect = arr[ruleIndex].effect;
  if (effect === "ask") return;
  if (effect !== "allow") {
    report(abs, at, "grep * must be ask or allow", "grep-scope");
    return;
  }
  const denies = [];
  arr.forEach((e, i) => {
    if (e && e.action === "grep" && e.effect === "deny") {
      denies.push({ resource: resource(e), index: i });
    }
  });
  const lastDeny = denies.length ? denies[denies.length - 1].index : -1;
  if (denies.length < GREP_MIN_SECRET_DENIES || lastDeny <= ruleIndex) {
    report(
      abs,
      at,
      `grep * allow requires ${GREP_MIN_SECRET_DENIES} secret denies after it`,
      "grep-scope",
    );
    return;
  }
  for (const secret of GREP_SECRET_DENIES) {
    if (!denies.some((d) => d.resource === secret)) {
      report(abs, at, `grep * allow requires deny for ${secret} after it`, "grep-scope");
      return;
    }
  }
}

// --- check M: git diff hole --------------------------------------------------
// `git diff --no-index` reads arbitrary paths, including outside the repo, so
// its deny must follow the `git diff*` allow: last-match-wins.
const GIT_DIFF_RESOURCE = "git diff --no-index*";

function checkGitDiffHole(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) return; // shape is reported by the permission checks
  const resource = (e) => String((e && e.resource) || "");
  let allowIndex = -1;
  let denyIndex = -1;
  arr.forEach((e, i) => {
    if (!e || e.action !== "shell") return;
    if (e.effect === "allow" && resource(e) === "git diff*") allowIndex = i;
    if (e.effect === "deny" && resource(e) === GIT_DIFF_RESOURCE) denyIndex = i;
  });
  if (denyIndex === -1 || denyIndex <= allowIndex) {
    report(
      abs,
      at,
      "git diff --no-index deny must follow the git diff allow",
      "git-diff-hole",
    );
  }
}

// --- check N: read/glob/edit fallback order ---------------------------------
// A `*` fallback decides everything the scoped allows do not cover, and
// matching is last-match-wins: a fallback placed after a scoped allow wins
// outright, so every scoped `edit` (and every read) prompts. The fallback must
// therefore be `ask` and sit ahead of the last scoped allow of its own action.
const FALLBACK_ACTIONS = ["read", "glob", "edit"];

function checkFallbackOrder(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) return; // shape is reported by the permission checks
  const actionLines = [];
  text.split(/\r?\n/).forEach((ln, i) => {
    if (/"action"\s*:/.test(ln)) actionLines.push(i + 1);
  });
  const resource = (e) => String((e && e.resource) || "");
  for (const action of FALLBACK_ACTIONS) {
    const fallbackIndex = arr.findIndex(
      (e) => e && e.action === action && resource(e) === "*",
    );
    if (fallbackIndex === -1) {
      report(abs, at, `${action} * fallback rule missing`, "fallback-order");
      continue;
    }
    const line = actionLines[fallbackIndex] || at;
    if (arr[fallbackIndex].effect !== "ask") {
      report(abs, line, `${action} * must be ask`, "fallback-order");
    }
    let lastScopedAllow = -1;
    arr.forEach((e, i) => {
      if (!e || e.action !== action || e.effect !== "allow") return;
      if (resource(e).includes("/")) lastScopedAllow = i;
    });
    if (lastScopedAllow !== -1 && fallbackIndex > lastScopedAllow) {
      report(abs, line, `${action} * ask must precede scoped allows`, "fallback-order");
    }
  }
}

// --- check I: egress persona policy (two-of-three) --------------------------
// Exactly one persona holds network egress. `researcher` must NOT deny the
// channels; every other agent must, so no single agent can pair private-data
// access with egress. Reuses the shared frontmatter helpers and the
// trailing-comma normalisation (inline form yields `action === "webfetch,"`).
const EGRESS_ACTIONS = ["webfetch", "websearch"];
const EGRESS_PERSONA = "researcher";
const EGRESS_RATIONALE = "egress persona policy (two-of-three)";

function checkEgressPolicy(abs) {
  const fm = frontmatter(abs);
  if (!fm || !fm.ok) return;
  const name = path.basename(abs, ".md");
  const entries = permEntries(fm);
  const norm = (v) => (typeof v === "string" ? v.trim().replace(/,$/, "") : v);
  const perms = (entries || []).map((e) => {
    const p = permFields(e.parts.join(" "));
    return { action: norm(p.action), effect: norm(p.effect), line: e.line };
  });
  const keyLine = topKeys(fm).find((k) => k.key === "permissions");
  const at = (keyLine && keyLine.line) || 1;
  for (const action of EGRESS_ACTIONS) {
    const denied = perms.find((p) => p.action === action && p.effect === "deny");
    if (name === EGRESS_PERSONA) {
      if (denied) {
        report(abs, denied.line, `${EGRESS_PERSONA} must not deny ${action}: ${EGRESS_RATIONALE}`, "egress-policy");
      }
    } else if (!denied) {
      report(abs, at, `missing deny ${action}: ${EGRESS_RATIONALE}`, "egress-policy");
    }
  }
}

// --- check J: git ask gate ---------------------------------------------------
// Last-match-wins: a `git commit`/`git push` ask only gates the command when it
// follows every shell `git` allow, since a later allow would win outright.
const GIT_GATED = ["git commit", "git push"];

function checkGitGate(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) return; // shape is reported by the permission checks
  const resource = (e) => String((e && e.resource) || "");
  let lastAllow = -1;
  arr.forEach((e, i) => {
    if (e && e.action === "shell" && e.effect === "allow" && resource(e).startsWith("git")) {
      lastAllow = i;
    }
  });
  for (const cmd of GIT_GATED) {
    let lastAsk = -1;
    arr.forEach((e, i) => {
      if (e && e.action === "shell" && e.effect === "ask" && resource(e).startsWith(cmd)) {
        lastAsk = i;
      }
    });
    if (lastAsk === -1) {
      report(abs, at, `missing shell ask for ${cmd}`, "git-gate");
    } else if (lastAsk <= lastAllow) {
      report(abs, at, `shell ask for ${cmd} must follow every git allow`, "git-gate");
    }
  }
}

// --- check K: shell allowlist breadth ---------------------------------------
// A `*` or bare-`node` shell allow reopens the whole capability. The three
// validator script paths are the only legitimate `node` allows; the read-only
// git verbs are legitimate but never wildcard.
const VALIDATOR_ALLOW_PREFIX = "node ~/.config/opencode/scripts/";

function checkShellAllowlist(abs) {
  const text = readText(abs);
  if (text === null) return;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  const at = topLevelKeyLines(text).get("permissions") || 1;
  const arr = data && data.permissions;
  if (!Array.isArray(arr)) return;
  for (const e of arr) {
    if (!e || e.action !== "shell" || e.effect !== "allow") continue;
    const resource = String((e && e.resource) || "");
    const bareNode = resource.startsWith("node ") && !resource.startsWith(VALIDATOR_ALLOW_PREFIX);
    if (resource === "*" || bareNode) {
      report(abs, at, `shell allow too broad: ${resource}`, "shell-allow-too-broad");
    }
  }
}

// --- check B: absolute paths ------------------------------------------------
function checkAbsPath(abs) {
  const text = readText(abs);
  if (text === null) return;
  const norm = abs.split(path.sep).join("/");
  // The canonical shared-rules file is exempt in full, and each host's
  // mirrored block is exempt across its own span, because the canonical
  // contract names paths in prose (the gate line names skills/mas/, agents/,
  // and scripts/). Every other file and block-external line is still scanned.
  if (isSharedRulesCanonical(abs)) return;
  const exemptLines = sharedBlockLines(abs);
  const isAgent = /\/agents\/[^/]+\.md$/.test(norm);
  const isSkillMd = /\/skills\/.*SKILL\.md$/.test(norm);
  const extended = isAgent || isSkillMd;
  text.split(/\r?\n/).forEach((line, i) => {
    if (exemptLines.has(i + 1)) return;
    const t = line
      .split("~/.config/opencode/scripts/").join("<ABS>/")
      .split("~/.config/opencode/skills/").join("<ABS>/");
    let tok = null;
    if (/opencode\/scripts\//.test(t)) tok = "opencode/scripts/";
    else if (/(^|[\s"'`(\[])scripts\//.test(t)) tok = "scripts/";
    else if (/skills\/mas\//.test(t)) tok = "skills/mas/";
    else if (extended) {
      if (/(^|[\s"'`(\[])\.\//.test(t)) tok = "./";
      else if (/repo opencode\//.test(t)) tok = "repo opencode/";
      else if (/(^|[\s"'`(\[])skills\//.test(t)) tok = "skills/";
      else if (isAgent && /(^|[\s"'`(\[])references\//.test(t)) tok = "references/";
    }
    if (tok) report(abs, i + 1, `non-absolute path ${tok}`, "absolute-path");
  });
}

// --- check C: status vocab ----------------------------------------------------
const ENVELOPE_OK = new Set(["PASS", "FAIL", "PARTIAL", "NO_VERIFICATION", "NO_RESULTS"]);
function checkStatusVocab(abs) {
  if (/verification\.md$/.test(abs)) return;
  const text = readText(abs);
  if (text === null) return;
  text.split(/\r?\n/).forEach((line, i) => {
    const m = line.match(/\bstatus\s*[:=]\s*`?([A-Za-z][\w-]*)/i);
    if (m && !ENVELOPE_OK.has(m[1].toUpperCase())) {
      report(abs, i + 1, `invalid status "${m[1]}" (expected PASS|FAIL|PARTIAL|NO_VERIFICATION|NO_RESULTS)`, "status-vocab");
    }
  });
}

// --- walk -----------------------------------------------------------------
const agentsDir = path.join(ROOT, "agents");
const agentFiles = (listDir(agentsDir) || [])
  .filter((e) => e.isFile() && e.name.endsWith(".md"))
  .map((e) => path.join(agentsDir, e.name));

const skillsDir = path.join(ROOT, "skills");
const skillFiles = [];
for (const e of listDir(skillsDir) || []) {
  if (!e.isDirectory()) continue;
  const f = path.join(skillsDir, e.name, "SKILL.md");
  if (fs.existsSync(f)) skillFiles.push(f);
}

const masRefDir = path.join(ROOT, "skills", "mas", "references");
const masRefFiles = (listDir(masRefDir) || [])
  .filter((e) => e.isFile() && e.name.endsWith(".md"))
  .map((e) => path.join(masRefDir, e.name));

// all markdown under skills/** (recursive) for checks B + C
const allSkillsMd = [];
(function walkSkills(dir) {
  for (const e of listDir(dir) || []) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSkills(p);
    else if (e.isFile() && e.name.endsWith(".md")) allSkillsMd.push(p);
  }
})(skillsDir);

const jsonFile = path.join(ROOT, "opencode.json");

for (const f of agentFiles) checkAgent(f);
checkJsonPerms(jsonFile);
checkConfigKeys(jsonFile);
checkPluginsConfig(jsonFile);
checkPermissionCoverage(jsonFile);
for (const f of agentFiles) checkOrchestratorOnly(f);
checkShellPolicy(jsonFile);
checkGrepScope(jsonFile);
checkGitDiffHole(jsonFile);
checkFallbackOrder(jsonFile);
checkGitGate(jsonFile);
checkShellAllowlist(jsonFile);
for (const f of agentFiles) checkEgressPolicy(f);
for (const f of skillFiles) {
  checkSkill(f);
  checkSkillKeys(f);
}
checkSkillTriggerOwnership(skillFiles);
for (const f of MAS_FILES) checkStepPhrasing(f);
for (const f of agentFiles) {
  if (MAS_FILES.includes(f)) continue;
  checkStepPhrasingNegative(f);
}
checkSharedRules();
checkPluginFiles();
for (const f of [...agentFiles, ...skillFiles, ...masRefFiles]) checkLinks(f);
for (const f of [...agentFiles, ...allSkillsMd]) {
  checkAbsPath(f);
  checkStatusVocab(f);
}

findings.sort((a, b) =>
  a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
);
for (const f of findings) console.log(`${f.file}:${f.line} ${f.reason}`);
const counts = new Map();
for (const f of findings) counts.set(f.rule, (counts.get(f.rule) || 0) + 1);
const byRule = [...counts.entries()]
  .sort((a, b) => (a[0] < b[0] ? -1 : 1))
  .map(([r, c]) => `${r}=${c}`)
  .join(" ");
console.log(`by-rule:${byRule ? " " + byRule : " none"}`);
console.log(`findings:${findings.length}`);
process.exit(findings.length ? 1 : 0);
