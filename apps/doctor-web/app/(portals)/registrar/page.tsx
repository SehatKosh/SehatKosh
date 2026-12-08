"use client";

import React, { useEffect, useState } from "react";
import { UserPlus, Check, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PatientLookup } from "@/components/registrar/PatientLookup";
import { ConsentPollingCard } from "@/components/registrar/ConsentPollingCard";
import { BreakGlassSection } from "@/components/registrar/BreakGlassModal";
import { NewPatientModal } from "@/components/registrar/NewPatientModal";
import type { Patient } from "@/lib/mockData";
import type { PatientDemographics } from "@/lib/api-client";
import { fetchDoctorProfiles, type SessionProfile } from "@/lib/session";
import { friendlyError, initials, maskCnic, maskPhone } from "@/lib/display";
import { cn } from "@/lib/utils";

type Step = 1 | 2 | 3;

const STEPS: { n: Step; label: string }[] = [
  { n: 1, label: "Find patient" },
  { n: 2, label: "Confirm identity" },
  { n: 3, label: "Request access" },
];

/** ConsentPollingCard takes the shared Patient shape; only identity fields are filled. */
function toPatient(d: PatientDemographics): Patient {
  return {
    id: d.id,
    name: d.name,
    initials: initials(d.name),
    age: d.age,
    gender: d.gender === "Female" ? "Female" : "Male",
    bloodGroup: d.blood_group,
    medicalId: d.mrn,
    phone: d.phone_masked,
    allergies: [],
    chronicConditions: [],
    lastEncounterDate: "",
    lastEncounterReason: "",
    activeDrugCount: 0,
    hasContraindication: false,
    accessStatus: "pending",
    accessExpiresAt: "",
    vitalsStatus: "normal",
    lastHR: 0,
    lastSpO2: 0,
  };
}

function StepIndicator({ current }: { current: Step }) {
  return (
    <ol className="flex items-center gap-3" aria-label="Progress">
      {STEPS.map((s, i) => {
        const done = s.n < current;
        const active = s.n === current;
        return (
          <li key={s.n} className="flex items-center gap-3 flex-1 min-w-0" aria-current={active ? "step" : undefined}>
            <span
              className={cn(
                "h-10 w-10 shrink-0 rounded-full flex items-center justify-center text-lg font-bold border-2",
                done && "bg-primary border-primary text-white",
                active && "border-primary text-primary bg-white",
                !done && !active && "border-slate-300 text-slate-400 bg-white"
              )}
            >
              {done ? <Check className="h-5 w-5" aria-label="Done" /> : s.n}
            </span>
            <span className={cn("text-lg font-semibold truncate", active ? "text-slate-900" : done ? "text-slate-700" : "text-slate-400")}>
              {s.label}
            </span>
            {i < STEPS.length - 1 && <span className={cn("h-0.5 flex-1 min-w-4", done ? "bg-primary" : "bg-slate-200")} aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

function PatientSummary({ p }: { p: PatientDemographics }) {
  return (
    <div className="flex items-center gap-5">
      <span className="h-16 w-16 rounded-full bg-slate-100 text-slate-700 text-xl font-semibold flex items-center justify-center shrink-0" aria-hidden>
        {initials(p.name)}
      </span>
      <dl className="flex-1 grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-3">
        <div className="col-span-2 lg:col-span-4">
          <dt className="sr-only">Name</dt>
          <dd className="text-2xl font-bold text-slate-900">{p.name}</dd>
        </div>
        <div><dt className="text-base text-slate-500">Age and gender</dt><dd className="text-lg text-slate-900">{p.age > 0 ? `${p.age} years` : "Not recorded"}, {p.gender}</dd></div>
        <div><dt className="text-base text-slate-500">Blood group</dt><dd className="text-lg text-slate-900">{p.blood_group || "Unknown"}</dd></div>
        <div><dt className="text-base text-slate-500">CNIC</dt><dd className="text-lg text-slate-900 tabular-nums">{maskCnic(p.cnic_masked)}</dd></div>
        <div><dt className="text-base text-slate-500">Phone</dt><dd className="text-lg text-slate-900 tabular-nums">{maskPhone(p.phone_masked)}</dd></div>
      </dl>
    </div>
  );
}

export default function RegistrarPage() {
  const [step, setStep] = useState<Step>(1);
  const [selected, setSelected] = useState<PatientDemographics | null>(null);
  const [sent, setSent] = useState(false);
  const [doctors, setDoctors] = useState<SessionProfile[]>([]);
  const [doctorsError, setDoctorsError] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [newPatientOpen, setNewPatientOpen] = useState(false);
  const [enrolledInfo, setEnrolledInfo] = useState<{ name: string; mrn: string } | null>(null);

  const loadDoctors = () => {
    setDoctorsError("");
    fetchDoctorProfiles()
      .then((d) => { setDoctors(d); if (d[0]) setDoctorId((cur) => cur || d[0].id); })
      .catch((err) => setDoctorsError(friendlyError(err)));
  };
  useEffect(loadDoctors, []);

  const reset = () => {
    setStep(1);
    setSelected(null);
    setSent(false);
  };

  const doctorName = doctors.find((d) => d.id === doctorId)?.display_name ?? "Doctor";

  return (
    <div className="px-8 py-8 max-w-5xl mx-auto w-full space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold text-slate-900">Patient check-in</h1>
          <p className="text-lg text-slate-600 mt-2">Find the patient, confirm who they are, then ask them to share their record with a doctor.</p>
        </div>
        <Button variant="outline" className="gap-2" onClick={() => setNewPatientOpen(true)} id="new-patient-btn">
          <UserPlus className="h-5 w-5" /> Register new patient
        </Button>
      </header>

      {enrolledInfo && (
        <div role="status" className="rounded-lg border-2 border-green-600 bg-green-50 p-5 flex flex-wrap items-center justify-between gap-4">
          <p className="text-lg text-green-900">
            <strong>{enrolledInfo.name}</strong> is registered with medical ID <strong>{enrolledInfo.mrn}</strong>. Search for them below.
          </p>
          <Button variant="ghost" onClick={() => setEnrolledInfo(null)} id="intake-another-after-enroll-btn">Dismiss</Button>
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-8 space-y-8">
        <StepIndicator current={sent ? 3 : step} />

        {step === 1 && (
          <PatientLookup
            onSelect={(p) => { setSelected(p); setStep(2); }}
            onNewPatient={() => setNewPatientOpen(true)}
          />
        )}

        {step === 2 && selected && (
          <div className="space-y-6">
            <h2 className="text-2xl font-bold text-slate-900">Is this the right patient?</h2>
            <p className="text-lg text-slate-600">Check the name and CNIC against the patient&apos;s ID card.</p>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-6">
              <PatientSummary p={selected} />
            </div>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" onClick={() => setStep(3)} id="confirm-identity-btn">This is the right patient</Button>
              <Button size="lg" variant="outline" className="gap-2" onClick={reset}>
                <ArrowLeft className="h-5 w-5" /> Choose someone else
              </Button>
            </div>
          </div>
        )}

        {step === 3 && selected && !sent && (
          <div className="space-y-6">
            <h2 className="text-2xl font-bold text-slate-900">Request access for {selected.name}</h2>
            <p className="text-lg text-slate-600">
              The patient approves on their phone. The doctor then sees the full record for 24 hours.
            </p>
            <div className="max-w-md">
              <label htmlFor="dispatch-doctor-select" className="block text-base font-semibold text-slate-900 mb-2">
                Doctor who will see the patient
              </label>
              <select
                id="dispatch-doctor-select"
                value={doctorId}
                onChange={(e) => setDoctorId(e.target.value)}
                className="w-full h-12 rounded-md border border-slate-300 bg-white px-4 text-lg text-slate-900 focus:border-primary focus:outline-none"
              >
                {doctors.length === 0 && <option value="">{doctorsError ? "Couldn't load doctors" : "Loading doctors…"}</option>}
                {doctors.map((d) => <option key={d.id} value={d.id}>{d.display_name}</option>)}
              </select>
              {doctorsError && (
                <p className="mt-2 text-base text-red-700">
                  {doctorsError}{" "}
                  <button type="button" className="underline font-semibold" onClick={loadDoctors}>Retry</button>
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="lg" id="request-mobile-approval" disabled={!doctorId} onClick={() => setSent(true)}>
                Send access request to patient
              </Button>
              <Button size="lg" variant="outline" className="gap-2" onClick={() => setStep(2)}>
                <ArrowLeft className="h-5 w-5" /> Back
              </Button>
              {!doctorId && <span className="text-base text-slate-600">Choose a doctor first.</span>}
            </div>
          </div>
        )}

        {sent && selected && (
          <ConsentPollingCard
            patient={toPatient(selected)}
            doctorId={doctorId}
            doctorName={doctorName}
            onAddToQueue={reset}
            onCancel={reset}
          />
        )}
      </section>

      <BreakGlassSection patient={step >= 2 ? selected : null} />

      <NewPatientModal
        open={newPatientOpen}
        onClose={() => setNewPatientOpen(false)}
        onEnrolled={(name, mrn) => { setEnrolledInfo({ name, mrn }); setNewPatientOpen(false); reset(); }}
      />
    </div>
  );
}
