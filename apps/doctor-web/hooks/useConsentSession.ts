"use client";

import { useState, useEffect, useCallback } from "react";
import { formatDuration } from "@/lib/utils";
import {
  checkConsent,
  requestConsentExtension,
  type ConsentCheckResult,
} from "@/lib/api-client";
import { currentProfileId, errorMessage } from "@/lib/session";

interface ConsentSession {
  isExpired: boolean;
  remainingMs: number;
  formatted: string;
  isWarning: boolean;
  /** Server-issued expiry (ISO); undefined until known. */
  expiresAt?: string;
  grantId?: string;
  isBreakGlass: boolean;
  /** Server message from /consent/check (e.g. "Consent revoked by patient"). */
  serverMessage?: string;
  error?: string;
  refresh: () => Promise<void>;
  requestExtension: (reason?: string) => Promise<{ ok: boolean; message: string }>;
}

const POLL_MS = 60_000;

/**
 * Tracks a consent grant using the server as the source of truth.
 *
 * - `expiresAt` may be passed when the caller already holds a server value
 *   (queue item / grant response / dossier.consent.expires_at).
 * - When `patientId` is given, GET /api/v1/consent/check is polled and its
 *   expires_at overrides the passed value (captures revoke/extension).
 * No client-side default duration is ever assumed.
 */
export function useConsentSession(
  expiresAt: string | undefined | null,
  onExpire?: () => void,
  opts: { patientId?: string; physicianId?: string } = {}
): ConsentSession {
  const { patientId } = opts;
  const [server, setServer] = useState<ConsentCheckResult | null>(null);
  const [error, setError] = useState<string | undefined>();

  const refresh = useCallback(async () => {
    if (!patientId) return;
    const physicianId = opts.physicianId || currentProfileId();
    if (!physicianId) return;
    try {
      setServer(await checkConsent(patientId, physicianId));
      setError(undefined);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [patientId, opts.physicianId]);

  useEffect(() => {
    if (!patientId) return;
    refresh();
    const id = setInterval(refresh, POLL_MS);
    return () => clearInterval(id);
  }, [patientId, refresh]);

  // Server check wins; inactive check means expired/revoked regardless of timestamp.
  const effectiveExpiry =
    server ? (server.active ? server.expires_at ?? undefined : undefined) : expiresAt ?? undefined;
  const serverInactive = server !== null && !server.active;

  const compute = useCallback(
    () => (effectiveExpiry ? new Date(effectiveExpiry).getTime() - Date.now() : 0),
    [effectiveExpiry]
  );
  const [remainingMs, setRemainingMs] = useState<number>(compute);
  const [hasExpiredFired, setHasExpiredFired] = useState(false);

  useEffect(() => {
    const tick = () => {
      const ms = serverInactive ? 0 : compute();
      setRemainingMs(ms);
      if (ms <= 0 && (effectiveExpiry || serverInactive) && !hasExpiredFired) {
        setHasExpiredFired(true);
        onExpire?.();
      }
    };
    tick();
    if (!effectiveExpiry) return;
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [compute, effectiveExpiry, serverInactive, onExpire, hasExpiredFired]);

  const grantId = server?.grant_id ?? undefined;

  const requestExtension = useCallback(
    async (reason?: string) => {
      if (!grantId) return { ok: false, message: "No consent grant to extend" };
      try {
        await requestConsentExtension(grantId, reason);
        return { ok: true, message: "Extension request sent to patient" };
      } catch (err) {
        return { ok: false, message: errorMessage(err) };
      }
    },
    [grantId]
  );

  const isExpired = remainingMs <= 0;
  const isWarning = !isExpired && remainingMs < 2 * 60 * 60 * 1000;

  return {
    isExpired,
    remainingMs: Math.max(0, remainingMs),
    formatted: isExpired ? "Expired" : formatDuration(remainingMs),
    isWarning,
    expiresAt: effectiveExpiry,
    grantId,
    isBreakGlass: Boolean(server?.is_break_glass),
    serverMessage: server?.message ?? undefined,
    error,
    refresh,
    requestExtension,
  };
}
