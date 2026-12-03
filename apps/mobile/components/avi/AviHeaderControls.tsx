import React, { useState } from "react";
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import {
  ChevronDown,
  MessageSquarePlus,
  Server,
  Trash2,
  X,
} from "lucide-react-native";
import { useTheme } from "../../context/ThemeContext";
import { AviHealthResponse } from "../../services/aviClient";
import { ServerConfigModal } from "./ServerConfigModal";

interface AviHeaderControlsProps {
  health: AviHealthResponse;
  onRefreshHealth: () => void;
  isCheckingHealth: boolean;
  onNewChat: () => void;
  onClearHistory: () => void;
}

export function AviHeaderControls({
  health,
  onRefreshHealth,
  isCheckingHealth,
  onNewChat,
  onClearHistory,
}: AviHeaderControlsProps) {
  const { colors, isDark } = useTheme();

  // Modals state
  const [menuOpen, setMenuOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);

  const openServerConfig = () => {
    setMenuOpen(false);
    setConfigOpen(true);
  };

  const getStatusColor = () => {
    switch (health.status) {
      case "ready":
        return "#10B981";
      case "loading":
        return "#F59E0B";
      case "unavailable":
        return "#FB923C";
      default:
        return "#EF4444";
    }
  };

  return (
    <>
      {/* ── 2-Element Top Header: Menu on Left, Status Pill in Center, Right EMPTY ── */}
      <View style={styles.headerBar}>
        {/* Left: 44x44px Menu Button */}
        <TouchableOpacity
          accessibilityLabel="Open Assistant Menu"
          onPress={() => setMenuOpen(true)}
          activeOpacity={0.7}
          style={styles.touchTarget44}
        >
          <View style={styles.hamburgerIcon}>
            <View
              style={[
                styles.hamburgerBar,
                { backgroundColor: colors.textPrimary, width: 20 },
              ]}
            />
            <View
              style={[
                styles.hamburgerBar,
                { backgroundColor: colors.textPrimary, width: 14 },
              ]}
            />
          </View>
        </TouchableOpacity>

        {/* Center: Clean Status Pill (● Avi MedGemma) */}
        <TouchableOpacity
          accessibilityLabel="Server Status and Config"
          onPress={openServerConfig}
          activeOpacity={0.7}
          style={[
            styles.modelPill,
            {
              backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "#F1F5F9",
              borderColor: colors.border,
            },
          ]}
        >
          <View
            style={[
              styles.statusDot,
              { backgroundColor: getStatusColor() },
            ]}
          />
          <Text
            style={[
              styles.modelPillText,
              { color: colors.textPrimary },
            ]}
          >
            Avi MedGemma
          </Text>
          <ChevronDown size={14} color={colors.textSecondary} />
        </TouchableOpacity>

        {/* Right: EMPTY 44px spacer for optical symmetry */}
        <View style={styles.touchTarget44} />
      </View>

      {/* ── Unmountable Menu Modal (Renders null when closed) ────────────────── */}
      {menuOpen && (
        <Modal
          visible={menuOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setMenuOpen(false)}
        >
          <TouchableWithoutFeedback onPress={() => setMenuOpen(false)}>
            <View style={styles.backdrop}>
              <TouchableWithoutFeedback onPress={(e) => e.stopPropagation()}>
                <View
                  style={[
                    styles.menuCard,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  {/* Menu Header */}
                  <View style={styles.menuHeaderRow}>
                    <Text
                      style={[
                        styles.menuTitle,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Avi Assistant
                    </Text>
                    <TouchableOpacity
                      onPress={() => setMenuOpen(false)}
                      activeOpacity={0.7}
                      style={[
                        styles.closeBtn,
                        { backgroundColor: isDark ? "#1E293B" : "#F1F5F9" },
                      ]}
                    >
                      <X size={16} color={colors.textSecondary} />
                    </TouchableOpacity>
                  </View>

                  {/* Actions */}
                  <View style={styles.menuActions}>
                    {/* (1) New Conversation */}
                    <TouchableOpacity
                      onPress={() => {
                        setMenuOpen(false);
                        onNewChat();
                      }}
                      activeOpacity={0.7}
                      style={[
                        styles.menuActionItem,
                        {
                          backgroundColor: isDark ? "#141822" : "#F8FAFC",
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <MessageSquarePlus size={18} color="#38BDF8" />
                      <Text
                        style={[
                          styles.menuActionText,
                          { color: colors.textPrimary },
                        ]}
                      >
                        New Conversation
                      </Text>
                    </TouchableOpacity>

                    {/* (2) Avi Server IP Config */}
                    <TouchableOpacity
                      onPress={openServerConfig}
                      activeOpacity={0.7}
                      style={[
                        styles.menuActionItem,
                        {
                          backgroundColor: isDark ? "#141822" : "#F8FAFC",
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Server size={18} color="#10B981" />
                      <View style={styles.menuActionMeta}>
                        <Text
                          style={[
                            styles.menuActionText,
                            { color: colors.textPrimary },
                          ]}
                        >
                          Avi & Scribe Server Config
                        </Text>
                        <Text
                          style={[
                            styles.menuActionSub,
                            { color: colors.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {health.status === "ready"
                            ? "Connected (RTX 4000 Ada)"
                            : "Offline / Switch IP"}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {/* (3) Clear Chat History */}
                    <TouchableOpacity
                      onPress={() => {
                        setMenuOpen(false);
                        onClearHistory();
                      }}
                      activeOpacity={0.7}
                      style={[
                        styles.menuActionItem,
                        {
                          backgroundColor: isDark
                            ? "rgba(239, 68, 68, 0.12)"
                            : "#FEF2F2",
                          borderColor: isDark
                            ? "rgba(239, 68, 68, 0.3)"
                            : "#FECDD3",
                        },
                      ]}
                    >
                      <Trash2 size={18} color="#EF4444" />
                      <Text
                        style={[
                          styles.menuActionText,
                          { color: "#EF4444" },
                        ]}
                      >
                        Clear Chat History
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </TouchableWithoutFeedback>
            </View>
          </TouchableWithoutFeedback>
        </Modal>
      )}

      {/* ── Unmountable Server IP Config Modal (Avi + Scribe OCR + API Key) ── */}
      <ServerConfigModal
        visible={configOpen}
        onClose={() => setConfigOpen(false)}
        onSaved={onRefreshHealth}
      />
    </>
  );
}

const styles = StyleSheet.create({
  headerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    zIndex: 10,
  },
  touchTarget44: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  hamburgerIcon: {
    gap: 6,
    justifyContent: "center",
  },
  hamburgerBar: {
    height: 2.2,
    borderRadius: 2,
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
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  modelPillText: {
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  menuCard: {
    width: "100%",
    maxWidth: 340,
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 20,
  },
  menuHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  menuTitle: {
    fontSize: 17,
    fontWeight: "700",
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  menuActions: {
    gap: 10,
  },
  menuActionItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  menuActionMeta: {
    flex: 1,
  },
  menuActionText: {
    fontSize: 14,
    fontWeight: "600",
  },
  menuActionSub: {
    fontSize: 11,
    marginTop: 2,
  },
  configModalCard: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 26,
    borderWidth: 1,
    padding: 22,
    gap: 14,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 24,
  },
  configHeaderTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  healthReadoutBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  healthReadoutText: {
    fontSize: 12,
    fontWeight: "500",
  },
  inputGroup: {
    gap: 6,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  endpointInput: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13,
    fontFamily: "monospace",
  },
  testBanner: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  testSuccess: {
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  testFail: {
    backgroundColor: "rgba(239, 68, 68, 0.12)",
  },
  testBannerText: {
    fontSize: 12,
    fontWeight: "600",
  },
  modalActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 6,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  primaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: "#3B82F6",
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  resetDefaultLink: {
    alignSelf: "center",
    marginTop: 4,
  },
  resetDefaultText: {
    fontSize: 12,
    fontWeight: "500",
  },
});
