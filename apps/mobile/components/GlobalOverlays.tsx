import { router } from "expo-router";
import { ChevronRight, ScanLine, ShieldCheck, Stethoscope, X } from "lucide-react-native";
import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, { SlideInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useConsents } from "../context/ConsentContext";
import { useTheme } from "../context/ThemeContext";

type IntakeActions = { openIntakeActionSheet: () => void };
const IntakeActionsContext = createContext<IntakeActions | null>(null);

export function useIntakeActions() {
  const context = useContext(IntakeActionsContext);
  if (!context)
    throw new Error("useIntakeActions must be used inside GlobalOverlays");
  return context;
}

const AnimatedView = Animated.View as any;

export function GlobalOverlays({ children }: PropsWithChildren) {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { pending, approve, reject } = useConsents();
  const [bannerReady, setBannerReady] = useState(false);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [intakeOpen, setIntakeOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setBannerReady(true), 2500);
    return () => clearTimeout(timer);
  }, []);

  const request = pending[0];
  const showBanner = bannerReady && !!request && request.id !== dismissedId;

  const closeIntake = useCallback(() => setIntakeOpen(false), []);
  const chooseIntake = (
    destination: "/intake/doctor-session" | "/intake/scan-document"
  ) => {
    setIntakeOpen(false);
    router.push(destination);
  };

  const actions = useMemo(
    () => ({ openIntakeActionSheet: () => setIntakeOpen(true) }),
    []
  );

  return (
    <IntakeActionsContext.Provider value={actions}>
      {children}

      {/* ── Doctor Access Request Banner ─────────────────── */}
      {showBanner && request && (
        <View
          style={[
            styles.banner,
            {
              top: insets.top + 10,
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.border,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Review doctor access request"
            onPress={() => {
              setDismissedId(request.id);
              router.push("/doctor-approvals");
            }}
            style={styles.bannerRow}
          >
            <View style={styles.bannerIcon}>
              <ShieldCheck size={20} color="#F59E0B" strokeWidth={2.2} />
            </View>
            <View style={styles.bannerText}>
              <Text style={[styles.bannerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                {request.doctor}
              </Text>
              <Text style={[styles.bannerSub, { color: colors.textSecondary }]} numberOfLines={1}>
                {[request.facility, request.specialty].filter(Boolean).join(" · ") || "Doctor"} · {request.scope.includes("Extend") ? "Wants to extend access" : "Wants 24h access"}
              </Text>
            </View>
            <TouchableOpacity
              accessibilityLabel="Dismiss"
              onPress={() => setDismissedId(request.id)}
              hitSlop={10}
              style={styles.bannerClose}
            >
              <X color={colors.textSecondary} size={18} />
            </TouchableOpacity>
          </Pressable>
          <View style={styles.bannerActions}>
            <TouchableOpacity
              onPress={() => reject(request.id)}
              style={[
                styles.bannerBtn,
                { backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "#F1F5F9" },
              ]}
              activeOpacity={0.7}
            >
              <Text style={[styles.bannerBtnText, { color: colors.textPrimary }]}>Reject</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => approve(request.id)}
              style={[styles.bannerBtn, { backgroundColor: "#0284C7" }]}
              activeOpacity={0.7}
            >
              <Text style={[styles.bannerBtnText, { color: "#FFFFFF" }]}>Approve</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* ── Intake Action Sheet (separate native window: no effect on the
           screen beneath; Android back / gesture closes it) ───────────── */}
      <Modal
        visible={intakeOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={closeIntake}
      >
        <View style={styles.sheetRoot}>
          <Pressable
            style={styles.backdrop}
            onPress={closeIntake}
            accessibilityLabel="Close"
          />
          <AnimatedView
            entering={SlideInDown.duration(260)}
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
              },
            ]}
          >
            <View
              style={[
                styles.handle,
                { backgroundColor: isDark ? "rgba(255,255,255,0.25)" : "#CBD5E1" },
              ]}
            />
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Add Record
            </Text>

            <TouchableOpacity
              onPress={() => chooseIntake("/intake/doctor-session")}
              style={styles.primaryActionBtn}
              activeOpacity={0.8}
            >
              <View style={styles.actionLeft}>
                <View style={styles.primaryIconBox}>
                  <Stethoscope size={24} color="#FFFFFF" />
                </View>
                <View style={styles.actionMeta}>
                  <Text style={styles.primaryActionTitle}>Doctor Visit</Text>
                  <Text style={styles.primaryActionSub}>
                    Notes and prescription
                  </Text>
                </View>
              </View>
              <ChevronRight size={20} color="#FFFFFF" />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => chooseIntake("/intake/scan-document")}
              style={[
                styles.secondaryActionBtn,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
              activeOpacity={0.7}
            >
              <View style={styles.actionLeft}>
                <View
                  style={[
                    styles.secondaryIconBox,
                    { backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "#E2E8F0" },
                  ]}
                >
                  <ScanLine size={24} color={isDark ? "#38BDF8" : "#475569"} />
                </View>
                <View style={styles.actionMeta}>
                  <Text style={[styles.secondaryActionTitle, { color: colors.textPrimary }]}>
                    Scan a Document
                  </Text>
                  <Text style={[styles.secondaryActionSub, { color: colors.textSecondary }]}>
                    Lab report or old prescription
                  </Text>
                </View>
              </View>
              <ChevronRight size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </AnimatedView>
        </View>
      </Modal>
    </IntakeActionsContext.Provider>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 50,
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
    elevation: 10,
  },
  bannerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  bannerIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
  },
  bannerText: { flex: 1 },
  bannerTitle: { fontSize: 15, fontWeight: "700" },
  bannerSub: { fontSize: 13, marginTop: 2 },
  bannerClose: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  bannerActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  bannerBtn: { flex: 1, borderRadius: 12, paddingVertical: 10, alignItems: "center" },
  bannerBtnText: { fontSize: 13, fontWeight: "700" },
  sheetRoot: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  handle: { alignSelf: "center", width: 44, height: 5, borderRadius: 3, marginBottom: 14 },
  sheetTitle: {
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  primaryActionBtn: {
    marginTop: 18,
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 18,
    backgroundColor: "#0284C7",
    padding: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 3,
  },
  actionLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 12,
  },
  primaryIconBox: {
    marginRight: 14,
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  actionMeta: {
    flex: 1,
  },
  primaryActionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  primaryActionSub: {
    fontSize: 12,
    color: "rgba(255,255,255,0.85)",
    marginTop: 2,
  },
  secondaryActionBtn: {
    marginTop: 12,
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
  },
  secondaryIconBox: {
    marginRight: 14,
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  secondaryActionTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  secondaryActionSub: {
    fontSize: 12,
    marginTop: 2,
  },
});
