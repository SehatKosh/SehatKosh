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
export function buildGroundedPrompt(
  userPrompt: string,
  includeHealthProfile: boolean,
  profileOverride?: Partial<PatientHealthProfile>
): string {
  // No mock fallback: fields the caller does not provide are omitted from the context.
  const profile: Partial<PatientHealthProfile> = { ...profileOverride };

  const cleanPrompt = userPrompt.trim();

  if (!includeHealthProfile) {
    const fallbackQuery =
      cleanPrompt ||
      "Please inspect the attached prescription, diagnostic report, or lab test and explain medications, dosages, and precautionary notes.";
    return `${AVI_SYSTEM_PROMPT}\n\nPatient Question:\n${fallbackQuery}`;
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

  return (
    `${AVI_SYSTEM_PROMPT}\n\n` +
    `[CONTEXT — DO NOT ECHO]\n${profileSummaryLines.join("\n")}\n[/CONTEXT]\n\n` +
    `User: ${querySection}\n` +
    // Repeated next to the question: small models follow it there, not only in the context block.
    (allergyNotes.length
      ? `[Note: ${allergyNotes.join(" ")} Say so, and answer about the allergy the user named, not a saved one.]\n`
      : "") +
    `Assistant:`
  );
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
export function parseAviResponse(rawText: string): ParsedAviResponse {
  if (!rawText) {
    return { thinking: "", answer: "", isThinking: false };
  }

  let text = rawText;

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

  return {
    thinking: thoughtParts.join("\n\n").trim(),
    answer: answer.trim(),
    isThinking,
  };
}
