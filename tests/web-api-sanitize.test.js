import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SCHEMA_VERSION } from "../core/constants.js";
import { apiLookupFood, callAppsScript } from "../web/src/api.js";
import {
  buildPiiFreeDebugBundle,
  extractSearchSuggestionChips,
} from "../web/src/sanitize.js";

describe("web/src/api.js & web/src/sanitize.js", () => {
  it("enforces CORS-safe POST, redirect: follow, text/plain, and JSON body shape", async () => {
    let capturedUrl = null;
    let capturedInit = null;

    const mockFetch = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ ok: true, schema_version: SCHEMA_VERSION, entries: [] });
        },
      };
    };

    const res = await callAppsScript({
      url: "https://script.google.com/macros/s/test/exec",
      token: "secret-abc",
      action: "get_day_logs",
      payload: { log_date: "2027-01-01" },
      fetchImpl: mockFetch,
    });

    assert.equal(res.ok, true);
    assert.equal(capturedUrl, "https://script.google.com/macros/s/test/exec");
    assert.equal(capturedInit.method, "POST");
    assert.equal(capturedInit.redirect, "follow");
    assert.deepEqual(capturedInit.headers, {
      "Content-Type": "text/plain;charset=utf-8",
    });

    const parsedBody = JSON.parse(capturedInit.body);
    assert.deepEqual(parsedBody, {
      schema_version: SCHEMA_VERSION,
      token: "secret-abc",
      action: "get_day_logs",
      payload: { log_date: "2027-01-01" },
    });
  });

  it("detects HTML permission pages and maps HARD_QUOTA_429 vs TRANSIENT_429 cleanly", async () => {
    const htmlFetch = async () => ({
      ok: true,
      status: 200,
      async text() {
        return "<!doctype html><html><body>Sign in</body></html>";
      },
    });
    const htmlRes = await callAppsScript({
      url: "https://script.google.com/macros/s/test/exec",
      token: "tok",
      action: "bootstrap",
      fetchImpl: htmlFetch,
    });
    assert.equal(htmlRes.ok, false);
    assert.equal(htmlRes.error_code, "INVALID_BACKEND_RESPONSE");
    assert.equal(htmlRes.retryable, false);

    const hardQuotaRes = await callAppsScript({
      url: "https://script.google.com/macros/s/test/exec",
      token: "tok",
      action: "lookup_food",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            ok: false,
            error_code: "HARD_QUOTA_429",
            message: "Quota exhausted",
          });
        },
      }),
    });
    assert.equal(hardQuotaRes.ok, false);
    assert.equal(hardQuotaRes.error_code, "HARD_QUOTA_429");
    assert.equal(hardQuotaRes.retryable, false);

    const transientRes = await callAppsScript({
      url: "https://script.google.com/macros/s/test/exec",
      token: "tok",
      action: "lookup_food",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            ok: false,
            error_code: "TRANSIENT_429",
            message: "Rate limited",
          });
        },
      }),
    });
    assert.equal(transientRes.ok, false);
    assert.equal(transientRes.error_code, "TRANSIENT_429");
    assert.equal(transientRes.retryable, true);
  });

  it("validates lookup_food response schema and filters unsafe grounding_sources", async () => {
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          ok: true,
          schema_version: SCHEMA_VERSION,
          result: {
            schema_version: SCHEMA_VERSION,
            turn_type: "initial_lookup",
            assistant_reply: "Matched Jollibee Chickenjoy.",
            clarifying_question: "",
            candidates: [
              {
                candidate_id: "cand_1",
                food_name: "Jollibee 1pc Spicy Chickenjoy",
                brand_or_source_context: "Jollibee Philippines",
                serving_description: "1 piece",
                calories_kcal: 320,
                protein_g: 22,
                carbs_g: 12,
                fat_g: 20,
                confidence: "high",
                portion_assumptions: "Official PH nutrition.",
                source_label: "Jollibee",
                source_url: "https://www.jollibee.com.ph/menu",
              },
            ],
            search_needed_rationale: "Searched official PH nutrition.",
            integrity_flag: "ok",
          },
          grounding_html: "",
          grounding_sources: [
            { title: "Valid", url: "https://www.jollibee.com.ph/menu" },
            { title: "Bad", url: "javascript:alert(1)" },
            { title: "Img", url: "https://cdn.example.com/photo.jpg" },
          ],
        });
      },
    });

    const res = await apiLookupFood(
      { apps_script_url: "https://script.google.com/macros/s/test/exec", app_secret: "tok" },
      { history: [], user_message: "1pc spicy chickenjoy", meal_slot: "lunch" },
      { fetchImpl: mockFetch },
    );
    assert.equal(res.ok, true);
    assert.equal(res.data.grounding_sources.length, 1);
    assert.equal(res.data.grounding_sources[0].url, "https://www.jollibee.com.ph/menu");
  });

  it("extracts safe Google Search Suggestion chips and strips scripts, styles, and XSS links", () => {
    const rawHtml = `
      <style>.chip { color: red; } body { display: none; }</style>
      <script>window.evil = true;</script>
      <div class="container">
        <a href="https://www.google.com/search?q=Jollibee+PH+nutrition" onclick="alert(1)">Jollibee PH nutrition</a>
        <a href="javascript:alert('xss')">Evil link</a>
        <a href="https://cdn.example.com/_next/image?url=foo.png">Proxy image</a>
        <a href="https://fatsecret.com.ph/calories">FatSecret &amp; Co.</a>
        <a href="https://www.google.com/search?q=Jollibee+PH+nutrition">Duplicate</a>
      </div>
      <script>unclosed
    `;
    const chips = extractSearchSuggestionChips(rawHtml);
    assert.equal(chips.length, 2);
    assert.deepEqual(chips[0], {
      label: "Jollibee PH nutrition",
      url: "https://www.google.com/search?q=Jollibee+PH+nutrition",
    });
    assert.deepEqual(chips[1], {
      label: "FatSecret & Co.",
      url: "https://fatsecret.com.ph/calories",
    });
  });

  it("builds a strictly PII-free and secret-free debug bundle", () => {
    const bundle = buildPiiFreeDebugBundle({
      configPresence: { has_apps_script_url: true, has_app_secret: true },
      storageSummary: {
        schema_version: SCHEMA_VERSION,
        key_prefix: "macrolog_ph_v1_",
        cached_logs_count: 5,
        last_synced_mnl: "2027-01-01 12:00:00",
        cached_staples_count: 2,
        has_cached_goals: true,
        quarantine_count: 0,
      },
      serverBundle: {
        server_date_mnl: "2027-01-01",
        config_flags: {
          has_gemini_api_key: true,
          has_app_secret: true,
          has_spreadsheet_id: true,
          has_custom_model_id: false,
          active_model_id: "gemini-3.5-flash-lite",
        },
        usage_logs: [
          {
            run_id: "run_1",
            timestamp_mnl: "2027-01-01 12:00:00",
            action: "lookup_food",
            model_id: "gemini-3.5-flash-lite",
            prompt_tokens: 100,
            candidates_tokens: 50,
            thoughts_tokens: 20,
            billable_output_tokens: 70,
            surfaced_search_queries: 1,
            est_token_cost_usd: 0.0002,
            http_status: 200,
            error_code: "",
          },
        ],
      },
      online: true,
      appMeta: { viewport: "390x844" },
    });

    const json = JSON.stringify(bundle);
    assert.equal(bundle.schema_version, SCHEMA_VERSION);
    assert.equal(json.includes('"apps_script_url"'), false);
    assert.equal(json.includes('"app_secret"'), false);
    assert.equal(json.includes("food_name"), false);
    assert.equal(bundle.client.has_apps_script_url, true);
    assert.equal(bundle.server.config_flags.has_gemini_api_key, true);
    assert.equal(bundle.server.usage_logs.length, 1);
  });
});
