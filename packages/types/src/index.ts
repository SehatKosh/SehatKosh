// ─── FHIR R4 Primitives ──────────────────────────────────────────────────────

export interface Coding {
  system?: string;
  code?: string;
  display?: string;
}

export interface CodeableConcept {
  coding: Coding[];
  text: string;
}

export interface Repeat {
  frequency?: number;
  period?: number;
  periodUnit?: "d" | "wk" | "mo" | "h";
}

export interface Timing {
  repeat?: Repeat;
  code?: CodeableConcept;
}

export interface DosageInstruction {
  text: string;
  timing?: Timing;
}

export interface Reference {
  reference: string;
  display?: string;
}

// ─── FHIR R4 Resources ───────────────────────────────────────────────────────

export interface MedicationRequest {
  resourceType: "MedicationRequest";
  id: string;
  /** active | completed | cancelled | draft | unknown */
  status: "active" | "completed" | "cancelled" | "draft" | "unknown";
  intent: "order" | "proposal" | "plan";
  medicationCodeableConcept: CodeableConcept;
  subject: Reference;
  authoredOn?: string;
  dosageInstruction: DosageInstruction[];
}

export interface PatientName {
  text: string;
  use?: string;
}

export interface Patient {
  resourceType: "Patient";
  id: string;
  name: PatientName[];
}

export interface PractitionerName {
  text: string;
  use?: string;
}

export interface Practitioner {
  resourceType: "Practitioner";
  id: string;
  name: PractitionerName[];
}

// ─── FHIR R4 Bundle ──────────────────────────────────────────────────────────

export interface FHIRBundleEntry {
  fullUrl: string;
  resource: MedicationRequest | Patient | Practitioner | Record<string, unknown>;
}

export interface FHIRBundle {
  resourceType: "Bundle";
  id: string;
  type: "collection" | "transaction" | "document";
  timestamp: string;
  entry: FHIRBundleEntry[];
}

// ─── Extraction API Envelope ─────────────────────────────────────────────────

export interface ExtractionMetadata {
  /** Number of MedicationRequest entries in the FHIR bundle */
  medications_detected: number;
  /** Medications without a known SNOMED-CT code (shown as coding=[]) */
  unmapped_codes_count: number;
  /** true when the normalizer fell back to raw-text or heuristic parsing */
  is_fallback: boolean;
}

/**
 * Response envelope emitted by POST /api/v1/prescriptions/extract.
 *
 * {
 *   status: "success",
 *   data: {
 *     raw_ocr: { ... },
 *     fhir_bundle: { resourceType: "Bundle", ... },
 *     metadata: { medications_detected, unmapped_codes_count, is_fallback }
 *   }
 * }
 */
export interface ExtractionResponse {
  status: "success" | "error";
  data: {
    raw_ocr: Record<string, unknown>;
    fhir_bundle: FHIRBundle;
    metadata: ExtractionMetadata;
  };
}

// ─── Vital Signs ─────────────────────────────────────────────────────────────

export interface VitalSignObservation {
  resourceType: "Observation";
  id: string;
  status: "final" | "amended";
  category: "vital-signs";
  code: CodeableConcept;
  valueQuantity: {
    value: number;
    unit: string;
    system: "http://unitsofmeasure.org";
    code: string;
  };
  effectiveDateTime: string;
}

// ─── Consent ─────────────────────────────────────────────────────────────────

export interface DoctorAccessConsent {
  id: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  hospital: string;
  status: "active" | "pending" | "revoked";
  grantedAt: string;
  expiresAt: string;
}

// ─── Shared API contracts (mirror services/backend schemas) ─────────────────

/** Canonical backend profile roles (profiles.role). */
export type UserRole =
  | "patient"
  | "doctor"
  | "registrar"
  | "hospital_admin"
  | "super_admin"
  | "researcher";

/** GET /api/v1/profiles item (login picker). */
export interface ProfilePickerItem {
  id: string;
  display_name: string;
  role: UserRole;
}

/** GET /api/v1/profiles/{id} — single canonical profile. */
export interface CanonicalProfile extends ProfilePickerItem {
  facility_id?: string | null;
  specialty?: string | null;
  is_demo: boolean;
  mrn?: string | null;
  age?: number | null;
  gender?: string | null;
  blood_group?: string | null;
  allergies: string[];
  phone?: string | null;
  cnic?: string | null;
}

export type ConsentRequestStatus = "pending" | "approved" | "denied" | "expired" | "revoked";
export type ConsentRequestKind = "access" | "extension";
export type ConsentGrantStatus = "active" | "expired" | "revoked";

/** ConsentRequestRead. */
export interface ConsentRequest {
  id: string;
  patient_id: string;
  doctor_id: string;
  requested_by: string;
  kind: ConsentRequestKind;
  status: ConsentRequestStatus;
  reason?: string | null;
  created_at: string;
  resolved_at?: string | null;
  source_grant_id?: string | null;
  grant_id?: string | null;
}

/** ConsentGrantRead. */
export interface ConsentGrant {
  id: string;
  patient_id: string;
  physician_id: string;
  status: ConsentGrantStatus;
  granted_at: string;
  expires_at: string;
  is_break_glass: boolean;
  justification?: string | null;
  revoked_at?: string | null;
  request_id?: string | null;
}

/** EncounterRead (POST/GET /api/v1/encounters). */
export interface Encounter {
  id: string;
  patient_id: string;
  facility_id?: string | null;
  practitioner_id?: string | null;
  parent_encounter_id?: string | null;
  physician_name?: string | null;
  facility_name?: string | null;
  encounter_date: string;
  encounter_class: string;
  triage_priority: string;
  source_type: string;
  verification_status: string;
  status: "IN_PROGRESS" | "FINALIZED" | "AMENDED" | string;
  soap_subjective?: string | null;
  soap_objective?: string | null;
  soap_assessment?: Record<string, unknown> | null;
  soap_plan?: string | null;
  soap_notes?: Record<string, unknown> | null;
  vitals_snapshot?: Record<string, unknown> | null;
  fhir_bundle: FHIRBundle | Record<string, unknown>;
  document_s3_key?: string | null;
  created_at: string;
  finalized_at?: string | null;
}

/** Local-first record sync lifecycle (mobile). */
export type SyncState = "local" | "queued" | "synced" | "failed";

/**
 * Telemetry plausibility limits. Must match backend VitalsSnapshot
 * (services/backend/app/api/v1/telemetry.py). Inclusive [min, max].
 */
export const TELEMETRY_LIMITS = {
  heartRate: { min: 20, max: 250 },
  spo2: { min: 50, max: 100 },
  systolicBp: { min: 50, max: 260 },
  diastolicBp: { min: 30, max: 160 },
  glucoseMgDl: { min: 20, max: 600 },
  steps: { min: 0, max: 100000 },
  sleepMinutes: { min: 0, max: 24 * 60 },
} as const;

export type TelemetryMetricKey = keyof typeof TELEMETRY_LIMITS;

export function isTelemetryValueInRange(metric: TelemetryMetricKey, value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const { min, max } = TELEMETRY_LIMITS[metric];
  return value >= min && value <= max;
}

/** Health integration state shown in the telemetry UI. */
export type TelemetryConnectionState =
  | "unavailable"
  | "needs_permission"
  | "denied"
  | "partial_grant"
  | "connected_no_data"
  | "connected_with_data"
  | "error";

/** Provenance of a displayed value: fresh read, stored copy, or demo data. */
export type TelemetryProvenance = "live" | "cached" | "simulated";
