import { useCallback, useEffect, useState } from "react";
import { router } from "expo-router";
import { ChevronRight, RefreshCw, WifiOff } from "lucide-react-native";
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SehatKoshLogo } from "../../components/SehatKoshLogo";
import { usePatient } from "../../context/PatientContext";
import { ApiError, isOfflineError, listProfiles, ProfileListItem } from "../../services/apiClient";
import { ActiveProfile, FALLBACK_PROFILE_ID } from "../../services/session";

const CACHE_KEY = "@sehatkosh/profiles_cache";

const ROLE_LABEL: Record<string, string> = {
  patient: "Patient",
  doctor: "Doctor",
  registrar: "Registrar",
  hospital_admin: "Hospital admin",
  super_admin: "Super admin",
  researcher: "Researcher",
};

export default function LoginScreen() {
  const { selectProfile } = usePatient();
  const [profiles, setProfiles] = useState<ProfileListItem[]>([]);
  const [loading, setLoading] = useState(true);
  /** Banner title: network/timeout → "Can't reach the server"; HTTP errors → status-specific text. */
  const [offline, setOffline] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setOffline(null);
    try {
      const list = await listProfiles();
      setProfiles(list);
      setFromCache(false);
      AsyncStorage.setItem(CACHE_KEY, JSON.stringify(list)).catch(() => {});
    } catch (err: unknown) {
      const status = err instanceof ApiError ? err.status : 0;
      setOffline(
        isOfflineError(err)
          ? "Can't reach the server"
          : !(err instanceof ApiError)
          ? "Couldn't load profiles"
          : status >= 500
          ? `Server error (HTTP ${status})`
          : `Couldn't load profiles (HTTP ${status})`
      );
      try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        const cached = raw ? (JSON.parse(raw) as ProfileListItem[]) : [];
        setProfiles(Array.isArray(cached) ? cached : []);
        setFromCache(Array.isArray(cached) && cached.length > 0);
      } catch {
        setProfiles([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const enter = async (p: ActiveProfile) => {
    await selectProfile({ id: p.id, display_name: p.display_name, role: p.role });
    router.replace("/(tabs)/activity");
  };

  const patients = profiles.filter((p) => p.role === "patient");
  const others = profiles.filter((p) => p.role !== "patient");

  const Row = ({ p }: { p: ProfileListItem }) => (
    <TouchableOpacity
      onPress={() => enter(p)}
      className="mt-2 flex-row items-center rounded-xl border border-slate-200 bg-white px-4 py-3"
    >
      <View className="flex-1">
        <Text className="text-base font-semibold text-slate-900">{p.display_name}</Text>
        <Text className="text-xs text-slate-500">{ROLE_LABEL[p.role] || p.role}</Text>
      </View>
      <ChevronRight color="#94A3B8" size={18} />
    </TouchableOpacity>
  );

  return (
    <ScrollView className="flex-1 bg-white" contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 80, paddingBottom: 40 }}>
      <View className="flex-row items-center gap-2.5">
        <SehatKoshLogo size={34} />
        <Text className="text-sm font-bold tracking-widest text-sky-600">SEHATKOSH</Text>
      </View>
      <Text className="mt-5 text-3xl font-bold text-slate-900">Who's using SehatKosh?</Text>
      <Text className="mt-2 text-base leading-6 text-slate-500">Tap a profile to continue. Records stay on this phone unless you share them.</Text>

      {offline && (
        <View className="mt-6 flex-row items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <WifiOff color="#B45309" size={16} />
          <View className="flex-1">
            <Text className="text-sm font-semibold text-amber-800">{offline}</Text>
            <Text className="mt-0.5 text-xs text-amber-700">
              {fromCache ? "Showing profiles from the last successful connection." : "No saved profile list yet."} You can still use records saved on this phone.
            </Text>
          </View>
          <TouchableOpacity onPress={load} className="flex-row items-center gap-1 rounded-lg bg-amber-200 px-2 py-1">
            <RefreshCw color="#92400E" size={12} />
            <Text className="text-xs font-bold text-amber-900">Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <ActivityIndicator className="mt-10" size="large" color="#0284C7" />
      ) : (
        <>
          {patients.length > 0 && (
            <View className="mt-6">
              <Text className="text-xs font-bold uppercase tracking-wider text-slate-500">Patients</Text>
              {patients.map((p) => <Row key={p.id} p={p} />)}
            </View>
          )}
          {others.length > 0 && (
            <View className="mt-6">
              <Text className="text-xs font-bold uppercase tracking-wider text-slate-500">Staff &amp; other roles</Text>
              {others.map((p) => <Row key={p.id} p={p} />)}
            </View>
          )}
          {profiles.length === 0 && (
            <TouchableOpacity
              onPress={() => enter({ id: FALLBACK_PROFILE_ID, display_name: "Offline profile", role: "patient" })}
              className="mt-6 items-center rounded-xl bg-sky-600 py-4"
            >
              <Text className="font-bold text-white">Continue offline</Text>
              <Text className="mt-0.5 text-xs text-sky-100">Uses the default local profile on this phone</Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </ScrollView>
  );
}
