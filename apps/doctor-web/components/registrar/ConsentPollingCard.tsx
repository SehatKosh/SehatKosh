"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { CheckCircle2, XCircle, Clock, Loader2, AlertCircle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Patient } from "@/lib/mockData";
import {
  checkConsent,
  createConsentRequest,
  listConsentRequests,
  type ConsentRequestRecord,
} from "@/lib/api-client";
import { friendlyError, formatDateTime, formatTime } from "@/lib/display";

type PollingState = "sending" | "pending" | "approved" | "denied" | "expired" | "error";

interface ConsentPollingCardProps {
  patient: Patient;
  doctorId: string;
  doctorName: string;
  onAddToQueue: (expiresAt?: string) => void;
  onCancel: () => void;
}

const POLL_MS = 3000;

/**
 * S3 flow: POST /api/v1/consent/requests, then poll GET /api/v1/consent/requests
 * until the patient approves/denies on mobile. Grant expiry is read from
 * GET /api/v1/consent/check — never computed client-side.
 */
export function ConsentPollingCard({
  patient,
  doctorId,
  doctorName,
  onAddToQueue,
  onCancel,
}: ConsentPollingCardProps) {
  const [state, setState] = useState<PollingState>("sending");
  const [request, setRequest] = useState<ConsentRequestRecord | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | undefined>();
  const [error, setError] = useState("");
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const sentRef = useRef(false);

  const send = useCallback(async () => {
    setState("sending");
    setError("");
    try {
      const req = await createConsentRequest({ patient_id: patient.id, doctor_id: doctorId });
      setRequest(req);
      setState("pending");
    } catch (err) {
      setError(friendlyError(err));
      setState("error");
    }
  }, [patient.id, doctorId]);

  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;
    send();
  }, [send]);

  useEffect(() => {
    if (state !== "pending" || !request) return;
    const poll = async () => {
      try {
        const rows = await listConsentRequests({ patient_id: patient.id, doctor_id: doctorId });
        setLastChecked(new Date().toISOString());
        setError("");
        const mine = rows.find((r) => r.id === request.id);
        if (!mine || mine.status === "pending") return;
        if (mine.status === "approved") {
          const chk = await checkConsent(patient.id, doctorId);
          setExpiresAt(chk.expires_at ?? undefined);
          setState("approved");
        } else if (mine.status === "denied") {
          setState("denied");
        } else {
          setState("expired");
        }
      } catch (err) {
        setError(friendlyError(err));
      }
    };
    const id = setInterval(poll, POLL_MS);
    return () => clearInterval(id);
  }, [state, request, patient.id, doctorId]);

  const name = patient.name || "the patient";

  if (state === "approved") {
    return (
      <section aria-live="polite" className="rounded-xl border-2 border-green-600 bg-green-50 p-8 space-y-5">
        <div className="flex items-start gap-4">
          <CheckCircle2 className="h-10 w-10 text-green-700 shrink-0" aria-hidden />
          <div className="space-y-2">
            <h3 className="text-3xl font-bold text-green-900">
              {expiresAt ? `Access granted until ${formatDateTime(expiresAt)}` : "Access granted"}
            </h3>
            <p className="text-lg text-green-900">
              {name} approved the request. {doctorName} can now open the record from the doctor queue.
            </p>
          </div>
        </div>
        <Button id="add-to-queue-btn" size="lg" onClick={() => onAddToQueue(expiresAt)}>
          Start over
        </Button>
      </section>
    );
  }

  if (state === "denied" || state === "expired") {
    return (
      <section aria-live="polite" className="rounded-xl border-2 border-slate-400 bg-white p-8 space-y-5">
        <div className="flex items-start gap-4">
          <XCircle className="h-10 w-10 text-slate-600 shrink-0" aria-hidden />
          <div className="space-y-2">
            <h3 className="text-3xl font-bold text-slate-900">
              {state === "denied" ? `${name} declined the request` : "The request expired"}
            </h3>
            <p className="text-lg text-slate-700">
              {state === "denied"
                ? "No access was given. Ask the patient before sending another request."
                : "The patient did not answer in time. You can send a new request."}
            </p>
          </div>
        </div>
        <div className="flex gap-3">
          <Button variant="outline" size="lg" onClick={onCancel}>Start over</Button>
          {state === "expired" && <Button size="lg" onClick={send}>Send a new request</Button>}
        </div>
      </section>
    );
  }

  if (state === "error") {
    return (
      <section role="alert" className="rounded-xl border-2 border-red-300 bg-white p-8 space-y-5">
        <div className="flex items-start gap-4">
          <AlertCircle className="h-10 w-10 text-red-600 shrink-0" aria-hidden />
          <div className="space-y-2">
            <h3 className="text-3xl font-bold text-slate-900">The request was not sent</h3>
            <p className="text-lg text-slate-700">{error} Try again.</p>
          </div>
        </div>
        <div className="flex gap-3">
          <Button variant="outline" size="lg" onClick={onCancel}>Cancel</Button>
          <Button size="lg" onClick={send} className="gap-2"><RotateCw className="h-5 w-5" /> Retry</Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-live="polite" className="rounded-xl border-2 border-amber-400 bg-amber-50 p-8 space-y-6">
      <div className="flex items-start gap-4">
        {state === "sending" ? (
          <Loader2 className="h-10 w-10 text-amber-700 animate-spin shrink-0" aria-hidden />
        ) : (
          <Clock className="h-10 w-10 text-amber-700 shrink-0" aria-hidden />
        )}
        <div className="space-y-2">
          <h3 className="text-3xl font-bold text-amber-950">
            {state === "sending" ? "Sending request…" : "Waiting for patient approval"}
          </h3>
          <p className="text-lg text-amber-950">
            {name} gets a notification in the SehatKosh app and approves it on their phone.
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-lg">
        <div>
          <dt className="text-base text-amber-900">Patient</dt>
          <dd className="font-semibold text-slate-900">{name}</dd>
        </div>
        <div>
          <dt className="text-base text-amber-900">Doctor</dt>
          <dd className="font-semibold text-slate-900">{doctorName}</dd>
        </div>
        <div>
          <dt className="text-base text-amber-900">Sent at</dt>
          <dd className="font-semibold text-slate-900 tabular-nums">{request ? formatTime(request.created_at) : "—"}</dd>
        </div>
      </dl>
      <p className="text-base text-amber-900 min-h-[24px]">
        {error
          ? `${error} Still trying every few seconds.`
          : lastChecked
            ? `Status checks every 3 seconds. Last checked ${formatTime(lastChecked)}.`
            : "Status checks every 3 seconds."}
      </p>
      <Button variant="outline" onClick={onCancel}>Cancel and start over</Button>
    </section>
  );
}
