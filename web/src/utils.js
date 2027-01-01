/**
 * MacroLog PH — Pure UI formatting & ID helpers (zero duplicated domain math).
 * All date math delegates to core/weekly.js; goal math to core/goals.js;
 * sanity/validation to core/validators.js.
 */

import { TIMEZONE, MEAL_SLOTS } from "../../core/constants.js";
import { toManilaDateString } from "../../core/weekly.js";

const weekdayShortFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
});

const monthDayFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});

const monthYearFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

function dateStrToUtcMidday(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
}

export function getTodayManila() {
  return toManilaDateString(new Date());
}

export function getNowManilaTimestamp() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

export function formatWeekdayShort(dateStr) {
  return weekdayShortFmt.format(dateStrToUtcMidday(dateStr));
}

export function formatDayNumber(dateStr) {
  return Number(String(dateStr).split("-")[2] || 0);
}

export function formatMonthDay(dateStr) {
  return monthDayFmt.format(dateStrToUtcMidday(dateStr));
}

export function formatMonthYear(dateStr) {
  return monthYearFmt.format(dateStrToUtcMidday(dateStr));
}

export function formatDateHeading(dateStr, todayStr) {
  if (dateStr === todayStr) {
    return "Today";
  }
  const dUtc = dateStrToUtcMidday(dateStr).getTime();
  const tUtc = dateStrToUtcMidday(todayStr).getTime();
  const diffDays = Math.round((dUtc - tUtc) / 86_400_000);
  if (diffDays === -1) return "Yesterday";
  if (diffDays === 1) return "Tomorrow";
  return `${formatWeekdayShort(dateStr)}, ${formatMonthDay(dateStr)}`;
}

export function formatNumber(value, decimals = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return num.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function round1(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round((num + Math.sign(num) * Number.EPSILON) * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function getMealSlotLabel(slotId) {
  return MEAL_SLOTS.find((s) => s.id === slotId)?.label || "Lunch";
}

export function makeLocalId(prefix, dateStr = "") {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  const compactDate = dateStr ? `${dateStr.replace(/-/g, "")}_` : "";
  return `${prefix}_${compactDate}${ts}${rand}`;
}

export function downloadTextFile(filename, content, mimeType = "application/json") {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function getActiveDailyTargets(goals) {
  if (!goals || typeof goals !== "object") {
    return null;
  }
  const target_calories = Number(goals.target_calories);
  const target_protein_g = Number(goals.target_protein_g);
  const target_carbs_g = Number(goals.target_carbs_g);
  const target_fat_g = Number(goals.target_fat_g);
  if (
    !Number.isFinite(target_calories) || target_calories <= 0 ||
    !Number.isFinite(target_protein_g) || target_protein_g < 0 ||
    !Number.isFinite(target_carbs_g) || target_carbs_g < 0 ||
    !Number.isFinite(target_fat_g) || target_fat_g < 0
  ) {
    return null;
  }
  return {
    target_calories: Math.round(target_calories),
    target_protein_g: round1(target_protein_g),
    target_carbs_g: round1(target_carbs_g),
    target_fat_g: round1(target_fat_g),
  };
}

export function sumEntriesMacros(entries = []) {
  let calories = 0;
  let protein_g = 0;
  let carbs_g = 0;
  let fat_g = 0;
  for (const entry of entries) {
    calories += Number(entry.calories_kcal) || 0;
    protein_g += Number(entry.protein_g) || 0;
    carbs_g += Number(entry.carbs_g) || 0;
    fat_g += Number(entry.fat_g) || 0;
  }
  return {
    calories: Math.round(calories),
    protein_g: round1(protein_g),
    carbs_g: round1(carbs_g),
    fat_g: round1(fat_g),
  };
}

export function pctOf(value, target) {
  if (!target || target <= 0) return 0;
  return Math.max(0, Math.round((value / target) * 100));
}

export function clampPct(value, target) {
  return Math.min(100, pctOf(value, target));
}
