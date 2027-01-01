import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SCHEMA_VERSION } from "../../core/constants.js";
import { isSoftDeleted } from "../../core/weekly.js";
import {
  apiBootstrap,
  apiDeleteEntry,
  apiGetDayLogs,
  apiLogEntry,
  apiRestoreEntry,
  apiSaveGoals,
  apiUpdateEntry,
  apiUpsertStaple,
} from "./api.js";
import AddFoodSheet from "./components/AddFoodSheet.jsx";
import GoalsView from "./components/GoalsView.jsx";
import SettingsView from "./components/SettingsView.jsx";
import TodayView from "./components/TodayView.jsx";
import WeeklyView from "./components/WeeklyView.jsx";
import {
  clearQuarantineAndReset,
  exportQuarantineJson,
  loadConfig,
  loadGoalsCache,
  loadLogsCache,
  loadQuarantineItems,
  loadStaplesCache,
  reconcileDayLogs,
  saveConfig,
  saveGoalsCache,
  saveLogsCache,
  saveStaplesCache,
  subscribeCrossTabChanges,
  wipeLocalCache,
} from "./storage.js";
import {
  downloadTextFile,
  getNowManilaTimestamp,
  getTodayManila,
  makeLocalId,
} from "./utils.js";

const NAV_ITEMS = Object.freeze([
  { id: "today", label: "Today", icon: "today" },
  { id: "weekly", label: "Weekly", icon: "weekly" },
  { id: "goals", label: "Goals", icon: "goals" },
  { id: "settings", label: "Settings", icon: "settings" },
]);

function NavIcon({ id }) {
  switch (id) {
    case "today":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="3" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      );
    case "weekly":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="6" y1="20" x2="6" y2="14" />
          <line x1="12" y1="20" x2="12" y2="8" />
          <line x1="18" y1="20" x2="18" y2="4" />
        </svg>
      );
    case "goals":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
  }
}

export default function App() {
  const todayStr = useMemo(() => getTodayManila(), []);
  const [activeTab, setActiveTab] = useState("today");
  const [selectedDate, setSelectedDate] = useState(todayStr);

  // Persisted state loaded through quarantined storage adapter
  const [config, setConfig] = useState(() => loadConfig().data);
  const [logs, setLogs] = useState(() => loadLogsCache().data.entries);
  const [staples, setStaples] = useState(() => loadStaplesCache().data);
  const [goals, setGoals] = useState(() => loadGoalsCache().data);
  const [quarantineItems, setQuarantineItems] = useState(() => loadQuarantineItems());

  const [online, setOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [syncStatus, setSyncStatus] = useState("idle"); // idle | syncing | error
  const [loadError, setLoadError] = useState("");
  const [storageWarning, setStorageWarning] = useState("");

  // Add Food Sheet state
  const [sheet, setSheet] = useState({
    open: false,
    tab: "ai",
    mealSlot: "lunch",
    prefillPrompt: "",
  });

  // Dirty flags for conditional beforeunload
  const [dirtyMap, setDirtyMap] = useState({
    inline: false,
    sheet: false,
    goals: false,
    settings: false,
  });

  const setDirty = useCallback((key, value) => {
    setDirtyMap((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  const hasAnyDirty = Object.values(dirtyMap).some(Boolean);

  useEffect(() => {
    if (!hasAnyDirty) return undefined;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [hasAnyDirty]);

  // Toast stack (including Undo toast for soft-deletes)
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((nextToast, durationMs = 6000) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast(nextToast);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, durationMs);
  }, []);

  const isConnected = Boolean(
    config?.apps_script_url?.trim() && config?.app_secret?.trim(),
  );

  // Persist helpers that surface QuotaExceededError clearly
  const persistLogs = useCallback((nextEntries, lastSynced = null) => {
    setLogs(nextEntries);
    const res = saveLogsCache({
      entries: nextEntries,
      last_synced_mnl: lastSynced ?? getNowManilaTimestamp(),
    });
    if (!res.ok) {
      setStorageWarning(res.message);
    } else {
      setStorageWarning("");
    }
  }, []);

  const persistStaples = useCallback((nextStaples) => {
    setStaples(nextStaples);
    const res = saveStaplesCache(nextStaples);
    if (!res.ok) setStorageWarning(res.message);
  }, []);

  const persistGoals = useCallback((nextGoals) => {
    setGoals(nextGoals);
    const res = saveGoalsCache(nextGoals);
    if (!res.ok) setStorageWarning(res.message);
  }, []);

  // Online/offline detection
  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Cross-tab storage collision sync (only macrolog_ph_v1_* keys)
  useEffect(() => {
    return subscribeCrossTabChanges(() => {
      setConfig(loadConfig().data);
      setLogs(loadLogsCache().data.entries);
      setStaples(loadStaplesCache().data);
      setGoals(loadGoalsCache().data);
      setQuarantineItems(loadQuarantineItems());
    });
  }, []);

  // Initial sync via bootstrap when connected
  const runBootstrap = useCallback(
    async (overrideConfig = config) => {
      if (!overrideConfig?.apps_script_url || !overrideConfig?.app_secret) {
        return { ok: false, message: "Backend not configured." };
      }
      setSyncStatus("syncing");
      setLoadError("");
      const res = await apiBootstrap(overrideConfig);
      if (!res.ok) {
        setSyncStatus("error");
        setLoadError(res.message || "Sync failed. Showing cached local data.");
        return res;
      }
      setSyncStatus("idle");
      if (Array.isArray(res.data.logs_last_14d)) {
        persistLogs(res.data.logs_last_14d, getNowManilaTimestamp());
      }
      if (Array.isArray(res.data.staples)) {
        persistStaples(res.data.staples);
      }
      if (res.data.goals) {
        persistGoals(res.data.goals);
      }
      return { ok: true, message: "Connected and synced with Google Sheets." };
    },
    [config, persistLogs, persistStaples, persistGoals],
  );

  useEffect(() => {
    if (isConnected && online) {
      runBootstrap(config);
    }
    // Run once on initial mount when already configured
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep Today tab synchronized with Google Sheets when switching dates or returning to Today
  useEffect(() => {
    if (!isConnected || !online || activeTab !== "today") {
      return undefined;
    }
    let cancelled = false;
    setSyncStatus("syncing");
    apiGetDayLogs(config, selectedDate).then((res) => {
      if (cancelled) return;
      if (res.ok && Array.isArray(res.data?.entries)) {
        setSyncStatus("idle");
        setLoadError("");
        setLogs((prev) => {
          const next = reconcileDayLogs(prev, selectedDate, res.data.entries);
          saveLogsCache({
            entries: next,
            last_synced_mnl: getNowManilaTimestamp(),
          });
          return next;
        });
      } else {
        setSyncStatus("error");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isConnected, online, activeTab, selectedDate, config]);

  // CRUD handlers (Server-first when connected, Local-only fallback when unconfigured)
  const handleLogEntry = async (entryDraft) => {
    const nowTs = getNowManilaTimestamp();
    const entryId = entryDraft.entry_id || makeLocalId("log", entryDraft.log_date);
    if (isConnected) {
      const res = await apiLogEntry(config, { ...entryDraft, entry_id: entryId });
      if (!res.ok) {
        showToast({ type: "error", message: res.message }, 5000);
        return res;
      }
      const saved = res.data.entry;
      persistLogs([...logs.filter((r) => r.entry_id !== saved.entry_id), saved]);
      showToast({ type: "info", message: `Logged "${saved.food_name}".` }, 3000);
      return { ok: true, entry: saved };
    }

    const localEntry = {
      ...entryDraft,
      entry_id: entryId,
      schema_version: SCHEMA_VERSION,
      created_at_mnl: nowTs,
      updated_at_mnl: nowTs,
      is_deleted: "FALSE",
    };
    persistLogs([...logs, localEntry]);
    showToast({ type: "info", message: `Logged "${localEntry.food_name}" (Local).` }, 3000);
    return { ok: true, entry: localEntry };
  };

  const handleUpdateEntry = async (entryId, patch) => {
    const nowTs = getNowManilaTimestamp();
    if (isConnected) {
      const res = await apiUpdateEntry(config, entryId, patch);
      if (!res.ok) {
        showToast({ type: "error", message: res.message }, 5000);
        return res;
      }
      const updated = res.data.entry;
      persistLogs(logs.map((r) => (r.entry_id === entryId ? updated : r)));
      showToast({ type: "info", message: "Entry updated." }, 2800);
      return { ok: true, entry: updated };
    }

    const next = logs.map((r) =>
      r.entry_id === entryId ? { ...r, ...patch, updated_at_mnl: nowTs } : r,
    );
    persistLogs(next);
    showToast({ type: "info", message: "Entry updated (Local)." }, 2800);
    return { ok: true };
  };

  const handleRestoreEntry = async (entryId) => {
    if (isConnected) {
      const res = await apiRestoreEntry(config, entryId);
      if (!res.ok) {
        showToast({ type: "error", message: res.message }, 5000);
        return;
      }
      const restored = res.data.entry;
      persistLogs(logs.map((r) => (r.entry_id === entryId ? restored : r)));
      showToast({ type: "info", message: `Restored "${restored.food_name}".` }, 3000);
      return;
    }

    const restored = logs.map((r) =>
      r.entry_id === entryId
        ? { ...r, is_deleted: "FALSE", updated_at_mnl: getNowManilaTimestamp() }
        : r,
    );
    persistLogs(restored);
    showToast({ type: "info", message: "Entry restored." }, 3000);
  };

  const handleDeleteEntry = async (entry) => {
    if (isConnected) {
      const res = await apiDeleteEntry(config, entry.entry_id);
      if (!res.ok) {
        showToast({ type: "error", message: res.message }, 5000);
        return;
      }
    }
    const next = logs.map((r) =>
      r.entry_id === entry.entry_id
        ? { ...r, is_deleted: "TRUE", updated_at_mnl: getNowManilaTimestamp() }
        : r,
    );
    persistLogs(next);
    showToast(
      {
        type: "undo",
        message: `Deleted "${entry.food_name}"`,
        entryId: entry.entry_id,
      },
      7000,
    );
  };

  const handleUpsertStaple = async (stapleDraft) => {
    const nowTs = getNowManilaTimestamp();
    if (isConnected) {
      const res = await apiUpsertStaple(config, stapleDraft);
      if (!res.ok) {
        showToast({ type: "error", message: res.message }, 5000);
        return res;
      }
      const saved = res.data.staple;
      const exists = staples.some((s) => s.staple_id === saved.staple_id);
      persistStaples(
        exists
          ? staples.map((s) => (s.staple_id === saved.staple_id ? saved : s))
          : [...staples, saved],
      );
      return { ok: true, staple: saved };
    }

    const stapleId = stapleDraft.staple_id || makeLocalId("stp");
    const saved = {
      ...stapleDraft,
      staple_id: stapleId,
      schema_version: SCHEMA_VERSION,
      updated_at_mnl: nowTs,
      is_active: stapleDraft.is_active ?? "TRUE",
      use_count: Number(stapleDraft.use_count) || 0,
    };
    const exists = staples.some((s) => s.staple_id === stapleId);
    persistStaples(
      exists
        ? staples.map((s) => (s.staple_id === stapleId ? saved : s))
        : [...staples, saved],
    );
    return { ok: true, staple: saved };
  };

  const handleToggleStaple = async (entry) => {
    const existing = staples.find(
      (s) =>
        String(s.is_active).toUpperCase() !== "FALSE" &&
        String(s.food_name || "").trim().toLowerCase() ===
          String(entry.food_name || "").trim().toLowerCase(),
    );
    if (existing) {
      await handleUpsertStaple({ ...existing, is_active: "FALSE" });
      showToast({ type: "info", message: `Removed "${entry.food_name}" from Staples.` }, 3000);
    } else {
      await handleUpsertStaple({
        food_name: entry.food_name,
        brand_context: entry.brand_context || "",
        default_serving: entry.serving_desc || "1 serving",
        calories_kcal: entry.calories_kcal,
        protein_g: entry.protein_g,
        carbs_g: entry.carbs_g,
        fat_g: entry.fat_g,
        default_meal_slot: entry.meal_slot || "lunch",
        use_count: 1,
        is_active: "TRUE",
      });
      showToast({ type: "info", message: `Saved "${entry.food_name}" to Staples.` }, 3000);
    }
  };

  const handleArchiveStaple = async (staple) => {
    await handleUpsertStaple({ ...staple, is_active: "FALSE" });
    showToast({ type: "info", message: `Removed "${staple.food_name}" from Staples.` }, 3000);
  };

  const handleSaveGoals = async (goalsPayload) => {
    if (isConnected) {
      const res = await apiSaveGoals(config, goalsPayload);
      if (!res.ok) {
        return res;
      }
      persistGoals(res.data.goals);
      return { ok: true, goals: res.data.goals };
    }
    const localGoals = {
      ...goalsPayload,
      goal_id: makeLocalId("goal_v1", goalsPayload.effective_from),
      schema_version: SCHEMA_VERSION,
      updated_at_mnl: getNowManilaTimestamp(),
    };
    persistGoals(localGoals);
    return { ok: true, goals: localGoals };
  };

  const handleSaveAndTestConfig = async (nextConfig) => {
    const saveRes = saveConfig(nextConfig);
    if (!saveRes.ok) {
      return saveRes;
    }
    setConfig(nextConfig);
    if (!nextConfig.apps_script_url || !nextConfig.app_secret) {
      return { ok: true, message: "Cleared backend settings. Switched to Local Mode." };
    }
    return runBootstrap(nextConfig);
  };

  const handleImportBackup = (parsedBackup) => {
    if (parsedBackup.goals) {
      persistGoals(parsedBackup.goals);
    }
    persistStaples(parsedBackup.staples || []);
    persistLogs(parsedBackup.food_logs || []);
    return { ok: true };
  };

  const handleWipeCache = () => {
    const res = wipeLocalCache(undefined, { includeConfig: false });
    if (res.ok) {
      setLogs([]);
      setStaples([]);
      setGoals(null);
      setQuarantineItems([]);
      setStorageWarning("");
    }
    return res;
  };

  const handleDownloadQuarantine = () => {
    const json = exportQuarantineJson();
    downloadTextFile("macrolog-ph-quarantine-export.json", json, "application/json");
  };

  const handleResetQuarantine = () => {
    clearQuarantineAndReset();
    setQuarantineItems([]);
    setLogs(loadLogsCache().data.entries);
    setStaples(loadStaplesCache().data);
    setGoals(loadGoalsCache().data);
    showToast({ type: "info", message: "Quarantined storage reset safely." }, 3000);
  };

  return (
    <div className="app-shell">
      {/* Desktop Sidebar Rail */}
      <aside className="desktop-sidebar" aria-label="Primary navigation">
        <div className="sidebar-brand">
          <img
            src="./icons/icon-192.png"
            alt=""
            className="sidebar-brand__logo"
          />
          <span className="sidebar-brand__name">MacroLog PH</span>
        </div>
        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${activeTab === item.id ? "nav-item--active" : ""}`}
              aria-current={activeTab === item.id ? "page" : undefined}
              onClick={() => setActiveTab(item.id)}
            >
              <NavIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      </aside>

      {/* Main Content */}
      <main className="main-area">
        {!online && (
          <div className="status-banner status-banner--warn" role="status">
            <span>You are offline. Viewing cached data—AI lookup and server sync pause until reconnected.</span>
          </div>
        )}

        {storageWarning && (
          <div className="status-banner status-banner--error" role="alert">
            <span>{storageWarning}</span>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setActiveTab("settings")}
            >
              Settings
            </button>
          </div>
        )}

        {quarantineItems.length > 0 && (
          <div className="status-banner status-banner--error" role="alert">
            <span>
              <strong>Storage recovery:</strong> {quarantineItems.length} corrupted or incompatible local blob(s) quarantined safely.
            </span>
            <div className="status-banner__actions">
              <button
                type="button"
                className="btn btn--sm"
                onClick={handleDownloadQuarantine}
              >
                Export Raw
              </button>
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={handleResetQuarantine}
              >
                Reset
              </button>
            </div>
          </div>
        )}

        {!isConnected && activeTab === "today" && (
          <div className="status-banner status-banner--info">
            <span>
              <strong>Local Mode:</strong> Connect Google Sheets in Settings to enable sync &amp; AI food lookup.
            </span>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setActiveTab("settings")}
            >
              Connect
            </button>
          </div>
        )}

        {activeTab === "today" && (
          <TodayView
            todayStr={todayStr}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            logs={logs}
            goals={goals}
            staples={staples}
            loading={syncStatus === "syncing" && logs.length === 0}
            error={loadError}
            onRetry={() => runBootstrap(config)}
            onManualSync={() => runBootstrap(config)}
            isConnected={isConnected}
            syncStatus={syncStatus}
            config={config}
            onOpenAddSheet={({ tab = "ai", mealSlot = "lunch", prefillPrompt = "" }) =>
              setSheet({ open: true, tab, mealSlot, prefillPrompt })
            }
            onUpdateEntry={handleUpdateEntry}
            onDeleteEntry={handleDeleteEntry}
            onToggleStaple={handleToggleStaple}
            onInlineDirtyChange={(val) => setDirty("inline", val)}
            onGoGoals={() => setActiveTab("goals")}
          />
        )}

        {activeTab === "weekly" && (
          <WeeklyView
            todayStr={todayStr}
            logs={logs.filter((r) => !isSoftDeleted(r))}
            goals={goals}
            config={config}
            isConnected={isConnected}
            onServerDrift={() => runBootstrap(config)}
            onJumpToDate={(dateStr) => {
              setSelectedDate(dateStr);
              setActiveTab("today");
            }}
          />
        )}

        {activeTab === "goals" && (
          <GoalsView
            goals={goals}
            todayStr={todayStr}
            onSaveGoals={handleSaveGoals}
            onDirtyChange={(val) => setDirty("goals", val)}
          />
        )}

        {activeTab === "settings" && (
          <SettingsView
            config={config}
            isConnected={isConnected}
            online={online}
            goals={goals}
            staples={staples}
            logs={logs}
            onSaveAndTestConfig={handleSaveAndTestConfig}
            onImportBackup={handleImportBackup}
            onWipeCache={handleWipeCache}
            onDirtyChange={(val) => setDirty("settings", val)}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="bottom-nav" aria-label="Bottom navigation">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item ${activeTab === item.id ? "nav-item--active" : ""}`}
            aria-current={activeTab === item.id ? "page" : undefined}
            onClick={() => setActiveTab(item.id)}
          >
            <NavIcon id={item.id} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Add Food Sheet Modal */}
      <AddFoodSheet
        open={sheet.open}
        initialTab={sheet.tab}
        initialMealSlot={sheet.mealSlot}
        prefillPrompt={sheet.prefillPrompt}
        selectedDate={selectedDate}
        config={config}
        isConnected={isConnected}
        staples={staples}
        onClose={() => setSheet((prev) => ({ ...prev, open: false, prefillPrompt: "" }))}
        onGoSettings={() => setActiveTab("settings")}
        onLogEntry={handleLogEntry}
        onUpsertStaple={handleUpsertStaple}
        onArchiveStaple={handleArchiveStaple}
        onDirtyChange={(val) => setDirty("sheet", val)}
      />

      {/* Toast Notifications (including Undo Toast) */}
      {toast && (
        <div className="toast-container" aria-live="polite">
          <div className={`toast ${toast.type === "error" ? "toast--error" : ""}`}>
            <span>{toast.message}</span>
            <div className="row-actions">
              {toast.type === "undo" && toast.entryId && (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => {
                    const id = toast.entryId;
                    setToast(null);
                    handleRestoreEntry(id);
                  }}
                >
                  Undo
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                aria-label="Dismiss notification"
                onClick={() => setToast(null)}
              >
                ✕
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
