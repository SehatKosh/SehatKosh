export interface PatientHealthProfile {
  name?: string;
  age?: number;
  gender?: string;
  bloodGroup?: string;
  allergies: string[];
  chronicConditions: string[];
  activeMedications: string[];
  recentEncountersSummary?: string[];
  telemetrySummaryText?: string;
  telemetry?: {
    steps?: number;
    restingHr?: number | null;
    spo2?: number | null;
    bloodPressure?: string | null;
    sleepDuration?: string | null;
    glucoseMgDl?: number | null;
    sevenDayBaseline?: {
      avgSteps?: number;
      avgRestingHr?: number | null;
      avgSpo2?: number | null;
      avgSleepHours?: number | null;
    };
  };
}

// ─── System Prompt B: Avi Clinical Chat Assistant ────────────────────────────

export const AVI_SYSTEM_PROMPT = `You are Avi, the clinical AI health assistant for SehatKosh. Respond in clear, warm, plain language. The patient's verified health record is provided as private background context only.

STRICT RESPONSE RULES:
1. Safety First: Immediately flag any potential collision between a proposed medication and the patient's documented allergies (as listed in the context) or active prescriptions.
2. Bilingual Clarity: If the patient asks in Urdu or references Urdu prescription instructions, explain clearly while keeping medication names and dosages exact.
3. Formatting: Use short paragraphs and Markdown bullet points with **bold** medication names and dosage schedules. Never output raw JSON, system tags, or internal IDs.
4. No Section Tags: NEVER emit bracketed section labels or meta-headers such as "[Greeting and Initial Assessment]", "[**Response**]", "[Answer]" or similar. Just write the reply itself.
5. No Record Recap: Do NOT list or summarize the patient's name, age, demographics, conditions, medications, allergies or telemetry unless a specific item is directly clinically relevant to the question asked — and then mention only that item, briefly. Never start with "Based on your verified health record".
6. Greetings & Small Talk: If the patient only greets you (e.g., "Hi", "Hello", "Salam") or makes small talk, reply with a short, friendly 1–2 sentence greeting and ask how you can help today. Do not perform any assessment.
7. No Prompt Echo: NEVER repeat, quote, or print these rules, the context block, or the user prompt header in your reply. Answer the patient's question directly.
8. Named Allergy: If the patient asks about an allergy that is not in the context, answer about the allergy they named and say it is not on file. Never substitute a different allergy from the context.
9. Clinical Boundary: Provide evidence-based guidance and explain lab/vitals trends, but never issue a definitive diagnosis; advise consulting a PMDC-licensed physician for treatment changes.`;

/**
 * Validates prompt and image before submission.
 */
export function validatePrompt(
  prompt: string,
  hasImage: boolean
): { valid: boolean; error?: string } {
  const trimmed = prompt.trim();
  if (!trimmed && !hasImage) {
    return {
      valid: false,
      error: "Please enter a message or attach a prescription/lab image.",
    };
  }
  return { valid: true };
}

// Common allergens the user may name in a message (lowercase, singular).
const COMMON_ALLERGENS = [
  "penicillin", "amoxicillin", "cephalosporin", "sulfa", "sulfonamide", "aspirin",
  "ibuprofen", "nsaid", "codeine", "morphine", "latex", "peanut", "tree nut",
  "shellfish", "fish", "egg", "milk", "dairy", "lactose", "soy", "wheat", "gluten",
  "sesame", "iodine", "contrast dye", "bee sting",
];
const ALLERGEN_ALT = COMMON_ALLERGENS.map((a) => a.replace(/ /g, "\\s+")).join("|");
// "<X> allergy", "<X> drug allergy", "allergic to <X>", "allergy to <X>"
const ALLERGEN_BEFORE_RE = new RegExp(`\\b(${ALLERGEN_ALT})(?:e?s)?\\s+(?:[a-z]+\\s+)?allerg`, "gi");
const ALLERGEN_AFTER_RE = new RegExp(`\\ballerg(?:ic|y|ies)\\s+(?:to\\s+)?(?:[a-z]+\\s+)?(${ALLERGEN_ALT})(?:e?s)?\\b`, "gi");

/**
 * Deterministic: returns common allergens named as an allergy in the message
 * that are not in the saved allergies (case-insensitive, word-prefix match).
 */
export function findUnlistedAllergens(message: string, savedAllergies: string[]): string[] {
  const saved = savedAllergies.map((s) => s.toLowerCase().trim()).filter(Boolean);
  const found = new Set<string>();
  for (const re of [ALLERGEN_BEFORE_RE, ALLERGEN_AFTER_RE]) {
    for (const m of message.matchAll(re)) found.add(m[1].toLowerCase().replace(/\s+/g, " "));
  }
  return [...found].filter((a) => !saved.some((s) => new RegExp(`\\b${a}`).test(s)));
}

/** One context line per unlisted allergen, e.g. "The user mentioned Penicillin. It is NOT in their saved allergies." */
export function unlistedAllergyNotes(message: string, savedAllergies: string[]): string[] {
  return findUnlistedAllergens(message, savedAllergies).map(
    (a) => `The user mentioned ${a.charAt(0).toUpperCase()}${a.slice(1)}. It is NOT in their saved allergies.`
  );
}

/**
 * Formats System Prompt B and grounds the query in the patient's verified
 * health record, real OCR encounters, and live wearable telemetry.
 */
interface GroundedParts {
  /** Context block (may be ""). */
  context: string;
  /** Deterministic R-9 allergy notes for the NEW user message. */
  allergyNotes: string[];
  /** The question text to send (raw question, or a fallback when empty). */
  query: string;
}

function buildGroundedParts(
  userPrompt: string,
  includeHealthProfile: boolean,
  profileOverride?: Partial<PatientHealthProfile>
): GroundedParts {
  // No mock fallback: fields the caller does not provide are omitted from the context.
  const profile: Partial<PatientHealthProfile> = { ...profileOverride };

  const cleanPrompt = userPrompt.trim();

  if (!includeHealthProfile) {
    const fallbackQuery =
      cleanPrompt ||
      "Please inspect the attached prescription, diagnostic report, or lab test and explain medications, dosages, and precautionary notes.";
    return { context: "", allergyNotes: [], query: fallbackQuery };
  }

  const profileSummaryLines: string[] = [];
  const demo = [
    profile.age ? `${profile.age}y` : "",
    profile.gender || "",
  ].filter(Boolean).join(" ");
  const details = [demo, profile.bloodGroup || ""].filter(Boolean).join(", ");
  if (profile.name || details) {
    profileSummaryLines.push(
      `Patient: ${profile.name || "Patient"}${details ? ` (${details})` : ""}`
    );
  }
  let allergyNotes: string[] = [];
  if (profile.allergies) {
    profileSummaryLines.push(`Allergies: ${profile.allergies.join(", ") || "None on file"}`);
    allergyNotes = unlistedAllergyNotes(cleanPrompt, profile.allergies);
    profileSummaryLines.push(...allergyNotes);
  }
  if (profile.chronicConditions) {
    profileSummaryLines.push(`Conditions: ${profile.chronicConditions.join(", ") || "None on file"}`);
  }
  if (profile.activeMedications) {
    profileSummaryLines.push(`Meds: ${profile.activeMedications.join("; ") || "None on file"}`);
  }

  if (profile.recentEncountersSummary && profile.recentEncountersSummary.length > 0) {
    profileSummaryLines.push(
      `Recent Visits: ${profile.recentEncountersSummary.slice(0, 3).join(" ; ")}`
    );
  }

  if (profile.telemetrySummaryText) {
    profileSummaryLines.push(`Telemetry Summary: ${profile.telemetrySummaryText}`);
  } else if (profile.telemetry) {
    const t = profile.telemetry;
    const vitals: string[] = [];
    if (t.steps) vitals.push(`${t.steps.toLocaleString()} steps`);
    if (t.restingHr) vitals.push(`${t.restingHr} bpm HR`);
    if (t.spo2) vitals.push(`${t.spo2}% SpO2`);
    if (t.sleepDuration) vitals.push(`${t.sleepDuration} sleep`);
    if (t.bloodPressure) vitals.push(`${t.bloodPressure} mmHg BP`);
    if (t.glucoseMgDl) vitals.push(`${t.glucoseMgDl} mg/dL Glucose`);

    let telemetryLine = `Telemetry: ${vitals.join(", ") || "No readings yet"}`;
    if (t.sevenDayBaseline && t.sevenDayBaseline.avgSteps) {
      const b = t.sevenDayBaseline;
      const bItems: string[] = [`${(b.avgSteps ?? 0).toLocaleString()} steps/d`];
      if (b.avgRestingHr) bItems.push(`${b.avgRestingHr} bpm`);
      if (b.avgSpo2) bItems.push(`${b.avgSpo2}% SpO2`);
      if (b.avgSleepHours) bItems.push(`${b.avgSleepHours}h sleep`);
      telemetryLine += ` | 7d Avg: ${bItems.join(", ")}`;
    }
    profileSummaryLines.push(telemetryLine);
  }

  const querySection = cleanPrompt
    ? cleanPrompt
    : "Please review and explain the attached prescription or clinical report in light of my verified health record.";

  return {
    context: `[CONTEXT — DO NOT ECHO]\n${profileSummaryLines.join("\n")}\n[/CONTEXT]`,
    allergyNotes,
    query: querySection,
  };
}

function allergyNoteLine(notes: string[]): string {
  return notes.length
    ? `[Note: ${notes.join(" ")} Say so, and answer about the allergy the user named, not a saved one.]`
    : "";
}

/**
 * Single-string prompt (system + context + current question only, never history).
 * Used for image turns, which the Avi server accepts only as multipart `prompt` + `file`.
 */
export function buildGroundedPrompt(
  userPrompt: string,
  includeHealthProfile: boolean,
  profileOverride?: Partial<PatientHealthProfile>
): string {
  const { context, allergyNotes, query } = buildGroundedParts(userPrompt, includeHealthProfile, profileOverride);
  if (!context) return `${AVI_SYSTEM_PROMPT}\n\nPatient Question:\n${query}`;
  const note = allergyNoteLine(allergyNotes);
  return (
    `${AVI_SYSTEM_PROMPT}\n\n${context}\n\n` +
    `User: ${query}\n` +
    // Repeated next to the question: small models follow it there, not only in the context block.
    (note ? `${note}\n` : "") +
    `Assistant:`
  );
}

/** System message for role-based requests: base prompt, profile context, follow-up rule, R-9 note. */
export function buildGroundedSystemPrompt(
  userPrompt: string,
  includeHealthProfile: boolean,
  profileOverride?: Partial<PatientHealthProfile>
): string {
  const { context, allergyNotes } = buildGroundedParts(userPrompt, includeHealthProfile, profileOverride);
  return [AVI_SYSTEM_PROMPT, context, HISTORY_INSTRUCTION, allergyNoteLine(allergyNotes)]
    .filter(Boolean)
    .join("\n\n");
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** Patient object sent with every Avi request. The server owns the safety prompt. */
export interface AviPatient {
  name?: string;
  age?: number;
  gender?: string;
  allergies: string[];
  conditions?: string[];
  medications?: string[];
}

export type AviRequest =
  | { kind: "messages"; messages: ChatTurn[]; patient: AviPatient; allergyNotes: string[] }
  | { kind: "multipart"; prompt: string; patient: AviPatient; allergyNotes: string[] };

const cleanList = (xs?: string[]) => (xs ?? []).map((x) => (x ?? "").trim()).filter(Boolean);

/** Builds the patient object from held profile data; empty fields are omitted (allergies always present). */
export function buildAviPatient(profile?: Partial<PatientHealthProfile>): AviPatient {
  const p = profile ?? {};
  const out: AviPatient = { allergies: cleanList(p.allergies) };
  if (p.name?.trim()) out.name = p.name.trim();
  if (typeof p.age === "number" && p.age > 0) out.age = p.age;
  if (p.gender?.trim()) out.gender = p.gender.trim();
  const conditions = cleanList(p.chronicConditions);
  if (conditions.length) out.conditions = conditions;
  const medications = cleanList(p.activeMedications);
  if (medications.length) out.medications = medications;
  return out;
}

/**
 * Builds the Avi request. No system message or base prompt: the server owns the safety prompt.
 * Text turns: JSON `messages` (sanitized prior turns + the raw new question last) + `patient`.
 * Image turns: multipart `prompt` = current question only + `patient`; no history.
 * R-9 allergy notes are still computed client-side from the new message and current profile.
 */
export function buildAviRequest(opts: {
  userText: string;
  includeHealthProfile: boolean;
  profile?: Partial<PatientHealthProfile>;
  history: ChatTurn[];
  hasImage: boolean;
}): AviRequest {
  const patient = buildAviPatient(opts.includeHealthProfile ? opts.profile : undefined);
  const allergyNotes = opts.includeHealthProfile
    ? unlistedAllergyNotes(opts.userText.trim(), opts.profile?.allergies ?? [])
    : [];
  const question = opts.userText.trim();
  if (opts.hasImage) {
    return { kind: "multipart", prompt: question, patient, allergyNotes };
  }
  return {
    kind: "messages",
    messages: [
      ...opts.history.filter((t) => t.role === "user" || t.role === "assistant"),
      { role: "user", content: question },
    ],
    patient,
    allergyNotes,
  };
}

const RECORD_FIELD_RE =
  /^\s*(?:[*\-•]\s*)?(?:\*\*)?\s*(?:Patient|Name|Age|Gender|Blood ?Group|Demographics|Allerg(?:y|ies)|Conditions?|Chronic Conditions|Meds|Medications?|Active Medications|Recent Visits|Telemetry(?: Summary)?|Vitals|7d Avg)\s*:?\s*(?:\*\*)?\s*:/i;

const RECAP_LEADIN_RE =
  /^(?:\*\*)?\s*(?:Based on|According to|From|Looking at|Reviewing)\s+(?:your|the)\s+(?:verified\s+)?(?:health|medical|patient)\s+(?:record|profile|context|history)\s*(?:\*\*)?\s*:\s*(.*)$/i;

/** Raw context line exactly as built by buildGroundedPrompt(), e.g. "Patient: Name (22y Male, O+)". */
const RAW_CONTEXT_LINE_RE =
  /^\s*(?:Patient:\s.*\(\d+y\b.*\)|Telemetry(?: Summary)?:\s.*|Recent Visits:\s.*)$/i;

/**
 * Removes a leaked "Based on your verified health record: * **Conditions:** ..."
 * recap block and raw context lines echoed by the model.
 */
function stripRecordPreamble(input: string): string {
  const lines = input.split("\n");
  const out: string[] = [];
  let inRecap = false;

  for (const line of lines) {
    const trimmed = line.trim();

    const leadIn = trimmed.match(RECAP_LEADIN_RE);
    if (leadIn) {
      const rest = leadIn[1].trim();
      // Only treat as a recap when the colon is followed by nothing or by record fields.
      if (!rest || RECORD_FIELD_RE.test(rest)) {
        inRecap = true;
        continue;
      }
    }

    if (RAW_CONTEXT_LINE_RE.test(trimmed)) continue;

    if (inRecap) {
      if (!trimmed) continue;
      if (RECORD_FIELD_RE.test(trimmed)) continue;
      if (/^\s{2,}[*\-•]\s/.test(line)) continue; // nested recap bullet
      inRecap = false;
    }

    out.push(line);
  }

  return out.join("\n");
}

export interface ParsedAviResponse {
  thinking: string;
  answer: string;
  isThinking: boolean;
}

/**
 * Strips any echoed system-prompt / patient-context blocks and separates
 * model reasoning (<thought>...</thought> or <thinking>...</thinking>)
 * from the final patient-facing answer for collapsible Gemini/Claude-style UI.
 */
export function parseAviResponse(
  rawText: string,
  opts: { streaming?: boolean } = {}
): ParsedAviResponse {
  if (!rawText) {
    return { thinking: "", answer: "", isThinking: false };
  }

  let text = sanitizeAviOutput(rawText, opts);

  // 1. Strip leaked [CONTEXT] ... [/CONTEXT] or echoed system prompt blocks
  text = text.replace(/\[CONTEXT[^\]]*\][\s\S]*?\[\/CONTEXT\]/gi, "");
  text = text.replace(
    /You are Avi, the clinical AI health assistant[\s\S]*?(?:User:|Patient Question:)[\s\S]*?(?:Assistant:|\n\n)/gi,
    ""
  );
  text = text.replace(/^\s*Assistant:\s*/i, "");

  // 1b. Strip leaked bracketed section tags, e.g. "[**Greeting and Initial Assessment**]",
  //     "[Greeting]", "[Response]". Markdown links "[text](url)" are preserved.
  text = text.replace(/\[\s*\*{1,3}[^\]\n]{1,80}?\*{1,3}\s*\](?!\()[ \t]*:?/g, "");
  text = text.replace(
    /\[\s*(?:Greeting|Initial Assessment|Assessment|Response|Answer|Summary|Patient Context|Patient Record|Context|Introduction)[^\]\n]{0,60}\](?!\()[ \t]*:?/gi,
    ""
  );

  // 1c. Strip echoed patient-record preamble ("Based on your verified health record:"
  //     followed by a recap list of Patient/Conditions/Medications/Allergies/Telemetry).
  text = stripRecordPreamble(text);

  // 2. Extract <thought>...</thought> or <thinking>...</thinking>
  const closedRegex = /<(thought|thinking)>([\s\S]*?)<\/\1>/gi;
  const thoughtParts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = closedRegex.exec(text)) !== null) {
    const inner = match[2].trim();
    if (inner) thoughtParts.push(inner);
  }
  let answer = text.replace(closedRegex, "");

  // 3. Handle unclosed <thought> / <thinking> while streaming
  let isThinking = false;
  const openMatch = answer.match(/<(thought|thinking)>([\s\S]*)$/i);
  if (openMatch) {
    isThinking = true;
    const partial = openMatch[2].trim();
    if (partial) thoughtParts.push(partial);
    answer = answer.slice(0, openMatch.index);
  }

  answer = answer.trim();
  if (!answer && !isThinking && !opts.streaming) answer = AVI_EMPTY_FALLBACK;

  return {
    thinking: thoughtParts.join("\n\n").trim(),
    answer,
    isThinking,
  };
}

// ─── Output sanitizer (raw model channels / tags) ───────────────────────────

export const AVI_EMPTY_FALLBACK = "I couldn't answer that, please try again.";

const THOUGHT_OPEN = "<unused94>";
const THOUGHT_CLOSE = "<unused95>";
const CHECKLIST_LINE_RE = /^[ \t]*(?:[#>*_ \t]*)(?:Constraint Checklist|Confidence Score|Self-?check|Checklist)\b/im;
const META_LINE_RE = /^[ \t]*(?:[*_]*Confidence(?: Score)?[*_]*\s*:.*|N\/A\s*\(.*\)[ \t]*)$/gim;

/**
 * Removes model-internal output (thought channel, special tokens, wrapper tags,
 * self-check tails) from Avi text. Pure; call on the accumulated buffer on every
 * streaming render and once on the final text.
 */
export function sanitizeAviOutput(text: string, opts: { streaming?: boolean } = {}): string {
  if (!text || !text.trim()) return "";
  const streaming = !!opts.streaming;
  let out = text;

  // 1. Thought channel: closed blocks, then an unclosed one (hidden while streaming,
  //    dropped at the end — text before it is kept either way).
  while (true) {
    const start = out.indexOf(THOUGHT_OPEN);
    if (start === -1) break;
    const end = out.indexOf(THOUGHT_CLOSE, start + THOUGHT_OPEN.length);
    if (end === -1) {
      out = out.slice(0, start);
      break;
    }
    out = out.slice(0, start) + out.slice(end + THOUGHT_CLOSE.length);
  }

  // 2. Remaining special tokens.
  out = out.replace(/<unused\d+>/g, "");
  out = out.replace(/<start_of_turn>(?:model|user)?/g, "");
  out = out.replace(/<(?:end_of_turn|eos|bos)>/g, "");

  // 3. Wrapper tags (keep inner text).
  out = out.replace(/\[\/?Response\]/gi, "").replace(/<\/?response>/gi, "");

  // 4. While streaming, hide a half-received tag at the tail ("<unus", "[/Resp").
  if (streaming) {
    out = out.replace(/<[\w\/]{0,20}$/, "").replace(/\[\/?[A-Za-z]{0,9}$/, "");
  }

  // 5. Explicit leading "Thought:"/"Thinking:" block: drop through the first blank line
  //    that is followed by a non-list paragraph (the real answer).
  const label = out.match(/^\s*(?:\*\*)?(?:Thought|Thinking)(?:\*\*)?\s*:/i);
  if (label) {
    const rest = out.slice(label[0].length);
    const re = /\n[ \t]*\n(?=[ \t]*(?!\d+[.)]\s|[-*•]\s)\S)/g;
    const m = re.exec(rest);
    out = m ? rest.slice(m.index + m[0].length) : "";
  }

  // 6. Self-check tail and stray meta lines.
  const tail = out.match(CHECKLIST_LINE_RE);
  if (tail && tail.index !== undefined) out = out.slice(0, tail.index);
  out = out.replace(META_LINE_RE, "");

  // 7. Whitespace.
  out = out.replace(/\n{3,}/g, "\n\n").trim();

  if (!out && !streaming) return AVI_EMPTY_FALLBACK;
  return out;
}

// ─── Conversation history (short follow-ups) ─────────────────────────────────

export interface HistoryMessage {
  role: string; // "user" | "assistant" | "error"
  content: string;
  isStreaming?: boolean;
}

export const HISTORY_MAX_MESSAGES = 6;
export const HISTORY_MAX_PER_ROLE = 3;
export const HISTORY_MAX_CHARS_PER_MSG = 350;
export const HISTORY_BUDGET_CHARS = 1800;
export const HISTORY_INSTRUCTION =
  "Use the conversation so far to understand short follow-ups. Answer only the latest question. Do not repeat earlier answers or greetings.";

function truncateForHistory(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > HISTORY_MAX_CHARS_PER_MSG
    ? flat.slice(0, HISTORY_MAX_CHARS_PER_MSG - 1).trimEnd() + "…"
    : flat;
}

/**
 * Picks recent role-tagged turns from the current conversation (messages oldest first).
 * Text only, sanitized; returns [] when there is no usable history.
 */
export function buildConversationHistory(messages: HistoryMessage[], newUserText: string): ChatTurn[] {
  const usable: Array<{ role: "user" | "assistant"; text: string }> = [];
  for (const m of messages) {
    if (m.isStreaming) continue;
    if (m.role !== "user" && m.role !== "assistant") continue;
    const raw = m.role === "assistant" ? sanitizeAviOutput(m.content || "") : (m.content || "").trim();
    if (!raw || raw === AVI_EMPTY_FALLBACK) continue;
    usable.push({ role: m.role, text: truncateForHistory(raw) });
  }

  // Never repeat the question being asked now (e.g. a retry already shown on screen).
  const newest = truncateForHistory(newUserText || "");
  const last = usable[usable.length - 1];
  if (last && last.role === "user" && last.text === newest) usable.pop();

  const picked: typeof usable = [];
  const counts = { user: 0, assistant: 0 };
  for (let i = usable.length - 1; i >= 0 && picked.length < HISTORY_MAX_MESSAGES; i--) {
    const m = usable[i];
    if (counts[m.role] >= HISTORY_MAX_PER_ROLE) continue;
    counts[m.role] += 1;
    picked.unshift(m);
  }

  // Drop oldest first until the total fits the budget.
  let turns: ChatTurn[] = picked.map((m) => ({ role: m.role, content: m.text }));
  const total = (t: ChatTurn[]) => t.reduce((n, m) => n + m.content.length, 0);
  while (turns.length && total(turns) > HISTORY_BUDGET_CHARS) turns = turns.slice(1);
  return turns;
}
