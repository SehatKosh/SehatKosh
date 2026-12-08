/// <reference types="node" />
// Unit tests for sanitizeAviOutput (raw model output) and buildConversationHistory (follow-ups).
// Runner: Node's built-in `node:test`, same harness as promptGuard.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AVI_EMPTY_FALLBACK,
  HISTORY_INSTRUCTION,
  buildConversationHistory,
  buildGroundedPrompt,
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

test("empty history returns empty string", () => {
  assert.equal(buildConversationHistory([], "Can I take it?"), "");
});

test("follow-up gets prior turn; instruction line precedes history", () => {
  const h = buildConversationHistory([u("Is ibuprofen ok for headache?"), a("Yes, with food.")], "Can I take it?");
  assert.equal(
    h,
    `${HISTORY_INSTRUCTION}\nConversation so far:\nUser: Is ibuprofen ok for headache?\nAvi: Yes, with food.`
  );
});

test("caps at 6 messages (3 user + 3 assistant), newest kept, oldest first", () => {
  const msgs = [];
  for (let i = 1; i <= 5; i++) msgs.push(u(`q${i}`), a(`a${i}`));
  const lines = buildConversationHistory(msgs, "next").split("\n").slice(2);
  assert.deepEqual(lines, ["User: q3", "Avi: a3", "User: q4", "Avi: a4", "User: q5", "Avi: a5"]);
});

test("each message truncated to 350 chars with ellipsis", () => {
  const h = buildConversationHistory([u("x".repeat(500))], "next");
  const line = h.split("\n")[2];
  assert.equal(line, `User: ${"x".repeat(349)}…`);
});

test("total budget 1800 chars drops oldest first", () => {
  const msgs = [u("1" + "a".repeat(400)), a("2" + "b".repeat(400)), u("3" + "c".repeat(400)), a("4" + "d".repeat(400)), u("5" + "e".repeat(400)), a("6" + "f".repeat(400))];
  const lines = buildConversationHistory(msgs, "next").split("\n").slice(2);
  assert.ok(lines.join("\n").length <= 1800);
  assert.equal(lines.length, 5);
  assert.ok(lines[0].startsWith("Avi: 2"));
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
  assert.equal(h.split("\n").slice(2).join("|"), "User: Is ibuprofen ok?|Avi: Yes, with food.");
});

test("latest user message is not duplicated", () => {
  const h = buildConversationHistory([u("Hi"), a("Hello!"), u("Can I take it?")], "Can I take it?");
  assert.deepEqual(h.split("\n").slice(2), ["User: Hi", "Avi: Hello!"]);
});

test("grounded prompt: history sits before the new question; allergy note still from new message", () => {
  const history = buildConversationHistory([u("Is ibuprofen ok?"), a("Yes, with food.")], "What about my peanut allergy?");
  const p = buildGroundedPrompt("What about my peanut allergy?", true, { allergies: ["Sulfa"] }, history);
  assert.ok(p.indexOf("Conversation so far:") < p.indexOf("User: What about my peanut allergy?"));
  assert.ok(p.indexOf("[/CONTEXT]") < p.indexOf("Conversation so far:"));
  assert.match(p, /peanut/i);
  assert.equal(p.split("You are Avi").length, 2); // system prompt once
});
