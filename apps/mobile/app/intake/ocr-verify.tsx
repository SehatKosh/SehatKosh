import BottomSheet, {
  BottomSheetFooter,
  BottomSheetFooterProps,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from "@gorhom/bottom-sheet";
import { router, useLocalSearchParams } from "expo-router";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  FlaskConical,
  Info,
  Plus,
  Trash2,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePatient } from "../../context/PatientContext";
import { useTheme } from "../../context/ThemeContext";
import {
  CreateEncounterPayload,
  DEFAULT_PATIENT_ID,
  saveEncounter,
  uploadAttachment,
} from "../../services/apiClient";
import {
  buildNormativeFhirBundle,
  LabFlag,
  StructuredClinicalExtraction,
  StructuredLabObservation,
  StructuredMedication,
} from "../../services/ocrStructurer";

const ALLERGY_SYNONYMS: Record<string, string[]> = {
  penicillin: [
    "penicillin",
    "amoxicillin",
    "amoxil",
    "augmentin",
    "ampicillin",
    "piperacillin",
    "co-amoxiclav",
  ],
  sulfa: [
    "sulfa",
    "sulfamethoxazole",
    "bactrim",
    "septran",
    "sulfasalazine",
    "cotrimoxazole",
  ],
};

function parseJsonParam<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function OcrVerifyScreen() {
  const params = useLocalSearchParams<{
    imageUri?: string;
    originalFileUri?: string;
    fileName?: string;
    mimeType?: string;
    isPdf?: string;
    pdfRasterized?: string;
    rawOcrText?: string;
    requestIds?: string;
    truncated?: string;
    structuredExtraction?: string;
  }>();

  const sheetRef = useRef<BottomSheet>(null);
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { patient, refreshRecords } = usePatient();

  const isPdf = params.isPdf === "true";
  const pdfRasterized = params.pdfRasterized !== "false";
  const isTruncated = params.truncated === "true";
  const requestIds = useMemo(
    () => parseJsonParam<string[]>(params.requestIds, []),
    [params.requestIds]
  );

  const initialExtraction = useMemo(
    () =>
      parseJsonParam<StructuredClinicalExtraction>(
        params.structuredExtraction,
        {
          document_type: isPdf ? "LAB_REPORT" : "PRESCRIPTION",
          facility_or_clinic: null,
          doctor_name: null,
          visit_date: new Date().toISOString().split("T")[0],
          chief_complaint_or_diagnosis: [],
          vitals: {
            blood_pressure: null,
            heart_rate_bpm: null,
            temperature_f: null,
            spo2_percent: null,
            weight_kg: null,
          },
          medications: [],
          lab_observations: [],
          clinical_notes: params.rawOcrText || null,
          requires_manual_review: false,
        }
      ),
    [params.structuredExtraction, params.rawOcrText, isPdf]
  );

  const [rawOcrText, setRawOcrText] = useState<string>(
    params.rawOcrText || initialExtraction.clinical_notes || ""
  );
  const [doctorName, setDoctorName] = useState<string>(
    initialExtraction.doctor_name || ""
  );
  const [facilityName, setFacilityName] = useState<string>(
    initialExtraction.facility_or_clinic || ""
  );
  const [visitDate, setVisitDate] = useState<string>(
    initialExtraction.visit_date || new Date().toISOString().split("T")[0]
  );
  const [medications, setMedications] = useState<StructuredMedication[]>(
    initialExtraction.medications
  );
  const [labObservations, setLabObservations] = useState<
    StructuredLabObservation[]
  >(initialExtraction.lab_observations);
  const [acknowledged, setAcknowledged] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setRawOcrText(params.rawOcrText || initialExtraction.clinical_notes || "");
    setDoctorName(initialExtraction.doctor_name || "");
    setFacilityName(initialExtraction.facility_or_clinic || "");
    setVisitDate(
      initialExtraction.visit_date || new Date().toISOString().split("T")[0]
    );
    setMedications(initialExtraction.medications);
    setLabObservations(initialExtraction.lab_observations);
  }, [initialExtraction, params.rawOcrText]);

  const snapPoints = useMemo(() => ["62%", "94%"], []);

  // Count [illegible] markers across raw text and medications
  const illegibleCount = useMemo(() => {
    const matches = rawOcrText.match(/\[illegible\]/gi);
    const medFlags = medications.filter((m) => m.has_illegible_part).length;
    return (matches ? matches.length : 0) + medFlags;
  }, [rawOcrText, medications]);

  // Dynamic allergy collision detection against PatientContext.patient.allergies
  const allergyCollisions = useMemo(() => {
    const hits: Array<{ medication: string; allergy: string }> = [];
    for (const med of medications) {
      const medLower = med.name.toLowerCase().trim();
      if (!medLower) continue;

      for (const allergy of patient.allergies) {
        const allergyLower = allergy.toLowerCase();
        const directMatch = medLower.includes(allergyLower.split(" ")[0]);
        let synonymMatch = false;
        for (const [key, drugs] of Object.entries(ALLERGY_SYNONYMS)) {
          if (
            allergyLower.includes(key) &&
            drugs.some((d) => medLower.includes(d))
          ) {
            synonymMatch = true;
            break;
          }
        }
        if (directMatch || synonymMatch) {
          hits.push({ medication: med.name, allergy });
        }
      }
    }
    return hits;
  }, [medications, patient.allergies]);

  const hasContraindication = allergyCollisions.length > 0;
  const isSaveDisabled = hasContraindication && !acknowledged;

  const expandForInput = () => sheetRef.current?.snapToIndex(1);

  const removeMedication = (index: number) =>
    setMedications((current) => current.filter((_, i) => i !== index));

  const removeLab = (index: number) =>
    setLabObservations((current) => current.filter((_, i) => i !== index));

  const handleSaveRecord = useCallback(async () => {
    if (isSaveDisabled || isSaving) return;
    setIsSaving(true);

    try {
      const patientId = DEFAULT_PATIENT_ID;
      const todayISO = new Date().toISOString().split("T")[0];
      const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(visitDate.trim())
        ? visitDate.trim()
        : todayISO;

      const updatedExtraction: StructuredClinicalExtraction = {
        ...initialExtraction,
        doctor_name: doctorName.trim() || null,
        facility_or_clinic: facilityName.trim() || null,
        visit_date: cleanDate,
        medications: medications.filter((m) => m.name.trim().length > 0),
        lab_observations: labObservations.filter(
          (l) => l.test_name.trim().length > 0 && l.value.trim().length > 0
        ),
        clinical_notes: rawOcrText.trim() || null,
        requires_manual_review: illegibleCount > 0 || isTruncated,
      };

      const fhirBundle = buildNormativeFhirBundle(
        patientId,
        updatedExtraction,
        rawOcrText,
        requestIds,
        patient.fullName
      );

      const medsSummary = updatedExtraction.medications
        .map((m) =>
          `${m.name} ${m.strength ?? ""} (${m.dosage_frequency ?? "As directed"}${
            m.duration ? ` x ${m.duration}` : ""
          })`.trim()
        )
        .join("; ");

      const labsSummary = updatedExtraction.lab_observations
        .map((l) =>
          `${l.test_name}: ${l.value}${l.unit ? ` ${l.unit}` : ""}${
            l.flag !== "UNKNOWN" ? ` [${l.flag}]` : ""
          }`
        )
        .join("; ");

      const payload: CreateEncounterPayload = {
        patient_id: patientId,
        physician_name:
          updatedExtraction.doctor_name || "Self-Logged / Attending Physician",
        facility_name:
          updatedExtraction.facility_or_clinic || "SehatKosh Mobile Intake",
        encounter_date: cleanDate,
        source_type: "PATIENT_MOBILE_OCR",
        verification_status: "PATIENT_CONFIRMED",
        encounter_class: "HOME_SCAN",
        status: "FINALIZED",
        vitals_snapshot:
          updatedExtraction.vitals as unknown as Record<string, unknown>,
        soap_subjective:
          updatedExtraction.chief_complaint_or_diagnosis.join(", ") ||
          `Patient-confirmed ${updatedExtraction.document_type
            .toLowerCase()
            .replace("_", " ")} upload.`,
        soap_objective:
          labsSummary ||
          rawOcrText.trim() ||
          `Digitized ${updatedExtraction.medications.length} medication entries.`,
        soap_assessment: {
          summary: `${updatedExtraction.document_type} digitized via Scribe OCR and confirmed by patient`,
          diagnoses: updatedExtraction.chief_complaint_or_diagnosis,
        },
        soap_plan:
          medsSummary ||
          updatedExtraction.clinical_notes ||
          "Follow clinical instructions from verified document.",
        soap_notes: {
          subjective:
            updatedExtraction.chief_complaint_or_diagnosis.join(", ") ||
            "Patient-confirmed OCR scan.",
          objective: rawOcrText.trim() || labsSummary,
          assessment: updatedExtraction.document_type,
          plan: medsSummary || updatedExtraction.clinical_notes || "",
        },
        fhir_bundle: fhirBundle,
      };

      const savedEncounter = await saveEncounter(payload);

      const attachmentUri = params.originalFileUri || params.imageUri;
      if (attachmentUri) {
        const defaultName = isPdf
          ? `lab_report_${Date.now()}.pdf`
          : `prescription_${Date.now()}.jpg`;
        await uploadAttachment({
          encounterId: savedEncounter.id,
          fileUri: attachmentUri,
          mimeType:
            params.mimeType || (isPdf ? "application/pdf" : "image/jpeg"),
          fileName: params.fileName || defaultName,
          modalityCategory: isPdf ? "LAB_REPORT_PDF" : "PRESCRIPTION_IMAGE",
        });
      }

      await refreshRecords();

      router.replace({
        pathname: "/(tabs)/records",
        params: { saved: "1" },
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to persist encounter. Please try again.";
      Alert.alert("Encounter Save Error", message);
    } finally {
      setIsSaving(false);
    }
  }, [
    isSaveDisabled,
    isSaving,
    visitDate,
    initialExtraction,
    doctorName,
    facilityName,
    medications,
    labObservations,
    rawOcrText,
    illegibleCount,
    isTruncated,
    requestIds,
    patient.fullName,
    params.originalFileUri,
    params.imageUri,
    params.mimeType,
    params.fileName,
    isPdf,
    refreshRecords,
  ]);

  const renderFooter = useCallback(
    (props: BottomSheetFooterProps) => (
      <BottomSheetFooter {...props} bottomInset={0}>
        <View
          style={[
            styles.footerBar,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          {isSaveDisabled && (
            <Text style={styles.disabledWarningText}>
              Acknowledge allergy conflict to proceed
            </Text>
          )}
          <TouchableOpacity
            disabled={isSaveDisabled || isSaving}
            onPress={handleSaveRecord}
            activeOpacity={0.8}
            style={[
              styles.saveBtn,
              {
                backgroundColor:
                  !isSaveDisabled && !isSaving
                    ? "#0284C7"
                    : isDark
                    ? "rgba(255,255,255,0.08)"
                    : "#E2E8F0",
              },
            ]}
          >
            {isSaving ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <CheckCircle2
                color={!isSaveDisabled ? "#FFFFFF" : colors.textMuted}
                size={18}
              />
            )}
            <Text
              style={[
                styles.saveBtnText,
                {
                  color:
                    !isSaveDisabled && !isSaving ? "#FFFFFF" : colors.textMuted,
                },
              ]}
            >
              {isSaving
                ? "Saving to EMR & S3 Vault..."
                : `Confirm & Save (${medications.length} meds · ${labObservations.length} labs)`}
            </Text>
          </TouchableOpacity>
        </View>
      </BottomSheetFooter>
    ),
    [
      insets.bottom,
      isSaveDisabled,
      isSaving,
      medications.length,
      labObservations.length,
      handleSaveRecord,
      colors,
      isDark,
    ]
  );

  const topPadding = Math.max(insets.top, 16) + 8;

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas }]}>
      {/* Top Header */}
      <View style={[styles.headerRow, { paddingTop: topPadding }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.closeTouchTarget}
        >
          <X color={colors.textPrimary} size={22} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          Verify extracted details
        </Text>
        <View style={styles.closeTouchTarget} />
      </View>

      {/* Document / Image Preview */}
      <Pressable
        onPress={() => sheetRef.current?.snapToIndex(0)}
        style={[
          styles.previewContainer,
          {
            backgroundColor: colors.surfaceElevated,
            borderColor: colors.border,
          },
        ]}
      >
        {params.imageUri ? (
          <Image
            source={{ uri: params.imageUri }}
            resizeMode="contain"
            style={styles.previewImage}
          />
        ) : (
          <View style={styles.previewFallback}>
            <FileText size={40} color="#0284C7" />
            <Text
              style={[
                styles.previewFallbackTitle,
                { color: colors.textPrimary, marginTop: 10 },
              ]}
            >
              {params.fileName || "PDF Medical Report"}
            </Text>
            <Text
              style={[
                styles.previewFallbackSub,
                { color: colors.textSecondary, textAlign: "center" },
              ]}
            >
              {!pdfRasterized
                ? "PDF will be archived in S3 Vault. Enter or paste key notes below."
                : "Tap to collapse verification sheet"}
            </Text>
          </View>
        )}
        <View style={styles.tapPill}>
          <Text style={styles.tapPillText}>Tap preview to collapse form</Text>
        </View>
      </Pressable>

      {/* Verification Bottom Sheet */}
      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        enablePanDownToClose={false}
        backgroundStyle={{
          backgroundColor: colors.surface,
          borderRadius: 24,
          borderWidth: 1,
          borderColor: colors.border,
        }}
        handleIndicatorStyle={{
          backgroundColor: isDark ? "rgba(255,255,255,0.25)" : "#CBD5E1",
          width: 48,
        }}
        footerComponent={renderFooter}
      >
        <BottomSheetScrollView
          contentContainerStyle={[
            styles.sheetScrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 120 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Warning Banners for Truncated / [illegible] / Non-Rasterized PDF */}
          {(isTruncated || illegibleCount > 0 || (isPdf && !pdfRasterized)) && (
            <View
              style={[
                styles.noticeCard,
                {
                  backgroundColor: isDark
                    ? "rgba(245, 158, 11, 0.12)"
                    : "#FEF3C7",
                  borderColor: isDark ? "rgba(245, 158, 11, 0.3)" : "#FDE68A",
                },
              ]}
            >
              <Info color="#D97706" size={18} />
              <View style={styles.noticeContent}>
                <Text style={styles.noticeTitle}>MANUAL REVIEW REQUIRED</Text>
                <Text
                  style={[
                    styles.noticeBody,
                    { color: isDark ? "#FCD34D" : "#B45309" },
                  ]}
                >
                  {isPdf && !pdfRasterized
                    ? "Running in Expo Go — PDF rasterization is unavailable. The raw PDF will still upload to S3 Vault; type or paste notes below."
                    : isTruncated
                    ? "OCR output was truncated by length limit. Verify missing lines against the document."
                    : `${illegibleCount} [illegible] marker(s) detected in handwriting. Edit the bilingual text or fields below before saving.`}
                </Text>
              </View>
            </View>
          )}

          {/* Allergy Collision Alert */}
          {hasContraindication && (
            <View
              style={[
                styles.contraCard,
                {
                  backgroundColor: isDark
                    ? "rgba(239, 68, 68, 0.12)"
                    : "#FEF2F2",
                  borderColor: isDark ? "rgba(239, 68, 68, 0.3)" : "#FECDD3",
                },
              ]}
            >
              <View style={styles.contraRow}>
                <AlertTriangle color="#EF4444" size={20} />
                <View style={styles.contraContent}>
                  <Text style={styles.contraBadge}>
                    ALLERGY COLLISION DETECTED
                  </Text>
                  <Text
                    style={[
                      styles.contraText,
                      { color: isDark ? "#FCA5A5" : "#B91C1C" },
                    ]}
                  >
                    {allergyCollisions
                      .map((c) => `${c.medication} conflicts with ${c.allergy}`)
                      .join(". ")}
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setAcknowledged((v) => !v)}
                style={styles.ackRow}
                activeOpacity={0.7}
              >
                <View
                  style={[
                    styles.ackBox,
                    {
                      borderColor: acknowledged ? "#EF4444" : colors.border,
                      backgroundColor: acknowledged ? "#EF4444" : colors.surface,
                    },
                  ]}
                >
                  {acknowledged && <Check color="#FFFFFF" size={14} />}
                </View>
                <Text
                  style={[
                    styles.ackText,
                    { color: isDark ? "#FCA5A5" : "#B91C1C" },
                  ]}
                >
                  I acknowledge this allergy warning.
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Raw Bilingual OCR Review Card (UTF-8 RTL/LTR) */}
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Raw Bilingual OCR Text (English / Urdu)
          </Text>
          <View
            style={[
              styles.ocrTextCard,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor:
                  illegibleCount > 0 ? "#F59E0B" : colors.border,
              },
            ]}
          >
            <BottomSheetTextInput
              value={rawOcrText}
              onChangeText={setRawOcrText}
              onFocus={expandForInput}
              multiline
              textAlignVertical="top"
              placeholder="Extracted Urdu & English text appears here..."
              placeholderTextColor={colors.textMuted}
              style={[
                styles.ocrTextInput,
                {
                  color: colors.textPrimary,
                  writingDirection: "auto",
                },
              ]}
            />
          </View>

          {/* Visit Metadata */}
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, marginTop: 14 },
            ]}
          >
            Encounter Metadata
          </Text>
          <View style={styles.metaGrid}>
            <BottomSheetTextInput
              value={doctorName}
              onChangeText={setDoctorName}
              onFocus={expandForInput}
              placeholder="Doctor Name (e.g. Dr. Tariq Khan)"
              placeholderTextColor={colors.textMuted}
              style={[
                styles.medInput,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
            <View style={styles.medInputsRow}>
              <BottomSheetTextInput
                value={facilityName}
                onChangeText={setFacilityName}
                onFocus={expandForInput}
                placeholder="Hospital / Clinic"
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.medInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    flex: 1,
                  },
                ]}
              />
              <BottomSheetTextInput
                value={visitDate}
                onChangeText={setVisitDate}
                onFocus={expandForInput}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.medInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    width: 118,
                  },
                ]}
              />
            </View>
          </View>

          {/* Medications Editor */}
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, marginTop: 18 },
            ]}
          >
            Extracted Medications ({medications.length})
          </Text>

          {medications.map((medication, index) => (
            <View
              key={`med-${index}`}
              style={[
                styles.medCard,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: medication.has_illegible_part
                    ? "#F59E0B"
                    : colors.border,
                },
              ]}
            >
              <View style={styles.medCardHeader}>
                <View style={styles.medHeaderLeft}>
                  <Text
                    style={[
                      styles.medNumberText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Medication {index + 1}
                  </Text>
                  {medication.has_illegible_part && (
                    <View style={styles.illegibleBadge}>
                      <Text style={styles.illegibleBadgeText}>[illegible]</Text>
                    </View>
                  )}
                </View>
                <TouchableOpacity
                  accessibilityLabel={`Delete medication ${index + 1}`}
                  onPress={() => removeMedication(index)}
                  style={styles.deleteBtn}
                >
                  <Trash2 color="#EF4444" size={18} />
                </TouchableOpacity>
              </View>

              <View style={styles.medInputsRow}>
                <BottomSheetTextInput
                  value={medication.name}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setMedications((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, name: val } : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      flex: 1,
                    },
                  ]}
                  placeholder="Drug name"
                  placeholderTextColor={colors.textMuted}
                />
                <BottomSheetTextInput
                  value={medication.strength || ""}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setMedications((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, strength: val || null } : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      width: 92,
                    },
                  ]}
                  placeholder="Strength"
                  placeholderTextColor={colors.textMuted}
                />
              </View>

              <View style={[styles.medInputsRow, { marginTop: 8 }]}>
                <BottomSheetTextInput
                  value={medication.dosage_frequency || ""}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setMedications((prev) =>
                      prev.map((item, i) =>
                        i === index
                          ? { ...item, dosage_frequency: val || null }
                          : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      flex: 1,
                    },
                  ]}
                  placeholder="Frequency (e.g. BD / 1-0-1)"
                  placeholderTextColor={colors.textMuted}
                />
                <BottomSheetTextInput
                  value={medication.duration || ""}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setMedications((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, duration: val || null } : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      width: 105,
                    },
                  ]}
                  placeholder="Duration"
                  placeholderTextColor={colors.textMuted}
                />
              </View>

              <BottomSheetTextInput
                value={medication.instructions_urdu_or_eng || ""}
                onFocus={expandForInput}
                onChangeText={(val) =>
                  setMedications((prev) =>
                    prev.map((item, i) =>
                      i === index
                        ? { ...item, instructions_urdu_or_eng: val || null }
                        : item
                    )
                  )
                }
                style={[
                  styles.medInput,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    marginTop: 8,
                    writingDirection: "auto",
                  },
                ]}
                placeholder="Instructions (Urdu / English)"
                placeholderTextColor={colors.textMuted}
              />
            </View>
          ))}

          <TouchableOpacity
            onPress={() =>
              setMedications((current) => [
                ...current,
                {
                  name: "",
                  strength: null,
                  dosage_frequency: null,
                  duration: null,
                  instructions_urdu_or_eng: null,
                  has_illegible_part: false,
                },
              ])
            }
            activeOpacity={0.7}
            style={[
              styles.addMedBtn,
              {
                backgroundColor: isDark
                  ? "rgba(56, 189, 248, 0.1)"
                  : "#F0F9FF",
                borderColor: isDark
                  ? "rgba(56, 189, 248, 0.3)"
                  : "#BAE6FD",
              },
            ]}
          >
            <Plus color="#0284C7" size={18} />
            <Text style={styles.addMedBtnText}>Add medication manually</Text>
          </TouchableOpacity>

          {/* Lab Observations Editor */}
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, marginTop: 20 },
            ]}
          >
            Lab Observations ({labObservations.length})
          </Text>

          {labObservations.map((lab, index) => (
            <View
              key={`lab-${index}`}
              style={[
                styles.medCard,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.medCardHeader}>
                <View style={styles.medHeaderLeft}>
                  <FlaskConical size={15} color="#7C3AED" />
                  <Text
                    style={[
                      styles.medNumberText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Lab Result {index + 1}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => removeLab(index)}
                  style={styles.deleteBtn}
                >
                  <Trash2 color="#EF4444" size={18} />
                </TouchableOpacity>
              </View>

              <View style={styles.medInputsRow}>
                <BottomSheetTextInput
                  value={lab.test_name}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setLabObservations((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, test_name: val } : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      flex: 1,
                    },
                  ]}
                  placeholder="Test Name (e.g. Hemoglobin)"
                  placeholderTextColor={colors.textMuted}
                />
                <BottomSheetTextInput
                  value={lab.value}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setLabObservations((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, value: val } : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      width: 86,
                    },
                  ]}
                  placeholder="Value"
                  placeholderTextColor={colors.textMuted}
                />
              </View>

              <View style={[styles.medInputsRow, { marginTop: 8 }]}>
                <BottomSheetTextInput
                  value={lab.unit || ""}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setLabObservations((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, unit: val || null } : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      width: 90,
                    },
                  ]}
                  placeholder="Unit"
                  placeholderTextColor={colors.textMuted}
                />
                <BottomSheetTextInput
                  value={lab.reference_range || ""}
                  onFocus={expandForInput}
                  onChangeText={(val) =>
                    setLabObservations((prev) =>
                      prev.map((item, i) =>
                        i === index
                          ? { ...item, reference_range: val || null }
                          : item
                      )
                    )
                  }
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      flex: 1,
                    },
                  ]}
                  placeholder="Reference Range"
                  placeholderTextColor={colors.textMuted}
                />
                <BottomSheetTextInput
                  value={lab.flag}
                  onFocus={expandForInput}
                  onChangeText={(val) => {
                    const upper = val.toUpperCase();
                    const normalized: LabFlag =
                      upper === "HIGH" ||
                      upper === "LOW" ||
                      upper === "NORMAL"
                        ? upper
                        : "UNKNOWN";
                    setLabObservations((prev) =>
                      prev.map((item, i) =>
                        i === index ? { ...item, flag: normalized } : item
                      )
                    );
                  }}
                  style={[
                    styles.medInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      width: 84,
                    },
                  ]}
                  placeholder="NORMAL"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
            </View>
          ))}

          <TouchableOpacity
            onPress={() =>
              setLabObservations((current) => [
                ...current,
                {
                  test_name: "",
                  value: "",
                  unit: null,
                  reference_range: null,
                  flag: "UNKNOWN",
                },
              ])
            }
            activeOpacity={0.7}
            style={[
              styles.addMedBtn,
              {
                backgroundColor: isDark
                  ? "rgba(124, 58, 237, 0.12)"
                  : "#F5F3FF",
                borderColor: isDark
                  ? "rgba(124, 58, 237, 0.35)"
                  : "#DDD6FE",
              },
            ]}
          >
            <Plus color="#7C3AED" size={18} />
            <Text style={[styles.addMedBtnText, { color: "#7C3AED" }]}>
              Add lab observation manually
            </Text>
          </TouchableOpacity>
        </BottomSheetScrollView>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  closeTouchTarget: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  previewContainer: {
    marginHorizontal: 20,
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 20,
    borderWidth: 1,
    overflow: "hidden",
  },
  previewImage: { width: "100%", height: "100%" },
  previewFallback: {
    alignItems: "center",
    paddingHorizontal: 24,
  },
  previewFallbackTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  previewFallbackSub: {
    fontSize: 13,
    marginTop: 4,
  },
  tapPill: {
    position: "absolute",
    bottom: 12,
    borderRadius: 9999,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  tapPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  sheetScrollContent: {
    paddingTop: 6,
    paddingHorizontal: 20,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 8,
  },
  ocrTextCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  ocrTextInput: {
    minHeight: 110,
    fontSize: 14,
    lineHeight: 22,
  },
  metaGrid: {
    gap: 8,
  },
  noticeCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  noticeContent: { marginLeft: 10, flex: 1 },
  noticeTitle: { fontSize: 11, fontWeight: "700", color: "#D97706" },
  noticeBody: { fontSize: 12, marginTop: 2, lineHeight: 17 },
  contraCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  contraRow: { flexDirection: "row", alignItems: "flex-start" },
  contraContent: { marginLeft: 10, flex: 1 },
  contraBadge: { fontSize: 11, fontWeight: "700", color: "#EF4444" },
  contraText: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  ackRow: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  ackBox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
  },
  ackText: { fontSize: 12, fontWeight: "600" },
  medCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  medCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  medHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  medNumberText: { fontSize: 14, fontWeight: "700" },
  illegibleBadge: {
    backgroundColor: "rgba(245, 158, 11, 0.2)",
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  illegibleBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    color: "#D97706",
  },
  deleteBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  medInputsRow: { flexDirection: "row", gap: 8 },
  medInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  addMedBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
    marginTop: 4,
  },
  addMedBtnText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0284C7",
  },
  footerBar: {
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  disabledWarningText: {
    marginBottom: 8,
    textAlign: "center",
    fontSize: 12,
    fontWeight: "600",
    color: "#EF4444",
  },
  saveBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    paddingVertical: 14,
  },
  saveBtnText: {
    marginLeft: 8,
    fontSize: 14,
    fontWeight: "700",
  },
});
