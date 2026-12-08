import { useRef, useState } from "react";
import { Check, Droplets, HeartPulse, IdCard, Pill, Plus, Trash2, Weight } from "lucide-react-native";
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AllergyModal, AllergyModalHandle } from "../components/AllergyModal";
import { ScreenHeader } from "../components/ScreenHeader";
import { usePatient } from "../context/PatientContext";
import { useTheme } from "../context/ThemeContext";

/** Strip coding-system suffixes like "(ICD-10: I10)" for display. */
const plainCondition = (c: string) => c.replace(/\s*\(ICD-?10:[^)]*\)/i, "").trim();

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { patient, updateProfileHealth } = usePatient();
  const allergyModalRef = useRef<AllergyModalHandle>(null);
  const allergies = patient.allergyDetails;

  const [editingWeight, setEditingWeight] = useState(false);
  const [weightDraft, setWeightDraft] = useState("");

  const startWeightEdit = () => {
    setWeightDraft(patient.weightKg != null ? String(patient.weightKg) : "");
    setEditingWeight(true);
  };

  const saveWeight = async () => {
    const trimmed = weightDraft.trim().replace(",", ".");
    if (!trimmed) {
      await updateProfileHealth({ weightKg: null });
      setEditingWeight(false);
      return;
    }
    const kg = Number(trimmed);
    if (!Number.isFinite(kg) || kg < 1 || kg > 500) {
      Alert.alert("Invalid weight", "Enter a weight between 1 and 500 kg.");
      return;
    }
    await updateProfileHealth({ weightKg: Math.round(kg * 10) / 10 });
    setEditingWeight(false);
  };

  const removeAllergy = (id: string, allergen: string) => {
    Alert.alert("Remove allergy?", `Remove "${allergen}" from your allergies? Avi uses this for safety checks.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          updateProfileHealth({ allergies: allergies.filter((a) => a.id !== id) }).catch(() => {});
        },
      },
    ]);
  };

  const accent = colors.tabBarActive;
  const cardStyle = { backgroundColor: colors.surface, borderColor: colors.border };

  const Stat = ({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) => (
    <View style={[styles.stat, cardStyle]}>
      {icon}
      <Text style={[styles.statLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.statValue, { color: colors.textPrimary }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas }]}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: Math.max(insets.top, 16) + 4,
          paddingBottom: Math.max(insets.bottom, 16) + 24,
        }}
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader title="Personal & Health" />

        {/* Identity */}
        <View style={[styles.card, styles.identity, cardStyle]}>
          <View
            style={[styles.avatar, { backgroundColor: isDark ? "rgba(14,165,233,0.2)" : "#E0F2FE" }]}
          >
            <Text style={[styles.avatarText, { color: accent }]}>{patient.initials}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.name, { color: colors.textPrimary }]}>{patient.fullName}</Text>
            <Text style={[styles.muted, { color: colors.textSecondary }]}>
              {patient.gender} · {patient.age} years
            </Text>
          </View>
        </View>

        <View style={styles.statRow}>
          <Stat icon={<Droplets size={18} color="#EF4444" />} label="Blood type" value={patient.bloodGroup} />
          {editingWeight ? (
            <View style={[styles.stat, cardStyle]}>
              <Weight size={18} color="#3B82F6" />
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Weight (kg)</Text>
              <View style={styles.weightEditRow}>
                <TextInput
                  value={weightDraft}
                  onChangeText={setWeightDraft}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 70"
                  placeholderTextColor={colors.textSecondary}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={saveWeight}
                  style={[styles.weightInput, { color: colors.textPrimary, borderColor: colors.border }]}
                />
                <TouchableOpacity onPress={saveWeight} accessibilityLabel="Save weight" hitSlop={8}>
                  <Check size={18} color={accent} />
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={{ flex: 1 }}
              activeOpacity={0.7}
              onPress={startWeightEdit}
              accessibilityLabel="Edit weight"
            >
              <Stat
                icon={<Weight size={18} color="#3B82F6" />}
                label="Weight · tap to edit"
                value={patient.weightKg != null ? `${patient.weightKg} kg` : "Add"}
              />
            </TouchableOpacity>
          )}
        </View>
        <View style={[styles.card, styles.idRow, cardStyle]}>
          <IdCard size={18} color={colors.textSecondary} />
          <Text style={[styles.muted, { color: colors.textSecondary, flex: 1 }]}>Medical ID</Text>
          <Text style={[styles.idValue, { color: colors.textPrimary }]}>{patient.uhid}</Text>
        </View>

        {/* Allergies */}
        <View style={styles.sectionRow}>
          <Text style={[styles.section, { color: colors.textSecondary }]}>Allergies</Text>
          <TouchableOpacity
            onPress={() => allergyModalRef.current?.snapToIndex(0)}
            activeOpacity={0.7}
            style={[styles.addBtn, { borderColor: colors.border }]}
          >
            <Plus size={13} color={accent} />
            <Text style={[styles.addText, { color: accent }]}>Add</Text>
          </TouchableOpacity>
        </View>
        {allergies.length === 0 && (
          <Text style={[styles.muted, { color: colors.textSecondary, marginBottom: 10 }]}>
            No allergies recorded.
          </Text>
        )}
        {allergies.map((a) => {
          const severe = a.severity === "Severe";
          const tone = severe ? "#EF4444" : "#D97706";
          return (
            <View
              key={a.id}
              style={[
                styles.card,
                styles.listRow,
                {
                  backgroundColor: severe
                    ? isDark ? "rgba(239,68,68,0.12)" : "#FEF2F2"
                    : isDark ? "rgba(245,158,11,0.12)" : "#FFFBEB",
                  borderColor: severe ? "rgba(248,113,113,0.5)" : "rgba(252,211,77,0.6)",
                },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTitle, { color: tone }]}>{a.allergen}</Text>
                {a.reaction ? (
                  <Text style={[styles.rowSub, { color: colors.textSecondary }]}>{a.reaction}</Text>
                ) : null}
              </View>
              <Text style={[styles.badge, { color: tone }]}>{a.severity}</Text>
              <TouchableOpacity
                onPress={() => removeAllergy(a.id, a.allergen)}
                hitSlop={8}
                accessibilityLabel={`Remove ${a.allergen}`}
              >
                <Trash2 size={16} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          );
        })}

        {/* Conditions */}
        {patient.chronicConditions.length > 0 && (
          <>
            <Text style={[styles.section, styles.sectionSpaced, { color: colors.textSecondary }]}>
              Conditions
            </Text>
            {patient.chronicConditions.map((c) => (
              <View key={c} style={[styles.card, styles.listRow, cardStyle]}>
                <HeartPulse size={18} color="#F43F5E" />
                <Text style={[styles.rowTitle, { color: colors.textPrimary, flex: 1 }]}>
                  {plainCondition(c)}
                </Text>
              </View>
            ))}
          </>
        )}

        {/* Medications */}
        <Text style={[styles.section, styles.sectionSpaced, { color: colors.textSecondary }]}>
          Medications
        </Text>
        {patient.activeMedications.length === 0 && (
          <Text style={[styles.muted, { color: colors.textSecondary }]}>No medications recorded.</Text>
        )}
        {patient.activeMedications.map((m) => (
          <View key={m.name} style={[styles.card, styles.listRow, cardStyle]}>
            <Pill size={18} color={accent} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowTitle, { color: colors.textPrimary }]}>
                {m.name} {m.dosage}
              </Text>
              <Text style={[styles.rowSub, { color: colors.textSecondary }]}>
                {m.frequency}
                {m.timeOfDay && m.timeOfDay !== "PRN" ? ` · ${m.timeOfDay}` : ""}
              </Text>
            </View>
          </View>
        ))}
      </ScrollView>

      <AllergyModal
        ref={allergyModalRef}
        onSave={(a) =>
          updateProfileHealth({
            allergies: [...allergies, { ...a, id: String(Date.now()) }],
          }).catch(() => Alert.alert("Not saved", "Could not save the allergy on this device."))
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  card: { borderRadius: 16, borderWidth: 1, marginBottom: 10 },
  identity: { flexDirection: "row", alignItems: "center", gap: 14, padding: 16 },
  avatar: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 20, fontWeight: "700" },
  name: { fontSize: 18, fontWeight: "700", letterSpacing: -0.2 },
  muted: { fontSize: 13, marginTop: 2 },
  statRow: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, borderRadius: 16, borderWidth: 1, padding: 14, gap: 4, marginBottom: 10 },
  statLabel: { fontSize: 12, fontWeight: "500", marginTop: 4 },
  statValue: { fontSize: 18, fontWeight: "700" },
  idRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 14 },
  idValue: { fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  sectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 18,
    marginBottom: 10,
  },
  section: { fontSize: 11, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" },
  sectionSpaced: { marginTop: 18, marginBottom: 10 },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9999,
    borderWidth: 1,
  },
  addText: { fontSize: 12, fontWeight: "700" },
  listRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 },
  rowTitle: { fontSize: 14, fontWeight: "600" },
  rowSub: { fontSize: 12, marginTop: 2 },
  badge: { fontSize: 12, fontWeight: "700" },
  weightEditRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  weightInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
    borderBottomWidth: 1,
    paddingVertical: 2,
  },
});
