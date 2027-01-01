import React, { useEffect, useRef, useState } from "react";
import { SCHEMA_VERSION, STORAGE_KEY_PREFIX } from "../../../core/constants.js";
import { apiExportDebugBundle, isValidAppsScriptUrl } from "../api.js";
import { buildPiiFreeDebugBundle, copyTextWithFallback } from "../sanitize.js";
import {
  exportFullBackup,
  getStorageSummary,
  parseAndValidateBackup,
} from "../storage.js";
import { downloadTextFile } from "../utils.js";

export default function SettingsView({
  config,
  isConnected,
  online,
  goals,
  staples,
  logs,
  onSaveAndTestConfig,
  onImportBackup,
  onWipeCache,
  onDirtyChange,
}) {
  const [urlInput, setUrlInput] = useState(config?.apps_script_url || "");
  const [secretInput, setSecretInput] = useState(config?.app_secret || "");
  const [showSecret, setShowSecret] = useState(false);
  const [testing, setTesting] = useState(false);
  const [connMsg, setConnMsg] = useState(null);

  // Backup import state
  const fileInputRef = useRef(null);
  const [importPreview, setImportPreview] = useState(null);
  const [backupMsg, setBackupMsg] = useState(null);

  // Debug bundle state
  const [debugLoading, setDebugLoading] = useState(false);
  const [debugMsg, setDebugMsg] = useState(null);
  const [debugFallbackText, setDebugFallbackText] = useState("");

  // Cache wipe inline confirm
  const [wipeConfirmStep, setWipeConfirmStep] = useState(false);
  const [wipeMsg, setWipeMsg] = useState("");

  const isDirty =
    urlInput.trim() !== (config?.apps_script_url || "") ||
    secretInput.trim() !== (config?.app_secret || "");

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    const cleanUrl = urlInput.trim();
    const cleanSecret = secretInput.trim();

    if (cleanUrl && !isValidAppsScriptUrl(cleanUrl)) {
      setConnMsg({
        type: "error",
        text: "Enter a valid https:// Apps Script Web App URL.",
      });
      return;
    }

    setTesting(true);
    setConnMsg(null);
    const res = await onSaveAndTestConfig({
      apps_script_url: cleanUrl,
      app_secret: cleanSecret,
    });
    setTesting(false);
    if (res?.ok) {
      onDirtyChange?.(false);
      setConnMsg({
        type: "success",
        text: res.message || "Connected and synced with Google Sheets.",
      });
    } else {
      setConnMsg({
        type: "error",
        text: res?.message || "Connection test failed.",
      });
    }
  };

  const handleExportBackup = () => {
    const json = exportFullBackup({
      goals,
      staples,
      food_logs: logs,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`macrolog-ph-backup-${stamp}.json`, json, "application/json");
    setBackupMsg({
      type: "success",
      text: "Backup exported (schema v" + SCHEMA_VERSION + ", secrets excluded).",
    });
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupMsg(null);
    try {
      const text = await file.text();
      const parsed = parseAndValidateBackup(text);
      if (!parsed.ok) {
        setImportPreview(null);
        setBackupMsg({ type: "error", text: parsed.message });
      } else {
        setImportPreview(parsed);
      }
    } catch {
      setBackupMsg({ type: "error", text: "Could not read selected file." });
    }
    e.target.value = "";
  };

  const handleConfirmImport = () => {
    if (!importPreview) return;
    const res = onImportBackup(importPreview);
    if (res?.ok) {
      setBackupMsg({
        type: "success",
        text: `Imported ${importPreview.summary.logs_count} logs, ${importPreview.summary.staples_count} staples${
          importPreview.summary.has_goals ? ", and goals" : ""
        }.`,
      });
      setImportPreview(null);
    } else {
      setBackupMsg({ type: "error", text: res?.message || "Import failed." });
    }
  };

  const handleCopyDebugBundle = async () => {
    setDebugLoading(true);
    setDebugMsg(null);
    setDebugFallbackText("");

    let serverBundle = null;
    if (isConnected && online) {
      const res = await apiExportDebugBundle(config, 20);
      if (res.ok) {
        serverBundle = res.data;
      }
    }

    const bundle = buildPiiFreeDebugBundle({
      serverBundle,
      storageSummary: getStorageSummary(),
      configPresence: {
        has_apps_script_url: Boolean(config?.apps_script_url),
        has_app_secret: Boolean(config?.app_secret),
      },
      online,
      appMeta: {
        viewport:
          typeof window !== "undefined"
            ? `${window.innerWidth}x${window.innerHeight}`
            : null,
      },
    });
    const text = JSON.stringify(bundle, null, 2);
    const copied = await copyTextWithFallback(text);
    setDebugLoading(false);

    if (copied.ok) {
      setDebugMsg({
        type: "success",
        text: `PII-free debug bundle copied (${copied.method}).`,
      });
    } else {
      setDebugFallbackText(text);
      setDebugMsg({
        type: "warn",
        text: "Automatic copy blocked by browser. Select and copy the bundle below.",
      });
    }
  };

  const handleConfirmWipe = () => {
    const res = onWipeCache();
    setWipeConfirmStep(false);
    if (res?.ok) {
      setWipeMsg(
        `Cleared ${res.removed_keys.length} cached ${STORAGE_KEY_PREFIX}* key(s). Saved connection settings kept intact.`,
      );
    } else {
      setWipeMsg("Could not wipe local cache.");
    }
  };

  return (
    <section aria-label="Settings">
      <div className="topbar">
        <div className="topbar__left">
          <h1 className="topbar__title">Settings</h1>
        </div>
        {isDirty ? (
          <span className="pill pill--amber">● Unsaved edits</span>
        ) : isConnected ? (
          <span className="pill pill--green">Connected</span>
        ) : (
          <span className="pill pill--amber">Local Mode</span>
        )}
      </div>

      {/* Apps Script Connection */}
      <form className="card" onSubmit={handleSaveConfig}>
        <h2 className="card__title">Google Sheets Backend</h2>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Stored only on this device under <code className="tabular">{STORAGE_KEY_PREFIX}config</code>. Never hardcoded in source or included in backups.
        </p>

        <div className="field">
          <label htmlFor="cfg-url">Apps Script Web App URL</label>
          <input
            id="cfg-url"
            className="input"
            type="url"
            placeholder="https://script.google.com/macros/s/…/exec"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              setConnMsg(null);
            }}
          />
        </div>

        <div className="field">
          <label htmlFor="cfg-secret">App Secret (APP_SECRET)</label>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              id="cfg-secret"
              className="input"
              type={showSecret ? "text" : "password"}
              placeholder="Enter your Apps Script APP_SECRET"
              autoComplete="off"
              value={secretInput}
              onChange={(e) => {
                setSecretInput(e.target.value);
                setConnMsg(null);
              }}
            />
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setShowSecret((v) => !v)}
            >
              {showSecret ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        {connMsg && (
          <div
            className={`status-banner ${
              connMsg.type === "error" ? "status-banner--error" : "status-banner--info"
            }`}
            role="status"
          >
            <span>{connMsg.text}</span>
          </div>
        )}

        <div className="row-actions">
          <button type="submit" className="btn btn--primary" disabled={testing}>
            {testing ? "Testing Sync…" : "Save & Test Sync"}
          </button>
        </div>
      </form>

      {/* JSON Backup & Restore */}
      <div className="card">
        <h2 className="card__title">JSON Full Backup & Restore</h2>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Exports goals, staples, and food logs stamped <code className="tabular">schema_version: &quot;{SCHEMA_VERSION}&quot;</code>. Connection URL and secret are intentionally excluded.
        </p>

        <div className="row-actions">
          <button type="button" className="btn" onClick={handleExportBackup}>
            Export Backup (.json)
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => fileInputRef.current?.click()}
          >
            Import Backup (.json)
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={handleFileChange}
          />
        </div>

        {importPreview && (
          <div className="status-banner status-banner--warn mt-3">
            <span>
              Ready to import{" "}
              <strong className="tabular">{importPreview.summary.logs_count}</strong> logs,{" "}
              <strong className="tabular">{importPreview.summary.staples_count}</strong> staples
              {importPreview.summary.has_goals ? ", and goals" : ""}
              {importPreview.summary.skipped_count > 0
                ? ` (${importPreview.summary.skipped_count} invalid skipped)`
                : ""}. This replaces your local cache.
            </span>
            <div className="status-banner__actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={handleConfirmImport}
              >
                Confirm Import
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => setImportPreview(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {backupMsg && (
          <div
            className={`status-banner mt-3 mb-0 ${
              backupMsg.type === "error" ? "status-banner--error" : "status-banner--info"
            }`}
            role="status"
          >
            <span>{backupMsg.text}</span>
          </div>
        )}
      </div>

      {/* PII-Free Debug Bundle */}
      <div className="card">
        <h2 className="card__title">PII-Free Debug Bundle</h2>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Copies non-secret diagnostics, boolean config flags, and recent token usage telemetry (zero API keys, zero food names, zero notes).
        </p>

        <button
          type="button"
          className="btn"
          disabled={debugLoading}
          onClick={handleCopyDebugBundle}
        >
          {debugLoading ? "Preparing Bundle…" : "Copy Debug Bundle"}
        </button>

        {debugMsg && (
          <div
            className={`status-banner mt-3 mb-0 ${
              debugMsg.type === "warn" ? "status-banner--warn" : "status-banner--info"
            }`}
            role="status"
          >
            <span>{debugMsg.text}</span>
          </div>
        )}

        {debugFallbackText && (
          <div className="field mt-3 mb-0">
            <label htmlFor="debug-fallback-textarea">
              Manual Copy (Read-only)
            </label>
            <textarea
              id="debug-fallback-textarea"
              className="textarea tabular"
              rows={8}
              readOnly
              value={debugFallbackText}
              onFocus={(e) => e.target.select()}
            />
          </div>
        )}
      </div>

      {/* Scoped Local Cache Wipe */}
      <div className="card">
        <h2 className="card__title">Local Cache Management</h2>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Removes only <code className="tabular">{STORAGE_KEY_PREFIX}*</code> cache keys (logs, staples, goals, quarantine). Never touches other apps on this domain.
        </p>

        {!wipeConfirmStep ? (
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => {
              setWipeMsg("");
              setWipeConfirmStep(true);
            }}
          >
            Wipe Local Cache
          </button>
        ) : (
          <div className="status-banner status-banner--error mb-0">
            <span>Clear cached logs, staples, and goals on this device?</span>
            <div className="status-banner__actions">
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={handleConfirmWipe}
              >
                Confirm Wipe
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => setWipeConfirmStep(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {wipeMsg && (
          <p className="field-hint mt-2 mb-0" role="status">
            {wipeMsg}
          </p>
        )}
      </div>
    </section>
  );
}
