import React, { useMemo } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { ChevronRight } from "lucide-react-native";
import { useTheme } from "../../context/ThemeContext";

export interface BentoHistoryPoint {
  date: string; // YYYY-MM-DD (local)
  value: number | null;
}

export interface BentoMetricCardProps {
  id: string;
  label: string;
  sublabel?: string;
  value: string;
  unit?: string;
  valueColor?: string;
  unitColor?: string;
  accentColor?: string;
  /** Real multi-day history (oldest → newest). Preferred over `bars`. */
  history?: BentoHistoryPoint[];
  /**
   * "zero": bar height = value / max (cumulative metrics: steps, distance, sleep).
   * "range": bar height scaled between min and max (vitals: HR, SpO2, BP, glucose).
   */
  barScale?: "zero" | "range";
  bars?: number[]; // raw values (oldest → newest); normalized internally
  ticks?: number[]; // backward-compatible alias
  onPress: (id: string) => void;
}

const SLOT_COUNT = 7;
const EMPTY_HEIGHT = 8;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseDateKey(key: string): Date | null {
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** "Today" / "Yesterday" / "Dec 4" for a local YYYY-MM-DD key. */
export function relativeDayLabel(key: string): string {
  const d = parseDateKey(key);
  if (!d) return key;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((today.getTime() - d.getTime()) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function shortDayLabel(key: string): string {
  const d = parseDateKey(key);
  if (!d) return "";
  const rel = relativeDayLabel(key);
  return rel === "Today" ? "Today" : WEEKDAYS[d.getDay()];
}

function normalizeHeights(values: Array<number | null>, scale: "zero" | "range"): number[] {
  const valid = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (valid.length === 0) return values.map(() => EMPTY_HEIGHT);
  const max = Math.max(...valid);
  const min = Math.min(...valid);
  return values.map((v) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return EMPTY_HEIGHT;
    if (scale === "range") {
      if (max === min) return 70;
      return Math.round(35 + ((v - min) / (max - min)) * 65);
    }
    return Math.max(14, Math.round((v / max) * 100));
  });
}

export function BentoMetricCard({
  id,
  label,
  sublabel = "Today",
  value,
  unit,
  valueColor,
  unitColor,
  accentColor = "#FA114F",
  history,
  barScale = "zero",
  bars,
  ticks,
  onPress,
}: BentoMetricCardProps) {
  const { colors, isDark } = useTheme();

  const isNoData = !value || value === "--" || value === "null";
  const displayValue = isNoData ? "--" : value;

  // Build bar slots from real history (preferred) or legacy raw values.
  const { slots, startLabel, endLabel, hasHistory } = useMemo(() => {
    if (history && history.length > 0) {
      const trimmed = history.slice(-SLOT_COUNT);
      const heights = normalizeHeights(trimmed.map((h) => h.value), barScale);
      const any = trimmed.some((h) => typeof h.value === "number" && h.value > 0);
      return {
        slots: trimmed.map((h, i) => ({
          height: heights[i],
          filled: typeof h.value === "number" && h.value > 0,
          key: h.date,
        })),
        startLabel: shortDayLabel(trimmed[0].date),
        endLabel: shortDayLabel(trimmed[trimmed.length - 1].date),
        hasHistory: any,
      };
    }
    const raw = (bars ?? ticks ?? []).filter((v) => Number.isFinite(v) && v > 0).slice(-SLOT_COUNT);
    const heights = normalizeHeights(raw, barScale);
    const padded = Array.from({ length: SLOT_COUNT }, (_, i) => {
      const idx = i - (SLOT_COUNT - raw.length);
      return idx >= 0
        ? { height: heights[idx], filled: true, key: `b-${i}` }
        : { height: EMPTY_HEIGHT, filled: false, key: `b-${i}` };
    });
    return {
      slots: padded,
      startLabel: `${SLOT_COUNT}d ago`,
      endLabel: "Today",
      hasHistory: raw.length > 0,
    };
  }, [history, bars, ticks, barScale]);

  const displaySublabel = isNoData
    ? hasHistory
      ? "No recent reading"
      : "No data yet"
    : sublabel;

  // Translucent track color
  const trackBgColor = useMemo(() => {
    return isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.05)";
  }, [isDark]);

  const cardBorderColor = isDark
    ? "rgba(255, 255, 255, 0.10)"
    : "rgba(0, 0, 0, 0.08)";

  const chevronBg = isDark
    ? "rgba(255, 255, 255, 0.08)"
    : "rgba(0, 0, 0, 0.04)";

  return (
    <TouchableOpacity
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${displayValue} ${unit || ""}`}
      onPress={() => onPress(id)}
      style={[
        styles.cardContainer,
        {
          backgroundColor: colors.surface,
          borderColor: cardBorderColor,
        },
      ]}
    >
      {/* ── Row 1: Title + Subtle Circular Chevron ── */}
      <View style={styles.headerRow}>
        <Text
          style={[
            styles.titleText,
            { color: colors.textPrimary },
          ]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {label}
        </Text>
        <View style={[styles.chevronCircle, { backgroundColor: chevronBg }]}>
          <ChevronRight
            size={11}
            color={colors.textSecondary}
            strokeWidth={2.4}
          />
        </View>
      </View>

      {/* ── Row 2: Subtitle (Today / Yesterday / Dec 4 / No data) ── */}
      <Text
        style={[
          styles.timestampText,
          { color: isNoData ? colors.textMuted : colors.textSecondary },
        ]}
        numberOfLines={1}
      >
        {displaySublabel}
      </Text>

      {/* ── Row 3: Bold Metric Value + Colored Unit ── */}
      <View style={styles.valueRow}>
        <Text
          style={[
            styles.valueText,
            {
              color: isNoData
                ? colors.textMuted
                : valueColor || colors.textPrimary,
            },
          ]}
          numberOfLines={1}
        >
          {displayValue}
        </Text>
        {unit && !isNoData ? (
          <Text
            style={[
              styles.unitText,
              { color: unitColor || valueColor || accentColor },
            ]}
          >
            {unit}
          </Text>
        ) : null}
      </View>

      {/* ── Row 4: 7-Day History Bars (oldest → newest) ── */}
      <View style={styles.barsContainer}>
        <View style={styles.barsRow}>
          {slots.map((slot) => {
            const filled = slot.filled;
            const clamped = filled ? Math.max(12, Math.min(100, slot.height)) : EMPTY_HEIGHT;
            return (
              <View
                key={slot.key}
                style={[
                  styles.barTrack,
                  { backgroundColor: trackBgColor },
                ]}
              >
                <View
                  style={[
                    styles.barFill,
                    {
                      height: `${clamped}%`,
                      backgroundColor: filled ? accentColor : trackBgColor,
                      opacity: filled && isNoData ? 0.55 : 1,
                    },
                  ]}
                />
              </View>
            );
          })}
        </View>

        {/* Day range indicators for the 7-day history */}
        <View style={styles.timeIndicatorsRow}>
          <Text style={[styles.timeLabel, { color: colors.textMuted }]}>
            {startLabel}
          </Text>
          <Text style={[styles.timeLabel, { color: colors.textMuted }]}>
            {endLabel}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  cardContainer: {
    width: "100%",
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  titleText: {
    fontSize: 13.5,
    fontWeight: "600",
    letterSpacing: -0.2,
    flex: 1,
    marginRight: 4,
  },
  chevronCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  timestampText: {
    fontSize: 11.5,
    fontWeight: "500",
    marginTop: 2,
  },
  valueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
    marginVertical: 8,
  },
  valueText: {
    fontSize: 24,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.5,
  },
  unitText: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  barsContainer: {
    marginTop: 2,
    width: "100%",
  },
  barsRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    height: 32,
    width: "100%",
    paddingHorizontal: 2,
  },
  barTrack: {
    width: 7,
    height: 32,
    borderRadius: 3.5,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  barFill: {
    width: 7,
    borderRadius: 3.5,
  },
  timeIndicatorsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
    marginTop: 4,
    paddingHorizontal: 2,
  },
  timeLabel: {
    fontSize: 9.5,
    fontWeight: "500",
  },
});
