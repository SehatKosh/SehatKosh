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
import { Watch } from "lucide-react-native";

import { useTheme } from "../../context/ThemeContext";
import { usePatient } from "../../context/PatientContext";
import { AppleHealthSingleRing } from "../../components/telemetry/AppleHealthSingleRing";
import {
  BentoHistoryPoint,
  BentoMetricCard,
  relativeDayLabel,
} from "../../components/telemetry/BentoMetricCard";
import {
  MetricDetailData,
  MetricDetailSheet,
} from "../../components/telemetry/MetricDetailSheet";
import { TelemetrySyncModal } from "../../components/telemetry/TelemetrySyncModal";
import {
  DailyTelemetrySummary,
  TELEMETRY_HISTORY_DAYS,
  TELEMETRY_LIMITS,
  TELEMETRY_PROVENANCE_LABEL,
  TelemetryMetric,
  formatLastUpdated,
  isManualMetric,
  telemetryStatusLabel,
  toLocalDateKey,
} from "../../services/telemetryService";

const HORIZONTAL_PADDING = 16;

export default function ActivityScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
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

  // ── Saved multi-day history (DailyTelemetrySummary[], newest first) ─────────
  type Day = DailyTelemetrySummary;
  type Pick = (d: Day) => number | null | undefined;

  const todayKey = toLocalDateKey(new Date());
  const byDate = new Map<string, Day>();
  for (const d of dailyRollup) {
    if (!byDate.has(d.date)) byDate.set(d.date, d);
  }

  const lastNDateKeys = (n: number): string[] => {
    const now = new Date();
    return Array.from({ length: n }, (_, i) =>
      toLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1 - i)))
    );
  };
  const last7Keys = lastNDateKeys(TELEMETRY_HISTORY_DAYS);

  const validNum = (v: number | null | undefined): v is number =>
    typeof v === "number" && Number.isFinite(v) && v > 0;

  /** 7 slots oldest → newest; today's slot uses the live snapshot when the rollup lacks it. */
  const historyPoints = (pick: Pick, todayLive: number | null): BentoHistoryPoint[] =>
    last7Keys.map((key) => {
      const day = byDate.get(key);
      const saved = day ? pick(day) : null;
      if (validNum(saved)) return { date: key, value: saved };
      if (key === todayKey && validNum(todayLive)) return { date: key, value: todayLive };
      return { date: key, value: null };
    });

  /** Series (oldest → newest) of valid values for the detail sheet chart. */
  const extractSeries = (days: number, pick: Pick): number[] => {
    const cutoff = lastNDateKeys(days)[0];
    return [...dailyRollup]
      .filter((d) => d.date >= cutoff)
      .reverse()
      .map(pick)
      .filter(validNum);
  };

  const latestSaved = (pick: Pick): { day: Day; value: number } | null => {
    for (const d of dailyRollup) {
      const v = pick(d);
      if (validNum(v)) return { day: d, value: v };
    }
    return null;
  };

  /** Per-day source label; manual entries read "Manual", never the device name. */
  const daySourceLabel = (d: Day, metric: TelemetryMetric): string =>
    isManualMetric(d.manualMetrics, metric) || d.source === "Manual Entry" ? "Manual" : d.source;

  const buildHistoryRows = (metric: TelemetryMetric, formatDay: (d: Day) => string | null) =>
    dailyRollup
      .map((d) => {
        const val = formatDay(d);
        return val
          ? { date: d.date, dateLabel: relativeDayLabel(d.date), value: val, source: daySourceLabel(d, metric) }
          : null;
      })
      .filter(
        (x): x is { date: string; dateLabel: string; value: string; source: string } =>
          x !== null
      );

  const fmtSleep = (mins: number) => `${Math.floor(mins / 60)}h ${Math.round(mins % 60)}m`;

  /**
   * Resolves what a card shows: today's live value if present, otherwise the
   * most recent saved reading with its date ("Yesterday", "Dec 4").
   */
  const provenanceTag = telemetry.provenance
    ? TELEMETRY_PROVENANCE_LABEL[telemetry.provenance]
    : null;
  const resolveDisplay = (
    liveValue: string | null,
    pick: Pick,
    formatDay: (d: Day) => string | null,
    metric?: TelemetryMetric
  ): { value: string; sublabel: string; isToday: boolean; hasValue: boolean } => {
    if (liveValue) {
      const updated = metric ? formatLastUpdated(telemetry.measuredAt?.[metric]) : null;
      const base = updated ?? "Today";
      const tag = isManualMetric(telemetry.manualMetrics, metric) ? "Manual" : provenanceTag;
      const sublabel = tag ? `${base} · ${tag}` : base;
      return { value: liveValue, sublabel, isToday: true, hasValue: true };
    }
    const latest = latestSaved(pick);
    if (latest) {
      const formatted = formatDay(latest.day);
      if (formatted) {
        const dayLabel = relativeDayLabel(latest.day.date);
        const manual = metric ? daySourceLabel(latest.day, metric) === "Manual" : false;
        return {
          value: formatted,
          sublabel: manual ? `${dayLabel} · Manual` : dayLabel,
          isToday: latest.day.date === todayKey,
          hasValue: true,
        };
      }
    }
    return { value: "--", sublabel: "Today", isToday: false, hasValue: false };
  };

  // Pickers
  const pickHr: Pick = (d) => d.restingHr;
  const pickSpo2: Pick = (d) => d.avgSpo2;
  const pickSys: Pick = (d) => d.systolicBp;
  const pickSleepH: Pick = (d) =>
    d.sleepMinutes ? Number((d.sleepMinutes / 60).toFixed(1)) : null;
  const pickDist: Pick = (d) => d.distanceKm;
  const pickGluc: Pick = (d) => d.bloodGlucose;

  // Day formatters (card value, no unit)
  const fmtHrDay = (d: Day) => (validNum(d.restingHr) ? String(d.restingHr) : null);
  const fmtSpo2Day = (d: Day) => (validNum(d.avgSpo2) ? String(d.avgSpo2) : null);
  const fmtBpDay = (d: Day) =>
    validNum(d.systolicBp) && validNum(d.diastolicBp) ? `${d.systolicBp}/${d.diastolicBp}` : null;
  const fmtSleepDay = (d: Day) => (validNum(d.sleepMinutes) ? fmtSleep(d.sleepMinutes) : null);
  const fmtDistDay = (d: Day) => (validNum(d.distanceKm) ? String(d.distanceKm) : null);
  const fmtGlucDay = (d: Day) => (validNum(d.bloodGlucose) ? String(d.bloodGlucose) : null);

  const liveSys = telemetry.bloodPressure ? Number(telemetry.bloodPressure.split("/")[0]) : null;
  const liveSleepH = (() => {
    const m = telemetry.sleepDuration?.match(/(\d+)h\s*(\d+)?m?/);
    return m ? Number((Number(m[1]) + Number(m[2] || 0) / 60).toFixed(1)) : null;
  })();

  const hrDisplay = resolveDisplay(
    telemetry.restingHr !== null ? String(telemetry.restingHr) : null,
    pickHr,
    fmtHrDay,
    "heartRate"
  );
  const spo2Display = resolveDisplay(
    telemetry.spo2 !== null ? String(telemetry.spo2) : null,
    pickSpo2,
    fmtSpo2Day,
    "spo2"
  );
  const bpDisplay = resolveDisplay(
    telemetry.bloodPressure || null,
    pickSys,
    fmtBpDay,
    "bloodPressure"
  );
  const sleepDisplay = resolveDisplay(
    telemetry.sleepDuration || null,
    pickSleepH,
    fmtSleepDay,
    "sleep"
  );
  const distDisplay = resolveDisplay(
    telemetry.distanceKm > 0 ? String(telemetry.distanceKm) : null,
    pickDist,
    fmtDistDay,
    "steps"
  );
  const glucDisplay = resolveDisplay(
    telemetry.glucoseMgDl !== null ? String(telemetry.glucoseMgDl) : null,
    pickGluc,
    fmtGlucDay,
    "glucose"
  );

  const hrHistory = historyPoints(pickHr, telemetry.restingHr);
  const spo2History = historyPoints(pickSpo2, telemetry.spo2);
  const bpHistory = historyPoints(pickSys, liveSys);
  const sleepHistory = historyPoints(pickSleepH, liveSleepH);
  const distHistory = historyPoints(pickDist, telemetry.distanceKm);
  const glucHistory = historyPoints(pickGluc, telemetry.glucoseMgDl);

  const hr7d = extractSeries(7, pickHr);
  const hr30d = extractSeries(30, pickHr);
  const spo27d = extractSeries(7, pickSpo2);
  const spo230d = extractSeries(30, pickSpo2);
  const bp7d = extractSeries(7, pickSys);
  const bp30d = extractSeries(30, pickSys);
  const sleep7d = extractSeries(7, pickSleepH);
  const sleep30d = extractSeries(30, pickSleepH);
  const dist7d = extractSeries(7, pickDist);
  const dist30d = extractSeries(30, pickDist);
  const gluc7d = extractSeries(7, pickGluc);
  const gluc30d = extractSeries(30, pickGluc);

  const statusFor = (
    disp: { sublabel: string; isToday: boolean; hasValue: boolean },
    activeColor: string,
    emptyText = "No reading yet"
  ) =>
    disp.isToday
      ? { status: "Recorded today", statusColor: activeColor }
      : disp.hasValue
      ? { status: `Last recorded ${disp.sublabel}`, statusColor: activeColor }
      : { status: emptyText, statusColor: colors.textMuted };

  const METRIC_DETAILS: Record<string, MetricDetailData> = {
    hr: {
      id: "hr",
      label: "Heart Rate",
      currentValue: hrDisplay.value,
      unit: "BPM",
      ...statusFor(hrDisplay, "#10B981"),
      minRange: "--",
      maxRange: "--",
      sparklinePoints: hr7d.slice(-2),
      series7d: hr7d,
      series30d: hr30d,
      recentReadings: [],
      history: buildHistoryRows("heartRate", (d) => {
        if (!validNum(d.restingHr)) return null;
        const range =
          validNum(d.minHr) && validNum(d.maxHr) && d.minHr !== d.maxHr
            ? ` (${d.minHr}–${d.maxHr})`
            : "";
        return `${d.restingHr} BPM${range}`;
      }),
    },
    spo2: {
      id: "spo2",
      label: "Blood Oxygen",
      currentValue: spo2Display.value,
      unit: "%",
      ...statusFor(spo2Display, "#10B981"),
      minRange: "--",
      maxRange: "--",
      sparklinePoints: spo27d.slice(-2),
      series7d: spo27d,
      series30d: spo230d,
      recentReadings: [],
      history: buildHistoryRows("spo2", (d) => (validNum(d.avgSpo2) ? `${d.avgSpo2}%` : null)),
    },
    bp: {
      id: "bp",
      label: "Blood Pressure",
      currentValue: bpDisplay.value,
      unit: "mmHg",
      ...statusFor(bpDisplay, "#10B981"),
      minRange: "--",
      maxRange: "--",
      sparklinePoints: bp7d.slice(-2),
      series7d: bp7d,
      series30d: bp30d,
      recentReadings: [],
      history: buildHistoryRows("bloodPressure", (d) => {
        const v = fmtBpDay(d);
        return v ? `${v} mmHg` : null;
      }),
    },
    sleep: {
      id: "sleep",
      label: "Sleep",
      currentValue: sleepDisplay.value,
      unit: "hrs",
      ...statusFor(sleepDisplay, "#818CF8", "No sleep session recorded"),
      minRange: "--",
      maxRange: "--",
      sparklinePoints: sleep7d.slice(-2),
      series7d: sleep7d,
      series30d: sleep30d,
      recentReadings: [],
      history: buildHistoryRows("sleep", fmtSleepDay),
    },
    steps: {
      id: "steps",
      label: "Step Distance",
      currentValue: distDisplay.value,
      unit: "KM",
      status: distDisplay.isToday
        ? `${Math.round((telemetry.steps / Math.max(1, telemetry.stepGoal)) * 100)}% of Daily Goal`
        : distDisplay.hasValue
        ? `Last recorded ${distDisplay.sublabel}`
        : "No steps recorded yet",
      statusColor: distDisplay.hasValue ? "#38BDF8" : colors.textMuted,
      minRange: "--",
      maxRange: "--",
      sparklinePoints: dist7d.slice(-2),
      series7d: dist7d,
      series30d: dist30d,
      recentReadings: [],
      history: buildHistoryRows("steps", (d) =>
        validNum(d.distanceKm) || validNum(d.steps)
          ? `${d.distanceKm} KM · ${d.steps.toLocaleString()} steps`
          : null
      ),
    },
    glucose: {
      id: "glucose",
      label: "Blood Glucose",
      currentValue: glucDisplay.value,
      unit: "mg/dL",
      ...statusFor(glucDisplay, "#10B981"),
      minRange: "--",
      maxRange: "--",
      sparklinePoints: gluc7d.slice(-2),
      series7d: gluc7d,
      series30d: gluc30d,
      recentReadings: [],
      history: buildHistoryRows("glucose", (d) =>
        validNum(d.bloodGlucose) ? `${d.bloodGlucose} mg/dL` : null
      ),
    },
  };

  const handleLogReading = async (id: string, rawValue: string) => {
    if (id === "bp") {
      const match = rawValue.match(/^(\d{2,3})\s*\/\s*(\d{2,3})$/);
      if (!match) {
        throw new Error("Enter blood pressure as systolic/diastolic, e.g. 120/80.");
      }
      const sys = Number(match[1]);
      const dia = Number(match[2]);
      const L = TELEMETRY_LIMITS;
      if (sys < L.systolicBp.min || sys > L.systolicBp.max || dia < L.diastolicBp.min || dia > L.diastolicBp.max) {
        throw new Error(
          `BP must be ${L.systolicBp.min}-${L.systolicBp.max} / ${L.diastolicBp.min}-${L.diastolicBp.max} mmHg.`
        );
      }
      await logManualVitalReading({ systolicBp: sys, diastolicBp: dia });
      setSelectedMetric(null);
      return;
    }

    const num = Number(rawValue);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error("Please enter a valid positive number.");
    }

    if (id === "hr") await logManualVitalReading({ restingHr: Math.round(num) });
    else if (id === "spo2") await logManualVitalReading({ spo2: Math.round(num) });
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

  const conn = telemetry.connectionState;
  const syncPillText = telemetryStatusLabel({
    conn,
    isSyncing,
    isHealthConnected,
    hasEverConnected,
    connectedLabel: platformName,
    neverConnectedLabel: "Connect Watch",
  });

  const syncPillColor = isSyncing
    ? "#38BDF8"
    : conn === "error"
    ? "#EF4444"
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
        {/* ── Top Header: Greeting + Sync Pill ──────── */}
        <View style={styles.headerRow}>
          <Text
            style={[styles.greetingText, { color: colors.textPrimary }]}
          >
            {patient.greetingName}
          </Text>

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
                sublabel={hrDisplay.sublabel}
                value={hrDisplay.value}
                unit="BPM"
                accentColor="#FA114F"
                valueColor="#FA114F"
                history={hrHistory}
                barScale="range"
                onPress={handleCardPress}
              />
            </View>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="spo2"
                label="Blood Oxygen"
                sublabel={spo2Display.sublabel}
                value={spo2Display.value}
                unit="%"
                accentColor="#0284C7"
                valueColor="#0284C7"
                history={spo2History}
                barScale="range"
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
                sublabel={bpDisplay.sublabel}
                value={bpDisplay.value}
                unit="mmHg"
                accentColor="#F59E0B"
                valueColor="#F59E0B"
                history={bpHistory}
                barScale="range"
                onPress={handleCardPress}
              />
            </View>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="sleep"
                label="Sleep"
                sublabel={sleepDisplay.sublabel}
                value={sleepDisplay.value}
                accentColor="#818CF8"
                valueColor="#818CF8"
                history={sleepHistory}
                barScale="zero"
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
                sublabel={distDisplay.sublabel}
                value={distDisplay.value}
                unit="KM"
                accentColor="#38BDF8"
                valueColor="#38BDF8"
                history={distHistory}
                barScale="zero"
                onPress={handleCardPress}
              />
            </View>
            <View style={styles.cardCol}>
              <BentoMetricCard
                id="glucose"
                label="Blood Glucose"
                sublabel={glucDisplay.sublabel}
                value={glucDisplay.value}
                unit="mg/dL"
                accentColor="#10B981"
                valueColor="#10B981"
                history={glucHistory}
                barScale="range"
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
