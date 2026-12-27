#!/usr/bin/env node

import { Command, InvalidArgumentError, Option } from "commander";
import { agentHeaders } from "./agent.js";
import { loadMetadata } from "./metadata.js";
import {
  APPROVAL_LIMITS,
  approvalResultLines,
  buildApprovalChanges,
  buildApprovalOptions,
  parseChangeArgument,
  parseLinkArgument,
  parseOptionArgument,
  parseOptionScreenshotArgument,
  parseScreenshotArgument,
  readGitChanges,
  readScreenshotFile,
} from "./approvals.js";
import {
  API_KEYS_SCOPE,
  DEFAULT_API_RESOURCE,
  LOGIN_SCOPES,
  credentialsPath,
  getAccessToken,
  hasScope,
  login,
  logout,
  readCredentials,
} from "./auth.js";
import ActivitySmith from "activitysmith";
import { createRequire } from "module";
import { readFile } from "fs/promises";
import { resolve } from "path";

const require = createRequire(import.meta.url);
const { version } = require("../package.json");

const program = new Command();

program
  .name("activitysmith-cli")
  .description("CLI for ActivitySmith API")
  .version(version)
  .option(
    "--api-key <key>",
    "ActivitySmith API key (defaults to ACTIVITYSMITH_API_KEY, then the sign-in from auth login)"
  )
  .option("--json", "Output JSON");

const parseIntegerOption = (label) => (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    throw new InvalidArgumentError(`${label} must be an integer`);
  }
  return parsed;
};

const parseBadgeCountArgument = (value) => {
  const badge = parseIntegerOption("badge")(value);
  if (badge < 0 || badge > 2147483647) {
    throw new InvalidArgumentError(
      "badge must be an integer between 0 and 2147483647"
    );
  }
  return badge;
};

const parseNumberOption = (label) => (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new InvalidArgumentError(`${label} must be a number`);
  }
  return parsed;
};

const parseDateOption = (label) => (value) => {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new InvalidArgumentError(`${label} must be an ISO 8601 date-time`);
  }
  return new Date(value).toISOString();
};

const parseBooleanOption = (label) => (value) => {
  if (typeof value !== "string") {
    throw new InvalidArgumentError(`${label} must be true or false`);
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }

  throw new InvalidArgumentError(`${label} must be true or false`);
};

const parseChannelsOption = (value) => {
  if (typeof value !== "string") {
    throw new InvalidArgumentError("channels must be a comma-separated string");
  }

  const channels = value
    .split(",")
    .map((channel) => channel.trim())
    .filter((channel) => channel.length > 0);

  if (channels.length === 0) {
    throw new InvalidArgumentError("channels must contain at least one channel slug");
  }

  return channels;
};

const parseUsersOption = (value) => {
  const users = String(value)
    .split(",")
    .map((user) => user.trim())
    .filter((user) => user.length > 0);

  if (users.length === 0) {
    throw new InvalidArgumentError("users must contain at least one team member email");
  }

  return users;
};

const parseTagsOption = (value, previous = []) => {
  if (typeof value !== "string") {
    throw new InvalidArgumentError("tags must be a comma-separated string");
  }

  const tags = value
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);

  if (tags.length === 0) {
    throw new InvalidArgumentError("tags must contain at least one tag");
  }

  return [...previous, ...tags];
};

// The API also accepts sound names outside the bundled list, so only the length is checked here.
const parseSoundOption = (value) => {
  if (typeof value !== "string" || value.trim() === "" || value.length > 50) {
    throw new InvalidArgumentError("sound must be 1-50 characters, such as chime, default, or none");
  }
  return value;
};

const SOUND_HELP = "Sound to play: a bundled sound name, default, or none";
const LIVE_ACTIVITY_CHANGE_SOUND_HELP = `${SOUND_HELP}. Silent by default; iOS plays the sound only while the screen is on`;

const withSound = (request, sound) => (sound === undefined ? request : { ...request, sound });

const parseRelevanceScoreOption = (value) => {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    throw new InvalidArgumentError("relevance-score must be a number from 0 to 100");
  }
  return parsed;
};

const RELEVANCE_SCORE_HELP = "Order when several Live Activities run: 0 to 100, higher shows first";

const withRelevanceScore = (request, relevanceScore) =>
  relevanceScore === undefined ? request : { ...request, relevance_score: relevanceScore };

const MAX_SCHEDULE_SECONDS = 30 * 24 * 60 * 60;
const DURATION_UNIT_SECONDS = { d: 86400, h: 3600, m: 60, s: 1 };

// Accepts plain seconds (300) or units in the order d, h, m, s (90s, 5m, 2h, 1h30m, 7d).
const parseDurationSeconds = (value, flag) => {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  const match = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(text);
  if (!text || !match) {
    throw new InvalidArgumentError(`${flag} must be seconds (300) or a duration such as 90s, 5m, 2h, or 1h30m`);
  }
  const [, days, hours, minutes, seconds] = match;
  // A bare number is seconds, but "1h30" is ambiguous; require the unit after another unit.
  if (seconds !== undefined && (days || hours || minutes) && !text.endsWith("s")) {
    throw new InvalidArgumentError(`${flag} must end with a unit when it has several parts, such as 1h30m`);
  }
  return (
    Number(days ?? 0) * DURATION_UNIT_SECONDS.d +
    Number(hours ?? 0) * DURATION_UNIT_SECONDS.h +
    Number(minutes ?? 0) * DURATION_UNIT_SECONDS.m +
    Number(seconds ?? 0)
  );
};

const parseDelayOption = (value) => {
  const total = parseDurationSeconds(value, "--in");
  if (total < 1 || total > MAX_SCHEDULE_SECONDS) {
    throw new InvalidArgumentError("--in must be from 1 second to 30 days");
  }
  return total;
};

const ISO_WITH_ZONE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)$/i;

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

// Parses an --at time, or returns null for a time that does not exist. `new Date()` alone rolls
// impossible dates over ("2027-02-30" becomes March 2), so the calendar fields are checked first.
const parseZonedTime = (text) => {
  const match = ISO_WITH_ZONE.exec(text);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = "0", zone] = match;
  const [y, mo, d, h, mi, se] = [year, month, day, hour, minute, second].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || se > 59) return null;
  const isUtc = zone.toUpperCase() === "Z";
  const offsetHours = isUtc ? 0 : Number(zone.slice(1, 3));
  const offsetMinutes = isUtc ? 0 : Number(zone.replace(":", "").slice(3) || "0");
  if (offsetHours > 23 || offsetMinutes > 59) return null;
  const offset = isUtc ? "Z" : `${zone.slice(0, 3)}:${String(offsetMinutes).padStart(2, "0")}`;
  const date = new Date(`${text.slice(0, text.length - zone.length).replace(" ", "T").toUpperCase()}${offset}`);
  return Number.isNaN(date.getTime()) ? null : date;
};
const ISO_WITHOUT_ZONE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;

// Sends the time as UTC. A time without a zone is rejected, because it would depend on the machine's time zone.
const parseSendAtOption = (value) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (ISO_WITHOUT_ZONE.test(text)) {
    throw new InvalidArgumentError(
      "--at needs a time zone. Add Z for UTC or an offset such as +02:00, for example 2027-01-05T09:00:00Z"
    );
  }
  if (!ISO_WITH_ZONE.test(text)) {
    throw new InvalidArgumentError("--at must be an ISO 8601 time with a time zone, such as 2027-01-05T09:00:00Z");
  }
  const date = parseZonedTime(text);
  if (!date) {
    throw new InvalidArgumentError("--at is not a date and time that exists. Check the day of the month, the hour, and the offset");
  }
  return date.toISOString();
};

// `--in` and `--at` on commands that can send later. `action` starts the help text, such as "Send the Push Notification".
const addScheduleOptions = (command, action) =>
  command
    .addOption(
      new Option(
        "--in <delay>",
        `${action} later, after a delay such as 300 (seconds), 90s, 5m, 2h, or 1h30m. Up to 30 days`
      )
        .argParser(parseDelayOption)
        .conflicts("at")
    )
    .addOption(
      new Option(
        "--at <time>",
        `${action} later, at an ISO 8601 time with a time zone, such as 2027-01-05T09:00:00Z. Up to 30 days ahead`
      ).argParser(parseSendAtOption)
    );

const withSchedule = (request, options) => {
  if (options.in !== undefined) return { ...request, send_in_seconds: options.in };
  if (options.at !== undefined) return { ...request, send_at: options.at };
  return request;
};

const isScheduling = (options) => options.in !== undefined || options.at !== undefined;

const formatUtcTime = (value) => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(time)) return value ?? "unknown time";
  return `${new Date(time).toISOString().slice(0, 19).replace("T", " ")} UTC`;
};

// Lines for a 202 response. Returns null when the response was not scheduled.
const scheduledResultLines = (response, subject) => {
  if (response?.scheduled !== true) return null;
  const scheduleId = response.schedule_id;
  return [
    `${subject} scheduled for ${formatUtcTime(response.send_at)}.`,
    scheduleId ? `Schedule ID: ${scheduleId}` : null,
    response.stream_key ? `Stream key: ${response.stream_key}` : null,
    scheduleId ? `Cancel it with: activitysmith scheduled cancel ${scheduleId}` : null,
  ];
};

const parseMetricValueArgument = (value) => {
  if (typeof value !== "string") {
    throw new InvalidArgumentError("value must be a string or number");
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new InvalidArgumentError("value cannot be empty");
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === "string" || typeof parsed === "number") {
      return parsed;
    }
    throw new InvalidArgumentError("value must be a string or number");
  } catch (error) {
    if (error instanceof InvalidArgumentError) {
      throw error;
    }
    return value;
  }
};

const normalizeHttpsUrl = (value, label) => {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }

  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error(`${label} must be a valid URL`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https`);
  }

  return parsed.toString();
};

const normalizeActionUrl = (value, label, type, push = false) => {
  if (type === "open_url") {
    if (push) return normalizeOpenUrl(value, label);
    const normalized = typeof value === "string" ? value.trim().replace(/^x-safari-https:\/\//i, "https://") : value;
    return normalizeOpenUrl(normalized, label);
  }

  return normalizeHttpsUrl(value, label);
};

const normalizeOpenUrl = (value, label) => {
  if (typeof value !== "string") throw new Error(`${label} must be a string URL`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error(`${label} must be a valid external URL of at most 2048 characters`);
  }
  let parsed;
  try { parsed = new URL(trimmed); } catch { throw new Error(`${label} must be a valid external URL`); }
  const blocked = ["about:", "activitysmith:", "app-prefs:", "blob:", "data:", "file:", "itms-services:", "javascript:", "prefs:"];
  if (blocked.includes(parsed.protocol.toLowerCase())) throw new Error(`${label} uses a blocked URL scheme`);
  return ["http:", "https:"].includes(parsed.protocol) ? parsed.toString() : trimmed;
};

const addContentStateOptions = (command, { includeAutoDismiss, includeAutoDismissSeconds } = {}) => {
  command
    .option("--content-state <json>", "Content state as JSON string")
    .option("--content-state-file <path>", "Content state JSON file path")
    .option("--metrics <json>", "Content state metrics as JSON array")
    .option("--metrics-file <path>", "Content state metrics JSON file path")
    .option("--title <title>", "Content state title")
    .option("--subtitle <subtitle>", "Content state subtitle")
    .option("--type <type>", "Content state type")
    .option("--message <message>", "Alert message")
    .option("--icon-symbol <symbol>", "SF Symbol name")
    .option("--icon-color <color>", "Icon color")
    .option("--badge-title <title>", "Badge title")
    .option("--badge-color <color>", "Badge color")
    .option(
      "--number-of-steps <number>",
      "Content state number of steps",
      parseIntegerOption("number-of-steps")
    )
    .option(
      "--current-step <number>",
      "Content state current step",
      parseIntegerOption("current-step")
    )
    .option(
      "--percentage <number>",
      "Content state percentage",
      parseNumberOption("percentage")
    )
    .option(
      "--value <value>",
      "Formatted Value readout, or numeric progress value"
    )
    .option(
      "--upper-limit <number>",
      "Content state upper limit",
      parseNumberOption("upper-limit")
    )
    .option(
      "--duration-seconds <number>",
      "Timer duration in seconds",
      parseNumberOption("duration-seconds")
    )
    .option(
      "--timer-start-at <date>",
      "Timer start time as an ISO 8601 date-time",
      parseDateOption("timer-start-at")
    )
    .option(
      "--timer-end-at <date>",
      "Timer end time as an ISO 8601 date-time (instead of --duration-seconds)",
      parseDateOption("timer-end-at")
    )
    .option(
      "--counts-down <boolean>",
      "Set to false for an elapsed timer",
      parseBooleanOption("counts-down")
    )
    .option("--color <color>", "Content state color")
    .option("--step-color <color>", "Content state step color");

  if (includeAutoDismiss) {
    command.option(
      "--auto-dismiss-minutes <number>",
      "Auto dismiss minutes for ended activity",
      parseIntegerOption("auto-dismiss-minutes")
    );
  }

  if (includeAutoDismissSeconds) {
    command.option(
      "--auto-dismiss-seconds <number>",
      "Auto dismiss seconds for ended stream (takes precedence over minutes)",
      parseIntegerOption("auto-dismiss-seconds")
    );
  }

  return command;
};

const addLiveActivityActionOptions = (command) =>
  command
    .option("--action <json>", "Live Activity action as JSON object")
    .option("--action-file <path>", "Live Activity action JSON file path")
    .option(
      "--secondary-action <json>",
      "Secondary Live Activity action as JSON object"
    )
    .option(
      "--secondary-action-file <path>",
      "Secondary Live Activity action JSON file path"
    );

// Precedence: --api-key, then ACTIVITYSMITH_API_KEY, then the sign-in saved by `auth login`.
const credentialSource = (options) => {
  if (options.apiKey) return "--api-key";
  if (process.env.ACTIVITYSMITH_API_KEY) return "ACTIVITYSMITH_API_KEY";
  return readCredentials() ? "auth login" : null;
};

// Names the coding agent running the CLI, so its Push Notifications show that agent's icon.
const agentRequestInit = () => {
  const headers = agentHeaders();
  return Object.keys(headers).length > 0 ? { headers } : undefined;
};

const createClient = (apiKey) =>
  new ActivitySmith({
    apiKey,
    sdk: { name: "cli", version },
  });

const assertPlainObject = (value, label) => {
  const isPlainObject =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]";

  if (!isPlainObject) {
    throw new Error(`${label} must be a JSON object`);
  }
};

const parseJsonString = (value, label) => {
  try {
    const parsed = JSON.parse(value);
    assertPlainObject(parsed, label);
    return parsed;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${label} must be valid JSON`);
    }
    throw error;
  }
};

const readJsonFile = async (filePath, label) => {
  const resolvedPath = resolve(process.cwd(), filePath);
  let text = "";

  try {
    text = await readFile(resolvedPath, "utf8");
  } catch (error) {
    throw new Error(`${label} could not be read at ${resolvedPath}`);
  }

  try {
    const parsed = JSON.parse(text);
    assertPlainObject(parsed, label);
    return parsed;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${label} must contain valid JSON`);
    }
    throw error;
  }
};

const parseJsonArrayString = (value, label) => {
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error(`${label} must be valid JSON`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON array`);
  }

  return parsed;
};

const readJsonArrayFile = async (filePath, label) => {
  const resolvedPath = resolve(process.cwd(), filePath);
  let text = "";

  try {
    text = await readFile(resolvedPath, "utf8");
  } catch {
    throw new Error(`${label} could not be read at ${resolvedPath}`);
  }

  return parseJsonArrayString(text, label);
};

const isNonEmptyString = (value) =>
  typeof value === "string" && value.trim().length > 0;

const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);

const liveActivityColors = new Set([
  "blue",
  "cyan",
  "gray",
  "green",
  "lime",
  "magenta",
  "orange",
  "purple",
  "red",
  "yellow",
]);

const liveActivityColorList = [...liveActivityColors].join(", ");

const validateContentState = (contentState, mode) => {
  const normalizedType =
    typeof contentState.type === "string" ? contentState.type.trim() : undefined;

  if (typeof contentState.title !== "string") {
    throw new Error("contentState.title is required");
  }

  if (
    normalizedType !== undefined &&
    normalizedType !== "segmented_progress" &&
    normalizedType !== "progress" &&
    normalizedType !== "metrics" &&
    normalizedType !== "stats" &&
    normalizedType !== "alert" &&
    normalizedType !== "timer" &&
    normalizedType !== "value"
  ) {
    throw new Error(
      "contentState.type must be one of: segmented_progress, progress, metrics, stats, alert, timer, value"
    );
  }

  const hasMessage = hasOwn(contentState, "message");
  const hasIcon = hasOwn(contentState, "icon");
  const hasBadge = hasOwn(contentState, "badge");
  const hasNumberOfSteps = hasOwn(contentState, "numberOfSteps");
  const hasCurrentStep = hasOwn(contentState, "currentStep");
  const hasPercentage = hasOwn(contentState, "percentage");
  const hasValue = hasOwn(contentState, "value");
  const hasUpperLimit = hasOwn(contentState, "upperLimit");
  const hasStepColor = hasOwn(contentState, "stepColor");
  const hasMetrics = hasOwn(contentState, "metrics");
  const hasDurationSeconds = hasOwn(contentState, "durationSeconds");
  const hasCountsDown = hasOwn(contentState, "countsDown");
  const hasTimerStartAt =
    hasOwn(contentState, "timerStartAt") || hasOwn(contentState, "timer_start_at");
  const hasTimerEndAt =
    hasOwn(contentState, "timerEndAt") || hasOwn(contentState, "timer_end_at");
  const hasTimerFields =
    hasDurationSeconds || hasCountsDown || hasTimerStartAt || hasTimerEndAt;

  for (const key of ["timerStartAt", "timer_start_at", "timerEndAt", "timer_end_at"]) {
    if (!hasOwn(contentState, key)) continue;
    const value = contentState[key];
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
      throw new Error(`contentState.${key} must be an ISO 8601 date-time`);
    }
    contentState[key] = new Date(value).toISOString();
  }

  if (hasDurationSeconds && hasTimerEndAt) {
    throw new Error(
      "Provide either contentState.durationSeconds or contentState.timerEndAt, not both"
    );
  }

  for (const key of ["autoDismissSeconds", "auto_dismiss_seconds"]) {
    if (hasOwn(contentState, key) &&
        (!Number.isInteger(contentState[key]) || contentState[key] < 0)) {
      throw new Error(`contentState.${key} must be a non-negative integer`);
    }
  }

  if (normalizedType !== "value" && hasValue !== hasUpperLimit) {
    throw new Error(
      "contentState.value and contentState.upperLimit must be provided together"
    );
  }

  if (hasNumberOfSteps && contentState.numberOfSteps < 1) {
    throw new Error("contentState.numberOfSteps must be at least 1");
  }

  if (hasCurrentStep && contentState.currentStep < 1) {
    throw new Error("contentState.currentStep must be at least 1");
  }

  if (
    hasPercentage &&
    (contentState.percentage < 0 || contentState.percentage > 100)
  ) {
    throw new Error("contentState.percentage must be between 0 and 100");
  }

  if (hasUpperLimit && contentState.upperLimit <= 0) {
    throw new Error("contentState.upperLimit must be greater than 0");
  }

  if (hasDurationSeconds && contentState.durationSeconds <= 0) {
    throw new Error("contentState.durationSeconds must be greater than 0");
  }

  if (hasCountsDown && typeof contentState.countsDown !== "boolean") {
    throw new Error("contentState.countsDown must be true or false");
  }

  const hasSegmentedFields = hasNumberOfSteps || hasCurrentStep || hasStepColor;
  const hasProgressFields = hasPercentage || (hasValue && normalizedType !== "value") || hasUpperLimit;
  const hasAlertFields = hasMessage || hasIcon || hasBadge;

  if (hasIcon) {
    assertPlainObject(contentState.icon, "contentState.icon");
    if (!isNonEmptyString(contentState.icon.symbol)) {
      throw new Error("contentState.icon.symbol is required");
    }
    if (contentState.icon.color !== undefined) {
      if (!isNonEmptyString(contentState.icon.color)) {
        throw new Error("contentState.icon.color must be a string");
      }
      if (!liveActivityColors.has(contentState.icon.color.trim())) {
        throw new Error(
          `contentState.icon.color must be one of: ${liveActivityColorList}`
        );
      }
    }
  }

  if (hasBadge) {
    assertPlainObject(contentState.badge, "contentState.badge");
    if (!isNonEmptyString(contentState.badge.title)) {
      throw new Error("contentState.badge.title is required");
    }
    if (contentState.badge.color !== undefined) {
      if (!isNonEmptyString(contentState.badge.color)) {
        throw new Error("contentState.badge.color must be a string");
      }
      if (!liveActivityColors.has(contentState.badge.color.trim())) {
        throw new Error(
          `contentState.badge.color must be one of: ${liveActivityColorList}`
        );
      }
    }
  }

  if (hasSegmentedFields && hasProgressFields) {
    throw new Error(
      "Do not mix segmented_progress fields with progress fields in the same contentState"
    );
  }

  if (hasMetrics && (hasSegmentedFields || hasProgressFields)) {
    throw new Error(
      "Do not mix metrics fields with segmented_progress or progress fields in the same contentState"
    );
  }

  if (
    hasMessage &&
    (hasMetrics || hasSegmentedFields || hasProgressFields || hasStepColor)
  ) {
    throw new Error(
      "Do not mix alert fields with metrics, segmented_progress, or progress fields in the same contentState"
    );
  }

  if (hasMetrics) {
    if (!Array.isArray(contentState.metrics) || contentState.metrics.length === 0) {
      throw new Error("contentState.metrics must be a non-empty array");
    }

    if (normalizedType === "stats" && contentState.metrics.length > 8) {
      throw new Error("stats contentState.metrics supports up to 8 items");
    }

    contentState.metrics.forEach((metric, index) => {
      assertPlainObject(metric, `contentState.metrics[${index}]`);
      if (!isNonEmptyString(metric.label)) {
        throw new Error(`contentState.metrics[${index}].label is required`);
      }
      if (normalizedType === "stats") {
        if (!Number.isFinite(metric.value) && !isNonEmptyString(metric.value)) {
          throw new Error(
            `contentState.metrics[${index}].value must be a number or non-empty string`
          );
        }
      } else if (!Number.isFinite(metric.value)) {
        throw new Error(
          `contentState.metrics[${index}].value must be a number. Use contentState.type=stats for string values`
        );
      }
      if (metric.unit !== undefined && typeof metric.unit !== "string") {
        throw new Error(`contentState.metrics[${index}].unit must be a string`);
      }
      if (metric.color !== undefined) {
        if (!isNonEmptyString(metric.color)) {
          throw new Error(`contentState.metrics[${index}].color must be a string`);
        }
        if (!liveActivityColors.has(metric.color.trim())) {
          throw new Error(
            `contentState.metrics[${index}].color must be one of: ${liveActivityColorList}`
          );
        }
      }
    });
  }

  if (normalizedType === "value") {
    if (!hasValue || !(typeof contentState.value === "string" || Number.isFinite(contentState.value))) {
      throw new Error("Value requires contentState.value as a string or finite number");
    }
    if (hasProgressFields || hasSegmentedFields || hasMetrics || hasTimerFields || hasMessage) {
      throw new Error("Do not mix Value with other Live Activity type fields");
    }
    return;
  }

  const effectiveType = normalizedType;

  if (mode === "start" || mode === "stream") {
    if (!effectiveType) {
      throw new Error(`contentState.type is required for activity ${mode}`);
    }

    if (effectiveType === "segmented_progress") {
      if (!hasNumberOfSteps || !hasCurrentStep) {
        throw new Error(
          "segmented_progress start requires contentState.numberOfSteps and contentState.currentStep"
        );
      }
      return;
    }

    if (effectiveType === "metrics" || effectiveType === "stats") {
      if (!hasMetrics) {
        throw new Error(`${effectiveType} ${mode} requires contentState.metrics`);
      }
      return;
    }

    if (effectiveType === "alert") {
      if (!isNonEmptyString(contentState.message)) {
        throw new Error(`alert ${mode} requires contentState.message`);
      }
      return;
    }

    if (effectiveType === "timer") {
      if (
        mode === "start" &&
        !hasDurationSeconds &&
        !hasTimerEndAt &&
        contentState.countsDown !== false
      ) {
        throw new Error(
          `timer ${mode} requires contentState.durationSeconds or contentState.timerEndAt, or contentState.countsDown=false`
        );
      }
      return;
    }

    if (!hasPercentage && !hasValue) {
      throw new Error(
        `progress ${mode} requires contentState.percentage, or contentState.value with contentState.upperLimit`
      );
    }
    return;
  }

  if (effectiveType === "segmented_progress") {
    if (!hasCurrentStep) {
      throw new Error(
        `segmented_progress ${mode} requires contentState.currentStep`
      );
    }
    return;
  }

  if (effectiveType === "progress") {
    if (!hasPercentage && !hasValue) {
      throw new Error(
        `progress ${mode} requires contentState.percentage, or contentState.value with contentState.upperLimit`
      );
    }
    return;
  }

  if (effectiveType === "metrics" || effectiveType === "stats") {
    if (!hasMetrics) {
      throw new Error(`${effectiveType} ${mode} requires contentState.metrics`);
    }
    return;
  }

  if (effectiveType === "alert") {
    if (!isNonEmptyString(contentState.message)) {
      throw new Error(`alert ${mode} requires contentState.message`);
    }
    return;
  }

  if (effectiveType === "timer") {
    return;
  }

  if (
    !hasSegmentedFields &&
    !hasProgressFields &&
    !hasMetrics &&
    !hasAlertFields &&
    !hasTimerFields
  ) {
    throw new Error(
      `contentState for activity ${mode} must include metrics, segmented_progress fields, progress fields, alert fields, or timer fields`
    );
  }

  if (hasMetrics) {
    return;
  }

  if (hasSegmentedFields && !hasCurrentStep) {
    throw new Error(
      `segmented_progress ${mode} requires contentState.currentStep`
    );
  }

  if (hasProgressFields && !hasPercentage && !hasValue) {
    throw new Error(
      `progress ${mode} requires contentState.percentage, or contentState.value with contentState.upperLimit`
    );
  }

  if (hasAlertFields && !isNonEmptyString(contentState.message)) {
    throw new Error(`alert ${mode} requires contentState.message`);
  }
};

const parseAction = (value, label, push = false) => {
  assertPlainObject(value, label);

  if (typeof value.title !== "string" || value.title.trim().length === 0) {
    throw new Error(`${label}.title is required`);
  }

  if (typeof value.type !== "string") {
    throw new Error(`${label}.type is required`);
  }

  const normalizedType = value.type.trim();
  if (normalizedType !== "open_url" && normalizedType !== "webhook") {
    throw new Error(`${label}.type must be one of: open_url, webhook`);
  }

  const action = {
    title: value.title.trim(),
    type: normalizedType,
    url: normalizeActionUrl(value.url, `${label}.url`, normalizedType, push),
  };

  if (value.method !== undefined) {
    if (typeof value.method !== "string") {
      throw new Error(`${label}.method must be a string`);
    }
    const normalizedMethod = value.method.trim().toUpperCase();
    if (normalizedMethod !== "GET" && normalizedMethod !== "POST") {
      throw new Error(`${label}.method must be one of: GET, POST`);
    }
    action.method = normalizedMethod;
  }

  if (value.body !== undefined) {
    assertPlainObject(value.body, `${label}.body`);
    action.body = value.body;
  }

  if (normalizedType === "open_url" && (value.method !== undefined || value.body !== undefined)) {
    throw new Error(`${label} with type=open_url cannot include method or body`);
  }

  if (!push && value.dismiss_after_action !== undefined) {
    if (typeof value.dismiss_after_action !== "boolean") {
      throw new Error(`${label}.dismiss_after_action must be a boolean`);
    }
    if (normalizedType !== "open_url") {
      throw new Error(`${label}.dismiss_after_action is only supported for open_url`);
    }
    action.dismiss_after_action = value.dismiss_after_action;
  }

  return action;
};

const parsePushAction = (value, index) => parseAction(value, `actions[${index}]`, true);

const loadPushActions = async (options) => {
  if (options.actions && options.actionsFile) {
    throw new Error("Provide either --actions or --actions-file, not both.");
  }

  let actions;
  if (options.actionsFile) {
    actions = await readJsonArrayFile(options.actionsFile, "actions-file");
  }

  if (options.actions) {
    actions = parseJsonArrayString(options.actions, "actions");
  }

  if (actions === undefined) {
    return undefined;
  }

  if (actions.length === 0) {
    throw new Error("actions must contain at least one action");
  }

  if (actions.length > 4) {
    throw new Error("actions can contain at most 4 actions");
  }

  return actions.map(parsePushAction);
};

const loadLiveActivityAction = async (options) => {
  if (options.action && options.actionFile) {
    throw new Error("Provide either --action or --action-file, not both.");
  }

  let action;
  if (options.actionFile) {
    action = await readJsonFile(options.actionFile, "action-file");
  }

  if (options.action) {
    action = parseJsonString(options.action, "action");
  }

  if (action === undefined) {
    return undefined;
  }

  return parseAction(action, "action");
};

const loadLiveActivitySecondaryAction = async (options) => {
  if (options.secondaryAction && options.secondaryActionFile) {
    throw new Error(
      "Provide either --secondary-action or --secondary-action-file, not both."
    );
  }

  let action;
  if (options.secondaryActionFile) {
    action = await readJsonFile(
      options.secondaryActionFile,
      "secondary-action-file"
    );
  }

  if (options.secondaryAction) {
    action = parseJsonString(options.secondaryAction, "secondary-action");
  }

  if (action === undefined) {
    return undefined;
  }

  return parseAction(action, "secondary_action");
};

const validatePushMediaOptions = ({ media, actions }) => {
  if (media === undefined || actions === undefined) {
    return;
  }

  if (actions.length > 0) {
    throw new Error("media cannot be combined with actions");
  }
};

const buildContentStateFromOptions = (options) => {
  const contentState = {};

  if (options.title !== undefined) {
    contentState.title = options.title;
  }

  if (options.subtitle !== undefined) {
    contentState.subtitle = options.subtitle;
  }

  if (options.type !== undefined) {
    contentState.type = options.type;
  }

  if (options.message !== undefined) {
    contentState.message = options.message;
  }

  if (options.iconSymbol !== undefined || options.iconColor !== undefined) {
    contentState.icon = {};
    if (options.iconSymbol !== undefined) {
      contentState.icon.symbol = options.iconSymbol;
    }
    if (options.iconColor !== undefined) {
      contentState.icon.color = options.iconColor;
    }
  }

  if (options.badgeTitle !== undefined || options.badgeColor !== undefined) {
    contentState.badge = {};
    if (options.badgeTitle !== undefined) {
      contentState.badge.title = options.badgeTitle;
    }
    if (options.badgeColor !== undefined) {
      contentState.badge.color = options.badgeColor;
    }
  }

  if (options.numberOfSteps !== undefined) {
    contentState.numberOfSteps = options.numberOfSteps;
  }

  if (options.currentStep !== undefined) {
    contentState.currentStep = options.currentStep;
  }

  if (options.percentage !== undefined) {
    contentState.percentage = options.percentage;
  }

  if (options.value !== undefined) {
    contentState.value = options.type === "value"
      ? options.value
      : parseNumberOption("value")(options.value);
  }

  if (options.upperLimit !== undefined) {
    contentState.upperLimit = options.upperLimit;
  }

  if (options.durationSeconds !== undefined) {
    contentState.durationSeconds = options.durationSeconds;
  }

  if (options.timerStartAt !== undefined) {
    contentState.timerStartAt = options.timerStartAt;
  }

  if (options.timerEndAt !== undefined) {
    contentState.timerEndAt = options.timerEndAt;
  }

  if (options.countsDown !== undefined) {
    contentState.countsDown = options.countsDown;
  }

  if (options.color !== undefined) {
    contentState.color = options.color;
  }

  if (options.stepColor !== undefined) {
    contentState.stepColor = options.stepColor;
  }

  if (options.autoDismissSeconds !== undefined) {
    contentState.autoDismissSeconds = options.autoDismissSeconds;
  }

  if (options.autoDismissMinutes !== undefined) {
    contentState.autoDismissMinutes = options.autoDismissMinutes;
  }

  return contentState;
};

const loadMetrics = async (options) => {
  if (options.metrics && options.metricsFile) {
    throw new Error("Provide either --metrics or --metrics-file, not both.");
  }

  if (options.metricsFile) {
    return readJsonArrayFile(options.metricsFile, "metrics-file");
  }

  if (options.metrics) {
    return parseJsonArrayString(options.metrics, "metrics");
  }

  return undefined;
};

const toApiContentState = (contentState) => {
  const keyMap = {
    numberOfSteps: "number_of_steps",
    currentStep: "current_step",
    upperLimit: "upper_limit",
    stepColor: "step_color",
    autoDismissMinutes: "auto_dismiss_minutes",
    autoDismissSeconds: "auto_dismiss_seconds",
    durationSeconds: "duration_seconds",
    countsDown: "counts_down",
    timerStartAt: "timer_start_at",
    timerEndAt: "timer_end_at",
  };

  const mapped = {};
  for (const [key, value] of Object.entries(contentState)) {
    if (value === undefined) {
      continue;
    }
    if (keyMap[key]) {
      mapped[keyMap[key]] = value;
    } else {
      mapped[key] = value;
    }
  }
  return mapped;
};

const toApiLiveActivityStartRequest = (
  contentState,
  action,
  secondaryAction
) => {
  const request = {
    content_state: toApiContentState(contentState),
  };

  if (action !== undefined) {
    request.action = action;
  }

  if (secondaryAction !== undefined) {
    request.secondary_action = secondaryAction;
  }

  return request;
};

const withTargetChannels = (request, channels) => {
  if (!channels || channels.length === 0) {
    return request;
  }

  return {
    ...request,
    target: {
      channels,
    },
  };
};

const withTargetUsers = (request, users) => {
  if (!users || users.length === 0) {
    return request;
  }

  return {
    ...request,
    target: {
      ...request.target,
      users,
    },
  };
};

const withTags = (request, tags, metadata) => {
  if (metadata !== undefined) request = { ...request, metadata };
  if (tags === undefined) {
    return request;
  }

  return {
    ...request,
    tags,
  };
};

const toApiLiveActivityUpdateRequest = (
  activityId,
  contentState,
  action,
  secondaryAction
) => {
  const request = {
    activity_id: activityId,
    content_state: toApiContentState(contentState),
  };

  if (action !== undefined) {
    request.action = action;
  }

  if (secondaryAction !== undefined) {
    request.secondary_action = secondaryAction;
  }

  return request;
};

const toApiLiveActivityEndRequest = (
  activityId,
  contentState,
  action,
  secondaryAction
) => {
  const request = {
    activity_id: activityId,
    content_state: toApiContentState(contentState),
  };

  if (action !== undefined) {
    request.action = action;
  }

  if (secondaryAction !== undefined) {
    request.secondary_action = secondaryAction;
  }

  return request;
};

const toApiLiveActivityStreamRequest = (
  contentState,
  action,
  secondaryAction
) => {
  const request = {
    content_state: toApiContentState(contentState),
  };

  if (action !== undefined) {
    request.action = action;
  }

  if (secondaryAction !== undefined) {
    request.secondary_action = secondaryAction;
  }

  return request;
};

const toApiLiveActivityStreamDeleteRequest = (
  contentState,
  action,
  secondaryAction
) => {
  const request = {};

  if (contentState !== undefined) {
    request.content_state = toApiContentState(contentState);
  }

  if (action !== undefined) {
    request.action = action;
  }

  if (secondaryAction !== undefined) {
    request.secondary_action = secondaryAction;
  }

  return request;
};

const loadContentState = async (options, mode) => {
  let contentState = {};

  if (options.contentStateFile) {
    const fromFile = await readJsonFile(
      options.contentStateFile,
      "content-state-file"
    );
    contentState = { ...contentState, ...fromFile };
  }

  if (options.contentState) {
    const fromString = parseJsonString(
      options.contentState,
      "content-state"
    );
    contentState = { ...contentState, ...fromString };
  }

  const fromFlags = buildContentStateFromOptions(options);
  contentState = { ...contentState, ...fromFlags };

  const metrics = await loadMetrics(options);
  if (metrics !== undefined) {
    contentState.metrics = metrics;
  }

  if (Object.keys(contentState).length === 0) {
    throw new Error(
      "contentState is required. Provide --content-state, --content-state-file, or field flags."
    );
  }

  validateContentState(contentState, mode);

  return contentState;
};

const loadOptionalContentState = async (options, mode) => {
  let contentState = {};

  if (options.contentStateFile) {
    const fromFile = await readJsonFile(
      options.contentStateFile,
      "content-state-file"
    );
    contentState = { ...contentState, ...fromFile };
  }

  if (options.contentState) {
    const fromString = parseJsonString(
      options.contentState,
      "content-state"
    );
    contentState = { ...contentState, ...fromString };
  }

  const fromFlags = buildContentStateFromOptions(options);
  contentState = { ...contentState, ...fromFlags };

  const metrics = await loadMetrics(options);
  if (metrics !== undefined) {
    contentState.metrics = metrics;
  }

  if (Object.keys(contentState).length === 0) {
    return undefined;
  }

  validateContentState(contentState, mode);
  return contentState;
};

const formatError = (error) => {
  if (!error) {
    return "Unknown error";
  }

  if (typeof error === "string") {
    return error;
  }

  if (error instanceof Error) {
    return error.message || "Unknown error";
  }

  return "Unknown error";
};

const tryParseJson = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const readErrorResponse = async (response) => {
  if (!response || typeof response.text !== "function") {
    return null;
  }

  try {
    const target = typeof response.clone === "function" ? response.clone() : response;
    const text = await target.text();
    return text || null;
  } catch {
    return null;
  }
};

const buildErrorDetails = async (error) => {
  const details = {
    message: formatError(error),
  };

  if (error?.response) {
    details.status = error.response.status;
    details.statusText = error.response.statusText;
    details.url = error.response.url;

    const responseText = await readErrorResponse(error.response);
    if (responseText) {
      details.responseBody = tryParseJson(responseText) ?? responseText;
    }
  }

  if (error?.cause instanceof Error) {
    details.cause = error.cause.message || String(error.cause);
  }

  return details;
};

// Set when a command authenticates with the browser sign-in rather than an API key.
let usingSignIn = false;

const handleError = async (error, options, exitCode = 1) => {
  const details = await buildErrorDetails(error);
  // Disconnecting the CLI in the web app rejects its token at once, before it expires.
  if (usingSignIn && details.status === 401) {
    details.message =
      "Your ActivitySmith sign-in was disconnected or expired. Run activitysmith auth login to sign in again.";
  }

  if (options?.json) {
    console.log(JSON.stringify({ error: details }, null, 2));
  } else {
    console.error(details.message);
    if (details.status) {
      console.error(`Status: ${details.status} ${details.statusText || ""}`.trim());
    }
    if (details.url) {
      console.error(`URL: ${details.url}`);
    }
    if (details.responseBody) {
      const responseText =
        typeof details.responseBody === "string"
          ? details.responseBody
          : JSON.stringify(details.responseBody, null, 2);
      const maxLength = 2000;
      const trimmed =
        responseText.length > maxLength
          ? `${responseText.slice(0, maxLength)}... (truncated)`
          : responseText;
      console.error(`Response: ${trimmed}`);
    }
    if (details.cause) {
      console.error(`Cause: ${details.cause}`);
    }
  }

  process.exit(exitCode);
};

// Returns the API key, or a current access token from the saved sign-in. The REST API accepts
// either as a Bearer token.
const requireApiKey = async (options) => {
  const configuredKey = options.apiKey || process.env.ACTIVITYSMITH_API_KEY;
  const apiKey = configuredKey || (await getAccessToken());
  usingSignIn = !configuredKey && Boolean(apiKey);
  if (!apiKey) {
    throw new Error(
      "Missing API key. Run activitysmith auth login, provide --api-key, or set ACTIVITYSMITH_API_KEY."
    );
  }
  return apiKey;
};

const outputResult = (payload, options, lines) => {
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  lines.filter(Boolean).forEach((line) => console.log(line));
};

const pushCommand = program
  .command("push")
  .description("Send a push notification, or replace or dismiss one you already sent")
  // Not requiredOption: commander would then demand --title for the dismiss subcommand too.
  .option("--title <title>", "Push title (required to send or replace)")
  .option(
    "--replace <notification-id>",
    "Silently replace a sent push notification, using the notification ID from its send output"
  )
  .option("--message <message>", "Push message")
  .option("--subtitle <subtitle>", "Push subtitle")
  .option(
    "--media <url>",
    "HTTPS URL for image, audio, or video shown when the notification is expanded"
  )
  .option("--icon <url>", "HTTPS image URL for the notification icon, such as a logo or avatar")
  .addOption(
    new Option("--interruption-level <level>", "Notification interruption level").choices([
      "passive",
      "active",
      "time-sensitive",
    ])
  )
  .option(
    "--sound <name>",
    `${SOUND_HELP} (defaults to your Push Notifications sound)`,
    parseSoundOption
  )
  .option("--redirection <url>", "HTTPS or shortcuts:// URL opened when notification is tapped")
  .option("--actions <json>", "Actions JSON array (max 4)")
  .option("--actions-file <path>", "Path to actions JSON array file")
  .option(
    "--channels <channels>",
    "Comma-separated channel slugs (optional)",
    parseChannelsOption
  )
  .addOption(
    new Option(
      "--users <emails>",
      "Send only to these team members, by the email each one signs in with (comma-separated)"
    )
      .argParser(parseUsersOption)
      .conflicts("channels")
  )
  .option(
    "--tags <tags>",
    "Comma-separated tags for organizing history (repeatable)",
    parseTagsOption
  )
  .option("--metadata <json>", "Metadata JSON object shown in ActivitySmith details")
    .option("--metadata-file <path>", "Path to a Metadata JSON object file");

addScheduleOptions(pushCommand, "Send the Push Notification")
    .action(async (options) => {
    const globalOptions = program.opts();

    if (options.title === undefined) {
      pushCommand.error("error: required option '--title <title>' not specified");
    }

    try {
      const apiKey = await requireApiKey(globalOptions);
      const client = createClient(apiKey);
      const actions = await loadPushActions(options);
      validatePushMediaOptions({
        media: options.media,
        actions,
      });
      if (options.replace !== undefined) {
        if (
          options.channels !== undefined ||
          options.users !== undefined ||
          options.interruptionLevel !== undefined ||
          options.sound !== undefined
        ) {
          throw new Error(
            "--channels, --users, --interruption-level, and --sound cannot be combined with --replace. Replacements go to the original recipients and arrive silently."
          );
        }
        if (isScheduling(options)) {
          throw new Error("--in and --at cannot be combined with --replace. A replacement goes out right away.");
        }
        if (options.replace.trim() === "") {
          throw new Error("--replace requires the notification ID from the original push output.");
        }
      }

      const pushNotificationRequest = withSchedule(withTargetUsers(withTargetChannels(
        {
          title: options.title,
          message: options.message,
          subtitle: options.subtitle,
          media:
            options.media !== undefined
              ? normalizeHttpsUrl(options.media, "media")
              : undefined,
          icon:
            options.icon !== undefined
              ? normalizeHttpsUrl(options.icon, "icon")
              : undefined,
          interruption_level: options.interruptionLevel,
          sound: options.sound,
          redirection:
            options.redirection !== undefined
              ? normalizeOpenUrl(options.redirection, "redirection")
              : undefined,
          actions,
          tags: options.tags,
          metadata: await loadMetadata(options),
        },
        options.channels
      ), options.users), options);

      const isReplacement = options.replace !== undefined;
      const response = isReplacement
        ? await client.notifications.replace(options.replace.trim(), pushNotificationRequest, agentRequestInit())
        : await client.notifications.sendPushNotification({
            pushNotificationRequest,
          }, agentRequestInit());
      const devicesNotified = response?.devices_notified ?? response?.devicesNotified;
      const notificationId = response?.notification_id ?? response?.notificationId;

      outputResult(response, globalOptions, scheduledResultLines(response, "Push Notification") ?? [
        isReplacement ? "Push replaced." : "Push sent.",
        response?.success !== undefined
          ? `Success: ${response.success}`
          : null,
        devicesNotified !== undefined
          ? `Devices notified: ${devicesNotified}`
          : null,
        notificationId ? `Notification ID: ${notificationId}` : null,
      ]);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

pushCommand
  .command("dismiss")
  .description(
    "Clear a sent push notification from the Lock Screen and Notification Center. History keeps it."
  )
  .argument("<notification-id>", "Notification ID from the push send output")
  .action(async (notificationId) => {
    const globalOptions = program.opts();

    try {
      const id = String(notificationId).trim();
      if (!id) {
        throw new Error("Notification ID is required.");
      }
      const apiKey = await requireApiKey(globalOptions);
      const client = createClient(apiKey);
      const response = await client.notifications.dismiss(id);
      const dismissedAt = response?.dismissed_at ?? response?.dismissedAt;

      outputResult(response, globalOptions, [
        "Push dismissed.",
        `Notification ID: ${response?.notification_id ?? response?.notificationId ?? id}`,
        dismissedAt ? `Dismissed at: ${dismissedAt}` : null,
      ]);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

program
  .command("badge")
  .alias("badge-count")
  .description("Set App Icon Badge Count; pass 0 to clear it")
  .argument(
    "<value>",
    "App Icon Badge Count; pass 0 to clear it",
    parseBadgeCountArgument
  )
  .option(
    "--channels <channels>",
    "Comma-separated channel slugs (optional)",
    parseChannelsOption
  )
  .action(async (value, options) => {
    const globalOptions = program.opts();

    try {
      const apiKey = await requireApiKey(globalOptions);
      const client = createClient(apiKey);
      const response = await client.badgeCount(
        value,
        options.channels ? { channels: options.channels } : undefined
      );

      outputResult(response, globalOptions, [
        value === 0
          ? "App Icon Badge Count cleared."
          : "App Icon Badge Count updated.",
        response?.badge !== undefined ? `Badge: ${response.badge}` : null,
        response?.devicesUpdated !== undefined || response?.devicesNotified !== undefined
          ? `Devices updated: ${response.devicesUpdated ?? response.devicesNotified}`
          : null,
      ]);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

const metricsCommand = program
  .command("metrics")
  .alias("metric")
  .description("Create widget metrics and update their values");

metricsCommand
  .command("create")
  .description("Create a widget metric, or update the fields you pass for an existing one")
  .argument("<metric-key>", "Metric key")
  .option("--label <label>", "Name shown on the widget (defaults to a label made from the key)")
  .option("--format <format>", "number, currency, percent, unit, or string (defaults to number)")
  .option("--currency-code <code>", "3-letter ISO currency code, required for the currency format")
  .option("--unit <unit>", "Unit suffix for the unit format, such as ms or GB")
  .option("--unit-spacing <spacing>", "For the unit format: none (120ms) or space (120 ms)")
  .action(async (metricKey, options) => {
    const globalOptions = program.opts();

    try {
      const apiKey = await requireApiKey(globalOptions);
      const client = createClient(apiKey);
      const definition = Object.fromEntries(
        Object.entries({
          label: options.label,
          format: options.format,
          currency_code: options.currencyCode,
          unit: options.unit,
          unit_spacing: options.unitSpacing,
        }).filter(([, value]) => value !== undefined)
      );
      const response = await client.metrics.create(
        metricKey,
        Object.keys(definition).length > 0 ? definition : undefined
      );

      outputResult(response, globalOptions, ["Metric saved."]);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

metricsCommand
  .command("update")
  .description("Update a widget metric value")
  .argument("<metric-key>", "Metric key")
  .argument("<value>", "Metric value")
  .action(async (metricKey, rawValue) => {
    const globalOptions = program.opts();

    try {
      const apiKey = await requireApiKey(globalOptions);
      const client = createClient(apiKey);
      const value = parseMetricValueArgument(rawValue);
      const response = await client.metrics.update(metricKey, value);

      outputResult(response, globalOptions, ["Metric value updated."]);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

const activityCommand = program
  .command("activity")
  .description("Start, update, and end Live Activities");

addLiveActivityActionOptions(addContentStateOptions(addScheduleOptions(
  activityCommand
    .command("stream")
    .description("Send a stateless Live Activity stream update")
    .addHelpText(
      "after",
      "\niOS limits how often a Live Activity can update. Short bursts are fine, but avoid updating the same Live Activity more often than every couple of minutes for long periods.\n"
    )
    .argument("<stream-key>", "Stable stream key")
    .option(
      "--channels <channels>",
      "Comma-separated channel slugs (optional)",
      parseChannelsOption
    )
    .option(
      "--tags <tags>",
      "Comma-separated tags for organizing history (repeatable)",
      parseTagsOption
    )
    .option("--clear-tags", "Remove all Tags from this stream")
    .option(
      "--sound <name>",
      `${SOUND_HELP}. A new stream defaults to your Live Activities sound; updates are silent by default, and iOS plays an update sound only while the screen is on`,
      parseSoundOption
    )
    .option("--relevance-score <number>", RELEVANCE_SCORE_HELP, parseRelevanceScoreOption)
    .option("--metadata <json>", "Metadata JSON object shown in ActivitySmith details")
    .option("--metadata-file <path>", "Path to a Metadata JSON object file"),
  "Send this update"
)
    .action(async (streamKey, options) => {
      const globalOptions = program.opts();

      try {
        if (options.clearTags && options.tags !== undefined) {
          throw new Error("Use either --tags or --clear-tags, not both.");
        }
        const apiKey = await requireApiKey(globalOptions);
        const client = createClient(apiKey);
        const contentState = await loadContentState(options, "stream");
        const action = await loadLiveActivityAction(options);
        const secondaryAction = await loadLiveActivitySecondaryAction(options);

        const response = await client.liveActivities.stream(
          streamKey,
          withSchedule(withRelevanceScore(
            withSound(
              withTags(
                withTargetChannels(
                  toApiLiveActivityStreamRequest(
                    contentState,
                    action,
                    secondaryAction
                  ),
                  options.channels
                ),
                options.clearTags ? [] : options.tags,
                await loadMetadata(options)
              ),
              options.sound
            ),
            options.relevanceScore
          ), options)
        );

        const activityId = response?.activityId ?? response?.activity_id;
        const operation = response?.operation;
        outputResult(response, globalOptions, scheduledResultLines(response, "Live Activity stream update") ?? [
          "Live Activity stream reconciled.",
          streamKey ? `Stream key: ${streamKey}` : null,
          operation ? `Operation: ${operation}` : null,
          activityId ? `Activity ID: ${activityId}` : null,
        ]);
      } catch (error) {
        await handleError(error, globalOptions);
      }
    })
));

addLiveActivityActionOptions(addContentStateOptions(
  activityCommand
    .command("start")
    .description("Start a Live Activity")
    .option(
      "--channels <channels>",
      "Comma-separated channel slugs (optional)",
      parseChannelsOption
    )
    .option(
      "--tags <tags>",
      "Comma-separated tags for organizing history (repeatable)",
      parseTagsOption
    )
    .option(
      "--sound <name>",
      `${SOUND_HELP} (defaults to your Live Activities sound)`,
      parseSoundOption
    )
    .option("--relevance-score <number>", RELEVANCE_SCORE_HELP, parseRelevanceScoreOption)
    .option("--metadata <json>", "Metadata JSON object shown in ActivitySmith details")
    .option("--metadata-file <path>", "Path to a Metadata JSON object file")
    .action(async (options) => {
      const globalOptions = program.opts();

      try {
        const apiKey = await requireApiKey(globalOptions);
        const client = createClient(apiKey);
        const contentState = await loadContentState(options, "start");
        const action = await loadLiveActivityAction(options);
        const secondaryAction = await loadLiveActivitySecondaryAction(options);

        const response = await client.liveActivities.startLiveActivity({
          liveActivityStartRequest: withRelevanceScore(
            withSound(
              withTags(
                withTargetChannels(
                  toApiLiveActivityStartRequest(
                    contentState,
                    action,
                    secondaryAction
                  ),
                  options.channels
                ),
                options.tags,
                await loadMetadata(options)
              ),
              options.sound
            ),
            options.relevanceScore
          ),
        });

        const activityId = response?.activityId ?? response?.activity_id;
        outputResult(response, globalOptions, [
          "Live Activity started.",
          activityId ? `Activity ID: ${activityId}` : null,
        ]);
      } catch (error) {
        await handleError(error, globalOptions);
      }
    })
));

addLiveActivityActionOptions(addContentStateOptions(
  activityCommand
    .command("update")
    .description("Update a Live Activity")
    .requiredOption("--activity-id <id>", "Live Activity ID")
    .option("--tags <tags>", "Replace Tags for this Live Activity (repeatable)", parseTagsOption)
    .option("--clear-tags", "Remove all Tags from this Live Activity")
    .option("--sound <name>", LIVE_ACTIVITY_CHANGE_SOUND_HELP, parseSoundOption)
    .option("--relevance-score <number>", RELEVANCE_SCORE_HELP, parseRelevanceScoreOption)
    .option("--metadata <json>", "Metadata JSON object shown in ActivitySmith details")
    .option("--metadata-file <path>", "Path to a Metadata JSON object file")
    .action(async (options) => {
      const globalOptions = program.opts();

      try {
        if (options.clearTags && options.tags !== undefined) {
          throw new Error("Use either --tags or --clear-tags, not both.");
        }
        const apiKey = await requireApiKey(globalOptions);
        const client = createClient(apiKey);
        const contentState = await loadContentState(options, "update");
        const action = await loadLiveActivityAction(options);
        const secondaryAction = await loadLiveActivitySecondaryAction(options);

        const response = await client.liveActivities.updateLiveActivity({
          liveActivityUpdateRequest: withRelevanceScore(withSound(withTags(toApiLiveActivityUpdateRequest(
            options.activityId,
            contentState,
            action,
            secondaryAction
          ), options.clearTags ? [] : options.tags, await loadMetadata(options)), options.sound),
          options.relevanceScore),
        });

        outputResult(response, globalOptions, [
          "Live Activity updated.",
          options.activityId ? `Activity ID: ${options.activityId}` : null,
        ]);
      } catch (error) {
        await handleError(error, globalOptions);
      }
    })
));

addLiveActivityActionOptions(addContentStateOptions(
  activityCommand
    .command("end")
    .description("End a Live Activity")
    .requiredOption("--activity-id <id>", "Live Activity ID")
    .option("--tags <tags>", "Replace Tags for this Live Activity (repeatable)", parseTagsOption)
    .option("--clear-tags", "Remove all Tags from this Live Activity")
    .option("--sound <name>", LIVE_ACTIVITY_CHANGE_SOUND_HELP, parseSoundOption)
    .option("--metadata <json>", "Metadata JSON object shown in ActivitySmith details")
    .option("--metadata-file <path>", "Path to a Metadata JSON object file")
    .action(async (options) => {
      const globalOptions = program.opts();

      try {
        if (options.clearTags && options.tags !== undefined) {
          throw new Error("Use either --tags or --clear-tags, not both.");
        }
        const apiKey = await requireApiKey(globalOptions);
        const client = createClient(apiKey);
        const contentState = await loadContentState(options, "end");
        const action = await loadLiveActivityAction(options);
        const secondaryAction = await loadLiveActivitySecondaryAction(options);

        const response = await client.liveActivities.endLiveActivity({
          liveActivityEndRequest: withSound(withTags(toApiLiveActivityEndRequest(
            options.activityId,
            contentState,
            action,
            secondaryAction
          ), options.clearTags ? [] : options.tags, await loadMetadata(options)), options.sound),
        });

        outputResult(response, globalOptions, [
          "Live Activity ended.",
          options.activityId ? `Activity ID: ${options.activityId}` : null,
        ]);
      } catch (error) {
        await handleError(error, globalOptions);
      }
    }),
  { includeAutoDismiss: true }
));

addLiveActivityActionOptions(addContentStateOptions(addScheduleOptions(
  activityCommand
    .command("end-stream")
    .description("End a stateless Live Activity stream")
    .argument("<stream-key>", "Stable stream key")
    .option("--tags <tags>", "Comma-separated Tags", parseTagsOption)
    .option("--clear-tags", "Clear existing Tags")
    .option("--sound <name>", LIVE_ACTIVITY_CHANGE_SOUND_HELP, parseSoundOption)
    .option("--metadata <json>", "Metadata as a JSON object")
    .option("--metadata-file <path>", "Metadata JSON file path"),
  "End the Live Activity"
)
    .action(async (streamKey, options) => {
      const globalOptions = program.opts();

      try {
        if (options.clearTags && options.tags !== undefined) throw new Error("Provide either --tags or --clear-tags, not both.");
        const tags = options.clearTags ? [] : options.tags;
        const metadata = await loadMetadata(options);
        const apiKey = await requireApiKey(globalOptions);
        const client = createClient(apiKey);
        const contentState = await loadOptionalContentState(options, "end");
        const action = await loadLiveActivityAction(options);
        const secondaryAction = await loadLiveActivitySecondaryAction(options);

        let request =
          contentState !== undefined ||
          action !== undefined ||
          secondaryAction !== undefined || tags !== undefined || metadata !== undefined ||
          options.sound !== undefined
            ? toApiLiveActivityStreamDeleteRequest(
                contentState,
                action,
                secondaryAction
              )
            : undefined;

        if (tags !== undefined) request.tags = tags;
        if (metadata !== undefined) request.metadata = metadata;
        if (options.sound !== undefined) request.sound = options.sound;
        if (isScheduling(options)) request = withSchedule(request ?? {}, options);
        const response = await client.liveActivities.endStream(streamKey, request);

        const activityId = response?.activityId ?? response?.activity_id;
        const operation = response?.operation;
        outputResult(response, globalOptions, scheduledResultLines(response, "Live Activity stream end") ?? [
          "Live Activity stream ended.",
          streamKey ? `Stream key: ${streamKey}` : null,
          operation ? `Operation: ${operation}` : null,
          activityId ? `Activity ID: ${activityId}` : null,
        ]);
      } catch (error) {
        await handleError(error, globalOptions);
      }
    }),
  { includeAutoDismiss: true, includeAutoDismissSeconds: true }
));

const APP_STORE_URL = "https://apps.apple.com/us/app/activitysmith/id6752254835";

// Account endpoints the generated SDK does not cover. Same API and SDK header as the SDK client, so
// errors print the same way and usage shows the CLI version.
// `rawBody` with `contentType` sends bytes as they are, such as a screenshot upload.
const apiRequest = async (path, { token, method = "GET", body, rawBody, contentType } = {}) => {
  const response = await fetch(`${DEFAULT_API_RESOURCE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "X-ActivitySmith-SDK": `cli-v${version}`,
      ...agentHeaders(),
      ...(rawBody ? { "Content-Type": contentType } : body ? { "Content-Type": "application/json" } : {}),
    },
    ...(rawBody ? { body: rawBody } : body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const error = new Error(`Request failed with status ${response.status}`);
    error.response = response;
    throw error;
  }
  return response.json();
};

const describeDevice = (device) => {
  const name = device.device_name || device.device_type || "Device";
  const system = [device.system_name, device.system_version].filter(Boolean).join(" ");
  const details = [system, device.is_active ? "active" : "inactive", device.user_email].filter(Boolean);
  return `- ${name} (${details.join(", ")}) ID: ${device.device_id}`;
};

const devicesCommand = program
  .command("devices")
  .description("List the iPhones and iPads paired to your account");

devicesCommand
  .command("list", { isDefault: true })
  .description("List paired devices, active ones first")
  .option("--include-inactive", "Also list devices that can no longer receive deliveries")
  .action(async (options) => {
    const globalOptions = program.opts();

    try {
      const token = await requireApiKey(globalOptions);
      const query = options.includeInactive ? "?include_inactive=true" : "";
      const result = await apiRequest(`/account/devices${query}`, { token });
      const devices = Array.isArray(result.devices) ? result.devices : [];
      const active = devices.filter((device) => device.is_active).length;
      outputResult(
        result,
        globalOptions,
        devices.length === 0
          ? [
              "No paired devices.",
              "Install ActivitySmith from the App Store, sign in with this account, and allow notifications:",
              APP_STORE_URL,
            ]
          : [
              `${devices.length} ${devices.length === 1 ? "device" : "devices"}, ${active} active:`,
              ...devices.map(describeDevice),
              result.meta?.has_more ? "More devices exist. Use --json to see the meta.next_offset value." : null,
            ]
      );
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

const SCHEDULED_STATUSES = ["scheduled", "sending", "sent", "failed", "cancelled"];
const SCHEDULED_KINDS = ["push_notification", "live_activity_stream_set", "live_activity_stream_end"];
const SCHEDULED_KIND_LABELS = {
  push_notification: "Push Notification",
  live_activity_stream_set: "Live Activity update",
  live_activity_stream_end: "Live Activity end",
};
const SCHEDULED_STATUS_WORDS = { sending: "being sent" };

const parseScheduledLimit = (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new InvalidArgumentError("limit must be a whole number from 1 to 100");
  }
  return parsed;
};

const parseScheduledOffset = (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new InvalidArgumentError("offset must be a whole number, 0 or more");
  }
  return parsed;
};

const describeScheduledTarget = (scheduled) =>
  scheduled.stream_key ? `stream ${scheduled.stream_key}` : (scheduled.request?.title ?? "");

const scheduledTable = (items) => {
  const rows = [
    ["SCHEDULE ID", "KIND", "STATUS", "SEND AT", "STREAM KEY OR TITLE"],
    ...items.map((scheduled) => [
      scheduled.schedule_id,
      SCHEDULED_KIND_LABELS[scheduled.kind] ?? scheduled.kind,
      scheduled.status,
      formatUtcTime(scheduled.send_at),
      describeScheduledTarget(scheduled),
    ]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => String(row[column] ?? "").length)));
  return rows.map((row) =>
    row.map((cell, column) => (column === row.length - 1 ? String(cell ?? "") : String(cell ?? "").padEnd(widths[column]))).join("  ").trimEnd()
  );
};

const scheduledDetailLines = (scheduled) => {
  const result = scheduled.result ?? null;
  const notificationId = result?.notification_id;
  const activityId = result?.activity_id;
  return [
    `Schedule ID: ${scheduled.schedule_id}`,
    `Kind: ${SCHEDULED_KIND_LABELS[scheduled.kind] ?? scheduled.kind}`,
    `Status: ${scheduled.status}`,
    scheduled.status_reason ? `Reason: ${scheduled.status_reason}` : null,
    `Send at: ${formatUtcTime(scheduled.send_at)}`,
    scheduled.stream_key ? `Stream key: ${scheduled.stream_key}` : null,
    scheduled.request?.title ? `Title: ${scheduled.request.title}` : null,
    scheduled.finished_at ? `Finished at: ${formatUtcTime(scheduled.finished_at)}` : null,
    notificationId ? `Notification ID: ${notificationId}` : null,
    activityId ? `Activity ID: ${activityId}` : null,
    result?.devices_notified !== undefined ? `Devices notified: ${result.devices_notified}` : null,
    result?.message && scheduled.status === "failed" ? `Message: ${result.message}` : null,
    scheduled.status === "scheduled" ? `Cancel it with: activitysmith scheduled cancel ${scheduled.schedule_id}` : null,
  ];
};

const readErrorJson = async (response) => {
  try {
    return await response.clone().json();
  } catch {
    return null;
  }
};

// Replaces the generic "Request failed" message for an unknown or finished scheduled send.
const explainScheduledError = async (error, scheduleId) => {
  const status = error?.response?.status;
  if (status === 404) {
    error.message = `No scheduled send ${scheduleId} on this account. Run activitysmith scheduled list to see your scheduled sends.`;
  } else if (status === 409) {
    const body = await readErrorJson(error.response);
    const state = SCHEDULED_STATUS_WORDS[body?.status] ?? body?.status;
    error.message = state
      ? `Not cancelled: scheduled send ${scheduleId} is already ${state}.`
      : `Not cancelled: scheduled send ${scheduleId} is no longer waiting to go out.`;
  }
  return error;
};

const scheduledCommand = program
  .command("scheduled")
  .description("List, check, and cancel Push Notifications and Live Activity updates scheduled with --in or --at");

scheduledCommand
  .command("list", { isDefault: true })
  .description("List scheduled sends, latest first. With --status scheduled, the soonest comes first")
  .addOption(new Option("--status <status>", "Only list scheduled sends with this status").choices(SCHEDULED_STATUSES))
  .addOption(new Option("--kind <kind>", "Only list this kind of scheduled send").choices(SCHEDULED_KINDS))
  .option("--stream-key <key>", "Only list updates for this Live Activity stream")
  .option("--limit <number>", "Maximum scheduled sends to list, 1 to 100 (default 50)", parseScheduledLimit)
  .option("--offset <number>", "Scheduled sends to skip, for the next page", parseScheduledOffset)
  .action(async (options) => {
    const globalOptions = program.opts();

    try {
      const token = await requireApiKey(globalOptions);
      const params = new URLSearchParams();
      if (options.status) params.set("status", options.status);
      if (options.kind) params.set("kind", options.kind);
      if (options.streamKey) params.set("stream_key", options.streamKey);
      if (options.limit !== undefined) params.set("limit", String(options.limit));
      if (options.offset !== undefined) params.set("offset", String(options.offset));
      const query = params.size > 0 ? `?${params}` : "";
      const result = await apiRequest(`/scheduled${query}`, { token });
      const items = Array.isArray(result.scheduled) ? result.scheduled : [];
      const total = result.meta?.total ?? items.length;
      outputResult(
        result,
        globalOptions,
        items.length === 0
          ? ["No scheduled sends."]
          : [
              `${total} scheduled ${total === 1 ? "send" : "sends"}${items.length < total ? `, showing ${items.length}` : ""}:`,
              ...scheduledTable(items),
              result.meta?.has_more ? `More scheduled sends exist. Run again with --offset ${result.meta.next_offset} to see them.` : null,
            ]
      );
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

scheduledCommand
  .command("get")
  .description("Show one scheduled send with its status and result")
  .argument("<schedule-id>", "Schedule ID from the scheduled output")
  .action(async (scheduleId) => {
    const globalOptions = program.opts();

    try {
      const token = await requireApiKey(globalOptions);
      const result = await apiRequest(`/scheduled/${encodeURIComponent(scheduleId)}`, { token });
      outputResult(result, globalOptions, scheduledDetailLines(result));
    } catch (error) {
      await handleError(await explainScheduledError(error, scheduleId), globalOptions);
    }
  });

scheduledCommand
  .command("cancel")
  .description("Cancel a scheduled send before it goes out")
  .argument("<schedule-id>", "Schedule ID from the scheduled output")
  .action(async (scheduleId) => {
    const globalOptions = program.opts();

    try {
      const token = await requireApiKey(globalOptions);
      const result = await apiRequest(`/scheduled/${encodeURIComponent(scheduleId)}`, { token, method: "DELETE" });
      outputResult(result, globalOptions, [
        "Scheduled send cancelled. It will not go out.",
        `Schedule ID: ${result.schedule_id ?? scheduleId}`,
        result.send_at ? `It was due at: ${formatUtcTime(result.send_at)}` : null,
      ]);
    } catch (error) {
      await handleError(await explainScheduledError(error, scheduleId), globalOptions);
    }
  });

const keysCommand = program
  .command("keys")
  .description("Create API keys for CI, servers, and scripts");

keysCommand
  .command("create")
  .description(
    "Create an API key with the browser sign-in. The first time, approve API key access in the browser"
  )
  .requiredOption("--name <name>", 'Key name, such as "GitHub Actions"')
  .option("--channels <slugs>", "Comma-separated channel slugs. The key reaches only these Channels")
  .option("--raw", "Print only the key on standard output, for piping it into a secret store")
  .action(async (options) => {
    const globalOptions = program.opts();

    try {
      // API keys cannot create keys, so this always uses the browser sign-in, even when an API key is set.
      let stored = null;
      try {
        stored = readCredentials();
      } catch {
        // An unreadable sign-in is replaced by the login below.
      }
      if (!hasScope(stored, API_KEYS_SCOPE)) {
        console.error("Approve API key access in the browser so the CLI can create API keys.");
        await login({ scope: `${LOGIN_SCOPES} ${API_KEYS_SCOPE}` });
      }
      const token = await getAccessToken();
      usingSignIn = true;
      const channels = String(options.channels ?? "")
        .split(",")
        .map((slug) => slug.trim())
        .filter(Boolean);
      const result = await apiRequest("/account/api-keys", {
        token,
        method: "POST",
        body: { name: options.name, ...(channels.length > 0 ? { channels } : {}) },
      });
      const key = result.api_key?.key;
      if (!key) {
        throw new Error("The API did not return a key. Run the command again.");
      }

      if (options.raw) {
        process.stdout.write(`${key}\n`);
        console.error(`Created API key "${result.api_key.name}". Store it as a secret and never commit it.`);
        return;
      }
      outputResult(result, globalOptions, [
        `Created API key "${result.api_key.name}".`,
        `Key: ${key}`,
        "This is the only time the key is shown. Store it as a secret named ACTIVITYSMITH_API_KEY and never commit it.",
      ]);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

// Approvals. Agents ask the user for approval before an action the user wants to approve, such as
// sending an email or deploying, and go ahead only when this exits 0. The request is a Push
// Notification that opens a review screen in the iOS app (backend docs/approval-review.md).
const APPROVAL_SCOPE_TYPES = ["working_directory", "repository", "project", "environment", "customer", "account", "resource"];
// Each request waits at most this long on the server, then the CLI asks again.
const APPROVAL_POLL_SECONDS = 45;
const APPROVAL_EXIT = { approved: 0, not_approved: 1, error: 2, pending: 3, replied: 4, chosen: 5 };
// Approvals are always Push Notifications now. The API ignores these, so old scripts keep working.
const DEPRECATED_APPROVAL_FLAGS = [
  ["delivery", "--delivery"],
  ["color", "--color"],
  ["icon", "--icon"],
  ["badge", "--badge"],
];

const parseApprovalScope = (value) => {
  const separator = value.indexOf(":");
  const type = separator > 0 ? value.slice(0, separator).trim() : "";
  const scopeValue = separator > 0 ? value.slice(separator + 1).trim() : "";
  if (!APPROVAL_SCOPE_TYPES.includes(type) || !scopeValue) {
    throw new InvalidArgumentError(
      `scope must be <type>:<value>, where type is one of ${APPROVAL_SCOPE_TYPES.join(", ")}`
    );
  }
  return { type, value: scopeValue };
};

const parsePositiveSeconds = (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new InvalidArgumentError("timeout must be a whole number of seconds, 1 or more");
  }
  return parsed;
};

const MAX_APPROVAL_EXPIRY_MINUTES = 24 * 60;

// The API takes whole minutes.
const parseExpiresInOption = (value) => {
  const minutes = parseDurationSeconds(value, "--expires-in") / 60;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_APPROVAL_EXPIRY_MINUTES) {
    throw new InvalidArgumentError("--expires-in must be whole minutes from 1m to 24h, such as 45m or 8h");
  }
  return minutes;
};

// Wraps a parser for a repeatable option so commander reports its errors as invalid arguments.
const repeatable = (parse) => (value, previous = []) => {
  try {
    return [...previous, parse(value)];
  } catch (error) {
    throw new InvalidArgumentError(error.message);
  }
};

const APPROVAL_EXIT_BY_STATUS = {
  approved: APPROVAL_EXIT.approved,
  replied: APPROVAL_EXIT.replied,
  chosen: APPROVAL_EXIT.chosen,
  pending: APPROVAL_EXIT.pending,
};

// Waits until the approval is decided, or until `timeoutSeconds` pass, then prints the result and exits.
const waitForApproval = async (approvalId, token, timeoutSeconds, globalOptions) => {
  const deadline = timeoutSeconds ? Date.now() + timeoutSeconds * 1000 : Number.POSITIVE_INFINITY;
  let result;
  while (true) {
    const remaining = Math.ceil((deadline - Date.now()) / 1000);
    const wait = Math.max(1, Math.min(APPROVAL_POLL_SECONDS, remaining));
    const startedAt = Date.now();
    result = await apiRequest(`/approvals/${encodeURIComponent(approvalId)}?wait=${wait}`, { token });
    if (result.approval?.status !== "pending" || Date.now() >= deadline) break;
    // The server normally holds the request until it decides or the wait ends; never ask again in a tight loop.
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, 1000 - (Date.now() - startedAt))));
  }

  const status = result.approval?.status;
  if (status === "pending") {
    outputResult(result, globalOptions, [
      `Still pending. Approval ID: ${approvalId}`,
      `Run activitysmith approval wait ${approvalId} to keep waiting.`,
    ]);
    process.exit(APPROVAL_EXIT.pending);
  }
  outputResult(result, globalOptions, approvalResultLines(result.approval));
  process.exit(APPROVAL_EXIT_BY_STATUS[status] ?? APPROVAL_EXIT.not_approved);
};

// Uploads each screenshot file once, even when --screenshot and --option-screenshot name the same file.
const uploadApprovalScreenshots = async (screenshotArgs, optionScreenshotArgs, token, globalOptions) => {
  const entries = [...screenshotArgs];
  for (const { path } of optionScreenshotArgs) {
    if (!entries.some((entry) => entry.path === path)) entries.push({ path });
  }
  if (entries.length > APPROVAL_LIMITS.maxScreenshots) {
    throw new Error(`An approval can show at most ${APPROVAL_LIMITS.maxScreenshots} screenshots, not ${entries.length}.`);
  }
  const files = await Promise.all(entries.map((entry) => readScreenshotFile(entry.path)));

  const idByPath = new Map();
  const screenshots = [];
  for (const [index, entry] of entries.entries()) {
    if (!globalOptions.json) console.error(`Uploading screenshot ${entry.path}`);
    const result = await apiRequest("/approvals/screenshots", {
      token,
      method: "POST",
      rawBody: files[index].data,
      contentType: files[index].contentType,
    });
    const id = result.screenshot?.id;
    if (!id) throw new Error(`The API did not return a screenshot ID for ${entry.path}. Run the command again.`);
    idByPath.set(entry.path, id);
    screenshots.push({ id, ...(entry.title ? { title: entry.title } : {}) });
  }
  const screenshotIdByOption = Object.fromEntries(optionScreenshotArgs.map(({ id, path }) => [id, idByPath.get(path)]));
  return { screenshots, screenshotIdByOption };
};

// A mistyped flag is a failed request (exit 2), not a rejection (exit 1).
const exitWithApprovalError = (error) => process.exit(error.exitCode === 0 ? 0 : APPROVAL_EXIT.error);

const approvalCommand = program
  .command("approval")
  .description("Let your agents ask for your approval on your iPhone before they act")
  .addHelpText(
    "after",
    `
The request is a Push Notification. A tap opens a review screen where you approve, reject,
choose an option, or reply with text.

Exit codes for request and wait:
  0  Approved. Continue with the action.
  1  Rejected, timed out, or cancelled. Do not continue.
  2  The request failed, for example no paired device.
  3  Still pending after --timeout or with --no-wait. Run approval wait with the approval ID.
  4  Replied. The reply text follows "Reply:". Follow it instead of the original action.
  5  Chosen. The chosen option follows "Chosen:" and "Option ID:". Do that option.`
  );

approvalCommand
  .command("request")
  .description("Send an approval request to the iPhone and wait for the decision")
  .exitOverride(exitWithApprovalError)
  .argument("<question>", 'The decision to make, such as "Send the pricing update email to 214 customers?"')
  .option("--details <text>", "Context that helps decide, up to 4,000 characters. Shown in full on the review screen")
  .option("--approve-label <label>", "Approve button title, a concrete verb such as Send or Deploy", "Approve")
  .option("--reject-label <label>", "Reject button title, such as Cancel or Don't Send", "Reject")
  .option("--command <command>", "The exact command waiting for approval. Do not shorten or rewrite it")
  .option("--tool <name>", "Name of the operation waiting for approval (default: shell with --command)")
  .option(
    "--scope <type:value>",
    `Where the action applies, such as environment:production. Types: ${APPROVAL_SCOPE_TYPES.join(", ")} (default: working_directory:<current directory> with --command)`,
    parseApprovalScope
  )
  .option(
    "--option <[id=]label>",
    "A choice instead of approve and reject. Repeat 2 to 4 times. IDs default to a, b, c, d",
    repeatable(parseOptionArgument)
  )
  .option("--recommended <option-id>", "The option you would pick. At most one")
  .option(
    "--option-screenshot <option-id=file>",
    "A screenshot that shows one option. Repeatable",
    repeatable(parseOptionScreenshotArgument)
  )
  .option(
    "--screenshot <file[=title]>",
    "A PNG, JPEG, or WebP up to 2 MB to show on the review screen. Repeatable, 5 at most",
    repeatable(parseScreenshotArgument)
  )
  .option(
    "--git-changes [range]",
    "Show the file count, line totals, and the 2 most changed file names from git diff: uncommitted changes, or a range such as main...HEAD"
  )
  .option("--change <path:added:removed>", "A changed file and its line counts, such as src/app.ts:12:3. Repeatable. Adds to the same summary", repeatable(parseChangeArgument))
  .option("--link <[title=]url>", "An https link to open from the review screen, such as a pull request. Repeatable, 5 at most", repeatable(parseLinkArgument))
  .option("--sound <name>", `${SOUND_HELP} (defaults to the sound picked on the device)`, parseSoundOption)
  .option("--channels <slugs>", "Comma-separated channel slugs. Omit to ask on every paired device")
  .option(
    "--expires-in <duration>",
    "How long the user can answer, such as 45m or 8h. Up to 24h (default: 30m)",
    parseExpiresInOption
  )
  .option("--timeout <seconds>", "Stop waiting after this many seconds and exit 3 if still pending", parsePositiveSeconds)
  .option("--no-wait", "Send the request, print the approval ID, and exit without waiting")
  .option("--delivery <surface>", "Deprecated and ignored. Approvals are always Push Notifications")
  .option("--color <color>", "Deprecated and ignored")
  .option("--icon <symbol>", "Deprecated and ignored")
  .option("--badge <title>", "Deprecated and ignored")
  .action(async (question, options) => {
    const globalOptions = program.opts();

    try {
      const ignored = DEPRECATED_APPROVAL_FLAGS.filter(([key]) => options[key] !== undefined).map(([, flag]) => flag);
      if (ignored.length > 0 && !globalOptions.json) {
        console.error(`Ignoring ${ignored.join(", ")}: approvals are always Push Notifications.`);
      }

      const tool = options.tool ?? (options.command ? "shell" : undefined);
      const scope = options.scope ?? (options.command ? { type: "working_directory", value: process.cwd() } : undefined);
      const optionScreenshotArgs = options.optionScreenshot ?? [];
      const optionScreenshotPaths = Object.fromEntries(optionScreenshotArgs.map(({ id, path }) => [id, path]));
      // Validate everything before uploading or sending anything.
      const approvalOptions = buildApprovalOptions(options.option ?? [], {
        recommended: options.recommended,
        screenshots: optionScreenshotPaths,
      });
      const links = options.link ?? [];
      if (links.length > APPROVAL_LIMITS.maxLinks) {
        throw new Error(`An approval can show at most ${APPROVAL_LIMITS.maxLinks} links, not ${links.length}.`);
      }
      const changedFiles = [
        ...(options.gitChanges !== undefined ? await readGitChanges(options.gitChanges) : []),
        ...(options.change ?? []),
      ];
      const changes = buildApprovalChanges(changedFiles);
      const channels = String(options.channels ?? "")
        .split(",")
        .map((slug) => slug.trim())
        .filter(Boolean);

      const token = await requireApiKey(globalOptions);
      const { screenshots, screenshotIdByOption } = await uploadApprovalScreenshots(
        options.screenshot ?? [],
        optionScreenshotArgs,
        token,
        globalOptions
      );

      const result = await apiRequest("/approvals", {
        token,
        method: "POST",
        body: {
          question,
          ...(options.details ? { details: options.details } : {}),
          ...(tool ? { execution_context: { tool, ...(options.command ? { command: options.command } : {}) } } : {}),
          ...(scope ? { scope } : {}),
          ...(changes ? { changes } : {}),
          ...(links.length > 0 ? { links } : {}),
          ...(screenshots.length > 0 ? { screenshots } : {}),
          ...(approvalOptions
            ? {
                options: approvalOptions.map((option) =>
                  screenshotIdByOption[option.id] ? { ...option, screenshot_id: screenshotIdByOption[option.id] } : option
                ),
              }
            : {}),
          approve_label: options.approveLabel,
          reject_label: options.rejectLabel,
          ...(options.sound !== undefined ? { sound: options.sound } : {}),
          ...(options.expiresIn !== undefined ? { expires_in_minutes: options.expiresIn } : {}),
          ...(channels.length > 0 ? { target_channel_slugs: channels } : {}),
        },
      });
      const approvalId = result.approval?.id;
      if (!approvalId) throw new Error("The API did not return an approval ID. Run the command again.");

      if (options.wait === false) {
        outputResult(result, globalOptions, [
          `Approval requested. Approval ID: ${approvalId}`,
          `Run activitysmith approval wait ${approvalId} to wait for the decision.`,
        ]);
        process.exit(APPROVAL_EXIT.pending);
      }
      if (!globalOptions.json) {
        console.error(`Approval requested. Waiting for the decision on the iPhone. Approval ID: ${approvalId}`);
      }
      await waitForApproval(approvalId, token, options.timeout, globalOptions);
    } catch (error) {
      await handleError(error, globalOptions, APPROVAL_EXIT.error);
    }
  });

approvalCommand
  .command("wait")
  .description("Wait for the decision on an approval request")
  .exitOverride(exitWithApprovalError)
  .argument("<approval-id>", "Approval ID from approval request")
  .option("--timeout <seconds>", "Stop waiting after this many seconds and exit 3 if still pending", parsePositiveSeconds)
  .action(async (approvalId, options) => {
    const globalOptions = program.opts();

    try {
      const token = await requireApiKey(globalOptions);
      await waitForApproval(approvalId, token, options.timeout, globalOptions);
    } catch (error) {
      await handleError(error, globalOptions, APPROVAL_EXIT.error);
    }
  });

approvalCommand
  .command("get")
  .description("Show the current state of an approval request without waiting")
  .argument("<approval-id>", "Approval ID from approval request")
  .action(async (approvalId) => {
    const globalOptions = program.opts();

    try {
      const token = await requireApiKey(globalOptions);
      const result = await apiRequest(`/approvals/${encodeURIComponent(approvalId)}`, { token });
      outputResult(result, globalOptions, [
        ...approvalResultLines(result.approval),
        `Approval ID: ${approvalId}`,
        result.approval?.question ? `Question: ${result.approval.question}` : null,
      ]);
    } catch (error) {
      await handleError(error, globalOptions, APPROVAL_EXIT.error);
    }
  });

approvalCommand
  .command("cancel")
  .description("Withdraw a pending approval request that is no longer needed")
  .argument("<approval-id>", "Approval ID from approval request")
  .action(async (approvalId) => {
    const globalOptions = program.opts();

    try {
      const token = await requireApiKey(globalOptions);
      const result = await apiRequest(`/approvals/${encodeURIComponent(approvalId)}/cancel`, { token, method: "POST" });
      const status = result.approval?.status;
      outputResult(result, globalOptions, [
        status === "cancelled"
          ? "Approval request cancelled. It can no longer be approved."
          : `Not cancelled: the request is already ${String(status).replace("_", " ")}.`,
        `Approval ID: ${approvalId}`,
      ]);
    } catch (error) {
      await handleError(error, globalOptions, APPROVAL_EXIT.error);
    }
  });

const authCommand = program
  .command("auth")
  .description("Sign in through the browser and manage the saved sign-in");

authCommand
  .command("login")
  .description("Sign in through the browser so commands work without an API key")
  .option("--no-browser", "Print the sign-in URL instead of opening a browser")
  .action(async (options) => {
    const globalOptions = program.opts();

    try {
      await login({ noBrowser: options.browser === false });
      outputResult(
        { signed_in: true, credentials_path: credentialsPath() },
        globalOptions,
        [
          "Signed in to ActivitySmith.",
          `Saved to: ${credentialsPath()}`,
          process.env.ACTIVITYSMITH_API_KEY
            ? "Note: ACTIVITYSMITH_API_KEY is set and takes precedence over the sign-in."
            : null,
        ]
      );
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

authCommand
  .command("logout")
  .description("Sign out and disconnect the CLI from your account")
  .action(async () => {
    const globalOptions = program.opts();

    try {
      const result = await logout();
      const lines = !result.signedIn
        ? ["Not signed in."]
        : result.revoked
          ? ["Signed out. The CLI is disconnected from your ActivitySmith account."]
          : [
              "Signed out on this machine.",
              'If "ActivitySmith CLI" is still listed under AI Agents at https://activitysmith.com/app/ai-agents, select Disconnect there.',
            ];
      outputResult({ signed_out: result.signedIn, disconnected: result.revoked }, globalOptions, lines);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

authCommand
  .command("status")
  .description("Show how the CLI authenticates, without printing secrets")
  .action(async () => {
    const globalOptions = program.opts();

    try {
      const source = credentialSource(globalOptions);
      const stored = readCredentials();
      const payload = {
        signed_in: Boolean(stored),
        auth_source: source,
        signed_in_at: stored?.signed_in_at ?? null,
        credentials_path: credentialsPath(),
      };
      const sourceLine =
        source === "auth login"
          ? "Using the browser sign-in from activitysmith auth login."
          : source
            ? `Using the API key from ${source}.`
            : "Not signed in. Run activitysmith auth login.";
      outputResult(payload, globalOptions, [
        sourceLine,
        stored && source !== "auth login" ? "A browser sign-in is also saved, but the API key takes precedence." : null,
        stored ? `Signed in: ${stored.signed_in_at}` : null,
        stored ? `Saved to: ${credentialsPath()}` : null,
      ]);
    } catch (error) {
      await handleError(error, globalOptions);
    }
  });

program.showHelpAfterError(true);
program.parseAsync(process.argv);
