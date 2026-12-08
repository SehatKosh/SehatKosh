"use client";

import React, { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, CheckCircle2, XCircle, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Patient } from "@/lib/mockData";
import {
  createConsentRequest,
  listConsentRequests,
  requestConsentExtension,
  type ConsentRequestRecord,
} from "@/lib/api-client";
import { currentProfileId } from "@/lib/session";
import { friendlyError, formatTime } from "@/lib/display";

interface RequestAccessModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preselectedPatient?: Patient;
  /** Existing grant id: sends an extension request instead of a new one. */
  grantId?: string;
}

type State = "ready" | "sending" | "waiting" | "approved" | "declined" | "error";

/**
 * Doctor asks the patient (on their phone) for access again. Uses the real
 * consent request endpoints and polls the request status every 3 seconds.
 */
export function RequestAccessModal({ open, onOpenChange, preselectedPatient, grantId }: RequestAccessModalProps) {
  const [state, setState] = useState<State>("ready");
  const [error, setError] = useState("");
  const [request, setRequest] = useState<ConsentRequestRecord | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => { if (timer.current) clearInterval(timer.current); timer.current = null; };

  useEffect(() => {
    if (!open) { stop(); setState("ready"); setError(""); setRequest(null); }
    return stop;
  }, [open]);

  const send = async () => {
    if (!preselectedPatient) return;
    setState("sending");
    setError("");
    try {
      const doctorId = currentProfileId();
      const req = grantId
        ? await requestConsentExtension(grantId, "Doctor needs more time")
        : await createConsentRequest({ patient_id: preselectedPatient.id, doctor_id: doctorId });
      setRequest(req);
      setState("waiting");
      stop();
      timer.current = setInterval(async () => {
        try {
          const rows = await listConsentRequests({ patient_id: preselectedPatient.id, doctor_id: doctorId });
          const mine = rows.find((r) => r.id === req.id);
          if (!mine || mine.status === "pending") return;
          stop();
          setState(mine.status === "approved" ? "approved" : "declined");
        } catch {
          // keep polling; a transient failure is not a decision
        }
      }, 3000);
    } catch (err) {
      setError(friendlyError(err));
      setState("error");
    }
  };

  const name = preselectedPatient?.name ?? "this patient";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-900/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[min(92vw,560px)] rounded-xl bg-white p-8 space-y-5 border border-slate-200">
          <Dialog.Title className="text-2xl font-bold text-slate-900">
            {grantId ? "Request more time" : "Request access"} for {name}
          </Dialog.Title>

          {(state === "ready" || state === "sending" || state === "error") && (
            <>
              <Dialog.Description className="text-lg text-slate-700">
                The patient gets a notification on their phone. If they approve, you can open the record for another 24 hours.
              </Dialog.Description>
              {error && <p role="alert" className="text-lg text-red-700">{error} The request was not sent.</p>}
              <div className="flex justify-end gap-3">
                <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button onClick={send} disabled={state === "sending" || !preselectedPatient} className="gap-2" id="request-access-send">
                  {state === "sending" && <Loader2 className="h-5 w-5 animate-spin" />}
                  Send request to patient
                </Button>
              </div>
            </>
          )}

          {state === "waiting" && (
            <div aria-live="polite" className="rounded-lg border-2 border-amber-400 bg-amber-50 p-5 flex gap-3">
              <Clock className="h-7 w-7 text-amber-700 shrink-0" aria-hidden />
              <div>
                <p className="text-xl font-semibold text-amber-950">Waiting for patient approval</p>
                <p className="text-base text-amber-900">Sent at {formatTime(request?.created_at)}. Status checks every 3 seconds.</p>
              </div>
            </div>
          )}

          {state === "approved" && (
            <div aria-live="polite" className="rounded-lg border-2 border-green-600 bg-green-50 p-5 flex gap-3">
              <CheckCircle2 className="h-7 w-7 text-green-700 shrink-0" aria-hidden />
              <p className="text-xl font-semibold text-green-900">{name} approved. Reload the page to open the record.</p>
            </div>
          )}

          {state === "declined" && (
            <div aria-live="polite" className="rounded-lg border-2 border-slate-400 bg-white p-5 flex gap-3">
              <XCircle className="h-7 w-7 text-slate-600 shrink-0" aria-hidden />
              <p className="text-xl font-semibold text-slate-900">The patient declined or the request expired.</p>
            </div>
          )}

          {(state === "waiting" || state === "approved" || state === "declined") && (
            <div className="flex justify-end gap-3">
              {state === "approved" && <Button onClick={() => window.location.reload()}>Reload</Button>}
              <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
