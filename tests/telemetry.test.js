import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DEFAULT_MODEL_ID } from "../core/constants.js";
import {
  calculateTokenCost,
  classifyApiError,
  computeTokenUsage,
} from "../core/telemetry.js";

describe("core/telemetry.js — hidden thinking-token floor, cost & error classifier", () => {
  it("computes billable output floor accurately including real T02 eval figures", () => {
    // AI_STUDIO_RESULTS.md T02: 1143 in / 738 out / 1667 think (3548 total)
    const t02 = computeTokenUsage({
      promptTokenCount: 1143,
      candidatesTokenCount: 738,
      thoughtsTokenCount: 1667,
      totalTokenCount: 3548,
    });
    assert.equal(t02.billable_output_tokens, 2405);

    // Omitted thoughtsTokenCount caught by (total - prompt) floor
    const hidden = computeTokenUsage({
      promptTokenCount: 1000,
      candidatesTokenCount: 400,
      totalTokenCount: 2500,
    });
    assert.equal(hidden.thoughts_tokens, 0);
    assert.equal(hidden.billable_output_tokens, 1500);

    // Under-reported totalTokenCount: (candidates + thoughts) wins
    const underReported = computeTokenUsage({
      promptTokenCount: 1000,
      candidatesTokenCount: 500,
      thoughtsTokenCount: 900,
      totalTokenCount: 1600,
    });
    assert.equal(underReported.billable_output_tokens, 1400);

    // Malformed total < prompt safely floors to 0
    const malformed = computeTokenUsage({
      promptTokenCount: 1000,
      candidatesTokenCount: 0,
      thoughtsTokenCount: 0,
      totalTokenCount: 200,
    });
    assert.equal(malformed.billable_output_tokens, 0);
  });

  it("calculates USD cost from synced pricing table and fails closed on unknown models", () => {
    // 1M prompt ($0.30) + 1M billable output ($2.50) = $2.80
    const oneMillion = calculateTokenCost({
      modelId: DEFAULT_MODEL_ID,
      usageMetadata: {
        promptTokenCount: 1_000_000,
        candidatesTokenCount: 400_000,
        thoughtsTokenCount: 600_000,
        totalTokenCount: 2_000_000,
      },
    });
    assert.equal(oneMillion.pricing_known, true);
    assert.equal(oneMillion.est_token_cost_usd, 2.8);

    // Real T02 cost: (1143*0.30 + 2405*2.50) / 1e6 = 0.0063554 -> 0.006355
    const t02Cost = calculateTokenCost({
      usageMetadata: {
        promptTokenCount: 1143,
        candidatesTokenCount: 738,
        thoughtsTokenCount: 1667,
        totalTokenCount: 3548,
      },
    });
    assert.equal(t02Cost.model_id, DEFAULT_MODEL_ID);
    assert.equal(t02Cost.est_token_cost_usd, 0.006355);

    const unknown = calculateTokenCost({
      modelId: "gemini-unknown-99",
      usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 200, totalTokenCount: 700 },
    });
    assert.equal(unknown.pricing_known, false);
    assert.equal(unknown.est_token_cost_usd, null);
  });

  it("separates hard-quota 429 fast-fails from transient 429/503 retries", () => {
    const hardQuotaCases = [
      { errorMessage: "You exceeded your current quota, please check your plan and billing details." },
      { errorMessage: "Daily limit reached for GenerateRequestsPerDay" },
      { errorMessage: "limit: 0 on free tier" },
      { errorMessage: "Monthly spend cap reached" },
      {
        errorBody: {
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel" }],
              },
            ],
          },
        },
      },
    ];

    for (const c of hardQuotaCases) {
      const res = classifyApiError({ httpStatus: 429, ...c });
      assert.equal(res.error_code, "HARD_QUOTA_429");
      assert.equal(res.retryable, false);
      assert.equal(res.max_retries, 0);
      assert.deepEqual(res.backoff_ms, []);
    }

    // Transient RPM 429 with structured QuotaFailure (must NOT misclassify as HARD_QUOTA_429)
    const transientRpm = classifyApiError({
      httpStatus: 429,
      headers: { "Retry-After": "4" },
      errorBody: {
        error: {
          code: 429,
          message: "Quota exceeded for quota metric 'Requests per minute'",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.QuotaFailure",
              violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel" }],
            },
          ],
        },
      },
    });
    assert.equal(transientRpm.error_code, "TRANSIENT_429");
    assert.equal(transientRpm.retryable, true);
    assert.equal(transientRpm.max_retries, 2);
    assert.equal(transientRpm.retry_after_ms, 4000);

    // Plain 429 with RetryInfo
    const plain429 = classifyApiError({
      httpStatus: 429,
      errorBody: {
        error: {
          details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "2.5s" }],
        },
      },
    });
    assert.equal(plain429.error_code, "TRANSIENT_429");
    assert.equal(plain429.retry_after_ms, 2500);

    const s503 = classifyApiError({ httpStatus: 503 });
    assert.equal(s503.error_code, "TRANSIENT_503");
    assert.equal(s503.retryable, true);

    const s502 = classifyApiError({ httpStatus: 502 });
    assert.equal(s502.error_code, "TRANSIENT_5XX");
    assert.equal(s502.retryable, true);

    const auth = classifyApiError({ httpStatus: 403 });
    assert.equal(auth.error_code, "AUTH_ERROR");
    assert.equal(auth.retryable, false);

    const badReq = classifyApiError({ httpStatus: 400 });
    assert.equal(badReq.error_code, "BAD_REQUEST");
    assert.equal(badReq.retryable, false);
  });
});
