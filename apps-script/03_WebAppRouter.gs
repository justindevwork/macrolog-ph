/**
 * MacroLog PH — Apps Script Web App Router (doGet / doPost)
 * CORS-safe text/plain JSON body transport with constant-time APP_SECRET check.
 * Routes all 11 actions defined in SCHEMAS_V1.md.
 */

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * Constant-time string equality check to avoid timing side-channels on APP_SECRET.
 */
function timingSafeEqual_(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
  var lenA = a.length;
  var lenB = b.length;
  var maxLen = Math.max(lenA, lenB);
  var diff = lenA ^ lenB;
  for (var i = 0; i < maxLen; i += 1) {
    var codeA = i < lenA ? a.charCodeAt(i) : 0;
    var codeB = i < lenB ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

/**
 * Healthcheck endpoint (zero secrets, zero spreadsheet identifiers).
 */
function doGet() {
  return jsonResponse_({
    ok: true,
    schema_version: SCHEMA_VERSION,
    server_date_mnl: formatManilaDate_(new Date()),
  });
}

/**
 * Main JSON API endpoint. Expects POST with text/plain body containing:
 * { schema_version: "1.0", token: "<APP_SECRET>", action: "...", payload: { ... } }
 */
function doPost(e) {
  var config = null;
  try {
    var rawBody = e && e.postData && typeof e.postData.contents === "string"
      ? e.postData.contents
      : "";
    if (!rawBody) {
      throw makeAppError("INVALID_JSON", "Empty request body.");
    }

    var body;
    try {
      body = JSON.parse(rawBody);
    } catch (parseErr) {
      throw makeAppError("INVALID_JSON", "Request body must be valid JSON.");
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw makeAppError("INVALID_JSON", "Request body must be a JSON object.");
    }

    config = getRuntimeConfig();

    if (!timingSafeEqual_(body.token, config.APP_SECRET)) {
      throw makeAppError("UNAUTHORIZED", "Invalid or missing app token.");
    }

    if (body.schema_version !== SCHEMA_VERSION) {
      throw makeAppError(
        "UNSUPPORTED_SCHEMA_VERSION",
        "Expected schema_version '" + SCHEMA_VERSION + "'."
      );
    }

    var action = typeof body.action === "string" ? body.action.trim() : "";
    var payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
      ? body.payload
      : {};
    var todayMnl = formatManilaDate_(new Date());

    switch (action) {
      case "bootstrap":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          server_date_mnl: todayMnl,
          goals: repoGetLatestGoals_(config),
          staples: repoGetStaples_(config, true),
          logs_last_14d: repoGetLogsLast14Days_(config, todayMnl),
        });

      case "get_day_logs":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          log_date: payload.log_date || todayMnl,
          entries: repoGetDayLogs_(config, payload.log_date || todayMnl),
        });

      case "get_weekly_report":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          report: repoGetWeeklyReport_(
            config,
            payload.week_start_date || todayMnl,
            payload.normalize_to_monday
          ),
        });

      case "get_month_summary":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          summary: repoGetMonthSummary_(
            config,
            payload.year,
            payload.month
          ),
        });

      case "lookup_food": {
        var lookup = callGeminiFoodLookup_(config, payload);
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          result: lookup.result,
          grounding_html: lookup.grounding_html,
          grounding_sources: lookup.grounding_sources,
          usage: lookup.usage,
          telemetry_warning: lookup.telemetry_warning,
        });
      }

      case "log_entry":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          entry: repoLogEntry_(config, payload.entry),
        });

      case "update_entry":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          entry: repoUpdateEntry_(config, payload.entry_id, payload.patch),
        });

      case "delete_entry": {
        var deleted = repoDeleteEntry_(config, payload.entry_id);
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          entry_id: deleted.entry_id,
          is_deleted: deleted.is_deleted,
        });
      }

      case "restore_entry":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          entry: repoRestoreEntry_(config, payload.entry_id),
        });

      case "upsert_staple":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          staple: repoUpsertStaple_(config, payload.staple),
        });

      case "save_goals":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          goals: repoSaveGoals_(config, payload.goals),
        });

      case "export_debug_bundle":
        return jsonResponse_({
          ok: true,
          schema_version: SCHEMA_VERSION,
          server_date_mnl: todayMnl,
          config_flags: getConfigPresenceFlags(),
          usage_logs: repoGetRecentUsageLogs_(config, payload.limit),
        });

      default:
        throw makeAppError("UNKNOWN_ACTION", "Unsupported action: " + action);
    }
  } catch (err) {
    if (err && err.isAppError) {
      var res = {
        ok: false,
        schema_version: SCHEMA_VERSION,
        error_code: err.code,
        message: scrubSecrets_(err.message, config),
      };
      if (err.details) {
        res.details = err.details;
      }
      return jsonResponse_(res);
    }

    return jsonResponse_({
      ok: false,
      schema_version: SCHEMA_VERSION,
      error_code: "INTERNAL_ERROR",
      message: "An unexpected server error occurred.",
    });
  }
}
