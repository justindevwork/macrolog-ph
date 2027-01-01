/**
 * MacroLog PH — Apps Script Configuration Manifest & Shared Constants
 * Standard Google Apps Script V8 syntax (no ES import/export).
 * Keep synced with core/constants.js (enforced by tests/apps-script-contract.test.js).
 */

var SCHEMA_VERSION = "1.0";
var TIMEZONE = "Asia/Manila";
var DEFAULT_MODEL_ID = "gemini-3.5-flash-lite";
var DEFAULT_GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

var MODEL_PRICING_USD_PER_1M = Object.freeze({
  "gemini-3.5-flash-lite": Object.freeze({
    input: 0.30,
    output: 2.50,
  }),
});

var MEAL_SLOT_IDS = Object.freeze([
  "brunch_breakfast",
  "lunch",
  "dinner",
  "snacks",
]);

var ENTRY_SOURCES = Object.freeze([
  "ai_grounded",
  "staple",
  "manual",
]);

var AI_CONFIDENCE_LEVELS = Object.freeze([
  "high",
  "medium",
  "low",
]);

var ENTRY_CONFIDENCE_LEVELS = Object.freeze([
  "high",
  "medium",
  "low",
  "user_exact",
]);

var FOOD_LOOKUP_TURN_TYPES = Object.freeze([
  "initial_lookup",
  "portion_adjustment",
  "clarification_needed",
  "rejected_input",
]);

var FOOD_LOOKUP_INTEGRITY_FLAGS = Object.freeze([
  "ok",
  "prompt_injection_detected",
  "off_topic",
  "insufficient_data",
]);

var ACTIVITY_LEVEL_IDS = Object.freeze([
  "sedentary",
  "light",
  "moderate",
  "active",
]);

var SEX_VALUES = Object.freeze(["male", "female"]);

var MACRO_SANITY_TOLERANCE = 0.20;
var MACRO_SANITY_MIN_KCAL_MARGIN = 25;
var MACRO_SANITY_ZERO_KCAL_MAX_DRIFT = 15;

var MAX_USER_MESSAGE_CHARS = 500;
var MAX_HISTORY_TURNS = 10;
var MAX_HISTORY_TURN_CHARS = 1000;

var GRID_ROLLOVER_THRESHOLD = 20;
var GRID_ROLLOVER_CHUNK = 500;
var SCRIPT_LOCK_TIMEOUT_MS = 15000;

/**
 * Single source of truth for required and optional Script Properties.
 */
var CONFIG_MANIFEST = Object.freeze([
  Object.freeze({
    key: "GEMINI_API_KEY",
    required: true,
    secret: true,
    description: "Google AI Studio API key for Gemini requests",
  }),
  Object.freeze({
    key: "APP_SECRET",
    required: true,
    secret: true,
    description: "Shared client auth token checked inside doPost body",
  }),
  Object.freeze({
    key: "SPREADSHEET_ID",
    required: true,
    secret: false,
    description: "Target Google Sheets database ID",
  }),
  Object.freeze({
    key: "GEMINI_MODEL_ID",
    required: false,
    secret: false,
    defaultValue: DEFAULT_MODEL_ID,
    description: "Active Gemini model ID (falls back to DEFAULT_MODEL_ID)",
  }),
  Object.freeze({
    key: "GEMINI_API_BASE_URL",
    required: false,
    secret: false,
    defaultValue: DEFAULT_GEMINI_API_BASE_URL,
    description: "Gemini REST API base URL",
  }),
]);

/**
 * Creates a structured application error with stable error code.
 */
function makeAppError(code, message, details) {
  var err = new Error(message);
  err.code = code;
  err.details = details || null;
  err.isAppError = true;
  return err;
}

/**
 * Loads runtime config from Script Properties driven by CONFIG_MANIFEST.
 * Lists all missing required keys in a single MISSING_CONFIG error.
 */
function getRuntimeConfig(options) {
  var opts = options && typeof options === "object" ? options : {};
  var props = PropertiesService.getScriptProperties().getProperties() || {};

  var requiredKeys = Array.isArray(opts.requiredKeys)
    ? opts.requiredKeys
    : CONFIG_MANIFEST.filter(function (item) {
        return item.required;
      }).map(function (item) {
        return item.key;
      });

  var missingKeys = [];
  for (var i = 0; i < requiredKeys.length; i += 1) {
    var key = requiredKeys[i];
    var raw = props[key];
    if (typeof raw !== "string" || raw.trim() === "") {
      missingKeys.push(key);
    }
  }

  if (missingKeys.length > 0) {
    throw makeAppError(
      "MISSING_CONFIG",
      "Missing required Script Properties: " + missingKeys.join(", "),
      { missing_keys: missingKeys }
    );
  }

  var resolved = {};
  for (var j = 0; j < CONFIG_MANIFEST.length; j += 1) {
    var entry = CONFIG_MANIFEST[j];
    var val = typeof props[entry.key] === "string" ? props[entry.key].trim() : "";
    if (val !== "") {
      resolved[entry.key] = val;
    } else if (Object.prototype.hasOwnProperty.call(entry, "defaultValue")) {
      resolved[entry.key] = entry.defaultValue;
    } else {
      resolved[entry.key] = "";
    }
  }

  return Object.freeze(resolved);
}

/**
 * Returns strictly non-secret boolean presence flags for export_debug_bundle.
 */
function getConfigPresenceFlags() {
  var props = {};
  try {
    props = PropertiesService.getScriptProperties().getProperties() || {};
  } catch (e) {
    props = {};
  }

  var hasVal = function (k) {
    return typeof props[k] === "string" && props[k].trim() !== "";
  };

  var customModel = hasVal("GEMINI_MODEL_ID") ? props.GEMINI_MODEL_ID.trim() : "";

  return {
    has_gemini_api_key: hasVal("GEMINI_API_KEY"),
    has_app_secret: hasVal("APP_SECRET"),
    has_spreadsheet_id: hasVal("SPREADSHEET_ID"),
    has_custom_model_id: customModel !== "",
    active_model_id: customModel || DEFAULT_MODEL_ID,
  };
}

/**
 * Single URL normalization helper for Gemini generateContent endpoints.
 * Guarantees no double slashes, no trailing slash, and no API key in query string.
 */
function buildGeminiGenerateContentUrl(baseUrl, modelId) {
  var cleanBase = String(baseUrl === null || baseUrl === undefined ? "" : baseUrl)
    .trim()
    .replace(/\/+$/, "");
  var cleanModel = String(modelId === null || modelId === undefined ? "" : modelId)
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/^models\//i, "");

  if (!cleanBase || !/^https?:\/\//i.test(cleanBase)) {
    throw makeAppError("INVALID_CONFIG", "Invalid GEMINI_API_BASE_URL.");
  }
  if (!cleanModel || cleanModel.indexOf("/") !== -1) {
    throw makeAppError("INVALID_CONFIG", "Invalid GEMINI_MODEL_ID.");
  }

  return cleanBase + "/models/" + cleanModel + ":generateContent";
}

function formatManilaDate_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), TIMEZONE, "yyyy-MM-dd");
}

function formatManilaTimestamp_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), TIMEZONE, "yyyy-MM-dd HH:mm:ss");
}

function scrubSecrets_(text, config) {
  var out = String(text === null || text === undefined ? "" : text);
  if (!config || typeof config !== "object") {
    return out;
  }
  if (typeof config.GEMINI_API_KEY === "string" && config.GEMINI_API_KEY.length > 0) {
    out = out.split(config.GEMINI_API_KEY).join("[REDACTED]");
  }
  if (typeof config.APP_SECRET === "string" && config.APP_SECRET.length > 0) {
    out = out.split(config.APP_SECRET).join("[REDACTED]");
  }
  return out;
}
