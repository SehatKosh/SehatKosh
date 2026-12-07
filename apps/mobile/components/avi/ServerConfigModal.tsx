import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import {
  Check,
  KeyRound,
  RefreshCw,
  ScanText,
  Server,
  X,
} from "lucide-react-native";
import { useTheme } from "../../context/ThemeContext";
import {
  BackendHealthResult,
  checkBackendHealth,
  getApiBaseUrl,
  resetApiBaseUrl,
  setApiBaseUrl,
} from "../../services/apiClient";
import {
  AviHealthResponse,
  checkAviHealth,
  getAviBaseUrl,
  resetAviBaseUrl,
  setAviBaseUrl,
} from "../../services/aviClient";
import {
  checkScribeHealth,
  getScribeConfig,
  resetScribeConfig,
  ScribeHealthResult,
  setScribeConfig,
} from "../../services/scribeOcr";

interface ServerConfigModalProps {
  visible: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function ServerConfigModal({
  visible,
  onClose,
  onSaved,
}: ServerConfigModalProps) {
  const { colors, isDark } = useTheme();

  const [aviUrl, setAviUrl] = useState("");
  const [scribeUrl, setScribeUrl] = useState("");
  const [scribeKey, setScribeKey] = useState("");
  const [apiUrl, setApiUrl] = useState("");

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aviTestResult, setAviTestResult] = useState<AviHealthResponse | null>(
    null
  );
  const [scribeTestResult, setScribeTestResult] =
    useState<ScribeHealthResult | null>(null);
  const [apiTestResult, setApiTestResult] =
    useState<BackendHealthResult | null>(null);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    (async () => {
      const [currentAvi, currentScribe, currentApi] = await Promise.all([
        getAviBaseUrl(),
        getScribeConfig(),
        getApiBaseUrl(),
      ]);
      if (!active) return;
      setAviUrl(currentAvi);
      setScribeUrl(currentScribe.baseUrl);
      setScribeKey(currentScribe.apiKey);
      setApiUrl(currentApi);
      setAviTestResult(null);
      setScribeTestResult(null);
      setApiTestResult(null);
    })();
    return () => {
      active = false;
    };
  }, [visible]);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollToResultsRef = useRef(false);

  const handleTestBoth = async () => {
    Keyboard.dismiss();
    setTesting(true);
    setAviTestResult(null);
    setScribeTestResult(null);
    setApiTestResult(null);
    try {
      const [aviRes, scribeRes, apiRes] = await Promise.all([
        aviUrl.trim()
          ? checkAviHealth(aviUrl.trim())
          : Promise.resolve<AviHealthResponse>({
              status: "unreachable",
              message: "Avi URL not specified",
            }),
        scribeUrl.trim()
          ? checkScribeHealth(scribeUrl.trim())
          : Promise.resolve<ScribeHealthResult>({
              ready: false,
              warmingUp: false,
              message: "Scribe URL not specified",
            }),
        apiUrl.trim()
          ? checkBackendHealth(apiUrl.trim())
          : Promise.resolve<BackendHealthResult>({
              ready: false,
              message: "Backend API URL not specified",
            }),
      ]);
      setAviTestResult(aviRes);
      setScribeTestResult(scribeRes);
      scrollToResultsRef.current = true;
      setApiTestResult(apiRes);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await Promise.all([
        aviUrl.trim() ? setAviBaseUrl(aviUrl) : Promise.resolve(),
        scribeUrl.trim()
          ? setScribeConfig(scribeUrl, scribeKey)
          : Promise.resolve(),
        apiUrl.trim() ? setApiBaseUrl(apiUrl) : Promise.resolve(),
      ]);
      onClose();
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  const confirmReset = () => {
    Alert.alert("Reset to defaults?", "This replaces all server URLs and the scanner key with the defaults.", [
      { text: "Cancel", style: "cancel" },
      { text: "Reset", style: "destructive", onPress: () => void handleReset() },
    ]);
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      const [defAvi, defScribe, defApi] = await Promise.all([
        resetAviBaseUrl(),
        resetScribeConfig(),
        resetApiBaseUrl(),
      ]);
      setAviUrl(defAvi);
      setScribeUrl(defScribe.baseUrl);
      setScribeKey(defScribe.apiKey);
      setApiUrl(defApi);
      onClose();
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      {/* Modal windows don't get adjustResize on Android, so pad on both platforms
          to keep Test / Save above the keyboard. */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={styles.backdrop}>
          <TouchableWithoutFeedback onPress={(e) => e.stopPropagation()}>
            <View
              style={[
                styles.modalCard,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.borderStrong,
                },
              ]}
            >
              <View style={styles.headerRow}>
                <View style={styles.headerTitleRow}>
                  <Server size={18} color="#3B82F6" />
                  <Text style={[styles.title, { color: colors.textPrimary }]}>
                    Server Connection
                  </Text>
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

              <ScrollView
                ref={scrollRef}
                onContentSizeChange={() => {
                  if (scrollToResultsRef.current) {
                    scrollToResultsRef.current = false;
                    scrollRef.current?.scrollToEnd({ animated: true });
                  }
                }}
                style={styles.scrollBody}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={[styles.helperText, { color: colors.textSecondary }]}>
                  Only change these if you're testing with your own server.
                </Text>

                {/* Avi URL */}
                <View style={styles.inputGroup}>
                  <Text
                    style={[styles.inputLabel, { color: colors.textSecondary }]}
                  >
                    Assistant server
                  </Text>
                  <TextInput
                    value={aviUrl}
                    onChangeText={setAviUrl}
                    placeholder="http://172.17.170.87:10000"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    keyboardType="url"
                    textContentType="URL"
                    style={[
                      styles.endpointInput,
                      {
                        backgroundColor: isDark ? "#0A0D14" : "#FFFFFF",
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                  />
                </View>

                {/* Scribe OCR URL */}
                <View style={styles.inputGroup}>
                  <View style={styles.labelWithIcon}>
                    <ScanText size={13} color="#0284C7" />
                    <Text
                      style={[
                        styles.inputLabel,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Scanner server
                    </Text>
                  </View>
                  <TextInput
                    value={scribeUrl}
                    onChangeText={setScribeUrl}
                    placeholder="http://172.17.170.87:10001"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    keyboardType="url"
                    textContentType="URL"
                    style={[
                      styles.endpointInput,
                      {
                        backgroundColor: isDark ? "#0A0D14" : "#FFFFFF",
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                  />
                </View>

                {/* Scribe API Key */}
                <View style={styles.inputGroup}>
                  <View style={styles.labelWithIcon}>
                    <KeyRound size={13} color="#D97706" />
                    <Text
                      style={[
                        styles.inputLabel,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Scanner access key
                    </Text>
                  </View>
                  <TextInput
                    value={scribeKey}
                    onChangeText={setScribeKey}
                    placeholder="Enter 43-character Scribe API key"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    style={[
                      styles.endpointInput,
                      {
                        backgroundColor: isDark ? "#0A0D14" : "#FFFFFF",
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                  />
                </View>

                {/* Backend EMR API URL */}
                <View style={styles.inputGroup}>
                  <Text
                    style={[styles.inputLabel, { color: colors.textSecondary }]}
                  >
                    Records server
                  </Text>
                  <TextInput
                    value={apiUrl}
                    onChangeText={setApiUrl}
                    placeholder="http://172.17.170.87:8000/api/v1"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    keyboardType="url"
                    textContentType="URL"
                    style={[
                      styles.endpointInput,
                      {
                        backgroundColor: isDark ? "#0A0D14" : "#FFFFFF",
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                  />
                </View>

                {/* Test Results */}
                {(aviTestResult || scribeTestResult || apiTestResult) && (
                  <View style={styles.resultsStack}>
                    {apiTestResult && (
                      <View
                        style={[
                          styles.testBanner,
                          apiTestResult.ready
                            ? styles.testSuccess
                            : styles.testFail,
                        ]}
                      >
                        <Text
                          style={[
                            styles.testBannerText,
                            {
                              color: apiTestResult.ready ? "#10B981" : "#EF4444",
                            },
                          ]}
                        >
                          Records: {apiTestResult.message}
                        </Text>
                      </View>
                    )}
                    {aviTestResult && (
                      <View
                        style={[
                          styles.testBanner,
                          aviTestResult.status === "ready"
                            ? styles.testSuccess
                            : styles.testFail,
                        ]}
                      >
                        <Text
                          style={[
                            styles.testBannerText,
                            {
                              color:
                                aviTestResult.status === "ready"
                                  ? "#10B981"
                                  : "#EF4444",
                            },
                          ]}
                        >
                          Assistant:{" "}
                          {aviTestResult.status === "ready"
                            ? `Ready (${aviTestResult.latencyMs}ms)`
                            : aviTestResult.message}
                        </Text>
                      </View>
                    )}

                    {scribeTestResult && (
                      <View
                        style={[
                          styles.testBanner,
                          scribeTestResult.ready
                            ? styles.testSuccess
                            : scribeTestResult.warmingUp
                            ? styles.testWarn
                            : styles.testFail,
                        ]}
                      >
                        <Text
                          style={[
                            styles.testBannerText,
                            {
                              color: scribeTestResult.ready
                                ? "#10B981"
                                : scribeTestResult.warmingUp
                                ? "#D97706"
                                : "#EF4444",
                            },
                          ]}
                        >
                          Scanner:{" "}
                          {scribeTestResult.ready
                            ? `${scribeTestResult.message} (${scribeTestResult.latencyMs}ms)`
                            : scribeTestResult.message}
                        </Text>
                      </View>
                    )}
                  </View>
                )}
              </ScrollView>

              {/* Actions */}
              <View style={styles.actionRow}>
                <TouchableOpacity
                  onPress={handleTestBoth}
                  disabled={testing}
                  activeOpacity={0.7}
                  style={[styles.secondaryBtn, { borderColor: colors.border }]}
                >
                  {testing ? (
                    <ActivityIndicator size="small" color="#3B82F6" />
                  ) : (
                    <>
                      <RefreshCw size={13} color={colors.textPrimary} />
                      <Text
                        style={[
                          styles.secondaryBtnText,
                          { color: colors.textPrimary },
                        ]}
                      >
                        Test
                      </Text>
                    </>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleSave}
                  disabled={saving}
                  activeOpacity={0.7}
                  style={styles.primaryBtn}
                >
                  <Check size={14} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>
                    {saving ? "Saving..." : "Save"}
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                onPress={confirmReset}
                activeOpacity={0.7}
                style={styles.resetLink}
              >
                <Text
                  style={[styles.resetText, { color: colors.textSecondary }]}
                >
                  Reset to defaults
                </Text>
              </TouchableOpacity>
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 380,
    maxHeight: "86%",
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 24,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollBody: {
    maxHeight: 360,
    // Let the form shrink when the keyboard is up so the action row stays on screen.
    flexShrink: 1,
  },
  helperText: {
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 12,
  },
  inputGroup: {
    gap: 5,
    marginBottom: 12,
  },
  labelWithIcon: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  endpointInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 12,
    fontFamily: "monospace",
  },
  resultsStack: {
    gap: 6,
    marginBottom: 6,
  },
  testBanner: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  testSuccess: {
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  testWarn: {
    backgroundColor: "rgba(245, 158, 11, 0.12)",
  },
  testFail: {
    backgroundColor: "rgba(239, 68, 68, 0.12)",
  },
  testBannerText: {
    fontSize: 12,
    fontWeight: "600",
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 4,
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
  resetLink: {
    alignSelf: "center",
    marginTop: 2,
  },
  resetText: {
    fontSize: 12,
    fontWeight: "500",
  },
});
