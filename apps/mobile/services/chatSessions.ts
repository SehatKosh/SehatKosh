import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ChatMessage } from "../components/avi/ChatMessageBubble";
import { getActiveProfileId } from "./session";

/** Local-only multi-conversation store for the Assistant (no backend). */
export interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  /** Newest first (matches the inverted FlatList order in chat.tsx). */
  messages: ChatMessage[];
}

/** Legacy global keys; migrated into the active profile's keys on first access. */
const LEGACY_SESSIONS_KEY = "@sehatkosh/avi_chat_sessions_v1";
const LEGACY_ACTIVE_KEY = "@sehatkosh/avi_active_session_v1";
const sessionsKey = (profileId: string) => `${LEGACY_SESSIONS_KEY}/${profileId}`;
const activeKey = (profileId: string) => `${LEGACY_ACTIVE_KEY}/${profileId}`;

const migrated = new Set<string>();

/** Move legacy global chat data into this profile's keys (if it has none), then delete the globals. */
async function profileKeys(): Promise<{ sessions: string; active: string }> {
  const profileId = getActiveProfileId();
  const keys = { sessions: sessionsKey(profileId), active: activeKey(profileId) };
  if (migrated.has(profileId)) return keys;
  try {
    const [legacySessions, legacyActive] = await Promise.all([
      AsyncStorage.getItem(LEGACY_SESSIONS_KEY),
      AsyncStorage.getItem(LEGACY_ACTIVE_KEY),
    ]);
    if (legacySessions !== null) {
      if ((await AsyncStorage.getItem(keys.sessions)) === null) {
        await AsyncStorage.setItem(keys.sessions, legacySessions);
      }
      await AsyncStorage.removeItem(LEGACY_SESSIONS_KEY);
    }
    if (legacyActive !== null) {
      if ((await AsyncStorage.getItem(keys.active)) === null) {
        await AsyncStorage.setItem(keys.active, legacyActive);
      }
      await AsyncStorage.removeItem(LEGACY_ACTIVE_KEY);
    }
    migrated.add(profileId);
  } catch {
    // Non-fatal: retry migration on next access.
  }
  return keys;
}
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
    const raw = await AsyncStorage.getItem((await profileKeys()).sessions);
    const parsed = raw ? (JSON.parse(raw) as ChatSession[]) : [];
    return Array.isArray(parsed) ? parsed.sort((a, b) => b.updatedAt - a.updatedAt) : [];
  } catch {
    return [];
  }
}

export async function saveSessions(sessions: ChatSession[]): Promise<void> {
  try {
    await AsyncStorage.setItem((await profileKeys()).sessions, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
  } catch {
    // Non-fatal: chat still works in memory.
  }
}

export async function loadActiveSessionId(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem((await profileKeys()).active);
  } catch {
    return null;
  }
}

export async function saveActiveSessionId(id: string | null): Promise<void> {
  try {
    const { active } = await profileKeys();
    if (id) await AsyncStorage.setItem(active, id);
    else await AsyncStorage.removeItem(active);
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
