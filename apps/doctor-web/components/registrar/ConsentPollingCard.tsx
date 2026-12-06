"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { CheckCircle2, XCircle, Loader2, ArrowRight, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Patient } from "@/lib/mockData";
import {
  checkConsent,
  createConsentRequest,
  listConsentRequests,
  type ConsentRequestRecord,
} from "@/lib/api-client";
import { errorMessage } from "@/lib/session";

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
  const sentRef = useRef(false);

  const send = useCallback(async () => {
    setState("sending");
    setError("");
    try {
      const req = await createConsentRequest({ patient_id: patient.id, doctor_id: doctorId });
      setRequest(req);
      setState("pending");
    } catch (err) {
      setError(errorMessage(err));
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
        setError(errorMessage(err));
      }
    };
    const id = setInterval(poll, POLL_MS);
    return () => clearInterval(id);
  }, [state, request, patient.id, doctorId]);

  return (
    <div className="bg-white border border-border rounded-2xl overflow-hidden shadow-sm">
      {(state === "sending" || state === "pending") && (
        <div className="flex items-center gap-3 px-5 py-4 bg-amber-50 border-b border-amber-200">
          <span className="relative flex h-4 w-4 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex h-4 w-4 rounded-full bg-amber-500" />
          </span>
          <p className="text-sm font-semibold text-amber-800">
            {state === "sending"
              ? "Sending consent request…"
              : `Consent request sent to ${patient.name}'s SehatKosh app (${patient.phone})`}
          </p>
        </div>
      )}

      {state === "approved" && (
        <div className="flex items-center gap-3 px-5 py-4 bg-green-50 border-b border-green-200">
          <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
          <p className="text-sm font-semibold text-green-800">
            Approved by patient
            {expiresAt && <> · access until {new Date(expiresAt).toLocaleString()}</>}
          </p>
        </div>
      )}

      {(state === "denied" || state === "expired" || state === "error") && (
        <div className="flex items-center gap-3 px-5 py-4 bg-red-50 border-b border-red-200">
          <XCircle className="h-5 w-5 text-red-600 shrink-0" />
          <p className="text-sm font-semibold text-red-800">
            {state === "denied"
              ? "Request denied by patient"
              : state === "expired"
              ? "Request expired without a response"
              : `Could not send request: ${error}`}
          </p>
        </div>
      )}

      <div className="px-5 py-4 space-y-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{patient.name}</span>
          <span>·</span>
          <span>{patient.medicalId}</span>
          <span>·</span>
          <span>Assigned to {doctorName}</span>
        </div>

        {state === "pending" && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Waiting for patient response on SehatKosh mobile app…
            {error && <span className="ml-auto text-red-600">{error}</span>}
          </div>
        )}

        {state === "approved" && (
          <Button id="add-to-queue-btn" className="w-full gap-2" onClick={() => onAddToQueue(expiresAt)}>
            Confirm — {doctorName}&apos;s queue
            <ArrowRight className="h-4 w-4" />
          </Button>
        )}

        {(state === "denied" || state === "expired" || state === "error") && (
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1 text-xs" onClick={onCancel}>
              Cancel
            </Button>
            <Button className="flex-1 text-xs gap-1" onClick={send}>
              <Clock className="h-3 w-3" /> Resend Request
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
