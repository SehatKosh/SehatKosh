import React, { useState } from "react";
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MoonStar, Sun, Watch } from "lucide-react-native";

import { useTheme } from "../../context/ThemeContext";
import { usePatient } from "../../context/PatientContext";
import { AppleHealthSingleRing } from "../../components/telemetry/AppleHealthSingleRing";
import { BentoMetricCard } from "../../components/telemetry/BentoMetricCard";
import {
  MetricDetailData,
  MetricDetailSheet,
} from "../../components/telemetry/MetricDetailSheet";
import { TelemetrySyncModal } from "../../components/telemetry/TelemetrySyncModal";

const HORIZONTAL_PADDING = 16;

export default function ActivityScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark, toggleTheme } = useTheme();
  const {
    patient,
    telemetry,
    dailyRollup,
    isHealthConnected,
    hasEverConnected,
    isSyncing,
    syncTelemetryNow,
    logManualVitalReading,
  } = usePatient();

  const [selectedMetric, setSelectedMetric] = useState<MetricDetailData | null>(
    null
  );
  const [syncModalVisible, setSyncModalVisible] = useState(false);

  const orderedAsc = [...dailyRollup].reverse();
  const extractSeries = (
    days: number,
    pick: (d: (typeof dailyRollup)[number]) => number | null | undefined
  ): number[] =>
    orderedAsc
      .slice(-days)
      .map(pick)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);

  const buildRecent = (
    pickLabel: (d: (typeof dailyRollup)[number]) => string | null
  ) =>
    dailyRollup
      .map((d) => {
        const val = pickLabel(d);
        return val ? { time: `${d.date} (${d.source})`, value: val } : null;
      })
      .filter((x): x is { time: string; value: string } => x !== null)
      .slice(0, 3);

  const toBars = (vals: number[], fallbackVal: number | null): number[] => {
    if (vals.length >= 2) return vals.slice(-8);
    if (vals.length === 1) return [vals[0]];
    if (fallbackVal && fallbackVal > 0) return [fallbackVal];
    return [0];
  };

  const hr7d = extractSeries(7, (d) => d.restingHr);
  const hr30d = extractSeries(30, (d) => d.restingHr);
  const spo27d = extractSeries(7, (d) => d.avgSpo2);
  const spo230d = extractSeries(30, (d) => d.avgSpo2);
  const bp7d = extractSeries(7, (d) => d.systolicBp);
  const bp30d = extractSeries(30, (d) => d.systolicBp);
  const sleep7d = extractSeries(7, (d) =>
    d.sleepMinutes ? Number((d.sleepMinutes / 60).toFixed(1)) : null
  );
  const sleep30d = extractSeries(30, (d) =>
    d.sleepMinutes ? Number((d.sleepMinutes / 60).toFixed(1)) : null
  );
  const dist7d = extractSeries(7, (d) => d.distanceKm);
  const dist30d = extractSeries(30, (d) => d.distanceKm);
  const gluc7d = extractSeries(7, (d) => d.bloodGlucose);
  const gluc30d = extractSeries(30, (d) => d.bloodGlucose);

  const METRIC_DETAILS: Record<string, MetricDetailData> = {
    hr: {
      id: "hr",
      label: "Heart Rate",
      currentValue: telemetry.restingHr !== null ? String(telemetry.restingHr) : "--",
      unit: "BPM",
      status: telemetry.restingHr !== null ? "Recorded" : "No reading today",
      statusColor: telemetry.restingHr !== null ? "#10B981" : colors.textMuted,
      minRange: "--",
      maxRange: "--",
      sparklinePoints: hr7d.slice(-2),
      series7d: hr7d,
      series30d: hr30d,
      recentReadings: buildRecent((d) => (d.restingHr ? `${d.restingHr} BPM` : null)),
    },
    spo2: {
      id: "spo2",
      label: "Blood Oxygen",
      currentValue: telemetry.spo2 !== null ? String(telemetry.spo2) : "--",
      unit: "%",
      status: telemetry.spo2 !== null ? "Recorded" : "No reading today",
      statusColor: telemetry.spo2 !== null ? "#10B981" : colors.textMuted,
      minRange: "--",
      maxRange: "--",
      sparklinePoints: spo27d.slice(-2),
      series7d: spo27d,
      series30d: spo230d,
      recentReadings: buildRecent((d) => (d.avgSpo2 ? `${d.avgSpo2}%` : null)),
    },
    bp: {
      id: "bp",
      label: "Blood Pressure",
      currentValue: telemetry.bloodPressure || "--",
      unit: "mmHg",
      status: telemetry.bloodPressure ? "Recorded" : "No reading today",
      statusColor: telemetry.bloodPressure ? "#10B981" : colors.textMuted,
      minRange: "--",
      maxRange: "--",
      sparklinePoints: bp7d.slice(-2),
      series7d: bp7d,
      series30d: bp30d,
      recentReadings: buildRecent((d) =>
        d.systolicBp && d.diastolicBp ? `${d.systolicBp}/${d.diastolicBp} mmHg` : null
      ),
    },
    sleep: {
      id: "sleep",
      label: "Sleep",
      currentValue: telemetry.sleepDuration || "--",
      unit: "hrs",
      status: telemetry.sleepDuration ? "Recorded" : "No sleep session recorded",
      statusColor: telemetry.sleepDuration ? "#818CF8" : colors.textMuted,
      minRange: "--",
      maxRange: "--",
      sparklinePoints: sleep7d.slice(-2),
      series7d: sleep7d,
      series30d: sleep30d,
      recentReadings: buildRecent((d) =>
        d.sleepMinutes ? `${Math.floor(d.sleepMinutes / 60)}h ${d.sleepMinutes % 60}m` : null
      ),
    },
    steps: {
      id: "steps",
      label: "Step Distance",
      currentValue: telemetry.distanceKm > 0 ? `${telemetry.distanceKm}` : "--",
      unit: "KM",
      status: `${Math.round((telemetry.steps / telemetry.stepGoal) * 100)}% of Daily Goal`,
      statusColor: "#38BDF8",
      minRange: "--",
      maxRange: "--",
      sparklinePoints: dist7d.slice(-2),
      series7d: dist7d,
      series30d: dist30d,
      recentReadings: buildRecent((d) =>
        d.distanceKm > 0 ? `${d.distanceKm} KM (${d.steps.toLocaleString()} steps)` : null
      ),
    },
    glucose: {
      id: "glucose",
      label: "Blood Glucose",
      currentValue: telemetry.glucoseMgDl !== null ? String(telemetry.glucoseMgDl) : "--",
      unit: "mg/dL",
      status: telemetry.glucoseMgDl !== null ? "Recorded" : "No reading today",
      statusColor: telemetry.glucoseMgDl !== null ? "#10B981" : colors.textMuted,
      minRange: "--",
      maxRange: "--",
      sparklinePoints: gluc7d.slice(-2),
      series7d: gluc7d,
      series30d: gluc30d,
      recentReadings: buildRecent((d) => (d.bloodGlucose ? `${d.bloodGlucose} mg/dL` : null)),
    },
  };

  const handleLogReading = async (id: string, rawValue: string) => {
    if (id === "bp") {
      const match = rawValue.match(/^(\d{2,3})\s*\/\s*(\d{2,3})$/);
      if (!match) {
        throw new Error("Enter blood pressure as systolic/diastolic, e.g. 120/80.");
      }
      await logManualVitalReading({
        systolicBp: Number(match[1]),
        diastolicBp: Number(match[2]),
      });
      setSelectedMetric(null);
      return;
    }

    const num = Number(rawValue);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error("Please enter a valid positive number.");
    }

    if (id === "hr") await logManualVitalReading({ restingHr: Math.round(num) });
    else if (id === "spo2") await logManualVitalReading({ spo2: Math.min(100, Math.round(num)) });
    else if (id === "glucose") await logManualVitalReading({ bloodGlucose: Math.round(num) });
    else if (id === "steps") await logManualVitalReading({ steps: Math.round(num) });
    setSelectedMetric(null);
  };

  const handleCardPress = (id: string) => {
    if (METRIC_DETAILS[id]) {
      setSelectedMetric(METRIC_DETAILS[id]);
    }
  };

  const topPadding = Math.max(insets.top, 16);

  const platformName = Platform.OS === "ios" ? "Apple Health" : "Health Connect";

  const syncPillText = isSyncing
    ? "Syncing..."
    : isHealthConnected
    ? platformName
    : hasEverConnected
    ? "Disconnected"
    : "Connect Watch";

  const syncPillColor = isSyncing
    ? "#38BDF8"
    : isHealthConnected
    ? "#10B981"
    : "#F59E0B";

  return (
    <View style={[styles.rootContainer, { backgroundColor: colors.canvas }]}>
      <ScrollView
        style={styles.scrollContainer}
        contentContainerStyle={[
          styles.contentContainer,
          { paddingTop: topPadding, paddingBottom: 120 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isSyncing}
            onRefresh={syncTelemetryNow}
            tintColor={colors.tabBarActive}
            colors={[colors.tabBarActive]}
          />
        }
      >
        {/* ── Top Header: Patient Greeting, Sync Pill, Theme Switcher ──────── */}
        <View style={styles.headerRow}>
          <View>
            <Text
              style={[
                styles.greetingText,
                { color: colors.textPrimary },
              ]}
            >
              {patient.greetingName}
            </Text>
            <Text
              style={[
                styles.dateSubText,
                { color: colors.textSecondary },
              ]}
            >
              Today
            </Text>
          </View>

          <View style={styles.headerRightRow}>
            {/* Interactive Telemetry Sync Pill */}
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setSyncModalVisible(true)}
              style={[
                styles.syncPill,
                {
                  backgroundColor: colors.surface,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "#CBD5E1",
                },
              ]}
            >
              <View style={[styles.liveDot, { backgroundColor: syncPillColor }]} />
              <Watch size={13} color={syncPillColor} />
              <Text
                style={[
                  styles.syncText,
                  { color: colors.textSecondary },
                ]}
              >
                {syncPillText}
              </Text>
            </TouchableOpacity>

            {/* Strict Theme Toggle */}
            <TouchableOpacity
              accessibilityLabel="Toggle Theme"
              onPress={toggleTheme}
              activeOpacity={0.7}
              style={[
                styles.themeBtn,
                {
                  backgroundColor: colors.surface,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "#CBD5E1",
                },
              ]}
            >
              {isDark ? (
                <Sun size={16} color="#FBBF24" />
              ) : (
                <MoonStar size={16} color="#6366F1" />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Section 1: Single Apple Health Activity Ring Hero Card ───────── */}
        <AppleHealthSingleRing
          steps={telemetry.steps}
          distanceKm={telemetry.distanceKm}
          activeKcal={telemetry.activeKcal}
          kcalGoal={telemetry.kcalGoal}
        />

        {/* ── Section 2: Spacious 2-Column Apple Health Bento Metric Grid ─── */}
        <View style={styles.bentoGrid}>
          {/* Row 1: Resting HR & Blood Oxygen */}
          <View style={styles.bentoRow}>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="hr"
                label="Heart Rate"
                sublabel="Today"
                value={telemetry.restingHr !== null ? String(telemetry.restingHr) : "--"}
                unit="BPM"
                accentColor="#FA114F"
                valueColor="#FA114F"
                bars={toBars(hr7d, telemetry.restingHr)}
                onPress={handleCardPress}
              />
            </View>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="spo2"
                label="Blood Oxygen"
                sublabel="Today"
                value={telemetry.spo2 !== null ? String(telemetry.spo2) : "--"}
                unit="%"
                accentColor="#0284C7"
                valueColor="#0284C7"
                bars={toBars(spo27d, telemetry.spo2)}
                onPress={handleCardPress}
              />
            </View>
          </View>

          {/* Row 2: Blood Pressure & Sleep */}
          <View style={styles.bentoRow}>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="bp"
                label="Blood Pressure"
                sublabel="Today"
                value={telemetry.bloodPressure || "--"}
                unit="mmHg"
                accentColor="#F59E0B"
                valueColor="#F59E0B"
                bars={toBars(bp7d, telemetry.bloodPressure ? Number(telemetry.bloodPressure.split("/")[0]) : null)}
                onPress={handleCardPress}
              />
            </View>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="sleep"
                label="Sleep"
                sublabel="Today"
                value={telemetry.sleepDuration || "--"}
                accentColor="#818CF8"
                valueColor="#818CF8"
                bars={toBars(sleep7d, telemetry.sleepDuration ? 7 : null)}
                onPress={handleCardPress}
              />
            </View>
          </View>

          {/* Row 3: Step Distance & Blood Glucose */}
          <View style={styles.bentoRow}>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="steps"
                label="Step Distance"
                sublabel="Today"
                value={telemetry.distanceKm > 0 ? `${telemetry.distanceKm}` : "--"}
                unit="KM"
                accentColor="#38BDF8"
                valueColor="#38BDF8"
                bars={toBars(dist7d, telemetry.distanceKm)}
                onPress={handleCardPress}
              />
            </View>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="glucose"
                label="Blood Glucose"
                sublabel="Today"
                value={telemetry.glucoseMgDl !== null ? String(telemetry.glucoseMgDl) : "--"}
                unit="mg/dL"
                accentColor="#10B981"
                valueColor="#10B981"
                bars={toBars(gluc7d, telemetry.glucoseMgDl)}
                onPress={handleCardPress}
              />
            </View>
          </View>
        </View>
      </ScrollView>

      {/* ── Interactive Detail Bottom Sheet Modal ── */}
      <MetricDetailSheet
        data={selectedMetric}
        onClose={() => setSelectedMetric(null)}
        onLogReading={handleLogReading}
      />

      {/* ── Wearable Telemetry Sync Modal ── */}
      <TelemetrySyncModal
        visible={syncModalVisible}
        onClose={() => setSyncModalVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rootContainer: {
    flex: 1,
  },
  scrollContainer: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: HORIZONTAL_PADDING,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
    marginTop: 4,
  },
  greetingText: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  dateSubText: {
    fontSize: 13,
    fontWeight: "500",
    marginTop: 1,
  },
  headerRightRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  syncPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9999,
    borderWidth: 1,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  syncText: {
    fontSize: 12,
    fontWeight: "600",
  },
  themeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  bentoGrid: {
    gap: 12,
  },
  bentoRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 12,
  },
  cardCol: {
    flex: 1,
  },
});
