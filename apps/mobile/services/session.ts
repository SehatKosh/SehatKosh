/**
 * Active profile session (profile picker → identity headers).
 * Logout clears only the active profile; local records are never deleted here.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

export const ACTIVE_PROFILE_KEY = "@sehatkosh/active_profile";

export type ProfileRole =
  | "patient"
  | "doctor"
  | "registrar"
  | "hospital_admin"
  | "super_admin"
  | "researcher"
  | string;

export interface ActiveProfile {
  id: string;
  display_name: string;
  role: ProfileRole;
}

/** Legacy/env default used only before a profile is picked (and for migrating old data). */
export const FALLBACK_PROFILE_ID =
  process.env.EXPO_PUBLIC_DEFAULT_PATIENT_ID ||
  "33333333-3333-3333-3333-333333333331";

let cached: ActiveProfile | null = null;
let hydrated = false;

function isValid(p: unknown): p is ActiveProfile {
  const o = p as ActiveProfile;
  return !!o && typeof o.id === "string" && !!o.id && typeof o.display_name === "string" && typeof o.role === "string";
}

export async function loadActiveProfile(): Promise<ActiveProfile | null> {
  if (hydrated) return cached;
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_PROFILE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    cached = isValid(parsed) ? parsed : null;
  } catch {
    cached = null;
  }
  hydrated = true;
  return cached;
}

export function getActiveProfileSync(): ActiveProfile | null {
  return cached;
}

export async function setActiveProfile(p: ActiveProfile): Promise<void> {
  cached = { id: p.id, display_name: p.display_name, role: p.role };
  hydrated = true;
  await AsyncStorage.setItem(ACTIVE_PROFILE_KEY, JSON.stringify(cached));
}

export async function clearActiveProfile(): Promise<void> {
  cached = null;
  hydrated = true;
  await AsyncStorage.removeItem(ACTIVE_PROFILE_KEY);
}

export function getActiveProfileId(): string {
  return cached?.id || FALLBACK_PROFILE_ID;
}

const ROLE_HEADER: Record<string, string> = {
  patient: "X-Patient-Id",
  doctor: "X-Physician-Id",
  registrar: "X-Admin-Id",
  hospital_admin: "X-Admin-Id",
  super_admin: "X-Admin-Id",
  researcher: "X-Researcher-Id",
};

/** Identity headers for backend requests, derived from the selected profile. */
export function identityHeaders(profile: ActiveProfile | null = cached): Record<string, string> {
  if (!profile) return { "X-Patient-Id": FALLBACK_PROFILE_ID };
  const h: Record<string, string> = { "X-Actor-Id": profile.id };
  const roleHeader = ROLE_HEADER[profile.role];
  if (roleHeader) h[roleHeader] = profile.id;
  return h;
}
