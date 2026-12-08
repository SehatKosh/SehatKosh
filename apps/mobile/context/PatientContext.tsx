import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, AppStateStatus } from "react-native";
import {
  CreateEncounterPayload,
  getPatientEncounters,
  getProfileDetail,
  isOfflineError,
  mapEncounterToClinicalEncounter,
  EncounterResponse,
} from "../services/apiClient";
import { registerLiveEncounters } from "../services/mockRecords";
import {
  ActiveProfile,
  clearActiveProfile,
  FALLBACK_PROFILE_ID,
  loadActiveProfile,
  setActiveProfile,
} from "../services/session";
import {
  addLocalRecord,
  getLocalRecords,
  LocalRecord,
  mergeServerRecords,
  onLocalRecordsChanged,
  PendingAttachment,
  setDoctorShared as storeSetDoctorShared,
  setRecordShared as storeSetRecordShared,
} from "../services/localRecords";
import {
  processRecordSyncQueue,
  startRecordSyncListener,
} from "../services/recordSyncQueue";
import { migrateLocalStorage } from "../services/storageMigrator";
import {
  allergiesFromNames,
  loadProfileHealth,
  saveProfileHealth,
  type StoredAllergy,
  type StoredProfileHealth,
} from "../services/profileHealthStore";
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
  requestHealthPermissionsDetailed,
  isGrantedState,
  type TelemetryConnectionState,
  type TelemetryMeasuredAt,
  type TelemetryManualMetrics,
  type TelemetryProvenance,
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
  /** Detailed allergy rows (reaction/severity) persisted per profile. */
  allergyDetails: StoredAllergy[];
  weightKg: number | null;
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
  dataSource?: "health_connect" | "healthkit" | "manual" | "simulated" | "fallback";
  provenance?: TelemetryProvenance;
  measuredAt?: TelemetryMeasuredAt;
  manualMetrics?: TelemetryManualMetrics;
  connectionState?: TelemetryConnectionState;
  connectionError?: string | null;
}

export type BackendStatus = "unknown" | "online" | "offline" | "error";

export interface PatientContextType {
  /** Selected login profile (null → show profile picker). */
  profile: ActiveProfile | null;
  isProfileHydrated: boolean;
  selectProfile: (p: ActiveProfile) => Promise<void>;
  /** Clears the active profile only; local records are kept on the phone. */
  logout: () => Promise<void>;
  backendStatus: BackendStatus;
  lastServerSyncAt: string | null;
  saveRecordLocally: (
    payload: CreateEncounterPayload,
    options?: { attachment?: PendingAttachment | null; share?: boolean }
  ) => Promise<LocalRecord>;
  setRecordShared: (id: string, shared: boolean) => Promise<void>;
  setDoctorShared: (doctor: string, shared: boolean) => Promise<void>;
  syncSharedRecordsNow: () => Promise<void>;
  patient: PatientRecord;
  telemetry: PatientTelemetry;
  sevenDayBaseline: SevenDayBaseline;
  dailyRollup: DailyTelemetrySummary[];
  encounters: LocalRecord[];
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
  /** Persist personal health details for the active profile (survives restart). */
  updateProfileHealth: (partial: StoredProfileHealth) => Promise<void>;
}

export const UNIFIED_PATIENT: PatientRecord = {
  id: FALLBACK_PROFILE_ID,
  fullName: "Muhammad Ahsan",
  greetingName: "Ahsan",
  initials: "MA",
  age: 22,
  gender: "Male",
  uhid: "SK-2026-0553",
  bloodGroup: "O+",
  allergies: ["Penicillin", "Sulfa Drugs"],
  allergyDetails: [
    { id: "a1", allergen: "Penicillin", reaction: "Severe reaction", severity: "Severe" },
    { id: "a2", allergen: "Sulfa Drugs", reaction: "Skin rash", severity: "Moderate" },
  ],
  weightKg: null,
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

function initialsOf(name: string): string {
  const parts = name.replace(/^dr\.?\s+/i, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "SK";
}

function patientFromProfile(p: ActiveProfile | null): PatientRecord {
  if (!p) return UNIFIED_PATIENT;
  if (p.id === UNIFIED_PATIENT.id) return UNIFIED_PATIENT;
  return {
    ...UNIFIED_PATIENT,
    id: p.id,
    fullName: p.display_name,
    greetingName: p.display_name.replace(/^dr\.?\s+/i, "").split(/\s+/)[0] || p.display_name,
    initials: initialsOf(p.display_name),
    uhid: "—",
    bloodGroup: "—",
    allergies: [],
    allergyDetails: [],
    weightKg: null,
    chronicConditions: [],
    activeMedications: [],
  };
}

/** Overlay persisted per-profile health details onto a patient record. */
function applyStoredHealth(base: PatientRecord, h: StoredProfileHealth): PatientRecord {
  const d = h.demographics ?? {};
  const allergyDetails = h.allergies ?? base.allergyDetails;
  return {
    ...base,
    age: d.age ?? base.age,
    gender: (d.gender as PatientRecord["gender"]) || base.gender,
    bloodGroup: d.bloodGroup || base.bloodGroup,
    uhid: d.uhid || base.uhid,
    allergyDetails,
    allergies: allergyDetails.map((a) => a.allergen),
    weightKg: h.weightKg !== undefined ? h.weightKg : base.weightKg,
    chronicConditions: h.conditions ?? base.chronicConditions,
    activeMedications: h.medications ?? base.activeMedications,
  };
}

const PatientContext = createContext<PatientContextType>({
  profile: null,
  isProfileHydrated: false,
  selectProfile: async () => {},
  logout: async () => {},
  backendStatus: "unknown",
  lastServerSyncAt: null,
  saveRecordLocally: async () => {
    throw new Error("PatientProvider missing");
  },
  setRecordShared: async () => {},
  setDoctorShared: async () => {},
  syncSharedRecordsNow: async () => {},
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
  updateProfileHealth: async () => {},
});

export function PatientProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<ActiveProfile | null>(null);
  const [isProfileHydrated, setIsProfileHydrated] = useState(false);
  const [patient, setPatient] = useState<PatientRecord>(UNIFIED_PATIENT);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("unknown");
  const [lastServerSyncAt, setLastServerSyncAt] = useState<string | null>(null);
  const profileRef = useRef<ActiveProfile | null>(null);
  profileRef.current = profile;
  const [telemetry, setTelemetry] =
    useState<PatientTelemetry>(UNIFIED_TELEMETRY);
  const [sevenDayBaseline, setSevenDayBaseline] =
    useState<SevenDayBaseline>(DEFAULT_7D_BASELINE);
  const [dailyRollup, setDailyRollup] = useState<DailyTelemetrySummary[]>([]);
  const [encounters, setEncounters] = useState<LocalRecord[]>([]);
  const [isRecordsLoading, setIsRecordsLoading] = useState<boolean>(false);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [isHealthConnected, setIsHealthConnected] = useState<boolean>(false);
  const [hasEverConnected, setHasEverConnected] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const activeId = profile?.id ?? null;

  const showLocal = useCallback(async (profileId: string) => {
    const local = await getLocalRecords(profileId);
    if (profileRef.current?.id !== profileId) return; // switched meanwhile
    setEncounters(local);
    registerLiveEncounters(local);
  }, []);

  /** Local-first: render on-device records immediately, then merge server copies when reachable. */
  const refreshRecords = useCallback(async () => {
    const p = profileRef.current;
    if (!p) {
      setEncounters([]);
      return;
    }
    setIsRecordsLoading(true);
    setRecordsError(null);
    try {
      await showLocal(p.id);
      if (p.role !== "patient") {
        setBackendStatus("unknown");
        return; // only patient profiles own encounter lists
      }
      const liveList = await getPatientEncounters(p.id);
      await mergeServerRecords(p.id, liveList);
      setBackendStatus("online");
      setLastServerSyncAt(new Date().toISOString());
      processRecordSyncQueue(p.id).catch(() => {});
    } catch (err: unknown) {
      setBackendStatus(isOfflineError(err) ? "offline" : "error");
      setRecordsError(
        err instanceof Error ? err.message : "Unable to reach the SehatKosh server."
      );
    } finally {
      if (profileRef.current?.id === p.id) await showLocal(p.id);
      setIsRecordsLoading(false);
    }
  }, [showLocal]);

  const selectProfile = useCallback(async (p: ActiveProfile) => {
    await setActiveProfile(p);
    profileRef.current = p;
    setEncounters([]);
    setRecordsError(null);
    setBackendStatus("unknown");
    setLastServerSyncAt(null);
    setPatient(patientFromProfile(p));
    setProfile(p);
  }, []);

  const logout = useCallback(async () => {
    await clearActiveProfile(); // local records intentionally kept
    profileRef.current = null;
    setProfile(null);
    setEncounters([]);
    setPatient(UNIFIED_PATIENT);
    setRecordsError(null);
  }, []);

  const saveRecordLocally = useCallback(
    async (
      payload: CreateEncounterPayload,
      options?: { attachment?: PendingAttachment | null; share?: boolean }
    ): Promise<LocalRecord> => {
      const owner = profileRef.current?.id || FALLBACK_PROFILE_ID;
      const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const preview = mapEncounterToClinicalEncounter({
        ...payload,
        id: localId,
        patient_id: owner,
        created_at: new Date().toISOString(),
      } as unknown as EncounterResponse);
      const share = options?.share === true;
      const record: LocalRecord = {
        ...preview,
        tags: preview.tags.filter((t) => t.label !== "PostgreSQL Sync"),
        attachedDocument: Boolean(options?.attachment),
        profileId: owner,
        syncState: share ? "queued" : "local",
        shared: share,
        serverId: null,
        payload: { ...payload, patient_id: owner },
        attachment: options?.attachment ?? null,
        lastError: null,
        updatedAt: new Date().toISOString(),
      };
      await addLocalRecord(record);
      if (share) {
        processRecordSyncQueue(owner)
          .then((r) => {
            if (r.offline) setBackendStatus("offline");
            else if (r.synced > 0) setBackendStatus("online");
          })
          .catch(() => {});
      }
      return record;
    },
    []
  );

  const syncSharedRecordsNow = useCallback(async () => {
    const id = profileRef.current?.id;
    if (!id) return;
    const r = await processRecordSyncQueue(id);
    if (r.offline) setBackendStatus("offline");
    else if (r.synced > 0) setBackendStatus("online");
  }, []);

  const setRecordShared = useCallback(
    async (id: string, shared: boolean) => {
      const owner = profileRef.current?.id;
      if (!owner) return;
      await storeSetRecordShared(owner, id, shared);
      if (shared) syncSharedRecordsNow().catch(() => {});
    },
    [syncSharedRecordsNow]
  );

  const setDoctorShared = useCallback(
    async (doctor: string, shared: boolean) => {
      const owner = profileRef.current?.id;
      if (!owner) return;
      await storeSetDoctorShared(owner, doctor, shared);
      if (shared) syncSharedRecordsNow().catch(() => {});
    },
    [syncSharedRecordsNow]
  );

  // Hydrate saved profile after storage migrations.
  useEffect(() => {
    let mounted = true;
    (async () => {
      await migrateLocalStorage().catch(() => undefined);
      const saved = await loadActiveProfile();
      if (!mounted) return;
      profileRef.current = saved;
      setProfile(saved);
      setPatient(patientFromProfile(saved));
      setIsProfileHydrated(true);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Per-profile: load records, enrich patient details, start shared-record sync.
  useEffect(() => {
    if (!activeId) return;
    refreshRecords();
    let cancelled = false;
    (async () => {
      const stored = await loadProfileHealth(activeId);
      if (cancelled || profileRef.current?.id !== activeId) return;
      setPatient((prev) => applyStoredHealth(prev, stored));
      try {
        const d = await getProfileDetail(activeId);
        if (cancelled || profileRef.current?.id !== activeId) return;
        const demographics = {
          age: d.age ?? undefined,
          gender: d.gender || undefined,
          bloodGroup: d.blood_group || undefined,
          uhid: d.mrn || undefined,
        };
        // Server demographics win; locally edited allergies win over server names.
        const patch: StoredProfileHealth = { demographics };
        if (!stored.allergies && d.allergies?.length) {
          patch.allergies = allergiesFromNames(d.allergies);
        }
        const merged = await saveProfileHealth(activeId, patch);
        if (cancelled || profileRef.current?.id !== activeId) return;
        setPatient((prev) => applyStoredHealth(prev, merged));
      } catch {
        // offline: stored details already applied
      }
    })();
    const unsubChanges = onLocalRecordsChanged((pid) => {
      if (pid === profileRef.current?.id) showLocal(pid);
    });
    const stopSync = startRecordSyncListener(
      () => profileRef.current?.id ?? null,
      (r) => {
        if (r.offline) setBackendStatus("offline");
        else if (r.synced > 0) setBackendStatus("online");
      }
    );
    return () => {
      cancelled = true;
      unsubChanges();
      stopSync();
    };
  }, [activeId, refreshRecords, showLocal]);

  const syncTelemetryNow = useCallback(async () => {
    const owner = profileRef.current;
    if (!owner) return;
    const stale = () => profileRef.current?.id !== owner.id;
    setIsSyncing(true);
    try {
      const snap = await fetchLiveTelemetry();
      if (stale()) return;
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
        provenance: snap.provenance,
        measuredAt: snap.measuredAt,
        manualMetrics: snap.manualMetrics,
        connectionState: snap.connectionState,
        connectionError: snap.connectionError ?? null,
      }));
      if (snap.connectionState && snap.connectionState !== "error") {
        setIsHealthConnected(isGrantedState(snap.connectionState));
      }

      // Load 30-day rolling summaries & compute 7-day baseline
      const rollup = await getDailyTelemetryRollup();
      if (stale()) return;
      setDailyRollup(rollup);
      const baseline = computeSevenDayBaseline(rollup);
      setSevenDayBaseline(baseline);

      const ever = await getHasEverConnectedTelemetry();
      setHasEverConnected(ever);

      // Throttled background sync to FastAPI EMR backend (never sync Demo Baseline)
      if (
        owner.role === "patient" &&
        rollup.length > 0 &&
        rollup[0].source !== "Demo Baseline"
      ) {
        syncDailySummaryToEmr(owner.id, rollup[0]).catch(() => {});
      }
    } catch (err) {
      console.warn("[PatientContext] Failed to sync telemetry:", err);
    } finally {
      setIsSyncing(false);
    }
  }, []);

  const connectHealth = async (): Promise<boolean> => {
    setIsSyncing(true);
    try {
      const res = await requestHealthPermissionsDetailed();
      const granted = isGrantedState(res.state);
      setTelemetry((prev) => ({
        ...prev,
        connectionState: res.state,
        connectionError: res.error ?? null,
      }));
      // A thrown error is not a denial: keep the previous connected flag.
      if (res.state !== "error") setIsHealthConnected(granted);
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
      const owner = profileRef.current?.id;
      if (!owner) throw new Error("Select a profile before logging vitals.");
      const { snapshot, rollup } = await logManualVitals(owner, input);
      if (profileRef.current?.id !== owner) return;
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
        provenance: snapshot.provenance,
        measuredAt: snapshot.measuredAt,
        manualMetrics: snapshot.manualMetrics,
      }));
      setDailyRollup(rollup);
      setSevenDayBaseline(computeSevenDayBaseline(rollup));
    },
    []
  );

  const updateProfileHealth = useCallback(async (partial: StoredProfileHealth) => {
    const owner = profileRef.current?.id;
    if (!owner) return;
    const merged = await saveProfileHealth(owner, partial);
    if (profileRef.current?.id !== owner) return;
    setPatient((prev) => applyStoredHealth(prev, merged));
  }, []);

  const updateTelemetry = (partial: Partial<PatientTelemetry>) => {
    setTelemetry((prev) => ({ ...prev, ...partial }));
  };

  // Per-profile telemetry: clear previous profile's state, then reload from this profile's keys.
  useEffect(() => {
    setTelemetry(UNIFIED_TELEMETRY);
    setDailyRollup([]);
    setSevenDayBaseline(DEFAULT_7D_BASELINE);
    if (!activeId) return;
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
      }
    })();
    return () => {
      mounted = false;
    };
  }, [activeId, syncTelemetryNow]);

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
        profile,
        isProfileHydrated,
        selectProfile,
        logout,
        backendStatus,
        lastServerSyncAt,
        saveRecordLocally,
        setRecordShared,
        setDoctorShared,
        syncSharedRecordsNow,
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
        updateProfileHealth,
      }}
    >
      {children}
    </PatientContext.Provider>
  );
}

export function usePatient(): PatientContextType {
  return useContext(PatientContext);
}
