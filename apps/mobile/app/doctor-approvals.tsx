import { Clock, Shield, ShieldCheck } from "lucide-react-native";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenHeader } from "../components/ScreenHeader";
import { ConsentEntry, useConsents } from "../context/ConsentContext";
import { useTheme } from "../context/ThemeContext";

function ConsentCard({
  entry,
  onApprove,
  onReject,
  onRevoke,
}: {
  entry: ConsentEntry;
  onApprove: () => void;
  onReject: () => void;
  onRevoke: () => void;
}) {
  const { colors, isDark } = useTheme();
  const pending = entry.status === "pending";

  return (
    <View
      style={[
        styles.card,
        pending
          ? {
              backgroundColor: isDark ? "rgba(245, 158, 11, 0.10)" : "#FFFBEB",
              borderColor: isDark ? "rgba(245, 158, 11, 0.28)" : "#FDE68A",
            }
          : { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.cardHeader}>
        {pending ? (
          <Shield size={20} color="#F59E0B" />
        ) : (
          <ShieldCheck size={20} color="#10B981" />
        )}
        <View style={styles.meta}>
          <Text style={[styles.doctor, { color: colors.textPrimary }]}>{entry.doctor}</Text>
          <Text style={[styles.sub, { color: colors.textSecondary }]}>
            {entry.facility} {entry.specialty} · {entry.scope}
          </Text>
          {!pending && entry.expiresLabel ? (
            <View style={styles.expiryRow}>
              <Clock size={12} color={colors.textSecondary} />
              <Text style={[styles.expiry, { color: colors.textSecondary }]}>
                {entry.expiresLabel}
              </Text>
            </View>
          ) : null}
        </View>
        {!pending && (
          <TouchableOpacity
            onPress={onRevoke}
            activeOpacity={0.7}
            style={[
              styles.revokeBtn,
              {
                backgroundColor: isDark ? "rgba(239, 68, 68, 0.15)" : "#FEF2F2",
                borderColor: isDark ? "rgba(239, 68, 68, 0.3)" : "#FECDD3",
              },
            ]}
          >
            <Text style={styles.revokeText}>Remove</Text>
          </TouchableOpacity>
        )}
      </View>

      {pending && (
        <View style={styles.actionRow}>
          <TouchableOpacity
            onPress={onReject}
            activeOpacity={0.7}
            style={[
              styles.actionBtn,
              { backgroundColor: isDark ? "#141822" : "#FFFFFF", borderColor: colors.border },
            ]}
          >
            <Text style={[styles.actionText, { color: colors.textSecondary }]}>Reject</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onApprove}
            activeOpacity={0.7}
            style={[styles.actionBtn, styles.approveBtn]}
          >
            <Text style={[styles.actionText, { color: "#FFFFFF" }]}>Approve</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

export default function DoctorApprovalsScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { consents, approve, reject, revoke, error, isOffline, refresh, isLoading, lastCheckedAt } =
    useConsents();
  // Consent screen: an unknown state must never read as "no one has access".
  const loaded = lastCheckedAt !== null;

  const pending = consents.filter((c) => c.status === "pending");
  const active = consents.filter((c) => c.status === "approved");

  const confirmRevoke = (entry: ConsentEntry) =>
    Alert.alert("Remove access?", `${entry.doctor} will no longer see your records.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => revoke(entry.id) },
    ]);

  const renderList = (list: ConsentEntry[]) =>
    list.map((entry) => (
      <ConsentCard
        key={entry.id}
        entry={entry}
        onApprove={() => approve(entry.id)}
        onReject={() => reject(entry.id)}
        onRevoke={() => confirmRevoke(entry)}
      />
    ));

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas }]}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: Math.max(insets.top, 16) + 4,
          paddingBottom: Math.max(insets.bottom, 16) + 24,
        }}
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader title="Doctor Access" />

        {!loaded && !error && (
          <View style={[styles.empty, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <ActivityIndicator color={colors.textMuted} />
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Checking doctor access…</Text>
          </View>
        )}

        {!loaded && error && (
          <View style={[styles.errorBox, { borderColor: "#FDE68A", backgroundColor: "#FFFBEB" }]}>
            <Text style={[styles.errorText, { color: "#B45309" }]}>Can't check right now.</Text>
            <Text onPress={refresh} style={styles.retryText}>
              {isLoading ? "Checking…" : "Retry"}
            </Text>
          </View>
        )}

        {loaded && error && (
          <View style={[styles.errorBox, { borderColor: isOffline ? "#FDE68A" : "#FECACA", backgroundColor: isOffline ? "#FFFBEB" : "#FEF2F2" }]}>
            <Text style={[styles.errorText, { color: isOffline ? "#B45309" : "#B91C1C" }]}>
              {isOffline ? "Offline — can't check doctor requests right now." : error}
            </Text>
            <Text onPress={refresh} style={styles.retryText}>
              {isLoading ? "Checking…" : "Retry"}
            </Text>
          </View>
        )}

        {!loaded ? null : consents.length === 0 ? (
          <View style={[styles.empty, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <ShieldCheck size={28} color={colors.textMuted} />
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              No doctors have access right now.
            </Text>
          </View>
        ) : (
          <>
            {pending.length > 0 && (
              <>
                <Text style={[styles.section, { color: colors.textSecondary }]}>Requests</Text>
                {renderList(pending)}
              </>
            )}
            {active.length > 0 && (
              <>
                <Text style={[styles.section, { color: colors.textSecondary }]}>Has access</Text>
                {renderList(active)}
              </>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  errorText: { flex: 1, fontSize: 12, fontWeight: "600" },
  retryText: { fontSize: 12, fontWeight: "700", color: "#0284C7" },
  section: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    marginTop: 8,
    marginBottom: 10,
  },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, marginBottom: 12 },
  cardHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  meta: { flex: 1 },
  doctor: { fontSize: 15, fontWeight: "700" },
  sub: { fontSize: 12.5, marginTop: 2 },
  expiryRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 6 },
  expiry: { fontSize: 11.5 },
  revokeBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  revokeText: { fontSize: 12, fontWeight: "700", color: "#EF4444" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 14 },
  actionBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  approveBtn: { backgroundColor: "#0284C7", borderColor: "#0284C7" },
  actionText: { fontSize: 13, fontWeight: "600" },
  empty: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 24,
    alignItems: "center",
    gap: 8,
  },
  emptyText: { fontSize: 13, textAlign: "center" },
});
