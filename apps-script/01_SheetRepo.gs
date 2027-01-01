/**
 * MacroLog PH — Google Sheets Repository & Control Plane
 * - Idempotent setupSheets() creating all 5 tabs (including SOP_README)
 * - Row-1 header-anchored column resolution validated BEFORE empty-row exits
 * - Primary-key Column A last-row scan (never sheet.getLastRow())
 * - Proactive +500-row rollover on Food_Logs & Usage_Log before maxRows - 20
 * - Plain-text (@) date/timestamp formatting & Asia/Manila Date-coercion normalization
 * - LockService.getScriptLock() with finally release & Verify-After-Write read-backs
 */

var SHEET_SCHEMAS = Object.freeze({
  Food_Logs: Object.freeze({
    name: "Food_Logs",
    headers: Object.freeze([
      "entry_id",
      "schema_version",
      "log_date",
      "meal_slot",
      "food_name",
      "brand_context",
      "serving_desc",
      "calories_kcal",
      "protein_g",
      "carbs_g",
      "fat_g",
      "entry_source",
      "confidence",
      "source_url",
      "notes",
      "created_at_mnl",
      "updated_at_mnl",
      "is_deleted",
    ]),
    pk: "entry_id",
    dateCols: Object.freeze(["log_date"]),
    timestampCols: Object.freeze(["created_at_mnl", "updated_at_mnl"]),
    booleanCols: Object.freeze(["is_deleted"]),
    plainTextCols: Object.freeze(["schema_version", "is_deleted"]),
    numberCols: Object.freeze(["calories_kcal", "protein_g", "carbs_g", "fat_g"]),
    rollover: true,
  }),
  Staples_Library: Object.freeze({
    name: "Staples_Library",
    headers: Object.freeze([
      "staple_id",
      "schema_version",
      "food_name",
      "brand_context",
      "default_serving",
      "calories_kcal",
      "protein_g",
      "carbs_g",
      "fat_g",
      "default_meal_slot",
      "use_count",
      "is_active",
      "updated_at_mnl",
    ]),
    pk: "staple_id",
    dateCols: Object.freeze([]),
    timestampCols: Object.freeze(["updated_at_mnl"]),
    booleanCols: Object.freeze(["is_active"]),
    plainTextCols: Object.freeze(["schema_version", "is_active"]),
    numberCols: Object.freeze(["calories_kcal", "protein_g", "carbs_g", "fat_g", "use_count"]),
    rollover: false,
  }),
  User_Goals: Object.freeze({
    name: "User_Goals",
    headers: Object.freeze([
      "goal_id",
      "schema_version",
      "effective_from",
      "age",
      "sex",
      "weight_kg",
      "height_cm",
      "activity_level",
      "goal_delta_kcal",
      "is_manual_override",
      "target_calories",
      "target_protein_g",
      "target_carbs_g",
      "target_fat_g",
      "updated_at_mnl",
    ]),
    pk: "goal_id",
    dateCols: Object.freeze(["effective_from"]),
    timestampCols: Object.freeze(["updated_at_mnl"]),
    booleanCols: Object.freeze(["is_manual_override"]),
    plainTextCols: Object.freeze(["schema_version", "is_manual_override"]),
    numberCols: Object.freeze([
      "age",
      "weight_kg",
      "height_cm",
      "goal_delta_kcal",
      "target_calories",
      "target_protein_g",
      "target_carbs_g",
      "target_fat_g",
    ]),
    rollover: false,
  }),
  Usage_Log: Object.freeze({
    name: "Usage_Log",
    headers: Object.freeze([
      "run_id",
      "timestamp_mnl",
      "action",
      "model_id",
      "prompt_tokens",
      "candidates_tokens",
      "thoughts_tokens",
      "billable_output_tokens",
      "surfaced_search_queries",
      "est_token_cost_usd",
      "http_status",
      "error_code",
    ]),
    pk: "run_id",
    dateCols: Object.freeze([]),
    timestampCols: Object.freeze(["timestamp_mnl"]),
    booleanCols: Object.freeze([]),
    plainTextCols: Object.freeze([]),
    numberCols: Object.freeze([
      "prompt_tokens",
      "candidates_tokens",
      "thoughts_tokens",
      "billable_output_tokens",
      "surfaced_search_queries",
      "est_token_cost_usd",
      "http_status",
    ]),
    rollover: true,
  }),
  SOP_README: Object.freeze({
    name: "SOP_README",
    headers: Object.freeze(["Section", "Instructions"]),
  }),
});

var DATE_ONLY_PATTERN_GS = /^(\d{4})-(\d{2})-(\d{2})$/;

function getSpreadsheet_(config) {
  return SpreadsheetApp.openById(config.SPREADSHEET_ID);
}

function withScriptLock_(fn, timeoutMs) {
  var lock = LockService.getScriptLock();
  var acquired = lock.tryLock(timeoutMs || SCRIPT_LOCK_TIMEOUT_MS);
  if (!acquired) {
    throw makeAppError(
      "LOCK_TIMEOUT",
      "Could not acquire script lock. Please retry shortly."
    );
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function normalizeHeader_(val) {
  return String(val === null || val === undefined ? "" : val)
    .trim()
    .toLowerCase();
}

function isValidDateStringGs_(value) {
  if (typeof value !== "string") {
    return false;
  }
  var match = DATE_ONLY_PATTERN_GS.exec(value);
  if (!match) {
    return false;
  }
  var year = Number(match[1]);
  var month = Number(match[2]);
  var day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  var utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function addDaysGs_(dateStr, deltaDays) {
  var match = DATE_ONLY_PATTERN_GS.exec(dateStr);
  if (!match) {
    throw makeAppError("INVALID_DATE", "Invalid date string: " + String(dateStr));
  }
  var utc = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays)
  );
  var y = String(utc.getUTCFullYear()).padStart(4, "0");
  var m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  var d = String(utc.getUTCDate()).padStart(2, "0");
  return y + "-" + m + "-" + d;
}

function getManilaWeekStartGs_(dateStr) {
  var match = DATE_ONLY_PATTERN_GS.exec(dateStr);
  if (!match) {
    throw makeAppError("INVALID_DATE", "Invalid date string: " + String(dateStr));
  }
  var utc = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  var dow = utc.getUTCDay();
  var offsetToMonday = dow === 0 ? -6 : 1 - dow;
  return addDaysGs_(dateStr, offsetToMonday);
}

function round1Gs_(value) {
  var rounded = Math.round((value + (value < 0 ? -1 : 1) * Number.EPSILON) * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function shortId_(prefix) {
  var raw = Utilities.getUuid().replace(/-/g, "").slice(0, 8);
  return prefix + "_" + raw;
}

function isDateValue_(val) {
  return (
    val instanceof Date ||
    (val !== null &&
      typeof val === "object" &&
      Object.prototype.toString.call(val) === "[object Date]")
  );
}

function normalizeCellDateValue_(val, isTimestamp) {
  if (isDateValue_(val)) {
    return Utilities.formatDate(
      val,
      TIMEZONE,
      isTimestamp ? "yyyy-MM-dd HH:mm:ss" : "yyyy-MM-dd"
    );
  }
  if (val === null || val === undefined) {
    return "";
  }
  return String(val).trim();
}

function toBooleanText_(val, defaultVal) {
  if (val === true) {
    return "TRUE";
  }
  if (val === false) {
    return "FALSE";
  }
  if (typeof val === "string") {
    var upper = val.trim().toUpperCase();
    if (upper === "TRUE") {
      return "TRUE";
    }
    if (upper === "FALSE") {
      return "FALSE";
    }
  }
  return defaultVal ? "TRUE" : "FALSE";
}

function resolveHeaderMap_(sheet, schemaDef) {
  var maxCols = Math.max(1, sheet.getMaxColumns());
  var lastCol = sheet.getLastColumn();

  if (lastCol < 1) {
    throw makeAppError(
      "MISSING_SHEET_HEADERS",
      "Tab '" + sheet.getName() + "' missing required headers: " + schemaDef.headers.join(", "),
      { tab: sheet.getName(), missing_headers: schemaDef.headers.slice() }
    );
  }

  var readCols = Math.min(maxCols, lastCol);
  var headerRow = sheet.getRange(1, 1, 1, readCols).getValues()[0];
  var map = {};
  var width = 0;

  for (var i = 0; i < headerRow.length; i += 1) {
    var norm = normalizeHeader_(headerRow[i]);
    if (norm) {
      map[norm] = i + 1;
      width = i + 1;
    }
  }

  var missing = [];
  for (var j = 0; j < schemaDef.headers.length; j += 1) {
    var req = schemaDef.headers[j];
    if (!Object.prototype.hasOwnProperty.call(map, normalizeHeader_(req))) {
      missing.push(req);
    }
  }

  if (missing.length > 0) {
    throw makeAppError(
      "MISSING_SHEET_HEADERS",
      "Tab '" + sheet.getName() + "' missing required headers: " + missing.join(", "),
      { tab: sheet.getName(), missing_headers: missing }
    );
  }

  return { map: map, width: width };
}

function findLastUsedRowByPrimaryKey_(sheet, pkColIndex) {
  var maxRows = sheet.getMaxRows();
  if (maxRows < 1) {
    return 0;
  }
  var colValues = sheet.getRange(1, pkColIndex, maxRows, 1).getValues();
  for (var i = colValues.length - 1; i >= 0; i -= 1) {
    var cell = colValues[i][0];
    if (String(cell === null || cell === undefined ? "" : cell).trim() !== "") {
      return i + 1;
    }
  }
  return 0;
}

function findRowByPrimaryKey_(sheet, pkColIndex, targetId) {
  var lastRow = findLastUsedRowByPrimaryKey_(sheet, pkColIndex);
  if (lastRow < 2) {
    return -1;
  }
  var needle = String(targetId || "").trim();
  if (!needle) {
    return -1;
  }
  var colValues = sheet.getRange(2, pkColIndex, lastRow - 1, 1).getValues();
  for (var i = 0; i < colValues.length; i += 1) {
    if (String(colValues[i][0] === null || colValues[i][0] === undefined ? "" : colValues[i][0]).trim() === needle) {
      return i + 2;
    }
  }
  return -1;
}

function applyPlainTextDateFormats_(sheet, headerMap, schemaDef, startRow, numRows) {
  if (numRows < 1) {
    return;
  }
  var cols = schemaDef.dateCols
    .concat(schemaDef.timestampCols)
    .concat(schemaDef.plainTextCols || []);
  for (var i = 0; i < cols.length; i += 1) {
    var colIdx = headerMap[normalizeHeader_(cols[i])];
    if (colIdx) {
      sheet.getRange(startRow, colIdx, numRows, 1).setNumberFormat("@");
    }
  }
}

function ensureGridCapacity_(sheet, headerMap, schemaDef, nextRow) {
  var maxRows = sheet.getMaxRows();
  if (schemaDef.rollover && nextRow > maxRows - GRID_ROLLOVER_THRESHOLD) {
    sheet.insertRowsAfter(maxRows, GRID_ROLLOVER_CHUNK);
    applyPlainTextDateFormats_(
      sheet,
      headerMap,
      schemaDef,
      maxRows + 1,
      GRID_ROLLOVER_CHUNK
    );
    return {
      expanded: true,
      previous_max_rows: maxRows,
      new_max_rows: sheet.getMaxRows(),
    };
  }
  return {
    expanded: false,
    previous_max_rows: maxRows,
    new_max_rows: maxRows,
  };
}

function rowToObject_(rowValues, headerMap, schemaDef) {
  var obj = {};
  for (var i = 0; i < schemaDef.headers.length; i += 1) {
    var header = schemaDef.headers[i];
    var colIdx = headerMap[normalizeHeader_(header)];
    var raw = rowValues[colIdx - 1];

    if (schemaDef.dateCols.indexOf(header) !== -1) {
      obj[header] = normalizeCellDateValue_(raw, false);
    } else if (schemaDef.timestampCols.indexOf(header) !== -1) {
      obj[header] = normalizeCellDateValue_(raw, true);
    } else if (schemaDef.booleanCols && schemaDef.booleanCols.indexOf(header) !== -1) {
      obj[header] = toBooleanText_(raw, false);
    } else if (schemaDef.numberCols.indexOf(header) !== -1) {
      if (raw === "" || raw === null || raw === undefined) {
        obj[header] = null;
      } else {
        var num = Number(raw);
        obj[header] = Number.isFinite(num) ? num : 0;
      }
    } else if (header === "schema_version" && typeof raw === "number" && Number.isFinite(raw)) {
      obj[header] = Number.isInteger(raw) ? raw.toFixed(1) : String(raw);
    } else {
      obj[header] = raw === null || raw === undefined ? "" : String(raw);
    }
  }
  return obj;
}

function objectToRow_(obj, headerMap, width, existingRow) {
  var row = [];
  for (var i = 0; i < width; i += 1) {
    row.push(existingRow ? existingRow[i] : "");
  }
  var keys = Object.keys(obj);
  for (var j = 0; j < keys.length; j += 1) {
    var key = keys[j];
    var colIdx = headerMap[normalizeHeader_(key)];
    if (colIdx) {
      row[colIdx - 1] = obj[key] === null || obj[key] === undefined ? "" : obj[key];
    }
  }
  return row;
}

function getSheetOrThrow_(ss, tabName) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    throw makeAppError(
      "MISSING_SHEET_TAB",
      "Required tab '" + tabName + "' not found. Run setupSheets() first.",
      { tab: tabName }
    );
  }
  return sheet;
}

function buildSopReadmeRows_() {
  var manifestSummary = CONFIG_MANIFEST.map(function (item) {
    return item.key + (item.required ? " (required)" : " (optional, default: " + item.defaultValue + ")");
  }).join("; ");

  return [
    ["Section", "Instructions"],
    ["Schema & Model", "MacroLog PH v" + SCHEMA_VERSION + " | Default Model: " + DEFAULT_MODEL_ID + " | Timezone: " + TIMEZONE],
    ["Script Properties", "Configure in Project Settings > Script Properties: " + manifestSummary + ". NEVER paste API keys into sheet cells or GitHub."],
    ["Initial Setup", "Run setupSheets() once from the Apps Script editor. Safe to re-run (idempotent; preserves logged rows)."],
    ["Web App Deploy", "Deploy > New deployment > Web app | Execute as: Me | Who has access: Anyone (protected by APP_SECRET inside doPost JSON body)."],
    ["Date Hygiene", "log_date, effective_from, created_at_mnl, updated_at_mnl, and timestamp_mnl are formatted as Plain Text (@) in Asia/Manila."],
    ["Spend Cap", "Keep a $5-$8/mo spend cap active in Google AI Studio so usage stays inside Pro credits. Review Usage_Log regularly."],
    ["Grid Rollover", "Food_Logs and Usage_Log auto-expand by +" + GRID_ROLLOVER_CHUNK + " rows when within " + GRID_ROLLOVER_THRESHOLD + " rows of maxRows."],
    ["Backup / Restore", "Use File > Download > .xlsx or export JSON from the PWA. Keep soft-deleted rows (is_deleted=TRUE) for Undo recovery."],
  ];
}

/**
 * Idempotently creates all 5 MacroLog PH tabs, validates headers on existing tabs,
 * formats date/timestamp columns as Plain Text (@), and rewrites SOP_README cleanly.
 */
function setupSheets(configOverride) {
  var config = configOverride || getRuntimeConfig({ requiredKeys: ["SPREADSHEET_ID"] });
  var ss = getSpreadsheet_(config);
  var dataTabs = ["Food_Logs", "Staples_Library", "User_Goals", "Usage_Log"];
  var summary = [];

  for (var i = 0; i < dataTabs.length; i += 1) {
    var tabName = dataTabs[i];
    var schemaDef = SHEET_SCHEMAS[tabName];
    var sheet = ss.getSheetByName(tabName);
    var created = false;

    if (!sheet) {
      sheet = ss.insertSheet(tabName);
      created = true;
    }

    var row1Empty = true;
    if (sheet.getLastColumn() >= 1) {
      var checkWidth = Math.min(sheet.getMaxColumns(), sheet.getLastColumn());
      var existingRow1 = sheet.getRange(1, 1, 1, checkWidth).getValues()[0];
      for (var c = 0; c < existingRow1.length; c += 1) {
        if (String(existingRow1[c] === null || existingRow1[c] === undefined ? "" : existingRow1[c]).trim() !== "") {
          row1Empty = false;
          break;
        }
      }
    }

    if (row1Empty) {
      sheet.getRange(1, 1, 1, schemaDef.headers.length).setValues([schemaDef.headers.slice()]);
    }

    var resolved = resolveHeaderMap_(sheet, schemaDef);
    var dataRows = Math.max(1, sheet.getMaxRows() - 1);
    applyPlainTextDateFormats_(sheet, resolved.map, schemaDef, 2, dataRows);

    summary.push({ tab: tabName, created: created, headers_validated: true });
  }

  var sopSheet = ss.getSheetByName("SOP_README");
  var sopCreated = false;
  if (!sopSheet) {
    sopSheet = ss.insertSheet("SOP_README");
    sopCreated = true;
  }
  sopSheet.clearContents();
  var sopRows = buildSopReadmeRows_();
  sopSheet.getRange(1, 1, sopRows.length, 2).setValues(sopRows);
  summary.push({ tab: "SOP_README", created: sopCreated, rows_written: sopRows.length });

  return {
    ok: true,
    schema_version: SCHEMA_VERSION,
    tabs: summary,
  };
}

function readAllRows_(config, schemaDef) {
  var ss = getSpreadsheet_(config);
  var sheet = getSheetOrThrow_(ss, schemaDef.name);
  var resolved = resolveHeaderMap_(sheet, schemaDef);
  var pkCol = resolved.map[normalizeHeader_(schemaDef.pk)];
  var lastRow = findLastUsedRowByPrimaryKey_(sheet, pkCol);

  if (lastRow < 2) {
    return [];
  }

  var values = sheet.getRange(2, 1, lastRow - 1, resolved.width).getValues();
  var rows = [];
  for (var i = 0; i < values.length; i += 1) {
    var pkVal = values[i][pkCol - 1];
    if (String(pkVal === null || pkVal === undefined ? "" : pkVal).trim() === "") {
      continue;
    }
    rows.push(rowToObject_(values[i], resolved.map, schemaDef));
  }
  return rows;
}

function requireFiniteNonNeg_(val, fieldName) {
  var num = Number(val);
  if (val === "" || val === null || val === undefined || typeof val === "boolean" || !Number.isFinite(num) || num < 0) {
    throw makeAppError("INVALID_PAYLOAD", fieldName + " must be a finite non-negative number.");
  }
  return num;
}

function validateEntryFields_(entry) {
  if (!entry || typeof entry !== "object") {
    throw makeAppError("INVALID_PAYLOAD", "entry must be an object.");
  }
  var foodName = String(entry.food_name === null || entry.food_name === undefined ? "" : entry.food_name).trim();
  if (!foodName) {
    throw makeAppError("INVALID_PAYLOAD", "food_name must be a non-empty string.");
  }
  var logDate = normalizeCellDateValue_(entry.log_date, false);
  if (!isValidDateStringGs_(logDate)) {
    throw makeAppError("INVALID_PAYLOAD", "log_date must be a valid YYYY-MM-DD calendar date.");
  }
  if (MEAL_SLOT_IDS.indexOf(entry.meal_slot) === -1) {
    throw makeAppError("INVALID_PAYLOAD", "Invalid meal_slot: " + String(entry.meal_slot));
  }
  if (ENTRY_SOURCES.indexOf(entry.entry_source) === -1) {
    throw makeAppError("INVALID_PAYLOAD", "Invalid entry_source: " + String(entry.entry_source));
  }
  if (ENTRY_CONFIDENCE_LEVELS.indexOf(entry.confidence) === -1) {
    throw makeAppError("INVALID_PAYLOAD", "Invalid confidence: " + String(entry.confidence));
  }

  return {
    log_date: logDate,
    meal_slot: entry.meal_slot,
    food_name: foodName,
    brand_context: String(entry.brand_context || "").trim(),
    serving_desc: String(entry.serving_desc || "").trim(),
    calories_kcal: Math.round(requireFiniteNonNeg_(entry.calories_kcal, "calories_kcal")),
    protein_g: round1Gs_(requireFiniteNonNeg_(entry.protein_g, "protein_g")),
    carbs_g: round1Gs_(requireFiniteNonNeg_(entry.carbs_g, "carbs_g")),
    fat_g: round1Gs_(requireFiniteNonNeg_(entry.fat_g, "fat_g")),
    entry_source: entry.entry_source,
    confidence: entry.confidence,
    source_url: String(entry.source_url || "").trim(),
    notes: String(entry.notes || "").trim(),
  };
}

function repoGetAllFoodLogs_(config) {
  return readAllRows_(config, SHEET_SCHEMAS.Food_Logs);
}

function repoGetDayLogs_(config, logDate) {
  var normalized = normalizeCellDateValue_(logDate, false);
  if (!isValidDateStringGs_(normalized)) {
    throw makeAppError("INVALID_PAYLOAD", "log_date must be a valid YYYY-MM-DD calendar date.");
  }
  var all = repoGetAllFoodLogs_(config);
  return all.filter(function (row) {
    return String(row.is_deleted).trim().toUpperCase() !== "TRUE" && row.log_date === normalized;
  });
}

function repoGetLogsLast14Days_(config, todayMnl) {
  var today = todayMnl || formatManilaDate_(new Date());
  var start = addDaysGs_(today, -13);
  var all = repoGetAllFoodLogs_(config);
  return all.filter(function (row) {
    return (
      String(row.is_deleted).trim().toUpperCase() !== "TRUE" &&
      row.log_date >= start &&
      row.log_date <= today
    );
  });
}

function repoGetStaples_(config, activeOnly) {
  var all = readAllRows_(config, SHEET_SCHEMAS.Staples_Library);
  var filtered = activeOnly
    ? all.filter(function (row) {
        return String(row.is_active).trim().toUpperCase() === "TRUE";
      })
    : all;
  filtered.sort(function (a, b) {
    return (Number(b.use_count) || 0) - (Number(a.use_count) || 0);
  });
  return filtered;
}

function repoGetLatestGoals_(config) {
  var all = readAllRows_(config, SHEET_SCHEMAS.User_Goals);
  if (all.length === 0) {
    return null;
  }
  return all[all.length - 1];
}

function repoGetRecentUsageLogs_(config, limit) {
  var parsed = Number(limit);
  var clamped = Number.isFinite(parsed) ? Math.min(100, Math.max(1, Math.floor(parsed))) : 20;
  var all = readAllRows_(config, SHEET_SCHEMAS.Usage_Log);
  var start = Math.max(0, all.length - clamped);
  return all.slice(start);
}

/**
 * Matches core/weekly.js aggregateWeeklyReport return shape 1:1.
 */
function repoGetWeeklyReport_(config, weekStartDate, normalizeToMonday) {
  var shouldNormalize = normalizeToMonday !== false;
  var dateInput = weekStartDate
    ? normalizeCellDateValue_(weekStartDate, false)
    : formatManilaDate_(new Date());
  if (!isValidDateStringGs_(dateInput)) {
    throw makeAppError("INVALID_PAYLOAD", "week_start_date must be a valid YYYY-MM-DD calendar date.");
  }

  var start = shouldNormalize ? getManilaWeekStartGs_(dateInput) : dateInput;
  var dates = [];
  var buckets = {};
  for (var i = 0; i < 7; i += 1) {
    var d = addDaysGs_(start, i);
    dates.push(d);
    buckets[d] = {
      date: d,
      calories: 0,
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
      entry_count: 0,
    };
  }

  var allLogs = repoGetAllFoodLogs_(config);
  for (var j = 0; j < allLogs.length; j += 1) {
    var entry = allLogs[j];
    if (String(entry.is_deleted).trim().toUpperCase() === "TRUE") {
      continue;
    }
    var bucket = buckets[entry.log_date];
    if (!bucket) {
      continue;
    }
    bucket.calories += Number(entry.calories_kcal) || 0;
    bucket.protein_g += Number(entry.protein_g) || 0;
    bucket.carbs_g += Number(entry.carbs_g) || 0;
    bucket.fat_g += Number(entry.fat_g) || 0;
    bucket.entry_count += 1;
  }

  var days = dates.map(function (date) {
    var raw = buckets[date];
    return {
      date: raw.date,
      calories: Math.round(raw.calories),
      protein_g: round1Gs_(raw.protein_g),
      carbs_g: round1Gs_(raw.carbs_g),
      fat_g: round1Gs_(raw.fat_g),
      entry_count: raw.entry_count,
    };
  });

  var totalCal = 0;
  var totalPro = 0;
  var totalCarb = 0;
  var totalFat = 0;
  var loggedDays = 0;

  for (var k = 0; k < days.length; k += 1) {
    totalCal += days[k].calories;
    totalPro += days[k].protein_g;
    totalCarb += days[k].carbs_g;
    totalFat += days[k].fat_g;
    if (days[k].entry_count > 0) {
      loggedDays += 1;
    }
  }

  var weekly_totals = {
    calories: Math.round(totalCal),
    protein_g: round1Gs_(totalPro),
    carbs_g: round1Gs_(totalCarb),
    fat_g: round1Gs_(totalFat),
  };

  var divisor = Math.max(1, loggedDays);
  var daily_avg_logged_days = {
    calories: Math.round(weekly_totals.calories / divisor),
    protein_g: round1Gs_(weekly_totals.protein_g / divisor),
    carbs_g: round1Gs_(weekly_totals.carbs_g / divisor),
    fat_g: round1Gs_(weekly_totals.fat_g / divisor),
  };

  var goals = repoGetLatestGoals_(config);
  var weekly_targets = null;
  var weekly_delta = null;

  if (
    goals &&
    typeof goals.target_calories === "number" &&
    typeof goals.target_protein_g === "number" &&
    typeof goals.target_carbs_g === "number" &&
    typeof goals.target_fat_g === "number"
  ) {
    weekly_targets = {
      calories: Math.round(goals.target_calories * 7),
      protein_g: round1Gs_(goals.target_protein_g * 7),
      carbs_g: round1Gs_(goals.target_carbs_g * 7),
      fat_g: round1Gs_(goals.target_fat_g * 7),
    };
    weekly_delta = {
      calories: Math.round(weekly_totals.calories - weekly_targets.calories),
      protein_g: round1Gs_(weekly_totals.protein_g - weekly_targets.protein_g),
      carbs_g: round1Gs_(weekly_totals.carbs_g - weekly_targets.carbs_g),
      fat_g: round1Gs_(weekly_totals.fat_g - weekly_targets.fat_g),
    };
  }

  return {
    week_start_date: dates[0],
    week_end_date: dates[6],
    timezone: TIMEZONE,
    days: days,
    weekly_totals: weekly_totals,
    weekly_targets: weekly_targets,
    weekly_delta: weekly_delta,
    logged_days_count: loggedDays,
    daily_avg_logged_days: daily_avg_logged_days,
  };
}

/**
 * Matches core/weekly.js aggregateMonthCalendar return shape 1:1.
 */
function repoGetMonthSummary_(config, yearInput, monthInput) {
  var todayMnl = formatManilaDate_(new Date());
  var todayParts = todayMnl.split("-");
  var year = yearInput === undefined || yearInput === null || yearInput === ""
    ? Number(todayParts[0])
    : Number(yearInput);
  var month = monthInput === undefined || monthInput === null || monthInput === ""
    ? Number(todayParts[1])
    : Number(monthInput);

  if (!Number.isInteger(year) || year < 1970 || year > 2100) {
    throw makeAppError("INVALID_PAYLOAD", "year must be an integer between 1970 and 2100.");
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw makeAppError("INVALID_PAYLOAD", "month must be an integer between 1 and 12.");
  }

  var mm = String(month).padStart(2, "0");
  var lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  var ddLast = String(lastDay).padStart(2, "0");
  var month_start = year + "-" + mm + "-01";
  var month_end = year + "-" + mm + "-" + ddLast;
  var grid_start = getManilaWeekStartGs_(month_start);
  var grid_end = addDaysGs_(getManilaWeekStartGs_(month_end), 6);

  var buckets = {};
  var cursor = grid_start;
  while (cursor <= grid_end) {
    buckets[cursor] = { calories: 0, entry_count: 0 };
    cursor = addDaysGs_(cursor, 1);
  }

  var allLogs = repoGetAllFoodLogs_(config);
  for (var i = 0; i < allLogs.length; i += 1) {
    var entry = allLogs[i];
    if (String(entry.is_deleted).trim().toUpperCase() === "TRUE") {
      continue;
    }
    var bucket = buckets[entry.log_date];
    if (!bucket) {
      continue;
    }
    bucket.calories += Number(entry.calories_kcal) || 0;
    bucket.entry_count += 1;
  }

  var goals = repoGetLatestGoals_(config);
  var target_calories =
    goals && typeof goals.target_calories === "number" && Number.isFinite(goals.target_calories) && goals.target_calories > 0
      ? Math.round(goals.target_calories)
      : null;

  var weeks = [];
  var weekStart = grid_start;
  while (weekStart <= grid_end) {
    var weekDates = [];
    for (var d = 0; d < 7; d += 1) {
      weekDates.push(addDaysGs_(weekStart, d));
    }

    var days = [];
    var loggedCount = 0;
    var sumRemaining = 0;

    for (var k = 0; k < weekDates.length; k += 1) {
      var dateStr = weekDates[k];
      var raw = buckets[dateStr];
      var calories = Math.round(raw.calories);
      var entryCount = raw.entry_count;
      var inMonth = dateStr >= month_start && dateStr <= month_end;
      var remainingKcal = null;
      var dayStatus = "empty";

      if (entryCount > 0) {
        loggedCount += 1;
        if (target_calories !== null) {
          remainingKcal = Math.round(target_calories - calories);
          sumRemaining += remainingKcal;
          dayStatus = remainingKcal >= 0 ? "under" : "over";
        } else {
          dayStatus = "logged";
        }
      }

      days.push({
        date: dateStr,
        in_month: inMonth,
        calories: calories,
        entry_count: entryCount,
        remaining_kcal: remainingKcal,
        status: dayStatus,
      });
    }

    var avgRemaining = null;
    var weekStatus = "empty";
    if (loggedCount > 0) {
      if (target_calories !== null) {
        avgRemaining = Math.round(sumRemaining / loggedCount);
        weekStatus = avgRemaining >= 0 ? "under" : "over";
      } else {
        weekStatus = "logged";
      }
    }

    weeks.push({
      week_start_date: weekDates[0],
      week_end_date: weekDates[6],
      days: days,
      logged_days_count: loggedCount,
      avg_remaining_kcal: avgRemaining,
      status: weekStatus,
    });

    weekStart = addDaysGs_(weekStart, 7);
  }

  return {
    year: year,
    month: month,
    timezone: TIMEZONE,
    month_start: month_start,
    month_end: month_end,
    grid_start: grid_start,
    grid_end: grid_end,
    target_calories: target_calories,
    weeks: weeks,
  };
}

function repoLogEntry_(config, entryInput) {
  var clean = validateEntryFields_(entryInput);
  return withScriptLock_(function () {
    var schemaDef = SHEET_SCHEMAS.Food_Logs;
    var ss = getSpreadsheet_(config);
    var sheet = getSheetOrThrow_(ss, schemaDef.name);
    var resolved = resolveHeaderMap_(sheet, schemaDef);
    var pkCol = resolved.map[normalizeHeader_(schemaDef.pk)];

    var nowTs = formatManilaTimestamp_(new Date());
    var compactDate = clean.log_date.replace(/-/g, "");
    var requestedId = entryInput.entry_id ? String(entryInput.entry_id).trim() : "";

    // Idempotency guard: if caller retries with the same entry_id, return existing row instead of duplicating
    if (requestedId) {
      var existingIdx = findRowByPrimaryKey_(sheet, pkCol, requestedId);
      if (existingIdx !== -1) {
        var existingRowRaw = sheet.getRange(existingIdx, 1, 1, resolved.width).getValues()[0];
        return rowToObject_(existingRowRaw, resolved.map, schemaDef);
      }
    }

    var lastRow = findLastUsedRowByPrimaryKey_(sheet, pkCol);
    var nextRow = Math.max(2, lastRow + 1);
    ensureGridCapacity_(sheet, resolved.map, schemaDef, nextRow);

    var entryId = requestedId || shortId_("log_" + compactDate);

    var record = {
      entry_id: entryId,
      schema_version: SCHEMA_VERSION,
      log_date: clean.log_date,
      meal_slot: clean.meal_slot,
      food_name: clean.food_name,
      brand_context: clean.brand_context,
      serving_desc: clean.serving_desc,
      calories_kcal: clean.calories_kcal,
      protein_g: clean.protein_g,
      carbs_g: clean.carbs_g,
      fat_g: clean.fat_g,
      entry_source: clean.entry_source,
      confidence: clean.confidence,
      source_url: clean.source_url,
      notes: clean.notes,
      created_at_mnl: nowTs,
      updated_at_mnl: nowTs,
      is_deleted: "FALSE",
    };

    var rowValues = objectToRow_(record, resolved.map, resolved.width, null);
    applyPlainTextDateFormats_(sheet, resolved.map, schemaDef, nextRow, 1);
    sheet.getRange(nextRow, 1, 1, resolved.width).setValues([rowValues]);

    // Verify-After-Write read-back
    var readBackRaw = sheet.getRange(nextRow, 1, 1, resolved.width).getValues()[0];
    var readBack = rowToObject_(readBackRaw, resolved.map, schemaDef);
    if (
      readBack.entry_id !== entryId ||
      readBack.log_date !== clean.log_date ||
      readBack.calories_kcal !== clean.calories_kcal ||
      readBack.is_deleted !== "FALSE"
    ) {
      // Orphan rollback: clear unverified row so retries never create ghost duplicates in Food_Logs
      var targetRange = sheet.getRange(nextRow, 1, 1, resolved.width);
      if (typeof targetRange.clearContent === "function") {
        targetRange.clearContent();
      } else {
        var blankRow = [];
        for (var b = 0; b < resolved.width; b += 1) {
          blankRow.push("");
        }
        targetRange.setValues([blankRow]);
      }
      throw makeAppError("WRITE_VERIFICATION_FAILED", "Food_Logs write verification failed.");
    }
    return readBack;
  });
}

function repoUpdateEntry_(config, entryId, patch) {
  var targetId = String(entryId || "").trim();
  if (!targetId) {
    throw makeAppError("INVALID_PAYLOAD", "entry_id is required.");
  }
  if (!patch || typeof patch !== "object") {
    throw makeAppError("INVALID_PAYLOAD", "patch must be an object.");
  }

  return withScriptLock_(function () {
    var schemaDef = SHEET_SCHEMAS.Food_Logs;
    var ss = getSpreadsheet_(config);
    var sheet = getSheetOrThrow_(ss, schemaDef.name);
    var resolved = resolveHeaderMap_(sheet, schemaDef);
    var pkCol = resolved.map[normalizeHeader_(schemaDef.pk)];
    var rowIdx = findRowByPrimaryKey_(sheet, pkCol, targetId);
    if (rowIdx === -1) {
      throw makeAppError("NOT_FOUND", "Food log entry not found: " + targetId);
    }

    var existingRaw = sheet.getRange(rowIdx, 1, 1, resolved.width).getValues()[0];
    var existing = rowToObject_(existingRaw, resolved.map, schemaDef);
    var mergedInput = {
      log_date: patch.log_date !== undefined ? patch.log_date : existing.log_date,
      meal_slot: patch.meal_slot !== undefined ? patch.meal_slot : existing.meal_slot,
      food_name: patch.food_name !== undefined ? patch.food_name : existing.food_name,
      brand_context: patch.brand_context !== undefined ? patch.brand_context : existing.brand_context,
      serving_desc: patch.serving_desc !== undefined ? patch.serving_desc : existing.serving_desc,
      calories_kcal: patch.calories_kcal !== undefined ? patch.calories_kcal : existing.calories_kcal,
      protein_g: patch.protein_g !== undefined ? patch.protein_g : existing.protein_g,
      carbs_g: patch.carbs_g !== undefined ? patch.carbs_g : existing.carbs_g,
      fat_g: patch.fat_g !== undefined ? patch.fat_g : existing.fat_g,
      entry_source: patch.entry_source !== undefined ? patch.entry_source : existing.entry_source,
      confidence: patch.confidence !== undefined ? patch.confidence : existing.confidence,
      source_url: patch.source_url !== undefined ? patch.source_url : existing.source_url,
      notes: patch.notes !== undefined ? patch.notes : existing.notes,
    };
    var clean = validateEntryFields_(mergedInput);
    var nowTs = formatManilaTimestamp_(new Date());

    var updated = {
      entry_id: targetId,
      schema_version: SCHEMA_VERSION,
      log_date: clean.log_date,
      meal_slot: clean.meal_slot,
      food_name: clean.food_name,
      brand_context: clean.brand_context,
      serving_desc: clean.serving_desc,
      calories_kcal: clean.calories_kcal,
      protein_g: clean.protein_g,
      carbs_g: clean.carbs_g,
      fat_g: clean.fat_g,
      entry_source: clean.entry_source,
      confidence: clean.confidence,
      source_url: clean.source_url,
      notes: clean.notes,
      created_at_mnl: existing.created_at_mnl,
      updated_at_mnl: nowTs,
      is_deleted: existing.is_deleted || "FALSE",
    };

    var rowValues = objectToRow_(updated, resolved.map, resolved.width, existingRaw);
    applyPlainTextDateFormats_(sheet, resolved.map, schemaDef, rowIdx, 1);
    sheet.getRange(rowIdx, 1, 1, resolved.width).setValues([rowValues]);

    var readBackRaw = sheet.getRange(rowIdx, 1, 1, resolved.width).getValues()[0];
    var readBack = rowToObject_(readBackRaw, resolved.map, schemaDef);
    if (readBack.entry_id !== targetId || readBack.updated_at_mnl !== nowTs) {
      throw makeAppError("WRITE_VERIFICATION_FAILED", "Food_Logs update verification failed.");
    }
    return readBack;
  });
}

function setEntryDeletedFlag_(config, entryId, flagValue) {
  var targetId = String(entryId || "").trim();
  if (!targetId) {
    throw makeAppError("INVALID_PAYLOAD", "entry_id is required.");
  }
  return withScriptLock_(function () {
    var schemaDef = SHEET_SCHEMAS.Food_Logs;
    var ss = getSpreadsheet_(config);
    var sheet = getSheetOrThrow_(ss, schemaDef.name);
    var resolved = resolveHeaderMap_(sheet, schemaDef);
    var pkCol = resolved.map[normalizeHeader_(schemaDef.pk)];
    var rowIdx = findRowByPrimaryKey_(sheet, pkCol, targetId);
    if (rowIdx === -1) {
      throw makeAppError("NOT_FOUND", "Food log entry not found: " + targetId);
    }

    var existingRaw = sheet.getRange(rowIdx, 1, 1, resolved.width).getValues()[0];
    var nowTs = formatManilaTimestamp_(new Date());
    var rowValues = objectToRow_(
      { is_deleted: flagValue, updated_at_mnl: nowTs },
      resolved.map,
      resolved.width,
      existingRaw
    );
    applyPlainTextDateFormats_(sheet, resolved.map, schemaDef, rowIdx, 1);
    sheet.getRange(rowIdx, 1, 1, resolved.width).setValues([rowValues]);

    var readBackRaw = sheet.getRange(rowIdx, 1, 1, resolved.width).getValues()[0];
    var readBack = rowToObject_(readBackRaw, resolved.map, schemaDef);
    if (readBack.entry_id !== targetId || readBack.is_deleted !== flagValue) {
      throw makeAppError("WRITE_VERIFICATION_FAILED", "Food_Logs delete/restore verification failed.");
    }
    return readBack;
  });
}

function repoDeleteEntry_(config, entryId) {
  return setEntryDeletedFlag_(config, entryId, "TRUE");
}

function repoRestoreEntry_(config, entryId) {
  return setEntryDeletedFlag_(config, entryId, "FALSE");
}

function repoUpsertStaple_(config, stapleInput) {
  if (!stapleInput || typeof stapleInput !== "object") {
    throw makeAppError("INVALID_PAYLOAD", "staple must be an object.");
  }
  var foodName = String(stapleInput.food_name || "").trim();
  if (!foodName) {
    throw makeAppError("INVALID_PAYLOAD", "staple.food_name must be a non-empty string.");
  }
  var defaultMealSlot = stapleInput.default_meal_slot || "lunch";
  if (MEAL_SLOT_IDS.indexOf(defaultMealSlot) === -1) {
    throw makeAppError("INVALID_PAYLOAD", "Invalid default_meal_slot: " + String(defaultMealSlot));
  }

  return withScriptLock_(function () {
    var schemaDef = SHEET_SCHEMAS.Staples_Library;
    var ss = getSpreadsheet_(config);
    var sheet = getSheetOrThrow_(ss, schemaDef.name);
    var resolved = resolveHeaderMap_(sheet, schemaDef);
    var pkCol = resolved.map[normalizeHeader_(schemaDef.pk)];

    var requestedId = stapleInput.staple_id ? String(stapleInput.staple_id).trim() : "";
    var existingRowIdx = requestedId ? findRowByPrimaryKey_(sheet, pkCol, requestedId) : -1;
    var targetRowIdx = existingRowIdx !== -1
      ? existingRowIdx
      : Math.max(2, findLastUsedRowByPrimaryKey_(sheet, pkCol) + 1);
    var existingRaw = existingRowIdx !== -1
      ? sheet.getRange(existingRowIdx, 1, 1, resolved.width).getValues()[0]
      : null;

    var stapleId = requestedId || shortId_("stp");
    var nowTs = formatManilaTimestamp_(new Date());
    var useCount = stapleInput.use_count !== undefined
      ? Math.round(requireFiniteNonNeg_(stapleInput.use_count, "use_count"))
      : (existingRaw ? Number(rowToObject_(existingRaw, resolved.map, schemaDef).use_count) || 0 : 0);

    var record = {
      staple_id: stapleId,
      schema_version: SCHEMA_VERSION,
      food_name: foodName,
      brand_context: String(stapleInput.brand_context || "").trim(),
      default_serving: String(stapleInput.default_serving || "").trim(),
      calories_kcal: Math.round(requireFiniteNonNeg_(stapleInput.calories_kcal, "calories_kcal")),
      protein_g: round1Gs_(requireFiniteNonNeg_(stapleInput.protein_g, "protein_g")),
      carbs_g: round1Gs_(requireFiniteNonNeg_(stapleInput.carbs_g, "carbs_g")),
      fat_g: round1Gs_(requireFiniteNonNeg_(stapleInput.fat_g, "fat_g")),
      default_meal_slot: defaultMealSlot,
      use_count: useCount,
      is_active: toBooleanText_(stapleInput.is_active, true),
      updated_at_mnl: nowTs,
    };

    var rowValues = objectToRow_(record, resolved.map, resolved.width, existingRaw);
    applyPlainTextDateFormats_(sheet, resolved.map, schemaDef, targetRowIdx, 1);
    sheet.getRange(targetRowIdx, 1, 1, resolved.width).setValues([rowValues]);

    var readBackRaw = sheet.getRange(targetRowIdx, 1, 1, resolved.width).getValues()[0];
    var readBack = rowToObject_(readBackRaw, resolved.map, schemaDef);
    if (readBack.staple_id !== stapleId || readBack.updated_at_mnl !== nowTs) {
      throw makeAppError("WRITE_VERIFICATION_FAILED", "Staples_Library write verification failed.");
    }
    return readBack;
  });
}

function repoSaveGoals_(config, goalsInput) {
  if (!goalsInput || typeof goalsInput !== "object") {
    throw makeAppError("INVALID_PAYLOAD", "goals must be an object.");
  }
  var effectiveFrom = goalsInput.effective_from
    ? normalizeCellDateValue_(goalsInput.effective_from, false)
    : formatManilaDate_(new Date());
  if (!isValidDateStringGs_(effectiveFrom)) {
    throw makeAppError("INVALID_PAYLOAD", "effective_from must be a valid YYYY-MM-DD calendar date.");
  }
  if (goalsInput.sex !== undefined && goalsInput.sex !== "" && SEX_VALUES.indexOf(goalsInput.sex) === -1) {
    throw makeAppError("INVALID_PAYLOAD", "sex must be 'male' or 'female'.");
  }
  if (
    goalsInput.activity_level !== undefined &&
    goalsInput.activity_level !== "" &&
    ACTIVITY_LEVEL_IDS.indexOf(goalsInput.activity_level) === -1
  ) {
    throw makeAppError("INVALID_PAYLOAD", "Invalid activity_level: " + String(goalsInput.activity_level));
  }

  return withScriptLock_(function () {
    var schemaDef = SHEET_SCHEMAS.User_Goals;
    var ss = getSpreadsheet_(config);
    var sheet = getSheetOrThrow_(ss, schemaDef.name);
    var resolved = resolveHeaderMap_(sheet, schemaDef);
    var pkCol = resolved.map[normalizeHeader_(schemaDef.pk)];
    var nextRow = Math.max(2, findLastUsedRowByPrimaryKey_(sheet, pkCol) + 1);

    var compactDate = effectiveFrom.replace(/-/g, "");
    var goalId = goalsInput.goal_id ? String(goalsInput.goal_id).trim() : shortId_("goal_v1_" + compactDate);
    var nowTs = formatManilaTimestamp_(new Date());

    var deltaRaw = goalsInput.goal_delta_kcal;
    var deltaNum = deltaRaw === undefined || deltaRaw === null || deltaRaw === "" ? 0 : Number(deltaRaw);
    if (!Number.isFinite(deltaNum)) {
      throw makeAppError("INVALID_PAYLOAD", "goal_delta_kcal must be a finite number.");
    }

    var record = {
      goal_id: goalId,
      schema_version: SCHEMA_VERSION,
      effective_from: effectiveFrom,
      age: goalsInput.age !== undefined && goalsInput.age !== "" && goalsInput.age !== null ? Math.round(requireFiniteNonNeg_(goalsInput.age, "age")) : "",
      sex: goalsInput.sex || "",
      weight_kg: goalsInput.weight_kg !== undefined && goalsInput.weight_kg !== "" && goalsInput.weight_kg !== null ? requireFiniteNonNeg_(goalsInput.weight_kg, "weight_kg") : "",
      height_cm: goalsInput.height_cm !== undefined && goalsInput.height_cm !== "" && goalsInput.height_cm !== null ? requireFiniteNonNeg_(goalsInput.height_cm, "height_cm") : "",
      activity_level: goalsInput.activity_level || "",
      goal_delta_kcal: Math.round(deltaNum),
      is_manual_override: toBooleanText_(goalsInput.is_manual_override, false),
      target_calories: Math.round(requireFiniteNonNeg_(goalsInput.target_calories, "target_calories")),
      target_protein_g: Math.round(requireFiniteNonNeg_(goalsInput.target_protein_g, "target_protein_g")),
      target_carbs_g: Math.round(requireFiniteNonNeg_(goalsInput.target_carbs_g, "target_carbs_g")),
      target_fat_g: Math.round(requireFiniteNonNeg_(goalsInput.target_fat_g, "target_fat_g")),
      updated_at_mnl: nowTs,
    };

    var rowValues = objectToRow_(record, resolved.map, resolved.width, null);
    applyPlainTextDateFormats_(sheet, resolved.map, schemaDef, nextRow, 1);
    sheet.getRange(nextRow, 1, 1, resolved.width).setValues([rowValues]);

    var readBackRaw = sheet.getRange(nextRow, 1, 1, resolved.width).getValues()[0];
    var readBack = rowToObject_(readBackRaw, resolved.map, schemaDef);
    if (readBack.goal_id !== goalId || readBack.effective_from !== effectiveFrom) {
      throw makeAppError("WRITE_VERIFICATION_FAILED", "User_Goals write verification failed.");
    }
    return readBack;
  });
}

function repoAppendUsageLog_(config, usageRow) {
  return withScriptLock_(function () {
    var schemaDef = SHEET_SCHEMAS.Usage_Log;
    var ss = getSpreadsheet_(config);
    var sheet = getSheetOrThrow_(ss, schemaDef.name);
    var resolved = resolveHeaderMap_(sheet, schemaDef);
    var pkCol = resolved.map[normalizeHeader_(schemaDef.pk)];
    var nextRow = Math.max(2, findLastUsedRowByPrimaryKey_(sheet, pkCol) + 1);

    ensureGridCapacity_(sheet, resolved.map, schemaDef, nextRow);

    var runId = usageRow.run_id ? String(usageRow.run_id).trim() : shortId_("run");
    var nowTs = formatManilaTimestamp_(new Date());

    var record = {
      run_id: runId,
      timestamp_mnl: nowTs,
      action: String(usageRow.action || "lookup_food"),
      model_id: String(usageRow.model_id || config.GEMINI_MODEL_ID || DEFAULT_MODEL_ID),
      prompt_tokens: Math.max(0, Math.floor(Number(usageRow.prompt_tokens) || 0)),
      candidates_tokens: Math.max(0, Math.floor(Number(usageRow.candidates_tokens) || 0)),
      thoughts_tokens: Math.max(0, Math.floor(Number(usageRow.thoughts_tokens) || 0)),
      billable_output_tokens: Math.max(0, Math.floor(Number(usageRow.billable_output_tokens) || 0)),
      surfaced_search_queries: Math.max(0, Math.floor(Number(usageRow.surfaced_search_queries) || 0)),
      est_token_cost_usd:
        typeof usageRow.est_token_cost_usd === "number" && Number.isFinite(usageRow.est_token_cost_usd)
          ? usageRow.est_token_cost_usd
          : "",
      http_status: Number.isFinite(Number(usageRow.http_status)) ? Math.floor(Number(usageRow.http_status)) : 0,
      error_code: String(usageRow.error_code || ""),
    };

    var rowValues = objectToRow_(record, resolved.map, resolved.width, null);
    applyPlainTextDateFormats_(sheet, resolved.map, schemaDef, nextRow, 1);
    sheet.getRange(nextRow, 1, 1, resolved.width).setValues([rowValues]);

    var readBackRaw = sheet.getRange(nextRow, 1, 1, resolved.width).getValues()[0];
    var readBack = rowToObject_(readBackRaw, resolved.map, schemaDef);
    if (readBack.run_id !== runId) {
      throw makeAppError("WRITE_VERIFICATION_FAILED", "Usage_Log write verification failed.");
    }
    return readBack;
  });
}
