// Usage sources for the sidebar meter.
//
// Primary sources are the provider's own local login, so each account appears
// once (Claude Code, OpenCode Go, Antigravity). When a primary login is absent
// or fails, `omp usage --json` is used only as a fallback for that same source;
// it is never shown as a second, duplicate source.

import { exec, home, readTextFile, shared, setShared } from "herdr";
import { clampPct, nonEmpty, parseIso, shortWindow, uniqueId } from "./format.js";

export const SOURCES = [
  {
    id: "claude",
    name: "Claude",
    icon: "mods/herdr-rail-usage/claude.svg",
    ttlMs: 15 * 60_000,
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    icon: "mods/herdr-rail-usage/opencode-go.svg",
    ttlMs: 2 * 60_000,
  },
  {
    id: "antigravity",
    name: "Antigravity",
    icon: "mods/herdr-rail-usage/antigravity.svg",
    ttlMs: 5 * 60_000,
  },
];

export const SOURCE_MAP = Object.fromEntries(SOURCES.map((s) => [s.id, s]));

const ANTHROPIC_OAUTH_BETA = "oauth-2025-04-20";
const CLAUDE_KEYCHAIN_SERVICE = "Claude Code-credentials";
const CLAUDE_PROFILE_TTL_MS = 24 * 60 * 60_000;
const OPENCODE_CONSOLE_URL = "https://opencode.ai/console";
const OPENCODE_GO_PRODUCTS = new Set(["go", "go-plus", "go-teams"]);

const IDENTITY_KEY = "usage.identity";

function errorText(error) {
  if (error instanceof Error) {
    return error.name === "TimeoutError" ? "timed out" : error.message;
  }
  return String(error ?? "unknown error");
}

async function run(command, args, options = {}) {
  try {
    return await exec(command, args, options);
  } catch (error) {
    return { code: 127, stdout: "", stderr: errorText(error) };
  }
}

async function requestJson(url, options = {}, timeoutMs = 15_000) {
  const init = { ...options };
  try {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(timeoutMs);
    }
    const response = await fetch(url, init);
    let data = null;
    if (response.ok) {
      try {
        data = await response.json();
      } catch {
        return { status: response.status, ok: false, error: "invalid JSON" };
      }
    }
    return { status: response.status, ok: response.ok, data };
  } catch (error) {
    return { status: 0, ok: false, error: errorText(error) };
  }
}

function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function emptySource(id, status, error) {
  return { id, status, error, windows: [], details: [], account: "" };
}

// ---------------------------------------------------------------------------
// Claude (Claude Code login, with omp usage as fallback)

function buildClaudePlan(subscriptionType, rateLimitTier) {
  if (!subscriptionType) return "";
  let plan = subscriptionType.charAt(0).toUpperCase() + subscriptionType.slice(1);
  const tier = String(rateLimitTier ?? "").split("_").pop();
  if (tier && /^\d+x$/i.test(tier)) plan += ` ${tier}`;
  return plan;
}

function claudeIdentityKey(oauth) {
  if (oauth.accountUuid || oauth.organizationUuid) {
    return `${oauth.accountUuid ?? ""}.${oauth.organizationUuid ?? ""}`;
  }
  return `token:${hashString(String(oauth.accessToken ?? ""))}`;
}

function cachedClaudeIdentity(oauth) {
  const cache = shared(IDENTITY_KEY);
  const entry = cache?.claude;
  const key = claudeIdentityKey(oauth);
  if (!entry || entry.key !== key) return null;
  if (!entry.at || Date.now() - entry.at >= CLAUDE_PROFILE_TTL_MS) return null;
  return entry;
}

function saveClaudeIdentity(oauth, email, plan) {
  const cache = shared(IDENTITY_KEY);
  const next = cache && typeof cache === "object" ? { ...cache } : {};
  next.claude = {
    key: claudeIdentityKey(oauth),
    email: email || "",
    plan: plan || "",
    at: Date.now(),
  };
  setShared(IDENTITY_KEY, next);
}

async function readClaudeCredential() {
  const user = home().split(/[\\/]/).filter(Boolean).pop();
  const readKeychain = async (args) => {
    const result = await run(
      "security",
      ["find-generic-password", ...args, "-w", "-s", CLAUDE_KEYCHAIN_SERVICE],
      { timeout: 3_000 },
    );
    if (result.code !== 0 || !result.stdout.trim()) return null;
    try {
      const parsed = JSON.parse(result.stdout);
      return parsed?.claudeAiOauth ?? null;
    } catch {
      return null;
    }
  };
  let oauth = user ? await readKeychain(["-a", user]) : null;
  if (!oauth?.accessToken) oauth = await readKeychain([]);
  if (!oauth?.accessToken) {
    const text = await readTextFile(`${home()}/.claude/.credentials.json`).catch(() => null);
    if (text) {
      try {
        oauth = JSON.parse(text)?.claudeAiOauth ?? null;
      } catch {
        oauth = null;
      }
    }
  }
  return oauth?.accessToken ? oauth : null;
}

async function readClaudeProfile(token, headers, oauth) {
  const cached = cachedClaudeIdentity(oauth);
  if (cached && (cached.email || cached.plan)) return cached;
  const response = await requestJson(
    "https://api.anthropic.com/api/oauth/profile",
    { headers },
    15_000,
  );
  if (!response.ok || !response.data) return null;
  const account = response.data.account ?? {};
  const organization = response.data.organization ?? {};
  const organizationType = nonEmpty(organization.organization_type);
  const subscriptionType = organizationType.startsWith("claude_")
    ? organizationType.slice("claude_".length)
    : "";
  const plan = buildClaudePlan(subscriptionType, organization.rate_limit_tier);
  const email = nonEmpty(account.email);
  if (email || plan) saveClaudeIdentity(oauth, email, plan);
  return { email, plan };
}

function parseClaudeUsage(data, plan, account) {
  const windows = [];
  const seen = new Set();
  const add = (window) => {
    if (!window || typeof window.usedPct !== "number") return;
    windows.push({ ...window, id: uniqueId(window.id, seen), usedPct: clampPct(window.usedPct) });
  };
  const addRaw = (key, id, label, short, summary) => {
    const raw = data?.[key];
    if (!raw || typeof raw.utilization !== "number") return;
    add({
      id,
      label,
      short,
      summary,
      usedPct: raw.utilization,
      resetsAt: parseIso(raw.resets_at),
    });
  };

  addRaw("five_hour", "five_hour", "Session", "5h", true);
  addRaw("seven_day", "weekly", "Weekly", "wk", true);

  // Newer Claude responses describe model/surface weekly limits in `limits[]`.
  if (Array.isArray(data?.limits)) {
    for (const entry of data.limits) {
      if (!entry || entry.kind !== "weekly_scoped" || typeof entry.percent !== "number") continue;
      const named = entry.scope?.model ?? entry.scope?.surface ?? null;
      const name = nonEmpty(named?.display_name) || nonEmpty(named?.id);
      if (!name) continue;
      const dimension = entry.scope?.model ? "model" : "surface";
      const idPart = nonEmpty(named?.id) || name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      add({
        id: `weekly_${dimension}_${idPart}`,
        label: `Weekly \u00b7 ${name}`,
        short: `wk ${name}`,
        summary: false,
        usedPct: entry.percent,
        resetsAt: parseIso(entry.resets_at),
      });
    }
  }

  const details = [];
  const extra = data?.extra_usage;
  if (extra && typeof extra === "object") {
    if (typeof extra.is_enabled === "boolean") {
      details.push({ label: "Extra usage", value: extra.is_enabled ? "Enabled" : "Disabled" });
    }
    if (windows.length === 0 && extra.is_enabled !== false) {
      const used = Number(extra.used_credits);
      const limit = Number(extra.monthly_limit);
      if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) {
        add({
          id: "extra_usage_monthly",
          label: "Monthly spend",
          short: "mo",
          summary: true,
          usedPct: (used / limit) * 100,
          resetsAt: null,
        });
      }
    }
  }

  return {
    id: "claude",
    status: "ok",
    plan: plan || "",
    account: account || "",
    windows,
    details,
  };
}

async function fetchClaude() {
  const oauth = await readClaudeCredential();
  let directError = "";
  if (!oauth) {
    directError = "Claude Code login not found";
  } else if (typeof oauth.expiresAt === "number" && oauth.expiresAt > 0 && oauth.expiresAt <= Date.now()) {
    directError = "Login expired \u2014 run claude to refresh";
  } else {
    const headers = {
      Authorization: `Bearer ${oauth.accessToken}`,
      Accept: "application/json",
      "anthropic-beta": ANTHROPIC_OAUTH_BETA,
    };
    const profile = await readClaudeProfile(oauth.accessToken, headers, oauth).catch(() => null);
    const cached = cachedClaudeIdentity(oauth);
    const plan =
      profile?.plan ||
      cached?.plan ||
      buildClaudePlan(oauth.subscriptionType, oauth.rateLimitTier);
    const account = profile?.email || cached?.email || "";
    const response = await requestJson(
      "https://api.anthropic.com/api/oauth/usage",
      { headers },
      15_000,
    );
    if (response.ok && response.data) {
      const source = parseClaudeUsage(response.data, plan, account);
      if (source.windows.length > 0 || source.details.length > 0) return source;
      directError = "Claude usage response had no readable windows";
    } else if (response.status === 401 || response.status === 403) {
      directError = `Login rejected (HTTP ${response.status}) \u2014 run claude to refresh`;
    } else if (response.status === 429) {
      directError = "Rate limited by Claude \u2014 try again later";
    } else if (response.error) {
      directError = `Claude usage request failed: ${response.error}`;
    } else {
      directError = `Claude usage API returned ${response.status}`;
    }
  }

  const fallback = await fetchOmpFor("claude", "anthropic");
  if (fallback) return fallback;
  return emptySource("claude", "error", directError || "Claude usage unavailable");
}

// ---------------------------------------------------------------------------
// OpenCode Go (OpenCode 2 login export, with omp usage as fallback)

function normalizeOpenCodeServer(server) {
  const trimmed = nonEmpty(server) || OPENCODE_CONSOLE_URL;
  return trimmed
    .replace(/^https:\/\/console\.opencode\.ai(?=\/|$)/, OPENCODE_CONSOLE_URL)
    .replace(/\/+$/, "");
}

async function readOpenCodeLogins() {
  const result = await run("opencode", ["auth", "export", "--standalone"], {
    timeout: 15_000,
    cwd: home(),
  });
  if (result.code === 0 && result.stdout.trim()) {
    try {
      const parsed = JSON.parse(result.stdout);
      if (Array.isArray(parsed)) {
        const credentials = [];
        for (const entry of parsed) {
          if (!entry || entry.active !== true) continue;
          const value = entry.value;
          if (!value || typeof value !== "object") continue;
          if (entry.integrationID === "opencode" && value.type === "oauth" && nonEmpty(value.access)) {
            const metadata = value.metadata && typeof value.metadata === "object" ? value.metadata : {};
            const server = normalizeOpenCodeServer(metadata.server);
            if (server === OPENCODE_CONSOLE_URL) {
              credentials.push({
                type: "console",
                access: value.access,
                expires: typeof value.expires === "number" ? value.expires : 0,
                orgId: nonEmpty(metadata.orgID),
                email: nonEmpty(metadata.email),
                orgName: nonEmpty(metadata.orgName),
              });
            }
          } else if (
            entry.integrationID === "opencode-go" &&
            (value.type === "key" || value.type === "api") &&
            nonEmpty(value.key)
          ) {
            credentials.push({ type: "key", key: value.key });
          }
        }
        return credentials;
      }
    } catch {
      // fall through to auth.json
    }
  }
  const text = await readTextFile(`${home()}/.local/share/opencode/auth.json`).catch(() => null);
  if (text) {
    try {
      const parsed = JSON.parse(text);
      const key = nonEmpty(parsed?.["opencode-go"]?.key);
      if (key) return [{ type: "key", key }];
    } catch {
      // ignore malformed file
    }
  }
  return [];
}

function meterNumber(value) {
  const num = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(num) ? num : null;
}

function parseOpenCodeConsole(data, account) {
  const meters = data?.access?.meters;
  if (!meters || typeof meters !== "object") return null;
  const endsAt = parseIso(data.access.endsAt);
  const defs = [
    ["fiveHour", "rolling", "Rolling", "", true],
    ["week", "weekly", "Weekly", "wk", false],
    ["month", "monthly", "Monthly", "mo", false],
  ];
  const windows = [];
  for (const [key, id, label, short, summary] of defs) {
    const meter = meters[key];
    if (!meter || typeof meter !== "object") continue;
    const limit = meterNumber(meter.limitMicroCents);
    const used = meterNumber(meter.usedMicroCents);
    if (limit === null || used === null || limit < 0 || used < 0) continue;
    const usedPct = limit === 0 ? (used > 0 ? 100 : 0) : (used / limit) * 100;
    windows.push({
      id,
      label,
      short,
      summary,
      usedPct: clampPct(usedPct),
      resetsAt: parseIso(meter.resetsAt) ?? endsAt,
    });
  }
  if (!windows.length) return null;
  return {
    id: "opencode-go",
    status: "ok",
    plan: "Go",
    account: account || "",
    windows,
    details: [],
  };
}

function parseOpenCodeZen(data) {
  const usage = data?.usage;
  if (!usage || typeof usage !== "object") return null;
  const defs = [
    ["rolling", "rolling", "Rolling", "", true],
    ["weekly", "weekly", "Weekly", "wk", false],
    ["monthly", "monthly", "Monthly", "mo", false],
  ];
  const windows = [];
  for (const [key, id, label, short, summary] of defs) {
    const value = usage[key];
    if (!value || typeof value.percent !== "number") continue;
    windows.push({
      id,
      label,
      short,
      summary,
      usedPct: clampPct(value.percent),
      resetsAt: parseIso(value.resetsAt),
    });
  }
  if (!windows.length) return null;
  return {
    id: "opencode-go",
    status: "ok",
    plan: "Go",
    account: "",
    windows,
    details: [],
  };
}

async function fetchOpenCodeGo() {
  const logins = await readOpenCodeLogins();
  const consoleLogin = logins.find((c) => c.type === "console");
  const keyLogin = logins.find((c) => c.type === "key");
  let directError = "";

  if (consoleLogin) {
    if (consoleLogin.expires > 0 && consoleLogin.expires <= Date.now()) {
      directError = "Login expired \u2014 run opencode to refresh";
    } else {
      const headers = {
        Authorization: `Bearer ${consoleLogin.access}`,
        Accept: "application/json",
      };
      if (consoleLogin.orgId) headers["x-org-id"] = consoleLogin.orgId;
      const response = await requestJson(
        `${OPENCODE_CONSOLE_URL}/api/go/status`,
        { headers, redirect: "error" },
        15_000,
      );
      if (response.ok && response.data) {
        const product = nonEmpty(response.data.product);
        if (product && OPENCODE_GO_PRODUCTS.has(product) && response.data.access) {
          const source = parseOpenCodeConsole(response.data, consoleLogin.orgName || consoleLogin.email);
          if (source) return source;
        }
        directError = "No active OpenCode Go subscription";
      } else if (response.status === 401 || response.status === 403) {
        directError = `Login rejected (HTTP ${response.status}) \u2014 run opencode to refresh`;
      } else if (response.status === 404) {
        directError = "No active OpenCode Go subscription";
      } else if (response.status === 429) {
        directError = "Rate limited by OpenCode \u2014 try again later";
      } else if (response.error) {
        directError = `OpenCode Go request failed: ${response.error}`;
      } else {
        directError = `OpenCode Console API returned ${response.status}`;
      }
    }
  }

  if (keyLogin) {
    const response = await requestJson(
      "https://opencode.ai/zen/go/v1/usage",
      {
        headers: { Authorization: `Bearer ${keyLogin.key}`, Accept: "application/json" },
        redirect: "error",
      },
      15_000,
    );
    if (response.ok && response.data) {
      const source = parseOpenCodeZen(response.data);
      if (source) return source;
      if (!directError) directError = "OpenCode Go response had no readable windows";
    } else if (response.status === 401 || response.status === 403) {
      if (!directError) directError = `Login rejected (HTTP ${response.status}) \u2014 run opencode to refresh`;
    } else if (response.status === 429) {
      if (!directError) directError = "Rate limited by OpenCode \u2014 try again later";
    } else if (response.error && !directError) {
      directError = `OpenCode Go request failed: ${response.error}`;
    } else if (!directError) {
      directError = `OpenCode Go usage API returned ${response.status}`;
    }
  }

  if (!directError && !consoleLogin && !keyLogin) directError = "OpenCode login not found";

  const fallback = await fetchOmpFor("opencode-go", "opencode-go");
  if (fallback) return fallback;
  return emptySource("opencode-go", "error", directError || "OpenCode Go usage unavailable");
}

// ---------------------------------------------------------------------------
// Antigravity (agy CLI, with omp usage as fallback)

function formatAgyWindowLabel(name, window) {
  if (String(window ?? "").trim().toLowerCase() === "5h") return "5h";
  return (
    String(name ?? "")
      .trim()
      .replace(/(?:\s+Limit)?\s+Remaining$/i, "")
      .trim() || String(window ?? "").trim()
  );
}

function formatAgyGroupLabel(name) {
  return (
    String(name ?? "")
      .trim()
      .replace(/(?:^|\s+)models$/i, "")
      .trim() || String(name ?? "").trim()
  );
}

function shortAgyPeriod(window) {
  const w = String(window ?? "").trim().toLowerCase();
  if (w === "weekly") return "wk";
  if (w === "monthly") return "mo";
  return String(window ?? "").trim();
}

function parseAgyText(response) {
  const groups = [];
  const byName = new Map();
  for (const line of String(response ?? "").split(/\r?\n/)) {
    const [groupName, bucketName, remainingText, reset] = line.split("\t");
    if (!groupName || !bucketName || remainingText === undefined) continue;
    const name = formatAgyGroupLabel(groupName) || groupName.trim();
    let group = byName.get(name);
    if (!group) {
      group = { name, buckets: [] };
      byName.set(name, group);
      groups.push(group);
    }
    const window = /five\s*hour/i.test(bucketName)
      ? "5h"
      : /weekly/i.test(bucketName)
        ? "weekly"
        : "";
    const clean = remainingText.trim().toLowerCase();
    const disabled = clean === "disabled";
    const pct = Number(clean.replace("%", ""));
    group.buckets.push({
      id: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${window || bucketName}`,
      name: bucketName,
      window,
      remaining_fraction: disabled || !Number.isFinite(pct) ? null : pct / 100,
      reset_time: reset,
      disabled,
    });
  }
  return groups;
}

function parseAgyGroups(data) {
  const raw = data?.command?.data?.groups;
  if (Array.isArray(raw) && raw.length) return raw;
  if (typeof data?.response === "string" && data.response.trim()) return parseAgyText(data.response);
  return [];
}

function parseAgyUsage(groups) {
  const includeGroup = groups.length > 1;
  const windows = [];
  const seen = new Set();
  groups.forEach((group, groupIndex) => {
    const groupLabel = formatAgyGroupLabel(group?.name);
    const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== "object") continue;
      const disabled = bucket.disabled === true;
      const rf =
        typeof bucket.remaining_fraction === "number" && Number.isFinite(bucket.remaining_fraction)
          ? bucket.remaining_fraction
          : null;
      if (!disabled && rf === null) continue;
      const windowText = String(bucket.window ?? "").trim();
      const usedPct = disabled ? null : clampPct((1 - rf) * 100);
      const period = shortAgyPeriod(windowText);
      const short = includeGroup && groupLabel
        ? `${groupLabel === "Claude and GPT" ? "C/G" : groupLabel} ${period}`.trim()
        : period;
      const label = [
        groupLabel,
        formatAgyWindowLabel(bucket.name, windowText),
        disabled ? "Disabled" : "",
      ]
        .filter(Boolean)
        .join(" \u00b7 ");
      const rawId =
        nonEmpty(bucket.id) ||
        `${groupLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${windowText || "window"}`;
      const id = uniqueId(rawId, seen);
      let resetsAt = parseIso(bucket.reset_time);
      if (resetsAt && resetsAt <= 0) resetsAt = null;
      windows.push({
        id,
        label,
        short,
        summary: !disabled && groupIndex === 0 && windowText.toLowerCase() === "5h",
        disabled,
        usedPct,
        resetsAt: disabled ? null : resetsAt,
      });
    }
  });
  if (windows.length && !windows.some((w) => w.summary && w.usedPct != null)) {
    const first = windows.find((w) => !w.disabled && w.usedPct != null);
    if (first) first.summary = true;
  }
  return windows;
}

async function fetchAntigravity() {
  let directError = "";
  const result = await run("agy", ["-p", "/usage", "--output-format", "json"], {
    timeout: 25_000,
    cwd: home(),
  });
  if (result.code !== 0 || !result.stdout.trim()) {
    directError = "Antigravity usage command failed or timed out \u2014 check that agy is signed in";
  } else {
    let data = null;
    try {
      data = JSON.parse(result.stdout);
    } catch {
      directError = "Antigravity returned invalid usage JSON";
    }
    if (data) {
      if (data.status !== "SUCCESS") {
        const message =
          nonEmpty(data.error) || nonEmpty(data.response) || `agy usage returned ${data.status}`;
        if (/GEMINI_API_KEY|api[ _-]?key/i.test(message)) {
          directError =
            "Antigravity reports quota only for Google sign-in; API key billing has no subscription quota";
        } else {
          directError = message;
        }
      } else {
        const command = data.command;
        if (!command || command.name !== "usage") {
          directError = "agy did not return usage data";
        } else {
          const groups = parseAgyGroups(data);
          const windows = parseAgyUsage(groups);
          if (windows.length) {
            return {
              id: "antigravity",
              status: "ok",
              plan: "",
              account: "",
              windows,
              details: [],
            };
          }
          directError = "No usage quota reported by agy";
        }
      }
    }
  }
  const fallback = await fetchOmpFor("antigravity", "google-antigravity");
  if (fallback) return fallback;
  return emptySource("antigravity", "error", directError || "Antigravity usage unavailable");
}

// ---------------------------------------------------------------------------
// `omp usage --json` fallback, mapped into the same primary source

function ompUsedPct(limit) {
  const amount = limit?.amount;
  if (!amount || typeof amount !== "object") return null;
  if (typeof amount.usedFraction === "number" && Number.isFinite(amount.usedFraction)) {
    return clampPct(amount.usedFraction * 100);
  }
  if (
    typeof amount.used === "number" &&
    typeof amount.limit === "number" &&
    amount.limit > 0
  ) {
    return clampPct((amount.used / amount.limit) * 100);
  }
  if (amount.unit === "percent" && typeof amount.used === "number") {
    return clampPct(amount.used);
  }
  if (typeof amount.remainingFraction === "number" && Number.isFinite(amount.remainingFraction)) {
    return clampPct((1 - amount.remainingFraction) * 100);
  }
  return null;
}

function mapOmpReport(report, sourceId) {
  if (!report || !Array.isArray(report.limits)) return null;
  const metadata = report.metadata && typeof report.metadata === "object" ? report.metadata : {};
  let plan =
    nonEmpty(metadata.subscriptionPlan) ||
    nonEmpty(metadata.planType) ||
    nonEmpty(metadata.plan);
  if (sourceId === "opencode-go" && plan === "OpenCode Go") plan = "Go";
  const account = nonEmpty(metadata.email);
  const windows = [];
  const seen = new Set();

  for (const limit of report.limits) {
    if (!limit || typeof limit !== "object") continue;
    const usedPct = ompUsedPct(limit);
    if (usedPct === null) continue;
    const window = limit.window && typeof limit.window === "object" ? limit.window : {};
    const wid = nonEmpty(window.id) || nonEmpty(limit.scope?.windowId);
    const durationMs = typeof window.durationMs === "number" ? window.durationMs : null;
    const durationSec = durationMs ? Math.round(durationMs / 1000) : undefined;
    const resetsRaw = window.resetsAt;
    const resetsAt =
      typeof resetsRaw === "number" && resetsRaw > 0
        ? resetsRaw
        : parseIso(resetsRaw);
    const limitLabel = nonEmpty(limit.label) || nonEmpty(window.label) || limit.id || "Limit";
    let id;
    let label;
    let short;
    let summary = false;
    if (sourceId === "claude") {
      if (wid === "5h" || durationMs === 18_000_000 || /5\s*hour/i.test(limitLabel)) {
        id = "five_hour";
        label = "Session";
        short = "5h";
        summary = true;
      } else if (wid === "7d" || durationMs === 604_800_000 || /week|7\s*day/i.test(limitLabel)) {
        id = "weekly";
        label = "Weekly";
        short = "wk";
        summary = true;
      } else {
        id = `claude_${wid || limit.id || "window"}`;
        label = limitLabel;
        short = shortWindow(wid, durationSec);
      }
    } else if (sourceId === "opencode-go") {
      if (
        wid === "5h" ||
        durationMs === 18_000_000 ||
        /rolling|5\s*hour/i.test(`${limit.id ?? ""} ${limitLabel}`)
      ) {
        id = "rolling";
        label = "Rolling";
        short = "";
        summary = true;
      } else if (wid === "7d" || durationMs === 604_800_000 || /week|7\s*day/i.test(`${limit.id ?? ""} ${limitLabel}`)) {
        id = "weekly";
        label = "Weekly";
        short = "wk";
      } else if (/month/i.test(`${limit.id ?? ""} ${limitLabel}`) || wid === "monthly") {
        id = "monthly";
        label = "Monthly";
        short = "mo";
      } else {
        id = `opencode_${wid || limit.id || "window"}`;
        label = limitLabel;
        short = shortWindow(wid, durationSec);
      }
    } else {
      id = `antigravity_${limit.id || wid || "window"}`;
      label = limitLabel;
      short = shortWindow(wid, durationSec);
      summary = wid === "5h" || durationMs === 18_000_000;
    }
    windows.push({
      id: uniqueId(id, seen),
      label,
      short,
      summary,
      usedPct,
      resetsAt,
    });
  }

  if (!windows.length) return null;
  if (!windows.some((w) => w.summary)) {
    const first = windows.find((w) => w.usedPct != null);
    if (first) first.summary = true;
  }
  return {
    id: sourceId,
    status: "ok",
    plan,
    account: sourceId === "claude" ? account : "",
    windows,
    details: [],
    fallback: true,
  };
}

async function fetchOmpFor(sourceId, providerId) {
  const result = await run("omp", ["usage", "--json"], { timeout: 30_000, cwd: home() });
  if (result.code !== 0 || !result.stdout.trim()) return null;
  let payload = null;
  try {
    payload = JSON.parse(result.stdout);
  } catch {
    return null;
  }
  if (!payload || !Array.isArray(payload.reports)) return null;
  const report = payload.reports.find((r) => r && r.provider === providerId);
  if (!report) return null;
  return mapOmpReport(report, sourceId);
}

export async function fetchSource(id) {
  switch (id) {
    case "claude":
      return fetchClaude();
    case "opencode-go":
      return fetchOpenCodeGo();
    case "antigravity":
      return fetchAntigravity();
    default:
      return emptySource(id, "error", "Unknown usage source");
  }
}
