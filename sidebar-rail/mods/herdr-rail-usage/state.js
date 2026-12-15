// Shared settings, snapshot and refresh orchestration for the usage meter.

import { shared, setShared } from "herdr";
import { SOURCES, SOURCE_MAP, fetchSource } from "./providers.js";

export const SETTINGS_KEY = "usage.settings";
export const SNAPSHOT_KEY = "usage.snapshot";
export const LOADING_KEY = "usage.loading";
export const POLL_MS = 120_000;

export const DEFAULT_SETTINGS = {
  sources: {
    claude: true,
    "opencode-go": true,
    antigravity: true,
  },
  checkUsage: true,
  summaryInSidebar: true,
  percentages: "used",
  pins: {},
};

export function readSettings() {
  const raw = shared(SETTINGS_KEY);
  const value = raw && typeof raw === "object" ? raw : {};
  const rawSources = value.sources && typeof value.sources === "object" ? value.sources : {};
  const sources = {};
  for (const def of SOURCES) {
    sources[def.id] =
      typeof rawSources[def.id] === "boolean" ? rawSources[def.id] : DEFAULT_SETTINGS.sources[def.id];
  }
  const pins = {};
  if (value.pins && typeof value.pins === "object") {
    for (const [key, pinned] of Object.entries(value.pins)) {
      if (typeof pinned === "boolean") pins[key] = pinned;
    }
  }
  return {
    sources,
    checkUsage: typeof value.checkUsage === "boolean" ? value.checkUsage : DEFAULT_SETTINGS.checkUsage,
    summaryInSidebar:
      typeof value.summaryInSidebar === "boolean"
        ? value.summaryInSidebar
        : DEFAULT_SETTINGS.summaryInSidebar,
    percentages: value.percentages === "remaining" ? "remaining" : "used",
    pins,
  };
}

export function updateSettings(updater) {
  const current = readSettings();
  const next = updater(current) ?? current;
  setShared(SETTINGS_KEY, next);
  return next;
}

export function readSnapshot() {
  const raw = shared(SNAPSHOT_KEY);
  if (!raw || typeof raw !== "object") return { sources: {} };
  return {
    ...raw,
    sources: raw.sources && typeof raw.sources === "object" ? raw.sources : {},
  };
}

export function readLoading() {
  const raw = shared(LOADING_KEY);
  return raw && typeof raw === "object" ? raw : {};
}

export function enabledSources(settings) {
  return SOURCES.filter((def) => settings.sources[def.id]);
}

export function pinKey(sourceId, windowId) {
  return `${sourceId}:${windowId}`;
}

export function isPinned(settings, sourceId, window) {
  const key = pinKey(sourceId, window?.id);
  if (Object.prototype.hasOwnProperty.call(settings.pins, key)) return Boolean(settings.pins[key]);
  return Boolean(window?.summary);
}

export function togglePin(sourceId, window) {
  let pinned = false;
  updateSettings((current) => {
    pinned = !isPinned(current, sourceId, window);
    return {
      ...current,
      pins: { ...current.pins, [pinKey(sourceId, window.id)]: pinned },
    };
  });
  return pinned;
}

export async function refreshSource(id, { force = false } = {}) {
  const def = SOURCE_MAP[id];
  if (!def) return null;
  const loadingNow = readLoading();
  if (loadingNow[id]) return null;
  const snapshotNow = readSnapshot();
  const existing = snapshotNow.sources?.[id];
  if (!force && existing?.fetchedAt && Date.now() - existing.fetchedAt < def.ttlMs) {
    return existing;
  }

  setShared(LOADING_KEY, { ...loadingNow, [id]: true });
  let result;
  try {
    result = await fetchSource(id);
  } catch (error) {
    result = {
      id,
      status: "error",
      error: error instanceof Error ? error.message : String(error ?? "Usage check failed"),
      windows: [],
      details: [],
      account: "",
    };
  }

  const currentLoading = readLoading();
  const nextLoading = { ...currentLoading };
  delete nextLoading[id];
  setShared(LOADING_KEY, nextLoading);

  const currentSnapshot = readSnapshot();
  const record = { ...result, fetchedAt: Date.now() };
  setShared(SNAPSHOT_KEY, {
    ...currentSnapshot,
    sources: { ...currentSnapshot.sources, [id]: record },
    updatedAt: Date.now(),
  });
  return record;
}

export async function refreshMany(ids, { force = false } = {}) {
  await Promise.all(
    Array.from(new Set(ids)).map((id) =>
      refreshSource(id, { force }).catch(() => null),
    ),
  );
}
