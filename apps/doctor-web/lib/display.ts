/**
 * Display helpers shared by the portal screens: plain-language errors,
 * defensive PII masking and readable dates. UI-only; no API calls.
 */
import { ApiError, BackendUnreachableError } from "@/lib/session";

/** Turn any thrown error into a short sentence a non-technical viewer understands. */
export function friendlyError(err: unknown): string {
  if (err instanceof BackendUnreachableError) return "Couldn't reach the server.";
  if (err instanceof ApiError) {
    if (err.status === 401 || err.status === 403) return "Your profile isn't allowed to do this.";
    if (err.status === 404) return "Nothing was found.";
    if (err.status === 409) return "This was already done.";
    if (err.status === 422 || err.status === 400) return "Some details are missing or not valid.";
    if (err.status >= 500) return "The server had a problem.";
  }
  if (err instanceof TypeError) return "Couldn't reach the server.";
  return "Something went wrong.";
}

/**
 * CNIC as `37405-*******-1`. Values from the server are already masked; this is a
 * safety net so a raw 13-digit CNIC can never reach the screen.
 */
export function maskCnic(value?: string | null): string {
  if (!value) return "Not on file";
  if (value.includes("*")) return value;
  const d = value.replace(/\D/g, "");
  if (d.length === 13) return `${d.slice(0, 5)}-*******-${d.slice(12)}`;
  return "Hidden";
}

/** Phone as `0300-***0000`. Same safety-net rule as maskCnic. */
export function maskPhone(value?: string | null): string {
  if (!value) return "Not on file";
  if (value.includes("*")) return value;
  const d = value.replace(/\D/g, "");
  if (d.length >= 10) return `${d.slice(0, 4)}-***${d.slice(-4)}`;
  return "Hidden";
}

/** Digits of a CNIC in canonical dashed form, or null when the input is not a full CNIC. */
export function normalizeCnic(input: string): string | null {
  const d = input.replace(/[\s-]/g, "");
  if (!/^\d{13}$/.test(d)) return null;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** "23 h 41 m" style remaining time; null when expired or unknown. */
export function remainingLabel(iso?: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h} h ${m} m` : `${m} m`;
}

export function initials(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((p) => p[0]).join("") || "?").toUpperCase();
}
