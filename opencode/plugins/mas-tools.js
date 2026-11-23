// opencode/plugins/mas-tools.js — V2 plugin, three tool wrappers over MAS scripts.
//   mas_plan_check      -> ~/.config/opencode/scripts/check-slices.mjs
//   mas_config_validate -> ~/.config/opencode/scripts/validate-mas.mjs
//   mas_envelope_lint   -> ~/.config/opencode/scripts/envelope-lint.mjs
import { Plugin } from "@opencode/plugin";
import { execFile } from "node:child_process";
import os from "node:os";
import { basename } from "node:path";

const SCRIPTS = `${os.homedir()}/.config/opencode/scripts`;
const TIMEOUT_MS = 30000;
const NODE_ON_PATH = "node";

const nodeBinary = () => process.env.MAS_NODE?.trim() || NODE_ON_PATH;

// process.execPath is the host app (the opencode CLI) on some hosts, so it is only a usable
// fallback when the binary it points at is itself node.
const execPathFallback = /^node/i.test(basename(process.execPath)) ? process.execPath : null;

const spawn = (bin, argv) =>
  new Promise((resolve) => {
    execFile(
      bin,
      argv,
      { shell: false, timeout: TIMEOUT_MS },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }),
    );
  });

const describe = (bin, { error, stdout, stderr }) => {
  const body = `${stdout ?? ""}${stderr ?? ""}`;
  if (!error) return `exit 0\n${body}`;
  if (typeof error.code === "number") return `exit ${error.code}\n${body}`;
  if (error.code === "ENOENT") {
    return `exit 127\n${body}\nnode binary "${bin}" not found; install node or set MAS_NODE`;
  }
  if (error.code === "EACCES") {
    return `exit 126\n${body}\nnode binary "${bin}" is not executable; install node or set MAS_NODE`;
  }
  if (error.killed || error.signal) {
    return `exit 124\n${body}\nkilled by ${error.signal ?? "timeout"} after ${TIMEOUT_MS}ms`;
  }
  return `exit 1\n${body}\n${error.message}`;
};

const run = async (script, argv = []) => {
  const scriptPath = `${SCRIPTS}/${script}`;
  let bin = nodeBinary();
  let result = await spawn(bin, [scriptPath, ...argv]);
  if (result.error?.code === "ENOENT" && bin === NODE_ON_PATH && execPathFallback) {
    bin = execPathFallback;
    result = await spawn(bin, [scriptPath, ...argv]);
  }
  return { content: describe(bin, result) };
};

const LANE_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    level: { type: "integer", minimum: 0 },
    mode: { type: "string", enum: ["read", "write"] },
    targets: { type: "array", items: { type: "string" } },
    note: { type: "string" },
  },
  required: ["id", "level", "targets"],
  additionalProperties: false,
};

export default Plugin.define({
  id: "mas-tools",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "mas_plan_check",
        description: "Validate a MAS lane plan via check-slices.mjs.",
        options: { permission: "mas" },
        // The schema advertises the object form on purpose: the host does not decode a root union.
        input: {
          type: "object",
          properties: {
            lanes: { type: "array", minItems: 1, items: LANE_SCHEMA },
            mode: { type: "string", enum: ["read", "write"] },
          },
          required: ["lanes"],
          additionalProperties: false,
        },
        async execute(input = {}) {
          const lanes = Array.isArray(input) ? input : input?.lanes;
          if (!Array.isArray(lanes) || lanes.length === 0) {
            return { content: "exit 2\nmas_plan_check expects a non-empty array of { id, level, targets } lanes" };
          }
          const malformed = lanes.find(
            (lane) =>
              !lane ||
              typeof lane.id !== "string" ||
              typeof lane.level !== "number" ||
              !Array.isArray(lane.targets),
          );
          if (malformed) {
            return { content: "exit 2\nmas_plan_check lane must be an object with id, level and targets" };
          }
          return run("check-slices.mjs", [JSON.stringify(lanes)]);
        },
      });
      editor.add({
        name: "mas_config_validate",
        description: "Validate the MAS config via validate-mas.mjs.",
        options: { permission: "mas" },
        input: { type: "object", properties: {}, additionalProperties: false },
        async execute() {
          return run("validate-mas.mjs");
        },
      });
      editor.add({
        name: "mas_envelope_lint",
        description: "Lint an MAS envelope via envelope-lint.mjs.",
        options: { permission: "mas" },
        input: {
          type: "object",
          properties: {
            input: { type: "string" },
            inputFile: { type: "string" },
            selftest: { type: "boolean" },
          },
          additionalProperties: false,
        },
        async execute({ input, inputFile, selftest } = {}) {
          const argv = selftest
            ? ["--selftest"]
            : inputFile
              ? ["--input-file", inputFile]
              : input
                ? ["--input", input]
                : [];
          return run("envelope-lint.mjs", argv);
        },
      });
    });
  },
});
