/**
 * SehatKosh Mobile — Offline Ingestion Queue & Synchronization Service
 *
 * Facilitates offline-first prescription/lab capture and background synchronization:
 * 1. Persists un-synced scans to AsyncStorage with status PENDING_OCR_SYNC
 * 2. Monitors network connectivity via NetInfo
 * 3. Routes queued items through Scribe OCR (:10001) -> MedGemma JSON Structurer
 *    -> PostgreSQL EMR (POST /encounters) -> S3 Vault (POST /attachments/upload)
 *    as soon as connectivity is restored.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import { AppState } from "react-native";
import {
  DEFAULT_PATIENT_ID,
  saveEncounter,
  uploadAttachment,
} from "./apiClient";
import {
  buildNormativeFhirBundle,
  structureScribeText,
} from "./ocrStructurer";
import { convertPdfToJpegPages } from "./pdfToImages";
import {
  checkScribeHealth,
  isAbortError,
  recognizeImageWithScribe,
  ScribeOcrError,
} from "./scribeOcr";
import { getActiveProfileId } from "./session";

export interface OfflineScanItem {
  id: string;
  localUri: string;
  fileType?: "image" | "pdf";
  mimeType?: string;
  fileName?: string;
  capturedAt: string;
  status: "PENDING_OCR_SYNC" | "SYNCING" | "SYNCED" | "FAILED";
  metadata?: {
    patient_id?: string;
    doctor_name?: string;
    notes?: string;
    [key: string]: unknown;
  };
  extractionResult?: unknown;
  error?: string;
  attempts?: number;
}

/** Legacy global key (pre profile-keyed storage). Migrated on first read per profile. */
const LEGACY_STORAGE_KEY = "@sehatkosh/offline_ocr_queue";
export const offlineQueueKey = (profileId: string) => `${LEGACY_STORAGE_KEY}/${profileId}`;

const migrated = new Set<string>();

/** Move any legacy global queue into the active profile's key, then delete the global key. */
async function ensureMigrated(profileId: string): Promise<void> {
  if (migrated.has(profileId)) return;
  try {
    const legacyRaw = await AsyncStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      const key = offlineQueueKey(profileId);
      const currentRaw = await AsyncStorage.getItem(key);
      const current: OfflineScanItem[] = currentRaw ? JSON.parse(currentRaw) : [];
      const ids = new Set(current.map((i) => i.id));
      const merged = [
        ...current,
        ...(Array.isArray(legacy) ? legacy : []).filter((i: OfflineScanItem) => i && !ids.has(i.id)),
      ];
      await AsyncStorage.setItem(key, JSON.stringify(merged));
      await AsyncStorage.removeItem(LEGACY_STORAGE_KEY);
    }
    migrated.add(profileId);
  } catch (err) {
    console.warn("[offlineQueue] Legacy queue migration failed:", err);
  }
}

/**
 * Retrieve all items in the active profile's offline OCR queue.
 */
export async function getOfflineQueue(): Promise<OfflineScanItem[]> {
  try {
    const profileId = getActiveProfileId();
    await ensureMigrated(profileId);
    const raw = await AsyncStorage.getItem(offlineQueueKey(profileId));
    if (!raw) return [];
    return JSON.parse(raw) as OfflineScanItem[];
  } catch (err) {
    console.warn("[offlineQueue] Failed to read offline queue:", err);
    return [];
  }
}

/**
 * Save updated offline OCR queue.
 */
export async function saveOfflineQueue(queue: OfflineScanItem[]): Promise<void> {
  try {
    const profileId = getActiveProfileId();
    await ensureMigrated(profileId);
    await AsyncStorage.setItem(offlineQueueKey(profileId), JSON.stringify(queue));
  } catch (err) {
    console.warn("[offlineQueue] Failed to write offline queue:", err);
  }
}

/**
 * Enqueue a captured prescription image or PDF for background synchronization.
 */
export async function enqueueOfflineDocument(
  localUri: string,
  metadata?: Record<string, unknown>,
  options?: {
    fileType?: "image" | "pdf";
    mimeType?: string;
    fileName?: string;
  }
): Promise<OfflineScanItem> {
  const newItem: OfflineScanItem = {
    id: `offline-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    localUri,
    fileType: options?.fileType ?? "image",
    mimeType:
      options?.mimeType ??
      (options?.fileType === "pdf" ? "application/pdf" : "image/jpeg"),
    fileName:
      options?.fileName ??
      (localUri.split("/").pop() ||
        (options?.fileType === "pdf" ? "report.pdf" : "scan.jpg")),
    capturedAt: new Date().toISOString(),
    status: "PENDING_OCR_SYNC",
    metadata,
    attempts: 0,
  };

  const queue = await getOfflineQueue();
  queue.unshift(newItem);
  await saveOfflineQueue(queue);

  console.log(`[offlineQueue] Enqueued offline document: ${newItem.id}`);
  return newItem;
}

/**
 * Remove an item from the offline queue.
 */
export async function removeOfflineItem(id: string): Promise<void> {
  const queue = await getOfflineQueue();
  const filtered = queue.filter((item) => item.id !== id);
  await saveOfflineQueue(filtered);
}

/**
 * Clear all successfully synchronized items.
 */
export async function clearSyncedItems(): Promise<void> {
  const queue = await getOfflineQueue();
  const pending = queue.filter((item) => item.status !== "SYNCED");
  await saveOfflineQueue(pending);
}

/** Live (in-memory only) OCR progress text per syncing item; never persisted. */
type SyncProgressListener = (itemId: string, text: string | null) => void;
const syncProgressListeners = new Set<SyncProgressListener>();

export function subscribeSyncProgress(listener: SyncProgressListener): () => void {
  syncProgressListeners.add(listener);
  return () => {
    syncProgressListeners.delete(listener);
  };
}

function emitSyncProgress(itemId: string, text: string | null) {
  syncProgressListeners.forEach((l) => l(itemId, text));
}

/**
 * Synchronize a single queued item through Scribe OCR -> Structurer -> PostgreSQL + S3.
 */
export async function syncOfflineItem(
  item: OfflineScanItem
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  // Abort the scan job (server DELETE) if the app goes to the background.
  const controller = new AbortController();
  const appSub = AppState.addEventListener("change", (s) => {
    if (s === "background") controller.abort();
  });
  const ocrOpts = {
    signal: controller.signal,
    onProgress: (text: string) => emitSyncProgress(item.id, text),
  };
  try {
    const currentQueue = await getOfflineQueue();
    await saveOfflineQueue(
      currentQueue.map((q) =>
        q.id === item.id ? { ...q, status: "SYNCING" as const } : q
      )
    );

    const health = await checkScribeHealth();
    if (!health.ready && !health.warmingUp) {
      throw new Error(health.message);
    }

    const isPdf = item.fileType === "pdf";
    let rawText = "";
    const requestIds: string[] = [];

    if (isPdf) {
      const pdfPages = await convertPdfToJpegPages(item.localUri, 5);
      if (pdfPages.rasterized && pdfPages.pageUris.length > 0) {
        const pageTexts: string[] = [];
        for (let i = 0; i < pdfPages.pageUris.length; i++) {
          const ocr = await recognizeImageWithScribe(pdfPages.pageUris[i], ocrOpts);
          if (ocr.requestId) requestIds.push(ocr.requestId);
          pageTexts.push(`--- Page ${i + 1} ---\n${ocr.text}`);
        }
        rawText = pageTexts.join("\n\n");
      } else {
        rawText =
          typeof item.metadata?.notes === "string" && item.metadata.notes
            ? item.metadata.notes
            : "PDF medical report uploaded from offline queue (rasterization pending).";
      }
    } else {
      const ocr = await recognizeImageWithScribe(item.localUri, ocrOpts);
      if (ocr.requestId) requestIds.push(ocr.requestId);
      rawText = ocr.text;
    }

    const structured = await structureScribeText(rawText);
    const patientId =
      (typeof item.metadata?.patient_id === "string" &&
        item.metadata.patient_id) ||
      DEFAULT_PATIENT_ID;
    const todayIso = new Date().toISOString().split("T")[0];

    const fhirBundle = buildNormativeFhirBundle(
      patientId,
      structured,
      rawText,
      requestIds
    );

    const savedEncounter = await saveEncounter({
      patient_id: patientId,
      physician_name:
        structured.doctor_name ||
        (typeof item.metadata?.doctor_name === "string"
          ? item.metadata.doctor_name
          : "Attending Physician"),
      facility_name:
        structured.facility_or_clinic || "SehatKosh Mobile Intake",
      encounter_date: structured.visit_date || todayIso,
      source_type: "PATIENT_MOBILE_OCR",
      verification_status: "PATIENT_CONFIRMED",
      encounter_class: "HOME_SCAN",
      status: "FINALIZED",
      vitals_snapshot: structured.vitals as unknown as Record<string, unknown>,
      soap_subjective:
        structured.chief_complaint_or_diagnosis.join(", ") ||
        "Offline digitized medical document.",
      soap_objective:
        structured.lab_observations.length > 0
          ? structured.lab_observations
              .map((l) => `${l.test_name}: ${l.value} ${l.unit ?? ""}`.trim())
              .join("; ")
          : rawText.slice(0, 500),
      soap_assessment: {
        summary: `Synced from offline queue (${structured.document_type})`,
        diagnoses: structured.chief_complaint_or_diagnosis,
      },
      soap_plan:
        structured.medications.length > 0
          ? structured.medications
              .map((m) =>
                `${m.name} ${m.strength ?? ""} ${m.dosage_frequency ?? ""} ${
                  m.duration ?? ""
                }`.trim()
              )
              .join("; ")
          : structured.clinical_notes || "Reviewed after offline sync.",
      soap_notes: {
        subjective: structured.chief_complaint_or_diagnosis.join(", ") || "",
        objective: rawText,
        assessment: structured.document_type,
        plan: structured.clinical_notes || "",
      },
      fhir_bundle: fhirBundle,
    });

    await uploadAttachment({
      encounterId: savedEncounter.id,
      fileUri: item.localUri,
      mimeType: item.mimeType || (isPdf ? "application/pdf" : "image/jpeg"),
      fileName: item.fileName || (isPdf ? "report.pdf" : "scan.jpg"),
      modalityCategory: isPdf ? "LAB_REPORT_PDF" : "PRESCRIPTION_IMAGE",
    });

    const finalQueue = await getOfflineQueue();
    await saveOfflineQueue(
      finalQueue.map((q) =>
        q.id === item.id
          ? {
              ...q,
              status: "SYNCED" as const,
              extractionResult: structured,
              error: undefined,
            }
          : q
      )
    );

    return { success: true, data: savedEncounter };
  } catch (err: unknown) {
    if (isAbortError(err) || controller.signal.aborted) {
      // Cancelled/backgrounded: not a failure. Stays queued for the next auto-retry.
      const q = await getOfflineQueue();
      await saveOfflineQueue(
        q.map((x) =>
          x.id === item.id && x.status === "SYNCING"
            ? { ...x, status: item.status === "FAILED" ? ("FAILED" as const) : ("PENDING_OCR_SYNC" as const) }
            : x
        )
      );
      return { success: false, error: "cancelled" };
    }
    const message =
      err instanceof ScribeOcrError || err instanceof Error
        ? err.message
        : "Network sync failed";
    console.warn(`[offlineQueue] Failed to sync item ${item.id}:`, err);

    const finalQueue = await getOfflineQueue();
    await saveOfflineQueue(
      finalQueue.map((q) =>
        q.id === item.id
          ? {
              ...q,
              status: "FAILED" as const,
              error: message,
              attempts: (q.attempts || 0) + 1,
            }
          : q
      )
    );

    return { success: false, error: message };
  } finally {
    appSub.remove();
    emitSyncProgress(item.id, null);
  }
}

/** In-flight guard: one offline-queue sync at a time (shared by Records + auto-sync). */
let inFlightSync: Promise<{ total: number; synced: number }> | null = null;

export function isOfflineSyncInFlight(): boolean {
  return inFlightSync !== null;
}

/**
 * Synchronize all pending items in the offline queue.
 * Concurrent callers share the in-flight run instead of starting a duplicate.
 */
export function syncAllPendingItems(opts: { auto?: boolean } = {}): Promise<{
  total: number;
  synced: number;
}> {
  if (inFlightSync) return inFlightSync;
  inFlightSync = runSyncAllPendingItems(!!opts.auto).finally(() => {
    inFlightSync = null;
  });
  return inFlightSync;
}

/** Automatic retries stop after this many failed attempts; the user can still tap Sync. */
export const MAX_AUTO_ATTEMPTS = 3;

async function runSyncAllPendingItems(auto: boolean): Promise<{
  total: number;
  synced: number;
}> {
  const queue = await getOfflineQueue();
  // A "SYNCING" item seen here is stale (app killed mid-sync): only one run happens at a time.
  const pending = queue.filter(
    (item) =>
      (item.status === "PENDING_OCR_SYNC" || item.status === "FAILED" || item.status === "SYNCING") &&
      !(auto && (item.attempts || 0) >= MAX_AUTO_ATTEMPTS)
  );
  if (pending.length === 0) return { total: 0, synced: 0 };

  // Automatic runs only re-run OCR when the scanner is reachable; otherwise wait quietly
  // (no attempt is counted, no error is written).
  if (auto) {
    const scanner = await checkScribeHealth().catch(() => null);
    if (!scanner?.ready) return { total: pending.length, synced: 0 };
  }

  let syncedCount = 0;
  for (const item of pending) {
    const res = await syncOfflineItem(item);
    if (res.success) syncedCount++;
    else if (res.error === "cancelled") break; // backgrounded: resume on next auto-retry
  }

  return { total: pending.length, synced: syncedCount };
}

const AUTO_SYNC_DEBOUNCE_MS = 5000;
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
const autoSyncWaiters: Array<{
  done?: (synced: number) => void;
  start?: () => void;
}> = [];

/**
 * Debounced (5 s) automatic retry. Triggers (screen focus, app foreground, server
 * reconnect, network online) collapse into one run; never overlaps a running sync.
 */
export function requestAutoSync(
  onDone?: (syncedCount: number) => void,
  onStart?: () => void
): void {
  if (onDone || onStart) autoSyncWaiters.push({ done: onDone, start: onStart });
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    autoSyncTimer = null;
    const waiters = autoSyncWaiters.splice(0);
    waiters.forEach((w) => w.start?.());
    syncAllPendingItems({ auto: true })
      .then((res) => waiters.forEach((w) => w.done?.(res.synced)))
      .catch((err) => {
        console.warn("[offlineQueue] auto-sync failed:", err);
        waiters.forEach((w) => w.done?.(0));
      });
  }, AUTO_SYNC_DEBOUNCE_MS);
}

/**
 * Initialize automatic background synchronization listener.
 * Listens for NetInfo connectivity transitions and app foreground.
 */
export function startAutoSyncListener(
  onSyncComplete?: (syncedCount: number) => void
): () => void {
  const trigger = () => requestAutoSync(onSyncComplete);
  const unsubscribe = NetInfo.addEventListener((state: NetInfoState) => {
    const isOnline = Boolean(
      state.isConnected && state.isInternetReachable !== false
    );
    if (isOnline) trigger();
  });
  const appSub = AppState.addEventListener("change", (s) => {
    if (s === "active") trigger();
  });

  return () => {
    unsubscribe();
    appSub.remove();
  };
}
