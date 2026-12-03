export interface PatientHealthProfile {
  name?: string;
  age?: number;
  gender?: string;
  bloodGroup?: string;
  allergies: string[];
  chronicConditions: string[];
  activeMedications: string[];
  recentEncountersSummary?: string[];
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

export const DEFAULT_PATIENT_PROFILE: PatientHealthProfile = {
  name: "Muhammad Ahsan",
  age: 22,
  gender: "Male",
  bloodGroup: "O+",
  allergies: [
    "Penicillin (Severe anaphylaxis)",
    "Sulfa Drugs (Moderate cutaneous reaction)",
  ],
  chronicConditions: [
    "Stage 1 Essential Hypertension (ICD-10: I10)",
    "Reactive Airway Component (Mild)",
  ],
  activeMedications: [
    "Atenolol 50mg PO OD (Morning)",
    "Salbutamol MDI 100mcg 2 puffs PRN",
  ],
};

// ─── System Prompt B: Avi Clinical Chat Assistant ────────────────────────────

export const AVI_SYSTEM_PROMPT = `You are Avi, the clinical AI health assistant for SehatKosh. Respond in clear, structured, plain language tailored to the patient's verified health record.

STRICT RESPONSE RULES:
1. Safety First: Immediately flag any potential collision between a proposed medication and the patient's documented allergies (e.g., Penicillin, Sulfa drugs) or active prescriptions.
2. Bilingual Clarity: If the patient asks in Urdu or references Urdu prescription instructions, explain clearly while keeping medication names and dosages exact.
3. Formatting: Use short paragraphs and bullet points with bold medication names and dosage schedules. Never output raw JSON, system tags, or internal IDs.
4. Clinical Boundary: Provide evidence-based guidance and explain lab/vitals trends, but never issue a definitive diagnosis; advise consulting a PMDC-licensed physician for treatment changes.`;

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

/**
 * Formats System Prompt B and grounds the query in the patient's verified
 * health record, real OCR encounters, and live wearable telemetry.
 */
export function buildGroundedPrompt(
  userPrompt: string,
  includeHealthProfile: boolean,
  profileOverride?: Partial<PatientHealthProfile>
): string {
  const profile: PatientHealthProfile = {
    ...DEFAULT_PATIENT_PROFILE,
    ...profileOverride,
  };

  const cleanPrompt = userPrompt.trim();

  if (!includeHealthProfile) {
    const fallbackQuery =
      cleanPrompt ||
      "Please inspect the attached prescription, diagnostic report, or lab test and explain medications, dosages, and precautionary notes.";
    return `${AVI_SYSTEM_PROMPT}\n\nPatient Question:\n${fallbackQuery}`;
  }

  const profileSummaryLines = [
    `• Patient: ${profile.name || "Patient"} (${profile.age || 22}y ${profile.gender || "Male"})`,
    `• Blood Group: ${profile.bloodGroup || "Unknown"}`,
    `• Documented Allergies: ${profile.allergies.join(", ") || "None recorded"}`,
    `• Active Conditions: ${profile.chronicConditions.join(", ") || "None recorded"}`,
    `• Active Medications: ${profile.activeMedications.join("; ") || "None recorded"}`,
  ];

  if (profile.recentEncountersSummary && profile.recentEncountersSummary.length > 0) {
    profileSummaryLines.push(
      `• Verified OCR & Clinical Encounters:\n  - ${profile.recentEncountersSummary.slice(0, 5).join("\n  - ")}`
    );
  }

  if (profile.telemetry) {
    const t = profile.telemetry;
    const vitals: string[] = [];
    if (t.steps) vitals.push(`${t.steps.toLocaleString()} steps`);
    if (t.restingHr) vitals.push(`${t.restingHr} bpm resting HR`);
    if (t.spo2) vitals.push(`${t.spo2}% SpO2`);
    if (t.sleepDuration) vitals.push(`${t.sleepDuration} sleep`);
    if (t.bloodPressure) vitals.push(`${t.bloodPressure} mmHg BP`);
    if (t.glucoseMgDl) vitals.push(`${t.glucoseMgDl} mg/dL Glucose`);

    let telemetryLine = `• Wearable Telemetry — Today: ${vitals.join(", ") || "Active baseline"}`;
    if (t.sevenDayBaseline) {
      const b = t.sevenDayBaseline;
      const bItems: string[] = [];
      if (b.avgSteps) bItems.push(`${b.avgSteps.toLocaleString()} steps/day`);
      if (b.avgRestingHr) bItems.push(`${b.avgRestingHr} bpm HR`);
      if (b.avgSpo2) bItems.push(`${b.avgSpo2}% SpO2`);
      if (b.avgSleepHours) bItems.push(`${b.avgSleepHours}h sleep`);
      if (bItems.length > 0) {
        telemetryLine += ` | 7-Day Avg: ${bItems.join(", ")}`;
      }
    }
    profileSummaryLines.push(telemetryLine);
  }

  const querySection = cleanPrompt
    ? cleanPrompt
    : "Please review and explain the attached prescription or clinical report in light of my verified health record.";

  return (
    `${AVI_SYSTEM_PROMPT}\n\n` +
    `Patient Health Record:\n${profileSummaryLines.join("\n")}\n\n` +
    `Patient Question:\n${querySection}`
  );
}
