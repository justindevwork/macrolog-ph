import React, { useEffect, useMemo, useState } from "react";
import { aggregateMonthCalendar } from "../../../core/weekly.js";
import { apiGetMonthSummary } from "../api.js";
import useSheetPresence from "../useSheetPresence.js";
import {
  formatDayNumber,
  formatMonthYear,
  formatNumber,
  getActiveDailyTargets,
} from "../utils.js";

const WEEKDAY_INITIALS = ["M", "T", "W", "T", "F", "S", "S"];

function parseYearMonth(dateStr) {
  const [y, m] = String(dateStr || "").split("-").map(Number);
  if (Number.isInteger(y) && Number.isInteger(m) && m >= 1 && m <= 12) {
    return { year: y, month: m };
  }
  const now = new Date();
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
}

function shiftYearMonth(year, month, delta) {
  const idx = year * 12 + (month - 1) + delta;
  return {
    year: Math.floor(idx / 12),
    month: (idx % 12) + 1,
  };
}

function formatSignedKcal(value) {
  const rounded = Math.round(value);
  return rounded >= 0 ? `+${rounded}` : `${rounded}`;
}

export default function MonthCalendarSheet({
  open,
  selectedDate,
  todayStr,
  logs,
  goals,
  config,
  isConnected,
  onSelectDate,
  onClose,
}) {
  const initialYm = useMemo(() => parseYearMonth(selectedDate), [selectedDate]);
  const [cursor, setCursor] = useState(initialYm);
  const [remoteCache, setRemoteCache] = useState({});
  const [loading, setLoading] = useState(false);
  const [fallbackNotice, setFallbackNotice] = useState("");
  const { rendered, closing } = useSheetPresence(open, 210);

  useEffect(() => {
    if (open) {
      setCursor(parseYearMonth(selectedDate));
      setFallbackNotice("");
    }
  }, [open, selectedDate]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const monthKey = `${cursor.year}-${String(cursor.month).padStart(2, "0")}`;
  const targets = useMemo(() => getActiveDailyTargets(goals), [goals]);

  const localSummary = useMemo(
    () =>
      aggregateMonthCalendar({
        entries: logs,
        targets,
        year: cursor.year,
        month: cursor.month,
      }),
    [logs, targets, cursor.year, cursor.month],
  );

  useEffect(() => {
    if (!open || !isConnected) {
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setFallbackNotice("");

    apiGetMonthSummary(config, cursor.year, cursor.month).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (res.ok && res.data?.summary) {
        setRemoteCache((prev) => ({ ...prev, [monthKey]: res.data.summary }));
      } else if (res.error_code === "UNKNOWN_ACTION") {
        // Older Apps Script deployment without get_month_summary — fall back silently to local cache
        setFallbackNotice(
          "Showing cached device logs. Deploy the latest Apps Script version to load full past-month history.",
        );
      } else {
        setFallbackNotice(
          "Showing cached device logs (could not refresh month summary from server).",
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [open, isConnected, config, cursor.year, cursor.month, monthKey]);

  if (!rendered) {
    return null;
  }

  const summary = remoteCache[monthKey] || localSummary;
  const headingLabel = formatMonthYear(summary.month_start);

  return (
    <div
      className={`modal-backdrop ${closing ? "modal-backdrop--closing" : "modal-backdrop--open"}`}
      role="presentation"
      onMouseDown={(e) => {
        if (open && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal-sheet month-cal-sheet ${closing ? "modal-sheet--closing" : "modal-sheet--open"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="month-cal-title"
      >
        <div className="month-cal-handle" aria-hidden="true" />

        <div className="month-cal-header">
          <div className="month-cal-header__left">
            <h2 id="month-cal-title" className="month-cal-title">
              {headingLabel}
            </h2>
            <div className="month-cal-nav">
              <button
                type="button"
                className="btn btn--ghost btn--icon"
                aria-label="Previous month"
                onClick={() =>
                  setCursor((prev) => shiftYearMonth(prev.year, prev.month, -1))
                }
              >
                ‹
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--icon"
                aria-label="Next month"
                onClick={() =>
                  setCursor((prev) => shiftYearMonth(prev.year, prev.month, 1))
                }
              >
                ›
              </button>
            </div>
          </div>
          <button
            type="button"
            className="month-cal-close"
            aria-label="Close month calendar"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="modal-sheet__body month-cal-body">
          <div className="month-cal-weekdays" aria-hidden="true">
            {WEEKDAY_INITIALS.map((ch, idx) => (
              <span key={idx} className="month-cal-weekday">
                {ch}
              </span>
            ))}
          </div>

          {loading && !remoteCache[monthKey] && (
            <div className="month-cal-syncing" aria-live="polite">
              Syncing month…
            </div>
          )}

          {fallbackNotice && (
            <div className="status-banner status-banner--info month-cal-notice">
              <span>{fallbackNotice}</span>
            </div>
          )}

          <div className="month-cal-weeks">
            {summary.weeks.map((week) => {
              const containsSelected = week.days.some((d) => d.date === selectedDate);
              return (
                <div
                  key={week.week_start_date}
                  className={`month-cal-week ${containsSelected ? "month-cal-week--active" : ""}`}
                >
                  <div className="month-cal-grid">
                    {week.days.map((day) => {
                      const isSelected = day.date === selectedDate;
                      const isToday = day.date === todayStr;
                      const stateClass =
                        day.status === "under"
                          ? "month-cal-day--under"
                          : day.status === "over"
                            ? "month-cal-day--over"
                            : "";
                      const subLabel =
                        day.remaining_kcal !== null
                          ? formatSignedKcal(day.remaining_kcal)
                          : day.entry_count > 0
                            ? formatNumber(day.calories)
                            : "";

                      return (
                        <button
                          key={day.date}
                          type="button"
                          className={`month-cal-day ${stateClass} ${
                            !day.in_month ? "month-cal-day--outside" : ""
                          } ${isSelected ? "month-cal-day--selected" : ""} ${
                            isToday ? "month-cal-day--today" : ""
                          }`}
                          aria-label={`${day.date}${
                            day.remaining_kcal !== null
                              ? `, ${formatSignedKcal(day.remaining_kcal)} kcal remaining`
                              : day.entry_count > 0
                                ? `, ${day.calories} kcal logged`
                                : ", no entries"
                          }`}
                          onClick={() => {
                            onSelectDate(day.date);
                            onClose();
                          }}
                        >
                          <span className="month-cal-day__num tabular">
                            {formatDayNumber(day.date)}
                          </span>
                          {subLabel && (
                            <span className="month-cal-day__delta tabular">
                              {subLabel}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {week.logged_days_count > 0 && (
                    <div className="month-cal-week-summary">
                      <div className="month-cal-week-summary__left">
                        <span
                          className={`month-cal-badge ${
                            week.status === "under"
                              ? "month-cal-badge--under"
                              : week.status === "over"
                                ? "month-cal-badge--over"
                                : ""
                          }`}
                          aria-hidden="true"
                        >
                          {week.status === "under" ? "✓" : week.status === "over" ? "!" : "•"}
                        </span>
                        <span className="month-cal-week-summary__status">
                          {week.status === "under"
                            ? "Under Goal"
                            : week.status === "over"
                              ? "Over Goal"
                              : `${week.logged_days_count} logged ${
                                  week.logged_days_count === 1 ? "day" : "days"
                                }`}
                        </span>
                      </div>
                      {week.avg_remaining_kcal !== null && (
                        <div className="month-cal-week-summary__right">
                          <span className="month-cal-week-summary__label">
                            Average remaining
                          </span>
                          <span
                            className={`month-cal-week-summary__val tabular ${
                              week.status === "under"
                                ? "month-cal-val--under"
                                : "month-cal-val--over"
                            }`}
                          >
                            {formatSignedKcal(week.avg_remaining_kcal)} kcal/day
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
