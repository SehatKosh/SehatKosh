import React, { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Info,
  RefreshCw,
  Settings,
  Watch,
  X,
} from "lucide-react-native";
import { useTheme } from "../../context/ThemeContext";
import { usePatient } from "../../context/PatientContext";
import {
  openHealthSettings,
  openAppSettings,
  isRunningInExpoGo,
  TELEMETRY_PROVENANCE_LABEL,
  TELEMETRY_STATE_TEXT,
  formatLastUpdated,
  isManualMetric,
  type TelemetryMetric,
} from "../../services/telemetryService";

interface TelemetrySyncModalProps {
  visible: boolean;
  onClose: () => void;
}

export function TelemetrySyncModal({ visible, onClose }: TelemetrySyncModalProps) {
  const { colors, isDark } = useTheme();
  const {
    telemetry,
    isHealthConnected,
    isSyncing,
    connectHealth,
    disconnectHealth,
    syncTelemetryNow,
  } = usePatient();
  const [showSetupHelp, setShowSetupHelp] = useState(false);

  const handleSyncPress = async () => {
    if (!isHealthConnected) {
      await connectHealth();
    } else {
      await syncTelemetryNow();
    }
  };

  const platformName = Platform.OS === "android" ? "Google Health Connect" : "Apple Health";
  const inExpoGo = isRunningInExpoGo();
  const connState = telemetry.connectionState;
  const isError = connState === "error";
  const statusLabel = connState
    ? TELEMETRY_STATE_TEXT[connState]
    : isHealthConnected
    ? "Connected"
    : "Not connected";
  const statusColor = isError
    ? "#EF4444"
    : connState === "connected_with_data"
    ? "#10B981"
    : isHealthConnected
    ? "#38BDF8"
    : "#F59E0B";
  const latestEntry = Object.entries(telemetry.measuredAt ?? {})
    .filter((e): e is [string, string] => !!e[1])
    .sort((a, b) => a[1].localeCompare(b[1]))
    .pop();
  const latestMeasured = latestEntry?.[1];
  const latestIsManual = !!latestEntry && isManualMetric(telemetry.manualMetrics, latestEntry[0] as TelemetryMetric);
  const provenanceLabel = latestIsManual
    ? "Manual"
    : telemetry.provenance
    ? TELEMETRY_PROVENANCE_LABEL[telemetry.provenance]
    : null;
  const lastUpdated = formatLastUpdated(latestMeasured);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheetContainer,
            {
              backgroundColor: colors.surface,
              borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "#CBD5E1",
            },
          ]}
        >
              {/* Header */}
              <View style={styles.headerRow}>
                <View style={styles.headerLeft}>
                  <View
                    style={[
                      styles.iconCircle,
                      {
                        backgroundColor: isHealthConnected
                          ? "rgba(16, 185, 129, 0.12)"
                          : "rgba(245, 158, 11, 0.12)",
                      },
                    ]}
                  >
                    <Watch
                      size={20}
                      color={isHealthConnected ? "#10B981" : "#F59E0B"}
                    />
                  </View>
                  <View>
                    <Text style={[styles.title, { color: colors.textPrimary }]}>
                      Wearable Telemetry
                    </Text>
                    <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                      {statusLabel}
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={onClose}
                  style={[styles.closeBtn, { backgroundColor: colors.surfaceElevated }]}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <X size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={styles.scrollArea}
                showsVerticalScrollIndicator={true}
                bounces={true}
                nestedScrollEnabled={true}
                contentContainerStyle={styles.scrollContent}
              >
                {/* Status Banner */}
                <View
                  style={[
                    styles.statusCard,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: isDark ? "rgba(255, 255, 255, 0.08)" : "#E2E8F0",
                    },
                  ]}
                >
                  <View style={styles.statusRow}>
                    <View
                      style={[
                        styles.statusDot,
                        { backgroundColor: statusColor },
                      ]}
                    />
                    <Text style={[styles.statusText, { color: colors.textPrimary }]}>
                      {statusLabel}
                      {provenanceLabel ? ` · ${provenanceLabel}` : ""}
                    </Text>
                  </View>
                  <Text style={[styles.statusDesc, { color: colors.textSecondary }]}>
                    {isError
                      ? `Error: ${telemetry.connectionError || "unknown"}. Showing saved data.`
                      : connState === "unavailable"
                      ? `Install or update ${platformName} to sync wearable data.`
                      : connState === "denied"
                      ? `Access was denied. Allow it in ${platformName} settings.`
                      : connState === "partial_grant"
                      ? `Some metrics are not shared. Allow all in ${platformName} settings.`
                      : connState === "connected_no_data"
                      ? `No records found in ${platformName} for the last 7 days.`
                      : isHealthConnected
                      ? lastUpdated || `Last synced: ${telemetry.lastSyncedAt || "--"}`
                      : `Connect SehatKosh to ${platformName} to receive vitals from your watch and phone.`}
                  </Text>
                </View>

                {/* Compact Expo Go Notice */}
                {inExpoGo && (
                  <View
                    style={[
                      styles.expoNoticeBox,
                      {
                        backgroundColor: isDark
                          ? "rgba(245, 158, 11, 0.1)"
                          : "rgba(245, 158, 11, 0.08)",
                        borderColor: isDark
                          ? "rgba(245, 158, 11, 0.25)"
                          : "rgba(245, 158, 11, 0.3)",
                      },
                    ]}
                  >
                    <Info size={15} color="#F59E0B" style={{ marginTop: 1 }} />
                    <Text style={[styles.expoNoticeText, { color: colors.textSecondary, flex: 1 }]}>
                      <Text style={{ fontWeight: "700", color: isDark ? "#FBBF24" : "#D97706" }}>
                        Expo Go Mode:{" "}
                      </Text>
                      Native watch sensors require a dev build (
                      {Platform.OS === "ios" ? "npx expo run:ios" : "npx expo run:android"}).
                    </Text>
                  </View>
                )}

                {/* Collapsible Setup Help Accordion */}
                <View
                  style={[
                    styles.instructionBox,
                    {
                      backgroundColor: isDark
                        ? "rgba(56, 189, 248, 0.06)"
                        : "rgba(2, 132, 199, 0.05)",
                      borderColor: isDark
                        ? "rgba(56, 189, 248, 0.2)"
                        : "rgba(2, 132, 199, 0.15)",
                    },
                  ]}
                >
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => setShowSetupHelp((v) => !v)}
                    style={styles.accordionHeader}
                  >
                    <Text style={[styles.instructionTitle, { color: isDark ? "#38BDF8" : "#0284C7" }]}>
                      Setup Help ({platformName})
                    </Text>
                    {showSetupHelp ? (
                      <ChevronUp size={18} color={isDark ? "#38BDF8" : "#0284C7"} />
                    ) : (
                      <ChevronDown size={18} color={isDark ? "#38BDF8" : "#0284C7"} />
                    )}
                  </TouchableOpacity>

                  {showSetupHelp && (
                    <View style={styles.stepsList}>
                      {Platform.OS === "ios" ? (
                        <>
                          <Text style={[styles.stepText, { color: colors.textSecondary }]}>
                            <Text style={{ fontWeight: "700", color: colors.textPrimary }}>1. </Text>
                            Link your watch app (Apple Watch, Samsung Health, Fitbit) to{" "}
                            <Text style={{ fontWeight: "600" }}>Apple Health</Text>.
                          </Text>
                          <Text style={[styles.stepText, { color: colors.textSecondary }]}>
                            <Text style={{ fontWeight: "700", color: colors.textPrimary }}>2. </Text>
                            iPhone <Text style={{ fontWeight: "600" }}>Settings → Health → Data Access</Text> → enable all categories for SehatKosh.
                          </Text>
                          <Text style={[styles.stepText, { color: colors.textSecondary }]}>
                            <Text style={{ fontWeight: "700", color: colors.textPrimary }}>3. </Text>
                            Open the built-in <Text style={{ fontWeight: "600" }}>Health</Text> app once so today&apos;s data is initialized.
                          </Text>
                        </>
                      ) : (
                        <>
                          <Text style={[styles.stepText, { color: colors.textSecondary }]}>
                            <Text style={{ fontWeight: "700", color: colors.textPrimary }}>1. </Text>
                            Link your watch companion app (Samsung Health, Fitbit, etc.) to{" "}
                            <Text style={{ fontWeight: "600" }}>Health Connect</Text>.
                          </Text>
                          <Text style={[styles.stepText, { color: colors.textSecondary }]}>
                            <Text style={{ fontWeight: "700", color: colors.textPrimary }}>2. </Text>
                            Open <Text style={{ fontWeight: "600" }}>Health Connect → App permissions → SehatKosh</Text> and allow all categories.
                          </Text>
                        </>
                      )}
                    </View>
                  )}
                </View>

                {/* Actions */}
                <View style={styles.actionsContainer}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={handleSyncPress}
                    disabled={isSyncing}
                    style={[
                      styles.primaryBtn,
                      { backgroundColor: isHealthConnected ? "#10B981" : "#0284C7" },
                    ]}
                  >
                    {isSyncing ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        {isHealthConnected ? (
                          <RefreshCw size={17} color="#FFFFFF" />
                        ) : (
                          <CheckCircle2 size={17} color="#FFFFFF" />
                        )}
                        <Text style={styles.primaryBtnText}>
                          {isHealthConnected ? "Sync Telemetry Now" : "Connect Health Hub"}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={openHealthSettings}
                    style={[
                      styles.secondaryBtn,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "#CBD5E1",
                      },
                    ]}
                  >
                    <ExternalLink size={16} color={colors.textPrimary} />
                    <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                      Open {platformName} App
                    </Text>
                  </TouchableOpacity>

                  {Platform.OS === "ios" && (
                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={openAppSettings}
                      style={[
                        styles.settingsBtn,
                        {
                          backgroundColor: colors.surfaceElevated,
                          borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "#CBD5E1",
                        },
                      ]}
                    >
                      <Settings size={15} color={colors.textSecondary} />
                      <Text style={[styles.settingsBtnText, { color: colors.textSecondary }]}>
                        Open iPhone Settings (Permissions)
                      </Text>
                    </TouchableOpacity>
                  )}
                  {isHealthConnected && (
                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={disconnectHealth}
                      style={[
                        styles.settingsBtn,
                        {
                          backgroundColor: "transparent",
                          borderColor: "rgba(239, 68, 68, 0.35)",
                        },
                      ]}
                    >
                      <Text style={[styles.settingsBtnText, { color: "#EF4444" }]}>
                        Disconnect Telemetry Source
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    justifyContent: "flex-end",
  },
  sheetContainer: {
    maxHeight: "88%",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 22,
    paddingTop: 20,
    paddingBottom: 34,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: "500",
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollArea: {
    flexShrink: 1,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 10,
  },
  statusCard: {
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    gap: 8,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 15,
    fontWeight: "600",
  },
  statusDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  expoNoticeBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  expoNoticeTitle: {
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 4,
  },
  expoNoticeText: {
    fontSize: 12,
    lineHeight: 17,
  },
  instructionBox: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
  },
  accordionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  instructionTitle: {
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  stepsList: {
    gap: 14,
  },
  stepItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  stepNumber: {
    width: 22,
    height: 22,
    borderRadius: 11,
    textAlign: "center",
    lineHeight: 22,
    fontSize: 12,
    fontWeight: "800",
    backgroundColor: "rgba(2, 132, 199, 0.12)",
  },
  stepHeading: {
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 3,
  },
  stepText: {
    fontSize: 12,
    lineHeight: 18,
  },
  actionsContainer: {
    gap: 10,
    marginTop: 4,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 48,
    borderRadius: 24,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "600",
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: "600",
  },
  settingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
  },
  settingsBtnText: {
    fontSize: 13,
    fontWeight: "500",
  },
});
