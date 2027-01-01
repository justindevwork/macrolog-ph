/**
 * MacroLog PH — Deterministic Mifflin-St Jeor BMR/TDEE/Macro calculator
 * with 1200 kcal safety floor, bidirectional empty/zero handling,
 * and manual override isolation.
 * Pure, zero-IO module.
 */

import {
  ACTIVITY_MULTIPLIERS,
  MACRO_KCAL_PER_GRAM,
  MIN_SAFE_CALORIES,
} from "./constants.js";

const VALID_SEX_VALUES = Object.freeze(["male", "female"]);
const TARGET_KEYS = Object.freeze([
  "target_calories",
  "target_protein_g",
  "target_carbs_g",
  "target_fat_g",
]);

/**
 * Parses a numeric input while distinguishing empty/missing (null) from invalid text (NaN).
 * @param {unknown} value
 * @returns {number | null}
 */
function parseFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === "boolean") {
    return null;
  }
  if (typeof value === "string") {
    if (value.trim() === "") {
      return null;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : Number.NaN;
  }
  return Number.NaN;
}

function emptySuggestedPreview(errors = []) {
  return {
    valid: false,
    errors,
    bmr: null,
    tdee: null,
    raw_target_calories: null,
    floor_applied: false,
    target_calories: null,
    target_protein_g: null,
    target_carbs_g: null,
    target_fat_g: null,
  };
}

/**
 * Computes Mifflin-St Jeor Basal Metabolic Rate.
 * Formula: (10 * weight_kg) + (6.25 * height_cm) - (5 * age) + (sex === "male" ? 5 : -161)
 * @param {{ weight_kg?: unknown, height_cm?: unknown, age?: unknown, sex?: unknown }} params
 * @returns {number | null}
 */
export function calculateBmr({ weight_kg, height_cm, age, sex } = {}) {
  const weight = parseFiniteNumber(weight_kg);
  const height = parseFiniteNumber(height_cm);
  const years = parseFiniteNumber(age);

  if (
    weight === null || Number.isNaN(weight) || weight <= 0 ||
    height === null || Number.isNaN(height) || height <= 0 ||
    years === null || Number.isNaN(years) || years <= 0 ||
    !VALID_SEX_VALUES.includes(sex)
  ) {
    return null;
  }

  const sexConstant = sex === "male" ? 5 : -161;
  return (10 * weight) + (6.25 * height) - (5 * years) + sexConstant;
}

/**
 * Computes default daily macro targets for a given calorie budget and body weight.
 * - Protein: Math.round(weight_kg * 1.8) capped at <= 45% of target_calories
 * - Fat: Math.round((target_calories * 0.25) / 9)
 * - Carbs: remainder, clamped >= 0
 * @param {{ target_calories?: unknown, weight_kg?: unknown }} params
 * @returns {{ target_protein_g: number, target_carbs_g: number, target_fat_g: number } | null}
 */
export function calculateMacroSplit({ target_calories, weight_kg } = {}) {
  const calories = parseFiniteNumber(target_calories);
  const weight = parseFiniteNumber(weight_kg);

  if (
    calories === null || Number.isNaN(calories) || calories < 0 ||
    weight === null || Number.isNaN(weight) || weight <= 0
  ) {
    return null;
  }

  const maxProteinGrams = Math.floor(
    (calories * 0.45) / MACRO_KCAL_PER_GRAM.protein,
  );
  const target_protein_g = Math.min(Math.round(weight * 1.8), maxProteinGrams);
  const target_fat_g = Math.round(
    (calories * 0.25) / MACRO_KCAL_PER_GRAM.fat,
  );
  const remainingCalories =
    calories -
    (target_protein_g * MACRO_KCAL_PER_GRAM.protein) -
    (target_fat_g * MACRO_KCAL_PER_GRAM.fat);
  const target_carbs_g = Math.max(
    0,
    Math.round(remainingCalories / MACRO_KCAL_PER_GRAM.carbs),
  );

  return {
    target_protein_g,
    target_carbs_g,
    target_fat_g,
  };
}

/**
 * Calculates suggested BMR, TDEE, and daily macro targets with the 1200 kcal safety floor.
 * Empty/zero/negative/non-numeric biometrics return valid: false with null targets (never NaN).
 * @param {object} profile
 */
export function calculateSuggestedGoals(profile = {}) {
  const input = profile && typeof profile === "object" ? profile : {};
  const errors = [];

  const age = parseFiniteNumber(input.age);
  if (age === null || Number.isNaN(age) || age <= 0) {
    errors.push("age must be a positive finite number");
  }

  const weight_kg = parseFiniteNumber(input.weight_kg);
  if (weight_kg === null || Number.isNaN(weight_kg) || weight_kg <= 0) {
    errors.push("weight_kg must be a positive finite number");
  }

  const height_cm = parseFiniteNumber(input.height_cm);
  if (height_cm === null || Number.isNaN(height_cm) || height_cm <= 0) {
    errors.push("height_cm must be a positive finite number");
  }

  const sex = input.sex;
  if (!VALID_SEX_VALUES.includes(sex)) {
    errors.push("sex must be 'male' or 'female'");
  }

  const activity_level = input.activity_level;
  const multiplier = Object.hasOwn(ACTIVITY_MULTIPLIERS, activity_level)
    ? ACTIVITY_MULTIPLIERS[activity_level]
    : null;
  if (multiplier === null) {
    errors.push(
      `activity_level must be one of: ${Object.keys(ACTIVITY_MULTIPLIERS).join(", ")}`,
    );
  }

  const parsedDelta = parseFiniteNumber(input.goal_delta_kcal);
  let goal_delta_kcal = 0;
  if (parsedDelta === null) {
    goal_delta_kcal = 0;
  } else if (Number.isNaN(parsedDelta)) {
    errors.push("goal_delta_kcal must be a finite number when provided");
  } else {
    goal_delta_kcal = parsedDelta;
  }

  if (errors.length > 0) {
    return emptySuggestedPreview(errors);
  }

  const bmr = calculateBmr({ weight_kg, height_cm, age, sex });
  const tdee = Math.round(bmr * multiplier);
  const raw_target_calories = Math.round(tdee + goal_delta_kcal);
  const floor_applied = raw_target_calories < MIN_SAFE_CALORIES;
  const target_calories = Math.max(MIN_SAFE_CALORIES, raw_target_calories);
  const macros = calculateMacroSplit({ target_calories, weight_kg });

  return {
    valid: true,
    errors: [],
    bmr,
    tdee,
    raw_target_calories,
    floor_applied,
    target_calories,
    target_protein_g: macros.target_protein_g,
    target_carbs_g: macros.target_carbs_g,
    target_fat_g: macros.target_fat_g,
  };
}

/**
 * Normalizes manually pinned target fields without imposing the 1200 kcal floor.
 * Blank/null/undefined/negative/NaN become null; finite 0 stays 0.
 * @param {object | null | undefined} targets
 */
export function normalizeManualTargets(targets = {}) {
  const input = targets && typeof targets === "object" ? targets : {};
  const normalized = {};

  for (const key of TARGET_KEYS) {
    const parsed = parseFiniteNumber(input[key]);
    if (parsed === null || Number.isNaN(parsed) || parsed < 0) {
      normalized[key] = null;
    } else {
      normalized[key] = Math.round(parsed);
    }
  }

  return normalized;
}

/**
 * Reconciles goal state whenever profile inputs, override toggle, or manual targets change.
 * Always recomputes suggested_preview; only updates active_targets automatically when
 * is_manual_override is false.
 * @param {{ profile?: object, active_targets?: object | null, is_manual_override?: boolean }} state
 */
export function reconcileGoalState({
  profile = {},
  active_targets = null,
  is_manual_override = false,
} = {}) {
  const manualOverride = Boolean(is_manual_override);
  const suggested_preview = calculateSuggestedGoals(profile);

  const nextActiveTargets = manualOverride
    ? normalizeManualTargets(active_targets)
    : {
        target_calories: suggested_preview.target_calories,
        target_protein_g: suggested_preview.target_protein_g,
        target_carbs_g: suggested_preview.target_carbs_g,
        target_fat_g: suggested_preview.target_fat_g,
      };

  return {
    profile,
    is_manual_override: manualOverride,
    suggested_preview,
    active_targets: nextActiveTargets,
  };
}

/**
 * Applies the current calculated Suggested Preview onto active_targets and disables
 * manual override. Refuses cleanly without mutating active_targets if preview is invalid.
 * @param {{ profile?: object, active_targets?: object | null, is_manual_override?: boolean }} state
 */
export function applySuggestedGoals(state = {}) {
  const suggested_preview = calculateSuggestedGoals(state?.profile);

  if (!suggested_preview.valid) {
    return {
      applied: false,
      errors: suggested_preview.errors,
      state: {
        ...state,
        suggested_preview,
      },
    };
  }

  return {
    applied: true,
    errors: [],
    state: {
      ...state,
      is_manual_override: false,
      suggested_preview,
      active_targets: {
        target_calories: suggested_preview.target_calories,
        target_protein_g: suggested_preview.target_protein_g,
        target_carbs_g: suggested_preview.target_carbs_g,
        target_fat_g: suggested_preview.target_fat_g,
      },
    },
  };
}
