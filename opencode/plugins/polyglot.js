// opencode/plugins/polyglot.js — containerized language runners (no network, no host env).
import { Plugin } from "@opencode/plugin";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const TIMEOUT_MS = 600000;
const MAX_OUTPUT = 30000;
const MAX_BUFFER = 4 * 1024 * 1024;
const ALLOWED_ROOTS = ["/Users/bmscadmin/personal/", "/Users/bmscadmin/.config/opencode/"];

const SPECS = {
  ts: { imageEnv: "MAS_POLY_IMAGE_TS", imageDefault: "oven/bun:1" },
  rust: { imageEnv: "MAS_POLY_IMAGE_RUST", imageDefault: "rust:1" },
  go: { imageEnv: "MAS_POLY_IMAGE_GO", imageDefault: "golang:1" },
};

const runtime = () => process.env.MAS_POLY_RUNTIME?.trim() || "docker";
const image = (spec) => process.env[spec.imageEnv]?.trim() || spec.imageDefault;

const inputSchema = () => ({
  type: "object",
  properties: {
    argv: { type: "array", items: { type: "string" }, minItems: 1 },
    workdir: { type: "string" },
  },
  required: ["argv", "workdir"],
  additionalProperties: false,
});

const cap = (text) =>
  text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n[truncated ${text.length - MAX_OUTPUT} chars]` : text;

// path.resolve collapses "..", so a resolved path under a root is literally inside it.
const resolveWorkdir = (raw) => {
  if (typeof raw !== "string" || raw.length === 0) return { error: "workdir must be a non-empty string" };
  const resolved = resolve(raw);
  if (!ALLOWED_ROOTS.some((root) => resolved.startsWith(root))) {
    return { error: `workdir is outside allowed roots: ${resolved}` };
  }
  if (!existsSync(resolved)) return { error: `workdir does not exist: ${resolved}` };
  return { path: resolved };
};

const checkArgv = (argv) => {
  if (!Array.isArray(argv) || argv.length === 0) return "argv must be a non-empty array";
  for (const arg of argv) {
    if (typeof arg !== "string") return "argv elements must be strings";
    if (arg.includes("\0")) return "argv must not contain NUL bytes";
  }
  return null;
};

// git commit/push are ask-gated for shell; block them here so lang_* cannot bypass the operator prompt.
const gitWriteError = (argv) => {
  const base = (token) => token.split("/").pop();
  const writes = argv.some((token) => token === "commit" || token === "push");
  if (["sh", "bash"].includes(base(argv[0])) && argv.includes("-c") && /\bgit\s+(commit|push)\b/.test(argv.join(" "))) {
    return "git commit/push must go through the shell permission prompt";
  }
  if (writes && argv.some((token) => base(token) === "git")) {
    return "git commit/push must go through the shell permission prompt";
  }
  return null;
};

// Only fixed -e values are passed; without an -e key docker forwards no host env into the container.
const containerArgv = (spec, workdir, argv) => [
  "run",
  "--rm",
  "--network",
  "none",
  "--security-opt",
  "no-new-privileges",
  "-e",
  "HOME=/tmp",
  "-e",
  "CI=1",
  "-v",
  `${workdir}:/workspace`,
  "-w",
  "/workspace",
  image(spec),
  ...argv,
];

const describe = (bin, { error, stdout, stderr }) => {
  const body = cap(`${stdout ?? ""}${stderr ?? ""}`);
  if (!error) return `exit 0\n${body}`;
  if (error.code === "ENOENT") return `polyglot: runtime not found: ${bin}`;
  if (typeof error.code === "number") return `exit ${error.code}\n${body}`;
  if (error.killed || error.signal) return `exit 124\n${body}\nkilled after ${TIMEOUT_MS}ms`;
  return `exit 1\n${body}\n${error.message}`;
};

const run = (spec, workdir, argv) => {
  const bin = runtime();
  return new Promise((done) => {
    execFile(
      bin,
      containerArgv(spec, workdir, argv),
      { shell: false, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => done(describe(bin, { error, stdout, stderr })),
    );
  });
};

const executeTool = async (spec, input = {}) => {
  const { path, error: workdirError } = resolveWorkdir(input?.workdir);
  if (workdirError) return { content: `exit 2\npolyglot: ${workdirError}` };
  const argv = input?.argv;
  const argvError = checkArgv(argv);
  if (argvError) return { content: `exit 2\npolyglot: ${argvError}` };
  const gitError = gitWriteError(argv);
  if (gitError) return { content: `exit 2\npolyglot: ${gitError}` };
  return { content: await run(spec, path, argv) };
};

export default Plugin.define({
  id: "polyglot",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "lang_ts",
        description: "Run a command in an offline Bun container with the workdir mounted at /workspace.",
        options: { permission: "lang" },
        input: inputSchema(),
        async execute(input = {}) {
          return executeTool(SPECS.ts, input);
        },
      });
      editor.add({
        name: "lang_rust",
        description: "Run a command in an offline Rust container with the workdir mounted at /workspace.",
        options: { permission: "lang" },
        input: inputSchema(),
        async execute(input = {}) {
          return executeTool(SPECS.rust, input);
        },
      });
      editor.add({
        name: "lang_go",
        description: "Run a command in an offline Go container with the workdir mounted at /workspace.",
        options: { permission: "lang" },
        input: inputSchema(),
        async execute(input = {}) {
          return executeTool(SPECS.go, input);
        },
      });
    });
  },
});
