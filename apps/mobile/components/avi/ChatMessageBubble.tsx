import React, { useEffect, useMemo, useState } from "react";
import {
  Image,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Edit2,
  RefreshCw,
  Sparkles,
} from "lucide-react-native";
import { useAppTheme } from "../../constants/themeContext";
import { RADII } from "../../constants/theme";
import { parseAviResponse } from "../../services/promptGuard";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "error";
  content: string;
  timestamp: string;
  imageUrl?: string;
  imageName?: string;
  isStreaming?: boolean;
  isGrounded?: boolean;
  latencyMs?: number;
  errorDetail?: string;
  extractedMedications?: Array<{ name: string; dosage: string; confirmed?: boolean }>;
}

interface ChatMessageBubbleProps {
  message: ChatMessage;
  onRetry?: (message: ChatMessage) => void;
  onConfirmMedication?: (medName: string) => void;
}

export function ChatMessageBubble({
  message,
  onRetry,
  onConfirmMedication,
}: ChatMessageBubbleProps) {
  const { theme, isDark } = useAppTheme();
  const [showCursor, setShowCursor] = useState(true);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);

  // Blinking cursor during streaming
  useEffect(() => {
    if (!message.isStreaming) return;
    const interval = setInterval(() => {
      setShowCursor((prev) => !prev);
    }, 450);
    return () => clearInterval(interval);
  }, [message.isStreaming]);

  // ── 1. User Message (Rounded Right-Aligned Capsule) ────────────────────────
  if (message.role === "user") {
    return (
      <View style={styles.userContainer}>
        <View
          style={[
            styles.userBubble,
            {
              backgroundColor: isDark ? "#1C212C" : "#0284C7",
              borderColor: isDark ? theme.border : "transparent",
            },
          ]}
        >
          {message.imageUrl && (
            <View style={styles.imagePreviewContainer}>
              <Image
                source={{ uri: message.imageUrl }}
                style={styles.attachedImage}
                resizeMode="cover"
              />
              {message.imageName && (
                <View style={styles.imageNameBadge}>
                  <Text style={styles.imageNameText} numberOfLines={1}>
                    {message.imageName}
                  </Text>
                </View>
              )}
            </View>
          )}

          {message.content ? (
            <Text
              style={[
                styles.userText,
                { color: isDark ? theme.textPrimary : "#FFFFFF" },
              ]}
            >
              {message.content}
            </Text>
          ) : null}
        </View>

        <Text style={[styles.timestampText, { color: theme.textMuted }]}>
          {message.timestamp}
        </Text>
      </View>
    );
  }

  // ── 2. Error Message (Subtle Connection Interrupted Pill) ───────────────────
  if (message.role === "error") {
    return (
      <View style={styles.errorContainer}>
        <View
          style={[
            styles.errorBubble,
            {
              backgroundColor: isDark ? "#2A141A" : "#FFF1F2",
              borderColor: isDark ? "rgba(244, 63, 94, 0.3)" : "#FECDD3",
            },
          ]}
        >
          <View style={styles.errorHeader}>
            <AlertCircle size={15} color="#F43F5E" />
            <Text style={styles.errorTitle}>Connection interrupted</Text>
          </View>

          <Text
            style={[
              styles.errorText,
              { color: isDark ? "#FDA4AF" : "#9F1239" },
            ]}
          >
            {message.content}
          </Text>

          {onRetry && (
            <TouchableOpacity
              onPress={() => onRetry(message)}
              activeOpacity={0.7}
              style={[
                styles.retryPill,
                {
                  backgroundColor: isDark ? "#3F1824" : "#FFE4E6",
                  borderColor: isDark ? "rgba(244, 63, 94, 0.4)" : "#FDA4AF",
                },
              ]}
            >
              <RefreshCw size={12} color="#F43F5E" />
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  }

  // ── 3. Avi Response (Borderless Minimalist Typography + Collapsible Thinking)
  // Sanitized on every render, so streaming never flashes hidden model text.
  const parsed = parseAviResponse(message.content, { streaming: !!message.isStreaming });
  const displayAnswer = parsed.answer;

  return (
    <View style={styles.assistantContainer}>
      {parsed.thinking ? (
        <View style={{ marginBottom: 10 }}>
          <TouchableOpacity
            onPress={() => setThinkingExpanded((v) => !v)}
            activeOpacity={0.75}
            style={{
              flexDirection: "row",
              alignItems: "center",
              alignSelf: "flex-start",
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              backgroundColor: isDark ? "rgba(56, 189, 248, 0.08)" : "#F1F5F9",
              borderColor: isDark ? "rgba(56, 189, 248, 0.22)" : "#CBD5E1",
            }}
          >
            <Sparkles size={12} color={isDark ? "#38BDF8" : "#0284C7"} />
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: isDark ? "#7DD3FC" : "#0369A1",
              }}
            >
              {parsed.isThinking && message.isStreaming
                ? "Thinking..."
                : message.latencyMs !== undefined
                ? `Thought (${(message.latencyMs / 1000).toFixed(1)}s)`
                : "Show Thinking"}
            </Text>
            {thinkingExpanded ? (
              <ChevronUp size={13} color={isDark ? "#7DD3FC" : "#0369A1"} />
            ) : (
              <ChevronDown size={13} color={isDark ? "#7DD3FC" : "#0369A1"} />
            )}
          </TouchableOpacity>

          {thinkingExpanded && (
            <View
              style={{
                marginTop: 8,
                padding: 12,
                borderRadius: 12,
                borderLeftWidth: 2,
                borderLeftColor: isDark ? "#38BDF8" : "#0284C7",
                backgroundColor: isDark ? "rgba(255,255,255,0.03)" : "#F8FAFC",
              }}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  lineHeight: 18,
                  color: theme.textSecondary,
                }}
              >
                {parsed.thinking}
              </Text>
            </View>
          )}
        </View>
      ) : null}

      {/* Response Content rendered as lightweight Markdown */}
      <View style={styles.assistantContentWrapper}>
        <AviMarkdown
          text={displayAnswer}
          isDark={isDark}
          colors={{
            text: theme.textPrimary,
            muted: theme.textSecondary,
            border: theme.border,
          }}
          trailing={
            message.isStreaming ? (
              <Text style={{ color: "#3B82F6", fontWeight: "700" }}>
                {showCursor ? " ▌" : " "}
              </Text>
            ) : null
          }
        />
      </View>

      {/* Interactive Prescription / Medication Verification Chips if extracted */}
      {message.extractedMedications && message.extractedMedications.length > 0 && (
        <View
          style={[
            styles.medicationsCard,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          {message.extractedMedications.map((med, idx) => (
            <View key={idx} style={styles.medRow}>
              <View style={styles.medInfo}>
                <Text
                  style={[styles.medName, { color: theme.textPrimary }]}
                  numberOfLines={1}
                >
                  {med.name}
                </Text>
                <Text
                  style={[styles.medDosage, { color: theme.textSecondary }]}
                >
                  {med.dosage}
                </Text>
              </View>

              <View style={styles.chipActions}>
                <TouchableOpacity
                  onPress={() => onConfirmMedication?.(med.name)}
                  activeOpacity={0.7}
                  style={[
                    styles.confirmChip,
                    med.confirmed && styles.confirmChipActive,
                  ]}
                >
                  <Check
                    size={12}
                    color={med.confirmed ? "#FFFFFF" : "#10B981"}
                  />
                  <Text
                    style={[
                      styles.confirmChipText,
                      med.confirmed && styles.confirmChipTextActive,
                    ]}
                  >
                    {med.confirmed ? "Confirmed" : "Confirm"}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.7}
                  style={[styles.editChip, { borderColor: theme.border }]}
                >
                  <Edit2 size={11} color={theme.textSecondary} />
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* Latency & Timestamp Readout */}
      <View style={styles.metaRow}>
        <Text style={[styles.timestampText, { color: theme.textMuted }]}>
          {message.timestamp}
        </Text>
        {message.latencyMs !== undefined && (
          <Text style={[styles.latencyText, { color: theme.textMuted }]}>
            {(message.latencyMs / 1000).toFixed(1)}s
          </Text>
        )}
      </View>
    </View>
  );
}

// ─── Lightweight Markdown Renderer (no external deps) ────────────────────────

type MdBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "bullet"; text: string; indent: number }
  | { kind: "numbered"; marker: string; text: string; indent: number }
  | { kind: "paragraph"; text: string }
  | { kind: "rule" };

function parseMarkdownBlocks(src: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) {
      blocks.push({ kind: "paragraph", text: para.join(" ").trim() });
      para = [];
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/\t/g, "  ");
    const trimmed = line.trim();

    if (!trimmed) {
      flushPara();
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara();
      blocks.push({ kind: "rule" });
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (heading) {
      flushPara();
      const level = Math.min(heading[1].length, 3) as 1 | 2 | 3;
      blocks.push({ kind: "heading", level, text: heading[2] });
      continue;
    }

    const indent = Math.min(Math.floor((line.length - line.trimStart().length) / 2), 3);

    const bullet = trimmed.match(/^[*\-•+]\s+(.*)$/);
    if (bullet) {
      flushPara();
      blocks.push({ kind: "bullet", text: bullet[1], indent });
      continue;
    }

    const numbered = trimmed.match(/^(\d{1,3})[.)]\s+(.*)$/);
    if (numbered) {
      flushPara();
      blocks.push({ kind: "numbered", marker: `${numbered[1]}.`, text: numbered[2], indent });
      continue;
    }

    para.push(trimmed);
  }
  flushPara();
  return blocks;
}

type InlineToken =
  | { t: "text"; v: string }
  | { t: "bold"; v: InlineToken[] }
  | { t: "italic"; v: InlineToken[] }
  | { t: "code"; v: string };

function parseInline(src: string): InlineToken[] {
  const out: InlineToken[] = [];
  let buf = "";
  let i = 0;
  const pushText = () => {
    if (buf) {
      out.push({ t: "text", v: buf });
      buf = "";
    }
  };

  while (i < src.length) {
    const ch = src[i];

    // Inline code
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        pushText();
        out.push({ t: "code", v: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Bold: **text** or __text__
    if ((ch === "*" || ch === "_") && src[i + 1] === ch) {
      const delim = ch + ch;
      const end = src.indexOf(delim, i + 2);
      if (end > i + 2) {
        pushText();
        out.push({ t: "bold", v: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // Italic: *text* or _text_ (not surrounded by spaces / not mid-word for "_")
    if ((ch === "*" || ch === "_") && src[i + 1] !== ch && src[i + 1] && src[i + 1] !== " ") {
      const prev = i > 0 ? src[i - 1] : " ";
      const wordBoundary = ch === "*" || !/[A-Za-z0-9]/.test(prev);
      if (wordBoundary) {
        let end = i + 1;
        while (end < src.length) {
          end = src.indexOf(ch, end);
          if (end === -1) break;
          if (src[end - 1] !== " " && src[end + 1] !== ch) break;
          end += 1;
        }
        if (end > i + 1) {
          pushText();
          out.push({ t: "italic", v: parseInline(src.slice(i + 1, end)) });
          i = end + 1;
          continue;
        }
      }
    }

    buf += ch;
    i += 1;
  }
  pushText();
  return out;
}

interface MdColors {
  text: string;
  muted: string;
  border: string;
}

function renderInline(
  tokens: InlineToken[],
  isDark: boolean,
  colors: MdColors,
  keyPrefix: string
): React.ReactNode[] {
  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (tok.t) {
      case "text":
        return tok.v;
      case "bold":
        return (
          <Text key={key} style={{ fontWeight: "700", color: colors.text }}>
            {renderInline(tok.v, isDark, colors, key)}
          </Text>
        );
      case "italic":
        return (
          <Text key={key} style={{ fontStyle: "italic" }}>
            {renderInline(tok.v, isDark, colors, key)}
          </Text>
        );
      case "code":
        return (
          <Text
            key={key}
            style={{
              fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
              fontSize: 14,
              color: isDark ? "#7DD3FC" : "#0369A1",
              backgroundColor: isDark ? "rgba(56, 189, 248, 0.12)" : "#F1F5F9",
            }}
          >
            {` ${tok.v} `}
          </Text>
        );
      default:
        return null;
    }
  });
}

function AviMarkdown({
  text,
  isDark,
  colors,
  trailing,
}: {
  text: string;
  isDark: boolean;
  colors: MdColors;
  trailing?: React.ReactNode;
}) {
  const blocks = useMemo(() => parseMarkdownBlocks(text || ""), [text]);

  if (blocks.length === 0) {
    return trailing ? <Text style={[styles.assistantText, { color: colors.text }]}>{trailing}</Text> : null;
  }

  const lastIdx = blocks.length - 1;

  return (
    <View style={styles.mdRoot}>
      {blocks.map((block, idx) => {
        const key = `md-${idx}`;
        const tail = idx === lastIdx ? trailing : null;

        if (block.kind === "rule") {
          return (
            <View key={key}>
              <View style={[styles.mdRule, { backgroundColor: colors.border }]} />
              {tail ? <Text style={[styles.assistantText, { color: colors.text }]}>{tail}</Text> : null}
            </View>
          );
        }

        if (block.kind === "heading") {
          const size = block.level === 1 ? 21 : block.level === 2 ? 19 : 17;
          return (
            <Text
              key={key}
              style={[
                styles.mdHeading,
                { fontSize: size, lineHeight: size + 7, color: colors.text, marginTop: idx === 0 ? 0 : 8 },
              ]}
            >
              {renderInline(parseInline(block.text), isDark, colors, key)}
              {tail}
            </Text>
          );
        }

        if (block.kind === "bullet" || block.kind === "numbered") {
          return (
            <View key={key} style={[styles.mdListRow, { paddingLeft: block.indent * 16 }]}>
              <Text
                style={[
                  styles.assistantText,
                  styles.mdListMarker,
                  { color: block.kind === "bullet" ? (isDark ? "#38BDF8" : "#0284C7") : colors.muted },
                ]}
              >
                {block.kind === "bullet" ? (block.indent > 0 ? "◦" : "•") : block.marker}
              </Text>
              <Text style={[styles.assistantText, styles.mdListText, { color: colors.text }]}>
                {renderInline(parseInline(block.text), isDark, colors, key)}
                {tail}
              </Text>
            </View>
          );
        }

        return (
          <Text key={key} style={[styles.assistantText, { color: colors.text }]}>
            {renderInline(parseInline(block.text), isDark, colors, key)}
            {tail}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  userContainer: {
    marginBottom: 16,
    maxWidth: "84%",
    alignSelf: "flex-end",
  },
  userBubble: {
    borderRadius: RADII.bubble,
    borderTopRightRadius: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 1,
  },
  userText: {
    fontSize: 16,
    lineHeight: 23,
    fontWeight: "400",
  },
  imagePreviewContainer: {
    marginBottom: 10,
    borderRadius: 14,
    overflow: "hidden",
  },
  attachedImage: {
    width: "100%",
    height: 160,
  },
  imageNameBadge: {
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  imageNameText: {
    fontSize: 11,
    color: "#FFFFFF",
  },
  timestampText: {
    marginTop: 4,
    fontSize: 11,
    alignSelf: "flex-end",
    fontVariant: ["tabular-nums"],
  },
  errorContainer: {
    marginBottom: 16,
    maxWidth: "92%",
    alignSelf: "flex-start",
  },
  errorBubble: {
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 1,
  },
  errorHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  errorTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#F43F5E",
  },
  errorText: {
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  retryPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    alignSelf: "flex-start",
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  retryText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#F43F5E",
  },
  assistantContainer: {
    marginBottom: 20,
    width: "100%",
    alignSelf: "flex-start",
    paddingHorizontal: 4,
  },
  assistantContentWrapper: {
    width: "100%",
  },
  mdRoot: {
    gap: 8,
  },
  mdHeading: {
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  mdListRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  mdListMarker: {
    minWidth: 20,
    fontWeight: "600",
  },
  mdListText: {
    flex: 1,
  },
  mdRule: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 6,
  },
  assistantText: {
    fontSize: 16,
    lineHeight: 25,
    fontWeight: "400",
    letterSpacing: -0.2,
  },
  medicationsCard: {
    marginTop: 14,
    borderRadius: RADII.card,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  medRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  medInfo: {
    flex: 1,
    marginRight: 10,
  },
  medName: {
    fontSize: 14,
    fontWeight: "600",
  },
  medDosage: {
    fontSize: 12,
    marginTop: 2,
  },
  chipActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  confirmChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: "#10B981",
    backgroundColor: "rgba(16, 185, 129, 0.1)",
  },
  confirmChipActive: {
    backgroundColor: "#10B981",
  },
  confirmChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#10B981",
  },
  confirmChipTextActive: {
    color: "#FFFFFF",
  },
  editChip: {
    padding: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 6,
  },
  latencyText: {
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
});
