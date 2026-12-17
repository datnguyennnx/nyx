import { Plugin } from "@opencode/plugin";

// Whole-segment secret names only, so KEY alone is not treated as a secret.
const SECRET_ENV_RE = /(^|_)(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|AUTH)(_|$)/i;
const KEEP_ENV = Object.freeze([
  "PATH", "HOME", "PWD", "OLDPWD", "SHELL", "TERM", "LANG",
  "USER", "LOGNAME", "TMPDIR", "TMP", "TEMP", "SHLVL",
]);

// Shell commands that can dump env or read well-known credential paths.
const SHELL_ENV_RE = /\b(printenv|env)\b(?![-_a-z])|\bnode\s+-e\b|\bnode\s+--eval\b|process\.env/i;
const SHELL_SECRET_RE = /(\.ssh\b|\.aws\b|\.gnupg\b|service\.json|auth\.json|\.git-credentials|\.netrc|\.env\b)/i;

// Secret-bearing path names, checked only for read/glob/edit resources.
const SECRET_PATH_RE = /(^|\/)(\.env(\.|$)|\.ssh(\/|$)|\.aws(\/|$)|\.gnupg(\/|$)|[^\/]*\.pem$|[^\/]*\.key$|[^\/]*credential[^\/]*$|[^\/]*secret[^\/]*$|service\.json$|auth\.json$|\.git-credentials$|\.netrc$)/i;

const toText = (value) => {
  try {
    return typeof value === "string" ? value : String(value);
  } catch {
    return "";
  }
};

const deny = (ev, message) => {
  ev.effect = "deny";
  ev.message = message;
};

export default Plugin.define({
  id: "mas-guard",
  async setup(ctx) {
    ctx.shell.hook("create.before", (input) => {
      if (!input || !input.env) return;
      for (const key of Object.keys(input.env || {})) {
        if (SECRET_ENV_RE.test(key) && !KEEP_ENV.includes(key)) delete input.env[key];
      }
    });

    ctx.permission.hook("evaluate", (ev) => {
      if (!ev || ev.effect === "deny") return;
      const resources = Array.isArray(ev.resources) ? ev.resources : [];
      if (ev.action === "shell") {
        for (const raw of resources) {
          const r = toText(raw);
          if (SHELL_ENV_RE.test(r) || SHELL_SECRET_RE.test(r)) {
            deny(ev, "mas-guard: env or secret access blocked");
            return;
          }
        }
        return;
      }
      if (ev.action === "read" || ev.action === "glob" || ev.action === "edit") {
        for (const raw of resources) {
          if (SECRET_PATH_RE.test(toText(raw))) {
            deny(ev, "mas-guard: secret path blocked");
            return;
          }
        }
      }
    });
  },
});
