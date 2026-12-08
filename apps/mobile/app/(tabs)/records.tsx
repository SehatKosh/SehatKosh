import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronRight,
  CloudOff,
  FilePlus2,
  RefreshCw,
  Search,
} from "lucide-react-native";
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useTheme } from "../../context/ThemeContext";
import { usePatient } from "../../context/PatientContext";
import { groupByMonth } from "../../services/mockRecords";
import {
  OfflineScanItem,
  getOfflineQueue,
  isOfflineSyncInFlight,
  MAX_AUTO_ATTEMPTS,
  removeOfflineItem,
  requestAutoSync,
  startAutoSyncListener,
  syncAllPendingItems,
  subscribeSyncProgress,
} from "../../services/offlineQueue";
import { SharedBadge, SyncStateBadge } from "../../components/RecordSyncBadges";

const GENERIC_FACILITIES = new Set(["", "doctor visit", "sehatkosh mobile intake"]);

/** Hide the default "General Practice" badge when the visit already names a specialty/clinic. */
function specialtyBadgeLabel(e: { specialty?: string | null; facility?: string | null }): string | null {
  const specialty = (e.specialty || "").trim();
  if (!specialty) return null;
  const facility = (e.facility || "").trim().toLowerCase();
  if (facility === specialty.toLowerCase()) return null;
  if (specialty === "General Practice" && !GENERIC_FACILITIES.has(facility)) return null;
  return specialty;
}

export default function RecordsScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const {
    encounters,
    isRecordsLoading,
    recordsError,
    refreshRecords,
    backendStatus,
    syncSharedRecordsNow,
  } = usePatient();
  const { saved } = useLocalSearchParams<{ saved?: string }>();

  const [search, setSearch] = useState("");

  const [offlineQueue, setOfflineQueue] = useState<OfflineScanItem[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [showSavedToast, setShowSavedToast] = useState(saved === "1");

  useEffect(() => {
    if (saved === "1") {
      setShowSavedToast(true);
      const timer = setTimeout(() => setShowSavedToast(false), 4500);
      return () => clearTimeout(timer);
    }
  }, [saved]);

  const loadOcrQueue = useCallback(async () => {
    const queue = await getOfflineQueue();
    setOfflineQueue(queue.filter((item) => item.status !== "SYNCED"));
  }, []);

  // Pull/retry: refresh server copies + retry shared uploads. Initial record load
  // is done by PatientContext (local-first), so mount only reads the OCR queue.
  const loadData = useCallback(
    async (isPull = false) => {
      if (isPull) setIsRefreshing(true);
      try {
        await loadOcrQueue();
        await syncSharedRecordsNow();
        await refreshRecords();
      } finally {
        if (isPull) setIsRefreshing(false);
      }
    },
    [refreshRecords, syncSharedRecordsNow, loadOcrQueue]
  );

  useEffect(() => {
    loadOcrQueue();
  }, [loadOcrQueue]);

  const [isAutoSyncing, setIsAutoSyncing] = useState(false);
  const [openDetails, setOpenDetails] = useState<Record<string, boolean>>({});
  const [syncProgress, setSyncProgress] = useState<Record<string, string>>({});
  useEffect(
    () =>
      subscribeSyncProgress((id, text) =>
        setSyncProgress((p) => {
          const next = { ...p };
          if (text) next[id] = text;
          else delete next[id];
          return next;
        })
      ),
    []
  );

  const onAutoSyncDone = useCallback(
    (synced: number) => {
      setIsAutoSyncing(false);
      loadOcrQueue();
      if (synced > 0) refreshRecords();
    },
    [loadOcrQueue, refreshRecords]
  );
  const triggerAutoSync = useCallback(() => {
    requestAutoSync(onAutoSyncDone, () => setIsAutoSyncing(true));
  }, [onAutoSyncDone]);

  // Auto-retry: network online + app foreground (listener), screen focus, server reconnect.
  useEffect(() => {
    const unsubscribe = startAutoSyncListener(onAutoSyncDone);
    return () => unsubscribe();
  }, [onAutoSyncDone]);

  useFocusEffect(
    useCallback(() => {
      loadOcrQueue();
      triggerAutoSync();
    }, [loadOcrQueue, triggerAutoSync])
  );

  const prevBackendStatusRef = useRef(backendStatus);
  useEffect(() => {
    if (backendStatus === "online" && prevBackendStatusRef.current !== "online") {
      triggerAutoSync();
    }
    prevBackendStatusRef.current = backendStatus;
  }, [backendStatus, triggerAutoSync]);

  const handleDiscardQueued = (item: OfflineScanItem) => {
    Alert.alert(
      "Discard this scan?",
      "It will be removed from this phone and will not be uploaded.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: async () => {
            await removeOfflineItem(item.id);
            await loadOcrQueue();
          },
        },
      ]
    );
  };

  // In-flight guard: never start a second sync while one is running (here or in auto-sync).
  const syncingRef = useRef(false);
  const handleManualSyncQueue = async () => {
    if (syncingRef.current || isOfflineSyncInFlight()) return;
    syncingRef.current = true;
    setIsSyncingQueue(true);
    try {
      await syncAllPendingItems(); // manual: ignores the automatic attempt cap
      const q = await getOfflineQueue();
      setOfflineQueue(q.filter((item) => item.status !== "SYNCED"));
      await refreshRecords();
    } finally {
      syncingRef.current = false;
      setIsSyncingQueue(false);
    }
  };

  const clinicalEncounters = encounters.filter(
    (e) => e.doctor !== "Wearable Telemetry Engine"
  );
  const groupedRecords = groupByMonth(clinicalEncounters);

  const q = search.trim().toLowerCase();
  const visibleQueue = q
    ? offlineQueue.filter((item) =>
        [item.fileName, item.metadata?.doctor_name, item.metadata?.notes].some(
          (v) => typeof v === "string" && v.toLowerCase().includes(q)
        )
      )
    : offlineQueue;

  const filteredGroups = search.trim()
    ? groupedRecords
        .map(({ month, encounters: groupEncounters }) => ({
          month,
          encounters: groupEncounters.filter(
            (e) =>
              e.doctor.toLowerCase().includes(search.toLowerCase()) ||
              e.specialty.toLowerCase().includes(search.toLowerCase()) ||
              e.facility.toLowerCase().includes(search.toLowerCase()) ||
              e.summary.toLowerCase().includes(search.toLowerCase())
          ),
        }))
        .filter(({ encounters: groupEncounters }) => groupEncounters.length > 0)
    : groupedRecords;

  const isLiveSync = backendStatus === "online";
  const statusLabel =
    backendStatus === "online"
      ? "Server connected"
      : backendStatus === "offline"
      ? "Offline · saved on phone"
      : backendStatus === "error"
      ? "Server error"
      : "Local only";
  const serverUnreachable = backendStatus === "offline" || backendStatus === "error";
  const pendingUploads = encounters.filter(
    (e) => e.shared && (e.syncState === "queued" || e.syncState === "failed")
  ).length;
  const topPadding = Math.max(insets.top, 16);

  return (
    <View style={[styles.rootContainer, { backgroundColor: colors.canvas }]}>
      <ScrollView
        style={styles.scrollContainer}
        contentContainerStyle={[
          styles.contentContainer,
          { paddingTop: topPadding, paddingBottom: 120 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => loadData(true)}
            tintColor={colors.tabBarActive}
            colors={[colors.tabBarActive]}
          />
        }
      >
        {/* ── Page Header ──────────────────────────────────────────────── */}
        <View style={styles.headerRow}>
          <Text style={[styles.titleText, { color: colors.textPrimary }]}>
            Records
          </Text>

          <TouchableOpacity
            onPress={() => loadData(true)}
            activeOpacity={0.75}
            style={[
              styles.syncBadge,
              {
                backgroundColor: isLiveSync
                  ? isDark
                    ? "rgba(16, 185, 129, 0.15)"
                    : "#ECFDF5"
                  : isDark
                  ? "rgba(239, 68, 68, 0.15)"
                  : "#FEF2F2",
                borderColor: isLiveSync
                  ? isDark
                    ? "#059669"
                    : "#A7F3D0"
                  : isDark
                  ? "#DC2626"
                  : "#FECACA",
              },
            ]}
          >
            <View
              style={[
                styles.syncDot,
                { backgroundColor: isLiveSync ? "#10B981" : "#EF4444" },
              ]}
            />
            <Text
              style={[
                styles.syncBadgeText,
                { color: isLiveSync ? "#10B981" : "#EF4444" },
              ]}
            >
              {statusLabel}
            </Text>
          </TouchableOpacity>
        </View>

        {/* ── Confirmation Toast ───────────────────────────────────────── */}
        {showSavedToast && (
          <View
            style={[
              styles.toastBanner,
              {
                backgroundColor: isDark
                  ? "rgba(16, 185, 129, 0.16)"
                  : "#ECFDF5",
                borderColor: isDark ? "#059669" : "#A7F3D0",
              },
            ]}
          >
            <CheckCircle2 size={18} color="#10B981" />
            <Text
              style={[
                styles.toastText,
                { color: isDark ? "#6EE7B7" : "#065F46" },
              ]}
            >
              Record saved.
            </Text>
          </View>
        )}

        <>
            {/* Search Input */}
            <View
              style={[
                styles.searchBar,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Search size={18} color={colors.textSecondary} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search doctor, hospital, condition"
                placeholderTextColor={colors.textMuted}
                style={[styles.searchInput, { color: colors.textPrimary }]}
              />
            </View>

            {/* Offline Sync Banner */}
            {offlineQueue.length > 0 && (
              <View
                style={[
                  styles.offlineBanner,
                  serverUnreachable
                    ? {
                        backgroundColor: isDark ? "rgba(245, 158, 11, 0.15)" : "#FFFBEB",
                        borderColor: isDark ? "#D97706" : "#FDE68A",
                      }
                    : { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                {serverUnreachable ? <CloudOff size={16} color="#F59E0B" /> : null}
                <Text
                  style={[
                    styles.offlineText,
                    {
                      color: serverUnreachable
                        ? isDark ? "#FCD34D" : "#B45309"
                        : colors.textSecondary,
                      flex: 1,
                    },
                  ]}
                >
                  {serverUnreachable ? "Saved offline · " : ""}
                  {isSyncingQueue || isAutoSyncing
                    ? "Syncing..."
                    : `${offlineQueue.length} waiting to upload`}
                </Text>
                <TouchableOpacity
                  onPress={handleManualSyncQueue}
                  disabled={isSyncingQueue}
                  style={styles.syncNowBtn}
                >
                  {isSyncingQueue ? (
                    <ActivityIndicator size="small" color="#B45309" />
                  ) : (
                    <>
                      <RefreshCw size={12} color="#B45309" />
                      <Text style={styles.syncNowText}>Sync</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            )}

            {/* Backend Error State */}
            {recordsError && (
              <View
                style={[
                  styles.errorCard,
                  {
                    backgroundColor: isDark
                      ? "rgba(239, 68, 68, 0.12)"
                      : "#FEF2F2",
                    borderColor: isDark ? "#DC2626" : "#FECACA",
                  },
                ]}
              >
                <Text
                  style={[
                    styles.errorText,
                    { color: isDark ? "#FCA5A5" : "#B91C1C" },
                  ]}
                >
                  {backendStatus === "offline"
                    ? "Can't reach the server. Showing records saved on this phone; shared records will upload when you're back online."
                    : `Server error: ${recordsError}. Records on this phone are still available.`}
                </Text>
                <TouchableOpacity
                  onPress={() => loadData(true)}
                  style={styles.retryBtn}
                >
                  <Text style={styles.retryBtnText}>Try Again</Text>
                </TouchableOpacity>
              </View>
            )}

            {pendingUploads > 0 && (
              <View
                style={[
                  styles.offlineBanner,
                  {
                    backgroundColor: isDark ? "rgba(245, 158, 11, 0.15)" : "#FFFBEB",
                    borderColor: isDark ? "#D97706" : "#FDE68A",
                  },
                ]}
              >
                <CloudOff size={16} color="#F59E0B" />
                <Text style={[styles.offlineText, { color: isDark ? "#FCD34D" : "#B45309", flex: 1 }]}>
                  {pendingUploads} shared record{pendingUploads > 1 ? "s" : ""} waiting to upload
                </Text>
                <TouchableOpacity onPress={() => loadData(true)} style={styles.syncNowBtn}>
                  <RefreshCw size={12} color="#B45309" />
                  <Text style={styles.syncNowText}>Retry</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Loading Indicator */}
            {isRecordsLoading && encounters.length === 0 && (
              <View style={styles.emptyState}>
                <ActivityIndicator size="large" color={colors.tabBarActive} />
                <Text
                  style={[styles.emptySub, { color: colors.textSecondary }]}
                >
                  Loading your records...
                </Text>
              </View>
            )}

            {/* Empty State */}
            {!isRecordsLoading &&
              filteredGroups.length === 0 &&
              visibleQueue.length === 0 && (
                <View
                  style={[
                    styles.emptyState,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      borderWidth: 1,
                      borderRadius: 20,
                    },
                  ]}
                >
                  <FilePlus2 size={36} color={colors.tabBarActive} />
                  <Text
                    style={[styles.emptyTitle, { color: colors.textPrimary }]}
                  >
                    {search.trim()
                      ? "No matching records"
                      : "No records yet"}
                  </Text>
                  <Text
                    style={[styles.emptySub, { color: colors.textSecondary }]}
                  >
                    {search.trim()
                      ? "Try searching a different doctor, clinic, or medication."
                      : "Tap + to add a prescription or lab report."}
                  </Text>
                  {!search.trim() && (
                    <TouchableOpacity
                      onPress={() => router.push("/intake/scan-document")}
                      style={styles.scanCtaBtn}
                    >
                      <Text style={styles.scanCtaText}>Scan a Document</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

            {/* Offline-queued scans (same items counted in the "waiting to upload" banner) */}
            {visibleQueue.length > 0 && (
              <View style={styles.monthSection}>
                <Text style={[styles.monthTitle, { color: colors.textSecondary }]}>
                  Waiting to upload
                </Text>
                {visibleQueue.map((item) => (
                  <View
                    key={item.id}
                    style={[
                      styles.encounterCard,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.queueTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                      {typeof item.metadata?.doctor_name === "string" && item.metadata.doctor_name
                        ? item.metadata.doctor_name
                        : item.fileType === "pdf"
                        ? "Lab report"
                        : "Prescription scan"}
                    </Text>
                    <Text style={[styles.queueSub, { color: colors.textSecondary }]} numberOfLines={1}>
                      {item.fileName || "Document"} · {new Date(item.capturedAt).toLocaleDateString()}
                    </Text>
                    {item.status === "SYNCING" || isSyncingQueue || isAutoSyncing ? (
                      <Text style={[styles.queueSub, { color: colors.textSecondary }]}>
                        {syncProgress[item.id] || "Syncing..."}
                      </Text>
                    ) : item.status === "FAILED" ? (
                      <>
                        <Text style={[styles.queueSub, { color: colors.textSecondary }]} numberOfLines={2}>
                          {(item.attempts || 0) >= MAX_AUTO_ATTEMPTS
                            ? "Waiting to upload. Tap Sync to try again."
                            : "Waiting to upload. We'll retry automatically."}
                          {item.error ? (
                            <Text
                              onPress={() =>
                                setOpenDetails((d) => ({ ...d, [item.id]: !d[item.id] }))
                              }
                              style={{ textDecorationLine: "underline" }}
                            >
                              {"  "}Details
                            </Text>
                          ) : null}
                        </Text>
                        {openDetails[item.id] && item.error ? (
                          <Text style={[styles.queueSub, { color: colors.textSecondary, fontSize: 11 }]}>
                            {item.error}
                          </Text>
                        ) : null}
                      </>
                    ) : null}
                    <View style={[styles.queueBadgeRow, { justifyContent: "space-between", alignItems: "center" }]}>
                      <SyncStateBadge state="queued" />
                      <TouchableOpacity
                        onPress={() => handleDiscardQueued(item)}
                        disabled={item.status === "SYNCING" || isSyncingQueue || isAutoSyncing}
                        hitSlop={8}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: "#B91C1C" }}>Discard</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* Encounters List Grouped by Month */}
            {filteredGroups.map(({ month, encounters: groupList }) => (
              <View key={month} style={styles.monthSection}>
                <Text
                  style={[styles.monthTitle, { color: colors.textSecondary }]}
                >
                  {month}
                </Text>

                {groupList.map((encounter) => (
                  <TouchableOpacity
                    key={encounter.id}
                    onPress={() =>
                      router.push({
                        pathname: "/sessions/[id]",
                        params: { id: encounter.id },
                      })
                    }
                    activeOpacity={0.75}
                    style={[
                      styles.encounterCard,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={styles.cardHeaderRow}>
                      <View style={styles.cardDoctorMeta}>
                        <Text
                          style={[
                            styles.doctorName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {encounter.doctor}
                        </Text>
                        <Text
                          style={[
                            styles.facilityName,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {encounter.facility}
                        </Text>
                      </View>

                      <View style={styles.cardSpecialtyCol}>
                        <Text
                          style={[styles.dateText, { color: colors.textMuted }]}
                        >
                          {encounter.date}
                        </Text>
                        {specialtyBadgeLabel(encounter) ? (
                        <View
                          style={[
                            styles.specialtyBadge,
                            {
                              backgroundColor: isDark ? "#1C2230" : "#F1F5F9",
                              borderColor: colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.specialtyText,
                              { color: colors.tabBarActive },
                            ]}
                          >
                            {specialtyBadgeLabel(encounter)}
                          </Text>
                        </View>
                        ) : null}
                      </View>
                    </View>

                    {/* Sync / share state */}
                    <View style={styles.tagRow}>
                      <SyncStateBadge state={encounter.syncState} />
                      <SharedBadge shared={encounter.shared} />
                    </View>

                    {/* Tags */}
                    <View style={styles.tagRow}>
                      {encounter.tags.map((tag) => (
                        <View
                          key={tag.label}
                          style={[
                            styles.tagBadge,
                            {
                              backgroundColor: isDark
                                ? "rgba(56, 189, 248, 0.12)"
                                : "#F0F9FF",
                              borderColor: isDark
                                ? "rgba(56, 189, 248, 0.3)"
                                : "#BAE6FD",
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.tagText,
                              {
                                color: isDark ? "#7DD3FC" : "#0369A1",
                              },
                            ]}
                          >
                            {tag.label}
                          </Text>
                        </View>
                      ))}
                    </View>

                    {/* Summary */}
                    <Text
                      style={[
                        styles.summaryText,
                        { color: colors.textSecondary },
                      ]}
                      numberOfLines={2}
                    >
                      {encounter.summary}
                    </Text>

                    {/* Action link */}
                    <View style={styles.viewRecordRow}>
                      <Text
                        style={[
                          styles.viewRecordText,
                          { color: colors.tabBarActive },
                        ]}
                      >
                        View Record
                      </Text>
                      <ChevronRight size={14} color={colors.tabBarActive} />
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            ))}
        </>
      </ScrollView>

    </View>
  );
}

const styles = StyleSheet.create({
  rootContainer: { flex: 1 },
  scrollContainer: { flex: 1 },
  contentContainer: { paddingHorizontal: 18 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  titleText: { fontSize: 28, fontWeight: "700", letterSpacing: -0.5 },
  syncBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9999,
    borderWidth: 1,
  },
  syncDot: { width: 6, height: 6, borderRadius: 3 },
  syncBadgeText: { fontSize: 11, fontWeight: "700" },
  toastBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 14,
  },
  toastText: { fontSize: 12, fontWeight: "600", flex: 1 },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 16,
  },
  searchInput: { flex: 1, fontSize: 14 },
  offlineBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 16,
  },
  offlineText: { fontSize: 12, fontWeight: "600" },
  syncNowBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FDE68A",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  syncNowText: { fontSize: 11, fontWeight: "700", color: "#92400E" },
  errorCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 16,
    gap: 8,
  },
  errorText: { fontSize: 12, fontWeight: "600" },
  retryBtn: {
    alignSelf: "flex-start",
    backgroundColor: "#EF4444",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  retryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  emptyState: {
    padding: 28,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 10,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700", marginTop: 4 },
  emptySub: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  scanCtaBtn: {
    marginTop: 8,
    backgroundColor: "#0284C7",
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  scanCtaText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  monthSection: { marginBottom: 20, gap: 10 },
  queueTitle: { fontSize: 15, fontWeight: "700" },
  queueSub: { fontSize: 12, marginTop: 2 },
  queueBadgeRow: { flexDirection: "row", marginTop: 8 },
  monthTitle: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  encounterCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  cardDoctorMeta: { flex: 1, marginRight: 10 },
  doctorName: { fontSize: 16, fontWeight: "700" },
  facilityName: { fontSize: 12, marginTop: 2 },
  cardSpecialtyCol: { alignItems: "flex-end", gap: 4 },
  dateText: { fontSize: 11 },
  specialtyBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
    borderWidth: 1,
  },
  specialtyText: { fontSize: 10, fontWeight: "700" },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tagBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  tagText: { fontSize: 11, fontWeight: "600" },
  summaryText: { fontSize: 13, lineHeight: 19 },
  viewRecordRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 2,
    marginTop: 4,
  },
  viewRecordText: { fontSize: 12, fontWeight: "700" },
});
