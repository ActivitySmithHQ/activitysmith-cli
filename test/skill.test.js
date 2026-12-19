// Keeps skills/activitysmith in step with the CLI. Agents follow the skill word for word, so its
// examples must run, and a new command or option must be added to the skill or to the lists below.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { AGENT_ENV_VARS } from "../src/agent.js";

const cliPath = path.resolve("src/cli.js");
const COMMAND = "npx -y activitysmith-cli@latest";
const FILES = ["SKILL.md", "references/live-activities.md"];

// On purpose not in the skill: agents rarely need them, and --help shows them.
const LEFT_OUT_COMMANDS = ["auth logout"];
const LEFT_OUT_OPTIONS = [
  "--actions-file", "--action-file", "--secondary-action-file", "--metadata-file", "--metrics-file",
  "--content-state", "--content-state-file", "--clear-tags", "--step-color",
  "--tool", "--change", "--no-wait", "--unit", "--unit-spacing",
  "--kind", "--stream-key", "--limit", "--offset", "--include-inactive",
];
// These open a browser, so the test checks their options without running them.
const OPENS_BROWSER = /(auth login|keys create)/;

const run = (file, args, options = {}) =>
  new Promise((resolve) => {
    execFile(file, args, options, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stdout, stderr })
    );
  });

const skillText = (
  await Promise.all(FILES.map((file) => readFile(path.join("skills/activitysmith", file), "utf8")))
).join("\n");
const examples = [...skillText.matchAll(/^```bash\n([\s\S]*?)^```$/gm)].map((match) => match[1]);
const flagsIn = (text) => new Set(text.match(/(?<![\w-])--[a-z][a-z-]*/g));

// Every command without subcommands of its own, plus `push`, with its help text.
const readCommands = async (parents = []) => {
  const { stdout: help } = await run(process.execPath, [cliPath, ...parents, "--help"]);
  const section = help.split("\nCommands:\n")[1]?.split("\n\n")[0] ?? "";
  const names = [...section.matchAll(/^ {2}([a-z][\w|-]*)/gm)]
    .map((match) => match[1].split("|")[0])
    .filter((name) => name !== "help");
  const children = (await Promise.all(names.map((name) => readCommands([...parents, name])))).flat();
  const own = names.length === 0 || parents.join(" ") === "push" ? [{ name: parents.join(" "), help }] : [];
  return [...own, ...children];
};
const commands = await readCommands();

test("the skill covers every CLI command", () => {
  assert.ok(commands.length > 15, "expected to find the CLI commands in --help");
  const missing = commands
    .map(({ name }) => name)
    .filter((name) => !LEFT_OUT_COMMANDS.includes(name) && !new RegExp(`\\b${name}\\b`).test(skillText));
  assert.deepEqual(missing, []);
});

test("the skill covers every CLI option", () => {
  const covered = flagsIn(skillText);
  const missing = commands.flatMap(({ name, help }) =>
    [...help.matchAll(/^ {2}(?:-\w, )?(--[a-z-]+)(.*(?:\n {4,}.*)*)/gm)]
      .filter(([, flag, rest]) => !/Deprecated/.test(rest) && !covered.has(flag) && !LEFT_OUT_OPTIONS.includes(flag))
      .map(([, flag]) => `${name} ${flag}`)
  );
  assert.deepEqual(missing, []);
});

test("the skill names only options the CLI has", () => {
  const known = flagsIn(commands.map(({ help }) => help).join("\n"));
  assert.deepEqual([...flagsIn(skillText)].filter((flag) => !known.has(flag)), []);
});

test("every example in the skill runs", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "activitysmith-skill-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const preload = path.join(dir, "fetch.mjs");
  await writeFile(preload, `
    import { appendFileSync } from "node:fs";
    globalThis.fetch = async (input, init = {}) => {
      const request = new Request(input, init);
      appendFileSync(process.env.REQUESTS_FILE, JSON.stringify({
        method: request.method, url: request.url, body: await request.text(),
      }) + "\\n");
      return Response.json({
        success: true, notification_id: "pn-1", activity_id: "activity-1", devices_notified: 1,
        devices: [], scheduled: [], approval: { id: "apr_1", status: "approved" },
      });
    };
  `);
  // Stands in for npx, so the examples run in a real shell exactly as an agent would run them.
  const bin = path.join(dir, "bin");
  await mkdir(bin);
  await writeFile(path.join(bin, "npx"), `#!/bin/sh
[ "$1 $2" = "-y activitysmith-cli@latest" ] || exit 97
shift 2
exec "${process.execPath}" --import "${pathToFileURL(preload)}" "${cliPath}" "$@"
`);
  await chmod(path.join(bin, "npx"), 0o755);

  const env = { ...process.env, HOME: dir, XDG_CONFIG_HOME: dir, PATH: `${bin}:${process.env.PATH}`, ACTIVITYSMITH_API_KEY: "test" };
  for (const name of AGENT_ENV_VARS) delete env[name];

  assert.ok(examples.length > 20, "expected to find the examples");
  await Promise.all(examples.map((example, index) =>
    t.test(example.split("\n")[0], async () => {
      assert.ok(example.startsWith(COMMAND), "examples start with the npx command");
      const browserCommand = example.match(OPENS_BROWSER)?.[0];
      if (browserCommand) {
        const { help } = commands.find(({ name }) => name === browserCommand);
        for (const flag of flagsIn(example)) assert.ok(flagsIn(help).has(flag), `${browserCommand} has no ${flag}`);
        return;
      }
      const requestsFile = path.join(dir, `requests-${index}.jsonl`);
      const result = await run("bash", ["-euo", "pipefail", "-c", example], { env: { ...env, REQUESTS_FILE: requestsFile } });
      assert.equal(result.code, 0, result.stderr || result.stdout);
      if (process.env.SKILL_REQUESTS_OUT) {
        const requests = await readFile(requestsFile, "utf8").catch(() => "");
        await writeFile(process.env.SKILL_REQUESTS_OUT, requests, { flag: "a" });
      }
    })
  ));
});
