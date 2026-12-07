import type { FHIRBundle, FHIRBundleEntry } from "@sehatkosh/types";
import { getAviBaseUrl } from "./aviClient";

export type DocumentType = "PRESCRIPTION" | "LAB_REPORT" | "CLINICAL_NOTE";
export type LabFlag = "NORMAL" | "HIGH" | "LOW" | "UNKNOWN";

export interface StructuredVitals {
  blood_pressure: string | null;
  heart_rate_bpm: number | null;
  temperature_f: number | null;
  spo2_percent: number | null;
  weight_kg: number | null;
}

export interface StructuredMedication {
  name: string;
  strength: string | null;
  dosage_frequency: string | null;
  duration: string | null;
  instructions_urdu_or_eng: string | null;
  has_illegible_part: boolean;
}

export interface StructuredLabObservation {
  test_name: string;
  value: string;
  unit: string | null;
  reference_range: string | null;
  flag: LabFlag;
}

export interface StructuredClinicalExtraction {
  document_type: DocumentType;
  facility_or_clinic: string | null;
  doctor_name: string | null;
  visit_date: string | null;
  chief_complaint_or_diagnosis: string[];
  vitals: StructuredVitals;
  medications: StructuredMedication[];
  lab_observations: StructuredLabObservation[];
  clinical_notes: string | null;
  requires_manual_review: boolean;
  structurer_source?: "medgemma" | "deterministic_fallback";
}

// ─── System Prompt A: Scribe OCR -> Structured EMR & FHIR JSON Extractor ───────

export const OCR_STRUCTURER_SYSTEM_PROMPT = `You are a strict clinical data structuring parser for SehatKosh EMR. Your ONLY job is to convert raw bilingual (English and Urdu) medical OCR text into a single valid JSON object matching the exact schema below.

STRICT OUTPUT RULES:
1. Output ONLY raw, valid JSON. Do NOT wrap output in \`\`\`json markdown fences, do NOT include explanations, greetings, or trailing commentary. Emit compact single-line JSON with no indentation or extra whitespace.
2. Preserve exact numbers, units, drug names, and Urdu dosage instructions as written in the source text. NEVER invent, guess, or autocomplete missing dosages, diagnoses, or lab values.
3. If the OCR text contains "[illegible]" or unclear handwriting, preserve "[illegible]" in the string and set "requires_manual_review": true.
4. Parse pipe-delimited lab rows (e.g., "Hemoglobin | 13.2 | g/dL | 13.0-17.0") into the "lab_observations" array.
5. If a field is not present in the OCR text, use null for strings or [] for arrays.

REQUIRED JSON SCHEMA:
{
  "document_type": "PRESCRIPTION" | "LAB_REPORT" | "CLINICAL_NOTE",
  "facility_or_clinic": string | null,
  "doctor_name": string | null,
  "visit_date": "YYYY-MM-DD" | null,
  "chief_complaint_or_diagnosis": string[],
  "vitals": {
    "blood_pressure": string | null,
    "heart_rate_bpm": number | null,
    "temperature_f": number | null,
    "spo2_percent": number | null,
    "weight_kg": number | null
  },
  "medications": [
    {
      "name": string,
      "strength": string | null,
      "dosage_frequency": string | null,
      "duration": string | null,
      "instructions_urdu_or_eng": string | null,
      "has_illegible_part": boolean
    }
  ],
  "lab_observations": [
    {
      "test_name": string,
      "value": string,
      "unit": string | null,
      "reference_range": string | null,
      "flag": "NORMAL" | "HIGH" | "LOW" | "UNKNOWN"
    }
  ],
  "clinical_notes": string | null,
  "requires_manual_review": boolean
}`;

// ─── JSON Sanitization & Validation ──────────────────────────────────────────

function stripMarkdownFences(raw: string): string {
  let cleaned = raw.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

function toNullableString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toNullableNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const num = Number(val.replace(/[^\d.-]/g, ""));
    if (Number.isFinite(num) && val.trim() !== "") return num;
  }
  return null;
}

function normalizeLabFlag(val: unknown): LabFlag {
  if (typeof val !== "string") return "UNKNOWN";
  const upper = val.trim().toUpperCase();
  if (upper === "NORMAL" || upper === "HIGH" || upper === "LOW") {
    return upper;
  }
  return "UNKNOWN";
}

function normalizeStructuredJson(
  parsed: Record<string, unknown>,
  rawText: string,
  source: "medgemma" | "deterministic_fallback"
): StructuredClinicalExtraction {
  const docTypeRaw =
    typeof parsed.document_type === "string"
      ? parsed.document_type.toUpperCase()
      : "";
  const document_type: DocumentType =
    docTypeRaw === "LAB_REPORT" || docTypeRaw === "CLINICAL_NOTE"
      ? docTypeRaw
      : "PRESCRIPTION";

  const vitalsObj =
    parsed.vitals && typeof parsed.vitals === "object"
      ? (parsed.vitals as Record<string, unknown>)
      : {};

  const medsArray = Array.isArray(parsed.medications) ? parsed.medications : [];
  const labsArray = Array.isArray(parsed.lab_observations)
    ? parsed.lab_observations
    : [];
  const dxArray = Array.isArray(parsed.chief_complaint_or_diagnosis)
    ? parsed.chief_complaint_or_diagnosis
        .filter((item): item is string => typeof item === "string")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const medications: StructuredMedication[] = medsArray
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
    .map((m) => {
      const name = typeof m.name === "string" ? m.name.trim() : "";
      const strength = toNullableString(m.strength);
      const dosage_frequency = toNullableString(m.dosage_frequency);
      const duration = toNullableString(m.duration);
      const instructions_urdu_or_eng = toNullableString(
        m.instructions_urdu_or_eng
      );
      const combined = `${name} ${strength ?? ""} ${dosage_frequency ?? ""} ${
        duration ?? ""
      } ${instructions_urdu_or_eng ?? ""}`;
      const hasIllegible =
        Boolean(m.has_illegible_part) ||
        combined.toLowerCase().includes("[illegible]");

      return {
        name,
        strength,
        dosage_frequency,
        duration,
        instructions_urdu_or_eng,
        has_illegible_part: hasIllegible,
      };
    })
    .filter((m) => m.name.length > 0);

  const lab_observations: StructuredLabObservation[] = labsArray
    .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
    .map((l) => ({
      test_name:
        typeof l.test_name === "string" ? l.test_name.trim() : "Lab Test",
      value:
        typeof l.value === "string" || typeof l.value === "number"
          ? String(l.value).trim()
          : "",
      unit: toNullableString(l.unit),
      reference_range: toNullableString(l.reference_range),
      flag: normalizeLabFlag(l.flag),
    }))
    .filter((l) => l.test_name.length > 0 && l.value.length > 0);

  const hasIllegibleInRaw = rawText.toLowerCase().includes("[illegible]");
  const hasIllegibleInMed = medications.some((m) => m.has_illegible_part);

  return {
    document_type,
    facility_or_clinic: toNullableString(parsed.facility_or_clinic),
    doctor_name: toNullableString(parsed.doctor_name),
    visit_date: toNullableString(parsed.visit_date),
    chief_complaint_or_diagnosis: dxArray,
    vitals: {
      blood_pressure: toNullableString(vitalsObj.blood_pressure),
      heart_rate_bpm: toNullableNumber(vitalsObj.heart_rate_bpm),
      temperature_f: toNullableNumber(vitalsObj.temperature_f),
      spo2_percent: toNullableNumber(vitalsObj.spo2_percent),
      weight_kg: toNullableNumber(vitalsObj.weight_kg),
    },
    medications,
    lab_observations,
    clinical_notes: toNullableString(parsed.clinical_notes) ?? (rawText.trim() || null),
    requires_manual_review:
      Boolean(parsed.requires_manual_review) ||
      hasIllegibleInRaw ||
      hasIllegibleInMed,
    structurer_source: source,
  };
}

// ─── Deterministic Regex Fallback Parser ─────────────────────────────────────

function computeNumericFlag(valueStr: string, rangeStr: string | null): LabFlag {
  if (!rangeStr) return "UNKNOWN";
  const value = Number(valueStr.replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(value)) return "UNKNOWN";

  const rangeMatch = rangeStr.match(/(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)/i);
  if (!rangeMatch) return "UNKNOWN";

  const low = Number(rangeMatch[1]);
  const high = Number(rangeMatch[2]);
  if (!Number.isFinite(low) || !Number.isFinite(high)) return "UNKNOWN";
  if (value < low) return "LOW";
  if (value > high) return "HIGH";
  return "NORMAL";
}

function parseMedLine(line: string): StructuredMedication | null {
  const cleaned = line
    .replace(/^[-•*\d.)\s]+/, "")
    .trim();
  if (!cleaned) return null;

  const strengthMatch = cleaned.match(
    /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%|units))\b/i
  );
  const freqMatch = cleaned.match(
    /\b(OD|BD|BID|TDS|TID|QID|PRN|SOS|HS|STAT|1-0-1|1-1-1|0-0-1|[0-2]\s*\+\s*[0-2](?:\s*\+\s*[0-2])?|once daily|twice daily|thrice daily|three times a day)\b/i
  );
  const durationMatch = cleaned.match(
    /\b(?:x|for)?\s*(\d+\s*(?:days?|d|weeks?|wks?|months?|mos?))\b/i
  );

  // Extract Urdu snippet if present
  const urduMatch = cleaned.match(/[\u0600-\u06FF\s،۔]+/);
  const instructions = urduMatch ? urduMatch[0].trim() : null;

  // Derive medication name by stripping prefix forms and matched tokens
  let namePart = cleaned
    .replace(/^(?:Tab\.?|Cap\.?|Syp\.?|Inj\.?|Drops|Cream|Oint\.?|Rx)\s+/i, "")
    .replace(/[\u0600-\u06FF،۔]+/g, " ")
    .trim();

  if (strengthMatch) {
    namePart = namePart.replace(strengthMatch[0], " ");
  }
  if (freqMatch) {
    namePart = namePart.replace(freqMatch[0], " ");
  }
  if (durationMatch) {
    namePart = namePart.replace(durationMatch[0], " ");
  }
  // Timing phrases belong in instructions (full line kept there), not the name.
  namePart = namePart.replace(
    /\b(?:(?:after|before|with)\s+(?:meals?|food|breakfast|lunch|dinner)|at\s+(?:night|bedtime)|(?:on\s+)?empty\s+stomach)\b/gi,
    " "
  );
  namePart = namePart.replace(/\s{2,}/g, " ").replace(/^[-\s:/]+|[-\s:/]+$/g, "");

  if (!namePart) {
    namePart = cleaned.slice(0, 60);
  }

  return {
    name: namePart,
    strength: strengthMatch ? strengthMatch[1].trim() : null,
    dosage_frequency: freqMatch
      ? freqMatch[1].replace(/\s*\+\s*/g, "-").toUpperCase()
      : null,
    duration: durationMatch ? durationMatch[1].trim() : null,
    instructions_urdu_or_eng: instructions || (cleaned !== namePart ? cleaned : null),
    has_illegible_part: cleaned.toLowerCase().includes("[illegible]"),
  };
}

export function deterministicParseScribeText(
  rawText: string
): StructuredClinicalExtraction {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^---\s*Page\s*\d+\s*---$/i.test(l));

  let doctorName: string | null = null;
  let facilityName: string | null = null;
  let visitDate: string | null = null;
  const diagnoses: string[] = [];
  const medications: StructuredMedication[] = [];
  const labObservations: StructuredLabObservation[] = [];

  const vitals: StructuredVitals = {
    blood_pressure: null,
    heart_rate_bpm: null,
    temperature_f: null,
    spo2_percent: null,
    weight_kg: null,
  };

  const medCueRegex =
    /\b(tab\.?|cap\.?|syp\.?|inj\.?|cream|drops|inhaler|mg|mcg|ml|iu|od|bd|bid|tds|tid|qid|prn|hs)\b|\b[0-2]\s*\+\s*[0-2](?:\s*\+\s*[0-2])?\b|[\u0600-\u06FF]/i;
  // Whitelisted analyte with a value and optional unit/range, no pipe table needed.
  const simpleLabRegex =
    /^(HbA1c|FBS|RBS|Hb|WBC|Platelets?|Creatinine|Urea|ALT|AST|TSH|LDL|HDL|Triglycerides|Cholesterol)\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*([^\d\s()][^\s()]*)?\s*(?:\(?\s*(\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?)\s*\)?)?\s*$/i;
  const facilityCueRegex =
    /\b(hospital|clinic|medical\s+center|laboratory|lab|diagnostics|healthcare|poly\s*clinic|centre)\b/i;

  for (const line of lines) {
    // 1. Pipe-delimited lab observation row
    if (line.includes("|")) {
      const cols = line.split("|").map((c) => c.trim());
      if (cols.length >= 2 && cols[0] && cols[1]) {
        const testName = cols[0];
        const value = cols[1];
        const unit = cols[2] ? cols[2] : null;
        const refRange = cols[3] ? cols[3] : null;
        if (!/^test(\s+name)?$/i.test(testName)) {
          labObservations.push({
            test_name: testName,
            value,
            unit,
            reference_range: refRange,
            flag: computeNumericFlag(value, refRange),
          });
          continue;
        }
      }
    }

    // 1b. Simple "<analyte> <value> <unit?>" lab line (whitelist only)
    const simpleLab = line.match(simpleLabRegex);
    if (simpleLab) {
      const refRange = simpleLab[4] ? simpleLab[4].trim() : null;
      labObservations.push({
        test_name: simpleLab[1],
        value: simpleLab[2],
        unit: simpleLab[3] ? simpleLab[3].trim() : null,
        reference_range: refRange,
        flag: computeNumericFlag(simpleLab[2], refRange),
      });
      continue;
    }

    // 2. Doctor & facility metadata
    if (!doctorName) {
      const drMatch = line.match(/\b(Dr\.?\s+[A-Za-z][A-Za-z.\s]{2,40})/i);
      if (drMatch) {
        doctorName = drMatch[1].trim();
      }
    }
    if (!facilityName && facilityCueRegex.test(line)) {
      facilityName = line.slice(0, 80);
    }

    // 3. Date (YYYY-MM-DD or DD/MM/YYYY or DD-MM-YYYY)
    if (!visitDate) {
      const isoMatch = line.match(/\b(\d{4}-\d{2}-\d{2})\b/);
      if (isoMatch) {
        visitDate = isoMatch[1];
      } else {
        const dmyMatch = line.match(/\b(\d{2})[/-](\d{2})[/-](\d{4})\b/);
        if (dmyMatch) {
          visitDate = `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
        }
      }
    }

    // 4. Vitals
    if (!vitals.blood_pressure) {
      const bpMatch = line.match(/\b(?:BP|Blood\s*Pressure)[:\s]*(\d{2,3}\s*\/\s*\d{2,3})/i);
      if (bpMatch) vitals.blood_pressure = bpMatch[1].replace(/\s+/g, "");
    }
    if (vitals.heart_rate_bpm === null) {
      const hrMatch = line.match(/\b(?:HR|Pulse|Heart\s*Rate)[:\s]*(\d{2,3})\s*(?:bpm)?/i);
      if (hrMatch) vitals.heart_rate_bpm = Number(hrMatch[1]);
    }
    if (vitals.temperature_f === null) {
      const tempMatch = line.match(/\b(?:Temp|Temperature)[:\s]*(\d{2,3}(?:\.\d+)?)\s*°?\s*F?\b/i);
      if (tempMatch) vitals.temperature_f = Number(tempMatch[1]);
    }
    if (vitals.spo2_percent === null) {
      const spo2Match = line.match(/\b(?:SpO2|O2\s*Sat)[:\s]*(\d{2,3})\s*%?/i);
      if (spo2Match) vitals.spo2_percent = Number(spo2Match[1]);
    }
    if (vitals.weight_kg === null) {
      const wtMatch = line.match(/\b(?:Wt|Weight)[:\s]*(\d{2,3}(?:\.\d+)?)\s*(?:kg)?/i);
      if (wtMatch) vitals.weight_kg = Number(wtMatch[1]);
    }

    // 5. Diagnosis / Chief Complaint cues
    const dxMatch = line.match(
      /^(?:Dx|Diagnosis|Chief\s*Complaint|C\/O|Impression)[:\s]+(.+)/i
    );
    if (dxMatch && dxMatch[1]) {
      diagnoses.push(dxMatch[1].trim());
      continue;
    }

    // 6. Medication line heuristic
    if (medCueRegex.test(line) && !facilityCueRegex.test(line)) {
      const med = parseMedLine(line);
      if (med) medications.push(med);
    }
  }

  const documentType: DocumentType =
    labObservations.length > 0 && medications.length === 0
      ? "LAB_REPORT"
      : medications.length > 0
      ? "PRESCRIPTION"
      : "CLINICAL_NOTE";

  const hasIllegible =
    rawText.toLowerCase().includes("[illegible]") ||
    medications.some((m) => m.has_illegible_part);

  return {
    document_type: documentType,
    facility_or_clinic: facilityName,
    doctor_name: doctorName,
    visit_date: visitDate,
    chief_complaint_or_diagnosis: diagnoses,
    vitals,
    medications,
    lab_observations: labObservations,
    clinical_notes: rawText.trim() || null,
    requires_manual_review:
      hasIllegible || (medications.length === 0 && labObservations.length === 0),
    structurer_source: "deterministic_fallback",
  };
}

// ─── Primary MedGemma Structurer ─────────────────────────────────────────────

function extractContentFromCompletion(body: Record<string, unknown>): string | null {
  const choices = body.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown>;
    const message = first.message as Record<string, unknown> | undefined;
    if (message && typeof message.content === "string") {
      return message.content;
    }
    if (typeof first.text === "string") {
      return first.text;
    }
  }
  if (typeof body.content === "string") {
    return body.content;
  }
  return null;
}

const OCR_STRUCTURE_TIMEOUT_MS = 90_000;

export async function structureScribeText(
  rawText: string
): Promise<StructuredClinicalExtraction> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return deterministicParseScribeText("");
  }

  const aviBaseUrl = await getAviBaseUrl();
  const endpoint = `${aviBaseUrl}/v1/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OCR_STRUCTURE_TIMEOUT_MS);
  const startedAt = Date.now();

  try {
    let res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        messages: [
          { role: "system", content: OCR_STRUCTURER_SYSTEM_PROMPT },
          { role: "user", content: trimmed },
        ],
        stream: false,
        temperature: 0.0,
        max_tokens: 1024,
      }),
      signal: controller.signal,
    });

    // Compatibility fallback if the GPU server expects multipart/form-data `prompt`
    if (res.status === 415 || res.status === 422) {
      const formData = new FormData();
      formData.append(
        "prompt",
        `${OCR_STRUCTURER_SYSTEM_PROMPT}\n\nRAW OCR TEXT:\n${trimmed}`
      );
      formData.append("stream", "false");
      formData.append("temperature", "0.0");
      formData.append("max_tokens", "1024");

      res = await fetch(endpoint, {
        method: "POST",
        headers: { Accept: "application/json" },
        body: formData,
        signal: controller.signal,
      });
    }

    if (!res.ok) {
      throw new Error(`MedGemma returned HTTP ${res.status}`);
    }

    const body = (await res.json()) as Record<string, unknown>;
    const rawContent = extractContentFromCompletion(body);
    if (!rawContent) {
      throw new Error("Empty completion from MedGemma");
    }

    const sanitizedJson = stripMarkdownFences(rawContent);
    const parsed = JSON.parse(sanitizedJson) as Record<string, unknown>;
    const result = normalizeStructuredJson(parsed, trimmed, "medgemma");
    console.log(`[ocrStructurer] MedGemma structuring ok in ${Date.now() - startedAt} ms`);
    return result;
  } catch (err) {
    console.warn(
      `[ocrStructurer] MedGemma unavailable or returned invalid JSON after ${Date.now() - startedAt} ms; using deterministic fallback:`,
      err
    );
    return deterministicParseScribeText(trimmed);
  } finally {
    clearTimeout(timer);
  }
}

// ─── HL7 FHIR R4 Bundle Builder ──────────────────────────────────────────────

export function buildNormativeFhirBundle(
  patientId: string,
  extraction: StructuredClinicalExtraction,
  rawOcrText: string,
  requestIds: string[],
  patientName = "Patient"
): FHIRBundle {
  const nowIso = new Date().toISOString();
  const authoredOn = extraction.visit_date || nowIso.split("T")[0];
  const entries: FHIRBundleEntry[] = [];

  // 1. Patient Resource
  entries.push({
    fullUrl: `urn:uuid:patient-${patientId}`,
    resource: {
      resourceType: "Patient",
      id: patientId,
      name: [{ text: patientName, use: "official" }],
    },
  });

  // 2. Composition (Clinical Summary + Bilingual OCR Provenance)
  const compositionId = `composition-${Date.now()}`;
  const sectionRefs: Array<{ reference: string }> = [];

  // 3. MedicationRequest resources
  extraction.medications.forEach((med, idx) => {
    const medId = `medrx-${Date.now()}-${idx}`;
    sectionRefs.push({ reference: `urn:uuid:${medId}` });

    const dosageParts = [
      med.strength,
      med.dosage_frequency,
      med.duration,
      med.instructions_urdu_or_eng,
    ].filter((part): part is string => Boolean(part && part.trim()));

    entries.push({
      fullUrl: `urn:uuid:${medId}`,
      resource: {
        resourceType: "MedicationRequest",
        id: medId,
        status: "active",
        intent: "order",
        medicationCodeableConcept: {
          coding: [],
          text: med.name,
        },
        subject: { reference: `urn:uuid:patient-${patientId}` },
        authoredOn,
        dosageInstruction: [
          {
            text:
              dosageParts.length > 0
                ? dosageParts.join(" — ")
                : "As prescribed",
          },
        ],
      },
    });
  });

  // 4. Observation resources for Labs
  extraction.lab_observations.forEach((lab, idx) => {
    const obsId = `obs-lab-${Date.now()}-${idx}`;
    sectionRefs.push({ reference: `urn:uuid:${obsId}` });
    const numVal = Number(lab.value.replace(/[^\d.-]/g, ""));
    const isNumeric = Number.isFinite(numVal) && lab.value.trim() !== "";

    entries.push({
      fullUrl: `urn:uuid:${obsId}`,
      resource: {
        resourceType: "Observation",
        id: obsId,
        status: "final",
        category: [
          {
            coding: [
              {
                system:
                  "http://terminology.hl7.org/CodeSystem/observation-category",
                code: "laboratory",
                display: "Laboratory",
              },
            ],
          },
        ],
        code: { text: lab.test_name, coding: [] },
        subject: { reference: `urn:uuid:patient-${patientId}` },
        effectiveDateTime: nowIso,
        ...(isNumeric
          ? {
              valueQuantity: {
                value: numVal,
                unit: lab.unit || "",
              },
            }
          : { valueString: `${lab.value}${lab.unit ? ` ${lab.unit}` : ""}` }),
        ...(lab.reference_range
          ? { referenceRange: [{ text: lab.reference_range }] }
          : {}),
        interpretation: [{ text: lab.flag }],
      },
    });
  });

  // 5. Observation resources for Vitals
  const vitalEntries: Array<{
    key: string;
    label: string;
    value: string | number | null;
    unit: string;
  }> = [
    {
      key: "bp",
      label: "Blood Pressure",
      value: extraction.vitals.blood_pressure,
      unit: "mmHg",
    },
    {
      key: "hr",
      label: "Heart Rate",
      value: extraction.vitals.heart_rate_bpm,
      unit: "bpm",
    },
    {
      key: "temp",
      label: "Body Temperature",
      value: extraction.vitals.temperature_f,
      unit: "degF",
    },
    {
      key: "spo2",
      label: "Oxygen Saturation (SpO2)",
      value: extraction.vitals.spo2_percent,
      unit: "%",
    },
    {
      key: "weight",
      label: "Body Weight",
      value: extraction.vitals.weight_kg,
      unit: "kg",
    },
  ];

  vitalEntries.forEach((v) => {
    if (v.value === null || v.value === "") return;
    const obsId = `obs-vital-${v.key}-${Date.now()}`;
    sectionRefs.push({ reference: `urn:uuid:${obsId}` });
    entries.push({
      fullUrl: `urn:uuid:${obsId}`,
      resource: {
        resourceType: "Observation",
        id: obsId,
        status: "final",
        category: [
          {
            coding: [
              {
                system:
                  "http://terminology.hl7.org/CodeSystem/observation-category",
                code: "vital-signs",
                display: "Vital Signs",
              },
            ],
          },
        ],
        code: { text: v.label, coding: [] },
        subject: { reference: `urn:uuid:patient-${patientId}` },
        effectiveDateTime: nowIso,
        ...(typeof v.value === "number"
          ? { valueQuantity: { value: v.value, unit: v.unit } }
          : { valueString: `${v.value} ${v.unit}` }),
      },
    });
  });

  // 6. Condition resources for Diagnoses
  extraction.chief_complaint_or_diagnosis.forEach((dx, idx) => {
    const condId = `cond-${Date.now()}-${idx}`;
    sectionRefs.push({ reference: `urn:uuid:${condId}` });
    entries.push({
      fullUrl: `urn:uuid:${condId}`,
      resource: {
        resourceType: "Condition",
        id: condId,
        clinicalStatus: {
          coding: [
            {
              system:
                "http://terminology.hl7.org/CodeSystem/condition-clinical",
              code: "active",
            },
          ],
        },
        code: { text: dx, coding: [] },
        subject: { reference: `urn:uuid:patient-${patientId}` },
        recordedDate: authoredOn,
      },
    });
  });

  // Insert Composition at index 1 (right after Patient)
  entries.splice(1, 0, {
    fullUrl: `urn:uuid:${compositionId}`,
    resource: {
      resourceType: "Composition",
      id: compositionId,
      status: "final",
      type: {
        text: extraction.document_type,
        coding: [
          {
            system: "http://loinc.org",
            code:
              extraction.document_type === "LAB_REPORT"
                ? "11502-2"
                : "57833-6",
            display: extraction.document_type,
          },
        ],
      },
      subject: { reference: `urn:uuid:patient-${patientId}` },
      date: nowIso,
      title: `SehatKosh ${extraction.document_type} (${authoredOn})`,
      author: [
        {
          display: extraction.doctor_name || "Patient-Confirmed Mobile Scan",
        },
      ],
      extension: [
        {
          url: "https://sehatkosh.pk/fhir/StructureDefinition/scribe-ocr-provenance",
          valueString: JSON.stringify({
            scribe_request_ids: requestIds,
            structurer_source:
              extraction.structurer_source || "deterministic_fallback",
            requires_manual_review: extraction.requires_manual_review,
          }),
        },
      ],
      section: [
        {
          title: "Raw Bilingual OCR Text (UTF-8)",
          text: {
            status: "generated",
            div: rawOcrText || extraction.clinical_notes || "",
          },
          entry: sectionRefs,
        },
      ],
    },
  });

  return {
    resourceType: "Bundle",
    id: `bundle-scribe-${Date.now()}`,
    type: "collection",
    timestamp: nowIso,
    entry: entries,
  };
}
