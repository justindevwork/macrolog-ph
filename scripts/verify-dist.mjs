/**
 * MacroLog PH — Release Hygiene & Static Security Scanner (`npm run verify`)
 *
 * Scans dist/, public/ (web/public/ and root public/ if present), and web/src/
 * and exits non-zero if ANY of the following are detected:
 *  1. Hardcoded API keys (AIza...), APP_SECRET / GEMINI_API_KEY assignments,
 *     or real Apps Script /macros/s/ URLs baked into built JS/HTML.
 *  2. Any .local-context/, SKILL.md, or AI_STUDIO_RESULTS artifacts copied
 *     into dist/ or public/ (or referenced in built files).
 *  3. Any localStorage call missing the macrolog_ph_v1_ prefix (or clear()).
 *  4. Missing dist/.nojekyll or non-relative asset paths (must honor base: './').
 *
 * Emits a machine-readable summary:
 * STATUS: PASS | Failed: 0 | Total: N
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const webPublicDir = path.join(rootDir, "web", "public");
const rootPublicDir = path.join(rootDir, "public");
const webSrcDir = path.join(rootDir, "web", "src");

const STORAGE_PREFIX = "macrolog_ph_v1_";
const failures = [];
let totalChecks = 0;

function runCheck(label, fn) {
  totalChecks += 1;
  const result = fn();
  if (typeof result === "string" && result.length > 0) {
    failures.push(`${label}: ${result}`);
  } else if (Array.isArray(result)) {
    for (const msg of result) {
      failures.push(`${label}: ${msg}`);
    }
  }
}

function walkAllEntries(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    results.push({ full, isDir: st.isDirectory(), isFile: st.isFile() });
    if (st.isDirectory()) {
      results.push(...walkAllEntries(full));
    }
  }
  return results;
}

function walkFiles(dir) {
  return walkAllEntries(dir)
    .filter((entry) => entry.isFile)
    .map((entry) => entry.full);
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

// 1. Verify dist/ and dist/.nojekyll exist
runCheck("dist_exists", () => {
  if (!existsSync(distDir)) {
    return "dist/ directory does not exist. Run `npm run build` first.";
  }
  return "";
});

runCheck("dist_nojekyll", () => {
  const nojekyllPath = path.join(distDir, ".nojekyll");
  if (!existsSync(nojekyllPath)) {
    return "dist/.nojekyll is missing (required for GitHub Pages asset serving).";
  }
  return "";
});

// 2. Verify relative asset paths & no external CDNs in dist/index.html
runCheck("dist_index_html_paths", () => {
  const indexHtmlPath = path.join(distDir, "index.html");
  if (!existsSync(indexHtmlPath)) {
    return "dist/index.html is missing.";
  }
  const html = readFileSync(indexHtmlPath, "utf8");
  const issues = [];
  if (/<(?:script|link|img)\b[^>]+(?:src|href)\s*=\s*["']https?:\/\//i.test(html)) {
    issues.push("dist/index.html contains an external http(s):// asset URL.");
  }
  if (/<(?:script|link|img)\b[^>]+(?:src|href)\s*=\s*["']\/(?!\/)/i.test(html)) {
    issues.push("dist/index.html contains a root-absolute '/' asset path instead of relative './'.");
  }
  return issues;
});

// 2b. Verify manifest.webmanifest uses relative ./ paths
runCheck("dist_manifest_paths", () => {
  const manifestPath = path.join(distDir, "manifest.webmanifest");
  if (!existsSync(manifestPath)) {
    return "dist/manifest.webmanifest is missing.";
  }
  const issues = [];
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    for (const field of ["start_url", "scope"]) {
      const val = manifest[field];
      if (typeof val === "string" && !val.startsWith("./")) {
        issues.push(`manifest.${field} must start with './' (got '${val}').`);
      }
    }
    if (Array.isArray(manifest.icons)) {
      for (const icon of manifest.icons) {
        if (typeof icon?.src === "string" && !icon.src.startsWith("./")) {
          issues.push(`manifest icon src must start with './' (got '${icon.src}').`);
        }
      }
    }
  } catch (err) {
    issues.push(`dist/manifest.webmanifest is invalid JSON: ${err.message}`);
  }
  return issues;
});

// 3. Scan dist/ and public/ for forbidden artifacts (.local-context, SKILL.md, AI_STUDIO_RESULTS)
const forbiddenArtifactNames = [
  /\.local-context(?:\/|\\|$)/i,
  /(?:^|\/|\\)SKILL\.md$/i,
  /AI_STUDIO_RESULTS/i,
];

runCheck("forbidden_artifacts_in_dist_and_public", () => {
  const issues = [];
  for (const dir of [distDir, webPublicDir, rootPublicDir]) {
    if (!existsSync(dir)) continue;
    for (const entry of walkAllEntries(dir)) {
      const rel = path.relative(rootDir, entry.full);
      for (const regex of forbiddenArtifactNames) {
        if (regex.test(rel)) {
          issues.push(`${rel}: forbidden artifact found in build/public directory.`);
        }
      }
    }
  }
  return issues;
});

// 4. Scan built JS/HTML/CSS/JSON/webmanifest files for leaked secrets, URLs, and artifacts
const distTextFiles = existsSync(distDir)
  ? walkFiles(distDir).filter((f) => /\.(?:html|js|mjs|css|json|webmanifest|txt|md)$/i.test(f))
  : [];

const secretAndArtifactPatterns = [
  { label: "Google API key literal (AIza...)", regex: /AIza[0-9A-Za-z_-]{20,}/ },
  { label: "Hardcoded APP_SECRET assignment", regex: /\bAPP_SECRET\s*[:=]\s*["'`][^"'`]+["'`]/ },
  { label: "Hardcoded GEMINI_API_KEY assignment", regex: /\bGEMINI_API_KEY\s*[:=]\s*["'`][^"'`]+["'`]/ },
  {
    label: "Hardcoded Apps Script /macros/s/ URL",
    regex: /\/macros\/s\/(?!…\/exec|\.\.\.\/exec)[^\s"'`]+/i,
  },
  { label: "Leaked .local-context/ reference", regex: /\.local-context\//i },
  { label: "Leaked SKILL.md reference", regex: /\bSKILL\.md\b/i },
  { label: "Leaked AI_STUDIO_RESULTS reference", regex: /AI_STUDIO_RESULTS/i },
  { label: "Blocking alert/confirm/prompt call", regex: /\bwindow\.(?:alert|confirm|prompt)\s*\(/ },
];

runCheck("dist_secrets_and_urls", () => {
  const issues = [];
  for (const file of distTextFiles) {
    const content = readFileSync(file, "utf8");
    const rel = path.relative(rootDir, file);
    for (const { label, regex } of secretAndArtifactPatterns) {
      if (regex.test(content)) {
        issues.push(`${rel}: matched forbidden pattern (${label}).`);
      }
    }
  }
  return issues;
});

// 5. Check localStorage prefix hygiene in dist/ and web/src/
runCheck("localstorage_prefix_hygiene", () => {
  const issues = [];
  const literalCallRegex = /\blocalStorage\.(?:getItem|setItem|removeItem)\s*\(\s*["'`]([^"'`]*)["'`]/g;
  const directCallRegex = /\blocalStorage\.(?:getItem|setItem|removeItem)\s*\(/g;

  for (const file of distTextFiles.filter((f) => /\.(?:html|js|mjs)$/i.test(f))) {
    const content = readFileSync(file, "utf8");
    const rel = path.relative(rootDir, file);
    if (/\blocalStorage\.clear\s*\(/.test(content)) {
      issues.push(`${rel}: must never call localStorage.clear().`);
    }
    literalCallRegex.lastIndex = 0;
    let match;
    while ((match = literalCallRegex.exec(content)) !== null) {
      const key = match[1];
      if (!key.startsWith(STORAGE_PREFIX)) {
        issues.push(`${rel}: localStorage key '${key}' is missing '${STORAGE_PREFIX}' prefix.`);
      }
    }
  }

  const srcFiles = walkFiles(webSrcDir).filter((f) => /\.(?:js|jsx)$/i.test(f));
  for (const file of srcFiles) {
    const rel = path.relative(rootDir, file);
    const codeOnly = stripComments(readFileSync(file, "utf8"));
    if (/\blocalStorage\.clear\s*\(/.test(codeOnly)) {
      issues.push(`${rel}: must never call localStorage.clear().`);
    }
    if (/dangerouslySetInnerHTML/.test(codeOnly)) {
      issues.push(`${rel}: must never use dangerouslySetInnerHTML.`);
    }
    if (/\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/.test(codeOnly)) {
      issues.push(`${rel}: must never use blocking alert/confirm/prompt.`);
    }
    literalCallRegex.lastIndex = 0;
    let match;
    while ((match = literalCallRegex.exec(codeOnly)) !== null) {
      const key = match[1];
      if (!key.startsWith(STORAGE_PREFIX)) {
        issues.push(`${rel}: localStorage key '${key}' is missing '${STORAGE_PREFIX}' prefix.`);
      }
    }
    // Outside storage.js, disallow direct localStorage method calls entirely
    if (rel !== path.join("web", "src", "storage.js") && directCallRegex.test(codeOnly)) {
      issues.push(`${rel}: direct localStorage call outside web/src/storage.js.`);
    }
  }

  return issues;
});

if (failures.length > 0) {
  for (const f of failures) {
    console.error(`FAIL: ${f}`);
  }
  console.log(`STATUS: FAIL | Failed: ${failures.length} | Total: ${totalChecks}`);
  process.exit(1);
}

console.log(`STATUS: PASS | Failed: 0 | Total: ${totalChecks}`);
process.exit(0);
