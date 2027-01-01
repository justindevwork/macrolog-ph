import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SCHEMA_VERSION, STORAGE_KEY_PREFIX } from "../core/constants.js";
import {
  clearQuarantineAndReset,
  exportFullBackup,
  exportQuarantineJson,
  hasWeeklyReportDrift,
  loadConfig,
  loadGoalsCache,
  loadLogsCache,
  loadQuarantineItems,
  loadStaplesCache,
  parseAndValidateBackup,
  reconcileDayLogs,
  saveConfig,
  saveGoalsCache,
  saveLogsCache,
  saveStaplesCache,
  STORAGE_KEYS,
  wipeLocalCache,
} from "../web/src/storage.js";

function createMemoryStorage({ throwQuota = false } = {}) {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (throwQuota) {
        const err = new Error("Quota exceeded");
        err.name = "QuotaExceededError";
        throw err;
      }
      map.set(String(key), String(value));
    },
    removeItem(key) {
      map.delete(String(key));
    },
    _rawMap: map,
  };
}

describe("web/src/storage.js — prefixing, quarantine, quota & backup hygiene", () => {
  it("prefixes every managed storage key strictly with macrolog_ph_v1_", () => {
    const keys = Object.values(STORAGE_KEYS);
    assert.ok(keys.length >= 5);
    for (const key of keys) {
      assert.ok(
        key.startsWith(STORAGE_KEY_PREFIX),
        `Expected key '${key}' to start with '${STORAGE_KEY_PREFIX}'`,
      );
    }
  });

  it("stamps schema_version: '1.0' and round-trips config, logs, staples, and goals", () => {
    const store = createMemoryStorage();
    assert.equal(
      saveConfig({ apps_script_url: "https://example.com/exec", app_secret: "tok_123" }, store).ok,
      true,
    );
    const rawCfg = JSON.parse(store.getItem(STORAGE_KEYS.config));
    assert.equal(rawCfg.schema_version, SCHEMA_VERSION);
    assert.equal(rawCfg.entity_type, "config");

    assert.deepEqual(loadConfig(store).data, {
      apps_script_url: "https://example.com/exec",
      app_secret: "tok_123",
    });

    const sampleEntry = {
      entry_id: "log_20270101_a1",
      schema_version: SCHEMA_VERSION,
      log_date: "2027-01-01",
      meal_slot: "lunch",
      food_name: "Jollibee 1pc Chickenjoy",
      brand_context: "Jollibee Philippines",
      serving_desc: "1 piece",
      calories_kcal: 320,
      protein_g: 22,
      carbs_g: 12,
      fat_g: 20,
      entry_source: "ai_grounded",
      confidence: "high",
      source_url: "",
      notes: "",
      is_deleted: "FALSE",
    };

    assert.equal(saveLogsCache({ entries: [sampleEntry], last_synced_mnl: "2027-01-01 12:00:00" }, store).ok, true);
    assert.equal(loadLogsCache(store).data.entries.length, 1);

    assert.equal(saveStaplesCache([{ staple_id: "stp_1", food_name: "Whey Shake", use_count: 3 }], store).ok, true);
    assert.equal(loadStaplesCache(store).data[0].staple_id, "stp_1");

    assert.equal(saveGoalsCache({ target_calories: 1900, target_protein_g: 130, target_carbs_g: 180, target_fat_g: 60 }, store).ok, true);
    assert.equal(loadGoalsCache(store).data.target_calories, 1900);
  });

  it("handles QuotaExceededError gracefully without throwing", () => {
    const fullStore = createMemoryStorage({ throwQuota: true });
    const res = saveLogsCache({ entries: [] }, fullStore);
    assert.equal(res.ok, false);
    assert.equal(res.error_code, "QUOTA_EXCEEDED");
    assert.match(res.message, /full/i);
  });

  it("quarantines corrupted, wrong-version, and entity-mismatched blobs with raw export & safe reset", () => {
    const store = createMemoryStorage();
    store.setItem(STORAGE_KEYS.logs, "{corrupt-json");
    store.setItem(
      STORAGE_KEYS.staples,
      JSON.stringify({ schema_version: "9.9", entity_type: "staples", data: { items: [] } }),
    );
    store.setItem(
      STORAGE_KEYS.goals,
      JSON.stringify({ schema_version: SCHEMA_VERSION, entity_type: "wrong_type", data: {} }),
    );

    assert.equal(loadLogsCache(store).status, "quarantined");
    assert.equal(loadStaplesCache(store).status, "quarantined");
    assert.equal(loadGoalsCache(store).status, "quarantined");

    const items = loadQuarantineItems(store);
    assert.equal(items.length, 3);
    assert.ok(items.some((i) => i.reason === "CORRUPTED_JSON" && i.raw_blob === "{corrupt-json"));
    assert.ok(items.some((i) => i.reason === "UNSUPPORTED_SCHEMA_VERSION"));
    assert.ok(items.some((i) => i.reason === "ENTITY_TYPE_MISMATCH"));

    const exported = JSON.parse(exportQuarantineJson(store));
    assert.equal(exported.schema_version, SCHEMA_VERSION);
    assert.equal(exported.items.length, 3);

    const reset = clearQuarantineAndReset(undefined, store);
    assert.equal(reset.ok, true);
    assert.equal(loadQuarantineItems(store).length, 0);
    assert.equal(store.getItem(STORAGE_KEYS.logs), null);
  });

  it("exports full JSON backup strictly without secrets and validates import round-trip", () => {
    const backupText = exportFullBackup({
      goals: {
        target_calories: 1850,
        target_protein_g: 130,
        target_carbs_g: 190,
        target_fat_g: 55,
      },
      staples: [
        { staple_id: "stp_1", food_name: "Boiled Egg", calories_kcal: 70 },
      ],
      food_logs: [
        {
          entry_id: "log_1",
          schema_version: SCHEMA_VERSION,
          log_date: "2027-01-01",
          meal_slot: "brunch_breakfast",
          food_name: "2 Boiled Eggs",
          calories_kcal: 140,
          protein_g: 12,
          carbs_g: 1,
          fat_g: 10,
          entry_source: "manual",
          confidence: "user_exact",
          is_deleted: "FALSE",
        },
        {
          entry_id: "log_bad",
          log_date: "not-a-date",
          meal_slot: "invalid",
          food_name: "",
        },
      ],
    });

    assert.equal(backupText.includes("apps_script_url"), false);
    assert.equal(backupText.includes("app_secret"), false);

    const parsed = parseAndValidateBackup(backupText);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.summary.has_goals, true);
    assert.equal(parsed.summary.staples_count, 1);
    assert.equal(parsed.summary.logs_count, 1);
    assert.equal(parsed.summary.skipped_count, 1);

    const badVer = parseAndValidateBackup(JSON.stringify({ schema_version: "0.1" }));
    assert.equal(badVer.ok, false);
    assert.equal(badVer.error_code, "UNSUPPORTED_SCHEMA_VERSION");
  });

  it("wipes ONLY macrolog_ph_v1_* keys and preserves sibling origin keys", () => {
    const store = createMemoryStorage();
    store.setItem("papertrail_v1_doc", "keep-me");
    store.setItem("plancheck_v1_state", "keep-me-too");
    saveConfig({ apps_script_url: "https://example.com/exec", app_secret: "tok" }, store);
    saveLogsCache({ entries: [{ entry_id: "1" }] }, store);
    saveStaplesCache([{ staple_id: "1" }], store);

    const res = wipeLocalCache(store, { includeConfig: false });
    assert.equal(res.ok, true);
    assert.equal(store.getItem("papertrail_v1_doc"), "keep-me");
    assert.equal(store.getItem("plancheck_v1_state"), "keep-me-too");
    assert.ok(store.getItem(STORAGE_KEYS.config) !== null);
    assert.equal(store.getItem(STORAGE_KEYS.logs), null);
    assert.equal(store.getItem(STORAGE_KEYS.staples), null);
  });

  it("reconciles server day logs cleanly and detects Weekly vs local cache drift", () => {
    const existing = [
      { entry_id: "log_thu", log_date: "2026-12-31", calories_kcal: 150 },
      { entry_id: "log_fri_1", log_date: "2027-01-01", calories_kcal: 386 },
    ];
    const serverFriday = [
      { entry_id: "log_fri_1", log_date: "2027-01-01", calories_kcal: 386 },
      { entry_id: "log_fri_2", log_date: "2027-01-01", calories_kcal: 386 },
    ];
    const merged = reconcileDayLogs(existing, "2027-01-01", serverFriday);
    assert.equal(merged.length, 3);
    assert.equal(merged.filter((r) => r.log_date === "2026-12-31").length, 1);
    assert.equal(merged.filter((r) => r.log_date === "2027-01-01").length, 2);

    const localReport = {
      days: [{ date: "2027-01-01", calories: 386, entry_count: 1 }],
    };
    const remoteSame = {
      days: [{ date: "2027-01-01", calories: 386, entry_count: 1 }],
    };
    const remoteDrifted = {
      days: [{ date: "2027-01-01", calories: 1158, entry_count: 3 }],
    };
    assert.equal(hasWeeklyReportDrift(localReport, remoteSame), false);
    assert.equal(hasWeeklyReportDrift(localReport, remoteDrifted), true);
  });
});
