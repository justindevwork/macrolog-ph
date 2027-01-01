import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import {
  DEFAULT_MODEL_ID,
  MODEL_PRICING_USD_PER_1M,
  SCHEMA_VERSION,
} from "../core/constants.js";
import { aggregateMonthCalendar, aggregateWeeklyReport } from "../core/weekly.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const gsFiles = [
  "00_Config.gs",
  "01_SheetRepo.gs",
  "02_GeminiClient.gs",
  "03_WebAppRouter.gs",
];

const gsSources = gsFiles.map((name) => ({
  name,
  code: readFileSync(path.join(rootDir, "apps-script", name), "utf8"),
}));

const sharedSchema = JSON.parse(
  readFileSync(path.join(rootDir, "shared", "FOOD_LOOKUP_RESPONSE_SCHEMA.json"), "utf8"),
);
const sharedPromptMd = readFileSync(
  path.join(rootDir, "shared", "PROMPT_FOOD_LOOKUP_V1.md"),
  "utf8",
);

function formatWithTz(date, tz, pattern) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  const yyyy = get("year");
  const mm = get("month");
  const dd = get("day");
  const rawHour = get("hour");
  const hh = rawHour === "24" ? "00" : rawHour;
  const min = get("minute");
  const ss = get("second");
  if (pattern === "yyyy-MM-dd") {
    return `${yyyy}-${mm}-${dd}`;
  }
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

class MockRange {
  constructor(sheet, row, col, numRows, numCols) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.numRows = numRows;
    this.numCols = numCols;
  }

  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r += 1) {
      const rowIdx = this.row - 1 + r;
      const line = [];
      for (let c = 0; c < this.numCols; c += 1) {
        const colIdx = this.col - 1 + c;
        const val = this.sheet.grid[rowIdx]?.[colIdx];
        line.push(val === undefined ? "" : val);
      }
      out.push(line);
    }
    return out;
  }

  setValues(values) {
    for (let r = 0; r < values.length; r += 1) {
      const rowIdx = this.row - 1 + r;
      if (!this.sheet.grid[rowIdx]) {
        this.sheet.grid[rowIdx] = [];
      }
      for (let c = 0; c < values[r].length; c += 1) {
        const colIdx = this.col - 1 + c;
        let val = values[r][c];
        // Simulate real Google Sheets Automatic cell coercion when not formatted as Plain Text (@)
        const cellFmt = this.sheet.formats[rowIdx]?.[colIdx];
        if (cellFmt !== "@" && typeof val === "string") {
          if (val === "TRUE") val = true;
          else if (val === "FALSE") val = false;
          else if (/^\d+\.\d+$/.test(val)) val = Number(val);
        }
        if (
          this.sheet.corruptOnWrite &&
          this.sheet.corruptOnWrite(this.sheet.name, rowIdx + 1, colIdx + 1, val)
        ) {
          val = "CORRUPTED_VALUE";
        }
        this.sheet.grid[rowIdx][colIdx] = val;
      }
    }
    return this;
  }

  setNumberFormat(fmt) {
    for (let r = 0; r < this.numRows; r += 1) {
      const rowIdx = this.row - 1 + r;
      if (!this.sheet.formats[rowIdx]) {
        this.sheet.formats[rowIdx] = [];
      }
      for (let c = 0; c < this.numCols; c += 1) {
        const colIdx = this.col - 1 + c;
        this.sheet.formats[rowIdx][colIdx] = fmt;
      }
    }
    return this;
  }

  clearContent() {
    for (let r = 0; r < this.numRows; r += 1) {
      const rowIdx = this.row - 1 + r;
      if (!this.sheet.grid[rowIdx]) continue;
      for (let c = 0; c < this.numCols; c += 1) {
        const colIdx = this.col - 1 + c;
        this.sheet.grid[rowIdx][colIdx] = "";
      }
    }
    return this;
  }

  getNumberFormats() {
    const out = [];
    for (let r = 0; r < this.numRows; r += 1) {
      const rowIdx = this.row - 1 + r;
      const line = [];
      for (let c = 0; c < this.numCols; c += 1) {
        const colIdx = this.col - 1 + c;
        line.push(this.sheet.formats[rowIdx]?.[colIdx] ?? "");
      }
      out.push(line);
    }
    return out;
  }
}

class MockSheet {
  constructor(name, { maxRows = 1000, maxColumns = 26, rows = [], inflatedLastRow = null, corruptOnWrite = null } = {}) {
    this.name = name;
    this.maxRows = maxRows;
    this.maxColumns = maxColumns;
    this.grid = rows.map((r) => [...r]);
    this.formats = [];
    this.inflatedLastRow = inflatedLastRow;
    this.corruptOnWrite = corruptOnWrite;
    this.insertRowsCalls = [];
    this.clearContentsCalls = 0;
  }

  getName() {
    return this.name;
  }

  getMaxRows() {
    return this.maxRows;
  }

  getMaxColumns() {
    return this.maxColumns;
  }

  getLastColumn() {
    let maxCol = 0;
    for (const row of this.grid) {
      if (!row) continue;
      for (let c = row.length - 1; c >= 0; c -= 1) {
        if (row[c] !== "" && row[c] !== undefined && row[c] !== null) {
          if (c + 1 > maxCol) maxCol = c + 1;
          break;
        }
      }
    }
    return maxCol;
  }

  getLastRow() {
    if (this.inflatedLastRow !== null) {
      return this.inflatedLastRow;
    }
    for (let r = this.grid.length - 1; r >= 0; r -= 1) {
      const row = this.grid[r];
      if (row && row.some((v) => v !== "" && v !== undefined && v !== null)) {
        return r + 1;
      }
    }
    return 0;
  }

  getRange(row, col, numRows = 1, numCols = 1) {
    if (row < 1 || col < 1 || row + numRows - 1 > this.maxRows || col + numCols - 1 > this.maxColumns) {
      throw new RangeError(
        `MockSheet(${this.name}): out of bounds range row=${row} col=${col} numRows=${numRows} numCols=${numCols} max=${this.maxRows}x${this.maxColumns}`,
      );
    }
    return new MockRange(this, row, col, numRows, numCols);
  }

  insertRowsAfter(afterPosition, howMany) {
    this.insertRowsCalls.push({ afterPosition, howMany });
    this.maxRows += howMany;
  }

  clearContents() {
    this.clearContentsCalls += 1;
    this.grid = [];
  }
}

function loadAppsScriptHarness({
  properties = {
    GEMINI_API_KEY: "test-gemini-secret-key",
    APP_SECRET: "test-app-secret-token",
    SPREADSHEET_ID: "sheet_id_12345",
  },
  fetchMock = null,
  initialSheets = {},
  lockFails = false,
  corruptOnWrite = null,
  nowIso = "2027-01-04T04:00:00.000Z", // 2027-01-04 12:00:00 Asia/Manila (Monday)
} = {}) {
  const sheets = new Map();
  for (const [name, config] of Object.entries(initialSheets)) {
    sheets.set(name, config instanceof MockSheet ? config : new MockSheet(name, { ...config, corruptOnWrite }));
  }

  const fetchCalls = [];
  const sleepCalls = [];
  const lockStats = { tryLockCalls: 0, releaseCalls: 0 };

  const FixedDate = class extends Date {
    constructor(...args) {
      if (args.length === 0) {
        super(nowIso);
      } else {
        super(...args);
      }
    }
    static now() {
      return new Date(nowIso).getTime();
    }
  };

  const sandbox = {
    Date: FixedDate,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    JSON,
    RegExp,
    Error,
    console,
    decodeURIComponent,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperties: () => ({ ...properties }),
        getProperty: (k) => (Object.hasOwn(properties, k) ? properties[k] : null),
      }),
    },
    SpreadsheetApp: {
      openById: (id) => {
        if (id !== properties.SPREADSHEET_ID) {
          throw new Error(`Unexpected spreadsheet ID: ${id}`);
        }
        return {
          getSheetByName: (name) => sheets.get(name) ?? null,
          insertSheet: (name) => {
            const sheet = new MockSheet(name, { corruptOnWrite });
            sheets.set(name, sheet);
            return sheet;
          },
        };
      },
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          lockStats.tryLockCalls += 1;
          return !lockFails;
        },
        releaseLock: () => {
          lockStats.releaseCalls += 1;
        },
      }),
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        fetchCalls.push({ url, options });
        if (typeof fetchMock === "function") {
          return fetchMock(url, options, fetchCalls.length);
        }
        throw new Error("Unexpected UrlFetchApp.fetch call");
      },
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (text) => ({
        _text: text,
        _mimeType: null,
        setMimeType(mt) {
          this._mimeType = mt;
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    Utilities: {
      formatDate: (date, tz, pattern) => formatWithTz(date, tz, pattern),
      sleep: (ms) => {
        sleepCalls.push(ms);
      },
      getUuid: () => randomUUID(),
    },
  };

  vm.createContext(sandbox);
  for (const file of gsSources) {
    vm.runInContext(file.code, sandbox, { filename: file.name });
  }

  function post(body) {
    const out = sandbox.doPost({
      postData: {
        contents: typeof body === "string" ? body : JSON.stringify(body),
      },
    });
    return JSON.parse(out.getContent());
  }

  function get() {
    return JSON.parse(sandbox.doGet().getContent());
  }

  return { sandbox, sheets, fetchCalls, sleepCalls, lockStats, post, get };
}

function makeGeminiSuccessEnvelope(resultObj, { usageMetadata, groundingMetadata } = {}) {
  return {
    getResponseCode: () => 200,
    getContentText: () =>
      JSON.stringify({
        candidates: [
          {
            content: { parts: [{ text: JSON.stringify(resultObj) }] },
            groundingMetadata: groundingMetadata ?? {
              searchEntryPoint: {
                renderedContent: '<div class="search-chip">Google Search</div>',
              },
              webSearchQueries: ["Jollibee Philippines nutrition"],
              groundingChunks: [
                { web: { title: "Jollibee Official", uri: "https://www.jollibee.com.ph/nutrition" } },
                { web: { title: "Bad Image Proxy", uri: "https://shop.example.com/_next/image?url=pic.jpg" } },
                { web: { title: "Unsafe JS", uri: "javascript:alert(1)" } },
              ],
            },
          },
        ],
        usageMetadata: usageMetadata ?? {
          promptTokenCount: 1143,
          candidatesTokenCount: 738,
          thoughtsTokenCount: 1667,
          totalTokenCount: 3548,
        },
      }),
    getHeaders: () => ({}),
  };
}

function makeSampleLookupResult(overrides = {}) {
  return {
    schema_version: SCHEMA_VERSION,
    turn_type: "initial_lookup",
    assistant_reply: "Matched Jollibee 1pc Spicy Chickenjoy with regular rice.",
    clarifying_question: "",
    candidates: [
      {
        candidate_id: "cand_1",
        food_name: "Jollibee 1pc Spicy Chickenjoy + Regular Rice",
        brand_or_source_context: "Jollibee Philippines",
        serving_description: "1 piece thigh + 1 cup cooked rice",
        calories_kcal: 630,
        protein_g: 32.0,
        carbs_g: 60.0,
        fat_g: 28.0,
        confidence: "medium",
        portion_assumptions: "PH regular serving",
        source_label: "Jollibee Official Nutrition",
        source_url: "https://shop.example.com/_next/image?url=bad.jpg",
      },
    ],
    search_needed_rationale: "Searched PH chain nutrition",
    integrity_flag: "ok",
    ...overrides,
  };
}

describe("apps-script contract tests (VM-executed verbatim .gs files)", () => {
  it("enforces config manifest missing keys, DEFAULT_MODEL_ID fallback, and URL normalization", () => {
    const hMissing = loadAppsScriptHarness({ properties: { GEMINI_API_KEY: "only-one" } });
    const res = hMissing.post({ schema_version: "1.0", token: "x", action: "bootstrap" });
    assert.equal(res.ok, false);
    assert.equal(res.error_code, "MISSING_CONFIG");
    assert.deepEqual(res.details.missing_keys, ["APP_SECRET", "SPREADSHEET_ID"]);

    const h = loadAppsScriptHarness();
    const cfg = h.sandbox.getRuntimeConfig();
    assert.equal(cfg.GEMINI_MODEL_ID, DEFAULT_MODEL_ID);
    assert.equal(
      h.sandbox.buildGeminiGenerateContentUrl(
        "https://generativelanguage.googleapis.com/v1beta///",
        "/models/gemini-3.5-flash-lite/",
      ),
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
    );
  });

  it("setupSheets() is idempotent across all 5 tabs and preserves existing data", () => {
    const h = loadAppsScriptHarness();
    const first = h.sandbox.setupSheets();
    assert.equal(first.ok, true);
    assert.equal(h.sheets.size, 5);
    for (const tab of ["Food_Logs", "Staples_Library", "User_Goals", "Usage_Log", "SOP_README"]) {
      assert.ok(h.sheets.has(tab), `missing tab ${tab}`);
    }

    // Plain-text '@' format applied to log_date (col 3) on Food_Logs
    const foodSheet = h.sheets.get("Food_Logs");
    assert.equal(foodSheet.getRange(2, 3, 1, 1).getNumberFormats()[0][0], "@");

    // Log a row, then re-run setupSheets() -> row preserved, SOP_README rewritten cleanly
    h.sandbox.repoLogEntry_(h.sandbox.getRuntimeConfig(), {
      log_date: "2027-01-04",
      meal_slot: "lunch",
      food_name: "Test Meal",
      calories_kcal: 500,
      protein_g: 30,
      carbs_g: 50,
      fat_g: 20,
      entry_source: "manual",
      confidence: "user_exact",
    });

    const sopBefore = h.sheets.get("SOP_README").getLastRow();
    h.sandbox.setupSheets();
    assert.equal(h.sheets.get("SOP_README").getLastRow(), sopBefore);
    assert.equal(h.sheets.get("SOP_README").clearContentsCalls, 2);
    assert.equal(h.sandbox.repoGetAllFoodLogs_(h.sandbox.getRuntimeConfig()).length, 1);
  });

  it("validates headers BEFORE empty-row exit and ignores inflated getLastRow()", () => {
    // Totally blank Food_Logs tab must throw MISSING_SHEET_HEADERS instead of returning []
    const hBlank = loadAppsScriptHarness({
      initialSheets: { Food_Logs: new MockSheet("Food_Logs", { rows: [] }) },
    });
    assert.throws(
      () => hBlank.sandbox.repoGetAllFoodLogs_(hBlank.sandbox.getRuntimeConfig()),
      (err) => err.code === "MISSING_SHEET_HEADERS",
    );

    // Inflated getLastRow() = 1000 (checkboxes/formatting) must NOT push append to row 1001
    const h = loadAppsScriptHarness();
    h.sandbox.setupSheets();
    const foodSheet = h.sheets.get("Food_Logs");
    foodSheet.inflatedLastRow = 1000;

    const saved = h.sandbox.repoLogEntry_(h.sandbox.getRuntimeConfig(), {
      log_date: "2027-01-04",
      meal_slot: "dinner",
      food_name: "Yakski BBQ",
      calories_kcal: 660,
      protein_g: 31,
      carbs_g: 63,
      fat_g: 30.4,
      entry_source: "manual",
      confidence: "medium",
    });
    // Row 2 must hold the appended record, not row 1001
    assert.equal(foodSheet.getRange(2, 1, 1, 1).getValues()[0][0], saved.entry_id);
  });

  it("proactively expands Food_Logs and Usage_Log by +500 rows before maxRows - 20", () => {
    const h = loadAppsScriptHarness();
    h.sandbox.setupSheets();
    const cfg = h.sandbox.getRuntimeConfig();

    const foodSheet = h.sheets.get("Food_Logs");
    // Fill PK column A through row 980 so nextRow = 981 > 1000 - 20
    for (let r = 2; r <= 980; r += 1) {
      foodSheet.grid[r - 1] = [`log_seed_${r}`];
    }
    h.sandbox.repoLogEntry_(cfg, {
      log_date: "2027-01-04",
      meal_slot: "snacks",
      food_name: "Rollover Test",
      calories_kcal: 150,
      protein_g: 10,
      carbs_g: 15,
      fat_g: 5,
      entry_source: "manual",
      confidence: "user_exact",
    });
    assert.equal(foodSheet.getMaxRows(), 1500);
    assert.deepEqual(foodSheet.insertRowsCalls, [{ afterPosition: 1000, howMany: 500 }]);
    assert.equal(foodSheet.getRange(1001, 3, 1, 1).getNumberFormats()[0][0], "@");

    const usageSheet = h.sheets.get("Usage_Log");
    for (let r = 2; r <= 980; r += 1) {
      usageSheet.grid[r - 1] = [`run_seed_${r}`];
    }
    h.sandbox.repoAppendUsageLog_(cfg, {
      action: "lookup_food",
      model_id: DEFAULT_MODEL_ID,
      prompt_tokens: 100,
      candidates_tokens: 50,
      thoughts_tokens: 20,
      billable_output_tokens: 70,
      surfaced_search_queries: 1,
      est_token_cost_usd: 0.000205,
      http_status: 200,
      error_code: "",
    });
    assert.equal(usageSheet.getMaxRows(), 1500);
    assert.deepEqual(usageSheet.insertRowsCalls, [{ afterPosition: 1000, howMany: 500 }]);
    assert.equal(usageSheet.getRange(1001, 2, 1, 1).getNumberFormats()[0][0], "@");
  });

  it("normalizes coerced Sheet Date cells via Asia/Manila and matches core/weekly.js 1:1", () => {
    const h = loadAppsScriptHarness();
    h.sandbox.setupSheets();
    const cfg = h.sandbox.getRuntimeConfig();
    h.sandbox.repoSaveGoals_(cfg, {
      effective_from: "2027-01-01",
      target_calories: 2000,
      target_protein_g: 130,
      target_carbs_g: 200,
      target_fat_g: 60,
    });

    const foodSheet = h.sheets.get("Food_Logs");
    // Row 2: coerced Date sitting at UTC 2027-01-03T16:00:00Z -> Asia/Manila Monday 2027-01-04
    const coercedMonday = new Date("2027-01-03T16:00:00.000Z");
    const headers = foodSheet.grid[0];
    const makeRow = (id, dateVal, kcal, p, c, f, del = "FALSE") => {
      const obj = {
        entry_id: id,
        schema_version: "1.0",
        log_date: dateVal,
        meal_slot: "lunch",
        food_name: "Test",
        brand_context: "",
        serving_desc: "",
        calories_kcal: kcal,
        protein_g: p,
        carbs_g: c,
        fat_g: f,
        entry_source: "manual",
        confidence: "user_exact",
        source_url: "",
        notes: "",
        created_at_mnl: "2027-01-04 00:00:00",
        updated_at_mnl: "2027-01-04 00:00:00",
        is_deleted: del,
      };
      return headers.map((hdr) => obj[hdr]);
    };
    foodSheet.grid.push(makeRow("log_1", coercedMonday, 1800, 120.2, 180.4, 50.1));
    foodSheet.grid.push(makeRow("log_2", new Date("2027-01-03T15:59:59.000Z"), 1900, 100, 200, 60)); // Sunday prior week!
    foodSheet.grid.push(makeRow("log_3", "2027-01-05", 9999, 99, 99, 99, "TRUE")); // soft deleted

    const gsReport = h.sandbox.repoGetWeeklyReport_(cfg, "2027-01-06", true);
    const coreReport = aggregateWeeklyReport({
      entries: [
        { log_date: coercedMonday, calories_kcal: 1800, protein_g: 120.2, carbs_g: 180.4, fat_g: 50.1, is_deleted: "FALSE" },
        { log_date: new Date("2027-01-03T15:59:59.000Z"), calories_kcal: 1900, protein_g: 100, carbs_g: 200, fat_g: 60, is_deleted: "FALSE" },
        { log_date: "2027-01-05", calories_kcal: 9999, protein_g: 99, carbs_g: 99, fat_g: 99, is_deleted: "TRUE" },
      ],
      targets: { target_calories: 2000, target_protein_g: 130, target_carbs_g: 200, target_fat_g: 60 },
      weekStartDate: "2027-01-06",
    });

    assert.deepEqual(JSON.parse(JSON.stringify(gsReport)), coreReport);
    assert.equal(gsReport.logged_days_count, 1);
    assert.equal(gsReport.days[0].date, "2027-01-04");
  });

  it("releases LockService in finally and fails loudly on Verify-After-Write mismatch", () => {
    const hCorrupt = loadAppsScriptHarness({
      corruptOnWrite: (tabName, row) => tabName === "Food_Logs" && row === 2,
    });
    hCorrupt.sandbox.setupSheets();

    assert.throws(
      () =>
        hCorrupt.sandbox.repoLogEntry_(hCorrupt.sandbox.getRuntimeConfig(), {
          log_date: "2027-01-04",
          meal_slot: "lunch",
          food_name: "Corrupt Write",
          calories_kcal: 400,
          protein_g: 20,
          carbs_g: 40,
          fat_g: 15,
          entry_source: "manual",
          confidence: "user_exact",
        }),
      (err) => err.code === "WRITE_VERIFICATION_FAILED",
    );
    assert.equal(hCorrupt.lockStats.tryLockCalls, 1);
    assert.equal(hCorrupt.lockStats.releaseCalls, 1);

    // Orphan rollback: failed verification must clear the written row (zero ghost entries left behind)
    const afterFailed = hCorrupt.sandbox.repoGetDayLogs_(
      hCorrupt.sandbox.getRuntimeConfig(),
      "2027-01-04",
    );
    assert.equal(afterFailed.length, 0);

    // Idempotency: retrying repoLogEntry_ with the same entry_id never duplicates the row
    const hIdem = loadAppsScriptHarness();
    hIdem.sandbox.setupSheets();
    const cfg = hIdem.sandbox.getRuntimeConfig();
    const payload = {
      entry_id: "log_20270101_idem1",
      log_date: "2027-01-01",
      meal_slot: "lunch",
      food_name: "Jollibee Chickenjoy",
      calories_kcal: 386,
      protein_g: 28,
      carbs_g: 14,
      fat_g: 24,
      entry_source: "ai_grounded",
      confidence: "high",
    };
    const first = hIdem.sandbox.repoLogEntry_(cfg, payload);
    const second = hIdem.sandbox.repoLogEntry_(cfg, payload);
    assert.equal(first.entry_id, "log_20270101_idem1");
    assert.equal(second.entry_id, "log_20270101_idem1");
    assert.equal(hIdem.sandbox.repoGetDayLogs_(cfg, "2027-01-01").length, 1);
  });

  it("routes doGet and all 11 doPost actions cleanly with auth & zero secret leakage", () => {
    const h = loadAppsScriptHarness({
      fetchMock: () => makeGeminiSuccessEnvelope(makeSampleLookupResult()),
    });
    h.sandbox.setupSheets();

    // doGet healthcheck (zero secrets)
    const health = h.get();
    assert.deepEqual(health, {
      ok: true,
      schema_version: "1.0",
      server_date_mnl: "2027-01-04",
    });

    // Auth & schema guards
    const badAuth = h.post({ schema_version: "1.0", token: "wrong", action: "bootstrap" });
    assert.equal(badAuth.ok, false);
    assert.equal(badAuth.error_code, "UNAUTHORIZED");

    const badSchema = h.post({ schema_version: "2.0", token: "test-app-secret-token", action: "bootstrap" });
    assert.equal(badSchema.ok, false);
    assert.equal(badSchema.error_code, "UNSUPPORTED_SCHEMA_VERSION");

    const req = (action, payload = {}) =>
      h.post({
        schema_version: "1.0",
        token: "test-app-secret-token",
        action,
        payload,
      });

    // 1. save_goals
    const gRes = req("save_goals", {
      goals: {
        effective_from: "2027-01-01",
        age: 30,
        sex: "male",
        weight_kg: 75,
        height_cm: 175,
        activity_level: "moderate",
        goal_delta_kcal: -500,
        is_manual_override: false,
        target_calories: 2100,
        target_protein_g: 135,
        target_carbs_g: 255,
        target_fat_g: 58,
      },
    });
    assert.equal(gRes.ok, true);
    assert.equal(gRes.goals.target_calories, 2100);

    // 2. upsert_staple (insert + update)
    const s1 = req("upsert_staple", {
      staple: {
        food_name: "Whey Shake",
        calories_kcal: 120,
        protein_g: 24,
        carbs_g: 3,
        fat_g: 1,
        default_meal_slot: "snacks",
        use_count: 5,
      },
    });
    const s2 = req("upsert_staple", {
      staple: {
        food_name: "Boiled Eggs (2)",
        calories_kcal: 140,
        protein_g: 12,
        carbs_g: 1,
        fat_g: 10,
        default_meal_slot: "brunch_breakfast",
        use_count: 12,
      },
    });
    assert.equal(s1.ok, true);
    assert.equal(s2.ok, true);

    // 3. log_entry
    const logged = req("log_entry", {
      entry: {
        log_date: "2027-01-04",
        meal_slot: "lunch",
        food_name: "Chickenjoy",
        calories_kcal: 630,
        protein_g: 32,
        carbs_g: 60,
        fat_g: 28,
        entry_source: "ai_grounded",
        confidence: "medium",
      },
    });
    assert.equal(logged.ok, true);
    const id = logged.entry.entry_id;

    // 4. get_day_logs
    const day = req("get_day_logs", { log_date: "2027-01-04" });
    assert.equal(day.ok, true);
    assert.equal(day.entries.length, 1);

    // 5. update_entry
    const upd = req("update_entry", { entry_id: id, patch: { calories_kcal: 550 } });
    assert.equal(upd.ok, true);
    assert.equal(upd.entry.calories_kcal, 550);

    // 6. delete_entry
    const del = req("delete_entry", { entry_id: id });
    assert.equal(del.ok, true);
    assert.equal(del.is_deleted, "TRUE");
    assert.equal(req("get_day_logs", { log_date: "2027-01-04" }).entries.length, 0);

    // 7. restore_entry
    const rest = req("restore_entry", { entry_id: id });
    assert.equal(rest.ok, true);
    assert.equal(rest.entry.is_deleted, "FALSE");

    // 8. get_weekly_report
    const weekly = req("get_weekly_report", { week_start_date: "2027-01-04" });
    assert.equal(weekly.ok, true);
    assert.equal(weekly.report.weekly_totals.calories, 550);

    // 9. bootstrap (active staples sorted by use_count desc)
    const boot = req("bootstrap");
    assert.equal(boot.ok, true);
    assert.equal(boot.goals.target_calories, 2100);
    assert.equal(boot.staples[0].food_name, "Boiled Eggs (2)");
    assert.equal(boot.logs_last_14d.length, 1);

    // 10. lookup_food
    const look = req("lookup_food", {
      history: [{ role: "model", text: "Previous reply" }],
      user_message: "Jollibee\x00 1pc spicy",
      meal_slot: "lunch",
    });
    assert.equal(look.ok, true);
    assert.equal(look.telemetry_warning, null);

    // 11. export_debug_bundle (strictly PII-free, zero secrets)
    const dbg = req("export_debug_bundle", { limit: 10 });
    const dbgJson = JSON.stringify(dbg);
    assert.equal(dbg.ok, true);
    assert.equal(dbg.config_flags.has_gemini_api_key, true);
    assert.equal(dbg.config_flags.has_app_secret, true);
    assert.equal(dbg.usage_logs.length, 1);
    assert.ok(!dbgJson.includes("test-gemini-secret-key"));
    assert.ok(!dbgJson.includes("test-app-secret-token"));
  });

  it("enforces Gemini 3.5+ hygiene, grounding filtering, thinking-token floor, and URL sanitization", () => {
    const h = loadAppsScriptHarness({
      fetchMock: () => makeGeminiSuccessEnvelope(makeSampleLookupResult()),
    });
    h.sandbox.setupSheets();

    const res = h.post({
      schema_version: "1.0",
      token: "test-app-secret-token",
      action: "lookup_food",
      payload: {
        history: [
          { role: "user", text: "hi" },
          { role: "model", text: "prior answer" },
        ],
        user_message: "a".repeat(600), // exceeds 500 char cap
        meal_slot: "dinner",
      },
    });

    assert.equal(res.ok, true);
    assert.equal(h.fetchCalls.length, 1);

    const call = h.fetchCalls[0];
    assert.ok(!call.url.includes("?key="), "API key must not be in query string");
    assert.ok(!call.url.includes("//models/"));
    assert.equal(call.options.headers["x-goog-api-key"], "test-gemini-secret-key");

    const sentBody = JSON.parse(call.options.payload);
    assert.deepEqual(sentBody.tools, [{ google_search: {} }]);
    assert.equal(sentBody.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(sentBody.generationConfig.thinkingConfig, { thinkingLevel: "MEDIUM" });
    for (const forbidden of ["temperature", "topP", "topK", "frequencyPenalty", "presencePenalty"]) {
      assert.equal(forbidden in sentBody.generationConfig, false, `forbidden param ${forbidden}`);
    }
    // Must never end with role: "model"
    assert.equal(sentBody.contents[sentBody.contents.length - 1].role, "user");
    // user_message capped at 500 chars (plus "[Meal slot: dinner] " prefix = 20 chars)
    assert.equal(
      sentBody.contents[sentBody.contents.length - 1].parts[0].text.length,
      500 + "[Meal slot: dinner] ".length,
    );

    // Grounding filtered out /_next/image & javascript:, candidate image URL sanitized to ""
    assert.equal(res.grounding_html, '<div class="search-chip">Google Search</div>');
    assert.deepEqual(res.grounding_sources, [
      { title: "Jollibee Official", url: "https://www.jollibee.com.ph/nutrition" },
    ]);
    assert.equal(res.result.candidates[0].source_url, "");

    // Thinking-token floor logged to Usage_Log (T02 numbers: 1143 in, 738+1667=2405 out)
    assert.equal(res.usage.thoughts_tokens, 1667);
    assert.equal(res.usage.billable_output_tokens, 2405);
    assert.equal(res.usage.est_token_cost_usd, 0.006355);

    // Empty message rejected with 0 API calls
    const emptyMsg = h.post({
      schema_version: "1.0",
      token: "test-app-secret-token",
      action: "lookup_food",
      payload: { user_message: "   \x00\x07  " },
    });
    assert.equal(emptyMsg.ok, false);
    assert.equal(emptyMsg.error_code, "INVALID_PAYLOAD");
    assert.equal(h.fetchCalls.length, 1);
  });

  it("fast-fails hard-quota 429 (0 retries), retries transient 429/503, and keeps paid result if Usage_Log fails", () => {
    // Hard quota 429 -> 1 fetch, 0 sleeps
    const hHard = loadAppsScriptHarness({
      fetchMock: () => ({
        getResponseCode: () => 429,
        getContentText: () =>
          JSON.stringify({
            error: { message: "You exceeded your current quota, check billing details." },
          }),
        getHeaders: () => ({}),
      }),
    });
    hHard.sandbox.setupSheets();

    const hardRes = hHard.post({
      schema_version: "1.0",
      token: "test-app-secret-token",
      action: "lookup_food",
      payload: { user_message: "Chickenjoy" },
    });
    assert.equal(hardRes.ok, false);
    assert.equal(hardRes.error_code, "HARD_QUOTA_429");
    assert.equal(hHard.fetchCalls.length, 1);
    assert.equal(hHard.sleepCalls.length, 0);
    const hardLogs = hHard.sandbox.repoGetRecentUsageLogs_(hHard.sandbox.getRuntimeConfig(), 5);
    assert.equal(hardLogs[0].error_code, "HARD_QUOTA_429");

    // Transient 429 + 503 -> retries twice, succeeds on 3rd attempt
    const hTransient = loadAppsScriptHarness({
      fetchMock: (_url, _opts, attempt) => {
        if (attempt === 1) {
          return {
            getResponseCode: () => 429,
            getContentText: () => JSON.stringify({ error: { message: "Rate limit RPM" } }),
            getHeaders: () => ({ "Retry-After": "1" }),
          };
        }
        if (attempt === 2) {
          return {
            getResponseCode: () => 503,
            getContentText: () => "Service Unavailable",
            getHeaders: () => ({}),
          };
        }
        return makeGeminiSuccessEnvelope(makeSampleLookupResult());
      },
    });
    hTransient.sandbox.setupSheets();

    const transRes = hTransient.post({
      schema_version: "1.0",
      token: "test-app-secret-token",
      action: "lookup_food",
      payload: { user_message: "Chickenjoy" },
    });
    assert.equal(transRes.ok, true);
    assert.equal(hTransient.fetchCalls.length, 3);
    assert.deepEqual(hTransient.sleepCalls, [1000, 2500]);

    // If Usage_Log write fails after a successful 200 lookup, return result + telemetry_warning
    const hTelemetryFail = loadAppsScriptHarness({
      fetchMock: () => makeGeminiSuccessEnvelope(makeSampleLookupResult()),
      corruptOnWrite: (tabName, row) => tabName === "Usage_Log" && row >= 2,
    });
    hTelemetryFail.sandbox.setupSheets();

    const warnRes = hTelemetryFail.post({
      schema_version: "1.0",
      token: "test-app-secret-token",
      action: "lookup_food",
      payload: { user_message: "Chickenjoy" },
    });
    assert.equal(warnRes.ok, true);
    assert.equal(warnRes.telemetry_warning, "USAGE_LOG_WRITE_FAILED");
  });

  it("maintains 1:1 parity across Apps Script, core/constants.js, and shared/ specs", () => {
    const h = loadAppsScriptHarness();
    assert.equal(h.sandbox.SCHEMA_VERSION, SCHEMA_VERSION);
    assert.equal(h.sandbox.DEFAULT_MODEL_ID, DEFAULT_MODEL_ID);
    assert.deepEqual(
      JSON.parse(JSON.stringify(h.sandbox.MODEL_PRICING_USD_PER_1M)),
      JSON.parse(JSON.stringify(MODEL_PRICING_USD_PER_1M)),
    );

    const fencedMatch = /```text\n([\s\S]*?)(?:\n```|$)/.exec(sharedPromptMd);
    assert.ok(fencedMatch, "shared/PROMPT_FOOD_LOOKUP_V1.md must contain a ```text fenced block");
    assert.equal(h.sandbox.SYSTEM_PROMPT_FOOD_LOOKUP_V1, fencedMatch[1].trim());

    assert.deepEqual(
      JSON.parse(JSON.stringify(h.sandbox.FOOD_LOOKUP_RESPONSE_SCHEMA)),
      sharedSchema,
    );
  });

  it("routes get_month_summary and matches core/weekly.js aggregateMonthCalendar 1:1", () => {
    const h = loadAppsScriptHarness();
    h.sandbox.setupSheets();
    const cfg = h.sandbox.getRuntimeConfig();

    h.sandbox.repoSaveGoals_(cfg, {
      effective_from: "2026-12-01",
      target_calories: 2000,
      target_protein_g: 130,
      target_carbs_g: 200,
      target_fat_g: 60,
    });

    const entries = [
      { log_date: "2026-12-28", meal_slot: "lunch", food_name: "Meal A", calories_kcal: 2019, protein_g: 100, carbs_g: 200, fat_g: 60, entry_source: "manual", confidence: "user_exact" },
      { log_date: "2026-12-30", meal_slot: "dinner", food_name: "Meal B", calories_kcal: 1569, protein_g: 90, carbs_g: 160, fat_g: 50, entry_source: "manual", confidence: "user_exact" },
      { log_date: "2027-01-01", meal_slot: "lunch", food_name: "Meal C", calories_kcal: 916, protein_g: 60, carbs_g: 90, fat_g: 30, entry_source: "manual", confidence: "user_exact" },
    ];
    for (const e of entries) {
      h.sandbox.repoLogEntry_(cfg, e);
    }

    const res = h.post({
      schema_version: "1.0",
      token: "test-app-secret-token",
      action: "get_month_summary",
      payload: { year: 2026, month: 12 },
    });
    assert.equal(res.ok, true);

    const coreExpected = aggregateMonthCalendar({
      entries: entries.map((e) => ({ ...e, is_deleted: "FALSE" })),
      targets: { target_calories: 2000 },
      year: 2026,
      month: 12,
    });
    assert.deepEqual(JSON.parse(JSON.stringify(res.summary)), coreExpected);
  });
});
