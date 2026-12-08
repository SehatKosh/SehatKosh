import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import type {
  MedicationRequest,
  VitalSignObservation,
  FHIRBundle,
  ProfilePickerItem,
  ConsentRequest,
  ConsentGrant,
} from "@sehatkosh/types";
import {
  ClinicalEncounter,
  LabResultItem,
  Medication,
  registerLiveEncounter,
  registerLiveEncounters,
} from "./mockRecords";
import {
  FALLBACK_PROFILE_ID,
  getActiveProfileId,
  identityHeaders,
} from "./session";

export const API_URL_STORAGE_KEY = "@sehatkosh/api_server_url";

function resolveDefaultApiUrl(): string {
  const configured = (process.env.EXPO_PUBLIC_API_URL || "").trim();
  const isLocal = (u: string) => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(u);

  if (configured && !isLocal(configured)) {
    return configured.replace(/\/+$/, "");
  }

  const peerUrl = (
    process.env.EXPO_PUBLIC_SCRIBE_URL ||
    process.env.EXPO_PUBLIC_AVI_URL ||
    ""
  ).trim();
  const hostMatch = peerUrl.match(/^https?:\/\/([^:/]+)/i);
  if (hostMatch && hostMatch[1] && !/^(localhost|127\.0\.0\.1)$/i.test(hostMatch[1])) {
    return `http://${hostMatch[1]}:8000/api/v1`;
  }

  return (configured || "http://localhost:8000/api/v1").replace(/\/+$/, "");
}

export const DEFAULT_API_URL = resolveDefaultApiUrl();

function normalizeApiBaseUrl(rawUrl: string): string {
  let url = rawUrl.trim();
  if (!url) return DEFAULT_API_URL;
  if (!/^https?:\/\//i.test(url)) {
    url = `http://${url}`;
  }
  url = url.replace(/\/+$/, "");
  if (!/\/api\/v1$/i.test(url)) {
    url = `${url}/api/v1`;
  }
  return url;
}

export async function getApiBaseUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(API_URL_STORAGE_KEY);
    if (saved && saved.trim()) {
      return normalizeApiBaseUrl(saved);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_API_URL;
}

export async function setApiBaseUrl(url: string): Promise<string> {
  const normalized = normalizeApiBaseUrl(url);
  await AsyncStorage.setItem(API_URL_STORAGE_KEY, normalized);
  return normalized;
}

export async function resetApiBaseUrl(): Promise<string> {
  await AsyncStorage.removeItem(API_URL_STORAGE_KEY);
  return DEFAULT_API_URL;
}

export interface BackendHealthResult {
  ready: boolean;
  message: string;
  latencyMs?: number;
}

export async function checkBackendHealth(
  overrideUrl?: string
): Promise<BackendHealthResult> {
  const baseUrl = overrideUrl
    ? normalizeApiBaseUrl(overrideUrl)
    : await getApiBaseUrl();
  const rootUrl = baseUrl.replace(/\/api\/v1$/i, "");
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`${rootUrl}/api/v1/health`, { signal: controller.signal });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    if (res.ok) {
      return { ready: true, message: `Connected (${latencyMs}ms)`, latencyMs };
    }
    return { ready: false, message: `HTTP ${res.status}`, latencyMs };
  } catch (err: unknown) {
    clearTimeout(timer);
    const raw = (err as Error)?.message || String(err);
    const name = (err as Error)?.name || "";
    const hostPort = rootUrl.replace(/^https?:\/\//i, "").split("/")[0];
    let message = "Can't reach Records server. Check the URL and network.";
    if (name === "AbortError" || /abort|cancel|timed?\s*out|timeout/i.test(raw)) {
      message = "Records server timed out (5s)";
    } else if (/ECONNREFUSED|failed to connect|connection refused|network request failed/i.test(raw)) {
      message = `Can't reach Records server at ${hostPort}. Is it running?`;
    } else {
      console.warn("[apiClient] Records health check failed:", raw);
    }
    return { ready: false, message };
  }
}

/** @deprecated legacy env fallback; requests use the selected profile (see services/session.ts). */
export const DEFAULT_PATIENT_ID = FALLBACK_PROFILE_ID;

// ─── Custom API Error Class ───────────────────────────────────────────────────

export class ApiError extends Error {
  status: number;
  detail: string;
  code?: string;

  constructor(message: string, status = 0, detail?: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail || message;
    this.code = code;
  }
}

/** True when the error means "backend unreachable" (network down / timeout), not a server rejection. */
export function isOfflineError(err: unknown): boolean {
  return err instanceof ApiError && (err.code === "OFFLINE" || err.code === "TIMEOUT");
}

async function readErrorDetail(response: Response, fallback: string): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return fallback;
    try {
      const j = JSON.parse(text) as { detail?: unknown };
      if (typeof j.detail === "string") return j.detail;
      if (j.detail) return JSON.stringify(j.detail);
    } catch {
      return text;
    }
  } catch {
    // ignore
  }
  return fallback;
}

/**
 * Single request helper: one base URL (getApiBaseUrl), identity headers from the
 * selected profile, AbortController timeout, and typed offline/timeout errors.
 */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 15_000
): Promise<T> {
  const baseUrl = await getApiBaseUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...identityHeaders(),
        ...((init.headers as Record<string, string>) || {}),
      },
      signal: controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timer);
    if ((err as Error)?.name === "AbortError") {
      throw new ApiError(`Request timed out after ${Math.round(timeoutMs / 1000)}s`, 408, undefined, "TIMEOUT");
    }
    throw new ApiError(
      (err as Error)?.message || "Could not reach the SehatKosh server.",
      0,
      undefined,
      "OFFLINE"
    );
  }
  clearTimeout(timer);
  if (!response.ok) {
    const detail = await readErrorDetail(response, `HTTP ${response.status}`);
    throw new ApiError(detail, response.status, detail, `HTTP_${response.status}`);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

// ─── Encounter & Attachment Data Payloads ─────────────────────────────────────

export interface CreateEncounterPayload {
  patient_id: string;
  physician_name: string;
  facility_name: string;
  encounter_date: string; // YYYY-MM-DD
  source_type?: string;
  verification_status?: string;
  encounter_class?: string;
  status?: string;
  soap_subjective?: string | null;
  soap_objective?: string | null;
  soap_assessment?: Record<string, unknown> | null;
  soap_plan?: string | null;
  soap_notes?: Record<string, unknown> | null;
  vitals_snapshot?: Record<string, unknown> | null;
  fhir_bundle: FHIRBundle | Record<string, unknown>;
  document_s3_key?: string | null;
}

export interface EncounterResponse {
  id: string;
  patient_id: string;
  physician_name: string | null;
  facility_name: string | null;
  encounter_date: string;
  encounter_class?: string;
  source_type?: string;
  verification_status?: string;
  status?: string;
  soap_subjective?: string | null;
  soap_objective?: string | null;
  soap_assessment?: Record<string, unknown> | string | null;
  soap_plan?: string | null;
  soap_notes?: Record<string, string> | null;
  vitals_snapshot?: Record<string, unknown> | null;
  fhir_bundle: FHIRBundle;
  document_s3_key?: string | null;
  created_at: string;
}

export interface AttachmentUploadResponse {
  id: string;
  encounter_id: string;
  patient_id: string;
  modality_category: string;
  s3_bucket: string;
  s3_key: string;
  mime_type: string;
  file_size_bytes: number;
  sha256_hash: string;
  created_at: string;
}

export type ClinicalSession = {
  id: string;
  doctor: string;
  date: string;
  summary: string;
};

// ─── Format & Mapping Utilities ───────────────────────────────────────────────

function formatReadableDate(isoDateStr: string): string {
  try {
    const d = new Date(isoDateStr);
    if (isNaN(d.getTime())) return isoDateStr;
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  } catch {
    return isoDateStr;
  }
}

function extractAssessmentText(
  soapAssessment: EncounterResponse["soap_assessment"],
  soapNotes: EncounterResponse["soap_notes"]
): string {
  if (typeof soapAssessment === "string" && soapAssessment.trim()) {
    return soapAssessment;
  }
  if (soapAssessment && typeof soapAssessment === "object") {
    const summary = soapAssessment.summary;
    const diagnoses = soapAssessment.diagnoses;
    const parts: string[] = [];
    if (typeof summary === "string" && summary.trim()) {
      parts.push(summary.trim());
    }
    if (Array.isArray(diagnoses) && diagnoses.length > 0) {
      parts.push(diagnoses.map(String).join(", "));
    }
    if (parts.length > 0) return parts.join(" — ");
  }
  if (soapNotes?.assessment) {
    return soapNotes.assessment;
  }
  return "Clinical assessment completed.";
}

/**
 * Maps a relational EncounterResponse from PostgreSQL into the mobile UI's ClinicalEncounter format.
 */
export function mapEncounterToClinicalEncounter(
  enc: EncounterResponse
): ClinicalEncounter {
  const medications: Medication[] = [];
  const labObservations: LabResultItem[] = [];
  let rawOcrText: string | undefined;

  if (enc.fhir_bundle?.entry && Array.isArray(enc.fhir_bundle.entry)) {
    for (const entry of enc.fhir_bundle.entry) {
      const res = entry.resource as unknown as Record<string, unknown>;
      if (!res) continue;

      if (res.resourceType === "MedicationRequest") {
        const medConcept = res.medicationCodeableConcept as
          | Record<string, unknown>
          | undefined;
        const medName =
          (medConcept?.text as string) || "Prescribed Medication";
        const dosageList = res.dosageInstruction as
          | Array<{ text?: string }>
          | undefined;
        const dosageText = dosageList?.[0]?.text ?? "";
        const parts = dosageText.split(" — ");
        // Empty parts are dropped when the text is built, so positions are only
        // reliable with 3+ parts; otherwise show the stored text as is.
        const positional = parts.length >= 3;

        medications.push({
          name: medName,
          form: "Prescription",
          strength: positional ? parts[0] : "Standard",
          frequency: positional ? parts[1] : dosageText || "As directed",
          duration: positional
            ? parts.slice(2).join(" — ")
            : "As prescribed",
        });
      } else if (res.resourceType === "Observation") {
        const code = res.code as Record<string, unknown> | undefined;
        const testName = (code?.text as string) || "Observation";
        const vq = res.valueQuantity as
          | { value?: number; unit?: string }
          | undefined;
        const vs = res.valueString as string | undefined;
        const interp = res.interpretation as Array<{ text?: string }> | undefined;
        const refRange = res.referenceRange as Array<{ text?: string }> | undefined;

        labObservations.push({
          testName,
          value: vq?.value !== undefined ? String(vq.value) : vs || "",
          unit: vq?.unit ?? null,
          referenceRange: refRange?.[0]?.text ?? null,
          flag: interp?.[0]?.text ?? "UNKNOWN",
        });
      } else if (res.resourceType === "Composition") {
        const sections = res.section as
          | Array<{ text?: { div?: string } }>
          | undefined;
        const div = sections?.[0]?.text?.div;
        if (typeof div === "string" && div.trim()) {
          rawOcrText = div;
        }
      }
    }
  }

  const soap = enc.soap_notes || {};
  const subjective =
    enc.soap_subjective || soap.subjective || "Patient consultation records.";
  const objective =
    enc.soap_objective ||
    soap.objective ||
    "Vitals and examination findings recorded.";
  const assessment = extractAssessmentText(enc.soap_assessment, soap);
  const plan =
    enc.soap_plan || soap.plan || "Medications and care instructions issued.";

  const summary =
    assessment !== "Clinical assessment completed."
      ? assessment
      : plan !== "Medications and care instructions issued."
      ? plan
      : medications.length > 0
      ? `Prescription with ${medications.length} verified medication${
          medications.length > 1 ? "s" : ""
        }: ${medications.map((m) => m.name).join(", ")}`
      : "Verified clinical encounter record.";

  const tags: {
    label: string;
    color: "sky" | "emerald" | "amber" | "violet";
  }[] = [];
  if (medications.length > 0) {
    tags.push({
      label: `Prescription: ${medications.length} drug${
        medications.length > 1 ? "s" : ""
      }`,
      color: "sky",
    });
  }
  if (labObservations.length > 0) {
    tags.push({
      label: `${labObservations.length} observation${
        labObservations.length > 1 ? "s" : ""
      }`,
      color: "amber",
    });
  }
  tags.push({
    label:
      enc.source_type === "PATIENT_MOBILE_OCR"
        ? "Scribe OCR Verified"
        : "PostgreSQL Sync",
    color: "emerald",
  });
  if (enc.document_s3_key) {
    tags.push({ label: "Document attached", color: "violet" });
  }

  return {
    id: enc.id,
    doctor: enc.physician_name || "Self-Logged / Attending Physician",
    // No invented specialty: blank hides the badge (records.tsx specialtyBadgeLabel).
    specialty: enc.source_type === "PATIENT_MOBILE_OCR" ? "OCR Digitized" : "",
    facility: enc.facility_name || "SehatKosh Mobile Intake",
    date: formatReadableDate(enc.encounter_date),
    dateISO: enc.encounter_date,
    encounterType:
      enc.encounter_class === "HOME_SCAN"
        ? "Digitized Medical Document"
        : "Clinical Consultation",
    sourceType: enc.source_type,
    verificationStatus: enc.verification_status,
    tags,
    summary,
    soap: {
      subjective,
      objective,
      assessment,
      plan,
    },
    medications,
    labObservations,
    rawOcrText,
    attachedDocument: Boolean(enc.document_s3_key),
    documentS3Key: enc.document_s3_key,
    fhirBundle: enc.fhir_bundle as unknown as Record<string, unknown>,
  };
}

// ─── API Functions ────────────────────────────────────────────────────────────

export const getMedications = (): Promise<MedicationRequest[]> =>
  apiFetch<MedicationRequest[]>("/prescriptions");

export const getVitals = (): Promise<VitalSignObservation[]> =>
  apiFetch<VitalSignObservation[]>("/vitals");

/**
 * Persists a finalized clinical encounter and its FHIR bundle to POST /api/v1/encounters.
 */
export const saveEncounter = async (
  payload: CreateEncounterPayload
): Promise<EncounterResponse> => {
  const baseUrl = await getApiBaseUrl();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20_000);

  try {
    const response = await fetch(`${baseUrl}/encounters`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...identityHeaders(),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      let errorDetail = `Failed to save encounter (HTTP ${response.status})`;
      try {
        const errJson = await response.json();
        errorDetail =
          typeof errJson.detail === "string"
            ? errJson.detail
            : JSON.stringify(errJson.detail || errorDetail);
      } catch {
        const text = await response.text().catch(() => "");
        if (text) errorDetail = text;
      }
      throw new ApiError(errorDetail, response.status, errorDetail);
    }

    const saved: EncounterResponse = await response.json();
    const clinical = mapEncounterToClinicalEncounter(saved);
    registerLiveEncounter(clinical);
    return saved;
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    if (err instanceof ApiError) throw err;
    if ((err as Error)?.name === "AbortError") {
      throw new ApiError(
        "Network Timeout: Save encounter request timed out.",
        408,
        undefined,
        "TIMEOUT"
      );
    }
    throw new ApiError(
      (err as Error)?.message ||
        "Failed to persist clinical encounter to database.",
      0,
      undefined,
      "OFFLINE"
    );
  }
};

async function ensureLocalFileUri(uri: string, fileName: string): Promise<string> {
  if (/^file:\/\//i.test(uri)) return uri;
  if (uri.startsWith("/")) return `file://${uri}`;
  if (/^content:\/\//i.test(uri) && FileSystem.cacheDirectory) {
    const ext = fileName.includes(".") ? fileName.split(".").pop() : "jpg";
    const target = `${FileSystem.cacheDirectory}attach-${Date.now()}.${ext}`;
    await FileSystem.copyAsync({ from: uri, to: target });
    return target;
  }
  return uri;
}

/**
 * Uploads the original prescription photo or PDF document to POST /api/v1/attachments/upload.
 */
export const uploadAttachment = async (params: {
  encounterId: string;
  fileUri: string;
  mimeType: string;
  fileName: string;
  modalityCategory: "PRESCRIPTION_IMAGE" | "LAB_REPORT_PDF";
}): Promise<AttachmentUploadResponse> => {
  const baseUrl = await getApiBaseUrl();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const localUri = await ensureLocalFileUri(params.fileUri, params.fileName);
    const uploadPromise = FileSystem.uploadAsync(
      `${baseUrl}/attachments/upload`,
      localUri,
      {
        httpMethod: "POST",
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName: "file",
        mimeType: params.mimeType,
        headers: identityHeaders(),
        parameters: {
          encounter_id: params.encounterId,
          modality_category: params.modalityCategory,
        },
      }
    );

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error("Network Timeout: Attachment upload timed out.");
        err.name = "AbortError";
        reject(err);
      }, 30_000);
    });

    const response = await Promise.race([uploadPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);

    const ok = response.status >= 200 && response.status < 300;
    if (!ok) {
      let errorDetail = `Attachment upload failed (HTTP ${response.status})`;
      try {
        const errJson = JSON.parse(response.body) as { detail?: string };
        errorDetail = errJson.detail || errorDetail;
      } catch {
        if (response.body) errorDetail = response.body;
      }
      throw new ApiError(errorDetail, response.status, errorDetail);
    }

    return JSON.parse(response.body) as AttachmentUploadResponse;
  } catch (err: unknown) {
    if (timer) clearTimeout(timer);
    if (err instanceof ApiError) throw err;
    if ((err as Error)?.name === "AbortError") {
      throw new ApiError(
        "Network Timeout: Attachment upload timed out.",
        408
      );
    }
    throw new ApiError(
      (err as Error)?.message || "Failed to upload attachment to S3 vault.",
      0
    );
  }
};

/**
 * Fetches clinical encounters for a patient from GET /api/v1/encounters/patient/{patientId}.
 * Maps the relational response to mobile ClinicalEncounter cards and registers them into the live cache.
 */
export const getPatientEncounters = async (
  patientId: string = getActiveProfileId()
): Promise<ClinicalEncounter[]> => {
  const baseUrl = await getApiBaseUrl();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetch(`${baseUrl}/encounters/patient/${patientId}`, {
      headers: {
        ...identityHeaders(),
        "X-Patient-Id": patientId,
      },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      let errorDetail = `Failed to fetch patient encounters (HTTP ${response.status})`;
      try {
        const errJson = await response.json();
        errorDetail = errJson.detail || errorDetail;
      } catch {
        const text = await response.text().catch(() => "");
        if (text) errorDetail = text;
      }
      throw new ApiError(errorDetail, response.status, errorDetail);
    }

    const data: EncounterResponse[] = await response.json();
    const mapped = data.map(mapEncounterToClinicalEncounter);
    registerLiveEncounters(mapped);
    return mapped;
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    if (err instanceof ApiError) throw err;
    if ((err as Error)?.name === "AbortError") {
      throw new ApiError(
        "Network Timeout: Patient encounter request timed out.",
        408,
        undefined,
        "TIMEOUT"
      );
    }
    throw new ApiError(
      (err as Error)?.message ||
        "Could not connect to SehatKosh backend API.",
      0,
      undefined,
      "OFFLINE"
    );
  }
};

/**
 * Fetches a single encounter by ID from GET /api/v1/encounters/{id}.
 */
export const getEncounterDetails = async (
  encounterId: string,
  patientId: string = getActiveProfileId()
): Promise<ClinicalEncounter> => {
  const baseUrl = await getApiBaseUrl();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetch(`${baseUrl}/encounters/${encounterId}`, {
      headers: {
        ...identityHeaders(),
        "X-Patient-Id": patientId,
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new ApiError(
        `Failed to load encounter (HTTP ${response.status})`,
        response.status
      );
    }

    const data: EncounterResponse = await response.json();
    const mapped = mapEncounterToClinicalEncounter(data);
    registerLiveEncounter(mapped);
    return mapped;
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      (err as Error)?.message || "Failed to load encounter details.",
      0
    );
  }
};

export const listSessions = async (): Promise<ClinicalSession[]> => {
  const encounters = await getPatientEncounters(getActiveProfileId());
  return encounters.map((enc) => ({
    id: enc.id,
    doctor: enc.doctor,
    date: enc.date,
    summary: enc.summary,
  }));
};

export interface DailyTelemetryUpsertPayload {
  patient_id: string;
  encounter_date: string;
  source: string;
  vitals_snapshot: Record<string, unknown>;
  fhir_bundle: Record<string, unknown>;
}

export interface TelemetrySummaryApiResponse {
  patient_id: string;
  days_requested: number;
  days_recorded: number;
  summary_text: string;
  records: Array<{
    encounter_id: string;
    encounter_date: string;
    source: string;
    vitals_snapshot: Record<string, unknown>;
  }>;
}

export const upsertDailyTelemetry = async (
  payload: DailyTelemetryUpsertPayload
): Promise<void> => {
  const baseUrl = await getApiBaseUrl();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${baseUrl}/telemetry/daily`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...identityHeaders(),
        "X-Patient-Id": payload.patient_id,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!response.ok) {
      throw new ApiError(`Failed to upsert telemetry (HTTP ${response.status})`, response.status);
    }
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    if (err instanceof ApiError) throw err;
    throw new ApiError((err as Error)?.message || "Telemetry upsert failed.", 0);
  }
};

/** Device-local calendar date (YYYY-MM-DD); the backend summary window ends on this day. */
const localYmd = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const getTelemetrySummary = async (
  patientId: string = getActiveProfileId(),
  days = 7
): Promise<TelemetrySummaryApiResponse> => {
  const baseUrl = await getApiBaseUrl();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${baseUrl}/telemetry/${patientId}/summary?days=${days}&as_of=${localYmd()}`, {
      headers: { ...identityHeaders(), "X-Patient-Id": patientId },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!response.ok) {
      throw new ApiError(`Failed to fetch telemetry summary (HTTP ${response.status})`, response.status);
    }
    return (await response.json()) as TelemetrySummaryApiResponse;
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    if (err instanceof ApiError) throw err;
    throw new ApiError((err as Error)?.message || "Telemetry summary fetch failed.", 0);
  }
};

// ─── Profiles (login picker) ──────────────────────────────────────────────────

export type ProfileListItem = ProfilePickerItem;

export interface ProfileDetail extends ProfileListItem {
  facility_id?: string | null;
  specialty?: string | null;
  is_demo: boolean;
  mrn?: string | null;
  age?: number | null;
  gender?: string | null;
  blood_group?: string | null;
  allergies: string[];
}

export const listProfiles = (): Promise<ProfileListItem[]> =>
  apiFetch<ProfileListItem[]>("/profiles", {}, 8_000);

export const getProfileDetail = (profileId: string): Promise<ProfileDetail> =>
  apiFetch<ProfileDetail>(`/profiles/${profileId}`, {}, 8_000);

/** Known doctor profiles (used to discover Break-Glass grants that have no ConsentRequest row). */
export const listDoctorProfiles = async (): Promise<ProfileListItem[]> =>
  (await listProfiles()).filter((p) => p.role === "doctor");

// ─── Consent (polling requests + grants) ──────────────────────────────────────

export type ConsentRequestDto = ConsentRequest;

export type ConsentGrantDto = ConsentGrant;

export interface ConsentCheckDto {
  active: boolean;
  grant_id?: string | null;
  expires_at?: string | null;
  is_break_glass?: boolean;
  message?: string;
}

export const listConsentRequests = (patientId: string): Promise<ConsentRequestDto[]> =>
  apiFetch<ConsentRequestDto[]>(`/consent/requests?patient_id=${encodeURIComponent(patientId)}`, {}, 10_000);

export const checkConsent = (patientId: string, physicianId: string): Promise<ConsentCheckDto> =>
  apiFetch<ConsentCheckDto>(
    `/consent/check?patient_id=${encodeURIComponent(patientId)}&physician_id=${encodeURIComponent(physicianId)}`,
    {},
    10_000
  );

export const approveConsentRequest = (requestId: string): Promise<ConsentGrantDto> =>
  apiFetch<ConsentGrantDto>(`/consent/requests/${requestId}/approve`, { method: "POST" });

export const denyConsentRequest = (requestId: string): Promise<ConsentRequestDto> =>
  apiFetch<ConsentRequestDto>(`/consent/requests/${requestId}/deny`, { method: "POST" });

export const revokeConsentGrant = (grantId: string): Promise<ConsentGrantDto> =>
  apiFetch<ConsentGrantDto>(`/consent/grants/${grantId}/revoke`, { method: "POST" });
