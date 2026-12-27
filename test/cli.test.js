import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { AGENT_ENV_VARS, detectAgent } from "../src/agent.js";

const runCli = (args) =>
  new Promise((resolve, reject) => {
    const runner = `
      globalThis.fetch = async (url, init) => {
        process.stdout.write("CAPTURE:" + JSON.stringify({
          url,
          method: init.method,
          body: init.body ? JSON.parse(init.body) : null
        }) + "\\n");
        return new Response(JSON.stringify({
          success: true,
          activity_id: "activity-1",
          notification_id: "pn-1",
          devices_notified: 1,
          operation: "started"
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      };
      process.argv = ["node", "activitysmith", ...JSON.parse(process.env.CLI_TEST_ARGS)];
      await import("./src/cli.js");
    `;

    const child = spawn(
      process.execPath,
      ["--input-type=module", "--eval", runner],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          CLI_TEST_ARGS: JSON.stringify([
            "--api-key",
            "test",
            "--json",
            ...args,
          ]),
        },
      }
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const capture = stdout
        .split("\n")
        .find((line) => line.startsWith("CAPTURE:"));

      resolve({
        code,
        stdout,
        stderr,
        request: capture ? JSON.parse(capture.slice("CAPTURE:".length)) : null,
      });
    });
  });

test("push accepts comma-separated and repeated tags", async () => {
  const result = await runCli([
    "push",
    "--title",
    "Import complete",
    "--tags",
    "user:382,billing",
    "--tags",
    "customer-import",
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.request.body.tags, [
    "user:382",
    "billing",
    "customer-import",
  ]);
});

test("Live Activity start includes tags", async () => {
  const result = await runCli([
    "activity",
    "start",
    "--title",
    "Customer import",
    "--type",
    "progress",
    "--percentage",
    "20",
    "--tags",
    "user:382,customer-import",
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.request.body.tags, ["user:382", "customer-import"]);
});

test("Live Activity start sends an empty title but requires the field", async () => {
  const flags = await runCli(["activity", "start", "--title", "", "--type", "value", "--value", "1"]);
  assert.equal(flags.code, 0, flags.stderr);
  assert.equal(flags.request.body.content_state.title, "");

  const json = await runCli(["activity", "start", "--content-state", '{"type":"value","title":"","value":"1"}']);
  assert.equal(json.code, 0, json.stderr);
  assert.equal(json.request.body.content_state.title, "");

  const missing = await runCli(["activity", "start", "--content-state", '{"type":"value","value":"1"}']);
  assert.notEqual(missing.code, 0);
  assert.match(missing.stdout, /contentState.title is required/);
  assert.equal(missing.request, null);
});

test("Live Activity stream includes tags", async () => {
  const result = await runCli([
    "activity",
    "stream",
    "customer-import",
    "--title",
    "Customer import",
    "--type",
    "progress",
    "--percentage",
    "60",
    "--tags",
    "user:382,customer-import",
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.request.body.tags, ["user:382", "customer-import"]);
});

test("tags rejects an empty list", async () => {
  const result = await runCli([
    "push",
    "--title",
    "Import complete",
    "--tags",
    ",,",
  ]);

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /tags must contain at least one tag/);
  assert.equal(result.request, null);
});

for (const [type, fields] of Object.entries({
  metrics: { metrics: [{ label: "CPU", value: 20 }] },
  stats: { metrics: [{ label: "Status", value: "Healthy" }] },
  progress: { percentage: 20 },
  segmented_progress: { numberOfSteps: 3, currentStep: 1 },
  timer: { durationSeconds: 60 },
  alert: { message: "Recovered" },
})) {
  test(`${type} accepts icons and badges`, async () => {
    const state = { title: "Status", type, ...fields,
      icon: { symbol: "server.rack", color: "blue" },
      badge: { title: "Production", color: "green" } };
    const result = await runCli(["activity", "stream", "status", "--content-state", JSON.stringify(state)]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.request.body.content_state.icon, state.icon);
    assert.deepEqual(result.request.body.content_state.badge, state.badge);
  });
}

for (const seconds of [0, 30]) {
  for (const form of ["flag", "camel", "snake"]) {
    test(`stream dismissal seconds ${seconds} via ${form}`, async () => {
      const state = { title: "Finished", type: "timer" };
      const args = ["activity", "end-stream", "job"];
      if (form === "flag") args.push("--auto-dismiss-seconds", String(seconds));
      else state[form === "camel" ? "autoDismissSeconds" : "auto_dismiss_seconds"] = seconds;
      state.autoDismissMinutes = 5;
      args.push("--content-state", JSON.stringify(state));
      const result = await runCli(args);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.request.body.content_state.auto_dismiss_seconds, seconds);
      assert.equal(result.request.body.content_state.auto_dismiss_minutes, 5);
      assert.equal(result.request.body.content_state.autoDismissSeconds, undefined);
    });
  }
}

for (const mode of ["stream", "update"]) {
  test(`timer ${mode} preserves duration when omitted`, async () => {
    const args = ["activity", mode];
    if (mode === "stream") args.push("job");
    else args.push("--activity-id", "activity-1");
    args.push("--title", "Still working", "--type", "timer");
    const result = await runCli(args);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.request.body.content_state.duration_seconds, undefined);
    assert.equal(result.request.body.content_state.counts_down, undefined);
  });
}

test("new countdown still requires a duration", async () => {
  const result = await runCli(["activity", "start", "--title", "Job", "--type", "timer"]);
  assert.notEqual(result.code, 0);
  assert.equal(result.request, null);
});

for (const mode of ["stream", "start"]) {
  test(`timer ${mode} sends timer start and end dates`, async () => {
    const args = ["activity", mode];
    if (mode === "stream") args.push("job");
    args.push("--title", "Job", "--type", "timer",
      "--timer-start-at", "2026-11-19T10:00:00+07:00",
      "--timer-end-at", "2026-11-19T03:30:00Z");
    const result = await runCli(args);
    assert.equal(result.code, 0, result.stderr);
    const state = result.request.body.content_state;
    assert.equal(state.timer_start_at, "2026-11-19T03:00:00.000Z");
    assert.equal(state.timer_end_at, "2026-11-19T03:30:00.000Z");
    assert.equal(state.timerStartAt, undefined);
    assert.equal(state.timerEndAt, undefined);
    assert.equal(state.duration_seconds, undefined);
  });
}

test("timer end date alone satisfies a new countdown", async () => {
  const result = await runCli(["activity", "start", "--title", "Job", "--type", "timer",
    "--timer-end-at", "2026-11-19T03:30:00Z"]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.request.body.content_state.timer_end_at, "2026-11-19T03:30:00.000Z");
});

test("content state JSON accepts camelCase timer dates", async () => {
  const result = await runCli(["activity", "start", "--content-state", JSON.stringify({
    title: "Job", type: "timer", timerStartAt: "2026-11-19T03:00:00Z", timerEndAt: "2026-11-19T03:30:00Z" })]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.request.body.content_state.timer_start_at, "2026-11-19T03:00:00.000Z");
  assert.equal(result.request.body.content_state.timer_end_at, "2026-11-19T03:30:00.000Z");
});

test("rejects duration seconds with a timer end date", async () => {
  const result = await runCli(["activity", "stream", "job", "--title", "Job", "--type", "timer",
    "--duration-seconds", "60", "--timer-end-at", "2026-11-19T03:30:00Z"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stdout + result.stderr, /durationSeconds or contentState\.timerEndAt, not both/);
  assert.equal(result.request, null);
});

for (const [form, args] of [
  ["flag", ["--title", "Job", "--type", "timer", "--timer-end-at", "not-a-date"]],
  ["JSON", ["--content-state", JSON.stringify({ title: "Job", type: "timer", timerStartAt: "soon" })]],
]) {
  test(`rejects an invalid timer date via ${form}`, async () => {
    const result = await runCli(["activity", "stream", "job", ...args]);
    assert.notEqual(result.code, 0);
    assert.match(result.stdout + result.stderr, /must be an ISO 8601 date-time/);
    assert.equal(result.request, null);
  });
}

test("rejects negative dismissal seconds before sending", async () => {
  const result = await runCli(["activity", "end-stream", "job", "--title", "Done",
    "--type", "timer", "--auto-dismiss-seconds", "-1"]);
  assert.notEqual(result.code, 0);
  assert.equal(result.request, null);
});

test("icons still validate their symbol", async () => {
  const result = await runCli(["activity", "stream", "job", "--content-state",
    JSON.stringify({title: "Job", type: "progress", percentage: 20, icon: {color: "blue"}})]);
  assert.notEqual(result.code, 0);
  assert.equal(result.request, null);
});

const streamTagArgs = ["activity", "stream", "job", "--title", "Job", "--type", "progress", "--percentage", "50"];

test("clear-tags sends an explicit empty array", async () => {
  const result = await runCli([...streamTagArgs, "--clear-tags"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.request.body.tags, []);
});

test("omitting tag options preserves existing stream tags", async () => {
  const result = await runCli(streamTagArgs);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(Object.hasOwn(result.request.body, "tags"), false);
});

for (const options of [["--tags", "billing", "--clear-tags"], ["--clear-tags", "--tags", "billing"]]) {
  test(`conflicting tag options fail before sending: ${options.join(" ")}`, async () => {
    const result = await runCli([...streamTagArgs, ...options]);
    assert.notEqual(result.code, 0);
    assert.equal(result.request, null);
    assert.match(result.stdout + result.stderr, /Use either --tags or --clear-tags/);
  });
}

test("clear-tags is unavailable for new Push Notifications", async () => {
  const result = await runCli(["push", "--title", "Done", "--clear-tags"]);
  assert.notEqual(result.code, 0);
  assert.equal(result.request, null);
});

for (const operation of ["update", "end"]) {
  const args = ["activity", operation, "--activity-id", "test-id", "--title", "Job", "--type", "progress", "--percentage", "50"];
  for (const [flags, tags] of [[[], undefined], [["--tags", "billing,production"], ["billing", "production"]], [["--clear-tags"], []]]) {
    test(`${operation} preserves, replaces or clears Tags: ${flags.join(" ")}`, async () => {
      const result = await runCli([...args, ...flags]);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.deepEqual(result.request.body.tags, tags);
      assert.equal(Object.hasOwn(result.request.body, "tags"), tags !== undefined);
    });
  }
  test(`${operation} rejects conflicting Tags flags before sending`, async () => {
    const result = await runCli([...args, "--tags", "billing", "--clear-tags"]);
    assert.notEqual(result.code, 0);
    assert.equal(result.request, null);
  });
}


for (const args of [
  ["push", "--title", "Job"],
  ["activity", "start", "--title", "Job", "--type", "progress", "--percentage", "50"],
  ["activity", "stream", "job", "--title", "Job", "--type", "progress", "--percentage", "50"],
  ...["update", "end"].map(op => ["activity", op, "--activity-id", "a", "--title", "Job", "--percentage", "50"]),
]) {
  for (const metadata of [{}, {order: "382", ready: false, count: 0, empty: "", ratio: 1.25}]) {
    test(`${args.slice(0, 2).join(" ")} serializes Metadata ${JSON.stringify(metadata)}`, async () => {
      const result = await runCli([...args, "--metadata", JSON.stringify(metadata)]);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.deepEqual(result.request.body.metadata, metadata);
      assert.equal(result.request.body.content_state?.metadata, undefined);
    });
  }
}
for (const metadata of ["null", "[]", '{"nested":{}}', '{"value":null}', '{"__proto__":"bad"}']) {
  test(`invalid Metadata rejected before sending: ${metadata}`, async () => {
    const result = await runCli(["push", "--title", "Job", "--metadata", metadata]);
    assert.notEqual(result.code, 0);
    assert.equal(result.request, null);
  });
}


for (const url of ["http://example.com", "https://example.com", "shortcuts://run-shortcut?name=Test", "spotify://", "spotify:track:123", "custom-app://item/42?q=a%20b", "x-safari-https://example.com"]) {
  test(`Push Notification accepts external destination ${url}`, async () => {
    const action = {title:"Open", type:"open_url", url};
    const result = await runCli(["push", "--title", "Job", "--redirection", url, "--actions", JSON.stringify([action])]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    const expected = /^https?:/.test(url) ? new URL(url).toString() : url;
    assert.equal(result.request.body.redirection, expected);
    assert.equal(result.request.body.actions[0].url, expected);
  });
}
for (const url of ["javascript:alert(1)", "file:///tmp/file", "activitysmith://internal", "data:text/plain,test", "spotify://a\nb"]) {
  test(`Push Notification rejects blocked destination ${url}`, async () => {
    const result = await runCli(["push", "--title", "Job", "--redirection", url]);
    assert.notEqual(result.code, 0); assert.equal(result.request, null);
  });
}
for (const [type,url,valid] of [["open_url","http://example.com",true], ["open_url","x-safari-https://example.com",true], ["open_url","spotify://",true], ["open_url","spotify:track:123",true], ["open_url","activitysmith://dismiss",false], ["open_url","javascript:alert(1)",false], ["webhook","http://example.com",false], ["webhook","spotify://",false]]) {
  test(`Live Activity ${type} URL policy ${url}`, async () => {
    const result = await runCli([...streamTagArgs, "--action", JSON.stringify({title:"Open",type,url})]);
    assert.equal(result.code === 0, valid, result.stdout + result.stderr);
  });
}
test("Live Activity open_url actions send dismiss_after_action", async () => {
  const action = {title:"Open Spotify",type:"open_url",url:"spotify://",dismiss_after_action:true};
  const result = await runCli([...streamTagArgs, "--action", JSON.stringify(action), "--secondary-action", JSON.stringify({...action, dismiss_after_action:false})]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.deepEqual(result.request.body.action, action);
  assert.equal(result.request.body.secondary_action.dismiss_after_action, false);
});
for (const action of [{title:"Ack",type:"webhook",url:"https://example.com/hook",dismiss_after_action:true}, {title:"Open",type:"open_url",url:"spotify://",dismiss_after_action:"yes"}]) {
  test(`Live Activity rejects dismiss_after_action ${JSON.stringify(action.dismiss_after_action)} on ${action.type}`, async () => {
    const result = await runCli([...streamTagArgs, "--action", JSON.stringify(action)]);
    assert.notEqual(result.code, 0); assert.equal(result.request, null);
  });
}
for (const flags of [[], ["--tags","finished", "--metadata",'{"ready":false,"count":0}'], ["--clear-tags","--metadata","{}"]]) {
  test(`end-stream history fields ${flags.join(" ")}`, async () => {
    const result = await runCli(["activity","end-stream","job",...flags]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    if (flags[0] === "--clear-tags") { assert.deepEqual(result.request.body.tags, []); assert.deepEqual(result.request.body.metadata, {}); }
    if (flags[0] === "--tags") { assert.deepEqual(result.request.body.tags, ["finished"]); assert.deepEqual(result.request.body.metadata, {ready:false,count:0}); }
  });
}
test("end-stream rejects conflicting Tags flags", async () => {
  const result = await runCli(["activity","end-stream","job","--tags","finished","--clear-tags"]);
  assert.notEqual(result.code,0); assert.equal(result.request,null);
});

for (const value of ['$1,240', '0007', '', 0, -12.75]) {
  test(`Value preserves ${JSON.stringify(value)} through JSON`, async () => {
    const result = await runCli(['activity', 'stream', 'revenue', '--content-state', JSON.stringify({title:'Revenue', type:'value', value})]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.request.body.content_state.value, value);
  });
}
for (const value of ['$1,240', '0007', '0']) {
  test(`Value flag preserves ${value}`, async () => {
    const result = await runCli(['activity', 'stream', 'revenue', '--title', 'Revenue', '--type', 'value', '--value', value]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.request.body.content_state.value, value);
  });
}
for (const value of [undefined, null, true, {}, []]) {
  test(`Value rejects ${JSON.stringify(value)}`, async () => {
    const result = await runCli(['activity', 'stream', 'revenue', '--content-state', JSON.stringify({title:'Revenue', type:'value', value})]);
    assert.notEqual(result.code, 0);
    assert.equal(result.request, null);
  });
}

for (const level of ['passive', 'active', 'time-sensitive']) {
  test(`push serializes icon and ${level} interruption level`, async () => {
    const result = await runCli(['push', '--title', 'GitHub', '--subtitle', 'Build status', '--icon', 'https://example.com/github.png', '--interruption-level', level, '--channels', 'ops']);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.request.body.icon, 'https://example.com/github.png');
    assert.equal(result.request.body.interruption_level, level);
    assert.equal(result.request.body.subtitle, 'Build status');
    assert.deepEqual(result.request.body.target, {channels: ['ops']});
  });
}

test('push omits icon and interruption level by default', async () => {
  const result = await runCli(['push', '--title', 'Test']);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!Object.hasOwn(result.request.body, 'icon'));
  assert.ok(!Object.hasOwn(result.request.body, 'interruption_level'));
});

test('push rejects invalid interruption levels and non-HTTPS icons before transport', async () => {
  for (const args of [['--interruption-level', 'critical'], ['--interruption-level', 'timeSensitive'], ['--interruption-level', 'default'], ['--icon', 'http://example.com/icon.png']]) {
    const result = await runCli(['push', '--title', 'Test', ...args]);
    assert.notEqual(result.code, 0);
    assert.equal(result.request, null);
  }
});

const soundCommands = [
  ["push", "--title", "Deploy finished"],
  ["activity", "start", "--title", "Deploy", "--type", "progress", "--percentage", "20"],
  ["activity", "update", "--activity-id", "a", "--title", "Deploy", "--percentage", "50"],
  ["activity", "end", "--activity-id", "a", "--title", "Deploy", "--percentage", "100"],
  ["activity", "stream", "deploy", "--title", "Deploy", "--type", "progress", "--percentage", "50"],
  ["activity", "end-stream", "deploy"],
];
for (const args of soundCommands) {
  const name = args.slice(0, 2).join(" ");
  for (const sound of ["chime", "default", "none", "legacy-sound"]) {
    test(`${name} sends --sound ${sound}`, async () => {
      const result = await runCli([...args, "--sound", sound]);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.equal(result.request.body.sound, sound);
      assert.equal(result.request.body.content_state?.sound, undefined);
    });
  }
  test(`${name} omits sound by default`, async () => {
    const result = await runCli(args);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal(Object.hasOwn(result.request.body ?? {}, "sound"), false);
  });
  test(`${name} rejects an empty or too long --sound before sending`, async () => {
    for (const sound of ["", "  ", "x".repeat(51)]) {
      const result = await runCli([...args, "--sound", sound]);
      assert.notEqual(result.code, 0);
      assert.equal(result.request, null);
      assert.match(result.stdout + result.stderr, /sound must be 1-50 characters/);
    }
  });
}

const relevanceScoreCommands = [
  ["activity", "start", "--title", "Deploy", "--type", "progress", "--percentage", "20"],
  ["activity", "update", "--activity-id", "a", "--title", "Deploy", "--percentage", "50"],
  ["activity", "stream", "deploy", "--title", "Deploy", "--type", "progress", "--percentage", "50"],
];
for (const args of relevanceScoreCommands) {
  const name = args.slice(0, 2).join(" ");
  for (const score of [80, 0]) {
    test(`${name} sends --relevance-score ${score} as a number`, async () => {
      const result = await runCli([...args, "--relevance-score", String(score)]);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.equal(result.request.body.relevance_score, score);
      assert.equal(result.request.body.content_state?.relevance_score, undefined);
    });
  }
  test(`${name} omits relevance_score by default`, async () => {
    const result = await runCli(args);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal(Object.hasOwn(result.request.body ?? {}, "relevance_score"), false);
  });
  test(`${name} rejects an invalid --relevance-score before sending`, async () => {
    for (const score of ["-1", "101", "abc"]) {
      const result = await runCli([...args, "--relevance-score", score]);
      assert.notEqual(result.code, 0);
      assert.equal(result.request, null);
      assert.match(result.stdout + result.stderr, /relevance-score must be a number from 0 to 100/);
    }
  });
}

test("end-stream with only --sound sends just the sound", async () => {
  const result = await runCli(["activity", "end-stream", "deploy", "--sound", "bell"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.request.method, "DELETE");
  assert.deepEqual(result.request.body, { sound: "bell" });
});

test("push --replace silently replaces a sent push notification", async () => {
  const result = await runCli([
    "push",
    "--replace",
    "pn-1",
    "--title",
    "Answered from desk",
    "--message",
    "No input needed",
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.request.method, "PUT");
  assert.match(result.request.url, /\/push-notification\/pn-1$/);
  assert.deepEqual(result.request.body, {
    title: "Answered from desk",
    message: "No input needed",
  });
});

test("push --replace rejects options that only apply to new sends", async () => {
  for (const extra of [["--channels", "ops"], ["--users", "alex@example.com"], ["--interruption-level", "passive"], ["--sound", "chime"]]) {
    const result = await runCli(["push", "--replace", "pn-1", "--title", "Done", ...extra]);

    assert.notEqual(result.code, 0);
    assert.match(result.stdout + result.stderr, /cannot be combined with --replace/);
    assert.equal(result.request, null);
  }
});

test("push --users sends only to the named team members", async () => {
  const result = await runCli([
    "push",
    "--title",
    "Invoice paid",
    "--users",
    " alex@example.com, sam@example.com ,",
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.match(result.request.url, /\/push-notification$/);
  assert.deepEqual(result.request.body, {
    title: "Invoice paid",
    target: { users: ["alex@example.com", "sam@example.com"] },
  });
});

test("push --users works with --in and --at", async () => {
  const later = await runCli(["push", "--title", "Standup", "--users", "alex@example.com", "--in", "5m"]);
  assert.equal(later.code, 0, later.stderr);
  assert.deepEqual(later.request.body, {
    title: "Standup",
    target: { users: ["alex@example.com"] },
    send_in_seconds: 300,
  });

  const at = await runCli(["push", "--title", "Standup", "--users", "alex@example.com", "--at", "2027-01-05T09:00:00Z"]);
  assert.equal(at.code, 0, at.stderr);
  assert.deepEqual(at.request.body, {
    title: "Standup",
    target: { users: ["alex@example.com"] },
    send_at: "2027-01-05T09:00:00.000Z",
  });
});

test("push --users cannot be combined with --channels", async () => {
  for (const args of [["--users", "alex@example.com", "--channels", "ops"], ["--channels", "ops", "--users", "alex@example.com"]]) {
    const result = await runCli(["push", "--title", "Done", ...args]);

    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /option '--users <emails>' cannot be used with option '--channels <channels>'/);
    assert.equal(result.request, null);
  }
});

test("push --users rejects an empty value", async () => {
  for (const value of ["", ",", " , ,"]) {
    const result = await runCli(["push", "--title", "Done", "--users", value]);

    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /users must contain at least one team member email/);
    assert.equal(result.request, null);
  }
});

test("push dismiss clears a sent push notification", async () => {
  const result = await runCli(["push", "dismiss", "pn-1"]);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.request.method, "POST");
  assert.match(result.request.url, /\/push-notification\/pn-1\/dismiss$/);
});

test("push dismiss needs a notification ID and no title", async () => {
  const missing = await runCli(["push", "dismiss"]);
  assert.notEqual(missing.code, 0);
  assert.equal(missing.request, null);
});

test("push still requires a title when sending", async () => {
  const result = await runCli(["push", "--message", "No title"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stdout + result.stderr, /--title/);
  assert.equal(result.request, null);
});

// Runs the CLI with a fake API that answers every request with `response` and records the requests.
// Tests run inside coding agents too; clear their markers so requests stay predictable.
const cliUrl = new URL("../src/cli.js", import.meta.url).href;
const withoutAgentEnv = (env) => Object.fromEntries(Object.entries(env).filter(([key]) => !AGENT_ENV_VARS.includes(key)));

// `routes` maps a URL path suffix to its response; other requests get `response` with `status`.
const runCliWithApi = (args, { response, status = 200, routes = {}, env = {}, cwd = process.cwd() }) =>
  new Promise((resolve, reject) => {
    const runner = `
      const routes = JSON.parse(process.env.CLI_TEST_ROUTES);
      globalThis.fetch = async (url, init) => {
        const raw = init.body && typeof init.body !== "string";
        process.stdout.write("CAPTURE:" + JSON.stringify({
          url,
          method: init.method,
          headers: init.headers,
          body: raw ? { bytes: init.body.length } : init.body ? JSON.parse(init.body) : null
        }) + "\\n");
        const route = Object.keys(routes).find((suffix) => new URL(url).pathname.endsWith(suffix));
        const body = route ? JSON.stringify(routes[route]) : process.env.CLI_TEST_RESPONSE;
        return new Response(body, { status: route ? 200 : Number(process.env.CLI_TEST_STATUS), headers: { "Content-Type": "application/json" } });
      };
      process.argv = ["node", "activitysmith", ...JSON.parse(process.env.CLI_TEST_ARGS)];
      await import(${JSON.stringify(cliUrl)});
    `;
    const child = spawn(process.execPath, ["--input-type=module", "--eval", runner], {
      cwd,
      env: {
        ...withoutAgentEnv(process.env),
        ...env,
        CLI_TEST_ARGS: JSON.stringify(args),
        CLI_TEST_RESPONSE: JSON.stringify(response),
        CLI_TEST_ROUTES: JSON.stringify(routes),
        CLI_TEST_STATUS: String(status),
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      const lines = stdout.split("\n");
      const requests = lines.filter((line) => line.startsWith("CAPTURE:")).map((line) => JSON.parse(line.slice("CAPTURE:".length)));
      const output = lines.filter((line) => line && !line.startsWith("CAPTURE:")).join("\n");
      resolve({ code, stdout: output, stderr, requests });
    });
  });

const signedInConfigDir = async (scope) => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "activitysmith-cli-test-"));
  await writeFile(join(dir, "credentials.json"), JSON.stringify({
    client_id: "https://activitysmith.com/.well-known/oauth-client/activitysmith-cli.json",
    issuer: "https://activitysmith.com",
    resource: "https://activitysmith.com/api",
    token_endpoint: "https://activitysmith.com/oauth/token",
    access_token: "signed-in-token",
    access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    refresh_token: "refresh",
    scope,
    signed_in_at: new Date().toISOString(),
  }));
  return dir;
};

test("devices list reads the paired devices and points to the App Store when there are none", async () => {
  const empty = await runCliWithApi(["--api-key", "test", "devices", "list"], {
    response: { devices: [], meta: { total: 0, limit: 100, offset: 0, has_more: false, next_offset: null, include_inactive: false } },
  });
  assert.equal(empty.code, 0, empty.stderr);
  assert.equal(empty.requests[0].url, "https://activitysmith.com/api/account/devices");
  assert.equal(empty.requests[0].method, "GET");
  assert.equal(empty.requests[0].headers.Authorization, "Bearer test");
  assert.match(empty.requests[0].headers["X-ActivitySmith-SDK"], /^cli-v/);
  assert.match(empty.stdout, /No paired devices/);
  assert.match(empty.stdout, /apps\.apple\.com/);

  const paired = await runCliWithApi(["--api-key", "test", "devices", "--include-inactive"], {
    response: {
      devices: [{ user_email: "you@example.com", device_id: "dev-1", device_type: "ios", is_active: true, device_name: "Adam's iPhone", system_name: "iOS", system_version: "27.0" }],
      meta: { total: 1, limit: 100, offset: 0, has_more: false, next_offset: null, include_inactive: true },
    },
  });
  assert.equal(paired.requests[0].url, "https://activitysmith.com/api/account/devices?include_inactive=true");
  assert.match(paired.stdout, /1 device, 1 active/);
  assert.match(paired.stdout, /Adam's iPhone \(iOS 27\.0, active, you@example\.com\) ID: dev-1/);
});

test("keys create uses the browser sign-in and can print only the key", async () => {
  const dir = await signedInConfigDir("mcp:write api_keys:write");
  const response = { api_key: { public_id: "pub", name: "GitHub Actions", key: "ask_secret", prefix: "ask_secret", scope_mode: "channels", channel_slugs: ["ops"] } };
  const raw = await runCliWithApi(["keys", "create", "--name", "GitHub Actions", "--channels", "ops, alerts", "--raw"], {
    response,
    env: { ACTIVITYSMITH_CONFIG_DIR: dir, ACTIVITYSMITH_API_KEY: "ask_ignored" },
  });
  assert.equal(raw.code, 0, raw.stderr);
  assert.equal(raw.requests[0].url, "https://activitysmith.com/api/account/api-keys");
  assert.equal(raw.requests[0].method, "POST");
  // API keys cannot create keys: the sign-in is used even when ACTIVITYSMITH_API_KEY is set.
  assert.equal(raw.requests[0].headers.Authorization, "Bearer signed-in-token");
  assert.deepEqual(raw.requests[0].body, { name: "GitHub Actions", channels: ["ops", "alerts"] });
  assert.equal(raw.stdout, "ask_secret");
  assert.match(raw.stderr, /Created API key "GitHub Actions"/);

  const shown = await runCliWithApi(["keys", "create", "--name", "GitHub Actions"], { response, env: { ACTIVITYSMITH_CONFIG_DIR: dir } });
  assert.match(shown.stdout, /Key: ask_secret/);
  assert.match(shown.stdout, /only time the key is shown/);
});

const approvalResponse = (status) => ({
  approval: { id: "apr_1", question: "Send the email?", status, expires_at: "2026-10-27T12:30:00.000Z" },
  message: "",
});

test("approval request sends the question and context, then exits 0 when approved", async () => {
  const result = await runCliWithApi(
    [
      "--api-key", "test", "approval", "request", "Send the pricing update email to 214 customers?",
      "--details", "Draft: pricing-update.md", "--approve-label", "Send", "--reject-label", "Don't Send",
      "--command", "node scripts/send-pricing-email.js", "--badge", "Email", "--channels", "ops, founders",
    ],
    { response: approvalResponse("approved") }
  );
  assert.equal(result.code, 0, result.stderr);
  const [create, wait] = result.requests;
  assert.equal(create.url, "https://activitysmith.com/api/approvals");
  assert.equal(create.method, "POST");
  assert.equal(create.headers.Authorization, "Bearer test");
  assert.deepEqual(create.body, {
    question: "Send the pricing update email to 214 customers?",
    details: "Draft: pricing-update.md",
    execution_context: { tool: "shell", command: "node scripts/send-pricing-email.js" },
    scope: { type: "working_directory", value: process.cwd() },
    approve_label: "Send",
    reject_label: "Don't Send",
    target_channel_slugs: ["ops", "founders"],
  });
  assert.match(result.stderr, /Ignoring --badge: approvals are always Push Notifications/);
  assert.equal(wait.url, "https://activitysmith.com/api/approvals/apr_1?wait=45");
  assert.equal(wait.method, "GET");
  assert.match(result.stderr, /Waiting for the decision on the iPhone\. Approval ID: apr_1/);
  assert.equal(result.stdout, "Approved.");
});

test("approval request sends --sound, and omits it by default", async () => {
  for (const sound of ["glitch", "default", "none"]) {
    const result = await runCliWithApi(
      ["--api-key", "test", "approval", "request", "Deploy to production?", "--sound", sound],
      { response: approvalResponse("approved") }
    );
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.requests[0].body.sound, sound);
  }
  const result = await runCliWithApi(
    ["--api-key", "test", "approval", "request", "Deploy to production?"],
    { response: approvalResponse("approved") }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(Object.hasOwn(result.requests[0].body, "sound"), false);
});

test("approval request sends --expires-in as minutes, and omits it by default", async () => {
  const request = (...extra) =>
    runCliWithApi(["--api-key", "test", "approval", "request", "Deploy to production?", ...extra], {
      response: approvalResponse("approved"),
    });
  for (const [duration, minutes] of [["1m", 1], ["45m", 45], ["1h30m", 90], ["8h", 480], ["24h", 1440], ["1d", 1440], ["600", 10]]) {
    const result = await request("--expires-in", duration);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.requests[0].body.expires_in_minutes, minutes, duration);
  }
  assert.equal("expires_in_minutes" in (await request()).requests[0].body, false);

  for (const duration of ["30", "90s", "0m", "24h1m", "2d", "soon"]) {
    const result = await request("--expires-in", duration);
    assert.equal(result.code, 2, duration);
    assert.match(result.stderr, /--expires-in must be/);
    assert.equal(result.requests.length, 0);
  }
});

test("approval request rejects an empty or too long --sound before sending", async () => {
  for (const sound of ["", "  ", "x".repeat(51)]) {
    const result = await runCliWithApi(
      ["--api-key", "test", "approval", "request", "Deploy to production?", "--sound", sound],
      { response: approvalResponse("approved") }
    );
    assert.notEqual(result.code, 0);
    assert.equal(result.requests.length, 0);
  }
});

test("approval request names the coding agent that runs the CLI", async () => {
  const fromClaudeCode = await runCliWithApi(["--api-key", "test", "approval", "request", "Deploy?"], {
    response: approvalResponse("approved"),
    env: { CLAUDECODE: "1", AI_AGENT: "claude-code_2-1-321_agent" },
  });
  assert.equal(fromClaudeCode.code, 0, fromClaudeCode.stderr);
  assert.equal(fromClaudeCode.requests[0].headers["X-ActivitySmith-Agent"], "claude-code");
  assert.equal("agent" in fromClaudeCode.requests[0].body, false);

  const fromTerminal = await runCliWithApi(["--api-key", "test", "approval", "request", "Deploy?"], {
    response: approvalResponse("approved"),
  });
  assert.equal("X-ActivitySmith-Agent" in fromTerminal.requests[0].headers, false);
});

test("push and push --replace name the coding agent that runs the CLI", async () => {
  const response = { success: true, notification_id: "pn_1", devices_notified: 1 };
  const env = { CODEX_THREAD_ID: "thread-1" };
  for (const extra of [[], ["--replace", "pn_1"]]) {
    const result = await runCliWithApi(["--api-key", "test", "push", "--title", "Done", ...extra], { response, env });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.requests[0].headers["X-ActivitySmith-Agent"], "codex");
    assert.equal(result.requests[0].headers.Authorization, "Bearer test");
    assert.match(result.requests[0].headers["X-ActivitySmith-SDK"], /^cli-v/);
  }

  const fromTerminal = await runCliWithApi(["--api-key", "test", "push", "--title", "Done"], { response });
  assert.equal("X-ActivitySmith-Agent" in fromTerminal.requests[0].headers, false);
});

test("detectAgent reads the markers each agent sets", () => {
  assert.equal(detectAgent({}), null);
  assert.equal(detectAgent({ AI_AGENT: "claude-code_2-1-321_agent" }), "claude-code");
  assert.equal(detectAgent({ CLAUDECODE: "1" }), "claude-code");
  assert.equal(detectAgent({ CLAUDECODE: "1", CLAUDE_CODE_IS_COWORK: "1", AI_AGENT: "claude-code_2_agent" }), "claude-cowork");
  assert.equal(detectAgent({ CODEX_THREAD_ID: "t1" }), "codex");
  assert.equal(detectAgent({ CODEX_SANDBOX: "seatbelt" }), "codex");
  assert.equal(detectAgent({ CURSOR_AGENT: "1" }), "cursor");
  assert.equal(detectAgent({ CURSOR_TRACE_ID: "abc" }), "cursor");
  // An agent running inside Cursor's terminal is still that agent.
  assert.equal(detectAgent({ CURSOR_TRACE_ID: "abc", CLAUDECODE: "1" }), "claude-code");
  assert.equal(detectAgent({ CURSOR_TRACE_ID: "abc", CODEX_THREAD_ID: "t1" }), "codex");
  assert.equal(detectAgent({ AI_AGENT: "something-new" }), null);
});

test("approval request exits 1 when the request is rejected, timed out, or cancelled", async () => {
  for (const [status, line] of [["rejected", /^Rejected\./], ["timed_out", /^Timed out\./], ["cancelled", /^Cancelled\./]]) {
    const result = await runCliWithApi(["--api-key", "test", "approval", "request", "Deploy?"], { response: approvalResponse(status) });
    assert.equal(result.code, 1, status);
    assert.match(result.stdout, line);
    assert.deepEqual(result.requests[0].body, { question: "Deploy?", approve_label: "Approve", reject_label: "Reject" });
  }
});

test("approval request exits 3 while still pending after --timeout or with --no-wait", async () => {
  const timedOut = await runCliWithApi(["--api-key", "test", "approval", "request", "Deploy?", "--timeout", "1"], { response: approvalResponse("pending") });
  assert.equal(timedOut.code, 3, timedOut.stderr);
  assert.equal(timedOut.requests[1].url, "https://activitysmith.com/api/approvals/apr_1?wait=1");
  assert.match(timedOut.stdout, /Still pending\. Approval ID: apr_1/);
  assert.match(timedOut.stdout, /activitysmith approval wait apr_1/);

  const noWait = await runCliWithApi(["--api-key", "test", "approval", "request", "Deploy?", "--no-wait"], { response: approvalResponse("pending") });
  assert.equal(noWait.code, 3);
  assert.equal(noWait.requests.length, 1);
  assert.match(noWait.stdout, /Approval requested\. Approval ID: apr_1/);
});

test("approval request validates options before sending", async () => {
  for (const extra of [
    ["--scope", "planet:mars"],
    ["--timeout", "0"],
    ["--option", "Only one"],
    ["--option", "A", "--option", "B", "--option", "C", "--option", "D", "--option", "E"],
    ["--option", "x=A", "--option", "x=B"],
    ["--option", "A", "--option", "B", "--recommended", "z"],
    ["--recommended", "a"],
    ["--option", "A", "--option", "B", "--option-screenshot", "z=shot.png"],
    ["--option", "A", "--option", "B", "--option-screenshot", "a"],
    ["--option", `a=${"x".repeat(81)}`, "--option", "b"],
    ["--link", "Docs=http://example.com"],
    ["--link", "not a url"],
    ["--change", "src/app.ts:12"],
    ["--screenshot", "missing.png"],
    Array.from({ length: 6 }, (_, i) => ["--link", `https://example.com/${i}`]).flat(),
  ]) {
    const result = await runCliWithApi(["--api-key", "test", "approval", "request", "Deploy?", ...extra], { response: approvalResponse("approved") });
    assert.equal(result.code, 2, extra.join(" "));
    assert.equal(result.requests.length, 0, extra.join(" "));
  }
  // Deprecated appearance flags are accepted, ignored, and never sent.
  const scoped = await runCliWithApi(
    ["--api-key", "test", "approval", "request", "Deploy?", "--scope", "environment:production", "--color", "teal", "--delivery", "live_activity", "--icon", "bolt"],
    { response: approvalResponse("approved") }
  );
  assert.equal(scoped.code, 0, scoped.stderr);
  assert.deepEqual(scoped.requests[0].body.scope, { type: "environment", value: "production" });
  assert.equal("appearance" in scoped.requests[0].body, false);
  assert.equal("delivery" in scoped.requests[0].body, false);
  assert.match(scoped.stderr, /Ignoring --delivery, --color, --icon/);
});

test("approval request prints the reply and exits 4", async () => {
  const response = { approval: { ...approvalResponse("replied").approval, reply: "Send it tomorrow at 9 instead.\nSkip the EU list." } };
  for (const command of [["request", "Send the email?"], ["wait", "apr_1"]]) {
    const result = await runCliWithApi(["--api-key", "test", "approval", ...command], { response });
    assert.equal(result.code, 4, result.stderr);
    assert.equal(
      result.stdout,
      "Replied. Read the reply and follow it. Do not run the original action unless the reply says to.\nReply:\nSend it tomorrow at 9 instead.\nSkip the EU list."
    );
  }
  const json = await runCliWithApi(["--api-key", "test", "--json", "approval", "wait", "apr_1"], { response });
  assert.equal(json.code, 4);
  assert.equal(JSON.parse(json.stdout).approval.reply, "Send it tomorrow at 9 instead.\nSkip the EU list.");
});

test("approval request sends options and prints the chosen option with exit 5", async () => {
  const options = [
    { id: "left", label: "Keep the left layout" },
    { id: "right", label: "Use the right layout", recommended: true },
  ];
  const chosen = {
    approval: { ...approvalResponse("chosen").approval, options, selected_option_id: "right", selected_option: options[1] },
  };
  const result = await runCliWithApi(
    ["--api-key", "test", "approval", "request", "Which layout?", "--option", "left=Keep the left layout", "--option", "right=Use the right layout", "--recommended", "right"],
    { response: chosen }
  );
  assert.equal(result.code, 5, result.stderr);
  assert.deepEqual(result.requests[0].body.options, options);
  assert.equal(result.stdout, "Chosen: Use the right layout\nOption ID: right\nDo the chosen option.");

  const defaultIds = await runCliWithApi(
    ["--api-key", "test", "approval", "request", "Retry?", "--option", "Retry the failed jobs", "--option", "Skip them", "--option", "Stop the run"],
    { response: chosen }
  );
  assert.deepEqual(defaultIds.requests[0].body.options.map((option) => option.id), ["a", "b", "c"]);

  const got = await runCliWithApi(["--api-key", "test", "approval", "get", "apr_1"], { response: chosen });
  assert.equal(got.code, 0);
  assert.match(got.stdout, /^Chosen: Use the right layout\nOption ID: right/);
});

test("approval request uploads screenshots once and references their IDs", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "activitysmith-cli-shots-"));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
  await writeFile(join(dir, "left.png"), png);
  await writeFile(join(dir, "right.jpg"), jpeg);
  await writeFile(join(dir, "fake.png"), "not an image");
  await writeFile(join(dir, "big.png"), Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]));

  const result = await runCliWithApi(
    [
      "--api-key", "test", "approval", "request", "Which layout?",
      "--screenshot", "left.png=Left layout",
      "--option", "left=Left", "--option", "right=Right",
      "--option-screenshot", "left=left.png", "--option-screenshot", "right=right.jpg",
    ],
    { cwd: dir, response: approvalResponse("approved"), routes: { "/approvals/screenshots": { screenshot: { id: "scr_1" } } } }
  );
  assert.equal(result.code, 0, result.stderr);
  const uploads = result.requests.filter((request) => request.url.endsWith("/approvals/screenshots"));
  assert.equal(uploads.length, 2);
  assert.equal(uploads[0].headers["Content-Type"], "image/png");
  assert.equal(uploads[0].body.bytes, png.length);
  assert.equal(uploads[1].headers["Content-Type"], "image/jpeg");
  const create = result.requests.find((request) => request.url.endsWith("/approvals"));
  assert.deepEqual(create.body.screenshots, [{ id: "scr_1", title: "Left layout" }, { id: "scr_1" }]);
  assert.deepEqual(create.body.options, [
    { id: "left", label: "Left", screenshot_id: "scr_1" },
    { id: "right", label: "Right", screenshot_id: "scr_1" },
  ]);

  for (const file of ["fake.png", "big.png"]) {
    const rejected = await runCliWithApi(["--api-key", "test", "approval", "request", "Ship?", "--screenshot", file], {
      cwd: dir,
      response: approvalResponse("approved"),
    });
    assert.equal(rejected.code, 2, file);
    assert.equal(rejected.requests.length, 0, file);
  }
});

test("approval request sends changes from git and --change, and links", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "activitysmith-cli-git-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir });
  git("init", "-q");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(dir, "src", "billing"), { recursive: true });
  await writeFile(join(dir, "src", "billing", "app.ts"), "one\ntwo\nthree\n");
  git("add", ".");
  git("commit", "-qm", "init");
  await writeFile(join(dir, "src", "billing", "app.ts"), "one\n2\nthree\nfour\n");
  await writeFile(join(dir, "new file.md"), "hello\n");
  await writeFile(join(dir, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]));
  git("add", "new file.md", "logo.png");

  const result = await runCliWithApi(
    [
      "--api-key", "test", "approval", "request", "Commit these changes?", "--git-changes",
      "--change", "C:/build/out.js:3:0",
      "--link", "Pull request=https://github.com/acme/app/pull/42?tab=files",
      "--link", "https://staging.example.com",
    ],
    { cwd: dir, response: approvalResponse("approved") }
  );
  assert.equal(result.code, 0, result.stderr);
  // The request has only the summary: the counts and the 2 file names.
  assert.deepEqual(result.requests[0].body.changes, {
    files_changed: 4,
    lines_added: 6,
    lines_removed: 1,
    top_files: ["app.ts", "out.js"],
  });
  assert.doesNotMatch(JSON.stringify(result.requests[0].body), /src\/billing|C:\/build/);
  assert.deepEqual(result.requests[0].body.links, [
    { title: "Pull request", url: "https://github.com/acme/app/pull/42?tab=files" },
    { title: "https://staging.example.com", url: "https://staging.example.com" },
  ]);

  const outside = await runCliWithApi(["--api-key", "test", "approval", "request", "Ship?", "--git-changes", "main...nope"], {
    cwd: dir,
    response: approvalResponse("approved"),
  });
  assert.equal(outside.code, 2);
  assert.equal(outside.requests.length, 0);
  assert.match(outside.stderr, /Could not read changes with git/);
});

test("approval request sends no changes when git has none", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "activitysmith-cli-git-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir });
  git("init", "-q");
  await writeFile(join(dir, "app.ts"), "one\n");
  git("add", ".");
  git("commit", "-qm", "init");

  const result = await runCliWithApi(["--api-key", "test", "approval", "request", "Ship?", "--git-changes"], {
    cwd: dir,
    response: approvalResponse("approved"),
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal("changes" in result.requests[0].body, false);
});

test("approval wait, get, and cancel use the approval ID", async () => {
  const waited = await runCliWithApi(["--api-key", "test", "approval", "wait", "apr_1"], { response: approvalResponse("approved") });
  assert.equal(waited.code, 0);
  assert.equal(waited.requests[0].url, "https://activitysmith.com/api/approvals/apr_1?wait=45");

  const got = await runCliWithApi(["--api-key", "test", "approval", "get", "apr_1"], { response: approvalResponse("pending") });
  assert.equal(got.code, 0);
  assert.equal(got.requests[0].url, "https://activitysmith.com/api/approvals/apr_1");
  assert.match(got.stdout, /^Pending\./);

  const cancelled = await runCliWithApi(["--api-key", "test", "approval", "cancel", "apr_1"], { response: approvalResponse("cancelled") });
  assert.equal(cancelled.code, 0);
  assert.equal(cancelled.requests[0].url, "https://activitysmith.com/api/approvals/apr_1/cancel");
  assert.equal(cancelled.requests[0].method, "POST");
  assert.match(cancelled.stdout, /cancelled\. It can no longer be approved/);
});

test("metrics update sends only the value", async () => {
  const result = await runCli(["metrics", "update", "mrr", "42.5"]);

  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.request.method, "POST");
  assert.match(result.request.url, /\/metrics\/mrr\/value$/);
  assert.deepEqual(result.request.body, { value: 42.5 });
});

test("metrics update rejects Metadata options before sending", async () => {
  for (const extra of [["--metadata", "{}"], ["--metadata-file", "metadata.json"]]) {
    const result = await runCli(["metrics", "update", "mrr", "42", ...extra]);

    assert.notEqual(result.code, 0);
    assert.match(result.stdout + result.stderr, /unknown option/);
    assert.equal(result.request, null);
  }
});

test("metrics create sends the metric definition", async () => {
  const result = await runCli([
    "metrics",
    "create",
    "mrr",
    "--label",
    "MRR",
    "--format",
    "currency",
    "--currency-code",
    "USD",
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.request.method, "PUT");
  assert.equal(result.request.url, "https://activitysmith.com/api/metrics/mrr");
  assert.deepEqual(result.request.body, {
    label: "MRR",
    format: "currency",
    currency_code: "USD",
  });
});

test("metrics create without options uses the API defaults", async () => {
  const result = await runCli(["metrics", "create", "deploy.success_rate"]);

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.request.method, "PUT");
  assert.equal(result.request.url, "https://activitysmith.com/api/metrics/deploy.success_rate");
  assert.equal(result.request.body, null);
});

const scheduledSend = (overrides = {}) => ({
  schedule_id: "sch_1",
  kind: "push_notification",
  status: "scheduled",
  status_reason: null,
  send_at: "2027-01-05T09:00:00.000Z",
  stream_key: null,
  request: { title: "Standup in 5 minutes" },
  result: null,
  created_at: "2027-01-05T08:55:00.000Z",
  finished_at: null,
  ...overrides,
});

const scheduledAccepted = (overrides = {}) => ({
  success: true,
  scheduled: true,
  ...scheduledSend(overrides),
  message: "Scheduled for 2027-01-05T09:00:00.000Z",
});

for (const [delay, seconds] of [["300", 300], ["90s", 90], ["5m", 300], ["2h", 7200], ["1h30m", 5400], ["7d", 604800], ["30d", 2592000]]) {
  test(`push --in ${delay} sends send_in_seconds ${seconds}`, async () => {
    const result = await runCli(["push", "--title", "Standup", "--in", delay]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.request.body.send_in_seconds, seconds);
    assert.equal("send_at" in result.request.body, false);
  });
}

for (const delay of ["0", "0s", "31d", "1h30", "abc", "5x", "-5", "1.5h", ""]) {
  test(`push rejects --in ${JSON.stringify(delay)} before sending`, async () => {
    const result = await runCli(["push", "--title", "Standup", "--in", delay]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /--in must/);
    assert.equal(result.request, null);
  });
}

for (const [time, sendAt] of [
  ["2027-01-05T09:00:00Z", "2027-01-05T09:00:00.000Z"],
  ["2027-01-05T11:00:00+02:00", "2027-01-05T09:00:00.000Z"],
  ["2027-01-05 04:00-0500", "2027-01-05T09:00:00.000Z"],
  ["2027-01-05T16:00:00+07", "2027-01-05T09:00:00.000Z"],
  ["2027-01-05t09:00:00z", "2027-01-05T09:00:00.000Z"],
  ["2028-02-29T09:00:00Z", "2028-02-29T09:00:00.000Z"],
]) {
  test(`push --at ${time} sends send_at in UTC`, async () => {
    const result = await runCli(["push", "--title", "Standup", "--at", time]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.request.body.send_at, sendAt);
    assert.equal("send_in_seconds" in result.request.body, false);
  });
}

for (const time of ["2027-01-05T09:00:00", "2027-01-05", "2027-01-05 09:00"]) {
  test(`push rejects --at without a time zone: ${time}`, async () => {
    const result = await runCli(["push", "--title", "Standup", "--at", time]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /--at needs a time zone/);
    assert.equal(result.request, null);
  });
}

// `new Date()` rolls these over (2027-02-30 becomes March 2), so they must fail before sending.
for (const time of ["2027-02-30T09:00:00Z", "2027-02-29T09:00:00Z", "2027-04-31T09:00:00Z", "2027-01-05T24:00:00Z",
  "2027-01-05T09:00:60Z", "2027-01-05T09:00:00+24:00"]) {
  test(`push rejects an --at time that does not exist: ${time}`, async () => {
    const result = await runCli(["push", "--title", "Standup", "--at", time]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /--at is not a date and time that exists/);
    assert.equal(result.request, null);
  });
}

test("push rejects an --at value that is not a time", async () => {
  const result = await runCli(["push", "--title", "Standup", "--at", "tomorrow"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /--at must be an ISO 8601 time with a time zone/);
  assert.equal(result.request, null);
});

for (const args of [["--in", "5m", "--at", "2027-01-05T09:00:00Z"], ["--at", "2027-01-05T09:00:00Z", "--in", "5m"]]) {
  test(`push rejects --in with --at before sending: ${args.join(" ")}`, async () => {
    const result = await runCli(["push", "--title", "Standup", ...args]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /cannot be used with option/);
    assert.equal(result.request, null);
  });
}

test("push --replace cannot be scheduled", async () => {
  const result = await runCli(["push", "--title", "Standup", "--replace", "pn-1", "--in", "5m"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stdout, /--in and --at cannot be combined with --replace/);
  assert.equal(result.request, null);
});

test("push --in prints the scheduled send through the SDK's 202 response", async () => {
  const result = await runCliWithApi(
    ["--api-key", "test", "push", "--title", "Standup in 5 minutes", "--in", "1h30m"],
    { response: scheduledAccepted(), status: 202 }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.requests[0].url, "https://activitysmith.com/api/push-notification");
  assert.equal(result.requests[0].method, "POST");
  assert.deepEqual(result.requests[0].body, { title: "Standup in 5 minutes", send_in_seconds: 5400 });
  assert.equal(
    result.stdout,
    [
      "Push Notification scheduled for 2027-01-05 09:00:00 UTC.",
      "Schedule ID: sch_1",
      "Cancel it with: activitysmith scheduled cancel sch_1",
    ].join("\n")
  );
});

test("push --at --json prints the raw 202 body", async () => {
  const result = await runCliWithApi(
    ["--api-key", "test", "--json", "push", "--title", "Standup in 5 minutes", "--at", "2027-01-05T09:00:00Z"],
    { response: scheduledAccepted(), status: 202 }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.requests[0].body.send_at, "2027-01-05T09:00:00.000Z");
  assert.deepEqual(JSON.parse(result.stdout), scheduledAccepted());
});

test("push without --in or --at sends now and prints the usual output", async () => {
  const result = await runCliWithApi(["--api-key", "test", "push", "--title", "Standup"], {
    response: { success: true, notification_id: "pn-1", devices_notified: 1 },
  });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.requests[0].body, { title: "Standup" });
  assert.match(result.stdout, /^Push sent\./);
});

test("activity stream --at schedules the stream update", async () => {
  const result = await runCliWithApi(
    [
      "--api-key", "test", "activity", "stream", "nightly-backup",
      "--title", "Nightly backup", "--type", "progress", "--percentage", "0",
      "--at", "2027-01-05T09:00:00Z",
    ],
    { response: scheduledAccepted({ kind: "live_activity_stream_set", stream_key: "nightly-backup", request: {} }), status: 202 }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.requests[0].url, "https://activitysmith.com/api/live-activity/stream/nightly-backup");
  assert.equal(result.requests[0].method, "PUT");
  assert.equal(result.requests[0].body.send_at, "2027-01-05T09:00:00.000Z");
  assert.equal(result.requests[0].body.content_state.title, "Nightly backup");
  assert.equal(
    result.stdout,
    [
      "Live Activity stream update scheduled for 2027-01-05 09:00:00 UTC.",
      "Schedule ID: sch_1",
      "Stream key: nightly-backup",
      "Cancel it with: activitysmith scheduled cancel sch_1",
    ].join("\n")
  );
});

test("activity stream rejects --in with --at before sending", async () => {
  const result = await runCli([
    "activity", "stream", "nightly-backup", "--title", "Backup", "--type", "progress", "--percentage", "0",
    "--in", "5m", "--at", "2027-01-05T09:00:00Z",
  ]);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /cannot be used with option/);
  assert.equal(result.request, null);
});

test("activity end-stream --in schedules the end with only the timing field", async () => {
  const result = await runCliWithApi(
    ["--api-key", "test", "activity", "end-stream", "nightly-backup", "--in", "10m"],
    { response: scheduledAccepted({ kind: "live_activity_stream_end", stream_key: "nightly-backup", request: {} }), status: 202 }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.requests[0].url, "https://activitysmith.com/api/live-activity/stream/nightly-backup");
  assert.equal(result.requests[0].method, "DELETE");
  assert.deepEqual(result.requests[0].body, { send_in_seconds: 600 });
  assert.match(result.stdout, /^Live Activity stream end scheduled for 2027-01-05 09:00:00 UTC\./);
});

test("activity end-stream --at keeps the other end fields", async () => {
  const result = await runCli(["activity", "end-stream", "nightly-backup", "--sound", "none", "--at", "2027-01-05T09:00:00Z"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.request.body, { sound: "none", send_at: "2027-01-05T09:00:00.000Z" });
});

test("scheduled list is the default and sends the filters as a query", async () => {
  const response = {
    scheduled: [
      scheduledSend(),
      scheduledSend({ schedule_id: "sch_2", kind: "live_activity_stream_end", stream_key: "nightly-backup", request: {}, send_at: "2027-01-05T10:30:00.000Z" }),
    ],
    meta: { total: 3, limit: 2, offset: 0, has_more: true, next_offset: 2 },
    server_time: "2027-01-05T08:56:00.000Z",
  };
  const result = await runCliWithApi(
    ["--api-key", "test", "scheduled", "--status", "scheduled", "--kind", "push_notification", "--stream-key", "nightly backup", "--limit", "2", "--offset", "0"],
    { response }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.requests[0].url,
    "https://activitysmith.com/api/scheduled?status=scheduled&kind=push_notification&stream_key=nightly+backup&limit=2&offset=0"
  );
  assert.equal(result.requests[0].method, "GET");
  assert.equal(result.requests[0].headers.Authorization, "Bearer test");
  assert.equal(
    result.stdout,
    [
      "3 scheduled sends, showing 2:",
      "SCHEDULE ID  KIND               STATUS     SEND AT                  STREAM KEY OR TITLE",
      "sch_1        Push Notification  scheduled  2027-01-05 09:00:00 UTC  Standup in 5 minutes",
      "sch_2        Live Activity end  scheduled  2027-01-05 10:30:00 UTC  stream nightly-backup",
      "More scheduled sends exist. Run again with --offset 2 to see them.",
    ].join("\n")
  );

  const json = await runCliWithApi(["--api-key", "test", "--json", "scheduled", "list"], { response });
  assert.equal(json.requests[0].url, "https://activitysmith.com/api/scheduled");
  assert.deepEqual(JSON.parse(json.stdout), response);

  const empty = await runCliWithApi(["--api-key", "test", "scheduled", "list"], {
    response: { scheduled: [], meta: { total: 0, limit: 50, offset: 0, has_more: false, next_offset: null }, server_time: "2027-01-05T08:56:00.000Z" },
  });
  assert.equal(empty.stdout, "No scheduled sends.");
});

for (const args of [["--status", "waiting"], ["--kind", "email"], ["--limit", "0"], ["--limit", "101"], ["--offset", "-1"]]) {
  test(`scheduled list rejects ${args.join(" ")} before sending`, async () => {
    const result = await runCliWithApi(["--api-key", "test", "scheduled", "list", ...args], { response: {} });
    assert.notEqual(result.code, 0);
    assert.equal(result.requests.length, 0);
  });
}

test("scheduled get shows the status and result", async () => {
  const response = {
    ...scheduledSend({
      status: "sent",
      finished_at: "2027-01-05T09:00:01.000Z",
      result: { http_status: 200, success: true, notification_id: "pn-9", devices_notified: 2 },
    }),
    server_time: "2027-01-05T09:05:00.000Z",
  };
  const result = await runCliWithApi(["--api-key", "test", "scheduled", "get", "sch_1"], { response });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.requests[0].url, "https://activitysmith.com/api/scheduled/sch_1");
  assert.equal(result.requests[0].method, "GET");
  assert.equal(
    result.stdout,
    [
      "Schedule ID: sch_1",
      "Kind: Push Notification",
      "Status: sent",
      "Send at: 2027-01-05 09:00:00 UTC",
      "Title: Standup in 5 minutes",
      "Finished at: 2027-01-05 09:00:01 UTC",
      "Notification ID: pn-9",
      "Devices notified: 2",
    ].join("\n")
  );
});

test("scheduled cancel deletes the scheduled send", async () => {
  const response = { success: true, ...scheduledSend({ status: "cancelled", status_reason: "cancelled_by_request" }) };
  const result = await runCliWithApi(["--api-key", "test", "scheduled", "cancel", "sch_1"], { response });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.requests[0].url, "https://activitysmith.com/api/scheduled/sch_1");
  assert.equal(result.requests[0].method, "DELETE");
  assert.equal(result.requests[0].body, null);
  assert.equal(
    result.stdout,
    ["Scheduled send cancelled. It will not go out.", "Schedule ID: sch_1", "It was due at: 2027-01-05 09:00:00 UTC"].join("\n")
  );

  const json = await runCliWithApi(["--api-key", "test", "--json", "scheduled", "cancel", "sch_1"], { response });
  assert.deepEqual(JSON.parse(json.stdout), response);
});

test("scheduled get and cancel explain an unknown schedule ID", async () => {
  const notFound = { error: "Scheduled send not found", code: "scheduled_send_not_found", message: "No scheduled send sch_x on this account." };
  for (const command of ["get", "cancel"]) {
    const result = await runCliWithApi(["--api-key", "test", "scheduled", command, "sch_x"], { response: notFound, status: 404 });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^No scheduled send sch_x on this account\. Run activitysmith scheduled list to see your scheduled sends\./);
    assert.match(result.stderr, /Status: 404/);
  }
});

for (const [status, words] of [["sent", "sent"], ["sending", "being sent"], ["cancelled", "cancelled"]]) {
  test(`scheduled cancel explains a send that is already ${words}`, async () => {
    const result = await runCliWithApi(["--api-key", "test", "scheduled", "cancel", "sch_1"], {
      response: { error: "Scheduled send already finished", code: "scheduled_send_not_pending", ...scheduledSend({ status }) },
      status: 409,
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, new RegExp(`^Not cancelled: scheduled send sch_1 is already ${words}\\.`));
    assert.match(result.stderr, /Status: 409/);
  });
}

test("scheduled cancel --json prints the 409 error details", async () => {
  const result = await runCliWithApi(["--api-key", "test", "--json", "scheduled", "cancel", "sch_1"], {
    response: { code: "scheduled_send_not_pending", ...scheduledSend({ status: "sent" }) },
    status: 409,
  });
  assert.equal(result.code, 1);
  const { error } = JSON.parse(result.stdout);
  assert.equal(error.message, "Not cancelled: scheduled send sch_1 is already sent.");
  assert.equal(error.status, 409);
  assert.equal(error.responseBody.code, "scheduled_send_not_pending");
});
