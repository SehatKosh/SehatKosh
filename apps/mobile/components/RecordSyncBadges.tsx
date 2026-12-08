import { StyleSheet, Text, View } from "react-native";
import type { SyncState } from "../services/localRecords";

const SYNC_META: Record<SyncState, { label: string; fg: string; bg: string; border: string }> = {
  local: { label: "On this phone", fg: "#475569", bg: "#F1F5F9", border: "#CBD5E1" },
  queued: { label: "Waiting to upload", fg: "#B45309", bg: "#FFFBEB", border: "#FDE68A" },
  synced: { label: "Synced", fg: "#047857", bg: "#ECFDF5", border: "#A7F3D0" },
  failed: { label: "Upload failed", fg: "#B91C1C", bg: "#FEF2F2", border: "#FECACA" },
};

export function SyncStateBadge({ state }: { state: SyncState }) {
  const m = SYNC_META[state] ?? SYNC_META.local;
  return (
    <View style={[styles.pill, { backgroundColor: m.bg, borderColor: m.border }]}>
      <View style={[styles.dot, { backgroundColor: m.fg }]} />
      <Text style={[styles.text, { color: m.fg }]}>{m.label}</Text>
    </View>
  );
}

export function SharedBadge({ shared }: { shared: boolean }) {
  return (
    <View
      style={[
        styles.pill,
        shared
          ? { backgroundColor: "#EFF6FF", borderColor: "#BFDBFE" }
          : { backgroundColor: "#F8FAFC", borderColor: "#E2E8F0" },
      ]}
    >
      <Text style={[styles.text, { color: shared ? "#1D4ED8" : "#64748B" }]}>
        {shared ? "Shared" : "Private · local only"}
      </Text>
    </View>
  );
}

export function DemoDataBadge() {
  return (
    <View style={[styles.pill, { backgroundColor: "#FDF4FF", borderColor: "#F5D0FE" }]}>
      <Text style={[styles.text, { color: "#A21CAF" }]}>Demo data</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
    borderWidth: 1,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { fontSize: 10, fontWeight: "700" },
});
