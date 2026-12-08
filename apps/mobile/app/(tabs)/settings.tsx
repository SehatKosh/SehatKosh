import {
  Activity,
  ChevronRight,
  Download,
  Fingerprint,
  Info,
  LogOut,
  Monitor,
  MoonStar,
  RefreshCw,
  Server,
  ShieldCheck,
  Sun,
} from "lucide-react-native";
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useState } from "react";
import { router } from "expo-router";
import Constants from "expo-constants";
import * as FileSystem from "expo-file-system/legacy";
import { ThemeMode, useTheme } from "../../context/ThemeContext";
import { usePatient } from "../../context/PatientContext";
import { telemetryStatusLabel } from "../../services/telemetryService";
import { useConsents } from "../../context/ConsentContext";
import { checkForAppUpdates, type UpdateCheckResult } from "../../services/appUpdater";
import { UpdateAvailableModal } from "../../components/UpdateAvailableModal";
import { ServerConfigModal } from "../../components/avi/ServerConfigModal";

// ── Reusable Row Component ──────────────────────────────────────────────────
function SettingRow({
  icon,
  title,
  detail,
  control,
  onPress,
  destructive,
  isLast,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  control?: React.ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  isLast?: boolean;
}) {
  const { colors, isDark } = useTheme();

  return (
    <TouchableOpacity
      onPress={onPress}
      style={[
        styles.settingRow,
        !isLast && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}
      activeOpacity={onPress ? 0.6 : 1}
    >
      <View
        style={[
          styles.iconContainer,
          {
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "#F1F5F9",
          },
        ]}
      >
        {icon}
      </View>
      <View style={styles.settingTextContainer}>
        <Text
          style={[
            styles.settingTitle,
            { color: destructive ? "#EF4444" : colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.settingDetail,
            { color: colors.textSecondary },
          ]}
        >
          {detail}
        </Text>
      </View>
      {control ?? <ChevronRight size={18} color={colors.textMuted} />}
    </TouchableOpacity>
  );
}

// ── Theme Segmented Control ────────────────────────────────────────────────
const THEME_OPTIONS: { mode: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { mode: "light", label: "Light", Icon: Sun },
  { mode: "dark", label: "Dark", Icon: MoonStar },
  { mode: "system", label: "Auto", Icon: Monitor },
];

function ThemeSelector() {
  const { colors, isDark, mode, setMode } = useTheme();
  return (
    <View
      style={[
        styles.segment,
        { backgroundColor: isDark ? "#0B0E14" : "#F1F5F9", borderColor: colors.border },
      ]}
    >
      {THEME_OPTIONS.map(({ mode: m, label, Icon }) => {
        const active = mode === m;
        return (
          <TouchableOpacity
            key={m}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => setMode(m)}
            activeOpacity={0.8}
            style={[
              styles.segmentBtn,
              active && { backgroundColor: isDark ? "#1E2536" : "#FFFFFF" },
            ]}
          >
            <Icon
              size={15}
              color={active ? colors.textPrimary : colors.textSecondary}
              strokeWidth={2.2}
            />
            <Text
              style={[
                styles.segmentText,
                {
                  color: active ? colors.textPrimary : colors.textSecondary,
                  fontWeight: active ? "700" : "500",
                },
              ]}
            >
              {label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ── Main Settings Screen ────────────────────────────────────────────────────
export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const {
    patient,
    telemetry,
    isHealthConnected,
    hasEverConnected,
    isSyncing,
    connectHealth,
    disconnectHealth,
    logout,
    profile,
    encounters,
    dailyRollup,
    sevenDayBaseline,
    telemetryShareSummary,
  } = usePatient();
  const healthStatus = telemetryStatusLabel({
    conn: telemetry.connectionState,
    isSyncing,
    isHealthConnected,
    hasEverConnected,
    connectedLabel: "Connected",
    neverConnectedLabel: "Not connected",
  });
  const { consents, pending, lastCheckedAt, error: consentError, isOffline: consentOffline } = useConsents();

  const [biometricsEnabled, setBiometricsEnabled] = useState(false);
  const [serverConfigOpen, setServerConfigOpen] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);

  const activeDoctors = consents.length - pending.length;
  const doctorAccessDetail =
    lastCheckedAt === null
      ? consentError
        ? consentOffline
          ? "Unavailable offline"
          : "Can't check right now"
        : "Checking…"
      : pending.length > 0
      ? `${pending.length} new request${pending.length > 1 ? "s" : ""}`
      : activeDoctors > 0
      ? `${activeDoctors} doctor${activeDoctors > 1 ? "s" : ""} can view your records`
      : "No one has access";

  const [isExporting, setIsExporting] = useState(false);

  const handleExportHealthRecord = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const exportedAt = new Date().toISOString();
      const record = {
        format: "sehatkosh.health-record.v1",
        exportedAt,
        profile: profile ? { id: profile.id, displayName: profile.display_name, role: profile.role } : null,
        patient,
        healthSummary: {
          telemetry,
          sevenDayBaseline,
          dailyRollup,
          summaryText: telemetryShareSummary,
        },
        records: encounters.map(({ attachment, ...rest }) => ({
          ...rest,
          attachment: attachment
            ? { fileName: attachment.fileName, mimeType: attachment.mimeType }
            : null,
        })),
      };
      const json = JSON.stringify(record, null, 2);
      const safeName = (patient.fullName || "patient").replace(/[^a-z0-9]+/gi, "_");
      const baseName = `health-record-${safeName}-${exportedAt.slice(0, 10)}`;
      const doneMessage = `${encounters.length} record${encounters.length === 1 ? "" : "s"} exported.`;
      if (Platform.OS === "android") {
        // Save a real .json file into a folder the user picks (no expo-sharing installed).
        const SAF = FileSystem.StorageAccessFramework;
        const perm = await SAF.requestDirectoryPermissionsAsync();
        if (!perm.granted) return;
        const fileUri = await SAF.createFileAsync(perm.directoryUri, baseName, "application/json");
        await FileSystem.writeAsStringAsync(fileUri, json, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        Alert.alert("Health record saved", `${doneMessage}
Saved as ${baseName}.json in the folder you chose.`);
        return;
      }
      const dir = FileSystem.documentDirectory ?? FileSystem.cacheDirectory;
      if (!dir) throw new Error("No writable storage available on this device.");
      const fileUri = `${dir}${baseName}.json`;
      await FileSystem.writeAsStringAsync(fileUri, json, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const result = await Share.share(
        { url: fileUri, title: "SehatKosh Health Record" },
        { dialogTitle: "Share health record", subject: "SehatKosh Health Record" }
      );
      if (result.action !== Share.dismissedAction) {
        Alert.alert("Health record ready", doneMessage);
      }
    } catch (err) {
      Alert.alert(
        "Export failed",
        err instanceof Error ? err.message : "Could not export your health record."
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleCheckUpdates = async () => {
    setIsCheckingUpdate(true);
    try {
      const result = await checkForAppUpdates({ force: true });
      if (result.updateAvailable) {
        setUpdateInfo(result);
        setShowUpdateModal(true);
      } else if (result.error) {
        Alert.alert("Couldn't check for updates", result.error);
      } else {
        Alert.alert("You're up to date", `Version ${result.currentVersion} is the latest.`);
      }
    } catch {
      Alert.alert("Couldn't check for updates", "Please check your internet connection.");
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const topPadding = Math.max(insets.top, 16) + 4;
  const group = [styles.cardGroup, { backgroundColor: colors.surface, borderColor: colors.border }];
  const heading = [styles.sectionHeading, { color: colors.textSecondary }];

  return (
    <View style={[styles.rootContainer, { backgroundColor: colors.canvas }]}>
      <ScrollView
        style={styles.scrollContainer}
        contentContainerStyle={[
          styles.contentContainer,
          { paddingTop: topPadding, paddingBottom: 120 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.screenTitle, { color: colors.textPrimary }]}>Settings</Text>

        {/* ── Profile Card → Personal & Health ─────────────────────────── */}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open personal and health profile"
          onPress={() => router.push("/profile")}
          activeOpacity={0.75}
          style={[
            styles.profileCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View
            style={[
              styles.avatarContainer,
              { backgroundColor: isDark ? "rgba(14, 165, 233, 0.2)" : "#E0F2FE" },
            ]}
          >
            <Text style={[styles.avatarText, { color: isDark ? "#38BDF8" : "#0284C7" }]}>
              {patient.initials}
            </Text>
          </View>
          <Text
            style={[styles.profileName, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {patient.fullName}
          </Text>
          <ChevronRight size={18} color={colors.textMuted} />
        </TouchableOpacity>

        {/* ── Connections ──────────────────────────────────────────────── */}
        <Text style={heading}>Connections</Text>
        <View style={group}>
          <SettingRow
            icon={<Activity size={19} color="#10B981" />}
            title="Health Connect"
            detail={healthStatus}
            isLast
            control={
              <Switch
                value={isHealthConnected}
                onValueChange={async (val) => {
                  if (val) await connectHealth();
                  else await disconnectHealth();
                }}
                trackColor={{ false: "#64748B", true: "#86EFAC" }}
                thumbColor={isHealthConnected ? "#10B981" : "#F1F5F9"}
              />
            }
          />
        </View>

        {/* ── Privacy ──────────────────────────────────────────────────── */}
        <Text style={heading}>Privacy</Text>
        <View style={group}>
          <SettingRow
            icon={<ShieldCheck size={19} color={pending.length > 0 ? "#F59E0B" : "#10B981"} />}
            title="Doctor Access"
            detail={doctorAccessDetail}
            onPress={() => router.push("/doctor-approvals")}
          />
          <SettingRow
            icon={<Fingerprint size={19} color={colors.textSecondary} />}
            title="Lock with fingerprint"
            detail="Ask for fingerprint when opening the app"
            control={
              <Switch
                value={biometricsEnabled}
                onValueChange={setBiometricsEnabled}
                trackColor={{ false: "#64748B", true: "#86EFAC" }}
                thumbColor={biometricsEnabled ? "#10B981" : "#F1F5F9"}
              />
            }
          />
          <SettingRow
            icon={<Download size={19} color={colors.textSecondary} />}
            title="Download Health Record"
            detail={isExporting ? "Preparing export…" : "Save a shareable copy of your medical history"}
            isLast
            onPress={() =>
              Alert.alert(
                "Download Health Record",
                "We'll prepare a copy of your medical history that you can share with any hospital.",
                [
                  { text: "Cancel", style: "cancel" },
                  { text: "Download", onPress: () => void handleExportHealthRecord() },
                ]
              )
            }
          />
        </View>

        {/* ── Appearance ───────────────────────────────────────────────── */}
        <Text style={heading}>Appearance</Text>
        <ThemeSelector />

        {/* ── About ────────────────────────────────────────────────────── */}
        <Text style={heading}>About</Text>
        <View style={group}>
          <SettingRow
            icon={<Info size={19} color={colors.textSecondary} />}
            title="Version"
            detail={`${Constants.expoConfig?.version || "1.0.0"} (${Constants.expoConfig?.android?.versionCode || 1})`}
            control={<View />}
          />
          <SettingRow
            icon={
              isCheckingUpdate ? (
                <ActivityIndicator size="small" color="#0284C7" />
              ) : (
                <RefreshCw size={19} color={colors.textSecondary} />
              )
            }
            title="Check for Updates"
            detail={isCheckingUpdate ? "Checking..." : "See if a newer version is available"}
            onPress={isCheckingUpdate ? undefined : handleCheckUpdates}
          />
          <SettingRow
            icon={<Server size={19} color={colors.textSecondary} />}
            title="Server Connection"
            detail="For testing with a local server"
            isLast
            onPress={() => setServerConfigOpen(true)}
          />
        </View>

        {/* ── Log Out ──────────────────────────────────────────────────── */}
        <TouchableOpacity
          onPress={() =>
            Alert.alert("Log out?", "Your health data stays saved on this phone.", [
              { text: "Cancel", style: "cancel" },
              {
                text: "Log Out",
                style: "destructive",
                onPress: async () => {
                  await logout(); // keeps local records on this phone
                  router.replace("/(auth)/login");
                },
              },
            ])
          }
          activeOpacity={0.7}
          style={[
            styles.logoutBtn,
            {
              backgroundColor: isDark ? "rgba(239, 68, 68, 0.12)" : "#FEF2F2",
              borderColor: isDark ? "rgba(239, 68, 68, 0.25)" : "#FECDD3",
            },
          ]}
        >
          <LogOut size={18} color="#EF4444" />
          <Text style={styles.logoutText}>Log Out</Text>
        </TouchableOpacity>
      </ScrollView>

      <UpdateAvailableModal
        visible={showUpdateModal}
        updateInfo={updateInfo}
        onClose={() => setShowUpdateModal(false)}
      />
      <ServerConfigModal
        visible={serverConfigOpen}
        onClose={() => setServerConfigOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rootContainer: { flex: 1 },
  scrollContainer: { flex: 1 },
  contentContainer: { paddingHorizontal: 20 },
  screenTitle: {
    fontSize: 32,
    fontWeight: "700",
    letterSpacing: -0.5,
    marginBottom: 16,
  },
  profileCard: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  avatarContainer: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { fontSize: 19, fontWeight: "700" },
  profileName: { flex: 1, fontSize: 18, fontWeight: "700", letterSpacing: -0.2 },
  sectionHeading: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    marginTop: 24,
    marginBottom: 10,
  },
  cardGroup: { borderRadius: 20, borderWidth: 1, paddingHorizontal: 16 },
  settingRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14 },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  settingTextContainer: { flex: 1, marginRight: 8 },
  settingTitle: { fontSize: 14, fontWeight: "600" },
  settingDetail: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  segment: {
    flexDirection: "row",
    borderRadius: 16,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
  },
  segmentText: { fontSize: 13 },
  logoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 28,
  },
  logoutText: { fontSize: 14, fontWeight: "600", color: "#EF4444" },
});
