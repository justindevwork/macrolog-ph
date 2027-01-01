/**
 * MacroLog PH — CORS-Safe Google Apps Script doPost API Client
 * Strictly uses:
 *   method: "POST"
 *   redirect: "follow"
 *   headers: { "Content-Type": "text/plain;charset=utf-8" }
 *   body: JSON.stringify({ schema_version: "1.0", token, action, payload })
 * Never uses application/json or custom auth headers.
 */

import { SCHEMA_VERSION } from "../../core/constants.js";
import {
  isCleanSourceUrl,
  validateFoodLookupResponse,
} from "../../core/validators.js";

const DEFAULT_TIMEOUT_MS = 20000;
const AI_TIMEOUT_MS = 45000;

const ERROR_MESSAGES = Object.freeze({
  UNAUTHORIZED: {
    message: "App Secret was rejected by Apps Script. Check your token in Settings.",
    retryable: false,
  },
  HARD_QUOTA_429: {
    message: "Gemini API daily quota or spend cap reached. Try again later or use Manual / Staples.",
    retryable: false,
  },
  TRANSIENT_429: {
    message: "Gemini API is briefly rate-limited. Wait a few seconds and retry.",
    retryable: true,
  },
  TRANSIENT_503: {
    message: "Gemini API is temporarily busy. Retry in a moment.",
    retryable: true,
  },
  TRANSIENT_5XX: {
    message: "Temporary upstream server error. Retry shortly.",
    retryable: true,
  },
  SCHEMA_PARSE_FAIL: {
    message: "The AI response could not be parsed cleanly. Your message is preserved—retry or rephrase.",
    retryable: true,
  },
  LOCK_TIMEOUT: {
    message: "Google Sheets is finishing another write. Please retry.",
    retryable: true,
  },
  MISSING_SHEET_HEADERS: {
    message: "Sheet tab headers are missing or mismatched. Run setupSheets() in Apps Script.",
    retryable: false,
  },
  MISSING_SHEET_TAB: {
    message: "Required Sheet tab not found. Run setupSheets() in Apps Script.",
    retryable: false,
  },
  MISSING_CONFIG: {
    message: "Apps Script Script Properties are incomplete. Check GEMINI_API_KEY, APP_SECRET, and SPREADSHEET_ID.",
    retryable: false,
  },
});

function normalizeApiError(errorCode, serverMessage, details = null) {
  const mapped = ERROR_MESSAGES[errorCode];
  return {
    ok: false,
    error_code: errorCode || "UNKNOWN_ERROR",
    message: mapped?.message || serverMessage || "Request failed. Please retry.",
    retryable: mapped ? mapped.retryable : false,
    details,
  };
}

export function isValidAppsScriptUrl(url) {
  if (typeof url !== "string" || url.trim() === "") {
    return false;
  }
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export async function callAppsScript({
  url,
  token,
  action,
  payload = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
}) {
  if (!isValidAppsScriptUrl(url)) {
    return {
      ok: false,
      error_code: "NOT_CONFIGURED",
      message: "Enter a valid Apps Script Web App URL in Settings.",
      retryable: false,
      details: null,
    };
  }
  if (typeof token !== "string" || token.trim() === "") {
    return {
      ok: false,
      error_code: "NOT_CONFIGURED",
      message: "Enter your App Secret in Settings.",
      retryable: false,
      details: null,
    };
  }
  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      error_code: "FETCH_UNAVAILABLE",
      message: "Fetch API is unavailable in this environment.",
      retryable: false,
      details: null,
    };
  }

  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  const timerId = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    const response = await fetchImpl(url.trim(), {
      method: "POST",
      redirect: "follow",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
      },
      body: JSON.stringify({
        schema_version: SCHEMA_VERSION,
        token: token.trim(),
        action,
        payload,
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });

    const rawText = await response.text();
    const trimmed = rawText.trim();

    if (!trimmed) {
      return {
        ok: false,
        error_code: "EMPTY_RESPONSE",
        message: "Apps Script returned an empty response.",
        retryable: true,
        details: null,
      };
    }

    if (/^<!doctype|^<html/i.test(trimmed)) {
      return {
        ok: false,
        error_code: "INVALID_BACKEND_RESPONSE",
        message:
          "Apps Script returned an HTML page instead of JSON. Confirm Web App access is set to 'Anyone' and redeploy.",
        retryable: false,
        details: null,
      };
    }

    let data;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        error_code: "INVALID_BACKEND_RESPONSE",
        message: "Apps Script response was not valid JSON.",
        retryable: false,
        details: null,
      };
    }

    if (!response.ok || data?.ok === false) {
      return normalizeApiError(
        data?.error_code || `HTTP_${response.status}`,
        data?.message,
        data?.details || null,
      );
    }

    return {
      ok: true,
      data,
    };
  } catch (err) {
    if (err?.name === "AbortError") {
      return {
        ok: false,
        error_code: "TIMEOUT",
        message: "Request timed out. Check your connection and retry.",
        retryable: true,
        details: null,
      };
    }
    return {
      ok: false,
      error_code: "NETWORK_ERROR",
      message: "Could not reach Apps Script. You may be offline or the URL is unreachable.",
      retryable: true,
      details: null,
    };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

export function apiBootstrap(config, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "bootstrap",
    payload: {},
    fetchImpl: options.fetchImpl,
  });
}

export function apiGetDayLogs(config, logDate, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "get_day_logs",
    payload: { log_date: logDate },
    fetchImpl: options.fetchImpl,
  });
}

export function apiGetWeeklyReport(config, weekStartDate, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "get_weekly_report",
    payload: { week_start_date: weekStartDate },
    fetchImpl: options.fetchImpl,
  });
}

export function apiGetMonthSummary(config, year, month, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "get_month_summary",
    payload: { year, month },
    fetchImpl: options.fetchImpl,
  });
}

export async function apiLookupFood(
  config,
  { history = [], user_message, meal_slot },
  options = {},
) {
  const res = await callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "lookup_food",
    payload: { history, user_message, meal_slot },
    timeoutMs: AI_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });

  if (!res.ok) {
    return res;
  }

  const validation = validateFoodLookupResponse(res.data?.result);
  if (!validation.valid) {
    return {
      ok: false,
      error_code: "SCHEMA_PARSE_FAIL",
      message: "AI response failed local schema validation. Your message is preserved—please retry.",
      retryable: true,
      details: { validation_errors: validation.errors },
    };
  }

  const rawSources = Array.isArray(res.data?.grounding_sources)
    ? res.data.grounding_sources
    : [];
  const safeSources = rawSources.filter(
    (src) => src && typeof src.url === "string" && isCleanSourceUrl(src.url).ok && src.url !== "",
  );

  return {
    ok: true,
    data: {
      ...res.data,
      grounding_sources: safeSources,
    },
  };
}

export function apiLogEntry(config, entry, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "log_entry",
    payload: { entry },
    fetchImpl: options.fetchImpl,
  });
}

export function apiUpdateEntry(config, entryId, patch, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "update_entry",
    payload: { entry_id: entryId, patch },
    fetchImpl: options.fetchImpl,
  });
}

export function apiDeleteEntry(config, entryId, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "delete_entry",
    payload: { entry_id: entryId },
    fetchImpl: options.fetchImpl,
  });
}

export function apiRestoreEntry(config, entryId, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "restore_entry",
    payload: { entry_id: entryId },
    fetchImpl: options.fetchImpl,
  });
}

export function apiUpsertStaple(config, staple, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "upsert_staple",
    payload: { staple },
    fetchImpl: options.fetchImpl,
  });
}

export function apiSaveGoals(config, goals, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "save_goals",
    payload: { goals },
    fetchImpl: options.fetchImpl,
  });
}

export function apiExportDebugBundle(config, limit = 20, options = {}) {
  return callAppsScript({
    url: config?.apps_script_url,
    token: config?.app_secret,
    action: "export_debug_bundle",
    payload: { limit },
    fetchImpl: options.fetchImpl,
  });
}
