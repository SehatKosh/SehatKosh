"use client";

import React, { useEffect, useState } from "react";
import { ShieldAlert, Loader2, CheckCircle2 } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import {
  searchPatientByCnic,
  submitBreakGlassOverride,
  type PatientDemographics,
} from "@/lib/api-client";
import { ApiError, fetchDoctorProfiles, type SessionProfile } from "@/lib/session";
import { formatDateTime, friendlyError, normalizeCnic } from "@/lib/display";

const MIN_REASON = 20;

interface BreakGlassSectionProps {
  /** Patient chosen in step 1, if any. Otherwise the form asks for a CNIC or medical ID. */
  patient?: PatientDemographics | null;
}

const fieldCls =
  "w-full h-12 rounded-md border border-slate-300 bg-white px-4 text-lg text-slate-900 placeholder:text-slate-400 focus:border-primary focus:outline-none";
const labelCls = "block text-base font-semibold text-slate-900 mb-2";

/**
 * Emergency (break-glass) access for patients who cannot consent. Gives 2 hours of
 * access and is written to the audit log by the backend.
 */
export function BreakGlassSection({ patient }: BreakGlassSectionProps) {
  const [open, setOpen] = useState(false);
  const [patientQuery, setPatientQuery] = useState("");
  const [doctors, setDoctors] = useState<SessionProfile[]>([]);
  const [doctorsError, setDoctorsError] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [physician, setPhysician] = useState("");
  const [justification, setJustification] = useState("");
  const [witnessId, setWitnessId] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [granted, setGranted] = useState<{ name: string; expiresAt?: string } | null>(null);

  useEffect(() => {
    if (!open || doctors.length) return;
    fetchDoctorProfiles()
      .then((d) => { setDoctors(d); setDoctorsError(""); })
      .catch((err) => setDoctorsError(friendlyError(err)));
  }, [open, doctors.length]);

  const reasonLen = justification.trim().length;
  const blocker = !patient && !patientQuery.trim()
    ? "Enter the patient's CNIC or medical ID."
    : !doctorId
      ? "Choose the doctor who needs access."
      : physician.trim().length < 2
        ? "Enter the treating doctor's name."
        : reasonLen < MIN_REASON
          ? `Reason needs ${MIN_REASON - reasonLen} more characters.`
          : witnessId.trim().length < 2
            ? "Enter the witness badge ID."
            : "";

  const pickDoctor = (id: string) => {
    setDoctorId(id);
    const d = doctors.find((x) => x.id === id);
    if (d && (!physician || doctors.some((x) => x.display_name === physician))) setPhysician(d.display_name);
  };

  const submit = async () => {
    setError("");
    setLoading(true);
    try {
      let target = patient ?? null;
      if (!target) {
        const q = patientQuery.trim();
        try {
          target = await searchPatientByCnic(normalizeCnic(q) ?? q.toUpperCase());
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            throw new Error("No patient matches that CNIC or medical ID.");
          }
          throw err;
        }
      }
      const grant = await submitBreakGlassOverride({
        patient_id: target.id,
        physician_id: doctorId,
        treating_physician_name: physician.trim(),
        witness_staff_id: witnessId.trim(),
        justification: justification.trim(),
      });
      setGranted({ name: target.name, expiresAt: grant.expires_at });
      setConfirmOpen(false);
      setJustification("");
      setWitnessId("");
      setPatientQuery("");
    } catch (err) {
      setError(err instanceof Error && !(err instanceof ApiError) && err.message.startsWith("No patient")
        ? err.message
        : `${friendlyError(err)} Emergency access was not given.`);
      setConfirmOpen(false);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section aria-labelledby="bg-heading" className="rounded-xl border-2 border-red-300 bg-white p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-7 w-7 text-red-600 shrink-0 mt-0.5" aria-hidden />
          <div>
            <h2 id="bg-heading" className="text-2xl font-bold text-slate-900">
              Emergency access (unconscious or unable to consent)
            </h2>
            <p className="text-base text-slate-600 mt-1">
              Gives a doctor 2 hours of access without the patient&apos;s approval. Every use is recorded in the audit log.
            </p>
          </div>
        </div>
        {!open && (
          <Button
            id="break-glass-trigger"
            variant="outline"
            className="border-red-300 text-red-700 hover:bg-red-50"
            onClick={() => { setOpen(true); setGranted(null); }}
          >
            Use emergency access
          </Button>
        )}
      </div>

      {granted && (
        <div role="status" className="rounded-lg border-2 border-green-600 bg-green-50 p-5 flex items-start gap-3">
          <CheckCircle2 className="h-7 w-7 text-green-700 shrink-0" aria-hidden />
          <p className="text-lg text-green-900">
            <strong>Emergency access given for {granted.name}</strong>
            {granted.expiresAt ? ` until ${formatDateTime(granted.expiresAt)}` : ""}. It is recorded in the audit log.
          </p>
        </div>
      )}

      {open && (
        <form
          className="space-y-5"
          onSubmit={(e) => { e.preventDefault(); if (!blocker) setConfirmOpen(true); }}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label htmlFor="bg-patient" className={labelCls}>Patient</label>
              {patient ? (
                <p id="bg-patient" className="h-12 flex items-center text-lg font-semibold text-slate-900">
                  {patient.name} (ID {patient.mrn})
                </p>
              ) : (
                <input
                  id="bg-patient"
                  className={fieldCls}
                  value={patientQuery}
                  onChange={(e) => setPatientQuery(e.target.value)}
                  placeholder="CNIC or medical ID, e.g. SK-2026-0001"
                  autoComplete="off"
                />
              )}
            </div>
            <div>
              <label htmlFor="bg-doctor" className={labelCls}>Doctor who needs access</label>
              <select
                id="bg-doctor"
                className={fieldCls}
                value={doctorId}
                onChange={(e) => pickDoctor(e.target.value)}
              >
                <option value="">{doctorsError ? "Couldn't load doctors" : doctors.length ? "Choose a doctor" : "Loading doctors…"}</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>{d.display_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bg-physician" className={labelCls}>Treating doctor&apos;s name</label>
              <input
                id="bg-physician"
                className={fieldCls}
                value={physician}
                onChange={(e) => setPhysician(e.target.value)}
                placeholder="Full name"
              />
            </div>
            <div>
              <label htmlFor="bg-witness" className={labelCls}>Witness badge ID</label>
              <input
                id="bg-witness"
                className={fieldCls}
                value={witnessId}
                onChange={(e) => setWitnessId(e.target.value)}
                placeholder="e.g. SHF-2891"
                autoComplete="off"
              />
            </div>
          </div>
          <div>
            <div className="flex items-baseline justify-between mb-2">
              <label htmlFor="bg-justification" className="text-base font-semibold text-slate-900">
                Reason for emergency access
              </label>
              <span
                aria-live="polite"
                className={`text-base tabular-nums ${reasonLen >= MIN_REASON ? "text-green-700" : "text-slate-500"}`}
              >
                {reasonLen} / {MIN_REASON} characters minimum
              </span>
            </div>
            <textarea
              id="bg-justification"
              rows={3}
              className="w-full rounded-md border border-slate-300 bg-white px-4 py-3 text-lg text-slate-900 placeholder:text-slate-400 focus:border-primary focus:outline-none"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              placeholder="e.g. Brought in unconscious after a road accident, needs allergy history"
            />
          </div>

          {error && <p role="alert" data-testid="bg-error" className="text-lg text-red-700">{error}</p>}

          <div className="flex flex-wrap items-center gap-4">
            <Button
              id="bg-submit"
              type="submit"
              disabled={!!blocker || loading}
              className="bg-white border-2 border-red-600 text-red-700 hover:bg-red-50 shadow-none"
            >
              Give emergency access
            </Button>
            <Button type="button" variant="ghost" onClick={() => { setOpen(false); setError(""); }}>
              Close
            </Button>
            {blocker && <span className="text-base text-slate-600">{blocker}</span>}
          </div>
        </form>
      )}

      <Dialog.Root open={confirmOpen} onOpenChange={(o) => !loading && setConfirmOpen(o)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-900/50" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[min(92vw,560px)] rounded-xl bg-white p-8 space-y-5 border border-slate-200">
            <Dialog.Title className="text-2xl font-bold text-slate-900">Give emergency access?</Dialog.Title>
            <Dialog.Description className="text-lg text-slate-700">
              Gives 2 hours of access and is recorded in the audit log.
            </Dialog.Description>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={loading}>Cancel</Button>
              <Button variant="destructive" onClick={submit} disabled={loading} className="gap-2" id="bg-confirm">
                {loading && <Loader2 className="h-5 w-5 animate-spin" />}
                Yes, give access
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
