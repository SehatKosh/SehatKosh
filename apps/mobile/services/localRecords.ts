/**
 * Local-first clinical records, keyed by profileId in AsyncStorage.
 * Records never leave the phone unless `shared` is true (per record or per doctor).
 * Logout/profile switch never deletes these keys.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { CreateEncounterPayload } from "./apiClient";
import type { ClinicalEncounter } from "./mockRecords";

export const LOCAL_RECORDS_KEY_PREFIX = "@sehatkosh/records/v2/";
export const recordsKey = (profileId: string) => `${LOCAL_RECORDS_KEY_PREFIX}${profileId}`;

export type { SyncState } from "@sehatkosh/types";
import type { SyncState } from "@sehatkosh/types";

export interface PendingAttachment {
  fileUri: string;
  mimeType: string;
  fileName: string;
  modalityCategory: "PRESCRIPTION_IMAGE" | "LAB_REPORT_PDF";
}

export interface LocalRecord extends ClinicalEncounter {
  profileId: string;
  syncState: SyncState;
  shared: boolean;
  /** Server encounter id once synced. */
  serverId?: string | null;
  /** Payload to POST when shared; absent for records that originated on the server. */
  payload?: CreateEncounterPayload;
  attachment?: PendingAttachment | null;
  lastError?: string | null;
  updatedAt: string;
}

type Listener = (profileId: string) => void;
const listeners = new Set<Listener>();
export function onLocalRecordsChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (profileId: string) => listeners.forEach((fn) => fn(profileId));

// Serialize writes per profile to avoid lost updates between UI and sync queue.
const locks = new Map<string, Promise<unknown>>();
function withLock<T>(profileId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(profileId) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(profileId, next.catch(() => undefined));
  return next;
}

export function normalizeRecord(raw: any, profileId: string): LocalRecord | null {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string") return null;
  const states: SyncState[] = ["local", "queued", "synced", "failed"];
  return {
    ...raw,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    medications: Array.isArray(raw.medications) ? raw.medications : [],
    soap: raw.soap || { subjective: "", objective: "", assessment: "", plan: "" },
    attachedDocument: Boolean(raw.attachedDocument),
    profileId,
    syncState: states.includes(raw.syncState) ? raw.syncState : "local",
    shared: raw.shared === true,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  } as LocalRecord;
}

export async function getLocalRecords(profileId: string): Promise<LocalRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(recordsKey(profileId));
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((r) => normalizeRecord(r, profileId))
      .filter((r): r is LocalRecord => r !== null);
  } catch {
    return [];
  }
}

async function write(profileId: string, records: LocalRecord[]): Promise<void> {
  await AsyncStorage.setItem(recordsKey(profileId), JSON.stringify(records));
  emit(profileId);
}

export function updateLocalRecords(
  profileId: string,
  mutate: (records: LocalRecord[]) => LocalRecord[]
): Promise<LocalRecord[]> {
  return withLock(profileId, async () => {
    const next = mutate(await getLocalRecords(profileId));
    await write(profileId, next);
    return next;
  });
}

export async function addLocalRecord(record: LocalRecord): Promise<void> {
  await updateLocalRecords(record.profileId, (rs) => [record, ...rs.filter((r) => r.id !== record.id)]);
}

export async function patchLocalRecord(
  profileId: string,
  id: string,
  patch: Partial<LocalRecord>
): Promise<void> {
  await updateLocalRecords(profileId, (rs) =>
    rs.map((r) => (r.id === id ? { ...r, ...patch, updatedAt: new Date().toISOString() } : r))
  );
}

function shareTransition(r: LocalRecord, shared: boolean): LocalRecord {
  const now = new Date().toISOString();
  if (!shared) {
    // Unsharing stops future uploads; already-synced copies stay synced.
    return { ...r, shared: false, syncState: r.syncState === "synced" ? "synced" : "local", updatedAt: now };
  }
  return {
    ...r,
    shared: true,
    syncState: r.syncState === "synced" ? "synced" : "queued",
    lastError: null,
    updatedAt: now,
  };
}

export async function setRecordShared(profileId: string, id: string, shared: boolean): Promise<void> {
  await updateLocalRecords(profileId, (rs) => rs.map((r) => (r.id === id ? shareTransition(r, shared) : r)));
}

/** Share (or stop sharing) every record from one doctor. */
export async function setDoctorShared(profileId: string, doctor: string, shared: boolean): Promise<void> {
  const key = doctor.trim().toLowerCase();
  await updateLocalRecords(profileId, (rs) =>
    rs.map((r) => (r.doctor.trim().toLowerCase() === key ? shareTransition(r, shared) : r))
  );
}

/** Merge server encounters into the local store (they are already off-phone → synced + shared). */
export async function mergeServerRecords(
  profileId: string,
  server: ClinicalEncounter[]
): Promise<LocalRecord[]> {
  return updateLocalRecords(profileId, (rs) => {
    const byServerId = new Map<string, LocalRecord>();
    for (const r of rs) byServerId.set(r.serverId || r.id, r);
    const now = new Date().toISOString();
    for (const enc of server) {
      const existing = byServerId.get(enc.id);
      byServerId.set(enc.id, {
        ...(existing || {}),
        ...enc,
        id: existing?.id || enc.id,
        profileId,
        serverId: enc.id,
        syncState: "synced",
        shared: true,
        payload: undefined,
        attachment: null,
        lastError: null,
        updatedAt: now,
      } as LocalRecord);
    }
    return Array.from(byServerId.values()).sort((a, b) => (b.dateISO || "").localeCompare(a.dateISO || ""));
  });
}

export function findLocalRecord(records: LocalRecord[], id: string): LocalRecord | undefined {
  return records.find((r) => r.id === id || r.serverId === id);
}
