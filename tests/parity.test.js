import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AI_CONFIDENCE_LEVELS,
  DEFAULT_MODEL_ID,
  FOOD_LOOKUP_INTEGRITY_FLAGS,
  FOOD_LOOKUP_TURN_TYPES,
  MODEL_PRICING_USD_PER_1M,
  SCHEMA_VERSION,
} from "../core/constants.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const schemaJson = JSON.parse(
  readFileSync(path.join(rootDir, "shared", "FOOD_LOOKUP_RESPONSE_SCHEMA.json"), "utf8"),
);
const promptMd = readFileSync(
  path.join(rootDir, "shared", "PROMPT_FOOD_LOOKUP_V1.md"),
  "utf8",
);
const decisionsMd = readFileSync(path.join(rootDir, "DECISIONS.md"), "utf8");

describe("cross-file parity & core/ zero-IO purity", () => {
  it("matches SCHEMA_VERSION across constants, JSON schema, prompt, and DECISIONS.md", () => {
    const schemaDesc = schemaJson.properties?.schema_version?.description ?? "";
    assert.match(schemaDesc, new RegExp(`'${SCHEMA_VERSION.replaceAll(".", "\\.")}'`));

    assert.ok(
      promptMd.includes(`Schema remains \`${SCHEMA_VERSION}\``),
      "PROMPT_FOOD_LOOKUP_V1.md header must match SCHEMA_VERSION",
    );
    assert.ok(
      promptMd.includes(`schema_version: "${SCHEMA_VERSION}"`),
      "PROMPT_FOOD_LOOKUP_V1.md system instruction must match SCHEMA_VERSION",
    );
    assert.ok(
      decisionsMd.includes(`**Active Schema Version:** \`${SCHEMA_VERSION}\``),
      "DECISIONS.md Active Schema Version must match SCHEMA_VERSION",
    );
  });

  it("matches DEFAULT_MODEL_ID across constants, prompt, DECISIONS.md, and pricing table", () => {
    assert.ok(
      promptMd.includes(`System Instructions for \`${DEFAULT_MODEL_ID}\``),
      "PROMPT_FOOD_LOOKUP_V1.md title must match DEFAULT_MODEL_ID",
    );
    assert.ok(
      promptMd.includes(`**Target Model:** \`${DEFAULT_MODEL_ID}\``),
      "PROMPT_FOOD_LOOKUP_V1.md Target Model must match DEFAULT_MODEL_ID",
    );
    assert.ok(
      decisionsMd.includes(`Production AI Model = \`${DEFAULT_MODEL_ID}\``),
      "DECISIONS.md DEC-003 must match DEFAULT_MODEL_ID",
    );

    const pricing = MODEL_PRICING_USD_PER_1M[DEFAULT_MODEL_ID];
    assert.ok(pricing, `DEFAULT_MODEL_ID '${DEFAULT_MODEL_ID}' must exist in MODEL_PRICING_USD_PER_1M`);
    assert.ok(typeof pricing.input === "number" && Number.isFinite(pricing.input) && pricing.input > 0);
    assert.ok(typeof pricing.output === "number" && Number.isFinite(pricing.output) && pricing.output > 0);
  });

  it("maintains enum parity between FOOD_LOOKUP_RESPONSE_SCHEMA.json and core/constants.js", () => {
    assert.deepEqual(
      [...FOOD_LOOKUP_TURN_TYPES],
      schemaJson.properties.turn_type.enum,
    );
    assert.deepEqual(
      [...FOOD_LOOKUP_INTEGRITY_FLAGS],
      schemaJson.properties.integrity_flag.enum,
    );
    assert.deepEqual(
      [...AI_CONFIDENCE_LEVELS],
      schemaJson.properties.candidates.items.properties.confidence.enum,
    );
  });

  it("keeps all modules under core/ 100% pure and zero-IO", () => {
    const coreDir = path.join(rootDir, "core");
    const files = readdirSync(coreDir).filter((name) => name.endsWith(".js"));
    assert.ok(files.length >= 5);

    const forbiddenPatterns = [
      { label: "node:* import", regex: /from\s+["']node:/ },
      { label: "fs import", regex: /from\s+["']fs["']/ },
      { label: "http/https import", regex: /from\s+["']https?["']/ },
      { label: "localStorage access", regex: /\blocalStorage\b/ },
      { label: "window access", regex: /\bwindow\b/ },
      { label: "document access", regex: /\bdocument\b/ },
      { label: "fetch call", regex: /\bfetch\s*\(/ },
    ];

    for (const file of files) {
      const raw = readFileSync(path.join(coreDir, file), "utf8");
      const content = raw
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      for (const { label, regex } of forbiddenPatterns) {
        assert.equal(
          regex.test(content),
          false,
          `core/${file} must not contain ${label}`,
        );
      }
    }
  });
});
