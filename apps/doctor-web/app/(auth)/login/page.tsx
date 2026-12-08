"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Stethoscope,
  UserCheck,
  Building2,
  ShieldCheck,
  FlaskConical,
  Loader2,
  ChevronRight,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  API_BASE_URL,
  errorMessage,
  fetchProfileDetail,
  fetchProfiles,
  setSessionProfile,
  type SessionProfile,
} from "@/lib/session";

interface RoleMeta {
  label: string;
  icon: React.ElementType<{ className?: string }>;
  color: string;
  homeRoute: string;
}

const ROLE_META: Record<string, RoleMeta> = {
  doctor: {
    label: "Consulting Doctor",
    icon: Stethoscope,
    color: "text-blue-600 bg-blue-50 border-blue-200",
    homeRoute: "/doctor/queue",
  },
  registrar: {
    label: "Help Desk",
    icon: UserCheck,
    color: "text-emerald-600 bg-emerald-50 border-emerald-200",
    homeRoute: "/registrar",
  },
  hospital_admin: {
    label: "Hospital Administrator",
    icon: Building2,
    color: "text-violet-600 bg-violet-50 border-violet-200",
    homeRoute: "/hospital-admin/roster",
  },
  super_admin: {
    label: "Super Admin",
    icon: ShieldCheck,
    color: "text-rose-600 bg-rose-50 border-rose-200",
    homeRoute: "/admin/overview",
  },
  researcher: {
    label: "Researcher",
    icon: FlaskConical,
    color: "text-amber-600 bg-amber-50 border-amber-200",
    homeRoute: "/research",
  },
};

export default function LoginPage() {
  const [profiles, setProfiles] = useState<SessionProfile[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError("");
    setProfiles(null);
    try {
      const list = await fetchProfiles();
      // Patients use the mobile app; the web portal is staff-only.
      setProfiles(list.filter((p) => p.role in ROLE_META));
    } catch (err) {
      setLoadError(errorMessage(err));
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

  return (
    <div className="w-full max-w-lg">
      <div className="mb-8 text-center">
        <h1 className="text-2xl font-bold text-foreground">Welcome Back</h1>
        <p className="text-sm text-muted-foreground mt-1">Pick your profile to open your workspace</p>
      </div>

      <div className="bg-white border border-border rounded-2xl shadow-lg overflow-hidden p-8">
        {loadError && (
          <div role="alert" data-testid="backend-unreachable" className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">Could not load profiles</p>
                <p>{loadError}</p>
                <p className="mt-1 text-xs">API: {API_BASE_URL}</p>
              </div>
            </div>
            <Button variant="outline" onClick={load} className="w-full gap-2">
              <RefreshCw className="h-4 w-4" /> Retry
            </Button>
          </div>
        )}

        {!loadError && profiles === null && (
          <div className="flex items-center justify-center py-10 text-muted-foreground gap-2">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading profiles…
          </div>
        )}

        {profiles && profiles.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-6">
            No staff profiles found. Seed the backend demo profiles first.
          </p>
        )}

        {profiles && profiles.length > 0 && (
          <div className="space-y-3">
            {profiles.map((p) => {
              const meta = ROLE_META[p.role];
              const Icon = meta.icon;
              return (
                <button
                  key={p.id}
                  id={`profile-${p.id}`}
                  disabled={pendingId !== null}
                  onClick={() => pick(p)}
                  className="group w-full text-left p-4 rounded-xl border-2 border-border hover:shadow-md transition-all hover:-translate-y-0.5 flex items-center gap-4 disabled:opacity-60"
                >
                  <div className={cn("h-11 w-11 rounded-xl border flex items-center justify-center shrink-0", meta.color)}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-bold text-foreground truncate">{p.display_name}</p>
                    <p className="text-sm text-muted-foreground">{meta.label}</p>
                  </div>
                  {pendingId === p.id ? (
                    <Loader2 className="h-5 w-5 animate-spin ml-auto" />
                  ) : (
                    <ChevronRight className="h-5 w-5 text-muted-foreground ml-auto opacity-0 group-hover:opacity-100" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-6 text-center text-sm text-muted-foreground">
        Are you a patient?{" "}
        <a
          href="/api/download/android"
          className="font-semibold text-blue-600 hover:text-blue-700 underline underline-offset-4"
        >
          Download the Android App (APK)
        </a>
      </div>
    </div>
  );
}
