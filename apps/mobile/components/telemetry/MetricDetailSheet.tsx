import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { MessageSquare, Plus, X } from "lucide-react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../context/ThemeContext";

export interface MetricDetailData {
  id: string;
  label: string;
  currentValue: string;
  unit: string;
  status: string;
  statusColor: string;
  minRange?: string;
  maxRange?: string;
  sparklinePoints: number[];
  series7d?: number[];
  series30d?: number[];
  recentReadings: Array<{ time: string; value: string }>;
  /** Saved daily readings (newest first) for the "Recent History" list. */
  history?: Array<{ date: string; dateLabel: string; value: string; source?: string }>;
}

interface MetricDetailSheetProps {
  data: MetricDetailData | null;
  onClose: () => void;
  onLogReading?: (id: string, rawValue: string) => Promise<void>;
}

const { width } = Dimensions.get("window");

const INPUT_HINTS: Record<string, string> = {
  hr: "e.g. 74",
  spo2: "e.g. 98",
  bp: "e.g. 120/80",
  glucose: "e.g. 96",
  steps: "e.g. 5200",
};

export function MetricDetailSheet({ data, onClose, onLogReading }: MetricDetailSheetProps) {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const [range, setRange] = useState<"24H" | "7D" | "30D">("7D");
  const [showLogInput, setShowLogInput] = useState(false);
  const [logValue, setLogValue] = useState("");
  const [bpSys, setBpSys] = useState("");
  const [bpDia, setBpDia] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Fresh manual-entry state on every open / metric switch (no SpO2 value leaking into Glucose).
  const metricId = data?.id ?? null;
  useEffect(() => {
    setShowLogInput(false);
    setLogValue("");
    setBpSys("");
    setBpDia("");
    setIsSaving(false);
  }, [metricId]);

  if (!data) return null;

  const graphWidth = width - 64;
  const graphHeight = 100;
  const rawPoints =
    range === "30D" && data.series30d && data.series30d.length > 0
      ? data.series30d
      : range === "7D" && data.series7d && data.series7d.length > 0
      ? data.series7d
      : data.sparklinePoints;

  const points = rawPoints.length === 1 ? [rawPoints[0], rawPoints[0]] : rawPoints;
  const hasChart = points.length >= 2;
  const min = hasChart ? Math.min(...points) : 0;
  const max = hasChart ? Math.max(...points) : 0;
  const delta = max - min || 1;

  const pathCoordinates = hasChart
    ? points.map((p, index) => {
        const x = (index / (points.length - 1)) * graphWidth;
        const y = graphHeight - ((p - min) / delta) * (graphHeight - 20) - 10;
        return `${index === 0 ? "M" : "L"} ${x} ${y}`;
      })
    : [];

  const linePath = pathCoordinates.join(" ");
  // BP chart points are systolic only; pair each extreme with that day's saved "sys/dia" reading.
  const bpLabel = (sys: number): string => {
    const days = range === "30D" ? 30 : 7;
    const c = new Date(Date.now() - (days - 1) * 86_400_000);
    const cutoff = `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, "0")}-${String(c.getDate()).padStart(2, "0")}`;
    for (const h of data.history ?? []) {
      const m = h.value.match(/^(\d+)\s*\/\s*(\d+)/);
      if (m && h.date >= cutoff && Number(m[1]) === sys) return `${m[1]}/${m[2]}`;
    }
    return String(sys);
  };
  const fmtExtreme = (v: number) => `${data.id === "bp" ? bpLabel(v) : v} ${data.unit}`;

  const areaPath = hasChart ? `${linePath} L ${graphWidth} ${graphHeight} L 0 ${graphHeight} Z` : "";

  const historyRows: Array<{ key: string; dateLabel: string; sub?: string; value: string }> =
    data.history && data.history.length > 0
      ? data.history.map((h) => ({
          key: h.date,
          dateLabel: h.dateLabel,
          sub: h.dateLabel === h.date ? h.source : [h.date, h.source].filter(Boolean).join(" · "),
          value: h.value,
        }))
      : data.recentReadings.map((r) => ({ key: r.time, dateLabel: r.time, value: r.value }));

  const canLogManually = Boolean(onLogReading && INPUT_HINTS[data.id]);

  const handleSaveManual = async () => {
    const raw =
      data.id === "bp"
        ? bpSys.trim() && bpDia.trim()
          ? `${bpSys.trim()}/${bpDia.trim()}`
          : ""
        : logValue.trim();
    if (!onLogReading || !raw) return;
    setIsSaving(true);
    try {
      await onLogReading(data.id, raw);
      setLogValue("");
      setBpSys("");
      setBpDia("");
      setShowLogInput(false);
    } catch (err) {
      Alert.alert(
        "Invalid Reading",
        err instanceof Error ? err.message : "Please enter a valid number."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleAskAvi = () => {
    const query = `Analyze my recent ${data.label} reading of ${data.currentValue} ${data.unit || ""}.`;
    onClose();
    router.navigate({
      pathname: "/(tabs)/chat",
      params: { initialQuery: query },
    });
  };

  return (
    <Modal
      visible={Boolean(data)}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheetContainer,
            {
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.borderStrong,
              paddingBottom: Math.max(insets.bottom, 24),
            },
          ]}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
              {/* Handle bar */}
              <View style={styles.handleBar} />

              {/* Header */}
              <View style={styles.sheetHeader}>
                <View>
                  <Text
                    style={[
                      styles.sheetLabel,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {data.label}
                  </Text>
                  <View style={styles.valueRow}>
                    <Text
                      style={[
                        styles.sheetValue,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {data.currentValue}
                    </Text>
                    {data.unit ? (
                      <Text
                        style={[
                          styles.sheetUnit,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {data.unit}
                      </Text>
                    ) : null}
                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: `${data.statusColor}22` },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusBadgeText,
                          { color: data.statusColor },
                        ]}
                      >
                        {data.status}
                      </Text>
                    </View>
                  </View>
                </View>

                <TouchableOpacity
                  onPress={onClose}
                  activeOpacity={0.7}
                  style={[
                    styles.closeBtn,
                    { backgroundColor: isDark ? "#1E293B" : "#F1F5F9" },
                  ]}
                >
                  <X size={16} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              {/* Time Range Selector */}
              <View
                style={[
                  styles.rangeSelector,
                  {
                    backgroundColor: isDark ? "#0D1117" : "#F1F5F9",
                    borderColor: colors.border,
                  },
                ]}
              >
                {(["24H", "7D", "30D"] as const).map((r) => (
                  <TouchableOpacity
                    key={r}
                    onPress={() => setRange(r)}
                    activeOpacity={0.8}
                    style={[
                      styles.rangePill,
                      range === r && [
                        styles.rangePillActive,
                        {
                          backgroundColor: isDark ? "#1C212C" : "#FFFFFF",
                          borderColor: colors.border,
                        },
                      ],
                    ]}
                  >
                    <Text
                      style={[
                        styles.rangeText,
                        {
                          color:
                            range === r
                              ? colors.textPrimary
                              : colors.textSecondary,
                          fontWeight: range === r ? "700" : "500",
                        },
                      ]}
                    >
                      {r}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Saved Trend Sparkline Graph */}
              <View style={styles.chartContainer}>
                {hasChart ? (
                  <Svg width={graphWidth} height={graphHeight}>
                    <Defs>
                      <LinearGradient id="sheetGrad" x1="0" y1="0" x2="0" y2="1">
                        <Stop
                          offset="0%"
                          stopColor={data.statusColor}
                          stopOpacity="0.35"
                        />
                        <Stop
                          offset="100%"
                          stopColor={data.statusColor}
                          stopOpacity="0.0"
                        />
                      </LinearGradient>
                    </Defs>
                    <Path d={areaPath} fill="url(#sheetGrad)" />
                    <Path
                      d={linePath}
                      fill="none"
                      stroke={data.statusColor}
                      strokeWidth={2.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </Svg>
                ) : (
                  <Text style={{ fontSize: 12, color: colors.textMuted, textAlign: "center" }}>
                    No saved trend points yet for this range.
                  </Text>
                )}
              </View>

              {/* Recent History — saved daily readings */}
              {historyRows.length > 0 ? (
                <View
                  style={[
                    styles.historyCard,
                    {
                      backgroundColor: isDark ? "#0D1117" : "#F8FAFC",
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.historyHeader}>
                    <Text style={[styles.historyTitle, { color: colors.textPrimary }]}>
                      Recent History
                    </Text>
                    <Text style={[styles.historyCount, { color: colors.textMuted }]}>
                      {historyRows.length} {historyRows.length === 1 ? "day" : "days"}
                    </Text>
                  </View>
                  <ScrollView
                    style={styles.historyScroll}
                    nestedScrollEnabled
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={historyRows.length > 4}
                  >
                    {historyRows.map((row, idx) => (
                      <View
                        key={`${row.key}-${idx}`}
                        style={[
                          styles.historyRow,
                          idx < historyRows.length - 1 && {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: colors.border,
                          },
                        ]}
                      >
                        <View style={{ flex: 1, marginRight: 8 }}>
                          <Text
                            style={[styles.historyDate, { color: colors.textPrimary }]}
                            numberOfLines={1}
                          >
                            {row.dateLabel}
                          </Text>
                          {row.sub ? (
                            <Text
                              style={[styles.historySub, { color: colors.textMuted }]}
                              numberOfLines={1}
                            >
                              {row.sub}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={[styles.historyValue, { color: data.statusColor }]}>
                          {row.value}
                        </Text>
                      </View>
                    ))}
                  </ScrollView>
                </View>
              ) : (
                <Text style={{ fontSize: 12, color: colors.textMuted, textAlign: "center" }}>
                  No saved daily readings yet.
                </Text>
              )}

              {/* Min/Max Baseline Indicator */}
              <View
                style={[
                  styles.rangeIndicatorRow,
                  {
                    backgroundColor: isDark ? "#0D1117" : "#F8FAFC",
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.rangeItem}>
                  <Text style={[styles.rangeLabel, { color: colors.textSecondary }]}>
                    Min ({range})
                  </Text>
                  <Text style={[styles.rangeVal, { color: colors.textPrimary }]}>
                    {hasChart ? fmtExtreme(min) : data.minRange || "--"}
                  </Text>
                </View>
                <View style={styles.rangeItem}>
                  <Text style={[styles.rangeLabel, { color: colors.textSecondary }]}>
                    Max ({range})
                  </Text>
                  <Text style={[styles.rangeVal, { color: colors.textPrimary }]}>
                    {hasChart ? fmtExtreme(max) : data.maxRange || "--"}
                  </Text>
                </View>
              </View>

              {/* Manual Vital Entry */}
              {canLogManually && (
                showLogInput ? (
                  <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                    {data.id === "bp" ? (
                      <>
                        <TextInput
                          value={bpSys}
                          onChangeText={setBpSys}
                          placeholder="Sys 120"
                          placeholderTextColor={colors.textMuted}
                          keyboardType="number-pad"
                          maxLength={3}
                          accessibilityLabel="Systolic"
                          style={{
                            flex: 1,
                            height: 42,
                            borderRadius: 12,
                            borderWidth: 1,
                            borderColor: colors.borderStrong,
                            paddingHorizontal: 12,
                            color: colors.textPrimary,
                            backgroundColor: isDark ? "#0D1117" : "#F8FAFC",
                          }}
                        />
                        <Text style={{ color: colors.textSecondary, fontSize: 18 }}>/</Text>
                        <TextInput
                          value={bpDia}
                          onChangeText={setBpDia}
                          placeholder="Dia 80"
                          placeholderTextColor={colors.textMuted}
                          keyboardType="number-pad"
                          maxLength={3}
                          accessibilityLabel="Diastolic"
                          style={{
                            flex: 1,
                            height: 42,
                            borderRadius: 12,
                            borderWidth: 1,
                            borderColor: colors.borderStrong,
                            paddingHorizontal: 12,
                            color: colors.textPrimary,
                            backgroundColor: isDark ? "#0D1117" : "#F8FAFC",
                          }}
                        />
                      </>
                    ) : (
                      <TextInput
                        value={logValue}
                        onChangeText={setLogValue}
                        placeholder={INPUT_HINTS[data.id]}
                        placeholderTextColor={colors.textMuted}
                        keyboardType="numeric"
                        style={{
                          flex: 1,
                          height: 42,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: colors.borderStrong,
                          paddingHorizontal: 12,
                          color: colors.textPrimary,
                          backgroundColor: isDark ? "#0D1117" : "#F8FAFC",
                        }}
                      />
                    )}
                    <TouchableOpacity
                      onPress={handleSaveManual}
                      disabled={isSaving}
                      style={{
                        height: 42,
                        paddingHorizontal: 16,
                        borderRadius: 12,
                        backgroundColor: "#10B981",
                        justifyContent: "center",
                        alignItems: "center",
                      }}
                    >
                      {isSaving ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 13 }}>
                          Save
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    onPress={() => setShowLogInput(true)}
                    activeOpacity={0.75}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      height: 40,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.borderStrong,
                      backgroundColor: isDark ? "#0D1117" : "#F8FAFC",
                    }}
                  >
                    <Plus size={15} color={colors.textPrimary} />
                    <Text style={{ fontSize: 13, fontWeight: "600", color: colors.textPrimary }}>
                      Log {data.label} Manually
                    </Text>
                  </TouchableOpacity>
                )
              )}

              {/* Quick Action: "Ask Avi About This Metric" */}
              <TouchableOpacity
                onPress={handleAskAvi}
                activeOpacity={0.8}
                style={[
                  styles.askAviBtn,
                  { backgroundColor: colors.tabBarActive },
                ]}
              >
                <MessageSquare size={16} color="#FFFFFF" />
                <Text style={styles.askAviText}>
                  Ask Avi About My {data.label}
                </Text>
              </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
      </KeyboardAvoidingView>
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
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 12,
    maxHeight: "92%",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 20,
    gap: 14,
  },
  handleBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#64748B",
    alignSelf: "center",
    marginBottom: 8,
    opacity: 0.5,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  sheetLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  valueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
    marginTop: 2,
  },
  sheetValue: {
    fontSize: 28,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  sheetUnit: {
    fontSize: 13,
    fontWeight: "600",
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
    marginLeft: 6,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  rangeSelector: {
    flexDirection: "row",
    borderRadius: 9999,
    borderWidth: 1,
    padding: 3,
  },
  rangePill: {
    flex: 1,
    paddingVertical: 6,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: "transparent",
  },
  rangePillActive: {},
  rangeText: {
    fontSize: 12,
  },
  chartContainer: {
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 4,
  },
  rangeIndicatorRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  rangeItem: {
    alignItems: "center",
    gap: 2,
  },
  rangeLabel: {
    fontSize: 11,
    fontWeight: "500",
  },
  rangeVal: {
    fontSize: 14,
    fontWeight: "700",
  },
  historyCard: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
  },
  historyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  historyTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  historyCount: {
    fontSize: 11,
    fontWeight: "500",
  },
  historyScroll: {
    maxHeight: 176,
  },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  historyDate: {
    fontSize: 13,
    fontWeight: "600",
  },
  historySub: {
    fontSize: 11,
    marginTop: 1,
  },
  historyValue: {
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  askAviBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
    marginTop: 4,
  },
  askAviText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#FFFFFF",
  },
});
