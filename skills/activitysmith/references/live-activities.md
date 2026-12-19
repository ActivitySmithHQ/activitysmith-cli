# Live Activity Reference

Every example uses `activity stream <stream-key>`. Run it again with the same key to update the Live Activity, and end it with `activity end-stream <stream-key>`.

## Types

### Segmented Progress

```bash
npx -y activitysmith-cli@latest activity stream deploy-api \
  --title "Deploying API" \
  --subtitle "Running migrations" \
  --type segmented_progress \
  --number-of-steps 4 \
  --current-step 2
```

### Progress

```bash
npx -y activitysmith-cli@latest activity stream customer-import \
  --title "Customer import" \
  --subtitle "4,200 of 10,000 rows" \
  --type progress \
  --percentage 42
```

You can send `--value` and `--upper-limit` instead of `--percentage`.

### Timer

Count down from a duration:

```bash
npx -y activitysmith-cli@latest activity stream benchmark-run \
  --title "Benchmark run" \
  --subtitle "Sampling" \
  --type timer \
  --duration-seconds 300
```

- Leave out `--duration-seconds` on later updates. The timer keeps running. A new duration restarts it.
- To count up from 00:00, use `--counts-down false` and leave out `--duration-seconds`.
- To count down to a set time, use `--timer-end-at` with an ISO 8601 time. Add `--timer-start-at` if it started earlier.

### Value

```bash
npx -y activitysmith-cli@latest activity stream revenue-today \
  --title "Revenue" \
  --type value \
  --value '$1,240' \
  --color green \
  --icon-symbol "dollarsign.circle" \
  --badge-title "↑ 18%" \
  --badge-color purple
```

### Stats

Up to 8 labeled values:

```bash
npx -y activitysmith-cli@latest activity stream sales-hourly \
  --title "Sales" \
  --subtitle "Last hour" \
  --type stats \
  --metrics '[
    { "label": "Revenue", "value": "$2,430", "color": "blue" },
    { "label": "Orders", "value": "37", "color": "green" },
    { "label": "Conversion", "value": "4.8%", "color": "magenta" }
  ]'
```

### Metrics

Two related values with bars:

```bash
npx -y activitysmith-cli@latest activity stream prod-web-1 \
  --title "Server health" \
  --subtitle "prod-web-1" \
  --type metrics \
  --metrics '[
    { "label": "CPU", "value": 42, "unit": "%" },
    { "label": "MEM", "value": 68, "unit": "%" }
  ]'
```

### Alert

```bash
npx -y activitysmith-cli@latest activity stream api-status \
  --title "API status" \
  --message "Latency is back to normal" \
  --type alert \
  --icon-symbol "checkmark.circle" \
  --icon-color green \
  --badge-title "Prod" \
  --badge-color blue
```

## Colors and Icons

- Colors for `--color`, `--icon-color`, and `--badge-color`: `lime`, `green`, `cyan`, `blue`, `purple`, `magenta`, `red`, `orange`, `yellow`, `gray`.
- `--icon-symbol` takes an Apple SF Symbol name, such as `server.rack`.

## Buttons

Every type takes one button in `--action`. `value`, `alert`, `segmented_progress`, and `progress` take a second one in `--secondary-action`.

```bash
npx -y activitysmith-cli@latest activity stream deploy-api \
  --title "Deploying API" \
  --subtitle "Waiting for health checks" \
  --type segmented_progress \
  --number-of-steps 4 \
  --current-step 3 \
  --action '{ "title": "View Logs", "type": "open_url", "url": "https://ci.example.com/deploys/482" }' \
  --secondary-action '{ "title": "Roll Back", "type": "webhook", "url": "https://deploy.example.com/hooks/rollback", "method": "POST", "body": { "deploy_id": "482" } }'
```

- `open_url` opens a web page, runs a Shortcut with `shortcuts://run-shortcut?name=Jarvis`, or opens an installed app through its URL scheme, such as `claude://code`.
- Add `"dismiss_after_action": true` to an `open_url` button to end the Live Activity after the tap.

## Sounds

Only the start plays a sound. Add `--sound` to an update or end that needs attention, such as a failed step. It plays only while the screen is on.

```bash
npx -y activitysmith-cli@latest activity stream deploy-api \
  --title "Deploying API" \
  --subtitle "Step 3 failed" \
  --type segmented_progress \
  --number-of-steps 4 \
  --current-step 3 \
  --color red \
  --sound glitch
```

## Order

When several Live Activities run at once, `--relevance-score` sets their order. Use 0 to 100. The highest shows first.

## Ending

An ended Live Activity stays on the Lock Screen for 2 minutes. Change that with `--auto-dismiss-minutes`, or use `--auto-dismiss-seconds 0` to remove it right away:

```bash
npx -y activitysmith-cli@latest activity end-stream deploy-api \
  --title "Deploying API" \
  --subtitle "Cancelled" \
  --type segmented_progress \
  --number-of-steps 4 \
  --current-step 3 \
  --auto-dismiss-seconds 0
```

## Start, Update, and End by ID

`activity start` prints an Activity ID that `activity update` and `activity end` need in `--activity-id`. Use these only when you cannot pick a stable stream key.
