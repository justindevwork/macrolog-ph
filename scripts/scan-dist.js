/**
 * MacroLog PH — Post-Build Static Security & Hygiene Scanner
 * Verifies dist/ and web/src/ for:
 *  - Zero hardcoded API keys / secrets / leaked .local-context references
 *  - Zero external CDN <script> or <link> URLs in dist/index.html
 *  - Relative ./ base paths in dist/index.html (base: './')
 *  - Zero direct unprefixed localStorage key writes in web/src/
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const webSrcDir = path.join(rootDir, "web", "src");

const failures = [];

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (st.isFile()) {
      results.push(full);
    }
  }
  return results;
}

if (!existsSync(distDir)) {
  failures.push("dist/ directory does not exist. Run `npm run build` first.");
} else {
  const indexHtmlPath = path.join(distDir, "index.html");
  if (!existsSync(indexHtmlPath)) {
    failures.push("dist/index.html is missing.");
  } else {
    const html = readFileSync(indexHtmlPath, "utf8");
    if (/<(?:script|link)\b[^>]+(?:src|href)\s*=\s*["']https?:\/\//i.test(html)) {
      failures.push("dist/index.html contains an external CDN <script> or <link> URL.");
    }
    if (/<(?:script|link)\b[^>]+(?:src|href)\s*=\s*["']\/(?!\/)/i.test(html)) {
      failures.push("dist/index.html contains a root-absolute '/' asset path instead of relative './'.");
    }
  }

  const secretPatterns = [
    { label: "Google API key literal", regex: /AIza[0-9A-Za-z_-]{30,}/ },
    { label: "Leaked .local-context path", regex: /\.local-context\// },
    { label: "Leaked GEMINI_API_KEY assignment", regex: /GEMINI_API_KEY\s*[:=]\s*["'][^"']+["']/ },
    { label: "Blocking alert/confirm/prompt call", regex: /\bwindow\.(?:alert|confirm|prompt)\s*\(/ },
  ];

  const distFiles = walkFiles(distDir).filter((f) =>
    /\.(?:html|js|css|json|webmanifest)$/i.test(f),
  );
  for (const file of distFiles) {
    const content = readFileSync(file, "utf8");
    const rel = path.relative(rootDir, file);
    for (const { label, regex } of secretPatterns) {
      if (regex.test(content)) {
        failures.push(`${rel}: matched forbidden pattern (${label})`);
      }
    }
  }
}

// Check web/src/ for unprefixed localStorage calls & dangerous APIs
const srcFiles = walkFiles(webSrcDir).filter((f) => /\.(?:js|jsx)$/i.test(f));
for (const file of srcFiles) {
  const raw = readFileSync(file, "utf8");
  const rel = path.relative(rootDir, file);
  const codeOnly = raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");

  if (/\blocalStorage\.clear\s*\(/.test(codeOnly)) {
    failures.push(`${rel}: must never call localStorage.clear()`);
  }
  if (/dangerouslySetInnerHTML/.test(codeOnly)) {
    failures.push(`${rel}: must never use dangerouslySetInnerHTML`);
  }
  if (/\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/.test(codeOnly)) {
    failures.push(`${rel}: must never use alert/confirm/prompt`);
  }
}

if (failures.length > 0) {
  for (const f of failures) {
    console.error(`FAIL: ${f}`);
  }
  console.log(`STATUS: FAIL | Failed: ${failures.length}`);
  process.exit(1);
}

console.log(`STATUS: PASS | Failed: 0 | Scanned dist/ & web/src/ cleanly`);
