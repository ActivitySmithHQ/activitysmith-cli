# ActivitySmith CLI

[Documentation](https://activitysmith.com/docs/sdks/cli)

## Installation

Install the ActivitySmith CLI globally with npm:

```bash
npm install -g activitysmith-cli
```

## Agent Skill

Install the ActivitySmith skill to teach your agent when and how to use the CLI. It works with Claude Code, Codex, Grok Build, and other agents that support skills.

```bash
npx -y skills@latest add ActivitySmithHQ/activitysmith-cli --skill activitysmith
```

Then ask your agent in plain words:

- "Notify me when the tests pass."
- "Show your progress on my Lock Screen."
- "Ask me before you deploy to production."
- "Remind me about this pull request in 2 hours."

The skill runs the CLI with `npx`, so you do not need to install the CLI first. The first time, your agent opens your browser so you can sign in.

To get the latest version of the skill, update it:

```bash
npx -y skills@latest update activitysmith
```

## Quickstart

1. Run `activitysmith auth login` and approve access in your browser.
2. Run `activitysmith devices list` to check that your iPhone is paired.
3. Run `activitysmith --help` to inspect available commands.

```bash
activitysmith auth login

activitysmith devices list

activitysmith push --title "Hello"
```

## Authentication

### Sign in with your browser

`activitysmith auth login` opens your browser to the ActivitySmith approval screen. Select **Approve**. The CLI saves the sign-in to `~/.config/activitysmith/credentials.json` with owner-only file permissions, and every command then uses it. No API key is created.

```bash
activitysmith auth login
```

If no browser can open, for example over SSH, the CLI prints the sign-in URL. Open it in any browser. After you approve, paste the address the browser lands on back into the terminal.

```bash
activitysmith auth login --no-browser
```

The CLI appears under AI Agents in the ActivitySmith web app. Select **Disconnect** there to stop it immediately on every machine.

Check how the CLI authenticates. Secrets are never printed:

```bash
activitysmith auth status
```

Sign out to disconnect the CLI and remove the saved sign-in from this machine:

```bash
activitysmith auth logout
```

Set `ACTIVITYSMITH_CONFIG_DIR` to save the sign-in in a different directory.

### Use an API key

1. [Create an API key](https://activitysmith.com/app/keys)
2. Set `ACTIVITYSMITH_API_KEY` or pass `--api-key` per command.

Use an API key for CI pipelines, servers, and other machines where nobody can approve a browser sign-in. The CLI uses `--api-key` first, then `ACTIVITYSMITH_API_KEY`, then the sign-in from `activitysmith auth login`.

Use the environment variable when you want the cleanest shell scripts:

```bash
export ACTIVITYSMITH_API_KEY="YOUR-API-KEY"

activitysmith --help
```

Or pass the key directly:

```bash
activitysmith --api-key "YOUR-API-KEY" push --title "Hello"
```

### Create an API key from the CLI

Create an API key for CI, servers, and scripts without opening the web app. The command uses the browser sign-in. The first time, it opens your browser so you can approve API key access.

```bash
activitysmith keys create --name "GitHub Actions"
```

The key is shown only once. Add `--raw` to print only the key, then pipe it straight into a secret store. The key never appears in your terminal:

```bash
activitysmith keys create --name "GitHub Actions" --raw | gh secret set ACTIVITYSMITH_API_KEY
```

Add `--channels` to limit the key to some Channels:

```bash
activitysmith keys create --name "Ops alerts" --channels ops,alerts
```

An API key cannot create another key. This command always uses the browser sign-in, even when `ACTIVITYSMITH_API_KEY` is set.

## Push Notifications

### Send a Push Notification

Send an immediate notification for a completed task or event.

![Push Notification example](https://cdn.activitysmith.com/printkit/notification.png)

```bash
activitysmith push \
  --title "Build Failed 🚨" \
  --message "CI pipeline failed on main branch" \
  --subtitle "main"
```

### Custom Push Notification Icons

![Push Notifications with custom icons](https://cdn.activitysmith.com/features/push-notifications-with-custom-icons.png)

Set `--icon` to a publicly accessible HTTPS image URL to show a logo or avatar alongside a smaller ActivitySmith app icon. Host the image anywhere, such as on your own website or CDN. With a custom icon, iOS may omit the subtitle from the notification.

```bash
activitysmith push \
  --title 'MRR just crossed $10,000 🎉' \
  --message "Up 18% this month from 31 new subscriptions." \
  --icon "https://example.com/icons/stripe.png"
```

### Rich Push Notifications with Media

![Rich Push Notification with image](https://cdn.activitysmith.com/features/rich-push-notification-with-image-v2.png)

```bash
activitysmith push \
  --title "Homepage ready" \
  --message "Your agent finished the redesign." \
  --media "https://cdn.example.com/homepage-v2.png"
```

Attach images, videos, or audio to your Push Notifications. Press and hold the notification to preview the media.

![Rich Push Notification with audio](https://cdn.activitysmith.com/features/rich-push-notification-with-audio-v2.png)

What will work:

- direct image URL: `.jpg`, `.png`, `.gif`, etc.
- direct audio file URL: `.mp3`, `.m4a`, etc.
- direct video file URL: `.mp4`, `.mov`, etc.
- URL that responds with a proper media `Content-Type`, even if the path has no extension

`--media` cannot be combined with `--actions`.

### Push Notifications with Redirection

Open a web page, run an iOS Shortcut, or open an app when someone taps the notification. `--redirection` supports:

- **HTTP/HTTPS:** Web pages, e.g. `https://example.com`
- **Shortcuts:** Run Jarvis with `shortcuts://run-shortcut?name=Jarvis` <!-- full-width -->
- **App deep links:** Installed apps or specific content within them
  - **Spotify:** A track, e.g. `spotify:track:6rqhFgbbKwnb9MLmUQDhG6`
  - **Termius:** `termius://` to open the app
  - **Claude:** `claude://code` to open the Code tab
  - **ChatGPT:** `chatgpt://` to open the app <!-- Verify ChatGPT URL scheme on iOS before publishing -->

```bash
activitysmith push \
  --title "Homepage ready" \
  --message "Your agent finished the redesign." \
  --redirection "https://github.com/acme/web/pull/482"
```

### Actionable Push Notifications

![Actionable Push Notification with redirection and actions](https://cdn.activitysmith.com/features/actionable-push-notifications-2.png)

`open_url` actions open a web page, run an iOS Shortcut, or open an app when someone taps the button. Supported links:

- **HTTP/HTTPS:** Web pages, e.g. `https://example.com`
- **Shortcuts:** Run Jarvis with `shortcuts://run-shortcut?name=Jarvis` <!-- full-width -->
- **App deep links:** Installed apps or specific content within them
  - **Spotify:** A track, e.g. `spotify:track:6rqhFgbbKwnb9MLmUQDhG6`
  - **Termius:** `termius://` to open the app
  - **Claude:** `claude://code` to open the Code tab
  - **ChatGPT:** `chatgpt://` to open the app <!-- Verify ChatGPT URL scheme on iOS before publishing -->

Webhooks are executed by the ActivitySmith backend and must use HTTPS.

```bash
activitysmith push \
  --title "Build Failed 🚨" \
  --message "CI pipeline failed on main branch" \
  --actions '[
    {
      "title": "Open Build",
      "type": "open_url",
      "url": "https://github.com/org/repo/actions/runs/123456789"
    },
    {
      "title": "Chat with Jarvis",
      "type": "open_url",
      "url": "shortcuts://run-shortcut?name=Jarvis"
    },
    {
      "title": "Create Incident",
      "type": "webhook",
      "url": "https://hooks.example.com/incidents/create",
      "method": "POST",
      "body": {
        "service": "payments-api",
        "severity": "high",
        "source": "activitysmith-cli"
      }
    }
  ]'
```

You can also save the JSON array above as `actions.json` and load it from a file:

```bash
activitysmith push \
  --title "Build Failed 🚨" \
  --message "CI pipeline failed on main branch" \
  --actions-file "./actions.json"
```

### Interruption Levels

![Time Sensitive Push Notification](https://cdn.activitysmith.com/features/time-sensitive-push-notifications-v2.png)

Use `--interruption-level` to choose how urgently iOS presents a Push Notification. Omit it for normal delivery. Explicit `active` has the same behavior as the default.

| Value | Behavior |
| --- | --- |
| `passive` | Appears quietly in the notification list, without sound or waking the screen. |
| `active` | Normal delivery, subject to the device's notification settings and Focus. This is the default. |
| `time-sensitive` | Can bypass Scheduled Summary and Focus when the user allows Time Sensitive Notifications for ActivitySmith. |

See Apple's [interruption levels](https://developer.apple.com/documentation/usernotifications/unnotificationinterruptionlevel) for the system behavior.

#### Passive

```bash
activitysmith push \
  --title "Daily summary" \
  --message "All scheduled jobs completed successfully." \
  --interruption-level "passive"
```

#### Active (default)

```bash
activitysmith push \
  --title "Deployment complete" \
  --message "Your latest changes are live." \
  --interruption-level "active"
```

Removing the interruption level from this example produces the same delivery behavior.

#### Time Sensitive

```bash
activitysmith push \
  --title "🚨 checkout-api is down" \
  --message "500 errors on 62% of requests. Customers can't complete payments." \
  --interruption-level "time-sensitive"
```

### Push Notification Sounds

Use `--sound` to choose the sound a Push Notification plays. Omit it to play the Push Notifications sound picked in the ActivitySmith app under Settings > Sounds.

| Value | Behavior |
| --- | --- |
| `default` | Plays the sound picked on the device. This is the same as omitting `--sound`. |
| `none` | Plays no sound. |
| A sound name | Plays one of the sounds bundled with the app: `arrive`, `bell`, `bells`, `bitflip`, `bloom`, `callout`, `chime`, `coin`, `corrupt`, `crest`, `cue`, `ding`, `drop`, `ember`, `emblem`, `flourish`, `glimmer`, `glint`, `glitch`, `lantern`, `nightfall`, `nudge`, `pixel`, `pop`, `signal`, `streak`, `tally`, `wand`, `whoosh`, or `zip`. |

Passive Push Notifications play no sound.

```bash
activitysmith push \
  --title "💸 New sale" \
  --message "Pro plan, \$29/month" \
  --sound "coin"
```

### Replace a Push Notification

Every `push` prints a `Notification ID`. Pass it to `--replace` to update a Push Notification you already sent, for example when an incident you alerted on is resolved. The replacement takes the old notification's place on the Lock Screen and in history instead of stacking a second one. It arrives silently, without sound or waking the screen, and goes to the same recipients as the original, so `--channels` and `--interruption-level` don't apply.

```bash
activitysmith push \
  --title "🚨 checkout-api is down" \
  --message "500 errors on 62% of requests."
# Notification ID: Xk3pQ8mV2nR7tL9wB4yZ

activitysmith push \
  --replace "Xk3pQ8mV2nR7tL9wB4yZ" \
  --title "✅ checkout-api recovered" \
  --message "Error rate is back to normal. Incident resolved."
```

### Dismiss a Push Notification

Pass the `Notification ID` to `push dismiss` when a Push Notification no longer needs attention, for example after you answered an agent's question somewhere else.

Dismissing clears it from the Lock Screen and Notification Center on every device it was sent to. History keeps it.

Devices clear the notification in the background, so it can take a moment.

```bash
activitysmith push \
  --title "🙋 Agent needs your input" \
  --message "Approve the database migration?"
# Notification ID: Xk3pQ8mV2nR7tL9wB4yZ

activitysmith push dismiss "Xk3pQ8mV2nR7tL9wB4yZ"
```

## Live Activities

Choose the Live Activity type that matches what you want to show:

![Value Live Activity showing revenue with a growth badge](https://cdn.activitysmith.com/features/value-live-activity.png)

**Value**: Show a single value on your Lock Screen, such as revenue, a queue count, or a temperature.

![Stats Live Activity with six labeled sales metrics](https://cdn.activitysmith.com/features/stats-live-activity.png)

**Stats**: Show up to 8 labeled values on your Lock Screen, from revenue and orders to uptime and conversion.

![Alert Live Activity showing a customer reactivation update](https://cdn.activitysmith.com/features/alert-live-activity.png)

**Alert**: Show status updates with a clear message, badge, and icon. When you add an action button, `color` controls the button tint.

![Metrics Live Activity with CPU and memory values](https://cdn.activitysmith.com/features/metrics-live-activity-start.png)

**Metrics**: Track two related values with segmented bars, such as CPU and memory.

![Segmented Progress Live Activity showing a workflow step](https://cdn.activitysmith.com/features/update-live-activity.png)

**Segmented Progress**: Show progress through a known set of steps, like build, test, deploy, and verify.

![Progress Live Activity showing percentage completion](https://cdn.activitysmith.com/features/progress-live-activity.png)

**Progress**: Show percentage progress for jobs that move continuously toward completion.

![Timer Live Activity showing a benchmark run countdown](https://cdn.activitysmith.com/features/timer-live-activity.png)

**Timer**: Count down from a duration, or count up from 00:00 while a job runs.

### Start & Update Live Activity

Use a stable `stream_key` to identify the metric, job, deployment, or system you want to keep visible. The first `activity stream` command starts the Live Activity. Later commands with the same `stream_key` update it.

> [!WARNING]
> iOS limits how often a Live Activity can update. Short bursts that end, like deployment steps, are fine. If one Live Activity keeps updating more often than every couple of minutes, iOS throttles it until the budget refills, roughly an hour, even though the API still returns `200`. [Learn more](https://activitysmith.com/docs/live-activities#update-frequency-and-ios-limits)

#### Value

![Value Live Activity example](https://cdn.activitysmith.com/features/value-live-activity.png)

```bash
activitysmith activity stream revenue-today \
  --content-state '{
    "title": "Revenue",
    "type": "value",
    "value": "$1,240",
    "color": "green",
    "icon": { "symbol": "dollarsign.circle", "color": "green" },
    "badge": { "title": "↑ 18%", "color": "purple" }
  }'
```

Send a string or number in `value`. Strings keep their formatting, including currency symbols, units, and decimal places.

#### Stats

![Stats Live Activity example](https://cdn.activitysmith.com/features/stats-live-activity.png)

```bash
activitysmith activity stream sales-hourly \
  --content-state '{
    "title": "Sales",
    "subtitle": "last hour",
    "type": "stats",
    "metrics": [
      { "label": "Revenue", "value": "$2430", "color": "blue" },
      { "label": "Orders", "value": "37", "color": "green" },
      { "label": "Conversion", "value": "4.8%", "color": "magenta" },
      { "label": "Avg Order", "value": "$65.68", "color": "yellow" },
      { "label": "Refunds", "value": "$84", "color": "red" },
      { "label": "New Buyers", "value": "18", "color": "cyan" }
    ]
  }'
```

#### Alert

![Alert Live Activity example](https://cdn.activitysmith.com/features/alert-live-activity.png)

```bash
activitysmith activity stream customer-ops \
  --content-state '{
    "title": "Reactivation",
    "message": "Lumen came back after 2 weeks",
    "type": "alert",
    "icon": {
      "symbol": "cloud.sun",
      "color": "yellow"
    },
    "badge": {
      "title": "Customer",
      "color": "magenta"
    }
  }'
```

#### Metrics

![Metrics Live Activity example](https://cdn.activitysmith.com/features/metrics-live-activity-start.png)

```bash
activitysmith activity stream prod-web-1 \
  --content-state '{
    "title": "Server Health",
    "subtitle": "prod-web-1",
    "type": "metrics",
    "metrics": [
      { "label": "CPU", "value": 9, "unit": "%" },
      { "label": "MEM", "value": 45, "unit": "%" }
    ]
  }'
```

#### Segmented Progress

![Segmented Progress Live Activity example](https://cdn.activitysmith.com/features/update-live-activity.png)

```bash
activitysmith activity stream nightly-backup \
  --content-state '{
    "title": "Nightly Backup",
    "subtitle": "upload archive",
    "type": "segmented_progress",
    "numberOfSteps": 3,
    "currentStep": 2
  }'
```

#### Progress

![Progress Live Activity example](https://cdn.activitysmith.com/features/progress-live-activity.png)

```bash
activitysmith activity stream search-reindex \
  --content-state '{
    "title": "Search Reindex",
    "subtitle": "catalog-v2",
    "type": "progress",
    "percentage": 42
  }'
```

#### Timer

![Timer Live Activity example](https://cdn.activitysmith.com/features/timer-live-activity.png)

```bash
activitysmith activity stream benchmark-run \
  --content-state '{
    "title": "Benchmark Run",
    "subtitle": "sampling",
    "type": "timer",
    "durationSeconds": 300,
    "color": "cyan"
  }'
```

For a countdown, send `durationSeconds`. Leave it out on later updates to preserve the running timer. Supplying a new duration restarts the countdown.

To start at 00:00 and count up, set `countsDown` to `false` and leave out `durationSeconds`.

To count down to a set time, send `timerEndAt` instead of `durationSeconds`. If the timer started earlier, also send `timerStartAt`. The progress bar then shows the time already gone.

```bash
activitysmith activity stream nightly-backup \
  --content-state '{
    "title": "Nightly Backup",
    "subtitle": "uploading archive",
    "type": "timer",
    "timerStartAt": "2026-11-19T01:00:00Z",
    "timerEndAt": "2026-11-19T02:00:00Z"
  }'
```

### End Live Activity

Call `activity end-stream` with the same `stream_key` to dismiss the Live Activity. You can include final values before it is removed. Use `--auto-dismiss-seconds` or `--auto-dismiss-minutes` to delay dismissal. Use `0` for immediate dismissal. Seconds take precedence if both are set. JSON content state also accepts `autoDismissSeconds` or `auto_dismiss_seconds`.

```bash
activitysmith activity end-stream prod-web-1 \
  --auto-dismiss-seconds 30 \
  --content-state '{
    "title": "Server Health",
    "subtitle": "prod-web-1",
    "type": "metrics",
    "metrics": [
      { "label": "CPU", "value": 7, "unit": "%" },
      { "label": "MEM", "value": 38, "unit": "%" }
    ]
  }'
```

### Icons and Badges

Add more context to Live Activities with icons and badges.

#### Icon

```bash
activitysmith activity stream prod-web-1 \
  --content-state '{
    "title": "Server Health",
    "type": "metrics",
    "metrics": [
      { "label": "CPU", "value": 18, "unit": "%" },
      { "label": "MEM", "value": 42, "unit": "%" }
    ],
    "icon": { "symbol": "server.rack", "color": "blue" }
  }'
```

The `icon.symbol` value is an Apple SF Symbol name. Browse the catalog in the ActivitySmith iOS app under Settings > SF Symbols.

#### Badge

```bash
activitysmith activity stream nightly-backup \
  --content-state '{
    "title": "Nightly Database Backup",
    "type": "segmented_progress",
    "numberOfSteps": 3,
    "currentStep": 2,
    "badge": { "title": "S3", "color": "cyan" }
  }'
```

### Colors

Choose from these colors for the Live Activity accent, including progress bars and action buttons, or apply them to an individual icon or badge:

`lime`, `green`, `cyan`, `blue`, `purple`, `magenta`, `red`, `orange`, `yellow`, `gray`

### Actions

![Metrics Live Activity with action](https://cdn.activitysmith.com/features/metrics-live-activity-action.png)

Live Activities can include an action button.

- `open_url`: Open a web page, run an iOS Shortcut, or open an app
- `webhook`: Trigger a backend GET/POST workflow

#### Open URL action

Open a web page, run an iOS Shortcut, or open an app when someone taps the button. Supported links:

- **HTTP/HTTPS:** Web pages, e.g. `https://example.com`
- **Shortcuts:** Run Jarvis with `shortcuts://run-shortcut?name=Jarvis` <!-- full-width -->
- **App deep links:** Installed apps or specific content within them
  - **Spotify:** A track, e.g. `spotify:track:6rqhFgbbKwnb9MLmUQDhG6`
  - **Termius:** `termius://` to open the app
  - **Claude:** `claude://code` to open the Code tab
  - **ChatGPT:** `chatgpt://` to open the app <!-- Verify ChatGPT URL scheme on iOS before publishing -->

```bash
activitysmith activity stream prod-web-1 \
  --content-state '{
    "title": "Server Health",
    "subtitle": "prod-web-1",
    "type": "metrics",
    "metrics": [
      { "label": "CPU", "value": 76, "unit": "%" },
      { "label": "MEM", "value": 52, "unit": "%" }
    ]
  }' \
  --action '{
    "title": "Dashboard",
    "type": "open_url",
    "url": "https://status.example.com/servers/prod-web-1"
  }'
```

#### Apple Shortcut action

```bash
activitysmith activity stream prod-web-1 \
  --content-state '{
    "title": "Server Health",
    "subtitle": "prod-web-1",
    "type": "metrics",
    "metrics": [
      { "label": "CPU", "value": 76, "unit": "%" },
      { "label": "MEM", "value": 52, "unit": "%" }
    ]
  }' \
  --action '{
    "title": "Chat with Jarvis",
    "type": "open_url",
    "url": "shortcuts://run-shortcut?name=Jarvis"
  }'
```

#### End after the tap

Set `dismiss_after_action` on an `open_url` button to end the Live Activity when someone taps it. The button opens its link, then the Live Activity ends.

```bash
activitysmith activity stream agent-review \
  --content-state '{
    "title": "Review Ready",
    "message": "Claude finished the checkout refactor.",
    "type": "alert",
    "color": "green"
  }' \
  --action '{
    "title": "Open Claude",
    "type": "open_url",
    "url": "claude://code",
    "dismiss_after_action": true
  }'
```

#### Webhook action

```bash
activitysmith activity stream search-reindex \
  --content-state '{
    "title": "Reindexing product search",
    "subtitle": "Shard 7 of 12",
    "type": "segmented_progress",
    "numberOfSteps": 12,
    "currentStep": 7
  }' \
  --action '{
    "title": "Pause Reindex",
    "type": "webhook",
    "url": "https://ops.example.com/hooks/search/reindex/pause",
    "method": "POST",
    "body": {
      "job_id": "reindex-2026-03-19",
      "requested_by": "activitysmith-cli"
    }
  }'
```

#### Secondary action

![Segmented Progress Live Activity with View Logs and Rollback buttons](https://cdn.activitysmith.com/features/live-activity-guide/secondary-action.png)

Use `--secondary-action` when you want a second button beside the primary `--action`.

The secondary action button is supported for `value`, `alert`, `segmented_progress`, and `progress` Live Activities. Both buttons use the same `open_url`, `webhook`, and Apple Shortcut payload shapes.

```bash
activitysmith activity stream deploy-payments-api \
  --content-state '{
    "title": "Deploying payments-api",
    "subtitle": "Running database migrations",
    "type": "segmented_progress",
    "numberOfSteps": 5,
    "currentStep": 3,
    "color": "blue",
    "icon": { "symbol": "shippingbox", "color": "purple" },
    "badge": { "title": "Prod", "color": "green" }
  }' \
  --action '{
    "title": "View Logs",
    "type": "open_url",
    "url": "https://ci.example.com/deploys/482"
  }' \
  --secondary-action '{
    "title": "Rollback",
    "type": "webhook",
    "url": "https://deploy.example.com/hooks/rollback",
    "method": "POST",
    "body": {
      "service": "payments-api",
      "deploy_id": "482"
    }
  }'
```

### Live Activity Sounds

Starting a Live Activity plays the Live Activities sound picked in the ActivitySmith app. Updates and ends are silent. Set `--sound` on a start, update, or end to choose its sound, with the same values as [Push Notification Sounds](#push-notification-sounds). A sound on an update or end plays only while the screen is on. Use it for moments that need attention, such as a failed step.

```bash
activitysmith activity stream deploy-api \
  --content-state '{
    "title": "Deploying API",
    "subtitle": "Step 3 failed",
    "type": "segmented_progress",
    "numberOfSteps": 4,
    "currentStep": 3,
    "color": "red"
  }' \
  --sound "glitch"
```

### Live Activity Priority

When several Live Activities run at once, iOS shows one in the Dynamic Island and lists the rest on the Lock Screen. Set `--relevance-score` when you start or update a Live Activity to choose the order. Send a number from 0 to 100. Higher numbers show first. Leave it out, and iOS picks the order. The score changes only the order. Every Live Activity is still delivered. A Live Activity keeps its score until you send a new one.

```bash
activitysmith activity stream deploy-api \
  --content-state '{
    "title": "Deploying API",
    "subtitle": "Step 2 of 4",
    "type": "segmented_progress",
    "numberOfSteps": 4,
    "currentStep": 2
  }' \
  --relevance-score 90
```

## Lock Screen Widgets

![Lock screen widgets](https://cdn.activitysmith.com/features/lock-screen-widgets.png)

ActivitySmith lets you display any value on your Lock Screen with widgets - SaaS metrics, revenue, signups, uptime, habits, or anything else you want to track. Send a value to a metric key, add a widget to your Lock Screen, and it fetches the latest value automatically.

Use the metric key to update its value. The first value creates the metric.

```bash
activitysmith metrics update deploy.success_rate 99.9
```

String metric values work too.

```bash
activitysmith metrics update prod.status healthy
```

### Create a metric

Use `create` to set the label and how widgets show the value, such as currency, percent, or a unit. Omitted fields keep their current values, so you can call it every time your app starts.

```bash
activitysmith metrics create mrr \
  --label MRR \
  --format currency \
  --currency-code USD

activitysmith metrics update mrr 12450
```

You can also create and edit metrics in the [web app](https://activitysmith.com/app/widgets).

![Create widget metric](https://cdn.activitysmith.com/features/create-widget-metric-v2.png)

## App Icon Badge

![ActivitySmith app icon with an App Icon Badge](https://cdn.activitysmith.com/features/badge-count.png)

Show the number you care about on your ActivitySmith app icon. Track MRR, a customer count, a stock price, or any other value you want to keep in view.

App Icon Badge requires Push Notifications enabled. On your iPhone, open Settings > ActivitySmith > Notifications and turn on Allow Notifications.

### Set or update the badge value

```bash
activitysmith badge 8333
```

### Clear the badge

Pass `0` to clear the badge.

```bash
activitysmith badge 0
```

## Scheduling

Send a Push Notification or a Live Activity update later instead of right now. ActivitySmith stores the request and sends it at the time you pick, so your terminal or script does not need to stay open. See [Scheduling](https://activitysmith.com/docs/scheduling) for how scheduled sends work.

### Schedule a Push Notification

Add `--in` to send it after a delay. It takes seconds, such as `300`, or a duration, such as `90s`, `5m`, `2h`, or `1h30m`:

```bash
activitysmith push \
  --title "Standup in 5 minutes" \
  --in 5m
# Push Notification scheduled for 2027-01-05 09:00:00 UTC.
# Schedule ID: sch_4f2a9c1e7b3d5a8e6c0f1b2d
```

Nothing is sent yet. Keep the Schedule ID to check on it or cancel it.

To send at an exact time, use `--at` instead with an ISO 8601 time with a time zone. Choose a time up to 30 days ahead. Use `--in` or `--at`, not both.

```bash
activitysmith push \
  --title "Your trial ends tomorrow" \
  --at 2027-01-05T09:00:00Z
```

### Schedule Live Activity Updates

`activity stream` and `activity end-stream` take the same flags. This starts a 15-minute timer in one minute and ends it 16 minutes from now:

```bash
activitysmith activity stream standup-timer \
  --title "Standup" \
  --type timer \
  --duration-seconds 900 \
  --in 1m

activitysmith activity end-stream standup-timer \
  --in 16m
```

Updates to the same stream go out in order of their send times.

### List and Cancel Scheduled Sends

List what is still waiting:

```bash
activitysmith scheduled list --status scheduled
```

Filter by `--status`, `--kind`, or `--stream-key`.

Cancel a scheduled send before it goes out:

```bash
activitysmith scheduled cancel sch_4f2a9c1e7b3d5a8e6c0f1b2d
```

After it goes out, `scheduled get` shows the result, such as the Notification ID it created:

```bash
activitysmith scheduled get sch_4f2a9c1e7b3d5a8e6c0f1b2d
```

## Approvals

Let your agents ask for your approval before they act, such as sending an email to customers or deploying to production. The request reaches your iPhone as a Time Sensitive Push Notification. Tap it to open the request on a review screen in the ActivitySmith app. Approve or reject it, or write a reply. The agent waits for your answer and continues only when you approve.

```bash
activitysmith approval request "Send the pricing update email to 214 customers?" \
  --approve-label "Send" \
  --reject-label "Don't Send"
```

When you approve, the command prints `Approved.` and exits with code `0`. The agent, or a script, runs the action only after that:

```bash
activitysmith approval request "Deploy to production?" --approve-label "Deploy" && ./deploy.sh
```

Exit codes for `approval request` and `approval wait`:

- `0`: Approved. Continue with the action.
- `1`: Rejected, timed out, or cancelled. Do not continue.
- `2`: The request failed, for example because no device is paired.
- `3`: Still pending after `--timeout`, or sent with `--no-wait`.
- `4`: Replied. The reply text follows `Reply:`. Follow the reply instead of the original action.
- `5`: Chosen. The chosen option follows `Chosen:` and `Option ID:`. Do that option.

### Show the exact command

Add `--command` with the exact command that waits for approval. The review screen shows the command and the current directory:

```bash
activitysmith approval request "Run the database migration?" \
  --approve-label "Migrate" \
  --command "npm run db:migrate -- --env production"
```

Add `--details` for context, up to 4,000 characters. Add `--scope` to show where the action applies, such as `environment:production`.

### Add changes, links, and screenshots

Give the review screen what you need to decide:

```bash
activitysmith approval request "Deploy the new checkout to production?" \
  --approve-label "Deploy" \
  --git-changes main...HEAD \
  --link "Pull request=https://github.com/acme/shop/pull/42" \
  --screenshot "shots/checkout.png=New checkout"
```

- `--git-changes` adds a summary of `git diff`: how many files changed, the lines added and removed, and the 2 most changed files. Without a range, it uses the uncommitted changes.
- `--change <path:added:removed>` adds one file by hand, such as `src/app.ts:12:3`. Repeat it to add more files. Each file adds to the same summary.
- `--link <title=url>` adds an https link that opens in the app. Add up to 5.
- `--screenshot <file=title>` uploads a PNG, JPEG, or WebP file of up to 2 MB. The title is optional. Add up to 5.

Screenshots are deleted 7 days after the decision.

### Offer options

Ask the user to pick one of 2 to 4 options instead of approve or reject. Give each option an ID and a label. Add `--recommended` to mark the option you would pick:

```bash
activitysmith approval request "Which settings layout should I ship?" \
  --option "tabs=Tabs across the top" \
  --option "sidebar=Sidebar navigation" \
  --recommended sidebar \
  --option-screenshot tabs=shots/tabs.png \
  --option-screenshot sidebar=shots/sidebar.png
```

The review screen letters the options A to D. When you choose one, the command prints the option and exits with code `5`:

```text
Chosen: Sidebar navigation
Option ID: sidebar
Do the chosen option.
```

Without an ID, as in `--option "Sidebar navigation"`, the options get the IDs `a`, `b`, `c`, and `d`.

### Read a reply

On the review screen, you can write a reply instead of a decision, such as "Send it tomorrow at 9 instead." The command then prints the reply and exits with code `4`:

```text
Replied. Read the reply and follow it. Do not run the original action unless the reply says to.
Reply:
Send it tomorrow at 9 instead.
```

Add `--json` to get the full approval with `status`, `reply`, `selected_option_id`, and `selected_option`.

### Choose a sound

Add `--sound` to choose the sound the approval plays, with the same values as [Push Notification Sounds](#push-notification-sounds). Omit it to play the sound picked on the device. Give each agent its own sound to know which agent asks before you look at the screen:

```bash
activitysmith approval request "Deploy to production?" \
  --approve-label "Deploy" \
  --sound glitch
```

### Set a time limit

A request times out after 30 minutes. Add `--expires-in` to change the limit, from `1m` to `24h`:

```bash
activitysmith approval request "Deploy to production?" \
  --approve-label "Deploy" \
  --expires-in 8h
```

The command waits by itself, so an agent uses no tokens during the wait. For a long wait, the agent must run the command in the background.

### Wait in steps

Some agents stop shell commands after a few minutes. Add `--timeout` to stop waiting early. It does not change how long the user can answer. The command then prints the approval ID and exits with code `3`. Run `approval wait` to keep waiting:

```bash
activitysmith approval request "Publish the release notes?" --timeout 100
activitysmith approval wait apr_Xk3pQ8mV2nR7tL9w --timeout 100
```

### Check or cancel a request

```bash
activitysmith approval get apr_Xk3pQ8mV2nR7tL9w
activitysmith approval cancel apr_Xk3pQ8mV2nR7tL9w
```

Cancel a request when the action is no longer needed. Its Push Notification is removed from your devices.

`--delivery`, `--color`, `--icon`, and `--badge` are no longer used. The CLI still accepts them so older scripts keep working, and ignores them.

## Metadata

Metadata adds extra information to Push Notification and Live Activity details in ActivitySmith. It does not appear in the notification or Live Activity on your device.

```bash
activitysmith push \
  --title "New subscription 💸" \
  --message "Customer upgraded to Pro plan" \
  --metadata '{
    "customer_id": "382",
    "plan": "Pro",
    "amount": 29,
    "trial": false
  }'

activitysmith activity stream customer-import \
  --title "Customer Import" \
  --type progress \
  --percentage 60 \
  --metadata '{
    "job_id": "import-382",
    "records": 1200
  }'
```

Values can be strings, numbers, or booleans. Metadata supports up to 50 entries and 16 KB of JSON, with keys up to 100 characters and strings up to 4,000 characters. Nested objects, arrays, and null values are not supported.

## Tags

Use `tags` to organize and filter your Push Notification and Live Activity history. Tags are created automatically when you first use them.

```bash
activitysmith push \
  --title "New subscription 💸" \
  --message "Customer upgraded to Pro plan" \
  --tags "user:382,billing"
```

For `activity stream`, `activity update`, and `activity end`, omit `--tags` to keep existing Tags, pass `--tags` to replace them, or use `--clear-tags` to remove them. `--tags` and `--clear-tags` cannot be used together.

```bash
activitysmith activity stream customer-import \
  --title "Customer Import" \
  --type progress \
  --percentage 60 \
  --clear-tags
```

`activity end-stream` also accepts `--tags` or `--clear-tags` to replace or clear Tags in the final history entry. Omit both flags to preserve them.

## Channels

Use `--channels` to target specific team members or devices when sending Push Notifications, Live Activities, or App Icon Badge updates. Omit it for account-wide delivery.

```bash
activitysmith push \
  --title "Build Failed 🚨" \
  --message "CI pipeline failed on main branch" \
  --channels "devs,ops"

activitysmith activity stream nightly-backup \
  --content-state '{
    "title": "Nightly database backup",
    "type": "segmented_progress",
    "numberOfSteps": 4,
    "currentStep": 1
  }' \
  --channels "devs,ops"

activitysmith badge 3 --channels "sales,customer-success"
```

To send a Push Notification only to named [team members](https://activitysmith.com/docs/team#send-to-one-team-member), use `--users` with the email each one signs in with. It works for Push Notifications only. Do not combine it with `--channels`.

```bash
activitysmith push \
  --title "Northwind is yours" \
  --message "Wants a demo for 25 people." \
  --users "maria@example.com"
```

## Paired Devices

List the iPhones and iPads paired to your account. Active devices come first:

```bash
activitysmith devices list
```

If no device is paired, the command prints the App Store link. Install ActivitySmith on your iPhone, sign in with the same account, and allow notifications.

Add `--include-inactive` to also list devices that can no longer receive deliveries:

```bash
activitysmith devices list --include-inactive
```

## Output

Use `--json` for machine-readable output:

```bash
activitysmith push --title "Hello" --json
```

## Error Handling

The CLI exits non-zero on non-2xx responses and prints the API error body. That includes validation failures, rate limits, and Live Activity limit errors.

## Additional Resources

### [NPM Package](https://www.npmjs.com/package/activitysmith-cli)

Install the ActivitySmith CLI from npm
