/**
 * MacroLog PH — Safe HTML/Grounding Chip Extractor, PII-Free Debug Bundle Builder,
 * and 3-Tier Clipboard Fallback.
 * Zero dangerouslySetInnerHTML usage required.
 */

import { SCHEMA_VERSION, TIMEZONE } from "../../core/constants.js";
import { isCleanSourceUrl } from "../../core/validators.js";

const NAMED_ENTITIES = Object.freeze({
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#x27;": "'",
  "&nbsp;": " ",
});

function decodeBasicEntities(text) {
  return String(text || "")
    .replace(/&(?:amp|lt|gt|quot|#39|#x27|nbsp);/gi, (m) => {
      const lower = m.toLowerCase();
      return Object.hasOwn(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : m;
    })
    .replace(/&#(\d+);/g, (_, code) => {
      const num = Number(code);
      return Number.isFinite(num) && num >= 32 && num <= 126
        ? String.fromCharCode(num)
        : "";
    });
}

function stripDangerousBlocks(rawHtml) {
  return String(rawHtml || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*$/, "");
}

function isSafeChipUrl(href) {
  if (typeof href !== "string") {
    return false;
  }
  const trimmed = href.trim();
  if (!trimmed) {
    return false;
  }
  const check = isCleanSourceUrl(trimmed);
  return check.ok && !check.is_empty;
}

/**
 * Safely extracts Google Search Suggestion chips from Gemini groundingMetadata.searchEntryPoint.renderedContent.
 * Strips <script>, <style> (including inner CSS), unclosed trailing tags, and unsafe URL schemes.
 * Returns plain objects safe to render as React <a> elements with target="_blank" rel="noopener noreferrer".
 * @param {string} groundingHtml
 * @returns {Array<{ label: string, url: string }>}
 */
export function extractSearchSuggestionChips(groundingHtml) {
  if (typeof groundingHtml !== "string" || groundingHtml.trim() === "") {
    return [];
  }

  const scrubbed = stripDangerousBlocks(groundingHtml);
  const chips = [];
  const seen = new Set();

  if (typeof DOMParser === "function") {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(scrubbed, "text/html");
      const anchors = doc.querySelectorAll("a[href]");
      for (const a of anchors) {
        const href = (a.getAttribute("href") || "").trim();
        if (!isSafeChipUrl(href) || seen.has(href)) {
          continue;
        }
        const label = (a.textContent || "").replace(/\s+/g, " ").trim();
        if (!label) {
          continue;
        }
        seen.add(href);
        chips.push({ label: label.slice(0, 80), url: href });
      }
      return chips;
    } catch {
      // Fall through to regex extractor if DOMParser throws
    }
  }

  const anchorRegex = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRegex.exec(scrubbed)) !== null) {
    const rawHref = match[1] ?? match[2] ?? match[3] ?? "";
    const href = decodeBasicEntities(rawHref).trim();
    if (!isSafeChipUrl(href) || seen.has(href)) {
      continue;
    }
    const innerText = decodeBasicEntities(match[4].replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (!innerText) {
      continue;
    }
    seen.add(href);
    chips.push({ label: innerText.slice(0, 80), url: href });
  }

  return chips;
}

/**
 * Builds a strictly PII-free, secret-free debug diagnostic bundle.
 * Never includes APPS_SCRIPT_URL, APP_SECRET, food names, or user notes.
 */
export function buildPiiFreeDebugBundle({
  serverBundle = null,
  storageSummary = null,
  configPresence = null,
  online = true,
  appMeta = {},
} = {}) {
  const safeUsageLogs = Array.isArray(serverBundle?.usage_logs)
    ? serverBundle.usage_logs.map((row) => ({
        run_id: String(row.run_id || ""),
        timestamp_mnl: String(row.timestamp_mnl || ""),
        action: String(row.action || ""),
        model_id: String(row.model_id || ""),
        prompt_tokens: Number(row.prompt_tokens) || 0,
        candidates_tokens: Number(row.candidates_tokens) || 0,
        thoughts_tokens: Number(row.thoughts_tokens) || 0,
        billable_output_tokens: Number(row.billable_output_tokens) || 0,
        surfaced_search_queries: Number(row.surfaced_search_queries) || 0,
        est_token_cost_usd:
          typeof row.est_token_cost_usd === "number" ? row.est_token_cost_usd : null,
        http_status: Number(row.http_status) || 0,
        error_code: String(row.error_code || ""),
      }))
    : [];

  return {
    schema_version: SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    timezone: TIMEZONE,
    online: Boolean(online),
    client: {
      has_apps_script_url: Boolean(configPresence?.has_apps_script_url),
      has_app_secret: Boolean(configPresence?.has_app_secret),
      sync_mode:
        configPresence?.has_apps_script_url && configPresence?.has_app_secret
          ? "connected"
          : "local_only",
      storage: storageSummary
        ? {
            schema_version: storageSummary.schema_version,
            key_prefix: storageSummary.key_prefix,
            cached_logs_count: storageSummary.cached_logs_count,
            last_synced_mnl: storageSummary.last_synced_mnl,
            cached_staples_count: storageSummary.cached_staples_count,
            has_cached_goals: storageSummary.has_cached_goals,
            quarantine_count: storageSummary.quarantine_count,
          }
        : null,
      viewport: appMeta.viewport || null,
    },
    server: serverBundle
      ? {
          server_date_mnl: serverBundle.server_date_mnl || null,
          config_flags: serverBundle.config_flags
            ? {
                has_gemini_api_key: Boolean(serverBundle.config_flags.has_gemini_api_key),
                has_app_secret: Boolean(serverBundle.config_flags.has_app_secret),
                has_spreadsheet_id: Boolean(serverBundle.config_flags.has_spreadsheet_id),
                has_custom_model_id: Boolean(serverBundle.config_flags.has_custom_model_id),
                active_model_id: String(serverBundle.config_flags.active_model_id || ""),
              }
            : null,
          usage_logs: safeUsageLogs,
        }
      : null,
  };
}

/**
 * 3-tier resilient clipboard copy helper:
 * 1) navigator.clipboard.writeText
 * 2) offscreen <textarea> + document.execCommand('copy')
 * 3) returns { ok: false, fallbackRequired: true } so UI shows selectable read-only textarea
 */
export async function copyTextWithFallback(text) {
  const payload = String(text ?? "");

  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(payload);
      return { ok: true, method: "clipboard_api", fallbackRequired: false };
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document !== "undefined" && document.body) {
    let textarea;
    try {
      textarea = document.createElement("textarea");
      textarea.value = payload;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.top = "-9999px";
      textarea.style.left = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, payload.length);
      const copied = document.execCommand("copy");
      if (copied) {
        return { ok: true, method: "exec_command", fallbackRequired: false };
      }
    } catch {
      // Fall through to manual read-only textarea fallback
    } finally {
      if (textarea && textarea.parentNode) {
        textarea.parentNode.removeChild(textarea);
      }
    }
  }

  return { ok: false, method: "manual", fallbackRequired: true };
}
