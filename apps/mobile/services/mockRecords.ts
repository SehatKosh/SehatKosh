// ─── Clinical Record Types & Live PostgreSQL Registry ────────────────────────
// Zero hardcoded dummy fixtures: all encounters originate from real Scribe OCR
// scans and real PostgreSQL API queries.

export type Medication = {
  name: string;
  form: string;
  strength: string;
  frequency: string;
  duration: string;
};

export type LabResultItem = {
  testName: string;
  value: string;
  unit?: string | null;
  referenceRange?: string | null;
  flag?: string;
};

export type ClinicalEncounter = {
  id: string;
  doctor: string;
  specialty: string;
  facility: string;
  date: string;
  dateISO: string;
  encounterType: string;
  sourceType?: string;
  verificationStatus?: string;
  tags: { label: string; color: "sky" | "emerald" | "amber" | "violet" }[];
  summary: string;
  soap: {
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
  };
  medications: Medication[];
  labObservations?: LabResultItem[];
  rawOcrText?: string;
  attachedDocument: boolean;
  documentS3Key?: string | null;
  fhirBundle?: Record<string, unknown>;
};

// ─── Live Records Cache ───────────────────────────────────────────────────────
const LIVE_RECORDS_CACHE = new Map<string, ClinicalEncounter>();

/** Register live encounters fetched or created via API for immediate navigation */
export function registerLiveEncounter(encounter: ClinicalEncounter): void {
  LIVE_RECORDS_CACHE.set(encounter.id, encounter);
}

export function registerLiveEncounters(encounters: ClinicalEncounter[]): void {
  LIVE_RECORDS_CACHE.clear();
  for (const encounter of encounters) {
    LIVE_RECORDS_CACHE.set(encounter.id, encounter);
  }
}

/** Look up a single encounter by ID from the live PostgreSQL cache. */
export function getEncounterById(id: string): ClinicalEncounter | undefined {
  return LIVE_RECORDS_CACHE.get(id);
}

/** Group encounters by month label (e.g. "December 2026") */
export function groupByMonth(
  records: ClinicalEncounter[]
): { month: string; encounters: ClinicalEncounter[] }[] {
  const map = new Map<string, ClinicalEncounter[]>();
  for (const record of records) {
    const [, month, year] = record.date.match(/(\w+ \d+), (\d+)/) ?? [];
    const label = month && year ? `${month.split(" ")[0]} ${year}` : "Other";
    if (!map.has(label)) map.set(label, []);
    map.get(label)!.push(record);
  }
  return Array.from(map.entries()).map(([month, encounters]) => ({
    month,
    encounters,
  }));
}
