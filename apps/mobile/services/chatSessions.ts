import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChatMessage } from "../components/avi/ChatMessageBubble";

/** Local-only multi-conversation store for the Assistant (no backend). */
export interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  /** Newest first (matches the inverted FlatList order in chat.tsx). */
  messages: ChatMessage[];
}

const SESSIONS_KEY = "@sehatkosh/avi_chat_sessions_v1";
const ACTIVE_KEY = "@sehatkosh/avi_active_session_v1";
const MAX_SESSIONS = 50;
const TITLE_MAX = 42;

export function newSessionId(): string {
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Title from the first user message (oldest is last in the array). */
export function deriveTitle(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const text = m.content.replace(/\s+/g, " ").trim();
    if (text) return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1).trimEnd()}…` : text;
    if (m.imageUrl) return "Photo";
  }
  return "New chat";
}

export async function loadSessions(): Promise<ChatSession[]> {
  try {
    const raw = await AsyncStorage.getItem(SESSIONS_KEY);
    const parsed = raw ? (JSON.parse(raw) as ChatSession[]) : [];
    return Array.isArray(parsed) ? parsed.sort((a, b) => b.updatedAt - a.updatedAt) : [];
  } catch {
    return [];
  }
}

export async function saveSessions(sessions: ChatSession[]): Promise<void> {
  try {
    await AsyncStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
  } catch {
    // Non-fatal: chat still works in memory.
  }
}

export async function loadActiveSessionId(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

export async function saveActiveSessionId(id: string | null): Promise<void> {
  try {
    if (id) await AsyncStorage.setItem(ACTIVE_KEY, id);
    else await AsyncStorage.removeItem(ACTIVE_KEY);
  } catch {
    // ignore
  }
}

/** Upsert, strip transient flags, keep newest first. */
export function upsertSession(
  sessions: ChatSession[],
  id: string,
  messages: ChatMessage[]
): ChatSession[] {
  const clean = messages.map(({ isStreaming: _s, ...m }) => m);
  const next: ChatSession = {
    id,
    title: deriveTitle(clean),
    updatedAt: Date.now(),
    messages: clean,
  };
  return [next, ...sessions.filter((s) => s.id !== id)];
}

/** "Just now" / "3:41 PM" / "Yesterday" / "Dec 4" */
export function formatSessionTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (now.getTime() - ts < 60_000) return "Just now";
  if (ts >= startOfToday) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (ts >= startOfToday - 86_400_000) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}
