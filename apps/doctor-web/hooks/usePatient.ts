import { useQuery } from "@tanstack/react-query";
import { getPatientDossier } from "@/lib/api-client";
import { currentProfileId } from "@/lib/session";
import {
  getPatientById,
  getEncountersByPatientId,
  getInteractionsByPatientId,
  type Patient,
  type Encounter,
  type DrugInteraction,
} from "@/lib/mockData";

export interface PatientDossier {
  patient: Patient;
  encounters: Encounter[];
  interactions: DrugInteraction[];
  locked?: boolean;
  reason?: string;
}

export function usePatient(patientId: string, physicianId: string = currentProfileId()) {
  return useQuery<PatientDossier, Error>({
    queryKey: ["patient", patientId, physicianId],
    queryFn: async () => {
      // Fetch live dossier through API client
      const dossierRes = await getPatientDossier(patientId, physicianId);

      // Fallback base patient object to preserve UI metrics
      const fallbackPatient = getPatientById(patientId) || {
        id: patientId,
        name: dossierRes.patient?.name || "Patient",
        initials: "PT",
        age: dossierRes.patient?.age || 30,
        gender: (dossierRes.patient?.gender === "Female" ? "Female" : "Male") as "Male" | "Female",
        bloodGroup: dossierRes.patient?.blood_group || "—",
        medicalId: dossierRes.patient?.mrn || `MRN-${patientId.slice(0, 8)}`,
        phone: dossierRes.patient?.phone_masked || "+92 300 0000000",
        allergies: [],
        chronicConditions: [],
        lastEncounterDate: new Date().toISOString().split("T")[0],
        lastEncounterReason: "Clinical Consultation",
        activeDrugCount: 1,
        hasContraindication: false,
        accessStatus: (dossierRes.consent?.status as any) || (dossierRes.locked ? "expired" : "active"),
        // Server grant only — no client-side default duration.
        accessExpiresAt: dossierRes.consent?.expires_at || "",
        vitalsStatus: "normal",
        lastHR: 76,
        lastSpO2: 98,
      };

      if (dossierRes.locked) {
        return {
          patient: {
            ...fallbackPatient,
            accessStatus: "expired",
          },
          encounters: [],
          interactions: [],
          locked: true,
          reason: dossierRes.reason || "Consent session expired",
        };
      }

      // If encounters were returned from live backend, map or merge
      const liveEncounters = (dossierRes.encounters && dossierRes.encounters.length > 0)
        ? dossierRes.encounters.map((enc: any, idx: number) => {
            const meds = (enc.fhir_bundle?.entry || [])
              .map((e: any) => e.resource)
              .filter((r: any) => r?.resourceType === "MedicationRequest" && r.medicationCodeableConcept?.text);
            const sn = enc.soap_notes || {};
            const assess = enc.soap_assessment || {};
            // encounter_date is a calendar date: parse it as local midnight (not UTC) and
            // only borrow the time from created_at when it falls on that same local day.
            const created = enc.created_at ? new Date(enc.created_at) : null;
            const localDay = created
              ? `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}-${String(created.getDate()).padStart(2, "0")}`
              : "";
            const date = !enc.encounter_date
              ? enc.created_at || new Date().toISOString()
              : localDay === enc.encounter_date
              ? enc.created_at
              : `${enc.encounter_date}T00:00:00`;
            return {
              id: enc.id || `live-enc-${idx}`,
              patientId,
              type: (enc.encounter_class === "TELEMETRY_SYNC"
                ? "wearable_summary"
                : meds.length > 0
                ? "prescription"
                : "soap_note") as Encounter["type"],
              date,
              physician: enc.physician_name || "Treating Physician",
              clinic: enc.facility_name || "Hospital Facility",
              summary: sn.assessment || assess.clinical_impression || assess.summary || enc.soap_subjective || "Clinical encounter recorded",
              drugs: meds.map((r: any) => r.medicationCodeableConcept.text),
              medicationDetails: meds.map((r: any) => ({
                name: r.medicationCodeableConcept.text,
                dosage: r.dosageInstruction?.[0]?.text || "",
              })),
              labDetails: (enc.fhir_bundle?.entry || [])
                .map((e: any) => e.resource)
                .filter((r: any) => r?.resourceType === "Observation" && r.category?.some((c: any) => c.coding?.some((cd: any) => cd.code === "laboratory")))
                .map((r: any) => ({
                  name: r.code?.text || "Lab",
                  value: r.valueQuantity ? `${r.valueQuantity.value} ${r.valueQuantity.unit || ""}`.trim() : r.valueString || "",
                  range: r.referenceRange?.[0]?.text || "",
                })),
              soap: {
                subjective: enc.soap_subjective ?? sn.subjective ?? "",
                objective: enc.soap_objective ?? sn.objective ?? "",
                assessment: sn.assessment || assess.clinical_impression || assess.summary || "",
                plan: enc.soap_plan ?? sn.plan ?? "",
              },
              status: enc.status,
              verification_status: enc.verification_status,
              source_type: enc.source_type,
              vitals_snapshot: enc.vitals_snapshot,
            };
          })
        : getEncountersByPatientId(patientId);

      const interactions = getInteractionsByPatientId(patientId);

      return {
        patient: {
          ...fallbackPatient,
          name: dossierRes.patient?.name || fallbackPatient.name,
          medicalId: dossierRes.patient?.mrn || fallbackPatient.medicalId,
          cnicMasked: dossierRes.patient?.cnic_masked || undefined,
          bloodGroup: dossierRes.patient?.blood_group || fallbackPatient.bloodGroup,
          accessStatus: dossierRes.consent?.status === "active" ? "active" : fallbackPatient.accessStatus,
          accessExpiresAt: dossierRes.consent?.expires_at ?? fallbackPatient.accessExpiresAt,
        },
        encounters: liveEncounters,
        interactions,
        locked: false,
      };
    },
    staleTime: 5 * 60 * 1000,
    enabled: Boolean(patientId),
    retry: false,
  });
}
