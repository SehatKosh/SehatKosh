import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../context/ThemeContext";

/** Minimal stack-screen header: back chevron + large title. */
export function ScreenHeader({ title }: { title: string }) {
  const { colors } = useTheme();

  return (
    <View style={styles.row}>
      <TouchableOpacity
        accessibilityLabel="Go back"
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace("/(tabs)/settings")
        }
        activeOpacity={0.7}
        hitSlop={8}
        style={[styles.backBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
      >
        <ChevronLeft size={20} color={colors.textPrimary} strokeWidth={2.2} />
      </TouchableOpacity>
      <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 20,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    flex: 1,
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
});
