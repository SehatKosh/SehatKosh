import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { AppState, AppStateStatus } from "react-native";
import {
  DEFAULT_PATIENT_ID,
  getPatientEncounters,
} from "../services/apiClient";
import type { ClinicalEncounter } from "../services/mockRecords";
import {
  buildTelemetryShareSummary,
  computeSevenDayBaseline,
  DailyTelemetrySummary,
  EMPTY_TELEMETRY,
  fetchLiveTelemetry,
  getDailyTelemetryRollup,
  getHasEverConnectedTelemetry,
  getHealthConnectedStatus,
  logManualVitals,
  requestHealthPermissions,
  setHealthConnectedStatus,
  SevenDayBaseline,
  syncDailySummaryToEmr,
} from "../services/telemetryService";

export interface PatientRecord {
  id: string;
  fullName: string;
  greetingName: string;
  initials: string;
  age: number;
  gender: "Male" | "Female" | "Other";
  uhid: string;
  bloodGroup: string;
  allergies: string[];
  chronicConditions: string[];
  activeMedications: Array<{
    name: string;
    dosage: string;
    frequency: string;
    timeOfDay?: string;
  }>;
}

export interface PatientTelemetry {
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
  medicationsTaken: number;
  medicationsTotal: number;
  lastSyncedAt?: string | null;
  dataSource?: "health_connect" | "healthkit" | "simulated" | "fallback";
}

export interface PatientContextType {
  patient: PatientRecord;
  telemetry: PatientTelemetry;
  sevenDayBaseline: SevenDayBaseline;
  dailyRollup: DailyTelemetrySummary[];
  encounters: ClinicalEncounter[];
  isRecordsLoading: boolean;
  recordsError: string | null;
  isHealthConnected: boolean;
  hasEverConnected: boolean;
  isSyncing: boolean;
  telemetryShareSummary: string;
  updateTelemetry: (partial: Partial<PatientTelemetry>) => void;
  connectHealth: () => Promise<boolean>;
  disconnectHealth: () => Promise<void>;
  syncTelemetryNow: () => Promise<void>;
  logManualVitalReading: (input: {
    restingHr?: number | null;
    spo2?: number | null;
    systolicBp?: number | null;
    diastolicBp?: number | null;
    bloodGlucose?: number | null;
    steps?: number | null;
  }) => Promise<void>;
  refreshRecords: () => Promise<void>;
}

export const UNIFIED_PATIENT: PatientRecord = {
  id: DEFAULT_PATIENT_ID,
  fullName: "Muhammad Ahsan",
  greetingName: "Ahsan",
  initials: "MA",
  age: 22,
  gender: "Male",
  uhid: "SK-2026-0553",
  bloodGroup: "O+",
  allergies: ["Penicillin", "Sulfa Drugs"],
  chronicConditions: [
    "Stage 1 Essential Hypertension (ICD-10: I10)",
    "Reactive Airway Component (Mild)",
  ],
  activeMedications: [
    {
      name: "Atenolol",
      dosage: "50mg",
      frequency: "Once daily",
      timeOfDay: "Morning",
    },
    {
      name: "Salbutamol Inhaler",
      dosage: "100mcg",
      frequency: "2 puffs PRN as needed",
      timeOfDay: "PRN",
    },
  ],
};

export const UNIFIED_TELEMETRY: PatientTelemetry = {
  ...EMPTY_TELEMETRY,
  medicationsTaken: 0,
  medicationsTotal: 2,
};

export const DEFAULT_7D_BASELINE: SevenDayBaseline = {
  avgSteps: 0,
  avgRestingHr: null,
  avgSpo2: null,
  avgSleepHours: null,
  avgDistanceKm: 0,
  daysRecorded: 0,
};

const PatientContext = createContext<PatientContextType>({
  patient: UNIFIED_PATIENT,
  telemetry: UNIFIED_TELEMETRY,
  sevenDayBaseline: DEFAULT_7D_BASELINE,
  dailyRollup: [],
  encounters: [],
  isRecordsLoading: false,
  recordsError: null,
  isHealthConnected: false,
  hasEverConnected: false,
  isSyncing: false,
  telemetryShareSummary: "No saved wearable or manual telemetry recorded yet.",
  updateTelemetry: () => {},
  connectHealth: async () => false,
  disconnectHealth: async () => {},
  syncTelemetryNow: async () => {},
  logManualVitalReading: async () => {},
  refreshRecords: async () => {},
});

export function PatientProvider({ children }: { children: React.ReactNode }) {
  const [patient] = useState<PatientRecord>(UNIFIED_PATIENT);
  const [telemetry, setTelemetry] =
    useState<PatientTelemetry>(UNIFIED_TELEMETRY);
  const [sevenDayBaseline, setSevenDayBaseline] =
    useState<SevenDayBaseline>(DEFAULT_7D_BASELINE);
  const [dailyRollup, setDailyRollup] = useState<DailyTelemetrySummary[]>([]);
  const [encounters, setEncounters] = useState<ClinicalEncounter[]>([]);
  const [isRecordsLoading, setIsRecordsLoading] = useState<boolean>(false);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [isHealthConnected, setIsHealthConnected] = useState<boolean>(false);
  const [hasEverConnected, setHasEverConnected] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const refreshRecords = useCallback(async () => {
    setIsRecordsLoading(true);
    setRecordsError(null);
    try {
      const liveList = await getPatientEncounters(DEFAULT_PATIENT_ID);
      setEncounters(liveList);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to load clinical records from PostgreSQL.";
      setRecordsError(msg);
    } finally {
      setIsRecordsLoading(false);
    }
  }, []);

  const syncTelemetryNow = useCallback(async () => {
    setIsSyncing(true);
    try {
      const snap = await fetchLiveTelemetry();
      setTelemetry((prev) => ({
        ...prev,
        steps: snap.steps,
        stepGoal: snap.stepGoal,
        distanceKm: snap.distanceKm,
        activeKcal: snap.activeKcal,
        kcalGoal: snap.kcalGoal,
        restingHr: snap.restingHr,
        spo2: snap.spo2,
        bloodPressure: snap.bloodPressure,
        sleepDuration: snap.sleepDuration,
        glucoseMgDl: snap.glucoseMgDl,
        lastSyncedAt: snap.lastSyncedAt,
        dataSource: snap.dataSource,
      }));

      // Load 30-day rolling summaries & compute 7-day baseline
      const rollup = await getDailyTelemetryRollup();
      setDailyRollup(rollup);
      const baseline = computeSevenDayBaseline(rollup);
      setSevenDayBaseline(baseline);

      const ever = await getHasEverConnectedTelemetry();
      setHasEverConnected(ever);

      // Throttled background sync to FastAPI EMR backend (never sync Demo Baseline)
      if (rollup.length > 0 && rollup[0].source !== "Demo Baseline") {
        syncDailySummaryToEmr(patient.id, rollup[0]).catch(() => {});
      }
    } catch (err) {
      console.warn("[PatientContext] Failed to sync telemetry:", err);
    } finally {
      setIsSyncing(false);
    }
  }, [patient.id]);

  const connectHealth = async (): Promise<boolean> => {
    setIsSyncing(true);
    try {
      const granted = await requestHealthPermissions();
      setIsHealthConnected(granted);
      if (granted) {
        setHasEverConnected(true);
        await syncTelemetryNow();
      }
      return granted;
    } finally {
      setIsSyncing(false);
    }
  };

  const disconnectHealth = async (): Promise<void> => {
    await setHealthConnectedStatus(false);
    setIsHealthConnected(false);
    await syncTelemetryNow();
  };

  const logManualVitalReading = useCallback(
    async (input: {
      restingHr?: number | null;
      spo2?: number | null;
      systolicBp?: number | null;
      diastolicBp?: number | null;
      bloodGlucose?: number | null;
      steps?: number | null;
    }) => {
      const { snapshot, rollup } = await logManualVitals(patient.id, input);
      setHasEverConnected(true);
      setTelemetry((prev) => ({
        ...prev,
        steps: snapshot.steps,
        distanceKm: snapshot.distanceKm,
        activeKcal: snapshot.activeKcal,
        restingHr: snapshot.restingHr,
        spo2: snapshot.spo2,
        bloodPressure: snapshot.bloodPressure,
        glucoseMgDl: snapshot.glucoseMgDl,
        lastSyncedAt: snapshot.lastSyncedAt,
        dataSource: snapshot.dataSource,
      }));
      setDailyRollup(rollup);
      setSevenDayBaseline(computeSevenDayBaseline(rollup));
    },
    [patient.id]
  );

  const updateTelemetry = (partial: Partial<PatientTelemetry>) => {
    setTelemetry((prev) => ({ ...prev, ...partial }));
  };

  // Initial load
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [connected, ever] = await Promise.all([
        getHealthConnectedStatus(),
        getHasEverConnectedTelemetry(),
      ]);
      if (mounted) {
        setIsHealthConnected(connected);
        setHasEverConnected(ever);
        syncTelemetryNow();
        refreshRecords();
      }
    })();
    return () => {
      mounted = false;
    };
  }, [syncTelemetryNow, refreshRecords]);

  // Foreground Auto-Sync (When returning from Samsung Health or Health Connect)
  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === "active") {
        syncTelemetryNow();
      }
    };

    const sub = AppState.addEventListener("change", handleAppStateChange);
    return () => {
      sub.remove();
    };
  }, [syncTelemetryNow]);

  const telemetryShareSummary = buildTelemetryShareSummary(dailyRollup, telemetry);

  return (
    <PatientContext.Provider
      value={{
        patient,
        telemetry,
        sevenDayBaseline,
        dailyRollup,
        encounters,
        isRecordsLoading,
        recordsError,
        isHealthConnected,
        hasEverConnected,
        isSyncing,
        telemetryShareSummary,
        updateTelemetry,
        connectHealth,
        disconnectHealth,
        syncTelemetryNow,
        logManualVitalReading,
        refreshRecords,
      }}
    >
      {children}
    </PatientContext.Provider>
  );
}

export function usePatient(): PatientContextType {
  return useContext(PatientContext);
}
