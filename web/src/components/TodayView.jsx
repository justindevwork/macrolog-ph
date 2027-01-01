import React, { useMemo, useState } from "react";
import { MEAL_SLOTS } from "../../../core/constants.js";
import { checkMacroCalorieSanity } from "../../../core/validators.js";
import {
  addDays,
  getWeekDates,
  isSoftDeleted,
} from "../../../core/weekly.js";
import {
  clampPct,
  formatDateHeading,
  formatDayNumber,
  formatMonthDay,
  formatNumber,
  formatWeekdayShort,
  getActiveDailyTargets,
  pctOf,
  sumEntriesMacros,
} from "../utils.js";
import MonthCalendarSheet from "./MonthCalendarSheet.jsx";

const SLOT_ICONS = Object.freeze({
  brunch_breakfast: "☀",
  lunch: "◉",
  dinner: "☾",
  snacks: "✦",
});

function InlineEntryEditor({ entry, onSave, onCancel, onDirtyChange }) {
  const [draft, setDraft] = useState({
    food_name: entry.food_name || "",
    serving_desc: entry.serving_desc || "",
    meal_slot: entry.meal_slot || "lunch",
    calories_kcal: String(entry.calories_kcal ?? 0),
    protein_g: String(entry.protein_g ?? 0),
    carbs_g: String(entry.carbs_g ?? 0),
    fat_g: String(entry.fat_g ?? 0),
    notes: entry.notes || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const isDirty =
    draft.food_name !== (entry.food_name || "") ||
    draft.serving_desc !== (entry.serving_desc || "") ||
    draft.meal_slot !== (entry.meal_slot || "lunch") ||
    draft.calories_kcal !== String(entry.calories_kcal ?? 0) ||
    draft.protein_g !== String(entry.protein_g ?? 0) ||
    draft.carbs_g !== String(entry.carbs_g ?? 0) ||
    draft.fat_g !== String(entry.fat_g ?? 0) ||
    draft.notes !== (entry.notes || "");

  const updateField = (key, value) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    onDirtyChange(true);
    setError("");
  };

  const cal = Number(draft.calories_kcal);
  const pro = Number(draft.protein_g);
  const carb = Number(draft.carbs_g);
  const fat = Number(draft.fat_g);
  const sanity = checkMacroCalorieSanity({
    calories_kcal: Number.isFinite(cal) ? cal : -1,
    protein_g: Number.isFinite(pro) ? pro : -1,
    carbs_g: Number.isFinite(carb) ? carb : -1,
    fat_g: Number.isFinite(fat) ? fat : -1,
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!draft.food_name.trim()) {
      setError("Food name is required.");
      return;
    }
    if (
      !Number.isFinite(cal) || cal < 0 ||
      !Number.isFinite(pro) || pro < 0 ||
      !Number.isFinite(carb) || carb < 0 ||
      !Number.isFinite(fat) || fat < 0
    ) {
      setError("Macros and calories must be valid non-negative numbers.");
      return;
    }
    setSaving(true);
    setError("");
    const result = await onSave(entry.entry_id, {
      food_name: draft.food_name.trim(),
      serving_desc: draft.serving_desc.trim(),
      meal_slot: draft.meal_slot,
      calories_kcal: Math.round(cal),
      protein_g: Math.round(pro * 10) / 10,
      carbs_g: Math.round(carb * 10) / 10,
      fat_g: Math.round(fat * 10) / 10,
      notes: draft.notes.trim(),
    });
    setSaving(false);
    if (!result?.ok) {
      setError(result?.message || "Failed to update entry.");
    } else {
      onDirtyChange(false);
    }
  };

  return (
    <form className="inline-editor" onSubmit={handleSubmit}>
      <div className="row-between mb-0" style={{ marginBottom: 8 }}>
        <strong style={{ fontSize: 13 }}>Edit Entry</strong>
        {isDirty && (
          <span className="pill pill--amber" aria-live="polite">
            ● Unsaved edits
          </span>
        )}
      </div>

      <div className="form-grid">
        <div className="field field--full">
          <label htmlFor={`edit-name-${entry.entry_id}`}>Food name</label>
          <input
            id={`edit-name-${entry.entry_id}`}
            className="input"
            value={draft.food_name}
            onChange={(e) => updateField("food_name", e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor={`edit-serving-${entry.entry_id}`}>Serving</label>
          <input
            id={`edit-serving-${entry.entry_id}`}
            className="input"
            value={draft.serving_desc}
            onChange={(e) => updateField("serving_desc", e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`edit-slot-${entry.entry_id}`}>Meal slot</label>
          <div className="select-shell">
            <select
              id={`edit-slot-${entry.entry_id}`}
              value={draft.meal_slot}
              onChange={(e) => updateField("meal_slot", e.target.value)}
            >
              {MEAL_SLOTS.map((slot) => (
                <option key={slot.id} value={slot.id}>
                  {slot.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="form-grid--4">
        <div className="field">
          <label htmlFor={`edit-cal-${entry.entry_id}`}>kcal</label>
          <input
            id={`edit-cal-${entry.entry_id}`}
            className="input tabular"
            type="number"
            min="0"
            step="1"
            value={draft.calories_kcal}
            onChange={(e) => updateField("calories_kcal", e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`edit-p-${entry.entry_id}`}>P (g)</label>
          <input
            id={`edit-p-${entry.entry_id}`}
            className="input tabular"
            type="number"
            min="0"
            step="0.1"
            value={draft.protein_g}
            onChange={(e) => updateField("protein_g", e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`edit-c-${entry.entry_id}`}>C (g)</label>
          <input
            id={`edit-c-${entry.entry_id}`}
            className="input tabular"
            type="number"
            min="0"
            step="0.1"
            value={draft.carbs_g}
            onChange={(e) => updateField("carbs_g", e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`edit-f-${entry.entry_id}`}>F (g)</label>
          <input
            id={`edit-f-${entry.entry_id}`}
            className="input tabular"
            type="number"
            min="0"
            step="0.1"
            value={draft.fat_g}
            onChange={(e) => updateField("fat_g", e.target.value)}
          />
        </div>
      </div>

      {sanity.reason === "MACRO_CALORIE_MISMATCH" && (
        <div className="status-banner status-banner--warn" style={{ marginBottom: 8 }}>
          <span>
            Macro math estimates{" "}
            <strong className="tabular">{sanity.expected_kcal} kcal</strong> vs{" "}
            <strong className="tabular">{sanity.reported_kcal} kcal</strong>. Double-check before saving.
          </span>
        </div>
      )}

      {error && <div className="field-error" style={{ marginBottom: 8 }}>{error}</div>}

      <div className="row-actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={saving}>
          {saving ? "Saving…" : "Save Changes"}
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            onDirtyChange(false);
            onCancel();
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function TodayView({
  todayStr,
  selectedDate,
  onSelectDate,
  logs,
  goals,
  staples,
  loading,
  error,
  onRetry,
  onManualSync,
  isConnected,
  syncStatus,
  config,
  onOpenAddSheet,
  onUpdateEntry,
  onDeleteEntry,
  onToggleStaple,
  onInlineDirtyChange,
  onGoGoals,
}) {
  const [editingEntryId, setEditingEntryId] = useState(null);
  const [quickPrompt, setQuickPrompt] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);

  const targets = useMemo(() => getActiveDailyTargets(goals), [goals]);

  const activeLogs = useMemo(
    () => (Array.isArray(logs) ? logs.filter((row) => !isSoftDeleted(row)) : []),
    [logs],
  );

  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);

  const dayTotalsMap = useMemo(() => {
    const map = new Map();
    for (const row of activeLogs) {
      const prev = map.get(row.log_date) || { calories: 0, count: 0 };
      prev.calories += Number(row.calories_kcal) || 0;
      prev.count += 1;
      map.set(row.log_date, prev);
    }
    return map;
  }, [activeLogs]);

  const selectedDayEntries = useMemo(
    () => activeLogs.filter((row) => row.log_date === selectedDate),
    [activeLogs, selectedDate],
  );

  const dayTotals = useMemo(
    () => sumEntriesMacros(selectedDayEntries),
    [selectedDayEntries],
  );

  const stapleNameSet = useMemo(() => {
    const set = new Set();
    for (const st of staples || []) {
      if (String(st.is_active).toUpperCase() !== "FALSE" && st.food_name) {
        set.add(st.food_name.trim().toLowerCase());
      }
    }
    return set;
  }, [staples]);

  const remainingKcal = targets ? targets.target_calories - dayTotals.calories : null;
  const isOver = remainingKcal !== null && remainingKcal < 0;
  const ringPct = targets ? clampPct(dayTotals.calories, targets.target_calories) : 0;
  const ringRadius = 28;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (ringPct / 100) * ringCircumference;

  const handleQuickComposeSubmit = (e) => {
    e.preventDefault();
    const trimmed = quickPrompt.trim();
    onOpenAddSheet({
      tab: "ai",
      mealSlot: "lunch",
      prefillPrompt: trimmed,
    });
    setQuickPrompt("");
  };

  return (
    <section aria-label="Daily macro log">
      <div className="topbar">
        <div className="topbar__left">
          <button
            type="button"
            className="title-trigger"
            aria-expanded={calendarOpen}
            aria-haspopup="dialog"
            onClick={() => setCalendarOpen((open) => !open)}
          >
            <h1 className="topbar__title">
              {formatDateHeading(selectedDate, todayStr)}
            </h1>
            <span
              className={`title-trigger__caret ${calendarOpen ? "title-trigger__caret--open" : ""}`}
              aria-hidden="true"
            >
              ▾
            </span>
          </button>
          {selectedDate !== todayStr && (
            <span className="pill pill--accent">{formatMonthDay(selectedDate)}</span>
          )}
        </div>
        <div className="topbar__right">
          {isConnected ? (
            <button
              type="button"
              className={`pill ${syncStatus === "syncing" ? "pill--accent" : "pill--green"}`}
              onClick={onManualSync}
              disabled={syncStatus === "syncing"}
              title="Tap to refresh from Google Sheets"
            >
              {syncStatus === "syncing" ? "Syncing…" : "↻ Synced"}
            </button>
          ) : (
            <span className="pill pill--amber">Local Mode</span>
          )}
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => onOpenAddSheet({ tab: "ai", mealSlot: "lunch" })}
          >
            + Log Food
          </button>
        </div>
      </div>

      {/* Date Switcher */}
      <div className="date-controls" role="group" aria-label="Date navigation">
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => onSelectDate(addDays(selectedDate, -1))}
          aria-label="Previous day"
        >
          ← Prev
        </button>
        <div className="date-input-shell">
          <label htmlFor="today-date-picker" className="sr-only">
            Choose log date
          </label>
          <input
            id="today-date-picker"
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) onSelectDate(e.target.value);
            }}
          />
        </div>
        {selectedDate !== todayStr && (
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => onSelectDate(todayStr)}
          >
            Today
          </button>
        )}
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => onSelectDate(addDays(selectedDate, 1))}
          aria-label="Next day"
        >
          Next →
        </button>
      </div>

      {/* Journable-style 7-Day Mini Calendar Strip */}
      <div className="week-strip" role="tablist" aria-label="Week days">
        {weekDates.map((d) => {
          const info = dayTotalsMap.get(d);
          const hasLogs = Boolean(info && info.count > 0);
          let statusClass = "";
          let deltaLabel = "";
          if (hasLogs && targets) {
            const diff = Math.round(targets.target_calories - info.calories);
            statusClass = diff >= 0 ? "day-tile--under" : "day-tile--over";
            deltaLabel = diff >= 0 ? `+${diff}` : `${diff}`;
          } else if (hasLogs) {
            deltaLabel = `${Math.round(info.calories)}`;
          }
          const isSelected = d === selectedDate;
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`day-tile ${statusClass} ${isSelected ? "day-tile--selected" : ""}`}
              onClick={() => onSelectDate(d)}
            >
              <span className="day-tile__dow">{formatWeekdayShort(d)}</span>
              <span className="day-tile__num tabular">{formatDayNumber(d)}</span>
              {deltaLabel && (
                <span className="day-tile__delta tabular">{deltaLabel}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Hero Macro Summary Bar */}
      <div className="summary-hero" aria-label="Daily macro summary">
        <div className="ring-wrap">
          <svg viewBox="0 0 68 68" aria-hidden="true">
            <circle
              cx="34"
              cy="34"
              r={ringRadius}
              fill="none"
              stroke="var(--track)"
              strokeWidth="6"
            />
            <circle
              className="ring-progress"
              cx="34"
              cy="34"
              r={ringRadius}
              fill="none"
              stroke={isOver ? "var(--macro-cal-over)" : "var(--macro-cal)"}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
            />
          </svg>
          <div className="ring-wrap__center tabular">
            <span className="ring-wrap__val">
              {targets ? `${ringPct}%` : formatNumber(dayTotals.calories)}
            </span>
            <span className="ring-wrap__lbl">{targets ? "goal" : "kcal"}</span>
          </div>
        </div>

        <div className="macro-grid">
          <div className="macro-stat">
            <div className="macro-stat__label">
              <span>{isOver ? "Over goal" : "Remaining"}</span>
            </div>
            <div
              className="macro-stat__value tabular"
              style={{ color: isOver ? "var(--red-text)" : "var(--text)" }}
            >
              {targets
                ? `${formatNumber(Math.abs(remainingKcal))} kcal`
                : `${formatNumber(dayTotals.calories)} kcal`}
            </div>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{
                  width: `${targets ? clampPct(dayTotals.calories, targets.target_calories) : 0}%`,
                  background: isOver ? "var(--macro-cal-over)" : "var(--macro-cal)",
                }}
              />
            </div>
          </div>

          <div className="macro-stat">
            <div className="macro-stat__label">
              <span>Carbs (g)</span>
            </div>
            <div className="macro-stat__value tabular">
              {formatNumber(dayTotals.carbs_g, dayTotals.carbs_g % 1 === 0 ? 0 : 1)}
              <span> / {targets ? formatNumber(targets.target_carbs_g) : "—"}</span>
            </div>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{
                  width: `${targets ? clampPct(dayTotals.carbs_g, targets.target_carbs_g) : 0}%`,
                  background: "var(--macro-carbs)",
                }}
              />
            </div>
          </div>

          <div className="macro-stat">
            <div className="macro-stat__label">
              <span>Protein (g)</span>
            </div>
            <div className="macro-stat__value tabular">
              {formatNumber(dayTotals.protein_g, dayTotals.protein_g % 1 === 0 ? 0 : 1)}
              <span> / {targets ? formatNumber(targets.target_protein_g) : "—"}</span>
            </div>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{
                  width: `${targets ? clampPct(dayTotals.protein_g, targets.target_protein_g) : 0}%`,
                  background: "var(--macro-protein)",
                }}
              />
            </div>
          </div>

          <div className="macro-stat">
            <div className="macro-stat__label">
              <span>Fat (g)</span>
            </div>
            <div className="macro-stat__value tabular">
              {formatNumber(dayTotals.fat_g, dayTotals.fat_g % 1 === 0 ? 0 : 1)}
              <span> / {targets ? formatNumber(targets.target_fat_g) : "—"}</span>
            </div>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{
                  width: `${targets ? clampPct(dayTotals.fat_g, targets.target_fat_g) : 0}%`,
                  background: "var(--macro-fat)",
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {!targets && (
        <div className="status-banner status-banner--info">
          <span>Set your daily calorie & macro goals to track remaining budgets.</span>
          <button type="button" className="btn btn--sm btn--primary" onClick={onGoGoals}>
            Set Goals
          </button>
        </div>
      )}

      {/* 4-State Handling: Loading / Error / Empty / Populated */}
      {loading && (
        <div aria-busy="true" aria-label="Loading meals">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      )}

      {!loading && error && (
        <div className="status-banner status-banner--error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn--sm" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}

      {!loading && (
        <>
          {MEAL_SLOTS.map((slot) => {
            const slotEntries = selectedDayEntries.filter(
              (entry) => entry.meal_slot === slot.id,
            );
            const slotTotals = sumEntriesMacros(slotEntries);

            return (
              <article key={slot.id} className="meal-card">
                <div className="meal-card__header">
                  <div className="meal-card__identity">
                    <span
                      className={`meal-icon meal-icon--${slot.id}`}
                      aria-hidden="true"
                    >
                      {SLOT_ICONS[slot.id] || "•"}
                    </span>
                    <div>
                      <h2 className="meal-card__name">{slot.label}</h2>
                      {slotEntries.length > 0 && (
                        <span className="meal-card__count tabular">
                          {slotEntries.length} {slotEntries.length === 1 ? "item" : "items"}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn--circle-add"
                    aria-label={`Add food to ${slot.label}`}
                    onClick={() => onOpenAddSheet({ tab: "ai", mealSlot: slot.id })}
                  >
                    +
                  </button>
                </div>

                {slotEntries.length > 0 && (
                  <>
                    <div className="bucket-summary tabular">
                      <div>
                        <div className="bucket-stat__label">Calories</div>
                        <div className="bucket-stat__val">
                          {formatNumber(slotTotals.calories)}
                        </div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{
                              width: `${targets ? clampPct(slotTotals.calories, targets.target_calories) : 0}%`,
                              background: "var(--macro-cal)",
                            }}
                          />
                        </div>
                        <div className="bucket-stat__pct">
                          {targets ? `${pctOf(slotTotals.calories, targets.target_calories)}%` : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="bucket-stat__label">Carbs</div>
                        <div className="bucket-stat__val">{slotTotals.carbs_g}g</div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{
                              width: `${targets ? clampPct(slotTotals.carbs_g, targets.target_carbs_g) : 0}%`,
                              background: "var(--macro-carbs)",
                            }}
                          />
                        </div>
                        <div className="bucket-stat__pct">
                          {targets ? `${pctOf(slotTotals.carbs_g, targets.target_carbs_g)}%` : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="bucket-stat__label">Protein</div>
                        <div className="bucket-stat__val">{slotTotals.protein_g}g</div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{
                              width: `${targets ? clampPct(slotTotals.protein_g, targets.target_protein_g) : 0}%`,
                              background: "var(--macro-protein)",
                            }}
                          />
                        </div>
                        <div className="bucket-stat__pct">
                          {targets ? `${pctOf(slotTotals.protein_g, targets.target_protein_g)}%` : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="bucket-stat__label">Fat</div>
                        <div className="bucket-stat__val">{slotTotals.fat_g}g</div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{
                              width: `${targets ? clampPct(slotTotals.fat_g, targets.target_fat_g) : 0}%`,
                              background: "var(--macro-fat)",
                            }}
                          />
                        </div>
                        <div className="bucket-stat__pct">
                          {targets ? `${pctOf(slotTotals.fat_g, targets.target_fat_g)}%` : "—"}
                        </div>
                      </div>
                    </div>

                    <div className="entry-list">
                      {slotEntries.map((entry) => {
                        const isStarred = stapleNameSet.has(
                          String(entry.food_name || "").trim().toLowerCase(),
                        );
                        const isEditing = editingEntryId === entry.entry_id;

                        return (
                          <div key={entry.entry_id} className="entry-row">
                            <div className="entry-row__top">
                              <div className="entry-row__info">
                                <div className="entry-row__name">{entry.food_name}</div>
                                <div className="entry-row__meta">
                                  {entry.serving_desc || "1 serving"}
                                  {entry.brand_context ? ` · ${entry.brand_context}` : ""}
                                </div>
                              </div>
                              <div className="entry-row__actions">
                                <button
                                  type="button"
                                  className={`btn btn--ghost btn--icon star-btn ${isStarred ? "star-btn--active" : ""}`}
                                  title={isStarred ? "Saved as Staple" : "Save as Staple"}
                                  aria-label={isStarred ? `${entry.food_name} saved as staple` : `Save ${entry.food_name} as staple`}
                                  onClick={() => onToggleStaple(entry)}
                                >
                                  {isStarred ? "★" : "☆"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  onClick={() => {
                                    if (isEditing) {
                                      setEditingEntryId(null);
                                      onInlineDirtyChange(false);
                                    } else {
                                      setEditingEntryId(entry.entry_id);
                                    }
                                  }}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  style={{ color: "var(--red-text)" }}
                                  aria-label={`Delete ${entry.food_name}`}
                                  onClick={() => onDeleteEntry(entry)}
                                >
                                  Del
                                </button>
                              </div>
                            </div>

                            <div className="macro-chips tabular">
                              <span className="macro-chip">
                                Calories:<strong>{formatNumber(entry.calories_kcal)}</strong>
                              </span>
                              <span className="macro-chip">
                                Carbs:<strong>{entry.carbs_g}g</strong>
                              </span>
                              <span className="macro-chip">
                                Protein:<strong>{entry.protein_g}g</strong>
                              </span>
                              <span className="macro-chip">
                                Fat:<strong>{entry.fat_g}g</strong>
                              </span>
                            </div>

                            {isEditing && (
                              <InlineEntryEditor
                                entry={entry}
                                onSave={async (id, patch) => {
                                  const res = await onUpdateEntry(id, patch);
                                  if (res?.ok) setEditingEntryId(null);
                                  return res;
                                }}
                                onCancel={() => setEditingEntryId(null)}
                                onDirtyChange={onInlineDirtyChange}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </article>
            );
          })}

          {selectedDayEntries.length === 0 && (
            <div className="card empty-state">
              <p className="empty-state__title">No meals logged for {formatDateHeading(selectedDate, todayStr)}</p>
              <p className="empty-state__desc">
                Describe what you ate below, tap a staple, or add macros manually.
              </p>
              <div className="row-actions" style={{ justifyContent: "center" }}>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => onOpenAddSheet({ tab: "ai", mealSlot: "lunch" })}
                >
                  Log First Meal
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => onOpenAddSheet({ tab: "staples", mealSlot: "lunch" })}
                >
                  Open My Staples
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => onOpenAddSheet({ tab: "manual", mealSlot: "lunch" })}
                >
                  Manual Entry
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Journable-style Bottom Quick-Compose Bar */}
      <div className="quick-compose">
        <div className="quick-compose__inner">
          <form className="quick-compose__form" onSubmit={handleQuickComposeSubmit}>
            <label htmlFor="quick-eat-input" className="sr-only">
              What did you eat?
            </label>
            <input
              id="quick-eat-input"
              className="quick-compose__input"
              type="text"
              placeholder="What did you eat? (e.g. Jollibee spicy chickenjoy)"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn--primary btn--icon"
              aria-label="Look up food with AI"
              title="Look up food"
            >
              ↑
            </button>
          </form>
          <button
            type="button"
            className="btn btn--icon"
            aria-label="Quick-log from Staples"
            title="My Staples"
            onClick={() => onOpenAddSheet({ tab: "staples", mealSlot: "lunch" })}
          >
            ★
          </button>
        </div>
      </div>
      <MonthCalendarSheet
        open={calendarOpen}
        selectedDate={selectedDate}
        todayStr={todayStr}
        logs={logs}
        goals={goals}
        config={config}
        isConnected={isConnected}
        onSelectDate={onSelectDate}
        onClose={() => setCalendarOpen(false)}
      />
    </section>
  );
}
