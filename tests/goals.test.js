import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applySuggestedGoals,
  calculateBmr,
  calculateMacroSplit,
  calculateSuggestedGoals,
  reconcileGoalState,
} from "../core/goals.js";

describe("core/goals.js — Mifflin-St Jeor & override isolation", () => {
  it("calculates exact BMR for male and female", () => {
    // Male: 10*75 + 6.25*175 - 5*30 + 5 = 750 + 1093.75 - 150 + 5 = 1698.75
    assert.equal(
      calculateBmr({ weight_kg: 75, height_cm: 175, age: 30, sex: "male" }),
      1698.75,
    );
    // Female: 10*60 + 6.25*160 - 5*28 - 161 = 600 + 1000 - 140 - 161 = 1299
    assert.equal(
      calculateBmr({ weight_kg: 60, height_cm: 160, age: 28, sex: "female" }),
      1299,
    );
  });

  it("calculates exact TDEE and macro split across all 4 activity levels", () => {
    const base = { weight_kg: 75, height_cm: 175, age: 30, sex: "male", goal_delta_kcal: 0 };
    const expected = {
      sedentary: Math.round(1698.75 * 1.2), // 2039
      light: Math.round(1698.75 * 1.375), // 2336
      moderate: Math.round(1698.75 * 1.55), // 2633
      active: Math.round(1698.75 * 1.725), // 2930
    };

    for (const [level, tdee] of Object.entries(expected)) {
      const res = calculateSuggestedGoals({ ...base, activity_level: level });
      assert.equal(res.valid, true);
      assert.equal(res.tdee, tdee);
      assert.equal(res.target_calories, tdee);
      assert.equal(res.floor_applied, false);
      assert.equal(res.target_protein_g, 135); // round(75 * 1.8)
      assert.equal(res.target_fat_g, Math.round((tdee * 0.25) / 9));
      assert.equal(
        res.target_carbs_g,
        Math.round((tdee - (res.target_protein_g * 4) - (res.target_fat_g * 9)) / 4),
      );
    }
  });

  it("enforces exact 1200 kcal floor boundary (1199 / 1200 / 1201)", () => {
    // Female BMR = 1299; sedentary TDEE = Math.round(1299 * 1.2) = 1559
    const profile = {
      weight_kg: 60,
      height_cm: 160,
      age: 28,
      sex: "female",
      activity_level: "sedentary",
    };

    const below = calculateSuggestedGoals({ ...profile, goal_delta_kcal: -360 }); // 1199
    assert.equal(below.valid, true);
    assert.equal(below.raw_target_calories, 1199);
    assert.equal(below.target_calories, 1200);
    assert.equal(below.floor_applied, true);

    const exact = calculateSuggestedGoals({ ...profile, goal_delta_kcal: -359 }); // 1200
    assert.equal(exact.valid, true);
    assert.equal(exact.raw_target_calories, 1200);
    assert.equal(exact.target_calories, 1200);
    assert.equal(exact.floor_applied, false);

    const above = calculateSuggestedGoals({ ...profile, goal_delta_kcal: -358 }); // 1201
    assert.equal(above.valid, true);
    assert.equal(above.raw_target_calories, 1201);
    assert.equal(above.target_calories, 1201);
    assert.equal(above.floor_applied, false);
  });

  it("clamps protein to 45% of target calories and keeps carbs >= 0", () => {
    // Heavy user at 1200 kcal: 120 * 1.8 = 216g -> capped at floor((1200 * 0.45)/4) = 135g
    const split = calculateMacroSplit({ target_calories: 1200, weight_kg: 120 });
    assert.equal(split.target_protein_g, 135);
    assert.ok(split.target_protein_g * 4 <= 1200 * 0.45);
    assert.equal(split.target_fat_g, Math.round((1200 * 0.25) / 9)); // 33
    assert.ok(split.target_carbs_g >= 0);

    // Zero calories edge case
    const zeroSplit = calculateMacroSplit({ target_calories: 0, weight_kg: 70 });
    assert.deepEqual(zeroSplit, {
      target_protein_g: 0,
      target_carbs_g: 0,
      target_fat_g: 0,
    });
  });

  it("handles bidirectional empty, zero, negative, and non-numeric inputs cleanly", () => {
    for (const badVal of ["", "   ", null, undefined, 0, -5, "abc", Number.NaN]) {
      const res = reconcileGoalState({
        is_manual_override: false,
        profile: {
          weight_kg: badVal,
          height_cm: 170,
          age: 30,
          sex: "male",
          activity_level: "light",
          goal_delta_kcal: "",
        },
        active_targets: {
          target_calories: 2000,
          target_protein_g: 140,
          target_carbs_g: 200,
          target_fat_g: 55,
        },
      });
      assert.equal(res.suggested_preview.valid, false);
      assert.equal(res.suggested_preview.bmr, null);
      assert.equal(res.suggested_preview.tdee, null);
      assert.deepEqual(res.active_targets, {
        target_calories: null,
        target_protein_g: null,
        target_carbs_g: null,
        target_fat_g: null,
      });
    }

    // Blank goal_delta_kcal defaults to 0; non-numeric fails
    const blankDelta = calculateSuggestedGoals({
      weight_kg: 70,
      height_cm: 170,
      age: 30,
      sex: "male",
      activity_level: "sedentary",
      goal_delta_kcal: "",
    });
    assert.equal(blankDelta.valid, true);
    assert.equal(blankDelta.target_calories, blankDelta.tdee);

    const badDelta = calculateSuggestedGoals({
      weight_kg: 70,
      height_cm: 170,
      age: 30,
      sex: "male",
      activity_level: "sedentary",
      goal_delta_kcal: "abc",
    });
    assert.equal(badDelta.valid, false);
    assert.equal(badDelta.target_calories, null);
  });

  it("isolates manual override targets (even < 1200 kcal) during biometric edits and clears", () => {
    const pinned = {
      target_calories: 1100,
      target_protein_g: 120,
      target_carbs_g: 90,
      target_fat_g: 30,
    };

    // Edit biometrics while manual override is ON
    const edited = reconcileGoalState({
      is_manual_override: true,
      active_targets: pinned,
      profile: {
        weight_kg: 80,
        height_cm: 180,
        age: 32,
        sex: "male",
        activity_level: "moderate",
        goal_delta_kcal: -500,
      },
    });
    assert.equal(edited.is_manual_override, true);
    assert.equal(edited.suggested_preview.valid, true);
    assert.notEqual(edited.suggested_preview.target_calories, 1100);
    assert.deepEqual(edited.active_targets, pinned);

    // Clear biometrics while manual override is ON -> pinned targets stay intact
    const cleared = reconcileGoalState({
      is_manual_override: true,
      active_targets: pinned,
      profile: {
        weight_kg: "",
        height_cm: 0,
        age: null,
        sex: "male",
        activity_level: "moderate",
      },
    });
    assert.equal(cleared.suggested_preview.valid, false);
    assert.deepEqual(cleared.active_targets, pinned);

    // applySuggestedGoals refuses cleanly when preview is invalid
    const refused = applySuggestedGoals(cleared);
    assert.equal(refused.applied, false);
    assert.equal(refused.state.is_manual_override, true);
    assert.deepEqual(refused.state.active_targets, pinned);

    // applySuggestedGoals updates targets & disables override when preview is valid
    const applied = applySuggestedGoals(edited);
    assert.equal(applied.applied, true);
    assert.equal(applied.state.is_manual_override, false);
    assert.equal(
      applied.state.active_targets.target_calories,
      edited.suggested_preview.target_calories,
    );
  });
});
