import React, { useEffect, useMemo, useRef, useState } from "react";
import { MEAL_SLOTS } from "../../../core/constants.js";
import { checkMacroCalorieSanity, isCleanSourceUrl } from "../../../core/validators.js";
import { apiLookupFood } from "../api.js";
import { extractSearchSuggestionChips } from "../sanitize.js";
import useSheetPresence from "../useSheetPresence.js";
import { formatNumber, getMealSlotLabel, round1 } from "../utils.js";

const MULTIPLIERS = [0.5, 1, 1.5, 2];
const SLOT_ICONS = Object.freeze({
  brunch_breakfast: "☀",
  lunch: "◉",
  dinner: "☾",
  snacks: "✦",
});
const EMPTY_MANUAL = Object.freeze({
  food_name: "",
  serving_desc: "1 serving",
  calories_kcal: "",
  protein_g: "",
  carbs_g: "",
  fat_g: "",
  notes: "",
  save_as_staple: false,
});
const PH_STARTERS = [
  "Jollibee 1pc spicy chickenjoy half rice",
  "McDonald's PH cheeseburger",
  "2 boiled eggs + 1 cup cooked rice",
];

function CandidateCard({ candidate, mealSlotLabel, onLog }) {
  const [editing, setEditing] = useState(false);
  const [logging, setLogging] = useState(false);
  const [draft, setDraft] = useState({
    food_name: candidate.food_name,
    serving_description: candidate.serving_description,
    calories_kcal: String(candidate.calories_kcal),
    protein_g: String(candidate.protein_g),
    carbs_g: String(candidate.carbs_g),
    fat_g: String(candidate.fat_g),
  });

  const cal = Number(draft.calories_kcal);
  const pro = Number(draft.protein_g);
  const carb = Number(draft.carbs_g);
  const fat = Number(draft.fat_g);

  const confidenceClass =
    candidate.confidence === "high"
      ? "pill--green"
      : candidate.confidence === "medium"
        ? "pill--amber"
        : "pill--red";

  const hasCleanUrl =
    typeof candidate.source_url === "string" &&
    candidate.source_url !== "" &&
    isCleanSourceUrl(candidate.source_url).ok;

  const handleLog = async () => {
    setLogging(true);
    await onLog({
      food_name: draft.food_name.trim() || candidate.food_name,
      brand_context: candidate.brand_or_source_context || "",
      serving_desc: draft.serving_description.trim() || candidate.serving_description,
      calories_kcal: Math.max(0, Math.round(Number.isFinite(cal) ? cal : candidate.calories_kcal)),
      protein_g: Math.max(0, round1(Number.isFinite(pro) ? pro : candidate.protein_g)),
      carbs_g: Math.max(0, round1(Number.isFinite(carb) ? carb : candidate.carbs_g)),
      fat_g: Math.max(0, round1(Number.isFinite(fat) ? fat : candidate.fat_g)),
      entry_source: "ai_grounded",
      confidence: candidate.confidence,
      source_url: hasCleanUrl ? candidate.source_url : "",
      notes: candidate.portion_assumptions || "",
    });
    setLogging(false);
  };

  return (
    <div className="candidate-card">
      <div className="candidate-card__head">
        <div>
          <h4 className="candidate-card__name">{draft.food_name}</h4>
          <p className="candidate-card__sub">
            {draft.serving_description}
            {candidate.brand_or_source_context ? ` · ${candidate.brand_or_source_context}` : ""}
          </p>
        </div>
        <span className={`pill ${confidenceClass}`}>{candidate.confidence}</span>
      </div>

      {!editing ? (
        <div className="macro-chips tabular">
          <span className="macro-chip">
            Calories:<strong>{formatNumber(cal)}</strong>
          </span>
          <span className="macro-chip">
            Carbs:<strong>{carb}g</strong>
          </span>
          <span className="macro-chip">
            Protein:<strong>{pro}g</strong>
          </span>
          <span className="macro-chip">
            Fat:<strong>{fat}g</strong>
          </span>
        </div>
      ) : (
        <div className="mt-2">
          <div className="field">
            <label>Serving description</label>
            <input
              className="input"
              value={draft.serving_description}
              onChange={(e) => setDraft((p) => ({ ...p, serving_description: e.target.value }))}
            />
          </div>
          <div className="form-grid--4">
            <div className="field">
              <label>kcal</label>
              <input
                className="input tabular"
                type="number"
                min="0"
                step="1"
                value={draft.calories_kcal}
                onChange={(e) => setDraft((p) => ({ ...p, calories_kcal: e.target.value }))}
              />
            </div>
            <div className="field">
              <label>P (g)</label>
              <input
                className="input tabular"
                type="number"
                min="0"
                step="0.1"
                value={draft.protein_g}
                onChange={(e) => setDraft((p) => ({ ...p, protein_g: e.target.value }))}
              />
            </div>
            <div className="field">
              <label>C (g)</label>
              <input
                className="input tabular"
                type="number"
                min="0"
                step="0.1"
                value={draft.carbs_g}
                onChange={(e) => setDraft((p) => ({ ...p, carbs_g: e.target.value }))}
              />
            </div>
            <div className="field">
              <label>F (g)</label>
              <input
                className="input tabular"
                type="number"
                min="0"
                step="0.1"
                value={draft.fat_g}
                onChange={(e) => setDraft((p) => ({ ...p, fat_g: e.target.value }))}
              />
            </div>
          </div>
        </div>
      )}

      {candidate.portion_assumptions && (
        <p className="candidate-card__notes">{candidate.portion_assumptions}</p>
      )}

      {hasCleanUrl && (
        <div className="mt-2">
          <a
            href={candidate.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="grounding-chip"
          >
            ↗ {candidate.source_label || "View Source"}
          </a>
        </div>
      )}

      <div className="row-actions mt-3">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={logging}
          onClick={handleLog}
        >
          {logging ? "Logging…" : `Log to ${mealSlotLabel}`}
        </button>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? "Done Editing" : "Quick Edit"}
        </button>
      </div>
    </div>
  );
}

export default function AddFoodSheet({
  open,
  initialTab = "ai",
  initialMealSlot = "lunch",
  prefillPrompt = "",
  selectedDate,
  config,
  isConnected,
  staples,
  onClose,
  onGoSettings,
  onLogEntry,
  onUpsertStaple,
  onArchiveStaple,
  onDirtyChange,
}) {
  const [tab, setTab] = useState(initialTab);
  const [mealSlot, setMealSlot] = useState(initialMealSlot);
  const [confirmClose, setConfirmClose] = useState(false);

  // AI Chat state
  const [aiInput, setAiInput] = useState("");
  const [aiTurns, setAiTurns] = useState([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState(null);

  // Staples state
  const [stapleQuery, setStapleQuery] = useState("");
  const [multiplier, setMultiplier] = useState(1);
  const [archiveConfirmId, setArchiveConfirmId] = useState(null);

  // Manual Entry state
  const [manual, setManual] = useState({ ...EMPTY_MANUAL });
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState("");

  const dialogRef = useRef(null);
  const { rendered, closing } = useSheetPresence(open, 210);

  const resetDrafts = () => {
    setAiInput("");
    setAiTurns([]);
    setAiError(null);
    setManual({ ...EMPTY_MANUAL });
    setManualError("");
    setStapleQuery("");
    setArchiveConfirmId(null);
    setConfirmClose(false);
  };

  useEffect(() => {
    if (open) {
      setTab(initialTab || "ai");
      setMealSlot(initialMealSlot || "lunch");
      setConfirmClose(false);
      if (prefillPrompt) {
        setAiInput(prefillPrompt);
      }
      setManualError("");
      setAiError(null);
    }
  }, [open, initialTab, initialMealSlot, prefillPrompt]);

  const hasManualDraft = Boolean(
    manual.food_name.trim() ||
      manual.calories_kcal ||
      manual.protein_g ||
      manual.carbs_g ||
      manual.fat_g ||
      manual.notes.trim(),
  );
  const hasAiDraft = Boolean(aiInput.trim() || aiTurns.length > 0);
  const hasDirtyDraft = hasManualDraft || hasAiDraft;

  useEffect(() => {
    onDirtyChange?.(open && hasDirtyDraft);
  }, [open, hasDirtyDraft, onDirtyChange]);

  const requestClose = () => {
    if (!open) return;
    if (hasDirtyDraft && !confirmClose) {
      setConfirmClose(true);
      return;
    }
    setConfirmClose(false);
    onDirtyChange?.(false);
    onClose();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const activeStaples = useMemo(() => {
    const q = stapleQuery.trim().toLowerCase();
    return (staples || [])
      .filter((s) => String(s.is_active).toUpperCase() !== "FALSE")
      .filter(
        (s) =>
          !q ||
          String(s.food_name || "").toLowerCase().includes(q) ||
          String(s.brand_context || "").toLowerCase().includes(q),
      )
      .sort((a, b) => (Number(b.use_count) || 0) - (Number(a.use_count) || 0));
  }, [staples, stapleQuery]);

  if (!rendered) {
    return null;
  }

  const mealSlotLabel = getMealSlotLabel(mealSlot);

  const handleAiSubmit = async (e, overrideMessage = null) => {
    e?.preventDefault();
    const message = (overrideMessage ?? aiInput).trim();
    if (!message || aiLoading) return;

    if (!isConnected) {
      setAiError({
        message: "Connect your Apps Script backend in Settings to use AI Food Lookup.",
        retryable: false,
      });
      return;
    }

    setAiLoading(true);
    setAiError(null);

    // Build history strictly avoiding trailing role: "model"
    const history = [];
    for (const turn of aiTurns) {
      if (turn.role === "user") {
        history.push({ role: "user", text: turn.text });
      } else if (turn.role === "model" && turn.summaryText) {
        history.push({ role: "model", text: turn.summaryText });
      }
    }

    const res = await apiLookupFood(config, {
      history,
      user_message: message,
      meal_slot: mealSlot,
    });

    setAiLoading(false);

    if (!res.ok) {
      // Preserve user input verbatim on error
      setAiError(res);
      return;
    }

    const chips = extractSearchSuggestionChips(res.data.grounding_html || "");
    const modelSummary = `${res.data.result.assistant_reply} ${
      (res.data.result.candidates || [])
        .map(
          (c) =>
            `${c.food_name} (${c.serving_description}: ${c.calories_kcal} kcal, ${c.protein_g}g P, ${c.carbs_g}g C, ${c.fat_g}g F)`,
        )
        .join("; ")
    }`.trim();

    setAiTurns((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: "user", text: message },
      {
        id: `m_${Date.now() + 1}`,
        role: "model",
        result: res.data.result,
        summaryText: modelSummary,
        groundingSources: res.data.grounding_sources || [],
        suggestionChips: chips,
      },
    ]);
    setAiInput("");
  };

  const handleLogFromCandidate = async (candidateEntry) => {
    const res = await onLogEntry({
      ...candidateEntry,
      log_date: selectedDate,
      meal_slot: mealSlot,
    });
    if (res?.ok) {
      resetDrafts();
      onDirtyChange?.(false);
      onClose();
    }
  };

  const handleLogStaple = async (staple) => {
    const entry = {
      log_date: selectedDate,
      meal_slot: mealSlot,
      food_name: staple.food_name,
      brand_context: staple.brand_context || "",
      serving_desc: `${multiplier}x ${staple.default_serving || "serving"}`,
      calories_kcal: Math.round((Number(staple.calories_kcal) || 0) * multiplier),
      protein_g: round1((Number(staple.protein_g) || 0) * multiplier),
      carbs_g: round1((Number(staple.carbs_g) || 0) * multiplier),
      fat_g: round1((Number(staple.fat_g) || 0) * multiplier),
      entry_source: "staple",
      confidence: "user_exact",
      source_url: "",
      notes: `Logged from Staples (${multiplier}x)`,
    };
    const res = await onLogEntry(entry);
    if (res?.ok) {
      await onUpsertStaple({
        ...staple,
        use_count: (Number(staple.use_count) || 0) + 1,
      });
      resetDrafts();
      onDirtyChange?.(false);
      onClose();
    }
  };

  const manualCal = manual.calories_kcal === "" ? Number.NaN : Number(manual.calories_kcal);
  const manualP = manual.protein_g === "" ? 0 : Number(manual.protein_g);
  const manualC = manual.carbs_g === "" ? 0 : Number(manual.carbs_g);
  const manualF = manual.fat_g === "" ? 0 : Number(manual.fat_g);
  const manualSanity =
    manual.calories_kcal !== ""
      ? checkMacroCalorieSanity({
          calories_kcal: manualCal,
          protein_g: manualP,
          carbs_g: manualC,
          fat_g: manualF,
        })
      : null;

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    if (!manual.food_name.trim()) {
      setManualError("Enter a food name.");
      return;
    }
    if (
      !Number.isFinite(manualCal) || manualCal < 0 ||
      !Number.isFinite(manualP) || manualP < 0 ||
      !Number.isFinite(manualC) || manualC < 0 ||
      !Number.isFinite(manualF) || manualF < 0
    ) {
      setManualError("Enter valid non-negative numbers for calories and macros.");
      return;
    }

    setManualSaving(true);
    setManualError("");
    const entry = {
      log_date: selectedDate,
      meal_slot: mealSlot,
      food_name: manual.food_name.trim(),
      brand_context: "",
      serving_desc: manual.serving_desc.trim() || "1 serving",
      calories_kcal: Math.round(manualCal),
      protein_g: round1(manualP),
      carbs_g: round1(manualC),
      fat_g: round1(manualF),
      entry_source: "manual",
      confidence: "user_exact",
      source_url: "",
      notes: manual.notes.trim(),
    };
    const res = await onLogEntry(entry);
    if (res?.ok) {
      if (manual.save_as_staple) {
        await onUpsertStaple({
          food_name: entry.food_name,
          brand_context: "Home Staple",
          default_serving: entry.serving_desc,
          calories_kcal: entry.calories_kcal,
          protein_g: entry.protein_g,
          carbs_g: entry.carbs_g,
          fat_g: entry.fat_g,
          default_meal_slot: mealSlot,
          use_count: 1,
          is_active: "TRUE",
        });
      }
      resetDrafts();
      onDirtyChange?.(false);
      setManualSaving(false);
      onClose();
      return;
    }
    setManualSaving(false);
    setManualError(res?.message || "Failed to log entry.");
  };

  return (
    <div
      className={`modal-backdrop ${closing ? "modal-backdrop--closing" : "modal-backdrop--open"}`}
      role="presentation"
      onMouseDown={(e) => {
        if (open && e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`modal-sheet modal-sheet--log ${closing ? "modal-sheet--closing" : "modal-sheet--open"}`}
        data-meal-slot={mealSlot}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-food-title"
      >
        <div className="sheet-handle" aria-hidden="true" />
        <div className="modal-sheet__header">
          <div className="modal-sheet__title-row">
            <span
              className={`meal-icon meal-icon--sm meal-icon--${mealSlot}`}
              aria-hidden="true"
            >
              {SLOT_ICONS[mealSlot] || "•"}
            </span>
            <h2 id="add-food-title" className="modal-sheet__title">
              Log Food · <span className="tabular">{selectedDate}</span>
            </h2>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--icon"
            aria-label="Close modal"
            onClick={requestClose}
          >
            ✕
          </button>
        </div>

        {confirmClose && (
          <div className="status-banner status-banner--warn" style={{ margin: "10px 16px 0" }}>
            <span>Discard your unsaved draft?</span>
            <div className="status-banner__actions">
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={() => {
                  resetDrafts();
                  onDirtyChange?.(false);
                  onClose();
                }}
              >
                Discard
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => setConfirmClose(false)}
              >
                Keep Editing
              </button>
            </div>
          </div>
        )}

        <div className="sheet-tabs" role="tablist" aria-label="Log food mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "ai"}
            className={`sheet-tab ${tab === "ai" ? "sheet-tab--active" : ""}`}
            onClick={() => setTab("ai")}
          >
            AI Lookup
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "staples"}
            className={`sheet-tab ${tab === "staples" ? "sheet-tab--active" : ""}`}
            onClick={() => setTab("staples")}
          >
            My Staples
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "manual"}
            className={`sheet-tab ${tab === "manual" ? "sheet-tab--active" : ""}`}
            onClick={() => setTab("manual")}
          >
            Manual Entry
          </button>
        </div>

        <div className="modal-sheet__body">
          {/* Shared Meal Slot Selector */}
          <div className="slot-pills" role="group" aria-label="Target meal slot">
            {MEAL_SLOTS.map((slot) => (
              <button
                key={slot.id}
                type="button"
                className={`choice-pill ${mealSlot === slot.id ? "choice-pill--active" : ""}`}
                onClick={() => setMealSlot(slot.id)}
              >
                {slot.label}
              </button>
            ))}
          </div>

          {/* Tab 1: AI Chat Lookup */}
          {tab === "ai" && (
            <div>
              {!isConnected && (
                <div className="status-banner status-banner--info">
                  <span>
                    <strong>Backend setup required:</strong> Connect your Apps Script URL and App Secret in Settings to run grounded AI lookups. Manual Entry and My Staples work offline.
                  </span>
                  <div className="status-banner__actions">
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => {
                        resetDrafts();
                        onDirtyChange?.(false);
                        onClose();
                        onGoSettings();
                      }}
                    >
                      Open Settings
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => setTab("manual")}
                    >
                      Manual Entry
                    </button>
                  </div>
                </div>
              )}

              {isConnected && aiTurns.length === 0 && !aiLoading && (
                <div className="mb-0" style={{ marginBottom: 12 }}>
                  <p className="field-hint" style={{ marginTop: 0 }}>
                    Describe a PH chain meal, local dish, or packaged snack. Follow up to refine portions (e.g., &ldquo;actually left the skin&rdquo;). Nothing is logged until you tap <strong>Log</strong>.
                  </p>
                  <div className="preset-pills">
                    {PH_STARTERS.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        className="choice-pill"
                        onClick={() => setAiInput(starter)}
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {aiTurns.length > 0 && (
                <div className="row-between" style={{ marginBottom: 8 }}>
                  <span className="field-hint">Multi-turn lookup active</span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setAiTurns([]);
                      setAiError(null);
                    }}
                  >
                    New Lookup
                  </button>
                </div>
              )}

              <div className="chat-thread">
                {aiTurns.map((turn) => {
                  if (turn.role === "user") {
                    return (
                      <div key={turn.id} className="chat-bubble chat-bubble--user">
                        {turn.text}
                      </div>
                    );
                  }
                  const res = turn.result;
                  return (
                    <div key={turn.id} className="chat-bubble chat-bubble--model">
                      <div>{res.assistant_reply}</div>
                      {res.clarifying_question && (
                        <p className="candidate-card__notes" style={{ color: "var(--amber-text)" }}>
                          Follow-up: {res.clarifying_question}
                        </p>
                      )}
                      {res.turn_type === "rejected_input" && (
                        <div className="status-banner status-banner--warn mt-2 mb-0">
                          <span>Input flagged: {res.integrity_flag}. Please describe a food item.</span>
                        </div>
                      )}
                      {(res.candidates || []).map((cand) => (
                        <CandidateCard
                          key={`${turn.id}_${cand.candidate_id}`}
                          candidate={cand}
                          mealSlotLabel={mealSlotLabel}
                          onLog={handleLogFromCandidate}
                        />
                      ))}
                      {res.search_needed_rationale && (
                        <p className="field-hint mt-2 mb-0">{res.search_needed_rationale}</p>
                      )}
                      {(turn.groundingSources?.length > 0 ||
                        turn.suggestionChips?.length > 0) && (
                        <div className="mt-2">
                          <span className="field-hint">Sources & Google Search Suggestions</span>
                          <div className="grounding-chips">
                            {(turn.groundingSources || []).map((src) => (
                              <a
                                key={src.url}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="grounding-chip"
                              >
                                ↗ {src.title}
                              </a>
                            ))}
                            {(turn.suggestionChips || []).map((chip) => (
                              <a
                                key={chip.url}
                                href={chip.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="grounding-chip"
                              >
                                ⌕ {chip.label}
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {aiLoading && (
                <div className="skeleton" aria-busy="true" aria-label="Looking up food macros" />
              )}

              {aiError && (
                <div className="status-banner status-banner--error" role="alert">
                  <span>{aiError.message}</span>
                  <div className="status-banner__actions">
                    {aiError.retryable && aiInput.trim() && (
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => handleAiSubmit(null, aiInput)}
                      >
                        Retry
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => setTab("manual")}
                    >
                      Use Manual
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleAiSubmit}>
                <div className="field">
                  <label htmlFor="ai-lookup-input">
                    {aiTurns.length > 0 ? "Refine portion or ask a follow-up" : "Describe your meal"}
                  </label>
                  <textarea
                    id="ai-lookup-input"
                    className="textarea"
                    rows={2}
                    placeholder={
                      aiTurns.length > 0
                        ? "e.g., actually left the skin, or only half the rice"
                        : "e.g., Jollibee 1pc spicy chickenjoy half rice"
                    }
                    value={aiInput}
                    onChange={(e) => setAiInput(e.target.value)}
                  />
                </div>
                <div className="row-actions">
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={aiLoading || !aiInput.trim()}
                  >
                    {aiLoading ? "Searching…" : aiTurns.length > 0 ? "Send Follow-Up" : "Look Up Macros"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Tab 2: My Staples */}
          {tab === "staples" && (
            <div>
              <div className="field">
                <label htmlFor="staple-search">Filter saved staples (0 API calls)</label>
                <input
                  id="staple-search"
                  className="input"
                  type="search"
                  placeholder="Search staples…"
                  value={stapleQuery}
                  onChange={(e) => setStapleQuery(e.target.value)}
                />
              </div>

              <div className="multiplier-pills" role="group" aria-label="Portion multiplier">
                {MULTIPLIERS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`choice-pill tabular ${multiplier === m ? "choice-pill--active" : ""}`}
                    onClick={() => setMultiplier(m)}
                  >
                    {m}x
                  </button>
                ))}
              </div>

              {activeStaples.length === 0 ? (
                <div className="empty-state">
                  <p className="empty-state__title">No staples saved yet</p>
                  <p className="empty-state__desc">
                    Tap the ☆ star icon on any logged meal in Today, or check &ldquo;Also save as Staple&rdquo; in Manual Entry.
                  </p>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => setTab("manual")}
                  >
                    Add via Manual Entry
                  </button>
                </div>
              ) : (
                activeStaples.map((staple) => {
                  const sCal = Math.round((Number(staple.calories_kcal) || 0) * multiplier);
                  const sP = round1((Number(staple.protein_g) || 0) * multiplier);
                  const sC = round1((Number(staple.carbs_g) || 0) * multiplier);
                  const sF = round1((Number(staple.fat_g) || 0) * multiplier);
                  const confirming = archiveConfirmId === staple.staple_id;

                  return (
                    <div key={staple.staple_id} className="staple-card">
                      <div className="entry-row__top">
                        <div>
                          <div className="entry-row__name">{staple.food_name}</div>
                          <div className="entry-row__meta tabular">
                            {multiplier}x {staple.default_serving || "serving"} · Used{" "}
                            {Number(staple.use_count) || 0}×
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => handleLogStaple(staple)}
                        >
                          Log {multiplier}x
                        </button>
                      </div>
                      <div className="macro-chips tabular">
                        <span className="macro-chip">
                          Calories:<strong>{formatNumber(sCal)}</strong>
                        </span>
                        <span className="macro-chip">
                          Carbs:<strong>{sC}g</strong>
                        </span>
                        <span className="macro-chip">
                          Protein:<strong>{sP}g</strong>
                        </span>
                        <span className="macro-chip">
                          Fat:<strong>{sF}g</strong>
                        </span>
                      </div>
                      {!confirming ? (
                        <div>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            style={{ color: "var(--text-subtle)", paddingLeft: 0 }}
                            onClick={() => setArchiveConfirmId(staple.staple_id)}
                          >
                            Remove staple
                          </button>
                        </div>
                      ) : (
                        <div className="row-actions">
                          <span className="field-hint">Remove from Staples?</span>
                          <button
                            type="button"
                            className="btn btn--danger btn--sm"
                            onClick={() => {
                              onArchiveStaple(staple);
                              setArchiveConfirmId(null);
                            }}
                          >
                            Confirm Remove
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => setArchiveConfirmId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Tab 3: Manual Entry */}
          {tab === "manual" && (
            <form onSubmit={handleManualSubmit}>
              <div className="form-grid">
                <div className="field field--full">
                  <label htmlFor="manual-name">Food name</label>
                  <input
                    id="manual-name"
                    className="input"
                    placeholder="e.g., Chicken Breast Adobo"
                    value={manual.food_name}
                    onChange={(e) => setManual((p) => ({ ...p, food_name: e.target.value }))}
                    required
                  />
                </div>
                <div className="field field--full">
                  <label htmlFor="manual-serving">Serving description</label>
                  <input
                    id="manual-serving"
                    className="input"
                    value={manual.serving_desc}
                    onChange={(e) => setManual((p) => ({ ...p, serving_desc: e.target.value }))}
                  />
                </div>
              </div>

              <div className="form-grid--4">
                <div className="field">
                  <label htmlFor="manual-kcal">kcal</label>
                  <input
                    id="manual-kcal"
                    className="input tabular"
                    type="number"
                    min="0"
                    step="1"
                    placeholder="0"
                    value={manual.calories_kcal}
                    onChange={(e) => setManual((p) => ({ ...p, calories_kcal: e.target.value }))}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="manual-p">Protein (g)</label>
                  <input
                    id="manual-p"
                    className="input tabular"
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="0"
                    value={manual.protein_g}
                    onChange={(e) => setManual((p) => ({ ...p, protein_g: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="manual-c">Carbs (g)</label>
                  <input
                    id="manual-c"
                    className="input tabular"
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="0"
                    value={manual.carbs_g}
                    onChange={(e) => setManual((p) => ({ ...p, carbs_g: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="manual-f">Fat (g)</label>
                  <input
                    id="manual-f"
                    className="input tabular"
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="0"
                    value={manual.fat_g}
                    onChange={(e) => setManual((p) => ({ ...p, fat_g: e.target.value }))}
                  />
                </div>
              </div>

              {manualSanity?.reason === "MACRO_CALORIE_MISMATCH" && (
                <div className="status-banner status-banner--warn">
                  <span>
                    Macro math estimates{" "}
                    <strong className="tabular">{manualSanity.expected_kcal} kcal</strong> vs{" "}
                    <strong className="tabular">{manualSanity.reported_kcal} kcal</strong> entered.
                  </span>
                </div>
              )}

              <div className="field">
                <label htmlFor="manual-notes">Notes (optional)</label>
                <input
                  id="manual-notes"
                  className="input"
                  value={manual.notes}
                  onChange={(e) => setManual((p) => ({ ...p, notes: e.target.value }))}
                />
              </div>

              <label className="toggle-row" htmlFor="manual-save-staple">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Also save as Staple</div>
                  <div className="field-hint">Appears in My Staples for 1-tap logging.</div>
                </div>
                <input
                  id="manual-save-staple"
                  type="checkbox"
                  className="switch-input"
                  checked={manual.save_as_staple}
                  onChange={(e) =>
                    setManual((p) => ({ ...p, save_as_staple: e.target.checked }))
                  }
                />
              </label>

              {manualError && <div className="field-error" style={{ marginBottom: 8 }}>{manualError}</div>}

              <button
                type="submit"
                className="btn btn--primary"
                style={{ width: "100%" }}
                disabled={manualSaving}
              >
                {manualSaving ? "Logging…" : `Log to ${mealSlotLabel}`}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
