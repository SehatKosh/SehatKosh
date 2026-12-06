/**
 * Record sync queue — uploads ONLY records the user has shared.
 * Separate from offlineQueue.ts (Scribe OCR queue); does not touch it.
 */
import NetInfo from "@react-native-community/netinfo";
import { AppState } from "react-native";
import {
  ApiError,
  checkBackendHealth,
  mapEncounterToClinicalEncounter,
  saveEncounter,
  uploadAttachment,
} from "./apiClient";
import { getLocalRecords, LocalRecord, patchLocalRecord } from "./localRecords";

const running = new Set<string>();

export interface SyncRunResult {
  attempted: number;
  synced: number;
  failed: number;
  offline: boolean;
}

function needsUpload(r: LocalRecord): boolean {
  return r.shared && !!r.payload && (r.syncState === "queued" || r.syncState === "failed");
}

export async function processRecordSyncQueue(profileId: string): Promise<SyncRunResult> {
  const result: SyncRunResult = { attempted: 0, synced: 0, failed: 0, offline: false };
  if (running.has(profileId)) return result;
  running.add(profileId);
  try {
    const pending = (await getLocalRecords(profileId)).filter(needsUpload);
    if (pending.length === 0) return result;

    const health = await checkBackendHealth();
    if (!health.ready) {
      result.offline = true;
      return result; // stay "queued"; retried when reachable
    }

    for (const rec of pending) {
      result.attempted += 1;
      try {
        const saved = await saveEncounter({ ...rec.payload!, patient_id: profileId });
        if (rec.attachment) {
          try {
            await uploadAttachment({ encounterId: saved.id, ...rec.attachment });
          } catch (err) {
            console.warn("[recordSyncQueue] attachment upload failed:", err);
          }
        }
        const mapped = mapEncounterToClinicalEncounter(saved);
        await patchLocalRecord(profileId, rec.id, {
          ...mapped,
          id: rec.id,
          serverId: saved.id,
          syncState: "synced",
          attachment: null,
          lastError: null,
        });
        result.synced += 1;
      } catch (err: unknown) {
        result.failed += 1;
        const offline = err instanceof ApiError && (err.code === "OFFLINE" || err.code === "TIMEOUT");
        await patchLocalRecord(profileId, rec.id, {
          syncState: offline ? "queued" : "failed",
          lastError: (err as Error)?.message || "Upload failed",
        });
        if (offline) {
          result.offline = true;
          break;
        }
      }
    }
    return result;
  } finally {
    running.delete(profileId);
  }
}

/** Retry shared records on reconnect, app foreground, and a slow interval. */
export function startRecordSyncListener(
  getProfileId: () => string | null,
  onDone?: (r: SyncRunResult) => void
): () => void {
  const run = () => {
    const id = getProfileId();
    if (!id) return;
    processRecordSyncQueue(id).then((r) => onDone?.(r)).catch(() => {});
  };
  let wasConnected: boolean | null = null;
  const unsubNet = NetInfo.addEventListener((state) => {
    const connected = !!state.isConnected;
    if (connected && wasConnected === false) run();
    wasConnected = connected;
  });
  const appSub = AppState.addEventListener("change", (s) => {
    if (s === "active") run();
  });
  const interval = setInterval(run, 60_000);
  run();
  return () => {
    unsubNet();
    appSub.remove();
    clearInterval(interval);
  };
}
