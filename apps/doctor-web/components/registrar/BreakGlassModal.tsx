"use client";

import React, { useEffect, useState } from "react";
import { ShieldOff, AlertTriangle, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import { searchPatientByCnic, submitBreakGlassOverride } from "@/lib/api-client";
import { ApiError, errorMessage, fetchDoctorProfiles, type SessionProfile } from "@/lib/session";

interface BreakGlassModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGranted: () => void;
  patientId?: string;
}

export function BreakGlassModal({ open, onOpenChange, onGranted, patientId }: BreakGlassModalProps) {
  const [physician, setPhysician] = useState("");
  const [justification, setJustification] = useState("");
  const [witnessId, setWitnessId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [granted, setGranted] = useState(false);
  const [grantExpiresAt, setGrantExpiresAt] = useState<string | undefined>();
  const [patientQuery, setPatientQuery] = useState("");
  const [doctors, setDoctors] = useState<SessionProfile[]>([]);
  const [doctorId, setDoctorId] = useState("");

  useEffect(() => {
    if (!open) return;
    fetchDoctorProfiles().then(setDoctors).catch(() => setDoctors([]));
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      // Validation (justification length, witness, names) is enforced by the backend;
      // its 422 detail is shown verbatim below.
      let targetPatientId = patientId;
      if (!targetPatientId) {
        if (!patientQuery.trim()) throw new Error("Enter the patient's CNIC or MRN.");
        try {
          targetPatientId = (await searchPatientByCnic(patientQuery.trim())).id;
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) throw new Error("No patient found for that CNIC/MRN.");
          throw err;
        }
      }

      const grant = await submitBreakGlassOverride({
        patient_id: targetPatientId,
        physician_id: doctorId || undefined,
        treating_physician_name: physician,
        witness_staff_id: witnessId,
        justification,
      });
      setGrantExpiresAt(grant.expires_at);
      setGranted(true);
      setTimeout(() => {
        onGranted();
        onOpenChange(false);
        setGranted(false);
      }, 1500);
    } catch (err: any) {
      setError(errorMessage(err) || "Failed to execute break-glass override.");
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (!loading) { onOpenChange(false); setGranted(false); setError(""); }
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleClose}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95">
          {/* Header */}
          <div className="flex items-start justify-between mb-5">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-xl bg-red-100 flex items-center justify-center shrink-0">
                <ShieldOff className="h-6 w-6 text-red-600" />
              </div>
              <div>
                <Dialog.Title className="text-base font-bold text-foreground">Emergency Break-Glass Access</Dialog.Title>
                <Dialog.Description className="text-xs text-red-600 font-semibold mt-0.5">
                  ⚠ This action is audited and flagged as high-priority
                </Dialog.Description>
              </div>
            </div>
            <Dialog.Close asChild>
              <button className="text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          {granted ? (
            <div className="text-center py-6 space-y-3">
              <div className="h-14 w-14 rounded-full bg-green-100 flex items-center justify-center mx-auto">
                <ShieldOff className="h-7 w-7 text-green-600" />
              </div>
              <p className="text-sm font-bold text-green-700">Emergency Access Granted</p>
              <p className="text-xs text-muted-foreground">
                {grantExpiresAt ? `Access until ${new Date(grantExpiresAt).toLocaleString()}.` : "Access granted."} Flagged CRITICAL in the audit log.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-xl mb-5">
                <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                <p className="text-xs text-red-700">
                  For emergency cases unable to consent via mobile. Immediate 2-hour access is granted and recorded in the immutable security audit ledger.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {!patientId && (
                  <div>
                    <label className="text-xs font-semibold text-foreground block mb-1.5">
                      Patient CNIC or MRN <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="bg-patient"
                      type="text"
                      value={patientQuery}
                      onChange={(e) => setPatientQuery(e.target.value)}
                      placeholder="XXXXX-XXXXXXX-X or MRN"
                      className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-red-300"
                    />
                  </div>
                )}

                <div>
                  <label className="text-xs font-semibold text-foreground block mb-1.5">Assign to Doctor</label>
                  <select
                    id="bg-doctor"
                    value={doctorId}
                    onChange={(e) => {
                      setDoctorId(e.target.value);
                      const d = doctors.find((x) => x.id === e.target.value);
                      if (d && !physician) setPhysician(d.display_name);
                    }}
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-red-300"
                  >
                    <option value="">— Select doctor (grant appears in their queue) —</option>
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>{d.display_name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-foreground block mb-1.5">
                    Treating ER Physician Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="bg-physician"
                    type="text"
                    value={physician}
                    onChange={(e) => setPhysician(e.target.value)}
                    placeholder="Dr. Full Name"
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-red-300"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground block mb-1.5">
                    Clinical Emergency Justification <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    id="bg-justification"
                    rows={3}
                    value={justification}
                    onChange={(e) => setJustification(e.target.value)}
                    placeholder="Describe the clinical emergency requiring immediate record access..."
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-red-300 resize-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground block mb-1.5">
                    Witness Staff ID <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="bg-witness"
                    type="text"
                    value={witnessId}
                    onChange={(e) => setWitnessId(e.target.value)}
                    placeholder="Staff badge ID (e.g. SHF-2891)"
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-red-300"
                  />
                </div>

                {error && <p role="alert" data-testid="bg-error" className="text-xs text-red-600">{error}</p>}

                <Button
                  type="submit"
                  variant="destructive"
                  className="w-full gap-2"
                  disabled={loading}
                  id="bg-submit"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldOff className="h-4 w-4" />}
                  Grant Emergency Access
                </Button>
              </form>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
