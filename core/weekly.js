/**
 * MacroLog PH — Asia/Manila (UTC+8) week boundary helpers and Mon-Sun weekly aggregator.
 * Pure, zero-IO module immune to host runtime timezone.
 */

import { TIMEZONE } from "./constants.js";

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const manilaDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function round1(value) {
  const rounded = Math.round((value + Math.sign(value) * Number.EPSILON) * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function toFiniteNonNeg(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return 0;
}

function formatUtcDate(date) {
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Validates strict YYYY-MM-DD format and real Gregorian calendar validity.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDateString(value) {
  if (typeof value !== "string") {
    return false;
  }
  const match = DATE_ONLY_REGEX.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

/**
 * Converts a YYYY-MM-DD string, Date, epoch ms, or ISO timestamp into an Asia/Manila YYYY-MM-DD date string.
 * Valid YYYY-MM-DD strings are returned verbatim without timezone shifting.
 * @param {string | Date | number} input
 * @returns {string}
 */
export function toManilaDateString(input) {
  let dateObj;

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (DATE_ONLY_REGEX.test(trimmed)) {
      if (!isValidDateString(trimmed)) {
        throw new RangeError(`Invalid calendar date string: ${input}`);
      }
      return trimmed;
    }
    dateObj = new Date(trimmed);
  } else if (input instanceof Date) {
    dateObj = input;
  } else if (typeof input === "number" && Number.isFinite(input)) {
    dateObj = new Date(input);
  } else {
    throw new RangeError(`Unsupported date input: ${String(input)}`);
  }

  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) {
    throw new RangeError(`Invalid date value: ${String(input)}`);
  }

  const parts = manilaDateFormatter.formatToParts(dateObj);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new RangeError(`Failed to format Asia/Manila date for: ${String(input)}`);
  }

  return `${year}-${month}-${day}`;
}

/**
 * Adds an integer number of days to a YYYY-MM-DD date string using pure UTC calendar math.
 * @param {string} dateStr
 * @param {number} deltaDays
 * @returns {string}
 */
export function addDays(dateStr, deltaDays) {
  if (!isValidDateString(dateStr)) {
    throw new RangeError(`Invalid date string for addDays: ${String(dateStr)}`);
  }
  if (!Number.isInteger(deltaDays)) {
    throw new RangeError(`deltaDays must be an integer, got: ${String(deltaDays)}`);
  }
  const match = DATE_ONLY_REGEX.exec(dateStr);
  const utc = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays),
  );
  return formatUtcDate(utc);
}

/**
 * Returns the Monday YYYY-MM-DD starting the Asia/Manila week containing dateInput.
 * @param {string | Date | number} dateInput
 * @returns {string}
 */
export function getManilaWeekStart(dateInput) {
  const mnlDate = toManilaDateString(dateInput);
  const match = DATE_ONLY_REGEX.exec(mnlDate);
  const utc = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  const dayOfWeek = utc.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDays(mnlDate, offsetToMonday);
}

/**
 * Returns 7 consecutive YYYY-MM-DD date strings.
 * Defaults to snapping weekStartDate to its Asia/Manila Monday.
 * @param {string | Date | number} weekStartDate
 * @param {{ normalizeToMonday?: boolean }} [options]
 * @returns {string[]}
 */
export function getWeekDates(weekStartDate, { normalizeToMonday = true } = {}) {
  const start = normalizeToMonday
    ? getManilaWeekStart(weekStartDate)
    : toManilaDateString(weekStartDate);
  return [0, 1, 2, 3, 4, 5, 6].map((offset) => addDays(start, offset));
}

/**
 * Checks whether an entry is soft-deleted (boolean true or string "TRUE", case-insensitive).
 * @param {object} entry
 * @returns {boolean}
 */
export function isSoftDeleted(entry) {
  if (!entry || typeof entry !== "object") {
    return false;
  }
  if (entry.is_deleted === true) {
    return true;
  }
  if (typeof entry.is_deleted === "string") {
    return entry.is_deleted.trim().toUpperCase() === "TRUE";
  }
  return false;
}

function resolveDailyTargets(targets) {
  if (!targets || typeof targets !== "object") {
    return null;
  }
  const cal = targets.target_calories ?? targets.calories;
  const pro = targets.target_protein_g ?? targets.protein_g;
  const carb = targets.target_carbs_g ?? targets.carbs_g;
  const fat = targets.target_fat_g ?? targets.fat_g;

  if (
    typeof cal !== "number" || !Number.isFinite(cal) ||
    typeof pro !== "number" || !Number.isFinite(pro) ||
    typeof carb !== "number" || !Number.isFinite(carb) ||
    typeof fat !== "number" || !Number.isFinite(fat)
  ) {
    return null;
  }

  return {
    calories: cal,
    protein_g: pro,
    carbs_g: carb,
    fat_g: fat,
  };
}

/**
 * Aggregates active Food_Logs entries into a Monday-to-Sunday Asia/Manila weekly report.
 * Excludes soft-deleted rows and entries outside the 7-day window.
 * @param {{ entries?: Array<object>, targets?: object | null, weekStartDate: string | Date | number, normalizeToMonday?: boolean }} params
 */
export function aggregateWeeklyReport({
  entries = [],
  targets = null,
  weekStartDate,
  normalizeToMonday = true,
} = {}) {
  const dates = getWeekDates(weekStartDate, { normalizeToMonday });
  const week_start_date = dates[0];
  const week_end_date = dates[6];

  const buckets = new Map(
    dates.map((date) => [
      date,
      {
        date,
        calories: 0,
        protein_g: 0,
        carbs_g: 0,
        fat_g: 0,
        entry_count: 0,
      },
    ]),
  );

  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!entry || typeof entry !== "object" || isSoftDeleted(entry)) {
        continue;
      }

      let mnlDate;
      try {
        mnlDate = toManilaDateString(entry.log_date);
      } catch {
        continue;
      }

      const bucket = buckets.get(mnlDate);
      if (!bucket) {
        continue;
      }

      bucket.calories += toFiniteNonNeg(entry.calories_kcal);
      bucket.protein_g += toFiniteNonNeg(entry.protein_g);
      bucket.carbs_g += toFiniteNonNeg(entry.carbs_g);
      bucket.fat_g += toFiniteNonNeg(entry.fat_g);
      bucket.entry_count += 1;
    }
  }

  const days = dates.map((date) => {
    const raw = buckets.get(date);
    return {
      date: raw.date,
      calories: Math.round(raw.calories),
      protein_g: round1(raw.protein_g),
      carbs_g: round1(raw.carbs_g),
      fat_g: round1(raw.fat_g),
      entry_count: raw.entry_count,
    };
  });

  const weekly_totals = {
    calories: Math.round(days.reduce((sum, day) => sum + day.calories, 0)),
    protein_g: round1(days.reduce((sum, day) => sum + day.protein_g, 0)),
    carbs_g: round1(days.reduce((sum, day) => sum + day.carbs_g, 0)),
    fat_g: round1(days.reduce((sum, day) => sum + day.fat_g, 0)),
  };

  const logged_days_count = days.filter((day) => day.entry_count > 0).length;
  const divisor = Math.max(1, logged_days_count);

  const daily_avg_logged_days = {
    calories: Math.round(weekly_totals.calories / divisor),
    protein_g: round1(weekly_totals.protein_g / divisor),
    carbs_g: round1(weekly_totals.carbs_g / divisor),
    fat_g: round1(weekly_totals.fat_g / divisor),
  };

  const dailyTargets = resolveDailyTargets(targets);
  const weekly_targets = dailyTargets
    ? {
        calories: Math.round(dailyTargets.calories * 7),
        protein_g: round1(dailyTargets.protein_g * 7),
        carbs_g: round1(dailyTargets.carbs_g * 7),
        fat_g: round1(dailyTargets.fat_g * 7),
      }
    : null;

  const weekly_delta = weekly_targets
    ? {
        calories: Math.round(weekly_totals.calories - weekly_targets.calories),
        protein_g: round1(weekly_totals.protein_g - weekly_targets.protein_g),
        carbs_g: round1(weekly_totals.carbs_g - weekly_targets.carbs_g),
        fat_g: round1(weekly_totals.fat_g - weekly_targets.fat_g),
      }
    : null;

  return {
    week_start_date,
    week_end_date,
    timezone: TIMEZONE,
    days,
    weekly_totals,
    weekly_targets,
    weekly_delta,
    logged_days_count,
    daily_avg_logged_days,
  };
}

/**
 * Aggregates active Food_Logs entries into a Mon-Sun Asia/Manila month calendar grid
 * with per-day remaining kcal (target - consumed) and per-week average remaining kcal
 * across logged days only.
 * @param {{ entries?: Array<object>, targets?: object | null, year: number, month: number }} params
 */
export function aggregateMonthCalendar({
  entries = [],
  targets = null,
  year,
  month,
} = {}) {
  if (!Number.isInteger(year) || year < 1970 || year > 2100) {
    throw new RangeError(`year must be an integer between 1970 and 2100, got: ${String(year)}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`month must be an integer between 1 and 12, got: ${String(month)}`);
  }

  const mm = String(month).padStart(2, "0");
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ddLast = String(lastDayOfMonth).padStart(2, "0");

  const month_start = `${year}-${mm}-01`;
  const month_end = `${year}-${mm}-${ddLast}`;
  const grid_start = getManilaWeekStart(month_start);
  const grid_end = addDays(getManilaWeekStart(month_end), 6);

  const buckets = new Map();
  let cursor = grid_start;
  while (cursor <= grid_end) {
    buckets.set(cursor, { calories: 0, entry_count: 0 });
    cursor = addDays(cursor, 1);
  }

  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!entry || typeof entry !== "object" || isSoftDeleted(entry)) {
        continue;
      }
      let mnlDate;
      try {
        mnlDate = toManilaDateString(entry.log_date);
      } catch {
        continue;
      }
      const bucket = buckets.get(mnlDate);
      if (!bucket) {
        continue;
      }
      bucket.calories += toFiniteNonNeg(entry.calories_kcal);
      bucket.entry_count += 1;
    }
  }

  const resolvedTargets = resolveDailyTargets(targets);
  const rawTargetCal =
    resolvedTargets !== null
      ? resolvedTargets.calories
      : targets && typeof targets === "object" && typeof (targets.target_calories ?? targets.calories) === "number" && Number.isFinite(targets.target_calories ?? targets.calories)
        ? (targets.target_calories ?? targets.calories)
        : null;
  const target_calories =
    rawTargetCal !== null && rawTargetCal > 0 ? Math.round(rawTargetCal) : null;

  const weeks = [];
  let weekStart = grid_start;
  while (weekStart <= grid_end) {
    const weekDates = [0, 1, 2, 3, 4, 5, 6].map((offset) => addDays(weekStart, offset));
    const days = weekDates.map((date) => {
      const raw = buckets.get(date);
      const calories = Math.round(raw.calories);
      const entry_count = raw.entry_count;
      const in_month = date >= month_start && date <= month_end;
      let remaining_kcal = null;
      let status = "empty";

      if (entry_count > 0) {
        if (target_calories !== null) {
          remaining_kcal = Math.round(target_calories - calories);
          status = remaining_kcal >= 0 ? "under" : "over";
        } else {
          status = "logged";
        }
      }

      return {
        date,
        in_month,
        calories,
        entry_count,
        remaining_kcal,
        status,
      };
    });

    const loggedDays = days.filter((d) => d.entry_count > 0);
    const logged_days_count = loggedDays.length;
    let avg_remaining_kcal = null;
    let status = "empty";

    if (logged_days_count > 0) {
      if (target_calories !== null) {
        const sumRemaining = loggedDays.reduce((sum, d) => sum + d.remaining_kcal, 0);
        avg_remaining_kcal = Math.round(sumRemaining / logged_days_count);
        status = avg_remaining_kcal >= 0 ? "under" : "over";
      } else {
        status = "logged";
      }
    }

    weeks.push({
      week_start_date: weekDates[0],
      week_end_date: weekDates[6],
      days,
      logged_days_count,
      avg_remaining_kcal,
      status,
    });

    weekStart = addDays(weekStart, 7);
  }

  return {
    year,
    month,
    timezone: TIMEZONE,
    month_start,
    month_end,
    grid_start,
    grid_end,
    target_calories,
    weeks,
  };
}
