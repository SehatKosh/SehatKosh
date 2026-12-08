"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Search, Lock, RotateCw, AlertCircle, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchDoctorQueue } from "@/lib/api-client";
import type { QueueItem, Patient } from "@/lib/mockData";
import { getSessionProfile, type SessionProfile } from "@/lib/session";
import { cn } from "@/lib/utils";
import { RequestAccessModal } from "@/components/RequestAccessModal";
import { formatTime, friendlyError, remainingLabel } from "@/lib/display";

export default function DoctorQueuePage() {
  const router = useRouter();
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [selectedPatientForAccess, setSelectedPatientForAccess] = useState<Patient | undefined>();
  const [selectedGrantId, setSelectedGrantId] = useState<string | undefined>();
  const [profile, setProfile] = useState<SessionProfile | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const loadQueue = async () => {
    setLoading(true);
    setError(null);
    try {
      const me = getSessionProfile();
      setProfile(me);
      if (!me) {
        setError("No profile is selected. Sign in again.");
        setQueueItems([]);
        return;
      }
      setQueueItems(await fetchDoctorQueue(me.id));
    } catch (err) {
      setQueueItems([]);
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
    // Remaining-time labels tick once a minute.
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const q = search.trim().toLowerCase();
  const filtered = queueItems.filter(
    (i) => !q || i.patientName.toLowerCase().includes(q) || i.patientMrn.toLowerCase().includes(q)
  );
  const openCount = queueItems.filter((i) => remainingLabel(i.consentExpiresAt, now)).length;

  return (
    <div className="px-8 py-8 space-y-8 max-w-5xl w-full mx-auto">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold text-slate-900">Patient queue</h1>
          <p className="text-lg text-slate-600 mt-2">
            {profile?.display_name ? `${profile.display_name}. ` : ""}
            {loading ? "Loading…" : error ? "" : `${openCount} patient${openCount === 1 ? "" : "s"} you can open now.`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" aria-hidden />
            <input
              type="text"
              aria-label="Search queue by name or medical ID"
              placeholder="Search by name or ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-12 w-72 pl-11 pr-4 text-lg border border-slate-300 rounded-md bg-white focus:outline-none focus:border-primary"
              id="queue-search"
            />
          </div>
          <Button variant="outline" onClick={loadQueue} disabled={loading} className="gap-2">
            <RotateCw className={cn("h-5 w-5", loading && "animate-spin")} /> Refresh
          </Button>
        </div>
      </header>

      {error ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-white p-6 flex flex-wrap items-center gap-4">
          <AlertCircle className="h-7 w-7 text-red-600 shrink-0" aria-hidden />
          <p className="flex-1 text-lg text-slate-900">{error} The queue could not be loaded.</p>
          <Button variant="outline" onClick={loadQueue} className="gap-2"><RotateCw className="h-5 w-5" /> Retry</Button>
        </div>
      ) : loading ? (
        <ul aria-busy="true" className="space-y-3">
          {[1, 2, 3].map((n) => (
            <li key={n} className="h-[104px] rounded-lg border border-slate-200 bg-white" />
          ))}
        </ul>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-10 text-center space-y-3">
          <p className="text-xl font-semibold text-slate-900">
            {queueItems.length === 0 ? "No patients waiting." : "No patient matches that search."}
          </p>
          <p className="text-lg text-slate-600">
            {queueItems.length === 0 ? "Requests appear here once a patient approves." : "Clear the search to see everyone."}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {filtered.map((item) => {
            // Expiry is the server grant's consent_expires_at — never a client timer.
            const left = remainingLabel(item.consentExpiresAt, now);
            const locked = !left;
            const done = item.status === "completed";
            return (
              <li
                key={item.id}
                className={cn(
                  "rounded-lg border bg-white p-5 flex flex-wrap items-center gap-5 min-h-[104px]",
                  locked ? "border-slate-200 bg-slate-50" : item.is_break_glass ? "border-red-300" : "border-slate-200"
                )}
              >
                <div className="flex-1 min-w-[260px]">
                  <div className="flex items-center gap-3 flex-wrap">
                    {locked && <Lock className="h-5 w-5 text-slate-500" aria-label="Locked" />}
                    <span className="text-xl font-semibold text-slate-900">{item.patientName}</span>
                    {item.is_break_glass && (
                      <span className="inline-flex items-center gap-1.5 text-base font-semibold text-red-700">
                        <ShieldAlert className="h-5 w-5" aria-hidden /> Emergency access
                      </span>
                    )}
                  </div>
                  <p className="text-base text-slate-600 mt-1">
                    ID {item.patientMrn}
                    {item.bloodGroup ? `, blood group ${item.bloodGroup}` : ""}
                    {item.grantedAt ? `. Approved at ${formatTime(item.grantedAt)}` : ""}
                    {done ? ". Consultation finished" : item.status === "in_consultation" ? ". In consultation" : ""}
                  </p>
                </div>
                <div className="w-56">
                  {locked ? (
                    <p className="text-base text-slate-700">
                      <span className="font-semibold">Locked.</span> The access window has ended.
                    </p>
                  ) : (
                    <p className={cn("text-base font-semibold tabular-nums", item.is_break_glass ? "text-red-700" : "text-green-700")}>
                      Access ends in {left}
                    </p>
                  )}
                </div>
                <Button
                  variant={locked ? "outline" : "default"}
                  className="w-48"
                  id={`queue-action-${item.id}`}
                  onClick={() => {
                    if (locked) {
                      setSelectedPatientForAccess({ id: item.patientId, name: item.patientName, medicalId: item.patientMrn } as Patient);
                      setSelectedGrantId(item.grantId);
                      setRequestModalOpen(true);
                    } else {
                      router.push(`/doctor/patients/${item.patientId}`);
                    }
                  }}
                >
                  {locked ? "Request access again" : done ? "Open record" : "Open patient"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <RequestAccessModal
        open={requestModalOpen}
        onOpenChange={setRequestModalOpen}
        preselectedPatient={selectedPatientForAccess}
        grantId={selectedGrantId}
      />
    </div>
  );
}
