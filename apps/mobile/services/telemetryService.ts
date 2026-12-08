import { Platform, Linking } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { upsertDailyTelemetry } from "./apiClient";
import { FALLBACK_PROFILE_ID, loadActiveProfile } from "./session";
import {
  TELEMETRY_LIMITS,
  isTelemetryValueInRange,
  type TelemetryConnectionState,
  type TelemetryMetricKey,
  type TelemetryProvenance,
} from "@sehatkosh/types";

export { TELEMETRY_LIMITS, isTelemetryValueInRange };
export type { TelemetryConnectionState, TelemetryProvenance };

/** Metrics that carry their own measurement timestamp. */
export type TelemetryMetric = "steps" | "heartRate" | "spo2" | "bloodPressure" | "sleep" | "glucose";
/** Local ISO timestamp (with offset) of the newest source record per metric. */
export type TelemetryMeasuredAt = Partial<Record<TelemetryMetric, string>>;
/** Local-only: metrics whose current value was typed in by the user (not synced to backend). */
export type TelemetryManualMetrics = Partial<Record<TelemetryMetric, true>>;

export const HEALTH_CONNECTED_STORAGE_KEY = "@sehatkosh/health_connected";
/** Profile that connected Health Connect/HealthKit; device health data belongs to that profile only. */
export const HEALTH_CONNECT_OWNER_KEY = "@sehatkosh/health_connect_owner_profile_id";
export const HAS_EVER_CONNECTED_TELEMETRY_KEY = "@sehatkosh/has_ever_connected_telemetry";
export const LAST_TELEMETRY_STORAGE_KEY = "@sehatkosh/last_telemetry";
/** Primary persisted daily telemetry history (newest first, max 30 days). */
export const TELEMETRY_HISTORY_STORAGE_KEY = "@sehatkosh/telemetry_history_v1";
/** Legacy rollup key — migrated into TELEMETRY_HISTORY_STORAGE_KEY on first read. */
export const TELEMETRY_30D_ROLLUP_STORAGE_KEY = "@sehatkosh/telemetry_30d_rollup";
export const TELEMETRY_HISTORY_DAYS = 7;
export const LAST_EMR_TELEMETRY_SYNC_PREFIX = "@sehatkosh/last_emr_telemetry_sync_";

// ─── Telemetry Interfaces ───────────────────────────────────────────────────

export interface UnifiedTelemetrySnapshot {
  steps: number;
  stepGoal: number;
  distanceKm: number;
  activeKcal: number;
  kcalGoal: number;
  restingHr: number | null;
  spo2: number | null;
  bloodPressure: string | null;
  sleepDuration: string | null;
  glucoseMgDl: number | null;
  lastSyncedAt: string | null;
  dataSource: "health_connect" | "healthkit" | "manual" | "simulated" | "fallback";
  /** Local YYYY-MM-DD the snapshot values belong to (used for same-day merges). */
  snapshotDate?: string;
  /** live = read just now, cached = stored copy, simulated = demo values. */
  provenance?: TelemetryProvenance;
  measuredAt?: TelemetryMeasuredAt;
  manualMetrics?: TelemetryManualMetrics;
  connectionState?: TelemetryConnectionState;
  connectionError?: string | null;
}

export interface DailyTelemetrySummary {
  date: string; // YYYY-MM-DD
  steps: number;
  distanceKm: number;
  activeCalories: number;
  restingHr: number | null;
  minHr?: number | null;
  maxHr?: number | null;
  avgSpo2: number | null;
  sleepMinutes: number | null;
  systolicBp?: number | null;
  diastolicBp?: number | null;
  bloodGlucose?: number | null;
  source: "Health Connect" | "Apple Health" | "Manual Entry" | "Demo Baseline";
  /** Present only for metrics backed by real source records. */
  measuredAt?: TelemetryMeasuredAt;
  manualMetrics?: TelemetryManualMetrics;
}

export interface SevenDayBaseline {
  avgSteps: number;
  avgRestingHr: number | null;
  avgSpo2: number | null;
  avgSleepHours: number | null;
  avgDistanceKm: number;
  daysRecorded: number;
}

export const EMPTY_TELEMETRY: UnifiedTelemetrySnapshot = {
  steps: 0,
  stepGoal: 8000,
  distanceKm: 0,
  activeKcal: 0,
  kcalGoal: 400,
  restingHr: null,
  spo2: null,
  bloodPressure: null,
  sleepDuration: null,
  glucoseMgDl: null,
  lastSyncedAt: null,
  dataSource: "fallback",
};

export const BASELINE_TELEMETRY: UnifiedTelemetrySnapshot = {
  steps: 6420,
  stepGoal: 8000,
  distanceKm: 4.8,
  activeKcal: 285,
  kcalGoal: 400,
  restingHr: 72,
  spo2: 98,
  bloodPressure: "118/76",
  sleepDuration: "7h 24m",
  glucoseMgDl: 94,
  lastSyncedAt: null,
  dataSource: "fallback",
};

// ─── Safe Dynamic Loading of Native Health Modules ───────────────────────────
let HealthConnect: any = null;
try {
  HealthConnect = require("react-native-health-connect");
} catch {
  HealthConnect = null;
}

let AppleHealthKit: any = null;
try {
  AppleHealthKit = require("react-native-health");
} catch {
  AppleHealthKit = null;
}

export function isAppleHealthKitAvailable(): boolean {
  return (
    Platform.OS === "ios" &&
    !isRunningInExpoGo() &&
    AppleHealthKit !== null &&
    typeof AppleHealthKit.initHealthKit === "function"
  );
}

export function isHealthConnectAvailable(): boolean {
  return Platform.OS === "android" && HealthConnect !== null && typeof HealthConnect.initialize === "function";
}

export async function checkHealthSdkStatus(): Promise<{
  available: boolean;
  needsInstall: boolean;
  needsUpdate: boolean;
  error?: string;
}> {
  if (!isHealthConnectAvailable()) {
    return { available: false, needsInstall: false, needsUpdate: false };
  }
  try {
    const status = await HealthConnect.getSdkStatus();
    return {
      available: status === 3,
      needsInstall: status === 1,
      needsUpdate: status === 2,
    };
  } catch (err) {
    return { available: false, needsInstall: false, needsUpdate: false, error: errMessage(err) };
  }
}

export async function getHasEverConnectedTelemetry(): Promise<boolean> {
  try {
    const saved = await AsyncStorage.getItem(HAS_EVER_CONNECTED_TELEMETRY_KEY);
    return saved === "true";
  } catch {
    return false;
  }
}

export async function setHasEverConnectedTelemetry(everConnected: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(HAS_EVER_CONNECTED_TELEMETRY_KEY, everConnected ? "true" : "false");
  } catch {}
}

/** True only when the active profile is the one that connected device health. Legacy (no owner) = false. */
async function isActiveProfileHealthOwner(): Promise<boolean> {
  try {
    const owner = await AsyncStorage.getItem(HEALTH_CONNECT_OWNER_KEY);
    const activeId = (await loadActiveProfile())?.id || FALLBACK_PROFILE_ID;
    return Boolean(owner) && owner === activeId;
  } catch {
    return false;
  }
}

export async function getHealthConnectedStatus(): Promise<boolean> {
  try {
    const saved = await AsyncStorage.getItem(HEALTH_CONNECTED_STORAGE_KEY);
    return saved === "true" && (await isActiveProfileHealthOwner());
  } catch {
    return false;
  }
}

export async function setHealthConnectedStatus(connected: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(HEALTH_CONNECTED_STORAGE_KEY, connected ? "true" : "false");
    if (connected) {
      const activeId = (await loadActiveProfile())?.id || FALLBACK_PROFILE_ID;
      await AsyncStorage.setItem(HEALTH_CONNECT_OWNER_KEY, activeId);
      await setHasEverConnectedTelemetry(true);
    } else {
      await AsyncStorage.removeItem(HEALTH_CONNECT_OWNER_KEY);
    }
  } catch {}
}

const errMessage = (err: unknown): string =>
  (err as Error)?.message || String(err || "Unknown error");

export const HEALTH_PERMISSION_RESULT_KEY = "@sehatkosh/health_permission_result";

const HC_READ_RECORD_TYPES = [
  "Steps",
  "HeartRate",
  "RestingHeartRate",
  "OxygenSaturation",
  "Distance",
  "ActiveCaloriesBurned",
  "SleepSession",
  "BloodPressure",
  "BloodGlucose",
] as const;

export interface HealthPermissionResult {
  state: TelemetryConnectionState;
  granted: number;
  requested: number;
  error?: string;
}

const GRANTED_STATES: TelemetryConnectionState[] = [
  "partial_grant",
  "connected_no_data",
  "connected_with_data",
];
export const isGrantedState = (s: TelemetryConnectionState | undefined | null): boolean =>
  !!s && GRANTED_STATES.includes(s);

function grantedReadTypeSet(granted: unknown): Set<string> {
  const types = new Set<string>();
  if (!Array.isArray(granted)) return types;
  for (const g of granted) {
    if (g?.accessType === "read" && (HC_READ_RECORD_TYPES as readonly string[]).includes(g?.recordType)) {
      types.add(g.recordType);
    }
  }
  return types;
}

function countGrantedRead(granted: unknown): number {
  return grantedReadTypeSet(granted).size;
}

function stateFromGrantCount(granted: number, requested: number): TelemetryConnectionState {
  if (granted <= 0) return "denied";
  return granted < requested ? "partial_grant" : "connected_no_data";
}

/** Prompts for health permissions. A thrown error is reported as "error", never "denied". */
export async function requestHealthPermissionsDetailed(): Promise<HealthPermissionResult> {
  const requested = HC_READ_RECORD_TYPES.length;
  if (Platform.OS === "android") {
    if (!isHealthConnectAvailable()) return { state: "unavailable", granted: 0, requested };
    const sdk = await checkHealthSdkStatus();
    if (sdk.error) return { state: "error", granted: 0, requested, error: sdk.error };
    if (!sdk.available) return { state: "unavailable", granted: 0, requested };
    try {
      const initialized = await HealthConnect.initialize();
      if (!initialized) return { state: "unavailable", granted: 0, requested };
      const granted = await HealthConnect.requestPermission(
        HC_READ_RECORD_TYPES.map((recordType) => ({ accessType: "read", recordType }))
      );
      const count = countGrantedRead(granted);
      const state = stateFromGrantCount(count, requested);
      await setHealthConnectedStatus(count > 0);
      try {
        await AsyncStorage.setItem(HEALTH_PERMISSION_RESULT_KEY, state);
      } catch {}
      return { state, granted: count, requested };
    } catch (err) {
      console.warn("[TelemetryService] Permission request failed:", err);
      return { state: "error", granted: 0, requested, error: errMessage(err) };
    }
  }

  if (Platform.OS === "ios") {
    if (!isAppleHealthKitAvailable()) return { state: "unavailable", granted: 0, requested };
    const err = await new Promise<string | null>((resolve) => {
      const perms = AppleHealthKit.Constants?.Permissions;
      const options = {
        permissions: {
          read: [
            perms?.Steps,
            perms?.DistanceWalkingRunning,
            perms?.ActiveEnergyBurned,
            perms?.HeartRate,
            perms?.OxygenSaturation,
            perms?.SleepAnalysis,
            perms?.BloodPressureSystolic,
            perms?.BloodPressureDiastolic,
            perms?.BloodGlucose,
          ].filter(Boolean),
          write: [],
        },
      };
      AppleHealthKit.initHealthKit(options, (e: any) => resolve(e ? errMessage(e) : null));
    });
    if (err) return { state: "error", granted: 0, requested, error: err };
    // HealthKit never reveals read denials; treat a successful init as connected.
    await setHealthConnectedStatus(true);
    return { state: "connected_no_data", granted: requested, requested };
  }

  return { state: "unavailable", granted: 0, requested };
}

/** Short UI text per connection state. */
export const TELEMETRY_STATE_TEXT: Record<TelemetryConnectionState, string> = {
  unavailable: "Health Connect not available on this device",
  needs_permission: "Permission needed",
  denied: "Permission denied",
  partial_grant: "Some permissions granted",
  connected_no_data: "Connected, no data yet",
  connected_with_data: "Connected",
  error: "Could not read health data",
};

/**
 * Short integration status shared by the Activity sync pill and Settings so both
 * screens always agree (e.g. a partial grant reads "Partial access" everywhere).
 */
export function telemetryStatusLabel(o: {
  conn?: TelemetryConnectionState;
  isSyncing?: boolean;
  isHealthConnected: boolean;
  hasEverConnected: boolean;
  connectedLabel: string;
  neverConnectedLabel: string;
}): string {
  const { conn } = o;
  if (o.isSyncing) return "Syncing...";
  if (conn === "error") return "Sync error";
  if (conn === "unavailable") return "Unavailable";
  if (conn === "denied") return "Denied";
  if (conn === "partial_grant") return "Partial access";
  if (conn === "connected_no_data") return "No data yet";
  if (o.isHealthConnected) return o.connectedLabel;
  if (conn === "needs_permission") return "Grant access";
  return o.hasEverConnected ? "Disconnected" : o.neverConnectedLabel;
}

/** Three distinct provenance labels; cached is never shown as simulated. */
export const TELEMETRY_PROVENANCE_LABEL: Record<TelemetryProvenance, string> = {
  live: "Live",
  cached: "Cached",
  simulated: "Simulated",
};

export async function requestHealthPermissions(): Promise<boolean> {
  const res = await requestHealthPermissionsDetailed();
  return isGrantedState(res.state);
}

/** Current integration state without prompting the user. */
export async function getTelemetryConnectionState(): Promise<{
  state: TelemetryConnectionState;
  error?: string;
}> {
  const connected = await getHealthConnectedStatus();
  if (Platform.OS === "android") {
    if (!isHealthConnectAvailable()) return { state: "unavailable" };
    const sdk = await checkHealthSdkStatus();
    if (sdk.error) return { state: "error", error: sdk.error };
    if (!sdk.available) return { state: "unavailable" };
    try {
      const initialized = await HealthConnect.initialize();
      if (!initialized) return { state: "unavailable" };
      if (!connected) return { state: "needs_permission" };
      const granted = await HealthConnect.getGrantedPermissions();
      const count = countGrantedRead(granted);
      if (count > 0) return { state: stateFromGrantCount(count, HC_READ_RECORD_TYPES.length) };
      let last: string | null = null;
      try {
        last = await AsyncStorage.getItem(HEALTH_PERMISSION_RESULT_KEY);
      } catch {}
      return { state: last === "denied" ? "denied" : "needs_permission" };
    } catch (err) {
      return { state: "error", error: errMessage(err) };
    }
  }
  if (Platform.OS === "ios") {
    if (!isAppleHealthKitAvailable()) return { state: "unavailable" };
    return { state: connected ? "connected_no_data" : "needs_permission" };
  }
  return { state: "unavailable" };
}

export async function openHealthSettings(): Promise<void> {
  if (Platform.OS === "android") {
    if (isHealthConnectAvailable() && typeof HealthConnect.openHealthConnectSettings === "function") {
      try {
        await HealthConnect.openHealthConnectSettings();
        return;
      } catch {}
    }
    try {
      await Linking.openURL("market://details?id=com.google.android.apps.healthdata");
    } catch {
      await Linking.openURL("https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata");
    }
    return;
  }

  if (Platform.OS === "ios") {
    try {
      await Linking.openURL("x-apple-health://");
    } catch {
      await Linking.openSettings();
    }
  }
}

export async function openAppSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {}
}

export function isRunningInExpoGo(): boolean {
  try {
    return (
      Constants.appOwnership === "expo" ||
      Constants.executionEnvironment === ExecutionEnvironment.StoreClient
    );
  } catch {
    return false;
  }
}

// ─── Date / Derivation Helpers ──────────────────────────────────────────────

/** Local-time YYYY-MM-DD key (avoids UTC day-shift from toISOString()). */
export function toLocalDateKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const pad2 = (n: number) => String(Math.abs(Math.trunc(n))).padStart(2, "0");

/** Local ISO-8601 timestamp with the device offset, e.g. 2026-12-06T14:05:00+05:00. */
export function toLocalIsoWithOffset(d: Date = new Date()): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return (
    `${toLocalDateKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` +
    `${sign}${pad2(off / 60)}:${pad2(off % 60)}`
  );
}

/** Local midnight of a YYYY-MM-DD key, with that day's offset. */
export function localDateWithOffset(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return toLocalIsoWithOffset(new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0));
}

/** "Updated 14:05" for today, "Updated 4 Dec, 14:05" otherwise. */
export function formatLastUpdated(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (toLocalDateKey(d) === toLocalDateKey()) return `Updated ${time}`;
  const day = d.toLocaleDateString([], { day: "numeric", month: "short" });
  return `Updated ${day}, ${time}`;
}

const inRangeOrNull = (metric: TelemetryMetricKey, v: unknown): number | null =>
  isTelemetryValueInRange(metric, v) ? v : null;

function mergeMeasuredAt(
  existing: TelemetryMeasuredAt | undefined,
  incoming: TelemetryMeasuredAt | undefined
): TelemetryMeasuredAt | undefined {
  if (!existing && !incoming) return undefined;
  return { ...(existing ?? {}), ...(incoming ?? {}) };
}

/**
 * Keeps manual flags unless the incoming (device) data supplied a fresh value for
 * that metric; incoming manual flags always win.
 */
function mergeManualMetrics(
  existing: TelemetryManualMetrics | undefined,
  incoming: TelemetryManualMetrics | undefined,
  incomingMeasuredAt: TelemetryMeasuredAt | undefined
): TelemetryManualMetrics | undefined {
  const out: TelemetryManualMetrics = { ...(existing ?? {}) };
  for (const k of Object.keys(incomingMeasuredAt ?? {}) as TelemetryMetric[]) {
    if (!incoming?.[k]) delete out[k];
  }
  Object.assign(out, incoming ?? {});
  return Object.keys(out).length ? out : undefined;
}

/** True when the metric's current value came from manual entry. */
export function isManualMetric(
  manual: TelemetryManualMetrics | undefined,
  metric: TelemetryMetric | undefined
): boolean {
  return !!(metric && manual?.[metric]);
}

const STEP_LENGTH_KM = 0.00075;
const KCAL_PER_STEP = 0.044;

/**
 * When Health Connect / HealthKit returns 0 or null for distance or active
 * calories but steps were recorded, derive them from the step count.
 */
export function deriveActivityFromSteps(
  steps: number,
  distanceKm: number | null | undefined,
  activeKcal: number | null | undefined
): { distanceKm: number; activeKcal: number } {
  const safeSteps = Number.isFinite(steps) ? steps : 0;
  let dist = Number.isFinite(distanceKm as number) ? (distanceKm as number) : 0;
  let kcal = Number.isFinite(activeKcal as number) ? (activeKcal as number) : 0;
  if (safeSteps > 0) {
    if (!dist || dist <= 0) dist = Number((safeSteps * STEP_LENGTH_KM).toFixed(2));
    if (!kcal || kcal <= 0) kcal = Math.round(safeSteps * KCAL_PER_STEP);
  }
  return { distanceKm: dist, activeKcal: kcal };
}

const isPositive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

const pickVital = <T>(incoming: T | null | undefined, existing: T | null | undefined): T | null => {
  if (incoming === null || incoming === undefined) return existing ?? null;
  if (typeof incoming === "number" && !(incoming > 0)) return existing ?? null;
  return incoming;
};

/**
 * Merges a same-day summary into an existing one: non-null / non-zero incoming
 * fields win; null or 0 never overwrite a previously recorded value.
 */
export function mergeDailySummaries(
  existing: DailyTelemetrySummary | undefined,
  incoming: DailyTelemetrySummary
): DailyTelemetrySummary {
  if (!existing) {
    const derived = deriveActivityFromSteps(incoming.steps, incoming.distanceKm, incoming.activeCalories);
    return { ...incoming, distanceKm: derived.distanceKm, activeCalories: derived.activeKcal };
  }

  const steps = isPositive(incoming.steps) ? incoming.steps : existing.steps || 0;
  const derived = deriveActivityFromSteps(
    steps,
    isPositive(incoming.distanceKm) ? incoming.distanceKm : existing.distanceKm,
    isPositive(incoming.activeCalories) ? incoming.activeCalories : existing.activeCalories
  );

  const hasIncomingBp = isPositive(incoming.systolicBp) && isPositive(incoming.diastolicBp);

  return {
    date: incoming.date,
    steps,
    distanceKm: derived.distanceKm,
    activeCalories: derived.activeKcal,
    restingHr: pickVital(incoming.restingHr, existing.restingHr),
    minHr: pickVital(incoming.minHr, existing.minHr),
    maxHr: pickVital(incoming.maxHr, existing.maxHr),
    avgSpo2: pickVital(incoming.avgSpo2, existing.avgSpo2),
    sleepMinutes: pickVital(incoming.sleepMinutes, existing.sleepMinutes),
    systolicBp: hasIncomingBp ? incoming.systolicBp! : existing.systolicBp ?? null,
    diastolicBp: hasIncomingBp ? incoming.diastolicBp! : existing.diastolicBp ?? null,
    bloodGlucose: pickVital(incoming.bloodGlucose, existing.bloodGlucose),
    source:
      incoming.source === "Demo Baseline" && existing.source !== "Demo Baseline"
        ? existing.source
        : incoming.source,
    measuredAt: mergeMeasuredAt(existing.measuredAt, incoming.measuredAt),
    manualMetrics: mergeManualMetrics(existing.manualMetrics, incoming.manualMetrics, incoming.measuredAt),
  };
}

/**
 * Merges a snapshot into the previously cached one when both belong to the same
 * local day, so a sync that returns null HR/SpO2/BP/Sleep/Glucose (or 0 steps)
 * does not wipe readings captured earlier today.
 */
export function mergeTelemetrySnapshots(
  previous: UnifiedTelemetrySnapshot | null,
  incoming: UnifiedTelemetrySnapshot
): UnifiedTelemetrySnapshot {
  if (!previous || !previous.snapshotDate || previous.snapshotDate !== incoming.snapshotDate) {
    return incoming;
  }
  const steps = isPositive(incoming.steps) ? incoming.steps : previous.steps || 0;
  const derived = deriveActivityFromSteps(
    steps,
    isPositive(incoming.distanceKm) ? incoming.distanceKm : previous.distanceKm,
    isPositive(incoming.activeKcal) ? incoming.activeKcal : previous.activeKcal
  );
  return {
    ...incoming,
    steps,
    distanceKm: derived.distanceKm,
    activeKcal: derived.activeKcal,
    restingHr: pickVital(incoming.restingHr, previous.restingHr),
    spo2: pickVital(incoming.spo2, previous.spo2),
    bloodPressure: pickVital(incoming.bloodPressure, previous.bloodPressure),
    sleepDuration: pickVital(incoming.sleepDuration, previous.sleepDuration),
    glucoseMgDl: pickVital(incoming.glucoseMgDl, previous.glucoseMgDl),
    measuredAt: mergeMeasuredAt(previous.measuredAt, incoming.measuredAt),
    manualMetrics: mergeManualMetrics(previous.manualMetrics, incoming.manualMetrics, incoming.measuredAt),
  };
}

// ─── Per-profile telemetry storage keys ─────────────────────────────────────

const LEGACY_GLOBAL_TELEMETRY_KEYS = [
  LAST_TELEMETRY_STORAGE_KEY,
  TELEMETRY_HISTORY_STORAGE_KEY,
  TELEMETRY_30D_ROLLUP_STORAGE_KEY,
] as const;
const migratedTelemetryProfiles = new Set<string>();

/** Per-profile telemetry keys; migrates legacy global keys into the first profile that runs. */
export async function telemetryKeysForActiveProfile(): Promise<{
  profileId: string;
  snapshot: string;
  history: string;
  rollup: string;
}> {
  const profileId = (await loadActiveProfile())?.id || FALLBACK_PROFILE_ID;
  const keys = {
    profileId,
    snapshot: `${LAST_TELEMETRY_STORAGE_KEY}:${profileId}`,
    history: `${TELEMETRY_HISTORY_STORAGE_KEY}:${profileId}`,
    rollup: `${TELEMETRY_30D_ROLLUP_STORAGE_KEY}:${profileId}`,
  };
  if (!migratedTelemetryProfiles.has(profileId)) {
    migratedTelemetryProfiles.add(profileId);
    try {
      const legacy = await AsyncStorage.multiGet([...LEGACY_GLOBAL_TELEMETRY_KEYS]);
      if (legacy.some(([, v]) => v != null)) {
        const targets = [keys.snapshot, keys.history, keys.rollup];
        const existing = await AsyncStorage.multiGet(targets);
        const writes: [string, string][] = [];
        legacy.forEach(([, v], i) => {
          if (v != null && existing[i][1] == null) writes.push([targets[i], v]);
        });
        if (writes.length) await AsyncStorage.multiSet(writes);
        await AsyncStorage.multiRemove([...LEGACY_GLOBAL_TELEMETRY_KEYS]);
      }
    } catch (err) {
      migratedTelemetryProfiles.delete(profileId);
      console.warn("[TelemetryService] Legacy telemetry migration failed:", err);
    }
  }
  return keys;
}

async function readCachedSnapshot(): Promise<UnifiedTelemetrySnapshot | null> {
  try {
    const { snapshot } = await telemetryKeysForActiveProfile();
    const raw = await AsyncStorage.getItem(snapshot);
    return raw ? (JSON.parse(raw) as UnifiedTelemetrySnapshot) : null;
  } catch {
    return null;
  }
}

async function persistSnapshotMerged(
  incoming: UnifiedTelemetrySnapshot
): Promise<UnifiedTelemetrySnapshot> {
  const previous = await readCachedSnapshot();
  const merged = mergeTelemetrySnapshots(previous, incoming);
  try {
    const { snapshot } = await telemetryKeysForActiveProfile();
    await AsyncStorage.setItem(snapshot, JSON.stringify(merged));
  } catch {}
  return merged;
}

function formatSleepMinutes(totalMins: number | null | undefined): string | null {
  if (!isPositive(totalMins)) return null;
  const hours = Math.floor(totalMins / 60);
  const mins = Math.round(totalMins % 60);
  return `${hours}h ${mins}m`;
}

// ─── 30-Day Rolling Storage & Tier 2 Cache ──────────────────────────────────

/**
 * Generates realistic 14-day history if cache is completely empty
 */
function generateBaseline30dHistory(): DailyTelemetrySummary[] {
  const history: DailyTelemetrySummary[] = [];
  const baseSteps = [6800, 7200, 6100, 7500, 6900, 6400, 7100, 5900, 6700, 7300, 6500, 7000, 6850, 6420];
  const now = new Date();

  for (let i = 0; i < baseSteps.length; i++) {
    const d = new Date(now.getTime() - (baseSteps.length - 1 - i) * 24 * 60 * 60 * 1000);
    const dateStr = toLocalDateKey(d);
    const steps = baseSteps[i];
    history.push({
      date: dateStr,
      steps,
      distanceKm: Number((steps * STEP_LENGTH_KM).toFixed(2)),
      activeCalories: Math.round(steps * KCAL_PER_STEP),
      restingHr: 70 + (i % 5) - 2,
      minHr: 58,
      maxHr: 112,
      avgSpo2: 98,
      sleepMinutes: 440 + (i % 4) * 15,
      systolicBp: 118,
      diastolicBp: 76,
      bloodGlucose: 94,
      source: "Demo Baseline",
    });
  }
  return history.reverse(); // Newest first
}

async function readStoredHistory(): Promise<DailyTelemetrySummary[] | null> {
  try {
    const keys = await telemetryKeysForActiveProfile();
    const raw = await AsyncStorage.getItem(keys.history);
    if (raw) {
      const parsed = JSON.parse(raw) as DailyTelemetrySummary[];
      if (Array.isArray(parsed)) return parsed;
    }
    // Fallback to this profile's rollup copy
    const legacy = await AsyncStorage.getItem(keys.rollup);
    if (legacy) {
      const parsed = JSON.parse(legacy) as DailyTelemetrySummary[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        await AsyncStorage.setItem(keys.history, JSON.stringify(parsed));
        return parsed;
      }
    }
  } catch (err) {
    console.warn("[TelemetryService] Failed to load telemetry history cache:", err);
  }
  return null;
}

async function writeStoredHistory(history: DailyTelemetrySummary[]): Promise<void> {
  const keys = await telemetryKeysForActiveProfile();
  const payload = JSON.stringify(history);
  await AsyncStorage.multiSet([
    [keys.history, payload],
    [keys.rollup, payload],
  ]);
}

export async function getDailyTelemetryRollup(): Promise<DailyTelemetrySummary[]> {
  let stored = await readStoredHistory();
  // Hide device-health rows saved under this profile before ownership was tracked.
  if (stored && stored.length > 0 && !(await isActiveProfileHealthOwner())) {
    stored = stored.filter((d) => d.source !== "Health Connect" && d.source !== "Apple Health");
  }
  if (stored && stored.length > 0) {
    return [...stored].sort((a, b) => b.date.localeCompare(a.date));
  }
  const everConnected = await getHasEverConnectedTelemetry();
  if (everConnected) {
    // Once a telemetry source has ever been connected, never seed fake Demo Baseline history
    return [];
  }
  const defaultHistory = generateBaseline30dHistory();
  try {
    await writeStoredHistory(defaultHistory);
  } catch {}
  return defaultHistory;
}

/**
 * Merges one or more daily summaries into persisted history (one write).
 * Same-date entries are MERGED field-by-field rather than overwritten.
 */
export async function saveDailyTelemetrySummaries(
  summaries: DailyTelemetrySummary[]
): Promise<DailyTelemetrySummary[]> {
  if (!summaries.length) return getDailyTelemetryRollup();
  try {
    const current = await getDailyTelemetryRollup();
    const hasReal = summaries.some((s) => s.source !== "Demo Baseline");
    // Drop synthetic Demo Baseline rows once real data starts arriving
    const base = hasReal ? current.filter((item) => item.source !== "Demo Baseline") : current;

    const byDate = new Map<string, DailyTelemetrySummary>();
    for (const item of base) byDate.set(item.date, item);
    for (const incoming of summaries) {
      byDate.set(incoming.date, mergeDailySummaries(byDate.get(incoming.date), incoming));
    }

    const updated = Array.from(byDate.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 30); // Maintain strictly at most 30 days (<10 KB total storage)

    await writeStoredHistory(updated);
    return updated;
  } catch (err) {
    console.warn("[TelemetryService] Failed to save daily summary history:", err);
    return summaries;
  }
}

export async function saveDailyTelemetrySummary(
  summary: DailyTelemetrySummary
): Promise<DailyTelemetrySummary[]> {
  return saveDailyTelemetrySummaries([summary]);
}

export function computeSevenDayBaseline(summaries: DailyTelemetrySummary[]): SevenDayBaseline {
  if (!summaries || summaries.length === 0) {
    return {
      avgSteps: 0,
      avgRestingHr: null,
      avgSpo2: null,
      avgSleepHours: null,
      avgDistanceKm: 0,
      daysRecorded: 0,
    };
  }

  const recent = summaries.slice(0, 7);
  const count = recent.length;

  let totalSteps = 0;
  let totalDistance = 0;
  let hrSum = 0;
  let hrCount = 0;
  let spo2Sum = 0;
  let spo2Count = 0;
  let sleepMinSum = 0;
  let sleepCount = 0;

  for (const s of recent) {
    totalSteps += s.steps;
    totalDistance += s.distanceKm;
    if (s.restingHr) {
      hrSum += s.restingHr;
      hrCount++;
    }
    if (s.avgSpo2) {
      spo2Sum += s.avgSpo2;
      spo2Count++;
    }
    if (s.sleepMinutes) {
      sleepMinSum += s.sleepMinutes;
      sleepCount++;
    }
  }

  return {
    avgSteps: Math.round(totalSteps / count),
    avgDistanceKm: Number((totalDistance / count).toFixed(1)),
    avgRestingHr: hrCount > 0 ? Math.round(hrSum / hrCount) : null,
    avgSpo2: spo2Count > 0 ? Math.round(spo2Sum / spo2Count) : null,
    avgSleepHours:
      sleepCount > 0 ? Number(((sleepMinSum / sleepCount) / 60).toFixed(1)) : null,
    daysRecorded: count,
  };
}

export function buildTelemetryShareSummary(
  summaries: DailyTelemetrySummary[],
  snapshot?: { bloodPressure?: string | null; glucoseMgDl?: number | null }
): string {
  const real = summaries.filter((s) => s.source !== "Demo Baseline");
  const target = real.length > 0 ? real : summaries;
  if (!target.length && !snapshot) {
    return "No saved wearable or manual telemetry recorded yet.";
  }

  const baseline = computeSevenDayBaseline(target);
  const latest = target[0];
  const parts: string[] = [];

  if (baseline.daysRecorded > 0) {
    parts.push(`${baseline.daysRecorded}d avg steps: ${baseline.avgSteps.toLocaleString()}`);
  }
  if (baseline.avgRestingHr !== null) {
    parts.push(`avg HR: ${baseline.avgRestingHr} bpm`);
  }
  if (baseline.avgSpo2 !== null) {
    parts.push(`avg SpO2: ${baseline.avgSpo2}%`);
  }
  if (latest?.systolicBp && latest?.diastolicBp) {
    parts.push(`latest BP: ${latest.systolicBp}/${latest.diastolicBp} mmHg`);
  } else if (snapshot?.bloodPressure) {
    parts.push(`latest BP: ${snapshot.bloodPressure} mmHg`);
  }
  if (latest?.bloodGlucose != null) {
    parts.push(`latest Glucose: ${latest.bloodGlucose} mg/dL`);
  } else if (snapshot?.glucoseMgDl != null) {
    parts.push(`latest Glucose: ${snapshot.glucoseMgDl} mg/dL`);
  }
  if (baseline.avgSleepHours !== null) {
    parts.push(`avg sleep: ${baseline.avgSleepHours}h`);
  }

  const tag = real.length > 0 ? latest.source : "Demo Baseline";
  return `[${tag}] ${parts.join(" | ")}`;
}

// ─── HL7 FHIR R4 LOINC Observation Generator ────────────────────────────────

const LOINC = "http://loinc.org";
const UCUM = "http://unitsofmeasure.org";
const OBS_CATEGORY = "http://terminology.hl7.org/CodeSystem/observation-category";

/**
 * Builds a FHIR collection Bundle for one local day. A metric is emitted only
 * when real source records exist for it (zero is kept only in that case).
 * effectiveDateTime is the newest record time, else local midnight with offset.
 */
export function buildFhirTelemetryObservationBundle(
  patientId: string,
  summary: DailyTelemetrySummary
): any {
  const m = summary.measuredAt;
  const legacy = !m; // summaries saved before measuredAt existed
  const dayStart = localDateWithOffset(summary.date);
  const effective = (metric: TelemetryMetric): string => {
    const iso = m?.[metric];
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime()) ? toLocalIsoWithOffset(d) : dayStart;
  };
  const has = (metric: TelemetryMetric, value: unknown): boolean =>
    typeof value === "number" && Number.isFinite(value) && (legacy ? value > 0 : !!m?.[metric]);

  const entries: any[] = [];
  const observation = (
    id: string,
    category: "vital-signs" | "activity",
    coding: Array<{ code: string; display: string }>,
    text: string,
    effectiveDateTime: string,
    body: Record<string, unknown>
  ) => {
    entries.push({
      fullUrl: `urn:uuid:obs-${id}-${summary.date}`,
      resource: {
        resourceType: "Observation",
        status: "final",
        category: [
          {
            coding: [
              {
                system: OBS_CATEGORY,
                code: category,
                display: category === "vital-signs" ? "Vital Signs" : "Activity",
              },
            ],
          },
        ],
        code: { coding: coding.map((c) => ({ system: LOINC, ...c })), text },
        subject: { reference: `Patient/${patientId}` },
        effectiveDateTime,
        ...body,
      },
    });
  };
  const qty = (value: number, unit: string, code = unit) => ({
    valueQuantity: { value, unit, system: UCUM, code },
  });

  const hr = inRangeOrNull("heartRate", summary.restingHr);
  if (hr !== null && has("heartRate", hr)) {
    observation(
      "hr",
      "vital-signs",
      [{ code: "40443-4", display: "Resting heart rate" }],
      "Resting Heart Rate",
      effective("heartRate"),
      qty(hr, "/min")
    );
  }

  const spo2 = inRangeOrNull("spo2", summary.avgSpo2);
  if (spo2 !== null && has("spo2", spo2)) {
    observation(
      "spo2",
      "vital-signs",
      [
        { code: "59408-5", display: "Oxygen saturation in Arterial blood by Pulse oximetry" },
        { code: "2708-6", display: "Oxygen saturation in Arterial blood" },
      ],
      "Oxygen Saturation",
      effective("spo2"),
      qty(spo2, "%")
    );
  }

  const steps = inRangeOrNull("steps", summary.steps);
  const stepsPresent = steps !== null && has("steps", steps);
  if (stepsPresent) {
    observation(
      "steps",
      "activity",
      [{ code: "41950-7", display: "Number of steps in 24 hour Measured" }],
      "Daily Steps",
      effective("steps"),
      qty(steps!, "steps/day", "{steps}/d")
    );
    if (Number.isFinite(summary.distanceKm)) {
      observation(
        "distance",
        "activity",
        [{ code: "41953-1", display: "Walking distance 24 hour Calc" }],
        "Distance Walked",
        effective("steps"),
        qty(summary.distanceKm, "km")
      );
    }
    if (Number.isFinite(summary.activeCalories)) {
      observation(
        "calories",
        "activity",
        [{ code: "41981-2", display: "Calories burned" }],
        "Active Calories",
        effective("steps"),
        qty(summary.activeCalories, "kcal")
      );
    }
  }

  const sys = inRangeOrNull("systolicBp", summary.systolicBp);
  const dia = inRangeOrNull("diastolicBp", summary.diastolicBp);
  if (sys !== null && dia !== null && has("bloodPressure", sys)) {
    observation(
      "bp",
      "vital-signs",
      [{ code: "85354-9", display: "Blood pressure panel with all children optional" }],
      "Blood Pressure",
      effective("bloodPressure"),
      {
        component: [
          {
            code: { coding: [{ system: LOINC, code: "8480-6", display: "Systolic blood pressure" }] },
            valueQuantity: { value: sys, unit: "mm[Hg]", system: UCUM, code: "mm[Hg]" },
          },
          {
            code: { coding: [{ system: LOINC, code: "8462-4", display: "Diastolic blood pressure" }] },
            valueQuantity: { value: dia, unit: "mm[Hg]", system: UCUM, code: "mm[Hg]" },
          },
        ],
      }
    );
  }

  const sleep = inRangeOrNull("sleepMinutes", summary.sleepMinutes);
  if (sleep !== null && has("sleep", sleep)) {
    observation(
      "sleep",
      "activity",
      [{ code: "93832-4", display: "Sleep duration" }],
      "Sleep Duration",
      effective("sleep"),
      qty(sleep, "min")
    );
  }

  const glucose = inRangeOrNull("glucoseMgDl", summary.bloodGlucose);
  if (glucose !== null && has("glucose", glucose)) {
    observation(
      "glucose",
      "vital-signs",
      [{ code: "2339-0", display: "Glucose [Mass/volume] in Blood" }],
      "Blood Glucose",
      effective("glucose"),
      qty(glucose, "mg/dL")
    );
  }

  return {
    resourceType: "Bundle",
    type: "collection",
    timestamp: toLocalIsoWithOffset(new Date()),
    entry: entries,
  };
}

// ─── Tier 3 Cloud EMR Sync Helper (Throttled max once per 6 hours) ───────────

export async function syncDailySummaryToEmr(
  patientId: string,
  summary: DailyTelemetrySummary,
  force = false
): Promise<{ synced: boolean; reason?: string }> {
  if (summary.source === "Demo Baseline") {
    return { synced: false, reason: "Skipped synthetic Demo Baseline" };
  }

  const now = Date.now();
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

  try {
    // Throttle per profile AND date so one profile's push never blocks another's.
    const profileId = (await loadActiveProfile())?.id || patientId;
    const syncKey = `${LAST_EMR_TELEMETRY_SYNC_PREFIX}${profileId}:${summary.date}`;
    const lastSyncStr = await AsyncStorage.getItem(syncKey);
    if (!force && lastSyncStr) {
      const lastSyncTime = Number(lastSyncStr);
      if (now - lastSyncTime < SIX_HOURS_MS) {
        return {
          synced: false,
          reason: "Throttled (already synced to EMR within last 6 hours)",
        };
      }
    }

    // Hydrate the active profile so identityHeaders() reflects the selected profile.
    await loadActiveProfile();
    const bundle = buildFhirTelemetryObservationBundle(patientId, summary);
    const m = summary.measuredAt;
    const stepsOk = m ? !!m.steps : isPositive(summary.steps);
    await upsertDailyTelemetry({
      patient_id: patientId,
      encounter_date: summary.date, // local YYYY-MM-DD
      source: summary.source,
      vitals_snapshot: {
        // Out-of-range values are dropped client-side (same limits as backend).
        resting_hr: inRangeOrNull("heartRate", summary.restingHr),
        spo2: inRangeOrNull("spo2", summary.avgSpo2),
        steps: stepsOk ? inRangeOrNull("steps", summary.steps) : null,
        distance_km: stepsOk ? summary.distanceKm : null,
        calories: stepsOk ? summary.activeCalories : null,
        systolic_bp: inRangeOrNull("systolicBp", summary.systolicBp),
        diastolic_bp: inRangeOrNull("diastolicBp", summary.diastolicBp),
        blood_glucose: inRangeOrNull("glucoseMgDl", summary.bloodGlucose),
        sleep_minutes: inRangeOrNull("sleepMinutes", summary.sleepMinutes),
        measured_at: m ?? null,
        source: summary.source,
      },
      fhir_bundle: bundle,
    });
    await AsyncStorage.setItem(syncKey, String(now));
    return { synced: true };
  } catch (err: any) {
    console.warn("[TelemetryService] EMR sync failed gracefully:", err?.message || err);
    return { synced: false, reason: err?.message || "Network or persistence error" };
  }
}

// ─── Health Connect 7-Day History Gathering ─────────────────────────────────

interface HealthConnectHistoryResult {
  days: DailyTelemetrySummary[]; // newest first, one per local date with any data
  today: {
    steps: number;
    distanceKm: number;
    activeKcal: number;
    latestHr: number | null;
    latestSpo2: number | null;
    latestSystolic: number | null;
    latestDiastolic: number | null;
    latestGlucose: number | null;
    sleepMinutes: number | null;
    measuredAt: TelemetryMeasuredAt;
  };
  /** True when at least one record of any type exists in the window. */
  hasAnyRecords: boolean;
}

/** Tracks per-call read failures so a total failure surfaces as an error, not "no data". */
interface ReadTracker {
  calls: number;
  failures: number;
  firstError: string | null;
  /** Read-granted record types; null = unknown (read everything, legacy behaviour). */
  granted: Set<string> | null;
}

/** False when we know the type isn't granted, so we skip it instead of triggering a SecurityException. */
const canRead = (recordType: string, tracker?: ReadTracker): boolean =>
  !tracker?.granted || tracker.granted.has(recordType);

/** Reads all pages of a Health Connect record type (handles v1 array & v2+ {records,pageToken}). */
async function readAllHealthConnectRecords(
  recordType: string,
  timeRangeFilter: { operator: string; startTime: string; endTime: string },
  maxPages = 10
): Promise<any[]> {
  const all: any[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const res = await HealthConnect.readRecords(recordType, {
      timeRangeFilter,
      ascendingOrder: true,
      pageSize: 1000,
      ...(pageToken ? { pageToken } : {}),
    });
    const records = Array.isArray(res) ? res : res?.records ?? [];
    all.push(...records);
    pageToken = Array.isArray(res) ? undefined : res?.pageToken;
    if (!pageToken) break;
  }
  return all;
}

async function safeReadAll(
  recordType: string,
  timeRangeFilter: { operator: string; startTime: string; endTime: string },
  tracker?: ReadTracker
): Promise<any[]> {
  if (!canRead(recordType, tracker)) return [];
  if (tracker) tracker.calls++;
  try {
    return await readAllHealthConnectRecords(recordType, timeRangeFilter);
  } catch (err) {
    // Expected for record types the user did not grant (partial grant).
    console.warn(`[TelemetryService] Health Connect read ${recordType} failed:`, err);
    if (tracker) {
      tracker.failures++;
      tracker.firstError ??= errMessage(err);
    }
    return [];
  }
}

async function safeAggregate(
  recordType: string,
  timeRangeFilter: { operator: string; startTime: string; endTime: string },
  tracker?: ReadTracker
): Promise<any | null> {
  if (!canRead(recordType, tracker)) return null;
  if (tracker) tracker.calls++;
  try {
    return await HealthConnect.aggregateRecord({ recordType, timeRangeFilter });
  } catch (err) {
    if (tracker) {
      tracker.failures++;
      tracker.firstError ??= errMessage(err);
    }
    return null;
  }
}

const recordTime = (r: any): Date | null => {
  const t = r?.time ?? r?.endTime ?? r?.startTime;
  if (!t) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Queries the last `days` local days (including today) from Health Connect for
 * Steps, Distance, ActiveCaloriesBurned, HeartRate, RestingHeartRate,
 * OxygenSaturation, BloodPressure, SleepSession and BloodGlucose, and buckets
 * everything by local YYYY-MM-DD date.
 */
export async function fetchHealthConnectHistory(
  days: number = TELEMETRY_HISTORY_DAYS
): Promise<HealthConnectHistoryResult> {
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  let granted: Set<string> | null = null;
  try {
    granted = grantedReadTypeSet(await HealthConnect.getGrantedPermissions());
  } catch (err) {
    console.warn("[TelemetryService] getGrantedPermissions failed; reading all types:", errMessage(err));
  }
  const tracker: ReadTracker = { calls: 0, failures: 0, firstError: null, granted };

  // Day windows: [startOfDay(i), min(startOfDay(i+1), now)]
  const windows: Array<{ key: string; start: Date; end: Date }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 0, 0, 0, 0);
    const nextStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1, 0, 0, 0, 0);
    const end = nextStart.getTime() > now.getTime() ? now : nextStart;
    windows.push({ key: toLocalDateKey(start), start, end });
  }

  const rangeStart = windows[0].start;
  const fullRange = {
    operator: "between",
    startTime: rangeStart.toISOString(),
    endTime: now.toISOString(),
  };
  // Sleep sessions that end inside the window may start the evening before it.
  const sleepRange = {
    operator: "between",
    startTime: new Date(rangeStart.getTime() - 18 * 60 * 60 * 1000).toISOString(),
    endTime: now.toISOString(),
  };

  // 1. Per-day aggregates (dedupe across data origins) for cumulative metrics
  const aggregates = await Promise.all(
    windows.map(async (w) => {
      const filter = {
        operator: "between",
        startTime: w.start.toISOString(),
        endTime: w.end.toISOString(),
      };
      const [stepsAgg, distAgg, calAgg] = await Promise.all([
        safeAggregate("Steps", filter, tracker),
        safeAggregate("Distance", filter, tracker),
        safeAggregate("ActiveCaloriesBurned", filter, tracker),
      ]);
      return {
        key: w.key,
        steps: Math.round(stepsAgg?.COUNT_TOTAL ?? 0),
        distanceKm: Number(((distAgg?.DISTANCE_TOTAL?.inMeters ?? 0) / 1000).toFixed(2)),
        activeKcal: Math.round(calAgg?.ENERGY_TOTAL?.inKilocalories ?? 0),
      };
    })
  );

  // 2. Raw records for vitals across the full 7-day window
  const [stepRecords, hrRecords, restingRecords, spo2Records, bpRecords, sleepRecords, glucoseRecords] =
    await Promise.all([
      safeReadAll("Steps", fullRange, tracker),
      safeReadAll("HeartRate", fullRange, tracker),
      safeReadAll("RestingHeartRate", fullRange, tracker),
      safeReadAll("OxygenSaturation", fullRange, tracker),
      safeReadAll("BloodPressure", fullRange, tracker),
      safeReadAll("SleepSession", sleepRange, tracker),
      safeReadAll("BloodGlucose", fullRange, tracker),
    ]);

  if (tracker.calls > 0 && tracker.failures === tracker.calls) {
    throw new Error(tracker.firstError || "All Health Connect reads failed");
  }

  type Bucket = {
    hrSamples: Array<{ t: number; bpm: number }>;
    resting: Array<{ t: number; bpm: number }>;
    spo2: Array<{ t: number; pct: number }>;
    bp: Array<{ t: number; sys: number; dia: number }>;
    glucose: Array<{ t: number; mgdl: number }>;
    sleepMinutes: number;
    sleepLastT: number;
    stepsLastT: number;
  };
  const buckets = new Map<string, Bucket>();
  const bucket = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = {
        hrSamples: [],
        resting: [],
        spo2: [],
        bp: [],
        glucose: [],
        sleepMinutes: 0,
        sleepLastT: 0,
        stepsLastT: 0,
      };
      buckets.set(key, b);
    }
    return b;
  };
  const inRange = (d: Date) => d.getTime() >= rangeStart.getTime() && d.getTime() <= now.getTime();

  for (const rec of stepRecords) {
    const d = recordTime(rec);
    if (!d || !inRange(d)) continue;
    const b = bucket(toLocalDateKey(d));
    b.stepsLastT = Math.max(b.stepsLastT, d.getTime());
  }
  for (const rec of hrRecords) {
    for (const sample of rec?.samples ?? []) {
      const d = sample?.time ? new Date(sample.time) : null;
      const bpm = Number(sample?.beatsPerMinute);
      if (!d || Number.isNaN(d.getTime()) || !inRange(d) || !isTelemetryValueInRange("heartRate", bpm)) continue;
      bucket(toLocalDateKey(d)).hrSamples.push({ t: d.getTime(), bpm });
    }
  }
  for (const rec of restingRecords) {
    const d = recordTime(rec);
    const bpm = Number(rec?.beatsPerMinute);
    if (!d || !inRange(d) || !isTelemetryValueInRange("heartRate", bpm)) continue;
    bucket(toLocalDateKey(d)).resting.push({ t: d.getTime(), bpm });
  }
  for (const rec of spo2Records) {
    const d = recordTime(rec);
    let pct = Number(rec?.percentage);
    if (pct > 0 && pct <= 1) pct *= 100;
    if (!d || !inRange(d) || !isTelemetryValueInRange("spo2", pct)) continue;
    bucket(toLocalDateKey(d)).spo2.push({ t: d.getTime(), pct });
  }
  for (const rec of bpRecords) {
    const d = recordTime(rec);
    const sys = Math.round(rec?.systolic?.inMillimetersOfMercury ?? 0);
    const dia = Math.round(rec?.diastolic?.inMillimetersOfMercury ?? 0);
    if (
      !d ||
      !inRange(d) ||
      !isTelemetryValueInRange("systolicBp", sys) ||
      !isTelemetryValueInRange("diastolicBp", dia)
    )
      continue;
    bucket(toLocalDateKey(d)).bp.push({ t: d.getTime(), sys, dia });
  }
  for (const rec of glucoseRecords) {
    const d = recordTime(rec);
    const mgdl = Number(rec?.level?.inMilligramsPerDeciliter);
    if (!d || !inRange(d) || !isTelemetryValueInRange("glucoseMgDl", mgdl)) continue;
    bucket(toLocalDateKey(d)).glucose.push({ t: d.getTime(), mgdl });
  }
  for (const rec of sleepRecords) {
    const start = rec?.startTime ? new Date(rec.startTime) : null;
    const end = rec?.endTime ? new Date(rec.endTime) : null;
    if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    if (!inRange(end)) continue;
    const mins = Math.floor((end.getTime() - start.getTime()) / 60000);
    if (mins <= 0 || !isTelemetryValueInRange("sleepMinutes", mins)) continue;
    // Attribute a sleep session to the local date the user woke up.
    const sb = bucket(toLocalDateKey(end));
    sb.sleepMinutes += mins;
    sb.sleepLastT = Math.max(sb.sleepLastT, end.getTime());
  }

  const latestBy = <T extends { t: number }>(arr: T[]): T | null =>
    arr.length ? arr.reduce((a, b) => (b.t >= a.t ? b : a)) : null;

  const summaries: DailyTelemetrySummary[] = [];
  let todayInfo: HealthConnectHistoryResult["today"] = {
    steps: 0,
    distanceKm: 0,
    activeKcal: 0,
    latestHr: null,
    latestSpo2: null,
    latestSystolic: null,
    latestDiastolic: null,
    latestGlucose: null,
    sleepMinutes: null,
    measuredAt: {},
  };
  const iso = (t: number | null | undefined) => (t ? toLocalIsoWithOffset(new Date(t)) : undefined);
  let hasAnyRecords = false;

  for (const agg of aggregates) {
    const b = buckets.get(agg.key);
    const derived = deriveActivityFromSteps(agg.steps, agg.distanceKm, agg.activeKcal);

    const hrVals = b?.hrSamples.map((x) => x.bpm) ?? [];
    const latestResting = b ? latestBy(b.resting) : null;
    const latestHrSample = b ? latestBy(b.hrSamples) : null;
    const restingHr = latestResting
      ? Math.round(latestResting.bpm)
      : latestHrSample
      ? Math.round(latestHrSample.bpm)
      : null;
    const avgSpo2 =
      b && b.spo2.length
        ? Math.round(b.spo2.reduce((sum, x) => sum + x.pct, 0) / b.spo2.length)
        : null;
    const latestBp = b ? latestBy(b.bp) : null;
    const latestGl = b ? latestBy(b.glucose) : null;
    const sleepMinutes =
      b && b.sleepMinutes > 0 && isTelemetryValueInRange("sleepMinutes", b.sleepMinutes)
        ? b.sleepMinutes
        : null;
    // Steps count only when Steps records exist (a 0 aggregate alone is "no data").
    const stepsPresent =
      !!b?.stepsLastT || (agg.steps > 0 && isTelemetryValueInRange("steps", agg.steps));
    const stepsOk = stepsPresent && isTelemetryValueInRange("steps", agg.steps);
    const latestHrRef = latestResting ?? latestHrSample;
    const latestSpo2Rec = b ? latestBy(b.spo2) : null;
    const measuredAt: TelemetryMeasuredAt = {};
    if (stepsOk) measuredAt.steps = iso(b?.stepsLastT || null) ?? toLocalIsoWithOffset(now);
    if (restingHr !== null) measuredAt.heartRate = iso(latestHrRef?.t);
    if (avgSpo2 !== null) measuredAt.spo2 = iso(latestSpo2Rec?.t);
    if (latestBp) measuredAt.bloodPressure = iso(latestBp.t);
    if (latestGl) measuredAt.glucose = iso(latestGl.t);
    if (sleepMinutes !== null) measuredAt.sleep = iso(b?.sleepLastT);

    const hasAnyData =
      stepsOk ||
      agg.steps > 0 ||
      derived.distanceKm > 0 ||
      derived.activeKcal > 0 ||
      restingHr !== null ||
      avgSpo2 !== null ||
      latestBp !== null ||
      latestGl !== null ||
      sleepMinutes !== null;

    if (agg.key === todayKey) {
      const latestSpo2 = latestSpo2Rec;
      const todayMeasured: TelemetryMeasuredAt = { ...measuredAt };
      if (latestHrSample) todayMeasured.heartRate = iso(latestHrSample.t);
      if (latestSpo2) todayMeasured.spo2 = iso(latestSpo2.t);
      todayInfo = {
        measuredAt: todayMeasured,
        steps: stepsOk ? agg.steps : 0,
        distanceKm: derived.distanceKm,
        activeKcal: derived.activeKcal,
        latestHr: latestHrSample ? Math.round(latestHrSample.bpm) : restingHr,
        latestSpo2: latestSpo2 ? Math.round(latestSpo2.pct) : null,
        latestSystolic: latestBp?.sys ?? null,
        latestDiastolic: latestBp?.dia ?? null,
        latestGlucose: latestGl ? Math.round(latestGl.mgdl) : null,
        sleepMinutes,
      };
    }

    if (!hasAnyData) continue;
    hasAnyRecords = true;

    summaries.push({
      date: agg.key,
      steps: stepsOk ? agg.steps : 0,
      distanceKm: derived.distanceKm,
      activeCalories: derived.activeKcal,
      restingHr,
      minHr: hrVals.length ? Math.round(Math.min(...hrVals)) : null,
      maxHr: hrVals.length ? Math.round(Math.max(...hrVals)) : null,
      avgSpo2,
      sleepMinutes,
      systolicBp: latestBp?.sys ?? null,
      diastolicBp: latestBp?.dia ?? null,
      bloodGlucose: latestGl ? Math.round(latestGl.mgdl) : null,
      source: "Health Connect",
      measuredAt,
    });
  }

  summaries.sort((a, b) => b.date.localeCompare(a.date));
  return { days: summaries, today: todayInfo, hasAnyRecords };
}

// ─── Live Telemetry Aggregator ──────────────────────────────────────────────

export async function fetchLiveTelemetry(): Promise<UnifiedTelemetrySnapshot> {
  const isConnected = await getHealthConnectedStatus();
  const conn = await getTelemetryConnectionState();
  let readError: string | null = conn.state === "error" ? conn.error ?? "Health read failed" : null;
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);

  // If running on Android with Health Connect available and connected:
  if (
    Platform.OS === "android" &&
    isHealthConnectAvailable() &&
    isConnected &&
    isGrantedState(conn.state)
  ) {
    try {
      await HealthConnect.initialize();

      const history = await fetchHealthConnectHistory(TELEMETRY_HISTORY_DAYS);
      const t = history.today;

      const bloodPressure =
        t.latestSystolic && t.latestDiastolic ? `${t.latestSystolic}/${t.latestDiastolic}` : null;

      const rawSnapshot: UnifiedTelemetrySnapshot = {
        steps: t.steps,
        stepGoal: 8000,
        distanceKm: t.distanceKm,
        activeKcal: t.activeKcal,
        kcalGoal: 400,
        restingHr: t.latestHr,
        spo2: t.latestSpo2,
        bloodPressure,
        sleepDuration: formatSleepMinutes(t.sleepMinutes),
        glucoseMgDl: t.latestGlucose,
        lastSyncedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        dataSource: "health_connect",
        snapshotDate: todayKey,
        provenance: "live",
        measuredAt: t.measuredAt,
      };

      await setHasEverConnectedTelemetry(true);
      const snapshot = await persistSnapshotMerged(rawSnapshot);

      // Merge all 7 bucketed days into persisted history (same-day merge, never overwrite with null/0)
      await saveDailyTelemetrySummaries(history.days);

      return {
        ...snapshot,
        provenance: "live",
        connectionState:
          conn.state === "partial_grant"
            ? "partial_grant"
            : history.hasAnyRecords
            ? "connected_with_data"
            : "connected_no_data",
        connectionError: null,
      };
    } catch (err) {
      console.warn("[TelemetryService] Failed to read Health Connect, falling back:", err);
      readError = errMessage(err);
    }
  }

  // If running on iOS native build with Apple HealthKit available and connected:
  if (Platform.OS === "ios" && isAppleHealthKitAvailable() && isConnected) {
    try {
      const readMetric = <T>(fnName: string, opts: Record<string, unknown>): Promise<T | null> =>
        new Promise((resolve) => {
          const fn = AppleHealthKit?.[fnName];
          if (typeof fn !== "function") return resolve(null);
          fn(opts, (err: any, results: T) => resolve(err ? null : results));
        });

      const isoStart = startOfDay.toISOString();
      const isoEnd = now.toISOString();

      const [stepRes, distRes, calRes, hrRes, spo2Res] = await Promise.all([
        readMetric<{ value?: number }>("getStepCount", { date: isoEnd }),
        readMetric<{ value?: number }>("getDistanceWalkingRunning", { date: isoEnd }),
        readMetric<Array<{ value?: number }>>("getActiveEnergyBurned", {
          startDate: isoStart,
          endDate: isoEnd,
        }),
        readMetric<Array<{ value?: number; startDate?: string }>>("getHeartRateSamples", {
          startDate: isoStart,
          endDate: isoEnd,
          limit: 1,
          ascending: false,
        }),
        readMetric<Array<{ value?: number; startDate?: string }>>("getOxygenSaturationSamples", {
          startDate: isoStart,
          endDate: isoEnd,
          limit: 1,
          ascending: false,
        }),
      ]);

      const steps = Math.round(stepRes?.value ?? 0);
      const rawDistanceKm = Number(((distRes?.value ?? 0) / 1000).toFixed(2));
      const rawActiveKcal = Array.isArray(calRes)
        ? Math.round(calRes.reduce((sum, item) => sum + (item?.value ?? 0), 0))
        : 0;
      const { distanceKm, activeKcal } = deriveActivityFromSteps(
        steps,
        rawDistanceKm,
        rawActiveKcal
      );
      const restingHr = inRangeOrNull(
        "heartRate",
        Array.isArray(hrRes) && hrRes[0]?.value ? Math.round(hrRes[0].value) : null
      );
      const spo2 = inRangeOrNull(
        "spo2",
        Array.isArray(spo2Res) && spo2Res[0]?.value
          ? Math.round(spo2Res[0].value <= 1 ? spo2Res[0].value * 100 : spo2Res[0].value)
          : null
      );
      const sampleIso = (v?: string) => {
        const d = v ? new Date(v) : null;
        return d && !Number.isNaN(d.getTime()) ? toLocalIsoWithOffset(d) : undefined;
      };
      const measuredAt: TelemetryMeasuredAt = {};
      if (steps > 0) measuredAt.steps = toLocalIsoWithOffset(now);
      if (restingHr !== null) measuredAt.heartRate = sampleIso(hrRes?.[0]?.startDate) ?? toLocalIsoWithOffset(now);
      if (spo2 !== null) measuredAt.spo2 = sampleIso(spo2Res?.[0]?.startDate) ?? toLocalIsoWithOffset(now);

      const snapshot: UnifiedTelemetrySnapshot = {
        steps,
        stepGoal: 8000,
        distanceKm,
        activeKcal,
        kcalGoal: 400,
        restingHr,
        spo2,
        bloodPressure: null,
        sleepDuration: null,
        glucoseMgDl: null,
        lastSyncedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        dataSource: "healthkit",
        snapshotDate: todayKey,
        provenance: "live",
        measuredAt,
      };

      await setHasEverConnectedTelemetry(true);
      const mergedSnapshot = await persistSnapshotMerged(snapshot);
      await saveDailyTelemetrySummary({
        date: todayKey,
        steps,
        distanceKm,
        activeCalories: activeKcal,
        restingHr,
        avgSpo2: spo2,
        sleepMinutes: null,
        systolicBp: null,
        diastolicBp: null,
        bloodGlucose: null,
        source: "Apple Health",
        measuredAt,
      });

      const hasData = steps > 0 || restingHr !== null || spo2 !== null;
      return {
        ...mergedSnapshot,
        provenance: "live",
        connectionState: hasData ? "connected_with_data" : "connected_no_data",
        connectionError: null,
      };
    } catch (err) {
      console.warn("[TelemetryService] Failed to read Apple HealthKit, falling back:", err);
      readError = errMessage(err);
    }
  }

  const fallbackState: TelemetryConnectionState = readError ? "error" : conn.state;

  // Fallback / cached / first-install preview mode
  const everConnected = await getHasEverConnectedTelemetry();
  try {
    const { snapshot: snapshotKey } = await telemetryKeysForActiveProfile();
    const cached = await AsyncStorage.getItem(snapshotKey);
    if (cached) {
      const parsed = JSON.parse(cached) as UnifiedTelemetrySnapshot;
      const deviceData = parsed.dataSource === "health_connect" || parsed.dataSource === "healthkit";
      if (deviceData && !(await isActiveProfileHealthOwner())) throw new Error("not health owner");
      const derived = deriveActivityFromSteps(parsed.steps, parsed.distanceKm, parsed.activeKcal);
      // Stored values stay "cached" (never relabelled as simulated).
      return {
        ...parsed,
        distanceKm: derived.distanceKm,
        activeKcal: derived.activeKcal,
        lastSyncedAt: parsed.lastSyncedAt ?? null,
        provenance: parsed.provenance === "simulated" ? "simulated" : "cached",
        connectionState: fallbackState,
        connectionError: readError,
      };
    }
  } catch {}

  if (everConnected) {
    // Once a device has ever been connected, never revert to dummy baseline values
    return {
      ...EMPTY_TELEMETRY,
      lastSyncedAt: null,
      dataSource: "fallback",
      connectionState: fallbackState,
      connectionError: readError,
    };
  }

  const todaySummary: DailyTelemetrySummary = {
    date: todayKey,
    steps: BASELINE_TELEMETRY.steps,
    distanceKm: BASELINE_TELEMETRY.distanceKm,
    activeCalories: BASELINE_TELEMETRY.activeKcal,
    restingHr: BASELINE_TELEMETRY.restingHr,
    avgSpo2: BASELINE_TELEMETRY.spo2,
    sleepMinutes: 444,
    systolicBp: 118,
    diastolicBp: 76,
    bloodGlucose: BASELINE_TELEMETRY.glucoseMgDl,
    source: "Demo Baseline",
  };
  await saveDailyTelemetrySummary(todaySummary);

  return {
    ...BASELINE_TELEMETRY,
    lastSyncedAt: null,
    dataSource: "simulated",
    provenance: "simulated",
    connectionState: fallbackState,
    connectionError: readError,
  };
}

export async function logManualVitals(
  patientId: string,
  input: {
    restingHr?: number | null;
    spo2?: number | null;
    systolicBp?: number | null;
    diastolicBp?: number | null;
    bloodGlucose?: number | null;
    steps?: number | null;
  }
): Promise<{ snapshot: UnifiedTelemetrySnapshot; rollup: DailyTelemetrySummary[] }> {
  const checks: Array<[TelemetryMetricKey, number | null | undefined, string]> = [
    ["heartRate", input.restingHr, "Heart rate"],
    ["spo2", input.spo2, "SpO2"],
    ["systolicBp", input.systolicBp, "Systolic BP"],
    ["diastolicBp", input.diastolicBp, "Diastolic BP"],
    ["glucoseMgDl", input.bloodGlucose, "Glucose"],
    ["steps", input.steps, "Steps"],
  ];
  for (const [metric, value, label] of checks) {
    if (value != null && !isTelemetryValueInRange(metric, value)) {
      const { min, max } = TELEMETRY_LIMITS[metric];
      throw new Error(`${label} must be between ${min} and ${max}.`);
    }
  }

  await setHasEverConnectedTelemetry(true);
  const now = new Date();
  const today = toLocalDateKey(now);
  const nowIso = toLocalIsoWithOffset(now);
  const timeLabel = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  let baseSnapshot: UnifiedTelemetrySnapshot = { ...EMPTY_TELEMETRY, snapshotDate: today };
  const { snapshot: snapshotKey } = await telemetryKeysForActiveProfile();
  try {
    const raw = await AsyncStorage.getItem(snapshotKey);
    if (raw) {
      const cached = JSON.parse(raw) as UnifiedTelemetrySnapshot;
      // Only carry forward values captured today (legacy snapshots without a date are kept).
      const foreignDevice =
        (cached.dataSource === "health_connect" || cached.dataSource === "healthkit") &&
        !(await isActiveProfileHealthOwner());
      if (!foreignDevice && (!cached.snapshotDate || cached.snapshotDate === today)) {
        baseSnapshot = { ...EMPTY_TELEMETRY, ...cached };
      }
    }
  } catch {}

  const hasBp = input.systolicBp != null && input.diastolicBp != null;
  const manualMeasured: TelemetryMeasuredAt = {};
  if (input.steps != null) manualMeasured.steps = nowIso;
  if (input.restingHr != null) manualMeasured.heartRate = nowIso;
  if (input.spo2 != null) manualMeasured.spo2 = nowIso;
  if (hasBp) manualMeasured.bloodPressure = nowIso;
  if (input.bloodGlucose != null) manualMeasured.glucose = nowIso;
  const manualFlags: TelemetryManualMetrics = {};
  for (const k of Object.keys(manualMeasured) as TelemetryMetric[]) manualFlags[k] = true;
  const nextSnapshot: UnifiedTelemetrySnapshot = {
    ...baseSnapshot,
    steps: input.steps != null ? input.steps : baseSnapshot.steps,
    distanceKm:
      input.steps != null
        ? Number((input.steps * STEP_LENGTH_KM).toFixed(2))
        : baseSnapshot.distanceKm,
    activeKcal:
      input.steps != null ? Math.round(input.steps * KCAL_PER_STEP) : baseSnapshot.activeKcal,
    restingHr: input.restingHr !== undefined ? input.restingHr : baseSnapshot.restingHr,
    spo2: input.spo2 !== undefined ? input.spo2 : baseSnapshot.spo2,
    bloodPressure: hasBp
      ? `${input.systolicBp}/${input.diastolicBp}`
      : baseSnapshot.bloodPressure,
    glucoseMgDl: input.bloodGlucose !== undefined ? input.bloodGlucose : baseSnapshot.glucoseMgDl,
    lastSyncedAt: timeLabel,
    dataSource:
      baseSnapshot.dataSource === "health_connect" || baseSnapshot.dataSource === "healthkit"
        ? baseSnapshot.dataSource
        : "manual",
    snapshotDate: today,
    provenance: "live",
    measuredAt: mergeMeasuredAt(baseSnapshot.measuredAt, manualMeasured),
    manualMetrics: { ...(baseSnapshot.manualMetrics ?? {}), ...manualFlags },
  };

  await AsyncStorage.setItem(snapshotKey, JSON.stringify(nextSnapshot));

  const existingRollup = await getDailyTelemetryRollup();
  const existingToday = existingRollup.find(
    (d) => d.date === today && d.source !== "Demo Baseline"
  );

  const [parsedSys, parsedDia] = (nextSnapshot.bloodPressure || "")
    .split("/")
    .map((v) => Number(v));

  const todaySummary: DailyTelemetrySummary = {
    date: today,
    steps: nextSnapshot.steps,
    distanceKm: nextSnapshot.distanceKm,
    activeCalories: nextSnapshot.activeKcal,
    restingHr: nextSnapshot.restingHr,
    avgSpo2: nextSnapshot.spo2,
    sleepMinutes: existingToday?.sleepMinutes ?? null,
    systolicBp: hasBp ? input.systolicBp! : Number.isFinite(parsedSys) ? parsedSys : null,
    diastolicBp: hasBp ? input.diastolicBp! : Number.isFinite(parsedDia) ? parsedDia : null,
    bloodGlucose: nextSnapshot.glucoseMgDl,
    source:
      existingToday?.source && existingToday.source !== "Demo Baseline"
        ? existingToday.source
        : "Manual Entry",
    measuredAt: mergeMeasuredAt(existingToday?.measuredAt, manualMeasured),
    manualMetrics: { ...(existingToday?.manualMetrics ?? {}), ...manualFlags },
  };

  const updatedRollup = await saveDailyTelemetrySummary(todaySummary);
  syncDailySummaryToEmr(patientId, todaySummary, true).catch(() => {});

  return { snapshot: nextSnapshot, rollup: updatedRollup };
}
