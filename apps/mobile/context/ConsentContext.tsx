import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  approveConsentRequest,
  checkConsent,
  ConsentRequestDto,
  denyConsentRequest,
  getProfileDetail,
  isOfflineError,
  listConsentRequests,
  listDoctorProfiles,
  revokeConsentGrant,
} from "../services/apiClient";
import { usePatient } from "./PatientContext";

export type ConsentStatus = "pending" | "approved";

export type ConsentEntry = {
  /** Consent request id (server). */
  id: string;
  doctorId: string;
  grantId?: string | null;
  doctor: string;
  specialty: string;
  facility: string;
  /** Short human scope, e.g. "Full history · 24 hours" */
  scope: string;
  status: ConsentStatus;
  expiresLabel?: string;
  /** Active Break-Glass emergency grant (no ConsentRequest row). */
  isEmergency?: boolean;
};

const EMERGENCY_SCOPE = "Emergency Access (Break-Glass)";
const DOCTOR_LIST_TTL_MS = 5 * 60_000;
let doctorListCache: { at: number; ids: string[] } | null = null;
async function knownDoctorIds(): Promise<string[]> {
  if (doctorListCache && Date.now() - doctorListCache.at < DOCTOR_LIST_TTL_MS) {
    return doctorListCache.ids;
  }
  const docs = await listDoctorProfiles();
  doctorListCache = { at: Date.now(), ids: docs.map((d) => d.id) };
  return doctorListCache.ids;
}

/** Finds active emergency (Break-Glass) grants for doctors not already covered by a request row. */
async function emergencyEntries(patientId: string, covered: Set<string>): Promise<ConsentEntry[]> {
  let ids: string[];
  try {
    ids = await knownDoctorIds();
  } catch {
    return [];
  }
  const checks = await Promise.all(
    ids
      .filter((id) => !covered.has(id))
      .map(async (doctorId) => {
        try {
          const chk = await checkConsent(patientId, doctorId);
          if (!chk.active || !chk.grant_id) return null;
          const info = await doctorInfo(doctorId);
          const entry: ConsentEntry = {
            id: `grant-${chk.grant_id}`,
            doctorId,
            grantId: chk.grant_id,
            doctor: info.name,
            specialty: info.specialty,
            facility: "",
            scope: chk.is_break_glass ? EMERGENCY_SCOPE : "Full history · active grant",
            status: "approved",
            expiresLabel: expiresLabel(chk.expires_at),
            isEmergency: Boolean(chk.is_break_glass),
          };
          return entry;
        } catch {
          return null;
        }
      })
  );
  return checks.filter((e): e is ConsentEntry => e !== null);
}

type ConsentContextValue = {
  consents: ConsentEntry[];
  pending: ConsentEntry[];
  approve: (id: string) => Promise<void>;
  reject: (id: string) => Promise<void>;
  revoke: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  isLoading: boolean;
  /** null when last poll succeeded. */
  error: string | null;
  isOffline: boolean;
  /** Set only after a successful fetch for the current profile; null while loading or after a failed fetch. */
  lastCheckedAt: string | null;
};

const POLL_MS = 15_000;

const doctorCache = new Map<string, { name: string; specialty: string }>();
async function doctorInfo(doctorId: string) {
  const hit = doctorCache.get(doctorId);
  if (hit) return hit;
  try {
    const d = await getProfileDetail(doctorId);
    const info = { name: d.display_name, specialty: d.specialty || "" };
    doctorCache.set(doctorId, info);
    return info;
  } catch {
    return { name: "Doctor", specialty: "" };
  }
}

function expiresLabel(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const ms = new Date(iso).getTime() - Date.now();
  if (!isFinite(ms)) return undefined;
  if (ms <= 0) return "Expired";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const at = new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return h > 0 ? `Ends in ${h}h ${m}m (${at})` : `Ends in ${m}m (${at})`;
}

async function toEntries(rows: ConsentRequestDto[], patientId: string): Promise<ConsentEntry[]> {
  const out: ConsentEntry[] = [];
  const seenActiveDoctor = new Set<string>();
  for (const r of rows) {
    if (r.status !== "pending" && r.status !== "approved") continue;
    const info = await doctorInfo(r.doctor_id);
    const base = {
      id: r.id,
      doctorId: r.doctor_id,
      doctor: info.name,
      specialty: info.specialty,
      facility: "",
      scope:
        (r.kind === "extension" ? "Extend access · 24 hours" : "Full history · 24 hours") +
        (r.reason ? ` · ${r.reason}` : ""),
    };
    if (r.status === "pending") {
      out.push({ ...base, status: "pending" });
      continue;
    }
    // Approved → confirm the grant is still active server-side.
    if (seenActiveDoctor.has(r.doctor_id)) continue;
    try {
      const chk = await checkConsent(patientId, r.doctor_id);
      if (!chk.active) continue;
      seenActiveDoctor.add(r.doctor_id);
      out.push({
        ...base,
        ...(chk.is_break_glass ? { scope: EMERGENCY_SCOPE, isEmergency: true } : {}),
        status: "approved",
        grantId: chk.grant_id || r.grant_id,
        expiresLabel: expiresLabel(chk.expires_at),
      });
    } catch {
      // keep last known approved state if check fails transiently
      seenActiveDoctor.add(r.doctor_id);
      out.push({ ...base, status: "approved", grantId: r.grant_id });
    }
  }
  out.push(...(await emergencyEntries(patientId, seenActiveDoctor)));
  return out;
}

const ConsentContext = createContext<ConsentContextValue | null>(null);

export function ConsentProvider({ children }: { children: React.ReactNode }) {
  const { profile } = usePatient();
  const patientId = profile?.role === "patient" ? profile.id : null;
  const [consents, setConsents] = useState<ConsentEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const pidRef = useRef<string | null>(patientId);
  pidRef.current = patientId;

  const refresh = useCallback(async () => {
    const pid = pidRef.current;
    if (!pid) {
      setConsents([]);
      return;
    }
    setIsLoading(true);
    try {
      const rows = await listConsentRequests(pid);
      const entries = await toEntries(rows, pid);
      if (pidRef.current !== pid) return;
      setConsents(entries);
      setError(null);
      setIsOffline(false);
      setLastCheckedAt(new Date().toISOString());
    } catch (err: unknown) {
      if (pidRef.current !== pid) return;
      setLastCheckedAt(null);
      setIsOffline(isOfflineError(err));
      setError((err as Error)?.message || "Could not load consent requests");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    setConsents([]);
    setError(null);
    setLastCheckedAt(null);
    if (!patientId) return;
    refresh();
    const t = setInterval(refresh, POLL_MS);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") refresh();
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [patientId, refresh]);

  const act = useCallback(
    async (fn: () => Promise<unknown>, optimistic: (prev: ConsentEntry[]) => ConsentEntry[]) => {
      setConsents(optimistic);
      try {
        await fn();
        setError(null);
      } catch (err: unknown) {
        setIsOffline(isOfflineError(err));
        setError((err as Error)?.message || "Action failed");
      } finally {
        await refresh();
      }
    },
    [refresh]
  );

  const approve = useCallback(
    (id: string) =>
      act(
        async () => {
          // Label from the server's real expires_at, never a hardcoded window.
          const grant = await approveConsentRequest(id);
          const label = expiresLabel(grant?.expires_at);
          setConsents((prev) => prev.map((c) => (c.id === id ? { ...c, expiresLabel: label } : c)));
        },
        (prev) => prev.map((c) => (c.id === id ? { ...c, status: "approved", expiresLabel: undefined } : c))
      ),
    [act]
  );

  const reject = useCallback(
    (id: string) => act(() => denyConsentRequest(id), (prev) => prev.filter((c) => c.id !== id)),
    [act]
  );

  const revoke = useCallback(
    async (id: string) => {
      const entry = consents.find((c) => c.id === id);
      if (!entry?.grantId) {
        setError("No active grant to revoke");
        return;
      }
      await act(() => revokeConsentGrant(entry.grantId!), (prev) => prev.filter((c) => c.id !== id));
    },
    [act, consents]
  );

  return (
    <ConsentContext.Provider
      value={{
        consents,
        pending: consents.filter((c) => c.status === "pending"),
        approve,
        reject,
        revoke,
        refresh,
        isLoading,
        error,
        isOffline,
        lastCheckedAt,
      }}
    >
      {children}
    </ConsentContext.Provider>
  );
}

export function useConsents(): ConsentContextValue {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error("useConsents must be used inside ConsentProvider");
  return ctx;
}
