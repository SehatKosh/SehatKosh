/// <reference types="node" />
// Unit tests for the deterministic named-allergy check (I-11 follow-up).
// Runner: Node's built-in `node:test`, same harness as ocrStructurer.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGroundedPrompt, findUnlistedAllergens, unlistedAllergyNotes } from "../promptGuard";

test("named allergy not on file is detected", () => {
  assert.deepEqual(findUnlistedAllergens("Is Ibuprofen safe with my Penicillin allergy?", ["Sulfa"]), ["penicillin"]);
});

test("named allergy on file is not reported (case-insensitive, word prefix)", () => {
  assert.deepEqual(findUnlistedAllergens("Is Ibuprofen safe with my sulfa allergy?", ["Sulfa drugs"]), []);
});

test("message without an allergy mention returns nothing", () => {
  assert.deepEqual(findUnlistedAllergens("Is Ibuprofen safe to take with food?", ["Sulfa"]), []);
  assert.deepEqual(findUnlistedAllergens("I had eggs and fish for lunch", []), []);
});

test("drug named in the question is not treated as an allergy", () => {
  assert.deepEqual(findUnlistedAllergens("Can I take aspirin with my peanut allergy?", []), ["peanut"]);
});

test("'allergic to X' and plural forms", () => {
  assert.deepEqual(findUnlistedAllergens("I am allergic to peanuts and latex", []), ["peanut"]);
  assert.deepEqual(findUnlistedAllergens("allergy to shellfish", ["fish"]), ["shellfish"]);
  assert.deepEqual(findUnlistedAllergens("my fish allergy", ["Shellfish"]), ["fish"]);
  assert.deepEqual(findUnlistedAllergens("I'm allergic to shellfish", ["Penicillin"]), ["shellfish"]);
});

test("note line format", () => {
  assert.deepEqual(unlistedAllergyNotes("my penicillin allergy", []), [
    "The user mentioned Penicillin. It is NOT in their saved allergies.",
  ]);
});

test("buildGroundedPrompt adds the note only when needed", () => {
  const p = { allergies: ["Sulfa"], chronicConditions: [], activeMedications: [] };
  assert.match(buildGroundedPrompt("Is Ibuprofen safe with my Penicillin allergy?", true, p), /The user mentioned Penicillin\. It is NOT in their saved allergies\./);
  assert.doesNotMatch(buildGroundedPrompt("Is Ibuprofen safe with my Sulfa allergy?", true, p), /NOT in their saved allergies/);
  assert.doesNotMatch(buildGroundedPrompt("How many steps did I walk?", true, p), /NOT in their saved allergies/);
  // also repeated right after the question
  assert.match(buildGroundedPrompt("Is Ibuprofen safe with my Penicillin allergy?", true, p), /User: .*\n\[Note: The user mentioned Penicillin\./);
});
