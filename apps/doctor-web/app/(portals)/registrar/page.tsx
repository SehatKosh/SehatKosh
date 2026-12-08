"use client";

import React, { useEffect, useState } from "react";
import { UserCheck, ShieldOff, CheckCircle2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PatientLookup } from "@/components/registrar/PatientLookup";
import { ConsentPollingCard } from "@/components/registrar/ConsentPollingCard";
import { BreakGlassModal } from "@/components/registrar/BreakGlassModal";
import { NewPatientModal } from "@/components/registrar/NewPatientModal";
import type { Patient } from "@/lib/mockData";
import { getSessionProfile } from "@/lib/session";

type Stage = "lookup" | "polling" | "queued" | "enrolled";

export default function RegistrarPage() {
  const [stage, setStage] = useState<Stage>("lookup");
  const [dispatchedPatient, setDispatchedPatient] = useState<Patient | null>(null);
  const [dispatchedDoctorId, setDispatchedDoctorId] = useState("");
  const [dispatchedDoctorName, setDispatchedDoctorName] = useState("");
  const [grantExpiresAt, setGrantExpiresAt] = useState<string | undefined>();
  const [me, setMe] = useState("");
  useEffect(() => setMe(getSessionProfile()?.display_name ?? ""), []);
  const [breakGlassOpen, setBreakGlassOpen] = useState(false);
  const [newPatientOpen, setNewPatientOpen] = useState(false);
  const [enrolledInfo, setEnrolledInfo] = useState<{ name: string; mrn: string } | null>(null);

  const handleDispatch = (patient: Patient, doctorId: string, doctorName: string) => {
    setDispatchedPatient(patient);
    setDispatchedDoctorId(doctorId);
    setDispatchedDoctorName(doctorName);
    setStage("polling");
  };

  const handleAddToQueue = (expiresAt?: string) => {
    setGrantExpiresAt(expiresAt);
    setStage("queued");
  };
  const handleReset = () => { setStage("lookup"); setDispatchedPatient(null); };

  const handleEnrolled = (name: string, mrn: string) => {
    setEnrolledInfo({ name, mrn });
    setNewPatientOpen(false);
    setStage("enrolled");
  };

  return (
    <div className="p-6 max-w-2xl mx-auto w-full space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2.5 mb-0.5">
            <div className="h-8 w-8 rounded-lg bg-emerald-100 flex items-center justify-center">
              <UserCheck className="h-4 w-4 text-emerald-700" />
            </div>
            <h1 className="text-xl font-bold text-foreground">Patient Intake Desk</h1>
          </div>
          <p className="text-xs text-muted-foreground">
            {me || "Help Desk"} · Front Desk Intake Desk
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-2 text-xs border-emerald-200 text-emerald-700 hover:bg-emerald-50"
            onClick={() => setNewPatientOpen(true)}
            id="new-patient-btn"
          >
            <UserPlus className="h-3.5 w-3.5" />
            New Patient
          </Button>
          <Button
            variant="destructive"
            size="sm"
            className="gap-2 text-xs"
            onClick={() => setBreakGlassOpen(true)}
            id="break-glass-trigger"
          >
            <ShieldOff className="h-3.5 w-3.5" />
            Emergency Break-Glass
          </Button>
        </div>
      </div>

      {/* Stage: Lookup */}
      {stage === "lookup" && (
        <PatientLookup
          onDispatch={handleDispatch}
          onNewPatient={() => setNewPatientOpen(true)}
        />
      )}

      {/* Stage: Polling */}
      {stage === "polling" && dispatchedPatient && (
        <div className="space-y-4">
          <button onClick={handleReset} className="text-xs text-muted-foreground hover:text-foreground">← Back to search</button>
          <ConsentPollingCard
            patient={dispatchedPatient}
            doctorId={dispatchedDoctorId}
            doctorName={dispatchedDoctorName}
            onAddToQueue={handleAddToQueue}
            onCancel={handleReset}
          />
        </div>
      )}

      {/* Stage: Queued */}
      {stage === "queued" && dispatchedPatient && (
        <div className="bg-white border border-border rounded-2xl p-8 text-center space-y-4 shadow-sm">
          <div className="h-14 w-14 rounded-full bg-green-100 flex items-center justify-center mx-auto">
            <CheckCircle2 className="h-7 w-7 text-green-600" />
          </div>
          <div>
            <h2 className="text-base font-bold text-foreground">{dispatchedPatient.name ?? "Patient"} added to queue</h2>
            <p className="text-xs text-muted-foreground mt-1">
              Assigned to <strong>{dispatchedDoctorName || "—"}</strong>. <br />
              {grantExpiresAt ? (
                <>Access until <strong>{new Date(grantExpiresAt).toLocaleString()}</strong>.</>
              ) : (
                "Access window set by server."
              )}
            </p>
          </div>
          <Button onClick={handleReset} id="intake-another-btn">Intake Another Patient</Button>
        </div>
      )}

      {/* Stage: Enrolled (new patient created) */}
      {stage === "enrolled" && enrolledInfo && (
        <div className="bg-white border border-border rounded-2xl p-8 text-center space-y-4 shadow-sm">
          <div className="h-14 w-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto">
            <UserPlus className="h-7 w-7 text-emerald-600" />
          </div>
          <div>
            <h2 className="text-base font-bold text-foreground">{enrolledInfo.name} enrolled successfully</h2>
            <p className="text-xs text-muted-foreground mt-1">
              New SehatKosh Medical ID assigned: <strong className="font-clinical text-primary">{enrolledInfo.mrn}</strong>
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Patient can now be searched by MRN, CNIC, or phone number.
            </p>
          </div>
          <Button onClick={handleReset} id="intake-another-after-enroll-btn">Intake Another Patient</Button>
        </div>
      )}

      {/* Break-glass modal */}
      <BreakGlassModal
        open={breakGlassOpen}
        onOpenChange={setBreakGlassOpen}
        onGranted={() => setBreakGlassOpen(false)}
        patientId={dispatchedPatient?.id}
      />

      {/* New Patient modal */}
      <NewPatientModal
        open={newPatientOpen}
        onClose={() => setNewPatientOpen(false)}
        onEnrolled={handleEnrolled}
      />
    </div>
  );
}
