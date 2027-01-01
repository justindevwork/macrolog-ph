# DECISIONS.md — MacroLog PH Architecture & Spec Anchor

**Active Schema Version:** `1.0`
**Last Updated:** 2027-01-01

| ID | Decision | Rationale | Status |
| :--- | :--- | :--- | :--- |
| **DEC-001** | **Stack = GitHub Pages PWA + Apps Script `doPost` Proxy + Google Sheets DB** | $0/mo hosting, fast mobile UX (avoids cramped Apps Script `HtmlService` iframe), easy human-readable data inspection/backup in Sheets, API key isolated server-side. | LOCKED |
| **DEC-002** | **CORS-Safe Apps Script Fetch (`Content-Type: text/plain;charset=utf-8`)** | Apps Script Web Apps do not support `OPTIONS` preflight or custom CORS headers. Sending JSON stringified inside `text/plain` with `redirect: "follow"` and passing `token` in the JSON body prevents browser preflight failures. | LOCKED |
| **DEC-003** | **Production AI Model = `gemini-3.5-flash-lite`** | GA ($0.30/1M in, $2.50/1M out), supports Grounding with Google Search + Structured Outputs simultaneously, avoids Jan 1 2027 `3.8-flash` promo-rate doubling. Model ID stored in Script Properties (`GEMINI_MODEL_ID`) with synced `DEFAULT_MODEL_ID` fallback. | LOCKED |
| **DEC-004** | **Gemini 3.5+ API Parameter Hygiene** | Do NOT pass deprecated `temperature`, `top_p`, `top_k`, `frequencyPenalty`, or `presencePenalty`, and never send a trailing `role: "model"` turn. Set `thinking_level: "medium"` for Search Grounding calls. | LOCKED |
| **DEC-005** | **Grounding Query Discipline & Citation Compliance** | Gemini 3+ bills every unique internal search query (even uncited). System prompt caps initial lookup to 1-2 targeted queries and forbids re-searching on pure math portion edits. UI renders returned `source_url` links + Google `searchEntryPoint` chip for verification and ToS compliance. | LOCKED |
| **DEC-006** | **Human-in-the-Loop Logging Gate (`ASI09`)** | AI chat returns 1-3 structured candidates; user must tap **Log** (with optional inline numeric edit) to persist. Prevents prompt injection or per-100g-vs-per-serving confusion from corrupting logs. | LOCKED |
| **DEC-007** | **Timezone & Sheet Date Coercion Protection** | All dates computed in `Asia/Manila` (`UTC+8`). Write `log_date` to Sheets formatted as `@` Plain Text (`YYYY-MM-DD`) and normalize any coerced `Date` cell back via `Utilities.formatDate(val, 'Asia/Manila', 'yyyy-MM-dd')`. | LOCKED |
| **DEC-008** | **Shared-Origin `localStorage` Namespacing** | Repo shares `justindevwork.github.io` origin with PaperTrail/PlanCheck. Prefix all browser storage keys with `macrolog_ph_v1_`. | LOCKED |
| **DEC-009** | **Hidden Thinking-Token Telemetry** | Log `promptTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`, and billable output floor `Math.max(candidates + thoughts, total - prompt)` to `Usage_Log` on every API call. | LOCKED |
| **DEC-010** | **Weekly Boundary / Meal Buckets / Staple Saving** | Defaults: Mon-Sun (`Asia/Manila`), 4 meal buckets (`Breakfast/Brunch`, `Lunch`, `Dinner`, `Snacks`), manual "Save as Staple" star button. | LOCKED |
