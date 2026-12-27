---
name: activitysmith
description: Reach the user on their iPhone or iPad with the ActivitySmith CLI. Send a Push Notification when a task finishes, fails, or needs input, show progress or live numbers on the Lock Screen with Live Activities, ask for the user's approval before an action, schedule sends for later, and update Lock Screen widgets or the app icon badge. Use when the user says things like "notify me when done", "show your progress on my Lock Screen", "ask me before you deploy", "let me pick from my phone", or "remind me in 2 hours".
---

# ActivitySmith

Use this skill to reach the user on their iPhone or iPad when they are away from this conversation.

Run every command with `npx -y activitysmith-cli@latest`, so it always matches these instructions. It needs Node.js 24 or later. Add `--help` to any command to see all its options.

If you already have ActivitySmith MCP tools, such as `send_push_notification`, use those tools instead of the CLI. The guidance below still applies.

## Pick the Right Signal

| What is happening | Use |
| --- | --- |
| Something happened: a task finished, failed, or needs the user | [Push Notification](#push-notifications) |
| Something keeps changing, and the user wants to follow it | [Live Activity](#live-activities) |
| You need the user's answer before you go on | [Approval](#approvals) |
| The user wants it later, not now | [Scheduling](#scheduling) |
| One number should stay in view after the task ends | [Widget metric or badge](#widget-metrics-and-badge) |
| Code should send events without you: CI, a server, a cron job | [API key](#api-keys-for-code) |

For "notify me when done", send one Push Notification at the end. Start a Live Activity only when the user asks to follow along, or when a long task has progress worth showing.

## Before the First Send

1. Check the sign-in:

```bash
npx -y activitysmith-cli@latest auth status
```

2. If it says `Not signed in.`, sign in. The command opens the user's browser and waits for their approval. If no browser can open, it prints a URL for them to visit. Add `--no-browser` to print the URL without trying.

```bash
npx -y activitysmith-cli@latest auth login
```

3. Check that an iPhone or iPad is paired:

```bash
npx -y activitysmith-cli@latest devices list
```

If it prints `No paired devices.`, give the user the App Store link it prints. Ask them to sign in to the app with the same account and allow notifications. Then run `devices list` again.

The sign-in is saved on this computer, so do this once. Where no browser is available, set the `ACTIVITYSMITH_API_KEY` environment variable instead. Never ask the user to paste an API key into chat.

## Push Notifications

Put what happened in the title. Put the result or the next step in the message.

```bash
npx -y activitysmith-cli@latest push \
  --title "Checkout tests pass" \
  --message "Fixed the tax rounding bug. 148 tests pass. Ready for review."
```

Add a link that opens when the user taps the Push Notification:

```bash
npx -y activitysmith-cli@latest push \
  --title "Pull request ready" \
  --message "Checkout refactor, 6 files changed." \
  --redirection "https://github.com/acme/shop/pull/42"
```

More options:

- `--subtitle`: a second line under the title.
- `--actions`: up to 4 buttons, shown on a long press. See [Buttons](#buttons).
- `--media`: an HTTPS link to an image, audio file, or video. It cannot be combined with `--actions`.
- `--icon`: an HTTPS image link to use as the notification icon, such as a logo.
- `--interruption-level`: `passive` adds it silently, `active` is the default, and `time-sensitive` can break through Focus. Use `time-sensitive` only for things the user must see now.
- `--sound`: a bundled sound such as `coin` or `glitch`, or `none`. Leave it out unless the user asks for a sound.
- `--metadata`: a JSON object with details to show in the app, such as `{"branch":"main"}`.

### Replace or Dismiss

Each `push` prints a `Notification ID`. Keep it if the status can change. A replacement swaps the old Push Notification silently instead of stacking a second one:

```bash
npx -y activitysmith-cli@latest push \
  --replace "Xk3pQ8mV2nR7tL9wB4yZ" \
  --title "checkout-api recovered" \
  --message "Error rate is back to normal."
```

Dismiss one that no longer needs attention, for example after the user answered you in the terminal:

```bash
npx -y activitysmith-cli@latest push dismiss "Xk3pQ8mV2nR7tL9wB4yZ"
```

## Live Activities

Pick a short, stable stream key for the thing you track. The first `activity stream` command starts the Live Activity. Run it again with the same key to update it. There is no ID to save. Send the full state each time: title, type, and values.

For a task with known steps:

```bash
npx -y activitysmith-cli@latest activity stream checkout-refactor \
  --title "Checkout refactor" \
  --subtitle "Running tests" \
  --type segmented_progress \
  --number-of-steps 4 \
  --current-step 2
```

End it when the work is done or has failed. Send the full state once more and say what happened in the subtitle:

```bash
npx -y activitysmith-cli@latest activity end-stream checkout-refactor \
  --title "Checkout refactor" \
  --subtitle "Done, 148 tests pass" \
  --type segmented_progress \
  --number-of-steps 4 \
  --current-step 4 \
  --auto-dismiss-minutes 2
```

Choose the type by what you show:

- `segmented_progress`: known steps, such as build, test, deploy.
- `progress`: a percentage, such as 42% of rows imported.
- `timer`: a countdown, or time elapsed.
- `value`: one number, such as revenue today.
- `stats`: up to 8 labeled values.
- `metrics`: two values with bars, such as CPU and memory.
- `alert`: a status message with an icon and a badge.

Read [references/live-activities.md](references/live-activities.md) for an example of each type, plus colors, icons, buttons, sounds, and order.

Update when a step changes, not on every small change. iOS slows down a Live Activity that keeps updating more often than every couple of minutes.

## Approvals

Use this when a step is hard to undo, costs money, or reaches other people. Use it also when the user sets a rule, such as "ask me before you send emails to customers". A rule applies every time: ask right before each matching action.

```bash
npx -y activitysmith-cli@latest approval request "Send the pricing update email to 214 customers?" \
  --approve-label "Send" \
  --reject-label "Don't Send" \
  --timeout 100
```

Act on the exit code:

- `0`, `Approved.`: do the action.
- `1`, rejected, timed out, or cancelled: do not do the action. Tell the user.
- `2`, the request failed: do not do the action. Report the error.
- `3`, `Still pending`: wait again with the approval ID it printed. Repeat until you get another code.
- `4`, `Replied.`: follow the text after `Reply:`. Do not do the original action unless the reply says to.
- `5`, `Chosen:`: do the option after `Option ID:`.

```bash
npx -y activitysmith-cli@latest approval wait apr_Xk3pQ8mV2nR7tL9w --timeout 100
```

Each `--timeout` round costs tokens, because you read the conversation again. If your shell tool can run a command in the background and tell you when it ends, leave out `--timeout` and run it there. The command then waits by itself.

A request expires after 30 minutes. If the user may be away and a late answer is still useful, add `--expires-in 8h`, up to `24h`. If you cannot wait in the background, stop after a few rounds: continue with other work, or tell the user what waits for their answer. Check it later with `approval get <approval-id>`.

The question is the Push Notification title, so keep it short. A tap opens a review screen. Give the user what they need to decide there:

- `--command`: the exact command that waits for approval. Do not shorten it.
- `--details`: context, such as what you did and what happens next.
- `--scope`: where it applies, such as `environment:production`.
- `--git-changes`: a summary of the diff, before a commit, push, or deploy. Add a range such as `main...HEAD`.
- `--link`: a pull request or preview, as `"Pull request=https://github.com/acme/shop/pull/42"`.
- `--screenshot`: a PNG, JPEG, or WebP file of up to 2 MB, for visual changes.
- `--sound`: a bundled sound, if the user picked one for your approvals.

To let the user pick between 2 to 4 approaches, use options instead of approve and reject:

```bash
npx -y activitysmith-cli@latest approval request "How should I fix the failing import?" \
  --option "retry=Retry the 12 failed rows" \
  --option "skip=Skip them and continue" \
  --recommended retry \
  --timeout 100
```

Add `--option-screenshot retry=shots/retry.png` to show a picture of an option.

Check a request with `approval get <approval-id>`. If the action is no longer needed, run `approval cancel <approval-id>`.

## Scheduling

Add `--in` or `--at` to `push`, `activity stream`, or `activity end-stream`. ActivitySmith sends it at that time, so this session can end. Use a delay such as `90s`, `5m`, or `1h30m`, or an exact time with a time zone, up to 30 days ahead.

```bash
npx -y activitysmith-cli@latest push \
  --title "Check the import" \
  --message "It should be finished by now." \
  --in 2h
```

It prints a `Schedule ID`. List what is still waiting, or cancel it:

```bash
npx -y activitysmith-cli@latest scheduled list --status scheduled
npx -y activitysmith-cli@latest scheduled cancel sch_4f2a9c1e7b3d5a8e6c0f1b2d
```

After it goes out, `scheduled get <schedule-id>` shows the result.

## Widget Metrics and Badge

Set the value of a Lock Screen widget. The first value creates the metric:

```bash
npx -y activitysmith-cli@latest metrics update deploy.success_rate 99.9
```

Set its label and format, such as currency or percent, with `metrics create`. It is safe to run again:

```bash
npx -y activitysmith-cli@latest metrics create mrr --label "MRR" --format currency --currency-code USD
```

Show a number on the ActivitySmith app icon. Pass `0` to clear it:

```bash
npx -y activitysmith-cli@latest badge 12
```

## API Keys for Code

Code that runs without you, such as a CI job or a server, needs its own API key. Pipe the key straight into the secret store, so it never appears in chat or in terminal output:

```bash
npx -y activitysmith-cli@latest keys create --name "GitHub Actions" --raw | gh secret set ACTIVITYSMITH_API_KEY
```

The first time, the user approves API key access in the browser. Tell them where you stored the key. Never print or commit it.

## Buttons

Push Notifications take up to 4 buttons in `--actions`. Live Activities take one in `--action`, and some types take a second in `--secondary-action`.

```bash
npx -y activitysmith-cli@latest push \
  --title "Build failed" \
  --message "2 tests fail on main." \
  --actions '[
    { "title": "Open Run", "type": "open_url", "url": "https://github.com/acme/shop/actions/runs/123456789" },
    { "title": "Run Again", "type": "webhook", "url": "https://ci.example.com/hooks/rerun", "method": "POST", "body": { "run": "123456789" } }
  ]'
```

- `open_url` opens a web page, or runs a Shortcut on the user's iPhone with `shortcuts://run-shortcut?name=Open%20Jarvis`. The Shortcut must already exist. Encode spaces in its name as `%20`.
- `webhook` makes ActivitySmith call an HTTPS endpoint.
- Keep button titles to one or two words.

## Tags, Channels, and Team Members

- `--tags "customer-import,user:382"` groups related Push Notifications and Live Activities in history. Use it when the user wants that.
- `--channels "ops"` sends to some people or devices only. Send to the whole account unless the user names a Channel.
- `--users "alex@example.com"` sends a Push Notification only to these team members, by the email each one signs in with. Use it only when the user names a person. It works with `--in` and `--at`, but not with `--channels`.

## Rules

- Send one signal for a result, not one for each step.
- Never do an action that needs approval without `Approved.`, or a `Chosen:` or `Replied.` result that asks for it. One approval covers one action.
- Never put API keys, tokens, or other secrets in a title, message, link, button, or approval.
- Use single quotes around text with a `$`, such as `'$1,240'`. In double quotes, the shell replaces it.
- If a command fails, report the error. Do not run it again without a change.
- Say that something was sent only when the command says so.
