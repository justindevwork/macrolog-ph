/**
 * MacroLog PH — Token telemetry, hidden thinking-token floor, cost calculator,
 * and hard-quota 429 vs transient 429/503 classifier.
 * Pure, zero-IO module.
 */

import { DEFAULT_MODEL_ID, MODEL_PRICING_USD_PER_1M } from "./constants.js";

const HARD_QUOTA_MESSAGE_REGEX =
  /exceeded your current quota|billing|daily limit|per day|generaterequestsperday|limit:\s*0|free[_\s-]?tier.*limit|insufficient quota|spend cap|budget|monthly limit|quota exceeded.*billing/i;

const HARD_QUOTA_ID_REGEX = /perday|daily|freetier|billing/i;
const RETRY_DELAY_SECONDS_REGEX = /^(\d+(?:\.\d+)?)s$/i;

function toNonNegInt(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return 0;
}

/**
 * Normalizes Gemini usageMetadata and enforces the hidden thinking-token billable output floor:
 * billable_output_tokens = Math.max(candidates + thoughts, Math.max(0, total - prompt))
 * @param {object} usageMetadata
 */
export function computeTokenUsage(usageMetadata = {}) {
  const meta = usageMetadata && typeof usageMetadata === "object" ? usageMetadata : {};
  const prompt_tokens = toNonNegInt(meta.promptTokenCount);
  const candidates_tokens = toNonNegInt(meta.candidatesTokenCount);
  const thoughts_tokens = toNonNegInt(meta.thoughtsTokenCount);
  const total_tokens = toNonNegInt(meta.totalTokenCount);

  const explicit_output_tokens = candidates_tokens + thoughts_tokens;
  const inferred_output_tokens = Math.max(0, total_tokens - prompt_tokens);
  const billable_output_tokens = Math.max(
    explicit_output_tokens,
    inferred_output_tokens,
  );

  return {
    prompt_tokens,
    candidates_tokens,
    thoughts_tokens,
    total_tokens,
    billable_output_tokens,
  };
}

/**
 * Calculates estimated USD token cost from the synced pricing table.
 * Fails closed (est_token_cost_usd: null, pricing_known: false) on unknown model IDs.
 * @param {{ modelId?: string, usageMetadata?: object }} params
 */
export function calculateTokenCost({
  modelId = DEFAULT_MODEL_ID,
  usageMetadata = {},
} = {}) {
  const usage = computeTokenUsage(usageMetadata);
  const pricing = Object.hasOwn(MODEL_PRICING_USD_PER_1M, modelId)
    ? MODEL_PRICING_USD_PER_1M[modelId]
    : null;

  if (!pricing) {
    return {
      model_id: modelId,
      ...usage,
      est_token_cost_usd: null,
      pricing_known: false,
    };
  }

  const rawCost =
    (
      (usage.prompt_tokens * pricing.input) +
      (usage.billable_output_tokens * pricing.output)
    ) / 1_000_000;
  const est_token_cost_usd = Math.round(rawCost * 1_000_000) / 1_000_000;

  return {
    model_id: modelId,
    ...usage,
    est_token_cost_usd,
    pricing_known: true,
  };
}

function getHeaderValue(headers, name) {
  if (!headers || typeof headers !== "object") {
    return null;
  }
  if (typeof headers.get === "function") {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return null;
}

function parseRetryAfterMs(headers, errorBody) {
  const headerVal = getHeaderValue(headers, "retry-after");
  if (headerVal !== null && headerVal !== undefined && String(headerVal).trim() !== "") {
    const num = Number(String(headerVal).trim());
    if (Number.isFinite(num) && num >= 0) {
      return Math.round(num * 1000);
    }
  }

  const details = errorBody?.error?.details;
  if (Array.isArray(details)) {
    for (const detail of details) {
      if (
        detail &&
        typeof detail === "object" &&
        typeof detail.retryDelay === "string"
      ) {
        const match = RETRY_DELAY_SECONDS_REGEX.exec(detail.retryDelay.trim());
        if (match) {
          return Math.round(Number(match[1]) * 1000);
        }
      }
    }
  }

  return null;
}

function hasHardQuotaSignal(errorBody, errorMessage) {
  const parts = [];
  if (typeof errorMessage === "string" && errorMessage.length > 0) {
    parts.push(errorMessage);
  }
  if (typeof errorBody === "string" && errorBody.length > 0) {
    parts.push(errorBody);
  } else if (errorBody && typeof errorBody === "object") {
    try {
      parts.push(JSON.stringify(errorBody));
    } catch {
      // ignore non-serializable bodies
    }
  }

  const combinedText = parts.join(" ");
  if (HARD_QUOTA_MESSAGE_REGEX.test(combinedText)) {
    return true;
  }

  const details = errorBody?.error?.details;
  if (Array.isArray(details)) {
    for (const detail of details) {
      if (!detail || typeof detail !== "object") {
        continue;
      }
      const typeStr = typeof detail["@type"] === "string" ? detail["@type"] : "";
      if (/QuotaFailure/i.test(typeStr) && Array.isArray(detail.violations)) {
        for (const violation of detail.violations) {
          const quotaId = typeof violation?.quotaId === "string" ? violation.quotaId : "";
          const quotaMetric =
            typeof violation?.quotaMetric === "string" ? violation.quotaMetric : "";
          if (
            HARD_QUOTA_ID_REGEX.test(quotaId) ||
            HARD_QUOTA_ID_REGEX.test(quotaMetric)
          ) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

/**
 * Classifies Gemini/HTTP API errors so hard billing/daily quota 429s fast-fail (0 retries)
 * while transient RPM/TPM 429 and 503/5xx errors receive bounded retries.
 * @param {{ httpStatus?: number | null, errorBody?: unknown, errorMessage?: string, headers?: object | null }} params
 */
export function classifyApiError({
  httpStatus = null,
  errorBody = null,
  errorMessage = "",
  headers = null,
} = {}) {
  const retry_after_ms = parseRetryAfterMs(headers, errorBody);

  if (httpStatus === 429) {
    if (hasHardQuotaSignal(errorBody, errorMessage)) {
      return {
        error_code: "HARD_QUOTA_429",
        http_status: 429,
        retryable: false,
        max_retries: 0,
        backoff_ms: [],
        retry_after_ms,
        category: "quota_exhausted",
      };
    }

    return {
      error_code: "TRANSIENT_429",
      http_status: 429,
      retryable: true,
      max_retries: 2,
      backoff_ms: [1000, 2500],
      retry_after_ms,
      category: "rate_limit",
    };
  }

  if (httpStatus === 503) {
    return {
      error_code: "TRANSIENT_503",
      http_status: 503,
      retryable: true,
      max_retries: 2,
      backoff_ms: [1000, 2500],
      retry_after_ms,
      category: "service_unavailable",
    };
  }

  if (httpStatus === 500 || httpStatus === 502 || httpStatus === 504) {
    return {
      error_code: "TRANSIENT_5XX",
      http_status: httpStatus,
      retryable: true,
      max_retries: 2,
      backoff_ms: [1000, 2500],
      retry_after_ms,
      category: "server_error",
    };
  }

  if (httpStatus === 401 || httpStatus === 403) {
    return {
      error_code: "AUTH_ERROR",
      http_status: httpStatus,
      retryable: false,
      max_retries: 0,
      backoff_ms: [],
      retry_after_ms: null,
      category: "auth",
    };
  }

  if (httpStatus === 400) {
    return {
      error_code: "BAD_REQUEST",
      http_status: 400,
      retryable: false,
      max_retries: 0,
      backoff_ms: [],
      retry_after_ms: null,
      category: "client_error",
    };
  }

  return {
    error_code: "UNKNOWN_ERROR",
    http_status: httpStatus ?? null,
    retryable: false,
    max_retries: 0,
    backoff_ms: [],
    retry_after_ms: null,
    category: "unknown",
  };
}
