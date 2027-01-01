/**
 * MacroLog PH — Single source of truth for v1.0 domain constants.
 * Pure, zero-IO module safe for Node tests, browser PWA, and Apps Script parity.
 */

export const SCHEMA_VERSION = "1.0";
export const TIMEZONE = "Asia/Manila";
export const MANILA_UTC_OFFSET_MINUTES = 480;
export const STORAGE_KEY_PREFIX = "macrolog_ph_v1_";

export const MEAL_SLOTS = Object.freeze([
  Object.freeze({ id: "brunch_breakfast", label: "Breakfast / Brunch" }),
  Object.freeze({ id: "lunch", label: "Lunch" }),
  Object.freeze({ id: "dinner", label: "Dinner" }),
  Object.freeze({ id: "snacks", label: "Snacks" }),
]);

export const MEAL_SLOT_IDS = Object.freeze(MEAL_SLOTS.map((slot) => slot.id));

export const ENTRY_SOURCES = Object.freeze([
  "ai_grounded",
  "staple",
  "manual",
]);

export const AI_CONFIDENCE_LEVELS = Object.freeze([
  "high",
  "medium",
  "low",
]);

export const ENTRY_CONFIDENCE_LEVELS = Object.freeze([
  "high",
  "medium",
  "low",
  "user_exact",
]);

export const FOOD_LOOKUP_TURN_TYPES = Object.freeze([
  "initial_lookup",
  "portion_adjustment",
  "clarification_needed",
  "rejected_input",
]);

export const FOOD_LOOKUP_INTEGRITY_FLAGS = Object.freeze([
  "ok",
  "prompt_injection_detected",
  "off_topic",
  "insufficient_data",
]);

export const ACTIVITY_MULTIPLIERS = Object.freeze({
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
});

export const MIN_SAFE_CALORIES = 1200;

export const MACRO_KCAL_PER_GRAM = Object.freeze({
  protein: 4,
  carbs: 4,
  fat: 9,
});

export const MACRO_SANITY_TOLERANCE = 0.20;
export const MACRO_SANITY_MIN_KCAL_MARGIN = 25;
export const MACRO_SANITY_ZERO_KCAL_MAX_DRIFT = 15;

export const DEFAULT_MODEL_ID = "gemini-3.5-flash-lite";

export const MODEL_PRICING_USD_PER_1M = Object.freeze({
  "gemini-3.5-flash-lite": Object.freeze({
    input: 0.30,
    output: 2.50,
  }),
});
