import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  addDays,
  aggregateWeeklyReport,
  getManilaWeekStart,
} from "../../../core/weekly.js";
import { apiGetWeeklyReport } from "../api.js";
import { hasWeeklyReportDrift } from "../storage.js";
import {
  formatDayNumber,
  formatMonthDay,
  formatNumber,
  formatWeekdayShort,
  getActiveDailyTargets,
} from "../utils.js";

export default function WeeklyView({
  todayStr,
  logs,
  goals,
  config,
  isConnected,
  onServerDrift,
  onJumpToDate,
}) {
  const thisWeekStart = useMemo(() => getManilaWeekStart(todayStr), [todayStr]);
  const [weekStart, setWeekStart] = useState(thisWeekStart);
  const [remoteReport, setRemoteReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const targets = useMemo(() => getActiveDailyTargets(goals), [goals]);

  const localReport = useMemo(
    () =>
      aggregateWeeklyReport({
        entries: logs,
        targets,
        weekStartDate: weekStart,
      }),
    [logs, targets, weekStart],
  );
  const localReportRef = useRef(localReport);
  localReportRef.current = localReport;
  const onServerDriftRef = useRef(onServerDrift);
  onServerDriftRef.current = onServerDrift;

  useEffect(() => {
    if (!isConnected) {
      setRemoteReport(null);
      setError("");
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setError("");
    apiGetWeeklyReport(config, weekStart).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (res.ok && res.data?.report) {
        setRemoteReport(res.data.report);
        if (hasWeeklyReportDrift(localReportRef.current, res.data.report)) {
          onServerDriftRef.current?.();
        }
      } else {
        setRemoteReport(null);
        setError(res.message || "Could not load server weekly report. Showing cached data.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isConnected, config, weekStart, reloadTick]);

  const report = remoteReport || localReport;
  const maxChartKcal = useMemo(() => {
    const dailyTarget = targets?.target_calories || 0;
    const peakDay = Math.max(0, ...report.days.map((d) => d.calories));
    return Math.max(dailyTarget * 1.15, peakDay, 1200);
  }, [report.days, targets]);

  const kcalDelta = report.weekly_delta?.calories ?? null;
  const isUnderOrOnGoal = kcalDelta !== null && kcalDelta <= 0;

  return (
    <section aria-label="Weekly report">
      <div className="topbar">
        <div className="topbar__left">
          <h1 className="topbar__title">Weekly Report</h1>
        </div>
        <span className="pill">Mon–Sun · Asia/Manila</span>
      </div>

      <div className="date-controls">
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => setWeekStart(addDays(weekStart, -7))}
        >
          ← Prev Week
        </button>
        <span className="pill pill--accent tabular">
          {formatMonthDay(report.week_start_date)} – {formatMonthDay(report.week_end_date)}
        </span>
        {weekStart !== thisWeekStart && (
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setWeekStart(thisWeekStart)}
          >
            This Week
          </button>
        )}
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => setWeekStart(addDays(weekStart, 7))}
        >
          Next Week →
        </button>
      </div>

      {loading && <div className="skeleton" aria-busy="true" />}

      {error && (
        <div className="status-banner status-banner--warn" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setReloadTick((t) => t + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {/* Journable-style 7-Day Strip */}
      <div className="week-strip" aria-label="Weekly day overview">
        {report.days.map((day) => {
          const hasLogs = day.entry_count > 0;
          let statusClass = "";
          let deltaText = "—";
          if (hasLogs && targets) {
            const diff = Math.round(targets.target_calories - day.calories);
            statusClass = diff >= 0 ? "day-tile--under" : "day-tile--over";
            deltaText = diff >= 0 ? `+${diff}` : `${diff}`;
          } else if (hasLogs) {
            deltaText = `${formatNumber(day.calories)}`;
          }
          return (
            <button
              key={day.date}
              type="button"
              className={`day-tile ${statusClass} ${day.date === todayStr ? "day-tile--selected" : ""}`}
              onClick={() => onJumpToDate(day.date)}
              title={`Open ${day.date} on Today`}
            >
              <span className="day-tile__dow">{formatWeekdayShort(day.date)}</span>
              <span className="day-tile__num tabular">{formatDayNumber(day.date)}</span>
              <span className="day-tile__delta tabular">{deltaText}</span>
            </button>
          );
        })}
      </div>

      {/* KPI Summary Cards */}
      <div className="kpi-grid tabular">
        <div className="kpi-card">
          <div className="kpi-card__label">Weekly Actuals</div>
          <div className="kpi-card__value">
            {formatNumber(report.weekly_totals.calories)} kcal
          </div>
          <div className="kpi-card__sub">
            P {report.weekly_totals.protein_g}g · C {report.weekly_totals.carbs_g}g · F{" "}
            {report.weekly_totals.fat_g}g
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-card__label">Weekly Target</div>
          <div className="kpi-card__value">
            {report.weekly_targets
              ? `${formatNumber(report.weekly_targets.calories)} kcal`
              : "Not set"}
          </div>
          <div className="kpi-card__sub">
            {report.weekly_targets
              ? `P ${report.weekly_targets.protein_g}g · C ${report.weekly_targets.carbs_g}g · F ${report.weekly_targets.fat_g}g`
              : "Configure in Goals"}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-card__label">Weekly Delta</div>
          <div
            className="kpi-card__value"
            style={{
              color:
                kcalDelta === null
                  ? "var(--text-muted)"
                  : isUnderOrOnGoal
                    ? "var(--green-text)"
                    : "var(--red-text)",
            }}
          >
            {kcalDelta === null
              ? "—"
              : `${kcalDelta > 0 ? "+" : ""}${formatNumber(kcalDelta)} kcal`}
          </div>
          <div className="kpi-card__sub">
            {kcalDelta === null
              ? "Set goals for delta"
              : isUnderOrOnGoal
                ? "Under budget (deficit)"
                : "Over budget (surplus)"}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-card__label">Daily Avg (Logged Days)</div>
          <div className="kpi-card__value">
            {report.logged_days_count > 0
              ? `${formatNumber(report.daily_avg_logged_days.calories)} kcal`
              : "0 kcal"}
          </div>
          <div className="kpi-card__sub">
            Avg across {report.logged_days_count} logged{" "}
            {report.logged_days_count === 1 ? "day" : "days"}
          </div>
        </div>
      </div>

      {/* 7-Day Bar Chart */}
      <div className="card">
        <div className="row-between">
          <h2 className="card__title mb-0">7-Day Calorie Breakdown</h2>
          {targets && (
            <span className="field-hint tabular">
              Daily goal: {formatNumber(targets.target_calories)} kcal
            </span>
          )}
        </div>

        {report.logged_days_count === 0 ? (
          <div className="empty-state">
            <p className="empty-state__title">No meals logged this week</p>
            <p className="empty-state__desc">
              Tap any day below to jump back to Today and log a meal.
            </p>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => onJumpToDate(todayStr)}
            >
              Go to Today
            </button>
          </div>
        ) : (
          <div className="chart-bars" role="img" aria-label="Bar chart of daily calories for Monday to Sunday">
            {report.days.map((day) => {
              const heightPct = Math.round((day.calories / maxChartKcal) * 100);
              const over = targets && day.calories > targets.target_calories;
              const barColor =
                day.entry_count === 0
                  ? "var(--track)"
                  : over
                    ? "var(--macro-cal-over)"
                    : "var(--green-text)";
              return (
                <button
                  key={day.date}
                  type="button"
                  className="chart-col"
                  onClick={() => onJumpToDate(day.date)}
                  title={`${day.date}: ${day.calories} kcal`}
                >
                  <span className="chart-col__kcal tabular">
                    {day.calories > 0 ? formatNumber(day.calories) : "0"}
                  </span>
                  <div className="chart-col__track">
                    <div
                      className="chart-col__fill"
                      style={{
                        height: `${day.entry_count > 0 ? Math.max(4, heightPct) : 0}%`,
                        background: barColor,
                      }}
                    />
                  </div>
                  <span className="chart-col__dow">{formatWeekdayShort(day.date)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Breakdown Table */}
      <div className="card">
        <h2 className="card__title">Daily Details</h2>
        <div className="table-scroll">
          <table className="data-table tabular">
            <thead>
              <tr>
                <th>Day</th>
                <th>kcal</th>
                <th>Protein</th>
                <th>Carbs</th>
                <th>Fat</th>
                <th>Items</th>
              </tr>
            </thead>
            <tbody>
              {report.days.map((day) => (
                <tr
                  key={day.date}
                  className="data-table__row-btn"
                  onClick={() => onJumpToDate(day.date)}
                >
                  <td>
                    <strong>{formatWeekdayShort(day.date)}</strong>{" "}
                    <span style={{ color: "var(--text-muted)" }}>
                      {formatMonthDay(day.date)}
                    </span>
                  </td>
                  <td>{formatNumber(day.calories)}</td>
                  <td>{day.protein_g}g</td>
                  <td>{day.carbs_g}g</td>
                  <td>{day.fat_g}g</td>
                  <td>{day.entry_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="field-hint mt-2 mb-0">
          Tap any row to open that date in Today and view, add, edit, or delete entries.
        </p>
      </div>
    </section>
  );
}
