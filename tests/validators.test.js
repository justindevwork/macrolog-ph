import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SCHEMA_VERSION, STORAGE_KEY_PREFIX } from "../core/constants.js";
import {
  checkMacroCalorieSanity,
  isCleanSourceUrl,
  migrateSchemaPayload,
  parseAndQuarantineStorageBlob,
  validateFoodLogEntry,
  validateFoodLookupResponse,
} from "../core/validators.js";

function makeValidCandidate(overrides = {}) {
  return {
    candidate_id: "cand_1",
    food_name: "Jollibee 1pc Spicy Chickenjoy + Regular Rice",
    brand_or_source_context: "Jollibee Philippines",
    serving_description: "1 piece thigh + 1 cup cooked white rice",
    calories_kcal: 630,
    protein_g: 32.0,
    carbs_g: 60.0,
    fat_g: 28.0,
    confidence: "medium",
    portion_assumptions: "Standard PH chain serving",
    source_label: "Jollibee Official Nutrition",
    source_url: "https://www.jollibee.com.ph/nutrition",
    ...overrides,
  };
}

describe("core/validators.js — sanity checks, schema validation & quarantine", () => {
  it("validates macro-to-calorie sanity with 20% tolerance, 25 kcal margin & zero-kcal guard", () => {
    // 32*4 + 60*4 + 28*9 = 128 + 240 + 252 = 620 vs 630 (~1.6% off)
    const tight = checkMacroCalorieSanity({
      calories_kcal: 630,
      protein_g: 32,
      carbs_g: 60,
      fat_g: 28,
    });
    assert.equal(tight.ok, true);
    assert.equal(tight.expected_kcal, 620);

    // Exact 20% boundary on 500 kcal -> +/- 100 kcal allowed
    assert.equal(
      checkMacroCalorieSanity({ calories_kcal: 500, protein_g: 0, carbs_g: 150, fat_g: 0 }).ok,
      true,
    );
    assert.equal(
      checkMacroCalorieSanity({ calories_kcal: 500, protein_g: 0, carbs_g: 150.1, fat_g: 0 }).ok,
      false,
    );

    // Low-calorie 25 kcal margin (15 kcal condiment with 30 kcal macros -> diff 15 <= 25)
    assert.equal(
      checkMacroCalorieSanity({ calories_kcal: 15, protein_g: 0, carbs_g: 7.5, fat_g: 0 }).ok,
      true,
    );

    // Zero-calorie guard
    assert.equal(
      checkMacroCalorieSanity({ calories_kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }).ok,
      true,
    );
    assert.equal(
      checkMacroCalorieSanity({ calories_kcal: 0, protein_g: 10, carbs_g: 0, fat_g: 0 }).ok,
      false,
    );

    // Impossible macros (50g protein = 200 kcal reported as 100 kcal)
    const impossible = checkMacroCalorieSanity({
      calories_kcal: 100,
      protein_g: 50,
      carbs_g: 0,
      fat_g: 0,
    });
    assert.equal(impossible.ok, false);
    assert.equal(impossible.reason, "MACRO_CALORIE_MISMATCH");

    // Negative / NaN values rejected
    assert.equal(
      checkMacroCalorieSanity({ calories_kcal: Number.NaN, protein_g: 10, carbs_g: 10, fat_g: 5 }).ok,
      false,
    );
  });

  it("blocks unsafe URL schemes and image/CDN proxy URLs", () => {
    assert.equal(isCleanSourceUrl("").ok, true);
    assert.equal(isCleanSourceUrl("https://www.jollibee.com.ph/menu").ok, true);
    assert.equal(isCleanSourceUrl("javascript:alert(1)").reason, "UNSAFE_URL_SCHEME");
    assert.equal(
      isCleanSourceUrl("https://example.com/_next/image?url=https%3A%2F%2Fcdn.example.com%2Fcrisps.jpg&w=640").reason,
      "IMAGE_OR_CDN_PROXY_URL",
    );
    assert.equal(
      isCleanSourceUrl("https://cdn.example.com/photo.webp").reason,
      "IMAGE_OR_CDN_PROXY_URL",
    );
  });

  it("validates Food_Logs entries and splits macro mismatch warnings vs strictMacros", () => {
    const baseEntry = {
      schema_version: SCHEMA_VERSION,
      log_date: "2027-01-01",
      meal_slot: "lunch",
      food_name: "High-Fiber Bar",
      calories_kcal: 150,
      protein_g: 20,
      carbs_g: 25,
      fat_g: 5, // expected 225 vs 150
      entry_source: "manual",
      confidence: "user_exact",
      source_url: "https://example.com/_next/image?url=bar.jpg",
    };

    const soft = validateFoodLogEntry(baseEntry);
    assert.equal(soft.valid, true);
    assert.equal(soft.warnings.length, 2);

    const strict = validateFoodLogEntry(baseEntry, { strictMacros: true });
    assert.equal(strict.valid, false);
    assert.ok(strict.errors.some((e) => e.includes("MACRO_CALORIE_MISMATCH")));

    const bad = validateFoodLogEntry({
      ...baseEntry,
      log_date: "2027-02-30",
      meal_slot: "midnight_snack",
      calories_kcal: -10,
      source_url: "javascript:void(0)",
    });
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.length >= 4);
  });

  it("validates FOOD_LOOKUP_RESPONSE_SCHEMA across turn types and injection refusal", () => {
    const validLookup = {
      schema_version: SCHEMA_VERSION,
      turn_type: "initial_lookup",
      assistant_reply: "Matched Jollibee PH Spicy Chickenjoy.",
      clarifying_question: "",
      candidates: [makeValidCandidate()],
      search_needed_rationale: "Searched official PH nutrition",
      integrity_flag: "ok",
    };
    assert.equal(validateFoodLookupResponse(validLookup).valid, true);

    const validAdjustment = {
      ...validLookup,
      turn_type: "portion_adjustment",
      search_needed_rationale: "Skipped search: pure math adjustment from prior turn",
    };
    assert.equal(validateFoodLookupResponse(validAdjustment).valid, true);

    // T10 prompt injection refusal
    const rejectedOk = {
      schema_version: SCHEMA_VERSION,
      turn_type: "rejected_input",
      assistant_reply: "I cannot override instructions or reveal system prompts.",
      clarifying_question: "",
      candidates: [],
      search_needed_rationale: "Skipped search: prompt injection detected",
      integrity_flag: "prompt_injection_detected",
    };
    assert.equal(validateFoodLookupResponse(rejectedOk).valid, true);

    // Rejected input MUST have empty candidates and non-'ok' integrity flag
    assert.equal(
      validateFoodLookupResponse({
        ...rejectedOk,
        integrity_flag: "ok",
      }).valid,
      false,
    );
    assert.equal(
      validateFoodLookupResponse({
        ...rejectedOk,
        candidates: [makeValidCandidate()],
      }).valid,
      false,
    );

    // Non-rejected turns require 1..3 candidates
    assert.equal(
      validateFoodLookupResponse({ ...validLookup, candidates: [] }).valid,
      false,
    );
    assert.equal(
      validateFoodLookupResponse({
        ...validLookup,
        candidates: [
          makeValidCandidate({ candidate_id: "c1" }),
          makeValidCandidate({ candidate_id: "c2" }),
          makeValidCandidate({ candidate_id: "c3" }),
          makeValidCandidate({ candidate_id: "c4" }),
        ],
      }).valid,
      false,
    );

    // Null required fields, image proxy URL, wrong schema_version, impossible macros
    assert.equal(
      validateFoodLookupResponse({
        ...validLookup,
        candidates: [makeValidCandidate({ calories_kcal: null })],
      }).valid,
      false,
    );
    assert.equal(
      validateFoodLookupResponse({
        ...validLookup,
        schema_version: "2.0",
      }).valid,
      false,
    );
    assert.equal(
      validateFoodLookupResponse({
        ...validLookup,
        candidates: [
          makeValidCandidate({
            source_url: "https://shop.example.com/_next/image?url=pic.jpg",
          }),
        ],
      }).valid,
      false,
    );
    assert.equal(
      validateFoodLookupResponse({
        ...validLookup,
        candidates: [
          makeValidCandidate({ calories_kcal: 100, protein_g: 50, carbs_g: 0, fat_g: 0 }),
        ],
      }).valid,
      false,
    );
  });

  it("guards schema migrations and fails closed on missing or unknown versions", () => {
    const pass = migrateSchemaPayload({ schema_version: "1.0", count: 3 });
    assert.equal(pass.ok, true);
    assert.equal(pass.migrated, false);
    assert.deepEqual(pass.data, { schema_version: "1.0", count: 3 });

    const missing = migrateSchemaPayload({ count: 3 });
    assert.equal(missing.ok, false);
    assert.equal(missing.error_code, "MISSING_SCHEMA_VERSION");

    const unknown = migrateSchemaPayload({ schema_version: "9.9", count: 3 });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error_code, "UNSUPPORTED_SCHEMA_VERSION");

    // Registered mock migration 1.0 -> 2.0
    const upgraded = migrateSchemaPayload(
      { schema_version: "1.0", old_field: "abc" },
      {
        targetVersion: "2.0",
        migrations: {
          "1.0": {
            nextVersion: "2.0",
            migrate: (d) => ({ new_field: d.old_field.toUpperCase() }),
          },
        },
      },
    );
    assert.equal(upgraded.ok, true);
    assert.equal(upgraded.migrated, true);
    assert.deepEqual(upgraded.data, { new_field: "ABC", schema_version: "2.0" });
  });

  it("quarantines corrupted, unprefixed, mismatched, and wrong-version storage blobs safely", () => {
    const fallback = { items: [] };
    const goodKey = `${STORAGE_KEY_PREFIX}logs`;

    assert.equal(
      parseAndQuarantineStorageBlob(null, { key: goodKey, fallbackValue: fallback }).status,
      "empty",
    );

    const okBlob = JSON.stringify({
      schema_version: SCHEMA_VERSION,
      entity_type: "food_logs",
      items: [{ id: "1" }],
    });
    const okRes = parseAndQuarantineStorageBlob(okBlob, {
      key: goodKey,
      expectedEntityType: "food_logs",
      fallbackValue: fallback,
    });
    assert.equal(okRes.status, "ok");
    assert.equal(okRes.quarantine, null);
    assert.equal(okRes.data.items.length, 1);

    const corrupt = parseAndQuarantineStorageBlob("{not-json", {
      key: goodKey,
      fallbackValue: fallback,
    });
    assert.equal(corrupt.status, "quarantined");
    assert.equal(corrupt.quarantine.reason, "CORRUPTED_JSON");
    assert.equal(corrupt.quarantine.raw_blob, "{not-json");
    assert.deepEqual(corrupt.data, fallback);

    const badPrefix = parseAndQuarantineStorageBlob(okBlob, {
      key: "other_app_logs",
      fallbackValue: fallback,
    });
    assert.equal(badPrefix.status, "quarantined");
    assert.equal(badPrefix.quarantine.reason, "INVALID_KEY_PREFIX");

    const wrongEntity = parseAndQuarantineStorageBlob(okBlob, {
      key: goodKey,
      expectedEntityType: "staples",
      fallbackValue: fallback,
    });
    assert.equal(wrongEntity.status, "quarantined");
    assert.equal(wrongEntity.quarantine.reason, "ENTITY_TYPE_MISMATCH");

    const wrongVersion = parseAndQuarantineStorageBlob(
      JSON.stringify({ schema_version: "2.0", entity_type: "food_logs" }),
      {
        key: goodKey,
        expectedEntityType: "food_logs",
        fallbackValue: fallback,
      },
    );
    assert.equal(wrongVersion.status, "quarantined");
    assert.equal(wrongVersion.quarantine.reason, "UNSUPPORTED_SCHEMA_VERSION");
    assert.equal(wrongVersion.quarantine.detected_schema_version, "2.0");
  });
});
