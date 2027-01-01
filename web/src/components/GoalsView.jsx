import React, { useEffect, useMemo, useState } from "react";
import { ACTIVITY_MULTIPLIERS, MIN_SAFE_CALORIES } from "../../../core/constants.js";
import {
  applySuggestedGoals,
  reconcileGoalState,
} from "../../../core/goals.js";
import { formatNumber } from "../utils.js";

const ACTIVITY_LABELS = Object.freeze({
  sedentary: "Sedentary (1.2× — desk job, little exercise)",
  light: "Light (1.375× — 1–3 days/week)",
  moderate: "Moderate (1.55× — 3–5 days/week)",
  active: "Active (1.725× — 6–7 days/week)",
});

const DELTA_PRESETS = [
  { label: "Cut -500", value: -500 },
  { label: "Mild -300", value: -300 },
  { label: "Maintain 0", value: 0 },
  { label: "Lean +250", value: 250 },
];

function initStateFromGoals(goals) {
  const g = goals && typeof goals === "object" ? goals : {};
  const isManual =
    g.is_manual_override === true ||
    String(g.is_manual_override).trim().toUpperCase() === "TRUE";

  return {
    profile: {
      age: g.age !== undefined && g.age !== "" && g.age !== null ? String(g.age) : "28",
      sex: g.sex === "female" ? "female" : "male",
      weight_kg:
        g.weight_kg !== undefined && g.weight_kg !== "" && g.weight_kg !== null
          ? String(g.weight_kg)
          : "72",
      height_cm:
        g.height_cm !== undefined && g.height_cm !== "" && g.height_cm !== null
          ? String(g.height_cm)
          : "172",
      activity_level: Object.hasOwn(ACTIVITY_MULTIPLIERS, g.activity_level)
        ? g.activity_level
        : "light",
      goal_delta_kcal:
        g.goal_delta_kcal !== undefined && g.goal_delta_kcal !== "" && g.goal_delta_kcal !== null
          ? String(g.goal_delta_kcal)
          : "-300",
    },
    is_manual_override: isManual,
    active_targets: {
      target_calories:
        g.target_calories !== undefined && g.target_calories !== null
          ? String(g.target_calories)
          : "",
      target_protein_g:
        g.target_protein_g !== undefined && g.target_protein_g !== null
          ? String(g.target_protein_g)
          : "",
      target_carbs_g:
        g.target_carbs_g !== undefined && g.target_carbs_g !== null
          ? String(g.target_carbs_g)
          : "",
      target_fat_g:
        g.target_fat_g !== undefined && g.target_fat_g !== null
          ? String(g.target_fat_g)
          : "",
    },
  };
}

export default function GoalsView({
  goals,
  todayStr,
  onSaveGoals,
  onDirtyChange,
}) {
  const [form, setForm] = useState(() => initStateFromGoals(goals));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!dirty) {
      setForm(initStateFromGoals(goals));
    }
  }, [goals, dirty]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const reconciled = useMemo(
    () =>
      reconcileGoalState({
        profile: form.profile,
        active_targets: form.active_targets,
        is_manual_override: form.is_manual_override,
      }),
    [form],
  );

  const preview = reconciled.suggested_preview;
  const active = reconciled.active_targets;

  const updateProfile = (key, value) => {
    setForm((prev) => ({
      ...prev,
      profile: { ...prev.profile, [key]: value },
    }));
    setDirty(true);
    setStatus(null);
  };

  const updateManualTarget = (key, value) => {
    setForm((prev) => ({
      ...prev,
      is_manual_override: true,
      active_targets: { ...prev.active_targets, [key]: value },
    }));
    setDirty(true);
    setStatus(null);
  };

  const handleToggleOverride = (checked) => {
    setForm((prev) => {
      if (checked) {
        const current = reconcileGoalState({
          profile: prev.profile,
          active_targets: prev.active_targets,
          is_manual_override: false,
        }).active_targets;
        return {
          ...prev,
          is_manual_override: true,
          active_targets: {
            target_calories:
              prev.active_targets.target_calories ||
              (current.target_calories !== null ? String(current.target_calories) : ""),
            target_protein_g:
              prev.active_targets.target_protein_g ||
              (current.target_protein_g !== null ? String(current.target_protein_g) : ""),
            target_carbs_g:
              prev.active_targets.target_carbs_g ||
              (current.target_carbs_g !== null ? String(current.target_carbs_g) : ""),
            target_fat_g:
              prev.active_targets.target_fat_g ||
              (current.target_fat_g !== null ? String(current.target_fat_g) : ""),
          },
        };
      }
      return {
        ...prev,
        is_manual_override: false,
      };
    });
    setDirty(true);
    setStatus(null);
  };

  const handleApplyCalculated = () => {
    const applied = applySuggestedGoals({
      profile: form.profile,
      active_targets: form.active_targets,
      is_manual_override: form.is_manual_override,
    });
    if (!applied.applied) {
      setStatus({
        type: "error",
        text: applied.errors.join(" · ") || "Enter valid biometrics first.",
      });
      return;
    }
    const nextTargets = applied.state.active_targets;
    setForm((prev) => ({
      ...prev,
      is_manual_override: false,
      active_targets: {
        target_calories: String(nextTargets.target_calories),
        target_protein_g: String(nextTargets.target_protein_g),
        target_carbs_g: String(nextTargets.target_carbs_g),
        target_fat_g: String(nextTargets.target_fat_g),
      },
    }));
    setDirty(true);
    setStatus({
      type: "info",
      text: "Applied calculated goals to active targets. Tap Save Goals to persist.",
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (
      active.target_calories === null ||
      active.target_protein_g === null ||
      active.target_carbs_g === null ||
      active.target_fat_g === null
    ) {
      setStatus({
        type: "error",
        text: "Complete biometrics or enter all 4 manual target values before saving.",
      });
      return;
    }

    setSaving(true);
    setStatus(null);
    const payload = {
      effective_from: todayStr,
      age: form.profile.age === "" ? "" : Number(form.profile.age),
      sex: form.profile.sex,
      weight_kg: form.profile.weight_kg === "" ? "" : Number(form.profile.weight_kg),
      height_cm: form.profile.height_cm === "" ? "" : Number(form.profile.height_cm),
      activity_level: form.profile.activity_level,
      goal_delta_kcal:
        form.profile.goal_delta_kcal === "" ? 0 : Number(form.profile.goal_delta_kcal),
      is_manual_override: form.is_manual_override ? "TRUE" : "FALSE",
      target_calories: active.target_calories,
      target_protein_g: active.target_protein_g,
      target_carbs_g: active.target_carbs_g,
      target_fat_g: active.target_fat_g,
    };

    const res = await onSaveGoals(payload);
    setSaving(false);
    if (res?.ok) {
      setDirty(false);
      onDirtyChange?.(false);
      setStatus({
        type: "success",
        text: "Daily goals saved and applied to Today & Weekly Report.",
      });
    } else {
      setStatus({
        type: "error",
        text: res?.message || "Failed to save goals.",
      });
    }
  };

  return (
    <section aria-label="Goals calculator">
      <div className="topbar">
        <div className="topbar__left">
          <h1 className="topbar__title">Goals</h1>
        </div>
        {dirty ? (
          <span className="pill pill--amber" aria-live="polite">
            ● Unsaved edits
          </span>
        ) : (
          <span className="pill pill--green">Saved</span>
        )}
      </div>

      <form onSubmit={handleSave}>
        <div className="card">
          <h2 className="card__title">Mifflin-St Jeor Calculator</h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="goal-age">Age (years)</label>
              <input
                id="goal-age"
                className="input tabular"
                type="number"
                min="10"
                max="120"
                step="1"
                value={form.profile.age}
                onChange={(e) => updateProfile("age", e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="goal-sex">Sex (for BMR formula)</label>
              <div className="select-shell">
                <select
                  id="goal-sex"
                  value={form.profile.sex}
                  onChange={(e) => updateProfile("sex", e.target.value)}
                >
                  <option value="male">Male (+5)</option>
                  <option value="female">Female (-161)</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="goal-weight">Weight (kg)</label>
              <input
                id="goal-weight"
                className="input tabular"
                type="number"
                min="1"
                step="0.1"
                value={form.profile.weight_kg}
                onChange={(e) => updateProfile("weight_kg", e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="goal-height">Height (cm)</label>
              <input
                id="goal-height"
                className="input tabular"
                type="number"
                min="1"
                step="0.1"
                value={form.profile.height_cm}
                onChange={(e) => updateProfile("height_cm", e.target.value)}
              />
            </div>

            <div className="field field--full">
              <label htmlFor="goal-activity">Activity level</label>
              <div className="select-shell">
                <select
                  id="goal-activity"
                  value={form.profile.activity_level}
                  onChange={(e) => updateProfile("activity_level", e.target.value)}
                >
                  {Object.keys(ACTIVITY_MULTIPLIERS).map((key) => (
                    <option key={key} value={key}>
                      {ACTIVITY_LABELS[key] || key}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field field--full mb-0">
              <label htmlFor="goal-delta">Daily goal delta (kcal vs TDEE)</label>
              <input
                id="goal-delta"
                className="input tabular"
                type="number"
                step="50"
                value={form.profile.goal_delta_kcal}
                onChange={(e) => updateProfile("goal_delta_kcal", e.target.value)}
              />
              <div className="preset-pills mt-2 mb-0">
                {DELTA_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    className={`choice-pill tabular ${
                      Number(form.profile.goal_delta_kcal) === preset.value
                        ? "choice-pill--active"
                        : ""
                    }`}
                    onClick={() => updateProfile("goal_delta_kcal", String(preset.value))}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Non-destructive Suggested Preview */}
        <div className="card" style={{ background: "var(--surface-hero)", borderColor: "var(--border-hero)" }}>
          <div className="row-between" style={{ marginBottom: 8 }}>
            <h2 className="card__title mb-0">Suggested Preview</h2>
            {preview.valid && preview.floor_applied && (
              <span className="pill pill--amber">
                {MIN_SAFE_CALORIES} kcal floor applied
              </span>
            )}
          </div>

          {!preview.valid ? (
            <p className="field-hint mb-0">
              Enter valid positive age, weight, and height to compute BMR, TDEE, and suggested macros.
            </p>
          ) : (
            <>
              <div className="macro-chips tabular" style={{ marginTop: 0, marginBottom: 10 }}>
                <span className="macro-chip">
                  BMR:<strong>{formatNumber(Math.round(preview.bmr))} kcal</strong>
                </span>
                <span className="macro-chip">
                  TDEE:<strong>{formatNumber(preview.tdee)} kcal</strong>
                </span>
                {preview.floor_applied && (
                  <span className="macro-chip">
                    Raw:<strong>{formatNumber(preview.raw_target_calories)} kcal</strong>
                  </span>
                )}
              </div>

              <div className="kpi-grid tabular mb-0">
                <div className="kpi-card">
                  <div className="kpi-card__label">Calories</div>
                  <div className="kpi-card__value">{formatNumber(preview.target_calories)}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Protein</div>
                  <div className="kpi-card__value">{preview.target_protein_g}g</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Carbs</div>
                  <div className="kpi-card__value">{preview.target_carbs_g}g</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-card__label">Fat</div>
                  <div className="kpi-card__value">{preview.target_fat_g}g</div>
                </div>
              </div>

              {form.is_manual_override && (
                <div className="mt-3">
                  <p className="field-hint" style={{ marginTop: 0 }}>
                    Manual override is active—editing biometrics updates this preview only and will not overwrite your pinned targets.
                  </p>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={handleApplyCalculated}
                  >
                    Apply Calculated Goals
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Manual Override & Active Targets */}
        <div className="card">
          <label className="toggle-row" htmlFor="manual-override-toggle">
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Manual Override</div>
              <div className="field-hint">
                Pin custom daily targets without auto-recalculation.
              </div>
            </div>
            <input
              id="manual-override-toggle"
              type="checkbox"
              className="switch-input"
              checked={form.is_manual_override}
              onChange={(e) => handleToggleOverride(e.target.checked)}
            />
          </label>

          <h3 className="card__title">Active Daily Targets</h3>
          <div className="form-grid--4">
            <div className="field mb-0">
              <label htmlFor="target-kcal">kcal</label>
              <input
                id="target-kcal"
                className="input tabular"
                type="number"
                min="0"
                step="1"
                disabled={!form.is_manual_override}
                value={
                  form.is_manual_override
                    ? form.active_targets.target_calories
                    : active.target_calories ?? ""
                }
                onChange={(e) => updateManualTarget("target_calories", e.target.value)}
              />
            </div>
            <div className="field mb-0">
              <label htmlFor="target-p">Protein (g)</label>
              <input
                id="target-p"
                className="input tabular"
                type="number"
                min="0"
                step="1"
                disabled={!form.is_manual_override}
                value={
                  form.is_manual_override
                    ? form.active_targets.target_protein_g
                    : active.target_protein_g ?? ""
                }
                onChange={(e) => updateManualTarget("target_protein_g", e.target.value)}
              />
            </div>
            <div className="field mb-0">
              <label htmlFor="target-c">Carbs (g)</label>
              <input
                id="target-c"
                className="input tabular"
                type="number"
                min="0"
                step="1"
                disabled={!form.is_manual_override}
                value={
                  form.is_manual_override
                    ? form.active_targets.target_carbs_g
                    : active.target_carbs_g ?? ""
                }
                onChange={(e) => updateManualTarget("target_carbs_g", e.target.value)}
              />
            </div>
            <div className="field mb-0">
              <label htmlFor="target-f">Fat (g)</label>
              <input
                id="target-f"
                className="input tabular"
                type="number"
                min="0"
                step="1"
                disabled={!form.is_manual_override}
                value={
                  form.is_manual_override
                    ? form.active_targets.target_fat_g
                    : active.target_fat_g ?? ""
                }
                onChange={(e) => updateManualTarget("target_fat_g", e.target.value)}
              />
            </div>
          </div>
        </div>

        {status && (
          <div
            className={`status-banner ${
              status.type === "error"
                ? "status-banner--error"
                : status.type === "success"
                  ? "status-banner--info"
                  : "status-banner--warn"
            }`}
            role="status"
          >
            <span>{status.text}</span>
          </div>
        )}

        <button
          type="submit"
          className="btn btn--primary"
          style={{ width: "100%" }}
          disabled={saving}
        >
          {saving ? "Saving Goals…" : "Save Goals"}
        </button>
      </form>
    </section>
  );
}
