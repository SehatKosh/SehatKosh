/// <reference types="node" />
// Unit tests for sanitizeAviOutput (raw model output) and buildConversationHistory (follow-ups).
// Runner: Node's built-in `node:test`, same harness as promptGuard.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AVI_EMPTY_FALLBACK,
  buildConversationHistory,
  buildAviRequest,
  parseAviResponse,
  sanitizeAviOutput,
} from "../promptGuard";

// ─── sanitizeAviOutput ───────────────────────────────────────────────────────

test("screenshot greeting: thought channel and checklist removed, answer kept", () => {
  const raw =
    "<unused94>thought The user greeted me. I should:\n1. Greet back\n2. Offer help\n" +
    "Constraint Checklist & Confidence Score:\n1. Safety First: N/A<unused95>" +
    "Hello Ali! How can I help you today?\n\nConstraint Checklist & Confidence Score:\n1. Safety First: N/A\nConfidence: N/A";
  assert.equal(sanitizeAviOutput(raw), "Hello Ali! How can I help you today?");
});

test("unclosed thought block: hidden while streaming, dropped at end keeping prior text", () => {
  const partial = "Sure.<unused94>thought The user wants to know about";
  assert.equal(sanitizeAviOutput(partial, { streaming: true }), "Sure.");
  assert.equal(sanitizeAviOutput("<unused94>thought The user", { streaming: true }), "");
  assert.equal(sanitizeAviOutput(partial), "Sure.");
  // half-received opening tag never flashes
  assert.equal(sanitizeAviOutput("Hi<unus", { streaming: true }), "Hi");
});

test("[/Response] tail and wrapper tags removed, inner text kept", () => {
  assert.equal(sanitizeAviOutput("[Response]Take it with food.[/Response]"), "Take it with food.");
  assert.equal(sanitizeAviOutput("<response>Rest well.</response><end_of_turn><eos>"), "Rest well.");
  assert.equal(sanitizeAviOutput("Drink water.<unused12>"), "Drink water.");
});

test("checklist / self-check tail removed", () => {
  const raw = "Ibuprofen is usually taken with food.\n\nSelf-check:\n- Safety: ok\n- Tone: ok";
  assert.equal(sanitizeAviOutput(raw), "Ibuprofen is usually taken with food.");
  assert.equal(sanitizeAviOutput("Rest.\n**Checklist**\n1. done"), "Rest.");
});

test("explicit Thought: label stripped; unlabeled 'The user' paragraph kept", () => {
  assert.equal(
    sanitizeAviOutput("Thought: The user asks about rest.\n1. Answer\n2. Be brief\n\nGet plenty of sleep."),
    "Get plenty of sleep."
  );
  const plain = "The user guide says rest.\n\nGet plenty of sleep.";
  assert.equal(sanitizeAviOutput(plain), plain);
});

test("normal answer unchanged (markdown kept, 3+ newlines collapsed)", () => {
  const md = "**Ibuprofen** helps with pain.\n\n- Take with food\n- Max 3 doses a day";
  assert.equal(sanitizeAviOutput(md), md);
  assert.equal(sanitizeAviOutput("a\n\n\n\nb"), "a\n\nb");
});

test("empty after strip falls back to the friendly message (not while streaming)", () => {
  assert.equal(sanitizeAviOutput("<unused94>thought only thinking<unused95>"), AVI_EMPTY_FALLBACK);
  assert.equal(sanitizeAviOutput("<unused94>thought never closed"), AVI_EMPTY_FALLBACK);
  assert.equal(sanitizeAviOutput("<unused94>thought", { streaming: true }), "");
  assert.equal(sanitizeAviOutput(""), "");
  assert.equal(parseAviResponse("<unused94>thought x<unused95>").answer, AVI_EMPTY_FALLBACK);
});

// ─── buildConversationHistory ────────────────────────────────────────────────

const u = (content: string) => ({ role: "user", content });
const a = (content: string) => ({ role: "assistant", content });
const fmt = (t: { role: string; content: string }[]) => t.map((m) => `${m.role}: ${m.content}`);

test("empty history (new chat) returns []", () => {
  assert.deepEqual(buildConversationHistory([], "Can I take it?"), []);
});

test("follow-up gets prior turns as role-tagged messages", () => {
  const h = buildConversationHistory([u("Is ibuprofen ok for headache?"), a("Yes, with food.")], "Can I take it?");
  assert.deepEqual(h, [
    { role: "user", content: "Is ibuprofen ok for headache?" },
    { role: "assistant", content: "Yes, with food." },
  ]);
});

test("caps at 6 messages (3 user + 3 assistant), newest kept, oldest first", () => {
  const msgs = [];
  for (let i = 1; i <= 5; i++) msgs.push(u(`q${i}`), a(`a${i}`));
  assert.deepEqual(fmt(buildConversationHistory(msgs, "next")), [
    "user: q3", "assistant: a3", "user: q4", "assistant: a4", "user: q5", "assistant: a5",
  ]);
});

test("each message truncated to 350 chars with ellipsis", () => {
  const h = buildConversationHistory([u("x".repeat(500))], "next");
  assert.equal(h[0].content, `${"x".repeat(349)}…`);
});

test("total budget 1800 chars drops oldest first", () => {
  const msgs = [u("1" + "a".repeat(400)), a("2" + "b".repeat(400)), u("3" + "c".repeat(400)), a("4" + "d".repeat(400)), u("5" + "e".repeat(400)), a("6" + "f".repeat(400))];
  const h = buildConversationHistory(msgs, "next");
  assert.ok(h.reduce((n, m) => n + m.content.length, 0) <= 1800);
  assert.equal(h.length, 5);
  assert.ok(h[0].content.startsWith("2"));
});

test("skips errors, empty, fallback, streaming-incomplete; sanitizes assistant text", () => {
  const h = buildConversationHistory(
    [
      u("Is ibuprofen ok?"),
      { role: "error", content: "Network failed" },
      a(""),
      a(AVI_EMPTY_FALLBACK),
      a("<unused94>thought only<unused95>"),
      { role: "assistant", content: "half an ans", isStreaming: true },
      a("<unused94>thought plan<unused95>Yes, with food.[/Response]"),
      u("   "),
    ],
    "Can I take it?"
  );
  assert.deepEqual(fmt(h), ["user: Is ibuprofen ok?", "assistant: Yes, with food."]);
});

test("latest user message is not duplicated", () => {
  const h = buildConversationHistory([u("Hi"), a("Hello!"), u("Can I take it?")], "Can I take it?");
  assert.deepEqual(fmt(h), ["user: Hi", "assistant: Hello!"]);
});

// ─── buildAviRequest ─────────────────────────────────────────────────────────

test("text turn: no system role; prior turns then the raw new question last", () => {
  const history = buildConversationHistory([u("Is ibuprofen ok?"), a("Yes, with food.")], "How are you?");
  const r = buildAviRequest({ userText: "How are you?", includeHealthProfile: true, profile: { allergies: ["Sulfa"] }, history, hasImage: false });
  assert.equal(r.kind, "messages");
  if (r.kind !== "messages") return;
  assert.deepEqual(r.messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.ok(!r.messages.some((m) => (m.role as string) === "system"));
  assert.ok(!r.messages.some((m) => /You are Avi|\[CONTEXT/.test(m.content)));
  assert.deepEqual(r.messages[r.messages.length - 1], { role: "user", content: "How are you?" });
});

test("history never appears inside the last message", () => {
  const history = buildConversationHistory([u("Is ibuprofen ok?"), a("Yes, with food.")], "Can I take it?");
  const r = buildAviRequest({ userText: "Can I take it?", includeHealthProfile: true, profile: {}, history, hasImage: false });
  if (r.kind !== "messages") throw new Error("expected messages");
  assert.equal(r.messages[r.messages.length - 1].content, "Can I take it?");
  assert.ok(!/ibuprofen|with food|User:|Conversation so far/i.test(r.messages[r.messages.length - 1].content));
});

test("empty history (new chat): only the new question", () => {
  const r = buildAviRequest({ userText: "Hello", includeHealthProfile: true, profile: {}, history: [], hasImage: false });
  if (r.kind !== "messages") throw new Error("expected messages");
  assert.deepEqual(r.messages, [{ role: "user", content: "Hello" }]);
});

test("patient object: expected fields, plain med names, empties omitted, allergies []", () => {
  const full = buildAviRequest({
    userText: "Hi", includeHealthProfile: true, history: [], hasImage: false,
    profile: { name: "Ali", age: 40, gender: "Male", allergies: ["Sulfa"], chronicConditions: ["Asthma"], activeMedications: ["Salbutamol"] },
  });
  assert.deepEqual(full.patient, { name: "Ali", age: 40, gender: "Male", allergies: ["Sulfa"], conditions: ["Asthma"], medications: ["Salbutamol"] });
  const sparse = buildAviRequest({
    userText: "Hi", includeHealthProfile: true, history: [], hasImage: false,
    profile: { name: "", gender: "  ", allergies: [], chronicConditions: [], activeMedications: [] },
  });
  assert.deepEqual(sparse.patient, { allergies: [] });
  assert.ok(!Object.values(sparse.patient).some((v) => v === null || v === undefined));
});

test("R-9 allergy check still runs on the NEW message; user message stays raw", () => {
  const r = buildAviRequest({ userText: "What about my peanut allergy?", includeHealthProfile: true, profile: { allergies: ["Sulfa"] }, history: [], hasImage: false });
  if (r.kind !== "messages") throw new Error("expected messages");
  assert.deepEqual(r.allergyNotes, ["The user mentioned Peanut. It is NOT in their saved allergies."]);
  assert.equal(r.messages[0].content, "What about my peanut allergy?");
  const ok = buildAviRequest({ userText: "My sulfa allergy?", includeHealthProfile: true, profile: { allergies: ["Sulfa"] }, history: [], hasImage: false });
  assert.deepEqual(ok.allergyNotes, []);
});

test("image turn: prompt is the question only, patient serializes to a JSON string, no history", () => {
  const history = buildConversationHistory([u("Is ibuprofen ok?"), a("Yes, with food.")], "What is this report?");
  const r = buildAviRequest({ userText: "What is this report?", includeHealthProfile: true, profile: { name: "Ali", allergies: [] }, history, hasImage: true });
  assert.equal(r.kind, "multipart");
  if (r.kind !== "multipart") return;
  assert.equal(r.prompt, "What is this report?");
  const patientField = JSON.stringify(r.patient);
  assert.equal(typeof patientField, "string");
  assert.deepEqual(JSON.parse(patientField), { name: "Ali", allergies: [] });
});
