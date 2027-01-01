# MacroLog PH

Fast, mobile-first daily calorie and macro tracker built for Philippine meals. Hosted as a static PWA on GitHub Pages with a Google Apps Script `doPost` proxy and Google Sheets as the database.

- **Schema Version:** `1.0`
- **Production Model:** `gemini-3.5-flash-lite` (Search Grounding + Structured Outputs)
- **Timezone:** `Asia/Manila` (`UTC+8`), Mon–Sun weekly boundary
- **Local Storage Namespace:** `macrolog_ph_v1_*` (safe for shared `github.io` origins)

## Local Development

Requires **Node.js >= 22.0.0**.

```bash
npm install
npm run dev       # Vite dev server (root: web/, base: ./)
npm run build     # Builds production bundle into dist/
npm run preview   # Serves dist/ locally on http://127.0.0.1:4173
```

## Testing & Verification

```bash
npm test && npm run build && npm run verify
```

- `npm test` runs Node's built-in test runner across `tests/*.test.js` and prints `STATUS: PASS | Failed: 0 | Total: N`.
- `npm run build` outputs the static PWA to `dist/` with relative `./` asset paths and `.nojekyll`.
- `npm run verify` runs `scripts/verify-dist.mjs` to block leaked API keys (`AIza...`), hardcoded `APP_SECRET` / `GEMINI_API_KEY` assignments, real `/macros/s/` deployment URLs, `.local-context/` / `SKILL.md` / `AI_STUDIO_RESULTS` artifacts, unprefixed `localStorage` calls, missing `dist/.nojekyll`, or non-relative asset paths.

## Apps Script Setup & Redeploy

1. Create a Google Sheet to serve as the database and copy its **Spreadsheet ID** from the URL.
2. Open **Extensions → Apps Script** in that Sheet.
3. Add the four `.gs` files from `apps-script/` verbatim (preserve names):
   - `00_Config.gs`
   - `01_SheetRepo.gs`
   - `02_GeminiClient.gs`
   - `03_WebAppRouter.gs`
4. Open **Project Settings → Script Properties** and set:
   - `GEMINI_API_KEY` (required, secret) — Google AI Studio API key
   - `APP_SECRET` (required, secret) — strong random shared token checked inside `doPost`
   - `SPREADSHEET_ID` (required) — target Google Sheet ID
   - `GEMINI_MODEL_ID` (optional) — defaults to `gemini-3.5-flash-lite`
5. Click **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone** (protected by `APP_SECRET` inside the JSON body)
6. Copy the generated `https://script.google.com/macros/s/<ID>/exec` URL.
7. In the MacroLog PH app, open **Settings → Google Sheets Backend**, paste the Web App URL and `APP_SECRET`, and tap **Save & Test Sync**.
   - Both values are saved only on your device under `macrolog_ph_v1_config` and are never baked into the repo or backups.

**Redeploying after code changes:** In Apps Script, choose **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**. This keeps the existing Web App URL stable.

## Rotating `GEMINI_API_KEY` and `APP_SECRET`

- **Rotate `GEMINI_API_KEY`:**
  1. Generate a new key in Google AI Studio.
  2. Update `GEMINI_API_KEY` in Apps Script **Project Settings → Script Properties**.
  3. Test a food lookup in MacroLog PH, then revoke the old key in Google AI Studio.
  4. No frontend rebuild or redeploy is needed because the key lives strictly server-side.
- **Rotate `APP_SECRET`:**
  1. Generate a new high-entropy random string.
  2. Update `APP_SECRET` in Apps Script **Project Settings → Script Properties**.
  3. On each device using MacroLog PH, open **Settings → Google Sheets Backend**, enter the new `APP_SECRET`, and tap **Save & Test Sync**.

## Google AI Studio Monthly Spend Cap Reminder

Set a **monthly spend cap / billing budget alert** in Google AI Studio / Google Cloud Billing for the project hosting `GEMINI_API_KEY`. Gemini 3+ bills every unique internal search grounding query (even uncited). MacroLog PH logs token usage (`promptTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`, and billable output floor) to the `Usage_Log` tab on every call so you can monitor spend.

## JSON Backup & Restore

In **Settings → JSON Full Backup & Restore**:
- **Export Backup (`.json`):** Downloads your `goals`, `staples`, and `food_logs` stamped with `schema_version: "1.0"`. Your Apps Script Web App URL and `APP_SECRET` are strictly **excluded** from backups.
- **Import Backup (`.json`):** Validates the schema version and each entry, previews the counts (including any skipped invalid rows), and replaces your local cache only after you confirm.

## Security & Repo Hygiene

- Never commit `.local-context/`, `.env`, API keys, `APP_SECRET`, or personal spreadsheet exports.
- Architecture and locked decisions are documented in [DECISIONS.md](DECISIONS.md).
