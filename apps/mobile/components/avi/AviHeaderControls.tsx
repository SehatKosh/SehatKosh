import React, { useState } from "react";
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, { SlideInLeft } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  MessageCircle,
  PanelLeft,
  SquarePen,
  Trash2,
  X,
} from "lucide-react-native";
import { useTheme } from "../../context/ThemeContext";
import { AviHealthResponse } from "../../services/aviClient";
import { ChatSession, formatSessionTime } from "../../services/chatSessions";

const AnimatedView = Animated.View as any;
const ICON_STROKE = 2;

interface AviHeaderControlsProps {
  health: AviHealthResponse;
  onRefreshHealth: () => void;
  isCheckingHealth: boolean;
  sessions: ChatSession[];
  activeSessionId: string | null;
  onNewChat: () => void;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
}

export function AviHeaderControls({
  health,
  onRefreshHealth,
  isCheckingHealth,
  sessions,
  activeSessionId,
  onNewChat,
  onSelectSession,
  onDeleteSession,
}: AviHeaderControlsProps) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const statusColor =
    health.status === "ready"
      ? "#10B981"
      : health.status === "loading"
      ? "#F59E0B"
      : health.status === "unavailable"
      ? "#FB923C"
      : "#EF4444";
  const statusLabel =
    health.status === "ready" ? "Online" : health.status === "loading" ? "Connecting" : "Offline";

  const iconBtnStyle = [
    styles.iconBtn,
    { backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "#F1F5F9", borderColor: colors.border },
  ];

  const confirmDelete = (session: ChatSession) =>
    Alert.alert("Delete chat?", `"${session.title}" will be removed.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => onDeleteSession(session.id) },
    ]);

  return (
    <>
      {/* ── Header: chats · status · new chat ─────────────────────────── */}
      <View style={styles.headerBar}>
        <TouchableOpacity
          accessibilityLabel="Open chats"
          onPress={() => setDrawerOpen(true)}
          activeOpacity={0.7}
          style={iconBtnStyle}
        >
          <PanelLeft size={20} color={colors.textPrimary} strokeWidth={ICON_STROKE} />
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityLabel={`Avi is ${statusLabel}. Tap to reconnect.`}
          onPress={onRefreshHealth}
          disabled={isCheckingHealth}
          activeOpacity={0.7}
          style={[
            styles.modelPill,
            {
              backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "#F1F5F9",
              borderColor: colors.border,
            },
          ]}
        >
          <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
          <Text style={[styles.modelPillText, { color: colors.textPrimary }]}>Avi</Text>
          <Text style={[styles.modelPillSub, { color: colors.textSecondary }]}>{statusLabel}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityLabel="New chat"
          onPress={onNewChat}
          activeOpacity={0.7}
          style={iconBtnStyle}
        >
          <SquarePen size={19} color={colors.textPrimary} strokeWidth={ICON_STROKE} />
        </TouchableOpacity>
      </View>

      {/* ── Chats Drawer ──────────────────────────────────────────────── */}
      <Modal
        visible={drawerOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setDrawerOpen(false)}
      >
        <View
          style={styles.drawerRoot}
          importantForAccessibility={drawerOpen ? "auto" : "no-hide-descendants"}
          accessibilityElementsHidden={!drawerOpen}
        >
          <AnimatedView
            entering={SlideInLeft.duration(240)}
            style={[
              styles.drawer,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                paddingTop: insets.top + 12,
                paddingBottom: Math.max(insets.bottom, 12) + 8,
              },
            ]}
          >
            <View style={styles.drawerHeader}>
              <Text style={[styles.drawerTitle, { color: colors.textPrimary }]}>Chats</Text>
              <TouchableOpacity
                accessibilityLabel="Close"
                onPress={() => setDrawerOpen(false)}
                activeOpacity={0.7}
                hitSlop={8}
                style={iconBtnStyle}
              >
                <X size={18} color={colors.textSecondary} strokeWidth={ICON_STROKE} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={() => {
                setDrawerOpen(false);
                onNewChat();
              }}
              activeOpacity={0.8}
              style={styles.newChatBtn}
            >
              <SquarePen size={18} color="#FFFFFF" strokeWidth={ICON_STROKE} />
              <Text style={styles.newChatText}>New chat</Text>
            </TouchableOpacity>

            {sessions.length > 0 && (
              <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>Recent</Text>
            )}

            <FlatList
              data={sessions}
              keyExtractor={(s) => s.id}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 2 }}
              ListEmptyComponent={
                <View style={styles.empty}>
                  <MessageCircle size={26} color={colors.textMuted} strokeWidth={1.75} />
                  <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                    Your chats will show up here.
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const active = item.id === activeSessionId;
                return (
                  <TouchableOpacity
                    onPress={() => {
                      setDrawerOpen(false);
                      onSelectSession(item.id);
                    }}
                    onLongPress={() => confirmDelete(item)}
                    activeOpacity={0.7}
                    style={[
                      styles.sessionRow,
                      active && {
                        backgroundColor: isDark ? "rgba(56,189,248,0.12)" : "#E0F2FE",
                      },
                    ]}
                  >
                    <View style={styles.sessionMeta}>
                      <Text
                        style={[
                          styles.sessionTitle,
                          { color: colors.textPrimary, fontWeight: active ? "700" : "600" },
                        ]}
                        numberOfLines={1}
                      >
                        {item.title}
                      </Text>
                      <Text style={[styles.sessionTime, { color: colors.textMuted }]}>
                        {formatSessionTime(item.updatedAt)}
                      </Text>
                    </View>
                    <TouchableOpacity
                      accessibilityLabel={`Delete ${item.title}`}
                      onPress={() => confirmDelete(item)}
                      hitSlop={10}
                      style={styles.deleteBtn}
                    >
                      <Trash2 size={16} color={colors.textMuted} strokeWidth={ICON_STROKE} />
                    </TouchableOpacity>
                  </TouchableOpacity>
                );
              }}
            />
          </AnimatedView>
          <Pressable
            style={styles.drawerBackdrop}
            onPress={() => setDrawerOpen(false)}
            accessibilityLabel="Close chats"
          />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  headerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
    zIndex: 10,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  modelPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9999,
    borderWidth: 1,
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  modelPillText: { fontSize: 14, fontWeight: "700", letterSpacing: -0.2 },
  modelPillSub: { fontSize: 12, fontWeight: "500" },
  drawerRoot: { flex: 1, flexDirection: "row" },
  drawer: {
    width: "82%",
    maxWidth: 340,
    borderRightWidth: 1,
    paddingHorizontal: 14,
    shadowColor: "#000",
    shadowOffset: { width: 4, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 24,
  },
  drawerBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  drawerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
    paddingHorizontal: 4,
  },
  drawerTitle: { fontSize: 22, fontWeight: "700", letterSpacing: -0.4 },
  newChatBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#0284C7",
    borderRadius: 14,
    paddingVertical: 12,
    marginBottom: 18,
  },
  newChatText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    marginBottom: 6,
    paddingHorizontal: 10,
  },
  sessionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: 12,
  },
  sessionMeta: { flex: 1, marginRight: 8 },
  sessionTitle: { fontSize: 14 },
  sessionTime: { fontSize: 11.5, marginTop: 2 },
  deleteBtn: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", gap: 8, paddingTop: 40 },
  emptyText: { fontSize: 13 },
});
