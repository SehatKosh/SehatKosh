/**
 * Per-profile personal health details (allergies, weight, conditions, medications,
 * demographics) persisted on-device so edits survive reopen/restart and never leak
 * across profiles.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

export const PROFILE_HEALTH_PREFIX = "@sehatkosh/profile_health_v1:";

export type AllergySeverity = "Mild" | "Moderate" | "Severe";

export interface StoredAllergy {
  id: string;
  allergen: string;
  reaction: string;
  severity: AllergySeverity;
}

export interface StoredMedication {
  name: string;
  dosage: string;
  frequency: string;
  timeOfDay?: string;
}

export interface StoredDemographics {
  age?: number | null;
  gender?: string | null;
  bloodGroup?: string | null;
  uhid?: string | null;
}

export interface StoredProfileHealth {
  allergies?: StoredAllergy[];
  weightKg?: number | null;
  conditions?: string[];
  medications?: StoredMedication[];
  demographics?: StoredDemographics;
  updatedAt?: string;
}

const keyFor = (profileId: string) => `${PROFILE_HEALTH_PREFIX}${profileId}`;

export async function loadProfileHealth(profileId: string): Promise<StoredProfileHealth> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(profileId));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as StoredProfileHealth) : {};
  } catch {
    return {};
  }
}

export async function saveProfileHealth(
  profileId: string,
  partial: StoredProfileHealth
): Promise<StoredProfileHealth> {
  const current = await loadProfileHealth(profileId);
  const next: StoredProfileHealth = {
    ...current,
    ...partial,
    demographics: partial.demographics
      ? { ...(current.demographics ?? {}), ...partial.demographics }
      : current.demographics,
    updatedAt: new Date().toISOString(),
  };
  await AsyncStorage.setItem(keyFor(profileId), JSON.stringify(next));
  return next;
}

/** Converts plain allergy names (e.g. from the backend) into stored allergy rows. */
export function allergiesFromNames(names: string[]): StoredAllergy[] {
  return names.map((n, i) => ({
    id: `seed-${i}-${n}`,
    allergen: n,
    reaction: "",
    severity: "Moderate",
  }));
}
