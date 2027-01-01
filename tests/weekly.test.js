import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  addDays,
  aggregateMonthCalendar,
  aggregateWeeklyReport,
  getManilaWeekStart,
  getWeekDates,
  isValidDateString,
  toManilaDateString,
} from "../core/weekly.js";

describe("core/weekly.js — Asia/Manila boundaries & Mon-Sun aggregation", () => {
  it("handles exact Sunday->Monday UTC midnight rollover in Asia/Manila (cross-year)", () => {
    // 2027-01-03 15:59:59.999Z === 2027-01-03 23:59:59.999 +08:00 (Sunday)
    const beforeMidnight = "2027-01-03T15:59:59.999Z";
    assert.equal(toManilaDateString(beforeMidnight), "2027-01-03");
    assert.equal(getManilaWeekStart(beforeMidnight), "2026-12-28");

    // 2027-01-03 16:00:00.000Z === 2027-01-04 00:00:00.000 +08:00 (Monday)
    const atMidnight = "2027-01-03T16:00:00.000Z";
    assert.equal(toManilaDateString(atMidnight), "2027-01-04");
    assert.equal(getManilaWeekStart(atMidnight), "2027-01-04");

    // Date object input (simulating coerced Sheet Date cell)
    assert.equal(toManilaDateString(new Date(atMidnight)), "2027-01-04");
    // Plain YYYY-MM-DD preserved verbatim
    assert.equal(toManilaDateString("2027-01-03"), "2027-01-03");
  });

  it("validates Gregorian calendar dates and leap years strictly", () => {
    assert.equal(isValidDateString("2027-01-01"), true);
    assert.equal(isValidDateString("2028-02-29"), true);
    assert.equal(isValidDateString("2027-02-29"), false);
    assert.equal(isValidDateString("2027-02-30"), false);
    assert.equal(isValidDateString("2027-13-01"), false);
    assert.equal(isValidDateString("01/01/2027"), false);
    assert.equal(addDays("2026-12-28", 6), "2027-01-03");
    assert.throws(() => toManilaDateString("2027-02-30"), RangeError);
  });

  it("aggregates full Mon-Sun week with exact targets, deltas, and float cleanliness", () => {
    const entries = [
      { log_date: "2027-01-04", calories_kcal: 1800, protein_g: 120.1, carbs_g: 180.2, fat_g: 50.1, is_deleted: "FALSE" },
      { log_date: "2027-01-05", calories_kcal: 1900, protein_g: 125.2, carbs_g: 200.1, fat_g: 55.2, is_deleted: false },
      // Soft-deleted entries must be excluded
      { log_date: "2027-01-05", calories_kcal: 9999, protein_g: 99, carbs_g: 99, fat_g: 99, is_deleted: "TRUE" },
      { log_date: "2027-01-05", calories_kcal: 888, protein_g: 88, carbs_g: 88, fat_g: 88, is_deleted: true },
      // Outside window (prior Sunday & next Monday) must be excluded
      { log_date: "2027-01-03", calories_kcal: 2000, protein_g: 100, carbs_g: 200, fat_g: 60 },
      { log_date: "2027-01-11", calories_kcal: 2000, protein_g: 100, carbs_g: 200, fat_g: 60 },
      // Coerced Date cell landing on Wednesday 2027-01-06 in Asia/Manila
      { log_date: new Date("2027-01-05T16:30:00.000Z"), calories_kcal: 1700, protein_g: 110.3, carbs_g: 170.3, fat_g: 48.3 },
    ];

    const report = aggregateWeeklyReport({
      entries,
      weekStartDate: "2027-01-07", // Thursday snaps to Monday 2027-01-04
      targets: {
        target_calories: 2000,
        target_protein_g: 130,
        target_carbs_g: 200,
        target_fat_g: 60,
      },
    });

    assert.equal(report.week_start_date, "2027-01-04");
    assert.equal(report.week_end_date, "2027-01-10");
    assert.equal(report.timezone, "Asia/Manila");
    assert.equal(report.days.length, 7);
    assert.equal(report.days[0].date, "2027-01-04");
    assert.equal(report.days[6].date, "2027-01-10");

    // Partial week: 3 logged days out of 7 (future Thu-Sun excluded from average)
    assert.equal(report.logged_days_count, 3);
    assert.deepEqual(report.weekly_totals, {
      calories: 5400,
      protein_g: 355.6,
      carbs_g: 550.6,
      fat_g: 153.6,
    });
    assert.deepEqual(report.daily_avg_logged_days, {
      calories: 1800,
      protein_g: 118.5,
      carbs_g: 183.5,
      fat_g: 51.2,
    });
    assert.deepEqual(report.weekly_targets, {
      calories: 14000,
      protein_g: 910,
      carbs_g: 1400,
      fat_g: 420,
    });
    assert.deepEqual(report.weekly_delta, {
      calories: -8600,
      protein_g: -554.4,
      carbs_g: -849.4,
      fat_g: -266.4,
    });
  });

  it("handles 0-logged-days week without NaN and supports normalizeToMonday: false", () => {
    const empty = aggregateWeeklyReport({
      entries: [],
      weekStartDate: "2027-01-04",
      targets: null,
    });

    assert.equal(empty.logged_days_count, 0);
    assert.deepEqual(empty.weekly_totals, {
      calories: 0,
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
    });
    assert.deepEqual(empty.daily_avg_logged_days, {
      calories: 0,
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
    });
    assert.equal(empty.weekly_targets, null);
    assert.equal(empty.weekly_delta, null);

    const rolling = getWeekDates("2027-01-06", { normalizeToMonday: false });
    assert.equal(rolling[0], "2027-01-06");
    assert.equal(rolling[6], "2027-01-12");
  });

  it("aggregates cross-year December 2026 month calendar matching Journable math", () => {
    const target = 2000;
    const entries = [
      // Week of 2026-12-28..2027-01-03: remainings -19, -16, +431, +657, +1084 -> avg = +427
      { log_date: "2026-12-28", calories_kcal: 2019, is_deleted: "FALSE" },
      { log_date: "2026-12-29", calories_kcal: 2016, is_deleted: "FALSE" },
      { log_date: "2026-12-30", calories_kcal: 1569, is_deleted: "FALSE" },
      { log_date: "2026-12-31", calories_kcal: 1343, is_deleted: "FALSE" },
      { log_date: "2027-01-01", calories_kcal: 916, is_deleted: "FALSE" },
      // Soft-deleted row must not affect remaining
      { log_date: "2027-01-01", calories_kcal: 5000, is_deleted: "TRUE" },
      // Over-goal week (2026-12-14): -300 remaining
      { log_date: "2026-12-14", calories_kcal: 2300, is_deleted: "FALSE" },
    ];

    const cal = aggregateMonthCalendar({
      entries,
      targets: { target_calories: target },
      year: 2026,
      month: 12,
    });

    assert.equal(cal.month_start, "2026-12-01");
    assert.equal(cal.month_end, "2026-12-31");
    assert.equal(cal.grid_start, "2026-11-30");
    assert.equal(cal.grid_end, "2027-01-03");
    assert.equal(cal.weeks.length, 5);
    assert.equal(cal.weeks[0].days[0].in_month, false); // Nov 30
    assert.equal(cal.weeks[0].status, "empty");
    assert.equal(cal.weeks[0].avg_remaining_kcal, null);

    // Over-goal week (Dec 14)
    assert.equal(cal.weeks[2].status, "over");
    assert.equal(cal.weeks[2].avg_remaining_kcal, -300);

    // Cross-year last week (Dec 28 - Jan 3)
    const lastWeek = cal.weeks[4];
    assert.equal(lastWeek.week_start_date, "2026-12-28");
    assert.equal(lastWeek.week_end_date, "2027-01-03");
    assert.equal(lastWeek.logged_days_count, 5);
    assert.equal(lastWeek.avg_remaining_kcal, 427);
    assert.equal(lastWeek.status, "under");
    assert.equal(lastWeek.days[4].date, "2027-01-01");
    assert.equal(lastWeek.days[4].in_month, false);
    assert.equal(lastWeek.days[4].remaining_kcal, 1084);
    assert.equal(lastWeek.days[4].status, "under");
  });

  it("handles leap-year February 2028 in aggregateMonthCalendar", () => {
    const cal = aggregateMonthCalendar({
      entries: [{ log_date: "2028-02-29", calories_kcal: 1800, is_deleted: "FALSE" }],
      targets: { target_calories: 2000 },
      year: 2028,
      month: 2,
    });
    assert.equal(cal.month_end, "2028-02-29");
    const leapDay = cal.weeks.flatMap((w) => w.days).find((d) => d.date === "2028-02-29");
    assert.ok(leapDay);
    assert.equal(leapDay.in_month, true);
    assert.equal(leapDay.remaining_kcal, 200);
    assert.equal(leapDay.status, "under");
    assert.throws(() => aggregateMonthCalendar({ year: 2027, month: 13 }), RangeError);
  });
});
