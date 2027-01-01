/**
 * MacroLog PH — LocalStorage Adapter (macrolog_ph_v1_*)
 * - Strictly prefixes every key with STORAGE_KEY_PREFIX from core/constants.js
 * - Stamps schema_version: "1.0" and entity_type on every persisted blob
 * - Guards QuotaExceededError gracefully on every write
 * - Quarantines corrupted / mismatched / wrong-version blobs with raw JSON export + safe reset
 * - Exports/imports full JSON backups strictly excluding APPS_SCRIPT_URL and APP_SECRET
 * - Scoped cache wipe never touches sibling shared-origin keys
 */

import { SCHEMA_VERSION, STORAGE_KEY_PREFIX } from "../../core/constants.js";
import {
  migrateSchemaPayload,
  parseAndQuarantineStorageBlob,
  validateFoodLogEntry,
} from "../../core/validators.js";
import { isSoftDeleted } from "../../core/weekly.js";

export const STORAGE_KEYS = Object.freeze({
  config: `${STORAGE_KEY_PREFIX}config`,
  logs: `${STORAGE_KEY_PREFIX}logs`,
  staples: `${STORAGE_KEY_PREFIX}staples`,
  goals: `${STORAGE_KEY_PREFIX}goals`,
  quarantine: `${STORAGE_KEY_PREFIX}quarantine`,
});

const MANAGED_ENTITY_TYPES = Object.freeze({
  [STORAGE_KEYS.config]: "config",
  [STORAGE_KEYS.logs]: "logs",
  [STORAGE_KEYS.staples]: "staples",
  [STORAGE_KEYS.goals]: "goals",
  [STORAGE_KEYS.quarantine]: "quarantine",
});

function resolveStorage(storageOverride) {
  if (storageOverride && typeof storageOverride.getItem === "function") {
    return storageOverride;
  }
  if (typeof globalThis !== "undefined" && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return null;
}

function isQuotaExceededError(err) {
  if (!err || typeof err !== "object") {
    return false;
  }
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014
  );
}

function safeWriteEnvelope(key, entityType, data, storageOverride) {
  if (!key.startsWith(STORAGE_KEY_PREFIX)) {
    return {
      ok: false,
      error_code: "INVALID_KEY_PREFIX",
      message: `Storage key must start with ${STORAGE_KEY_PREFIX}.`,
    };
  }
  const store = resolveStorage(storageOverride);
  if (!store) {
    return {
      ok: false,
      error_code: "STORAGE_UNAVAILABLE",
      message: "Browser localStorage is unavailable in this environment.",
    };
  }

  const envelope = {
    schema_version: SCHEMA_VERSION,
    entity_type: entityType,
    updated_at: new Date().toISOString(),
    data,
  };

  try {
    store.setItem(key, JSON.stringify(envelope));
    return { ok: true, error_code: null, message: "", data };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      return {
        ok: false,
        error_code: "QUOTA_EXCEEDED",
        message:
          "Device storage is full. Export a JSON backup and clear old cached data in Settings.",
      };
    }
    return {
      ok: false,
      error_code: "STORAGE_WRITE_FAILED",
      message: err?.message ? String(err.message) : "Failed to save local data.",
    };
  }
}

export function loadQuarantineItems(storageOverride) {
  const store = resolveStorage(storageOverride);
  if (!store) {
    return [];
  }
  const raw = store.getItem(STORAGE_KEYS.quarantine);
  const parsed = parseAndQuarantineStorageBlob(raw, {
    key: STORAGE_KEYS.quarantine,
    expectedPrefix: STORAGE_KEY_PREFIX,
    expectedEntityType: MANAGED_ENTITY_TYPES[STORAGE_KEYS.quarantine],
    fallbackValue: { items: [] },
  });
  if (parsed.status === "ok" && Array.isArray(parsed.data?.data?.items)) {
    return parsed.data.data.items;
  }
  return [];
}

function recordQuarantineItem(quarantineRecord, storageOverride) {
  const store = resolveStorage(storageOverride);
  if (!store || !quarantineRecord) {
    return;
  }
  const existing = loadQuarantineItems(store);
  const alreadySaved = existing.some(
    (item) =>
      item.key === quarantineRecord.key &&
      item.reason === quarantineRecord.reason &&
      item.raw_blob === quarantineRecord.raw_blob,
  );
  if (alreadySaved) {
    return;
  }
  const next = [
    ...existing,
    {
      ...quarantineRecord,
      quarantined_at: new Date().toISOString(),
    },
  ].slice(-20);
  safeWriteEnvelope(STORAGE_KEYS.quarantine, "quarantine", { items: next }, store);
}

function readEnvelope(key, fallbackData, storageOverride) {
  const store = resolveStorage(storageOverride);
  if (!store) {
    return { status: "empty", data: fallbackData, quarantine: null };
  }
  const raw = store.getItem(key);
  const result = parseAndQuarantineStorageBlob(raw, {
    key,
    expectedPrefix: STORAGE_KEY_PREFIX,
    expectedEntityType: MANAGED_ENTITY_TYPES[key] || null,
    fallbackValue: { data: fallbackData },
  });

  if (result.status === "quarantined") {
    recordQuarantineItem(result.quarantine, store);
    return {
      status: "quarantined",
      data: fallbackData,
      quarantine: result.quarantine,
    };
  }
  if (result.status === "empty") {
    return { status: "empty", data: fallbackData, quarantine: null };
  }
  return {
    status: "ok",
    data: result.data?.data ?? fallbackData,
    quarantine: null,
  };
}

export function loadConfig(storageOverride) {
  const fallback = { apps_script_url: "", app_secret: "" };
  const res = readEnvelope(STORAGE_KEYS.config, fallback, storageOverride);
  const url =
    typeof res.data?.apps_script_url === "string"
      ? res.data.apps_script_url.trim()
      : "";
  const secret =
    typeof res.data?.app_secret === "string" ? res.data.app_secret.trim() : "";
  return {
    status: res.status,
    quarantine: res.quarantine,
    data: { apps_script_url: url, app_secret: secret },
  };
}

export function saveConfig({ apps_script_url = "", app_secret = "" }, storageOverride) {
  return safeWriteEnvelope(
    STORAGE_KEYS.config,
    "config",
    {
      apps_script_url: String(apps_script_url).trim(),
      app_secret: String(app_secret).trim(),
    },
    storageOverride,
  );
}

export function loadLogsCache(storageOverride) {
  const fallback = { entries: [], last_synced_mnl: null };
  const res = readEnvelope(STORAGE_KEYS.logs, fallback, storageOverride);
  return {
    status: res.status,
    quarantine: res.quarantine,
    data: {
      entries: Array.isArray(res.data?.entries) ? res.data.entries : [],
      last_synced_mnl:
        typeof res.data?.last_synced_mnl === "string"
          ? res.data.last_synced_mnl
          : null,
    },
  };
}

export function saveLogsCache(
  { entries = [], last_synced_mnl = null },
  storageOverride,
) {
  return safeWriteEnvelope(
    STORAGE_KEYS.logs,
    "logs",
    {
      entries: Array.isArray(entries) ? entries : [],
      last_synced_mnl: last_synced_mnl ?? null,
    },
    storageOverride,
  );
}

export function loadStaplesCache(storageOverride) {
  const fallback = { items: [] };
  const res = readEnvelope(STORAGE_KEYS.staples, fallback, storageOverride);
  return {
    status: res.status,
    quarantine: res.quarantine,
    data: Array.isArray(res.data?.items) ? res.data.items : [],
  };
}

export function saveStaplesCache(items = [], storageOverride) {
  return safeWriteEnvelope(
    STORAGE_KEYS.staples,
    "staples",
    { items: Array.isArray(items) ? items : [] },
    storageOverride,
  );
}

export function loadGoalsCache(storageOverride) {
  const res = readEnvelope(STORAGE_KEYS.goals, null, storageOverride);
  return {
    status: res.status,
    quarantine: res.quarantine,
    data: res.data && typeof res.data === "object" ? res.data : null,
  };
}

export function saveGoalsCache(goals, storageOverride) {
  return safeWriteEnvelope(
    STORAGE_KEYS.goals,
    "goals",
    goals && typeof goals === "object" ? goals : null,
    storageOverride,
  );
}

/**
 * Exports all quarantined raw blobs as JSON so the user can inspect/recover them
 * before resetting affected storage keys.
 */
export function exportQuarantineJson(storageOverride) {
  const items = loadQuarantineItems(storageOverride);
  return JSON.stringify(
    {
      schema_version: SCHEMA_VERSION,
      export_type: "quarantine_recovery",
      exported_at: new Date().toISOString(),
      items,
    },
    null,
    2,
  );
}

/**
 * Clears quarantined records and resets the affected macrolog_ph_v1_* keys safely.
 */
export function clearQuarantineAndReset(keys = [], storageOverride) {
  const store = resolveStorage(storageOverride);
  if (!store) {
    return { ok: false, error_code: "STORAGE_UNAVAILABLE" };
  }
  const targetKeys =
    Array.isArray(keys) && keys.length > 0
      ? keys
      : loadQuarantineItems(store).map((item) => item.key);

  for (const key of targetKeys) {
    if (typeof key === "string" && key.startsWith(STORAGE_KEY_PREFIX)) {
      store.removeItem(key);
    }
  }
  store.removeItem(STORAGE_KEYS.quarantine);
  return { ok: true, reset_keys: [...new Set(targetKeys)] };
}

/**
 * Builds a full JSON backup strictly excluding APPS_SCRIPT_URL and APP_SECRET.
 */
export function exportFullBackup({ goals = null, staples = [], food_logs = [] } = {}) {
  const backup = {
    schema_version: SCHEMA_VERSION,
    export_type: "macrolog_ph_backup",
    exported_at: new Date().toISOString(),
    goals: goals && typeof goals === "object" ? goals : null,
    staples: Array.isArray(staples) ? staples : [],
    food_logs: Array.isArray(food_logs) ? food_logs : [],
  };
  return JSON.stringify(backup, null, 2);
}

/**
 * Parses and validates an imported JSON backup file without mutating storage.
 */
export function parseAndValidateBackup(rawJson) {
  if (typeof rawJson !== "string" || rawJson.trim() === "") {
    return {
      ok: false,
      error_code: "EMPTY_BACKUP",
      message: "Selected backup file is empty.",
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      error_code: "CORRUPTED_JSON",
      message: "Backup file is not valid JSON.",
    };
  }

  const migrated = migrateSchemaPayload(parsed);
  if (!migrated.ok) {
    return {
      ok: false,
      error_code: migrated.error_code,
      message: `Unsupported backup schema version (${migrated.from_version || "missing"}). Expected ${SCHEMA_VERSION}.`,
    };
  }

  const data = migrated.data;
  const rawLogs = Array.isArray(data.food_logs) ? data.food_logs : [];
  const validLogs = [];
  const skippedLogs = [];

  for (const entry of rawLogs) {
    if (isSoftDeleted(entry)) {
      validLogs.push(entry);
      continue;
    }
    const check = validateFoodLogEntry(entry);
    if (check.valid) {
      validLogs.push(entry);
    } else {
      skippedLogs.push({
        entry_id: entry?.entry_id || "unknown",
        errors: check.errors,
      });
    }
  }

  const staples = Array.isArray(data.staples)
    ? data.staples.filter(
        (s) => s && typeof s === "object" && typeof s.food_name === "string" && s.food_name.trim(),
      )
    : [];

  const goals =
    data.goals && typeof data.goals === "object" && !Array.isArray(data.goals)
      ? data.goals
      : null;

  return {
    ok: true,
    schema_version: migrated.to_version,
    goals,
    staples,
    food_logs: validLogs,
    skipped_logs: skippedLogs,
    summary: {
      has_goals: goals !== null,
      staples_count: staples.length,
      logs_count: validLogs.length,
      skipped_count: skippedLogs.length,
    },
  };
}

/**
 * Deletes ONLY keys starting with STORAGE_KEY_PREFIX (never calls localStorage.clear()).
 */
export function wipeLocalCache(storageOverride, { includeConfig = false } = {}) {
  const store = resolveStorage(storageOverride);
  if (!store) {
    return { ok: false, removed_keys: [] };
  }

  const keysToRemove = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (!key || !key.startsWith(STORAGE_KEY_PREFIX)) {
      continue;
    }
    if (!includeConfig && key === STORAGE_KEYS.config) {
      continue;
    }
    keysToRemove.push(key);
  }

  for (const key of keysToRemove) {
    store.removeItem(key);
  }

  return { ok: true, removed_keys: keysToRemove };
}

/**
 * Returns non-secret storage metadata for PII-free debug bundles.
 */
export function getStorageSummary(storageOverride) {
  const logs = loadLogsCache(storageOverride);
  const staples = loadStaplesCache(storageOverride);
  const goals = loadGoalsCache(storageOverride);
  const quarantine = loadQuarantineItems(storageOverride);
  return {
    schema_version: SCHEMA_VERSION,
    key_prefix: STORAGE_KEY_PREFIX,
    cached_logs_count: logs.data.entries.length,
    last_synced_mnl: logs.data.last_synced_mnl,
    cached_staples_count: staples.data.length,
    has_cached_goals: goals.data !== null,
    quarantine_count: quarantine.length,
  };
}

/**
 * Replaces cached entries for a single log_date with authoritative server entries,
 * preserving cached entries on all other dates without duplicates.
 */
export function reconcileDayLogs(existingLogs = [], logDate, serverDayEntries = []) {
  const otherDays = (Array.isArray(existingLogs) ? existingLogs : []).filter(
    (row) => row && row.log_date !== logDate,
  );
  const incoming = Array.isArray(serverDayEntries) ? serverDayEntries : [];
  const seen = new Set(otherDays.map((r) => r.entry_id).filter(Boolean));
  const merged = [...otherDays];
  for (const row of incoming) {
    if (!row || typeof row !== "object") continue;
    if (row.entry_id && seen.has(row.entry_id)) continue;
    if (row.entry_id) seen.add(row.entry_id);
    merged.push(row);
  }
  return merged;
}

/**
 * Returns true if a server weekly report differs from the local cached report
 * on any day's calories or entry count (signaling client cache drift).
 */
export function hasWeeklyReportDrift(localReport, remoteReport) {
  if (!localReport || !remoteReport) return false;
  const localDays = Array.isArray(localReport.days) ? localReport.days : [];
  const remoteDays = Array.isArray(remoteReport.days) ? remoteReport.days : [];
  if (localDays.length !== remoteDays.length) return true;
  for (let i = 0; i < remoteDays.length; i += 1) {
    const l = localDays[i];
    const r = remoteDays[i];
    if (
      !l ||
      l.date !== r.date ||
      l.calories !== r.calories ||
      l.entry_count !== r.entry_count
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Subscribes to cross-tab localStorage updates strictly scoped to STORAGE_KEY_PREFIX.
 */
export function subscribeCrossTabChanges(onChange) {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return () => {};
  }
  const handler = (event) => {
    if (!event?.key || !event.key.startsWith(STORAGE_KEY_PREFIX)) {
      return;
    }
    if (typeof onChange === "function") {
      onChange(event.key);
    }
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}
