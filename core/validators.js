/**
 * MacroLog PH — Entry validator, macro-to-calorie sanity checker,
 * FOOD_LOOKUP_RESPONSE_SCHEMA validator, schema-version migration guard,
 * and safe storage-blob quarantine helper.
 * Pure, zero-IO module.
 */

import {
  AI_CONFIDENCE_LEVELS,
  ENTRY_CONFIDENCE_LEVELS,
  ENTRY_SOURCES,
  FOOD_LOOKUP_INTEGRITY_FLAGS,
  FOOD_LOOKUP_TURN_TYPES,
  MACRO_KCAL_PER_GRAM,
  MACRO_SANITY_MIN_KCAL_MARGIN,
  MACRO_SANITY_TOLERANCE,
  MACRO_SANITY_ZERO_KCAL_MAX_DRIFT,
  MEAL_SLOT_IDS,
  SCHEMA_VERSION,
  STORAGE_KEY_PREFIX,
} from "./constants.js";
import { isValidDateString } from "./weekly.js";

const IMAGE_EXT_REGEX = /\.(?:jpe?g|png|webp|gif|svg|avif|bmp|ico)$/i;
const MAX_MIGRATION_HOPS = 10;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNonNeg(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Checks whether (4*P + 4*C + 9*F) agrees with reported calories_kcal within tolerance.
 * @param {{ calories_kcal: number, protein_g: number, carbs_g: number, fat_g: number }} macros
 * @param {{ tolerance?: number, minMarginKcal?: number, zeroKcalMaxDrift?: number }} [options]
 */
export function checkMacroCalorieSanity(
  { calories_kcal, protein_g, carbs_g, fat_g } = {},
  {
    tolerance = MACRO_SANITY_TOLERANCE,
    minMarginKcal = MACRO_SANITY_MIN_KCAL_MARGIN,
    zeroKcalMaxDrift = MACRO_SANITY_ZERO_KCAL_MAX_DRIFT,
  } = {},
) {
  if (
    !isFiniteNonNeg(calories_kcal) ||
    !isFiniteNonNeg(protein_g) ||
    !isFiniteNonNeg(carbs_g) ||
    !isFiniteNonNeg(fat_g)
  ) {
    return {
      ok: false,
      expected_kcal: null,
      reported_kcal: calories_kcal ?? null,
      diff_kcal: null,
      diff_pct: null,
      reason: "INVALID_NUMERIC_VALUES",
    };
  }

  const expected_kcal =
    Math.round(
      (
        (protein_g * MACRO_KCAL_PER_GRAM.protein) +
        (carbs_g * MACRO_KCAL_PER_GRAM.carbs) +
        (fat_g * MACRO_KCAL_PER_GRAM.fat)
      ) * 10,
    ) / 10;
  const diff_kcal = Math.round((expected_kcal - calories_kcal) * 10) / 10;
  const abs_diff = Math.abs(diff_kcal);

  let ok;
  let diff_pct;
  if (calories_kcal === 0) {
    ok = expected_kcal <= zeroKcalMaxDrift;
    diff_pct = expected_kcal === 0 ? 0 : Infinity;
  } else {
    const allowed_diff = Math.max(calories_kcal * tolerance, minMarginKcal);
    ok = abs_diff <= allowed_diff;
    diff_pct = Math.round((abs_diff / calories_kcal) * 10000) / 10000;
  }

  return {
    ok,
    expected_kcal,
    reported_kcal: calories_kcal,
    diff_kcal,
    diff_pct,
    reason: ok ? "OK" : "MACRO_CALORIE_MISMATCH",
  };
}

/**
 * Validates that a source_url is either empty string "" or a clean http(s) webpage URL
 * (rejecting unsafe schemes like javascript: and image/CDN proxy URLs like /_next/image).
 * @param {unknown} url
 */
export function isCleanSourceUrl(url) {
  if (url === "") {
    return { ok: true, is_empty: true, reason: "OK" };
  }
  if (typeof url !== "string") {
    return { ok: false, is_empty: false, reason: "INVALID_URL_TYPE" };
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, is_empty: false, reason: "MALFORMED_URL" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, is_empty: false, reason: "UNSAFE_URL_SCHEME" };
  }

  const pathname = parsed.pathname.toLowerCase();
  if (pathname.includes("/_next/image") || IMAGE_EXT_REGEX.test(pathname)) {
    return { ok: false, is_empty: false, reason: "IMAGE_OR_CDN_PROXY_URL" };
  }

  const nestedUrl = parsed.searchParams.get("url");
  if (nestedUrl) {
    const nestedLower = nestedUrl.toLowerCase().split("?")[0];
    if (IMAGE_EXT_REGEX.test(nestedLower)) {
      return { ok: false, is_empty: false, reason: "IMAGE_OR_CDN_PROXY_URL" };
    }
  }

  return { ok: true, is_empty: false, reason: "OK" };
}

/**
 * Validates a Food_Logs entry. Macro drift emits a non-blocking warning unless strictMacros is true.
 * @param {object} entry
 * @param {{ strictMacros?: boolean, tolerance?: number }} [options]
 */
export function validateFoodLogEntry(
  entry,
  { strictMacros = false, tolerance = MACRO_SANITY_TOLERANCE } = {},
) {
  const errors = [];
  const warnings = [];

  if (!isPlainObject(entry)) {
    return {
      valid: false,
      errors: ["Entry must be a plain object"],
      warnings: [],
      macro_sanity: null,
    };
  }

  if (entry.schema_version !== undefined && entry.schema_version !== SCHEMA_VERSION) {
    errors.push(
      `SCHEMA_VERSION_MISMATCH: expected '${SCHEMA_VERSION}', got '${String(entry.schema_version)}'`,
    );
  }

  if (!isNonEmptyString(entry.food_name)) {
    errors.push("food_name must be a non-empty string");
  }

  if (!isValidDateString(entry.log_date)) {
    errors.push("log_date must be a valid YYYY-MM-DD calendar date");
  }

  if (!MEAL_SLOT_IDS.includes(entry.meal_slot)) {
    errors.push(`meal_slot must be one of: ${MEAL_SLOT_IDS.join(", ")}`);
  }

  for (const field of ["calories_kcal", "protein_g", "carbs_g", "fat_g"]) {
    if (!isFiniteNonNeg(entry[field])) {
      errors.push(`${field} must be a finite non-negative number`);
    }
  }

  if (!ENTRY_SOURCES.includes(entry.entry_source)) {
    errors.push(`entry_source must be one of: ${ENTRY_SOURCES.join(", ")}`);
  }

  if (!ENTRY_CONFIDENCE_LEVELS.includes(entry.confidence)) {
    errors.push(`confidence must be one of: ${ENTRY_CONFIDENCE_LEVELS.join(", ")}`);
  }

  if (entry.source_url !== undefined) {
    const urlCheck = isCleanSourceUrl(entry.source_url);
    if (!urlCheck.ok) {
      if (urlCheck.reason === "IMAGE_OR_CDN_PROXY_URL") {
        warnings.push(`source_url flagged (${urlCheck.reason}): ${entry.source_url}`);
      } else {
        errors.push(`source_url invalid (${urlCheck.reason})`);
      }
    }
  }

  const macro_sanity = checkMacroCalorieSanity(
    {
      calories_kcal: entry.calories_kcal,
      protein_g: entry.protein_g,
      carbs_g: entry.carbs_g,
      fat_g: entry.fat_g,
    },
    { tolerance },
  );

  if (macro_sanity.reason === "MACRO_CALORIE_MISMATCH") {
    const msg =
      `MACRO_CALORIE_MISMATCH: expected ${macro_sanity.expected_kcal} kcal from macros vs reported ${macro_sanity.reported_kcal} kcal`;
    if (strictMacros) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    macro_sanity,
  };
}

const CANDIDATE_STRING_FIELDS = Object.freeze([
  "candidate_id",
  "food_name",
  "brand_or_source_context",
  "serving_description",
  "portion_assumptions",
  "source_label",
  "source_url",
]);

const CANDIDATE_NON_EMPTY_FIELDS = Object.freeze([
  "candidate_id",
  "food_name",
  "serving_description",
]);

/**
 * Validates an AI response against shared/FOOD_LOOKUP_RESPONSE_SCHEMA.json
 * plus strict non-null, URL-hygiene, integrity-flag, and macro-sanity invariants.
 * @param {object} response
 * @param {{ tolerance?: number }} [options]
 */
export function validateFoodLookupResponse(
  response,
  { tolerance = MACRO_SANITY_TOLERANCE } = {},
) {
  const errors = [];

  if (!isPlainObject(response)) {
    return { valid: false, errors: ["Response must be a plain object"] };
  }

  if (typeof response.schema_version !== "string") {
    errors.push("schema_version must be a string");
  } else if (response.schema_version !== SCHEMA_VERSION) {
    errors.push(
      `schema_version must equal '${SCHEMA_VERSION}', got '${response.schema_version}'`,
    );
  }

  if (
    typeof response.turn_type !== "string" ||
    !FOOD_LOOKUP_TURN_TYPES.includes(response.turn_type)
  ) {
    errors.push(`turn_type must be one of: ${FOOD_LOOKUP_TURN_TYPES.join(", ")}`);
  }

  if (!isNonEmptyString(response.assistant_reply)) {
    errors.push("assistant_reply must be a non-empty string");
  }

  if (typeof response.clarifying_question !== "string") {
    errors.push("clarifying_question must be a string");
  }

  if (typeof response.search_needed_rationale !== "string") {
    errors.push("search_needed_rationale must be a string");
  }

  if (
    typeof response.integrity_flag !== "string" ||
    response.integrity_flag.trim() === "" ||
    !FOOD_LOOKUP_INTEGRITY_FLAGS.includes(response.integrity_flag)
  ) {
    errors.push(
      `integrity_flag must be a non-empty string in: ${FOOD_LOOKUP_INTEGRITY_FLAGS.join(", ")}`,
    );
  }

  if (!Array.isArray(response.candidates)) {
    errors.push("candidates must be an array");
    return { valid: false, errors };
  }

  // Cross-field invariants
  if (response.turn_type === "rejected_input") {
    if (response.candidates.length !== 0) {
      errors.push("rejected_input must return an empty candidates array");
    }
    if (response.integrity_flag === "ok") {
      errors.push("rejected_input must not have integrity_flag 'ok'");
    }
  } else if (FOOD_LOOKUP_TURN_TYPES.includes(response.turn_type)) {
    if (response.candidates.length < 1 || response.candidates.length > 3) {
      errors.push(
        `candidates must contain 1 to 3 items for turn_type '${response.turn_type}', got ${response.candidates.length}`,
      );
    }
  }

  response.candidates.forEach((candidate, idx) => {
    const prefix = `candidates[${idx}]`;
    if (!isPlainObject(candidate)) {
      errors.push(`${prefix} must be a plain object`);
      return;
    }

    for (const field of CANDIDATE_STRING_FIELDS) {
      if (typeof candidate[field] !== "string") {
        errors.push(`${prefix}.${field} must be a string`);
      } else if (
        CANDIDATE_NON_EMPTY_FIELDS.includes(field) &&
        candidate[field].trim() === ""
      ) {
        errors.push(`${prefix}.${field} must be a non-empty string`);
      }
    }

    if (
      typeof candidate.calories_kcal !== "number" ||
      !Number.isInteger(candidate.calories_kcal) ||
      candidate.calories_kcal < 0
    ) {
      errors.push(`${prefix}.calories_kcal must be a non-negative integer`);
    }

    for (const field of ["protein_g", "carbs_g", "fat_g"]) {
      if (!isFiniteNonNeg(candidate[field])) {
        errors.push(`${prefix}.${field} must be a finite non-negative number`);
      }
    }

    if (
      typeof candidate.confidence !== "string" ||
      !AI_CONFIDENCE_LEVELS.includes(candidate.confidence)
    ) {
      errors.push(
        `${prefix}.confidence must be one of: ${AI_CONFIDENCE_LEVELS.join(", ")}`,
      );
    }

    if (typeof candidate.source_url === "string") {
      const urlCheck = isCleanSourceUrl(candidate.source_url);
      if (!urlCheck.ok) {
        errors.push(`${prefix}.source_url invalid (${urlCheck.reason})`);
      }
    }

    const sanity = checkMacroCalorieSanity(
      {
        calories_kcal: candidate.calories_kcal,
        protein_g: candidate.protein_g,
        carbs_g: candidate.carbs_g,
        fat_g: candidate.fat_g,
      },
      { tolerance },
    );

    if (sanity.reason === "MACRO_CALORIE_MISMATCH") {
      errors.push(
        `${prefix} MACRO_CALORIE_MISMATCH: expected ${sanity.expected_kcal} kcal from macros vs reported ${sanity.reported_kcal} kcal`,
      );
    }
  });

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Schema-version migration guard. Passes matching versions verbatim, supports
 * deterministic registered step migrations, and fails closed on missing or unknown versions.
 * @param {object} payload
 * @param {{ migrations?: Record<string, { nextVersion: string, migrate: (data: object) => object }>, targetVersion?: string }} [options]
 */
export function migrateSchemaPayload(
  payload,
  { migrations = {}, targetVersion = SCHEMA_VERSION } = {},
) {
  if (!isPlainObject(payload)) {
    return {
      ok: false,
      migrated: false,
      error_code: "INVALID_PAYLOAD",
      from_version: null,
      to_version: targetVersion,
      data: null,
    };
  }

  const from_version = payload.schema_version;
  if (typeof from_version !== "string" || from_version.trim() === "") {
    return {
      ok: false,
      migrated: false,
      error_code: "MISSING_SCHEMA_VERSION",
      from_version: null,
      to_version: targetVersion,
      data: null,
    };
  }

  if (from_version === targetVersion) {
    return {
      ok: true,
      migrated: false,
      error_code: null,
      from_version,
      to_version: targetVersion,
      data: { ...payload },
    };
  }

  let currentVersion = from_version;
  let currentData = { ...payload };
  const visited = new Set([currentVersion]);

  for (let hop = 0; hop < MAX_MIGRATION_HOPS; hop += 1) {
    const step = Object.hasOwn(migrations, currentVersion)
      ? migrations[currentVersion]
      : null;

    if (!step || typeof step.migrate !== "function" || !isNonEmptyString(step.nextVersion)) {
      return {
        ok: false,
        migrated: false,
        error_code: "UNSUPPORTED_SCHEMA_VERSION",
        from_version,
        to_version: targetVersion,
        data: null,
      };
    }

    if (visited.has(step.nextVersion)) {
      return {
        ok: false,
        migrated: false,
        error_code: "MIGRATION_CYCLE_DETECTED",
        from_version,
        to_version: targetVersion,
        data: null,
      };
    }

    let nextData;
    try {
      nextData = step.migrate(currentData);
    } catch {
      return {
        ok: false,
        migrated: false,
        error_code: "MIGRATION_FAILED",
        from_version,
        to_version: targetVersion,
        data: null,
      };
    }

    if (!isPlainObject(nextData)) {
      return {
        ok: false,
        migrated: false,
        error_code: "MIGRATION_FAILED",
        from_version,
        to_version: targetVersion,
        data: null,
      };
    }

    currentVersion = step.nextVersion;
    currentData = { ...nextData, schema_version: currentVersion };
    visited.add(currentVersion);

    if (currentVersion === targetVersion) {
      return {
        ok: true,
        migrated: true,
        error_code: null,
        from_version,
        to_version: targetVersion,
        data: currentData,
      };
    }
  }

  return {
    ok: false,
    migrated: false,
    error_code: "UNSUPPORTED_SCHEMA_VERSION",
    from_version,
    to_version: targetVersion,
    data: null,
  };
}

/**
 * Pure zero-IO storage-blob quarantine helper.
 * Validates key prefix, JSON integrity, optional entity_type, and schema_version.
 * Never throws; returns fallbackValue + raw quarantine record on failure.
 * @param {string | null | undefined} rawBlob
 * @param {{ key?: string, expectedPrefix?: string, expectedEntityType?: string | null, fallbackValue?: unknown, migrations?: object, targetVersion?: string }} [options]
 */
export function parseAndQuarantineStorageBlob(
  rawBlob,
  {
    key = "",
    expectedPrefix = STORAGE_KEY_PREFIX,
    expectedEntityType = null,
    fallbackValue = null,
    migrations = {},
    targetVersion = SCHEMA_VERSION,
  } = {},
) {
  if (key && !key.startsWith(expectedPrefix)) {
    return {
      status: "quarantined",
      data: fallbackValue,
      migrated: false,
      quarantine: {
        key,
        reason: "INVALID_KEY_PREFIX",
        raw_blob: rawBlob === null || rawBlob === undefined ? "" : String(rawBlob),
        detected_schema_version: null,
      },
    };
  }

  if (rawBlob === null || rawBlob === undefined || rawBlob === "") {
    return {
      status: "empty",
      data: fallbackValue,
      migrated: false,
      quarantine: null,
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBlob);
  } catch {
    return {
      status: "quarantined",
      data: fallbackValue,
      migrated: false,
      quarantine: {
        key,
        reason: "CORRUPTED_JSON",
        raw_blob: String(rawBlob),
        detected_schema_version: null,
      },
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      status: "quarantined",
      data: fallbackValue,
      migrated: false,
      quarantine: {
        key,
        reason: "CORRUPTED_JSON",
        raw_blob: String(rawBlob),
        detected_schema_version: null,
      },
    };
  }

  if (expectedEntityType !== null && parsed.entity_type !== expectedEntityType) {
    return {
      status: "quarantined",
      data: fallbackValue,
      migrated: false,
      quarantine: {
        key,
        reason: "ENTITY_TYPE_MISMATCH",
        raw_blob: String(rawBlob),
        detected_schema_version:
          typeof parsed.schema_version === "string" ? parsed.schema_version : null,
      },
    };
  }

  const migrationResult = migrateSchemaPayload(parsed, {
    migrations,
    targetVersion,
  });

  if (!migrationResult.ok) {
    return {
      status: "quarantined",
      data: fallbackValue,
      migrated: false,
      quarantine: {
        key,
        reason: migrationResult.error_code,
        raw_blob: String(rawBlob),
        detected_schema_version: migrationResult.from_version,
      },
    };
  }

  return {
    status: "ok",
    data: migrationResult.data,
    migrated: migrationResult.migrated,
    quarantine: null,
  };
}
