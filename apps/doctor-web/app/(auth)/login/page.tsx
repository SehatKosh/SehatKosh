"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Loader2, RotateCw, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  apiJson,
  fetchProfileDetail,
  fetchProfiles,
  setSessionProfile,
  type SessionProfile,
} from "@/lib/session";
import { friendlyError, initials } from "@/lib/display";

interface RoleMeta {
  group: string;
  label: string;
  homeRoute: string;
}

// Order here is the order the groups appear on screen.
const ROLE_META: Record<string, RoleMeta> = {
  doctor: { group: "Doctor", label: "Consulting doctor", homeRoute: "/doctor/queue" },
  registrar: { group: "Registrar", label: "Front desk registrar", homeRoute: "/registrar" },
  hospital_admin: { group: "Hospital admin", label: "Hospital administrator", homeRoute: "/hospital-admin/roster" },
  super_admin: { group: "Super admin", label: "Platform administrator", homeRoute: "/admin/overview" },
  researcher: { group: "Researcher", label: "Researcher", homeRoute: "/research" },
};

export default function LoginPage() {
  const [profiles, setProfiles] = useState<SessionProfile[] | null>(null);
  const [facilityOf, setFacilityOf] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError("");
    setProfiles(null);
    try {
      const list = await fetchProfiles();
      // Patients use the mobile app; the web portal is staff-only.
      const staff = list.filter((p) => p.role in ROLE_META);
      setProfiles(staff);
      // Facility names are a nice-to-have; failures leave the line blank.
      Promise.all([
        apiJson<{ id: string; name: string }[]>("/api/v1/facilities").catch(() => [] as { id: string; name: string }[]),
        Promise.all(staff.map((p) => fetchProfileDetail(p.id).catch(() => null))),
      ]).then(([facilities, details]) => {
        const names = new Map<string, string>(facilities.map((f) => [String(f.id), f.name] as [string, string]));
        const out: Record<string, string> = {};
        details.forEach((d) => {
          if (!d) return;
          out[d.id] = d.facility_id ? names.get(String(d.facility_id)) ?? "" : "All facilities";
        });
        setFacilityOf(out);
      });
    } catch (err) {
      setLoadError(friendlyError(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const pick = async (p: SessionProfile) => {
    setPendingId(p.id);
    let facility_id: string | null = null;
    try {
      facility_id = (await fetchProfileDetail(p.id)).facility_id ?? null;
    } catch {
      // Detail is optional (facility header only); the picker entry is enough.
    }
    setSessionProfile({ id: p.id, display_name: p.display_name, role: p.role, facility_id });
    const from = new URLSearchParams(window.location.search).get("from");
    window.location.href = from && from.startsWith("/") ? from : ROLE_META[p.role].homeRoute;
  };

  const groups = Object.entries(ROLE_META)
    .map(([role, meta]) => ({ role, meta, people: (profiles ?? []).filter((p) => p.role === role) }))
    .filter((g) => g.people.length > 0);

  return (
    <div className="w-full max-w-5xl space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold text-slate-900">Choose your profile</h1>
          <p className="text-lg text-slate-600 mt-2">Each profile opens the screens for that role.</p>
        </div>
        <p className="text-base text-slate-600 rounded-md border border-slate-200 bg-white px-4 py-2">
          Demo build: no password.
        </p>
      </div>

      {loadError && (
        <div role="alert" data-testid="backend-unreachable" className="rounded-lg border border-red-200 bg-white p-6 flex flex-wrap items-center gap-4">
          <AlertCircle className="h-7 w-7 text-red-600 shrink-0" aria-hidden />
          <p className="flex-1 text-lg text-slate-900">{loadError} The profile list could not be loaded.</p>
          <Button variant="outline" onClick={load} className="gap-2">
            <RotateCw className="h-5 w-5" /> Retry
          </Button>
        </div>
      )}

      {!loadError && profiles === null && (
        <div aria-busy="true" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-[96px] rounded-lg border border-slate-200 bg-white" />
          ))}
        </div>
      )}

      {profiles && profiles.length === 0 && (
        <p className="text-lg text-slate-600 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
          No staff profiles yet. Load the demo profiles on the server, then refresh.
        </p>
      )}

      {groups.map(({ role, meta, people }) => (
        <section key={role} aria-labelledby={`group-${role}`} className="space-y-3">
          <h2 id={`group-${role}`} className="text-xl font-semibold text-slate-700">{meta.group}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {people.map((p) => (
              <button
                key={p.id}
                id={`profile-${p.id}`}
                disabled={pendingId !== null}
                onClick={() => pick(p)}
                className="w-full min-h-[96px] text-left p-5 rounded-lg border border-slate-200 bg-white hover:border-primary hover:bg-blue-50/40 flex items-center gap-4 disabled:opacity-60"
              >
                <span className="h-14 w-14 rounded-full bg-slate-100 text-slate-700 text-lg font-semibold flex items-center justify-center shrink-0" aria-hidden>
                  {initials(p.display_name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xl font-semibold text-slate-900 truncate">{p.display_name}</span>
                  <span className="block text-base text-slate-600">{meta.label}</span>
                  <span className="block text-base text-slate-500 truncate min-h-[24px]">{facilityOf[p.id] ?? ""}</span>
                </span>
                {pendingId === p.id && <Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Opening" />}
              </button>
            ))}
          </div>
        </section>
      ))}

      <p className="text-base text-slate-600">
        Patients use the phone app.{" "}
        <a href="/api/download/android" className="font-semibold text-primary underline underline-offset-4">
          Download the Android app
        </a>
      </p>
    </div>
  );
}
