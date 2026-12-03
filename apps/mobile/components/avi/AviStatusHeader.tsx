import React, { useState } from "react";
import {
  ActivityIndicator,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { RefreshCw, Settings } from "lucide-react-native";
import {
  AviHealthResponse,
  AviHealthStatus,
} from "../../services/aviClient";
import { ServerConfigModal } from "./ServerConfigModal";

interface AviStatusHeaderProps {
  health: AviHealthResponse;
  onRefreshHealth: () => void;
  isChecking?: boolean;
}

export function AviStatusHeader({
  health,
  onRefreshHealth,
  isChecking = false,
}: AviStatusHeaderProps) {
  const [modalVisible, setModalVisible] = useState(false);

  const getPillStyle = (status: AviHealthStatus) => {
    switch (status) {
      case "ready":
        return {
          bg: "bg-emerald-50",
          border: "border-emerald-200",
          text: "text-emerald-700",
          dot: "bg-emerald-500",
          label: "Avi Ready (MedGemma 1.5 4B)",
        };
      case "loading":
        return {
          bg: "bg-amber-50",
          border: "border-amber-200",
          text: "text-amber-800",
          dot: "bg-amber-500",
          label: "Warming GPU... (~30s)",
        };
      case "unavailable":
        return {
          bg: "bg-orange-50",
          border: "border-orange-200",
          text: "text-orange-800",
          dot: "bg-orange-500",
          label: "GPU Busy / Unavailable",
        };
      case "unreachable":
      default:
        return {
          bg: "bg-rose-50",
          border: "border-rose-200",
          text: "text-rose-700",
          dot: "bg-rose-500",
          label: "Lab Server Offline",
        };
    }
  };

  const pill = getPillStyle(health.status);

  return (
    <>
      <View className="flex-row items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5">
        {/* Status Pill (Clickable to open Avi + Scribe endpoint modal) */}
        <TouchableOpacity
          onPress={() => setModalVisible(true)}
          activeOpacity={0.7}
          className={`flex-row items-center rounded-full border px-3 py-1.5 ${pill.bg} ${pill.border}`}
        >
          <View className={`mr-2 h-2.5 w-2.5 rounded-full ${pill.dot}`} />
          <Text className={`text-xs font-semibold ${pill.text}`}>
            {pill.label}
          </Text>
          <Settings size={13} color="#64748B" style={{ marginLeft: 6 }} />
        </TouchableOpacity>

        {/* Retry / Refresh Button */}
        <TouchableOpacity
          onPress={onRefreshHealth}
          disabled={isChecking}
          activeOpacity={0.7}
          className="flex-row items-center rounded-lg bg-slate-100 px-2.5 py-1.5"
        >
          {isChecking ? (
            <ActivityIndicator size="small" color="#0284C7" />
          ) : (
            <>
              <RefreshCw size={13} color="#475569" />
              <Text className="ml-1 text-xs font-medium text-slate-700">
                Check
              </Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      <ServerConfigModal
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        onSaved={onRefreshHealth}
      />
    </>
  );
}
