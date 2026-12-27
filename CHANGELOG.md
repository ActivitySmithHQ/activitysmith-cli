## 1.27.0

Adds `--expires-in` to `approval request`. Choose how long the user can answer, from `1m` to `24h`. Without it, a request still expires after 30 minutes.

## 1.26.0

Adds `--users` to `activitysmith push`. Pass team member emails to send a Push Notification only to those people, right away or with `--in` or `--at`. It cannot be combined with `--channels`.

## 1.25.0

Adds scheduling. Add `--in 5m` or `--at 2027-01-05T09:00:00Z` to `push`, `activity stream`, or `activity end-stream` to send it later, up to 30 days ahead. Use `scheduled list`, `scheduled get`, and `scheduled cancel` to check on a scheduled send or cancel it before it goes out.

## 1.24.0

Adds `--sound` to `approval request`, so each agent can ask for approval with its own sound.

## 1.23.0

Adds `--relevance-score` to Live Activity start, update, and stream commands, so the Live Activity with the highest score shows first in the Dynamic Island and on the Lock Screen.

## 1.22.0

Live Activity `open_url` buttons can now open installed apps through their URL scheme, such as `spotify://` or `claude://code`. Add `"dismiss_after_action": true` to an `open_url` button in `--action` or `--secondary-action` to end the Live Activity when someone taps it.

## 1.21.0

Adds `--sound` to `push` and to every `activity` command. Pass one of the 30 sounds bundled with the ActivitySmith app, such as `--sound coin`, `default` for the sound picked in the app, or `none` for no sound.

## 1.20.1

Approval requests with `--git-changes` now show a simpler summary of your changes: how many files changed, the lines added and removed, and the 2 most changed files.

## 1.20.0

New and improved approvals. Your agent can now show you more before you decide, like screenshots, changed files, and links, and you can answer with more than yes or no. Pick one of several options, or write a reply, and the agent gets your answer right away.

## 1.19.0

Push Notifications and approval requests now name the coding agent that runs the CLI. From Claude Code, Codex, or Cursor, a Push Notification without `--icon` shows that agent's icon, and an approval arrives as "Claude Code needs your approval" with the Claude icon instead of "ActivitySmith CLI". The CLI reads the agent from the environment it sets and sends it as the `X-ActivitySmith-Agent` header. Commands run from a plain terminal send nothing new.

## 1.18.1

`activitysmith activity start` now accepts an empty Live Activity title, such as `--title ""`, so you can leave the title row blank. The title is still required, so leaving it out still fails before anything is sent.

## 1.18.0

Adds `activitysmith push dismiss` to clear a Push Notification you already sent from the Lock Screen and Notification Center, using the Notification ID from its send output. History keeps it. Also adds `activitysmith metrics create` to create a Lock Screen Widget metric and set its label and format, such as currency or percent.

## 1.17.0

Adds approvals. Your agents can now ask for your approval before they act, such as sending an email or deploying. `activitysmith approval request` shows the request on your iPhone and waits for your answer. It exits with code 0 only when you approve, so the agent continues only after that. `approval wait`, `approval get`, and `approval cancel` work with a request you already sent.

## 1.16.0

Adds two commands so a coding agent can finish setup on its own. `activitysmith devices list` shows the iPhones and iPads paired to your account, and points to the App Store when none is paired. `activitysmith keys create` creates an API key for CI, servers, and scripts with the browser sign-in; the first time, it asks you to approve API key access in the browser. Add `--raw` to print only the key, so it can go straight into a secret store.

## 1.15.0

Adds browser sign-in. Run `activitysmith auth login`, approve access in your browser, and commands work without an API key. `activitysmith auth status` shows how the CLI authenticates, and `activitysmith auth logout` disconnects it from your account. `--api-key` and `ACTIVITYSMITH_API_KEY` still work and take precedence, so CI pipelines can keep using API keys.

## 1.14.0

Adds the ability to replace a Push Notification you already sent with a new one.

## 1.13.0

Adds custom icons and interruption levels for Push Notifications. Set `--icon` to show a service logo or avatar on the notification, and `--interruption-level` to deliver it as `passive`, `active`, or `time-sensitive`.

## 1.12.0

Adds the new `value` Live Activity type.

## 1.11.0

This version adds support for Metadata and iOS deep links, and expands Tags support when updating or ending Live Activities.

## 1.10.0

### New Features

- **New Feature: Tags** — Organize and filter your Push Notification and Live Activity history using one or more tags.

## 1.9.0

### New Features

- **New Feature: App Icon Badge Count** - Show MRR, user counts, stock prices, and more on your ActivitySmith app icon.
