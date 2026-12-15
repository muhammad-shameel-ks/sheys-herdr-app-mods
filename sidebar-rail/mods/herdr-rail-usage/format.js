// Pure helpers for the usage meter: percentages, countdowns and tones.

export const clampPct = (n) =>
  typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;

export function displayPct(window, mode) {
  if (window?.usedPct == null) return null;
  const used = Math.round(clampPct(window.usedPct));
  return mode === "remaining" ? Math.max(0, 100 - used) : used;
}

export function tone(usedPct) {
  if (typeof usedPct !== "number") return "default";
  if (usedPct > 90) return "danger";
  if (usedPct >= 70) return "warning";
  return "ok";
}

export function fmtDuration(ms) {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 24) return rm ? `${h}h ${rm}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d}d ${rh}h` : `${d}d`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The clock face for a reset, matching Paseo's examples:
//   20:29 (today), Mon 5:30 (this week), Sun, Jan 10, 23:09 (later)
export function absReset(resetsAt, now = Date.now()) {
  const d = new Date(resetsAt);
  if (!Number.isFinite(d.getTime())) return "";
  const diff = resetsAt - now;
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (diff < 24 * 60 * 60_000) return `${hh}:${mm}`;
  const weekday = WEEKDAYS[d.getDay()];
  if (diff < 7 * 24 * 60 * 60_000) return `${weekday} ${d.getHours()}:${mm}`;
  return `${weekday}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${hh}:${mm}`;
}

export function resetText(resetsAt, now = Date.now()) {
  if (typeof resetsAt !== "number" || !Number.isFinite(resetsAt) || resetsAt <= 0) return "";
  if (resetsAt <= now + 1000) return "resetting now";
  return `resets in ${fmtDuration(resetsAt - now)} \u00b7 ${absReset(resetsAt, now)}`;
}

export function parseIso(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

// Short window label for an omp report whose id/duration is known.
export function shortWindow(id, durationSeconds) {
  const w = String(id ?? "").trim().toLowerCase();
  if (w === "5h" || w === "rolling" || w === "rolling-5h") return "5h";
  if (w === "7d" || w === "weekly") return "wk";
  if (w === "monthly" || w === "30d" || w === "month") return "mo";
  if (w === "daily" || w === "1d" || w === "24h") return "1d";
  if (durationSeconds === 18_000) return "5h";
  if (durationSeconds === 604_800) return "wk";
  if (durationSeconds === 86_400) return "1d";
  if (typeof durationSeconds === "number" && durationSeconds > 0) {
    if (durationSeconds % 86_400 === 0) return `${durationSeconds / 86_400}d`;
    if (durationSeconds % 3_600 === 0) return `${durationSeconds / 3_600}h`;
    if (durationSeconds % 60 === 0) return `${durationSeconds / 60}m`;
  }
  return "";
}

export function nonEmpty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

export function uniqueId(candidate, seen) {
  let id = candidate || "window";
  if (!seen.has(id)) {
    seen.add(id);
    return id;
  }
  for (let n = 2; ; n += 1) {
    const next = `${id}_${n}`;
    if (!seen.has(next)) {
      seen.add(next);
      return next;
    }
  }
}
