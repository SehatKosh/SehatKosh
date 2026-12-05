import { Platform, Linking } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { upsertDailyTelemetry } from "./apiClient";

export const HEALTH_CONNECTED_STORAGE_KEY = "@sehatkosh/health_connected";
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
  dataSource: "health_connect" | "healthkit" | "simulated" | "fallback";
  /** Local YYYY-MM-DD the snapshot values belong to (used for same-day merges). */
  snapshotDate?: string;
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
  } catch {
    return { available: false, needsInstall: false, needsUpdate: false };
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

export async function getHealthConnectedStatus(): Promise<boolean> {
  try {
    const saved = await AsyncStorage.getItem(HEALTH_CONNECTED_STORAGE_KEY);
    return saved === "true";
  } catch {
    return false;
  }
}

export async function setHealthConnectedStatus(connected: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(HEALTH_CONNECTED_STORAGE_KEY, connected ? "true" : "false");
    if (connected) {
      await setHasEverConnectedTelemetry(true);
    }
  } catch {}
}

export async function requestHealthPermissions(): Promise<boolean> {
  if (Platform.OS === "android") {
    if (!isHealthConnectAvailable()) {
      await setHealthConnectedStatus(true);
      return true;
    }
    try {
      const initialized = await HealthConnect.initialize();
      if (!initialized) {
        await setHealthConnectedStatus(false);
        return false;
      }

      const permissions = [
        { accessType: "read", recordType: "Steps" },
        { accessType: "read", recordType: "HeartRate" },
        { accessType: "read", recordType: "RestingHeartRate" },
        { accessType: "read", recordType: "OxygenSaturation" },
        { accessType: "read", recordType: "Distance" },
        { accessType: "read", recordType: "ActiveCaloriesBurned" },
        { accessType: "read", recordType: "SleepSession" },
        { accessType: "read", recordType: "BloodPressure" },
        { accessType: "read", recordType: "BloodGlucose" },
      ];

      const granted = await HealthConnect.requestPermission(permissions);
      const isGranted = Array.isArray(granted) && granted.length > 0;
      await setHealthConnectedStatus(isGranted);
      return isGranted;
    } catch (err) {
      console.warn("[TelemetryService] Permission request failed:", err);
      return false;
    }
  }

  if (Platform.OS === "ios") {
    if (isAppleHealthKitAvailable()) {
      const granted = await new Promise<boolean>((resolve) => {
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
        AppleHealthKit.initHealthKit(options, (err: any) => resolve(!err));
      });
      await setHealthConnectedStatus(granted);
      return granted;
    }
    await setHealthConnectedStatus(true);
    return true;
  }

  return false;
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
  };
}

async function readCachedSnapshot(): Promise<UnifiedTelemetrySnapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_TELEMETRY_STORAGE_KEY);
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
    await AsyncStorage.setItem(LAST_TELEMETRY_STORAGE_KEY, JSON.stringify(merged));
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
    const raw = await AsyncStorage.getItem(TELEMETRY_HISTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DailyTelemetrySummary[];
      if (Array.isArray(parsed)) return parsed;
    }
    // One-time migration from the legacy 30d rollup key
    const legacy = await AsyncStorage.getItem(TELEMETRY_30D_ROLLUP_STORAGE_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as DailyTelemetrySummary[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        await AsyncStorage.setItem(TELEMETRY_HISTORY_STORAGE_KEY, JSON.stringify(parsed));
        return parsed;
      }
    }
  } catch (err) {
    console.warn("[TelemetryService] Failed to load telemetry history cache:", err);
  }
  return null;
}

async function writeStoredHistory(history: DailyTelemetrySummary[]): Promise<void> {
  const payload = JSON.stringify(history);
  await AsyncStorage.setItem(TELEMETRY_HISTORY_STORAGE_KEY, payload);
  // Keep legacy key in sync for any older readers
  await AsyncStorage.setItem(TELEMETRY_30D_ROLLUP_STORAGE_KEY, payload);
}

export async function getDailyTelemetryRollup(): Promise<DailyTelemetrySummary[]> {
  const stored = await readStoredHistory();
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

export function buildFhirTelemetryObservationBundle(
  patientId: string,
  summary: DailyTelemetrySummary
): any {
  const timestamp = `${summary.date}T12:00:00Z`;
  const entries: any[] = [];

  // 1. Resting Heart Rate (LOINC 40443-4 / 8867-4)
  if (summary.restingHr) {
    entries.push({
      fullUrl: `urn:uuid:obs-hr-${summary.date}`,
      resource: {
        resourceType: "Observation",
        status: "final",
        category: [
          {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/observation-category",
                code: "vital-signs",
                display: "Vital Signs",
              },
            ],
          },
        ],
        code: {
          coding: [
            {
              system: "http://loinc.org",
              code: "40443-4",
              display: "Resting heart rate",
            },
          ],
          text: "Resting Heart Rate",
        },
        subject: { reference: `Patient/${patientId}` },
        effectiveDateTime: timestamp,
        valueQuantity: {
          value: summary.restingHr,
          unit: "/min",
          system: "http://unitsofmeasure.org",
          code: "/min",
        },
      },
    });
  }

  // 2. Oxygen Saturation (LOINC 59408-5)
  if (summary.avgSpo2) {
    entries.push({
      fullUrl: `urn:uuid:obs-spo2-${summary.date}`,
      resource: {
        resourceType: "Observation",
        status: "final",
        category: [
          {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/observation-category",
                code: "vital-signs",
                display: "Vital Signs",
              },
            ],
          },
        ],
        code: {
          coding: [
            {
              system: "http://loinc.org",
              code: "59408-5",
              display: "Oxygen saturation in Arterial blood by Pulse oximetry",
            },
          ],
          text: "Blood Oxygen Saturation (SpO2)",
        },
        subject: { reference: `Patient/${patientId}` },
        effectiveDateTime: timestamp,
        valueQuantity: {
          value: summary.avgSpo2,
          unit: "%",
          system: "http://unitsofmeasure.org",
          code: "%",
        },
      },
    });
  }

  // 3. Daily Step Count (LOINC 41950-7)
  entries.push({
    fullUrl: `urn:uuid:obs-steps-${summary.date}`,
    resource: {
      resourceType: "Observation",
      status: "final",
      category: [
        {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/observation-category",
              code: "activity",
              display: "Activity",
            },
          ],
        },
      ],
      code: {
        coding: [
          {
            system: "http://loinc.org",
            code: "41950-7",
            display: "Number of steps in 24 hour Measured",
          },
        ],
        text: "Daily Step Count",
      },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime: timestamp,
      valueQuantity: {
        value: summary.steps,
        unit: "{steps}/d",
        system: "http://unitsofmeasure.org",
        code: "{steps}/d",
      },
    },
  });

  // 4. Step Distance (LOINC 41953-1)
  entries.push({
    fullUrl: `urn:uuid:obs-dist-${summary.date}`,
    resource: {
      resourceType: "Observation",
      status: "final",
      category: [
        {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/observation-category",
              code: "activity",
              display: "Activity",
            },
          ],
        },
      ],
      code: {
        coding: [
          {
            system: "http://loinc.org",
            code: "41953-1",
            display: "Distance walked or run in 24 hour Measured",
          },
        ],
        text: "Daily Step Distance",
      },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime: timestamp,
      valueQuantity: {
        value: summary.distanceKm,
        unit: "km",
        system: "http://unitsofmeasure.org",
        code: "km",
      },
    },
  });

  // 5. Active Calories Burned (LOINC 41981-2)
  entries.push({
    fullUrl: `urn:uuid:obs-kcal-${summary.date}`,
    resource: {
      resourceType: "Observation",
      status: "final",
      category: [
        {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/observation-category",
              code: "activity",
              display: "Activity",
            },
          ],
        },
      ],
      code: {
        coding: [
          {
            system: "http://loinc.org",
            code: "41981-2",
            display: "Calories burned",
          },
        ],
        text: "Active Energy Burned",
      },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime: timestamp,
      valueQuantity: {
        value: summary.activeCalories,
        unit: "kcal",
        system: "http://unitsofmeasure.org",
        code: "kcal",
      },
    },
  });

  // 6. Blood Pressure Panel (LOINC 85354-9) if present
  if (summary.systolicBp && summary.diastolicBp) {
    entries.push({
      fullUrl: `urn:uuid:obs-bp-${summary.date}`,
      resource: {
        resourceType: "Observation",
        status: "final",
        category: [
          {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/observation-category",
                code: "vital-signs",
                display: "Vital Signs",
              },
            ],
          },
        ],
        code: {
          coding: [
            {
              system: "http://loinc.org",
              code: "85354-9",
              display: "Blood pressure panel with all children optional",
            },
          ],
          text: "Blood Pressure",
        },
        subject: { reference: `Patient/${patientId}` },
        effectiveDateTime: timestamp,
        component: [
          {
            code: {
              coding: [
                {
                  system: "http://loinc.org",
                  code: "8480-6",
                  display: "Systolic blood pressure",
                },
              ],
            },
            valueQuantity: {
              value: summary.systolicBp,
              unit: "mm[Hg]",
              system: "http://unitsofmeasure.org",
              code: "mm[Hg]",
            },
          },
          {
            code: {
              coding: [
                {
                  system: "http://loinc.org",
                  code: "8462-4",
                  display: "Diastolic blood pressure",
                },
              ],
            },
            valueQuantity: {
              value: summary.diastolicBp,
              unit: "mm[Hg]",
              system: "http://unitsofmeasure.org",
              code: "mm[Hg]",
            },
          },
        ],
      },
    });
  }

  return {
    resourceType: "Bundle",
    type: "collection",
    timestamp: new Date().toISOString(),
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

  const syncKey = `${LAST_EMR_TELEMETRY_SYNC_PREFIX}${summary.date}`;
  const now = Date.now();
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

  try {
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

    const bundle = buildFhirTelemetryObservationBundle(patientId, summary);
    await upsertDailyTelemetry({
      patient_id: patientId,
      encounter_date: summary.date,
      source: summary.source,
      vitals_snapshot: {
        resting_hr: summary.restingHr,
        spo2: summary.avgSpo2,
        steps: summary.steps,
        distance_km: summary.distanceKm,
        calories: summary.activeCalories,
        systolic_bp: summary.systolicBp,
        diastolic_bp: summary.diastolicBp,
        blood_glucose: summary.bloodGlucose,
        sleep_minutes: summary.sleepMinutes,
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
  };
}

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
  timeRangeFilter: { operator: string; startTime: string; endTime: string }
): Promise<any[]> {
  try {
    return await readAllHealthConnectRecords(recordType, timeRangeFilter);
  } catch (err) {
    console.warn(`[TelemetryService] Health Connect read ${recordType} failed:`, err);
    return [];
  }
}

async function safeAggregate(
  recordType: string,
  timeRangeFilter: { operator: string; startTime: string; endTime: string }
): Promise<any | null> {
  try {
    return await HealthConnect.aggregateRecord({ recordType, timeRangeFilter });
  } catch {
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
        safeAggregate("Steps", filter),
        safeAggregate("Distance", filter),
        safeAggregate("ActiveCaloriesBurned", filter),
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
  const [hrRecords, restingRecords, spo2Records, bpRecords, sleepRecords, glucoseRecords] =
    await Promise.all([
      safeReadAll("HeartRate", fullRange),
      safeReadAll("RestingHeartRate", fullRange),
      safeReadAll("OxygenSaturation", fullRange),
      safeReadAll("BloodPressure", fullRange),
      safeReadAll("SleepSession", sleepRange),
      safeReadAll("BloodGlucose", fullRange),
    ]);

  type Bucket = {
    hrSamples: Array<{ t: number; bpm: number }>;
    resting: Array<{ t: number; bpm: number }>;
    spo2: Array<{ t: number; pct: number }>;
    bp: Array<{ t: number; sys: number; dia: number }>;
    glucose: Array<{ t: number; mgdl: number }>;
    sleepMinutes: number;
  };
  const buckets = new Map<string, Bucket>();
  const bucket = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = { hrSamples: [], resting: [], spo2: [], bp: [], glucose: [], sleepMinutes: 0 };
      buckets.set(key, b);
    }
    return b;
  };
  const inRange = (d: Date) => d.getTime() >= rangeStart.getTime() && d.getTime() <= now.getTime();

  for (const rec of hrRecords) {
    for (const sample of rec?.samples ?? []) {
      const d = sample?.time ? new Date(sample.time) : null;
      const bpm = Number(sample?.beatsPerMinute);
      if (!d || Number.isNaN(d.getTime()) || !inRange(d) || !isPositive(bpm)) continue;
      bucket(toLocalDateKey(d)).hrSamples.push({ t: d.getTime(), bpm });
    }
  }
  for (const rec of restingRecords) {
    const d = recordTime(rec);
    const bpm = Number(rec?.beatsPerMinute);
    if (!d || !inRange(d) || !isPositive(bpm)) continue;
    bucket(toLocalDateKey(d)).resting.push({ t: d.getTime(), bpm });
  }
  for (const rec of spo2Records) {
    const d = recordTime(rec);
    let pct = Number(rec?.percentage);
    if (pct > 0 && pct <= 1) pct *= 100;
    if (!d || !inRange(d) || !isPositive(pct)) continue;
    bucket(toLocalDateKey(d)).spo2.push({ t: d.getTime(), pct });
  }
  for (const rec of bpRecords) {
    const d = recordTime(rec);
    const sys = Math.round(rec?.systolic?.inMillimetersOfMercury ?? 0);
    const dia = Math.round(rec?.diastolic?.inMillimetersOfMercury ?? 0);
    if (!d || !inRange(d) || sys <= 0 || dia <= 0) continue;
    bucket(toLocalDateKey(d)).bp.push({ t: d.getTime(), sys, dia });
  }
  for (const rec of glucoseRecords) {
    const d = recordTime(rec);
    const mgdl = Number(rec?.level?.inMilligramsPerDeciliter);
    if (!d || !inRange(d) || !isPositive(mgdl)) continue;
    bucket(toLocalDateKey(d)).glucose.push({ t: d.getTime(), mgdl });
  }
  for (const rec of sleepRecords) {
    const start = rec?.startTime ? new Date(rec.startTime) : null;
    const end = rec?.endTime ? new Date(rec.endTime) : null;
    if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
    if (!inRange(end)) continue;
    const mins = Math.floor((end.getTime() - start.getTime()) / 60000);
    if (mins <= 0) continue;
    // Attribute a sleep session to the local date the user woke up.
    bucket(toLocalDateKey(end)).sleepMinutes += mins;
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
  };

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
    const sleepMinutes = b && b.sleepMinutes > 0 ? b.sleepMinutes : null;

    const hasAnyData =
      agg.steps > 0 ||
      derived.distanceKm > 0 ||
      derived.activeKcal > 0 ||
      restingHr !== null ||
      avgSpo2 !== null ||
      latestBp !== null ||
      latestGl !== null ||
      sleepMinutes !== null;

    if (agg.key === todayKey) {
      const latestSpo2 = b ? latestBy(b.spo2) : null;
      todayInfo = {
        steps: agg.steps,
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

    summaries.push({
      date: agg.key,
      steps: agg.steps,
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
    });
  }

  summaries.sort((a, b) => b.date.localeCompare(a.date));
  return { days: summaries, today: todayInfo };
}

// ─── Live Telemetry Aggregator ──────────────────────────────────────────────

export async function fetchLiveTelemetry(): Promise<UnifiedTelemetrySnapshot> {
  const isConnected = await getHealthConnectedStatus();
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);

  // If running on Android with Health Connect available and connected:
  if (Platform.OS === "android" && isHealthConnectAvailable() && isConnected) {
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
      };

      await setHasEverConnectedTelemetry(true);
      const snapshot = await persistSnapshotMerged(rawSnapshot);

      // Merge all 7 bucketed days into persisted history (same-day merge, never overwrite with null/0)
      await saveDailyTelemetrySummaries(history.days);

      return snapshot;
    } catch (err) {
      console.warn("[TelemetryService] Failed to read Health Connect, falling back:", err);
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
        readMetric<Array<{ value?: number }>>("getHeartRateSamples", {
          startDate: isoStart,
          endDate: isoEnd,
          limit: 1,
          ascending: false,
        }),
        readMetric<Array<{ value?: number }>>("getOxygenSaturationSamples", {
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
      const restingHr =
        Array.isArray(hrRes) && hrRes[0]?.value ? Math.round(hrRes[0].value) : null;
      const spo2 =
        Array.isArray(spo2Res) && spo2Res[0]?.value
          ? Math.round(spo2Res[0].value <= 1 ? spo2Res[0].value * 100 : spo2Res[0].value)
          : null;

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
      });

      return mergedSnapshot;
    } catch (err) {
      console.warn("[TelemetryService] Failed to read Apple HealthKit, falling back:", err);
    }
  }

  // Fallback / cached / first-install preview mode
  const everConnected = await getHasEverConnectedTelemetry();
  try {
    const cached = await AsyncStorage.getItem(LAST_TELEMETRY_STORAGE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached) as UnifiedTelemetrySnapshot;
      const derived = deriveActivityFromSteps(parsed.steps, parsed.distanceKm, parsed.activeKcal);
      return {
        ...parsed,
        distanceKm: derived.distanceKm,
        activeKcal: derived.activeKcal,
        lastSyncedAt: parsed.lastSyncedAt || "Cached",
        dataSource: isConnected ? "simulated" : "fallback",
      };
    }
  } catch {}

  if (everConnected) {
    // Once a device has ever been connected, never revert to dummy baseline values
    return {
      ...EMPTY_TELEMETRY,
      lastSyncedAt: null,
      dataSource: "fallback",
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
    lastSyncedAt: isConnected ? "Just now" : null,
    dataSource: isConnected ? "simulated" : "fallback",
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
  await setHasEverConnectedTelemetry(true);
  const now = new Date();
  const today = toLocalDateKey(now);
  const timeLabel = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  let baseSnapshot: UnifiedTelemetrySnapshot = { ...EMPTY_TELEMETRY, snapshotDate: today };
  try {
    const raw = await AsyncStorage.getItem(LAST_TELEMETRY_STORAGE_KEY);
    if (raw) {
      const cached = JSON.parse(raw) as UnifiedTelemetrySnapshot;
      // Only carry forward values captured today (legacy snapshots without a date are kept).
      if (!cached.snapshotDate || cached.snapshotDate === today) {
        baseSnapshot = { ...EMPTY_TELEMETRY, ...cached };
      }
    }
  } catch {}

  const hasBp = input.systolicBp != null && input.diastolicBp != null;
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
    dataSource: baseSnapshot.dataSource === "health_connect" ? "health_connect" : "simulated",
    snapshotDate: today,
  };

  await AsyncStorage.setItem(LAST_TELEMETRY_STORAGE_KEY, JSON.stringify(nextSnapshot));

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
  };

  const updatedRollup = await saveDailyTelemetrySummary(todaySummary);
  syncDailySummaryToEmr(patientId, todaySummary, true).catch(() => {});

  return { snapshot: nextSnapshot, rollup: updatedRollup };
}
