/**
 * Shared identity/session helper for doctor-web.
 *
 * The selected profile comes from GET /api/v1/profiles (login picker) and is
 * persisted in localStorage + cookies (middleware reads `sehatkosh_role`).
 * All backend calls derive identity headers from here — no hardcoded IDs.
 */

// Empty string = same-origin (requests go through the Next rewrite proxy).
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/+$/, "");

import type { UserRole } from "@sehatkosh/types";

export type BackendRole = UserRole;

export interface SessionProfile {
  id: string;
  display_name: string;
  role: BackendRole | string;
  facility_id?: string | null;
}

const STORAGE_KEY = "sehatkosh_profile";
const COOKIE_MAX_AGE = 86400;

/** Cookie role uses hyphens (middleware convention): super_admin -> super-admin. */
export function toCookieRole(role: string): string {
  return role.replace(/_/g, "-");
}

export function getSessionProfile(): SessionProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return p && typeof p.id === "string" ? (p as SessionProfile) : null;
  } catch {
    return null;
  }
}

export function setSessionProfile(p: SessionProfile): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  document.cookie = `sehatkosh_role=${toCookieRole(p.role)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
  document.cookie = `sehatkosh_profile_id=${encodeURIComponent(p.id)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

export function clearSessionProfile(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(STORAGE_KEY);
  document.cookie = "sehatkosh_role=; path=/; max-age=0";
  document.cookie = "sehatkosh_profile_id=; path=/; max-age=0";
}

/** Profile id of the signed-in user, or "" if none selected. */
export function currentProfileId(): string {
  return getSessionProfile()?.id ?? "";
}

/**
 * Identity headers for the selected profile. Always sends X-Actor-Id plus the
 * role-specific header the backend's require_profile() prefers.
 */
export function identityHeaders(): Record<string, string> {
  const p = getSessionProfile();
  if (!p) return {};
  const h: Record<string, string> = { "X-Actor-Id": p.id };
  switch (p.role) {
    case "doctor":
      h["X-Physician-Id"] = p.id;
      break;
    case "registrar":
    case "hospital_admin":
    case "super_admin":
      h["X-Admin-Id"] = p.id;
      break;
    case "researcher":
      h["X-Researcher-Id"] = p.id;
      break;
    case "patient":
      h["X-Patient-Id"] = p.id;
      break;
  }
  if (p.facility_id) h["X-Facility-ID"] = p.facility_id;
  return h;
}

// ─── Errors ──────────────────────────────────────────────────────────────────

/** Thrown when the backend cannot be reached at all (network/CORS/DNS). */
export class BackendUnreachableError extends Error {
  constructor(cause?: unknown) {
    super(`Backend unreachable at ${API_BASE_URL}`);
    this.name = "BackendUnreachableError";
    (this as any).cause = cause;
  }
}

/** Thrown for non-2xx responses; message is the backend's validation detail. */
export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(status: number, detail: unknown) {
    super(formatApiDetail(status, detail));
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** Flatten FastAPI `detail` (string | 422 list) into a readable message. */
export function formatApiDetail(status: number, detail: unknown): string {
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d: any) => {
        const field = Array.isArray(d?.loc) ? d.loc.filter((x: any) => x !== "body").join(".") : "";
        return field ? `${field}: ${d?.msg ?? "invalid"}` : String(d?.msg ?? d);
      })
      .join("; ");
  }
  return `Request failed (HTTP ${status})`;
}

type Listener = (down: boolean) => void;
const listeners = new Set<Listener>();
let backendDown = false;

export function onBackendStatus(fn: Listener): () => void {
  listeners.add(fn);
  fn(backendDown);
  return () => {
    listeners.delete(fn);
  };
}

function setBackendDown(down: boolean) {
  if (down === backendDown) return;
  backendDown = down;
  listeners.forEach((l) => l(down));
}

/**
 * fetch wrapper: prefixes API_BASE_URL, attaches identity headers, raises
 * BackendUnreachableError on network failure and ApiError on non-2xx.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    ...identityHeaders(),
    ...((init.headers as Record<string, string>) || {}),
  };
  if (init.body && typeof init.body === "string" && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { cache: "no-store", ...init, headers });
  } catch (err) {
    setBackendDown(true);
    throw new BackendUnreachableError(err);
  }
  setBackendDown(false);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (body as any)?.detail);
  }
  return res;
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init);
  return (await res.json()) as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof BackendUnreachableError) return "Backend unreachable — check that the API is running.";
  if (err instanceof Error) return err.message;
  return String(err);
}

export async function fetchProfiles(): Promise<SessionProfile[]> {
  return apiJson<SessionProfile[]>("/api/v1/profiles", { headers: {} });
}

export async function fetchProfileDetail(id: string): Promise<SessionProfile> {
  return apiJson<SessionProfile>(`/api/v1/profiles/${encodeURIComponent(id)}`);
}

/** Doctor profiles (real backend ids) for dispatch / break-glass pickers. */
export async function fetchDoctorProfiles(): Promise<SessionProfile[]> {
  return (await fetchProfiles()).filter((p) => p.role === "doctor");
}
