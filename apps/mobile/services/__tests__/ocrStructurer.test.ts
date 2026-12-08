/// <reference types="node" />
// Unit tests for the deterministic OCR fallback parser.
// Runner: Node's built-in `node:test` (no extra dependency). The file is
// transpiled with the repo's `typescript` and `./aviClient` is stubbed because
// it imports Expo native modules.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";

// `../ocrStructurer` -> `./aviClient` pulls in Expo/React Native native modules
// (Flow source, `__DEV__` globals) that cannot load under Node. Stub them before
// importing lazily; static imports are hoisted above any setup code.
const STUBBED = new Set([
  "@react-native-async-storage/async-storage",
  "expo-image-manipulator",
  "expo-file-system/legacy",
]);
const mod = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown };
const origLoad = mod._load;
mod._load = function (req: string, ...rest: unknown[]) {
  if (STUBBED.has(req)) return { __esModule: true, default: {} };
  return origLoad.call(this, req, ...rest);
};

let deterministicParseScribeText: typeof import("../ocrStructurer").deterministicParseScribeText;

before(async () => {
  ({ deterministicParseScribeText } = await import("../ocrStructurer"));
});

function onlyMed(text: string) {
  const r = deterministicParseScribeText(text);
  assert.equal(r.medications.length, 1, `expected 1 med for "${text}"`);
  return r.medications[0];
}

test("plus notation: Tab Augmentin 625mg 1+0+1 x 5 days", () => {
  const m = onlyMed("Tab Augmentin 625mg 1+0+1 x 5 days");
  assert.equal(m.name, "Augmentin");
  assert.equal(m.strength, "625mg");
  assert.equal(m.dosage_frequency, "1-0-1");
  assert.equal(m.duration, "5 days");
});

test("plus notation: Panadol 1+1+1 after meals", () => {
  const m = onlyMed("Panadol 1+1+1 after meals");
  assert.equal(m.name, "Panadol");
  assert.match(m.instructions_urdu_or_eng ?? "", /after meals/);
  assert.equal(m.dosage_frequency, "1-1-1");
});

test("plus notation: Hydryllin 0+0+1", () => {
  const m = onlyMed("Hydryllin 0+0+1");
  assert.equal(m.name, "Hydryllin");
  assert.equal(m.dosage_frequency, "0-0-1");
});

test("plus notation tolerates spaces and two-slot form", () => {
  assert.equal(onlyMed("Tab Brufen 1 + 0 + 1").dosage_frequency, "1-0-1");
  assert.equal(onlyMed("Tab Brufen 1+1").dosage_frequency, "1-1");
  assert.equal(onlyMed("Tab Brufen 0+1+0").dosage_frequency, "0-1-0");
});

test("lab without range: HbA1c 6.1 %", () => {
  const r = deterministicParseScribeText("HbA1c 6.1 %");
  assert.equal(r.lab_observations.length, 1);
  const l = r.lab_observations[0];
  assert.equal(l.test_name, "HbA1c");
  assert.equal(Number(l.value), 6.1);
  assert.equal(l.unit, "%");
  assert.equal(r.medications.length, 0);
});

test("lab separators and case: 'fbs: 110 mg/dL', 'TSH - 2.5'", () => {
  const r = deterministicParseScribeText("fbs: 110 mg/dL\nTSH - 2.5");
  assert.equal(r.lab_observations.length, 2);
  assert.equal(r.lab_observations[0].unit, "mg/dL");
  assert.equal(r.lab_observations[1].value, "2.5");
  assert.equal(r.lab_observations[1].unit, null);
});

test("regression: dash form 1-0-1", () => {
  const m = onlyMed("Tab Amoxil 500mg 1-0-1");
  assert.equal(m.name, "Amoxil");
  assert.equal(m.dosage_frequency, "1-0-1");
});

test("regression: OD and BD", () => {
  assert.equal(onlyMed("Tab Lipitor 10mg OD").dosage_frequency, "OD");
  assert.equal(onlyMed("Cap Omeprazole 20mg bd").dosage_frequency, "BD");
});

test("regression: pipe lab rows still parsed", () => {
  const r = deterministicParseScribeText("Hemoglobin | 13.2 | g/dL | 13.0-17.0");
  assert.equal(r.lab_observations.length, 1);
  assert.equal(r.lab_observations[0].flag, "NORMAL");
});

test("phone number and date do not become labs", () => {
  const r = deterministicParseScribeText("0300-1234567\n12/05/2026\nPh: 042 35761234");
  assert.equal(r.lab_observations.length, 0);
});
