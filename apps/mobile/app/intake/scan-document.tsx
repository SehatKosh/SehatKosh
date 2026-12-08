import { CameraView, useCameraPermissions } from "expo-camera";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import NetInfo from "@react-native-community/netinfo";
import { router, useLocalSearchParams } from "expo-router";
import {
  FileText,
  FileSearch,
  Image as ImageIcon,
  Scan,
  Settings,
  ShieldCheck,
  X,
  Zap,
  ZapOff,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ServerConfigModal } from "../../components/avi/ServerConfigModal";
import { structureScribeText } from "../../services/ocrStructurer";
import { enqueueOfflineDocument } from "../../services/offlineQueue";
import { convertPdfToJpegPages } from "../../services/pdfToImages";
import {
  checkScribeHealth,
  isAbortError,
  recognizeImageWithScribe,
  ScribeHealthResult,
  ScribeOcrError,
} from "../../services/scribeOcr";

export default function ScanDocumentScreen() {
  const visit = useLocalSearchParams<{ doctorName?: string; clinic?: string; notes?: string }>();
  const visitParams = {
    doctorName: visit.doctorName ?? "",
    clinic: visit.clinic ?? "",
    notes: visit.notes ?? "",
  };
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [flash, setFlash] = useState(false);
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [progressStage, setProgressStage] = useState<
    "ocr" | "structuring" | "done" | null
  >(null);
  const [progressText, setProgressText] = useState("");
  const [scribeHealth, setScribeHealth] = useState<ScribeHealthResult>({
    ready: false,
    warmingUp: false,
    message: "Checking scanner...",
  });
  const [configVisible, setConfigVisible] = useState(false);
  const insets = useSafeAreaInsets();

  const probeScribe = useCallback(async () => {
    const res = await checkScribeHealth();
    setScribeHealth(res);
    return res;
  }, []);

  useEffect(() => {
    probeScribe();
  }, [probeScribe]);

  // One AbortController per scan; aborting cancels the server job (DELETE).
  const scanAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => scanAbortRef.current?.abort(), []);
  const cancelScan = () => scanAbortRef.current?.abort();

  const queueOfflineAndNavigate = async (
    uri: string,
    fileType: "image" | "pdf",
    mimeType: string,
    fileName: string,
    reason: string
  ) => {
    await enqueueOfflineDocument(
      uri,
      {
        source: fileType === "pdf" ? "PDF_UPLOAD" : "CAMERA_SCAN",
        ...(visitParams.doctorName ? { doctor_name: visitParams.doctorName } : {}),
        ...(visitParams.notes ? { notes: visitParams.notes } : {}),
      },
      { fileType, mimeType, fileName }
    );
    setProgressStage(null);
    setIsCapturing(false);

    Alert.alert(
      "Saved offline",
      `${reason} Your ${
        fileType === "pdf" ? "PDF report" : "document photo"
      } is saved on your phone and will upload when you're back online.`,
      [
        {
          text: "View Records",
          onPress: () => router.replace("/(tabs)/records"),
        },
      ]
    );
  };

  /**
   * Executes Scribe OCR (:10001) + MedGemma JSON Structuring (:10000) for 1+ image pages
   * or a PDF file, then routes to ocr-verify.tsx.
   */
  const runScribePipeline = async (params: {
    originalUri: string;
    fileName: string;
    mimeType: string;
    isPdf: boolean;
  }) => {
    const netState = await NetInfo.fetch();
    const isOffline =
      !netState.isConnected || netState.isInternetReachable === false;

    if (isOffline) {
      await queueOfflineAndNavigate(
        params.originalUri,
        params.isPdf ? "pdf" : "image",
        params.mimeType,
        params.fileName,
        "No network connection detected."
      );
      return;
    }

    const health = await probeScribe();
    if (!health.ready && !health.warmingUp) {
      await queueOfflineAndNavigate(
        params.originalUri,
        params.isPdf ? "pdf" : "image",
        params.mimeType,
        params.fileName,
        health.message
      );
      return;
    }

    scanAbortRef.current?.abort();
    const scanAbort = new AbortController();
    scanAbortRef.current = scanAbort;

    try {
      setProgressStage("ocr");
      let pageUris: string[] = [params.originalUri];
      let pdfRasterized = true;

      if (params.isPdf) {
        setProgressText("Converting PDF pages to JPEG...");
        const converted = await convertPdfToJpegPages(params.originalUri, 5);
        pdfRasterized = converted.rasterized;

        if (!pdfRasterized || converted.pageUris.length === 0) {
          // Expo Go fallback: attach raw PDF without rasterization and allow manual notes
          const emptyStructured = await structureScribeText("");
          setProgressStage(null);
          setIsCapturing(false);
          router.replace({
            pathname: "/intake/ocr-verify",
            params: {
              imageUri: "",
              originalFileUri: params.originalUri,
              fileName: params.fileName,
              mimeType: params.mimeType,
              isPdf: "true",
              pdfRasterized: "false",
              rawOcrText: "",
              requestIds: JSON.stringify([]),
              truncated: "false",
              structuredExtraction: JSON.stringify(emptyStructured),
              ...visitParams,
            },
          });
          return;
        }
        pageUris = converted.pageUris;
      }

      const pageTexts: string[] = [];
      const requestIds: string[] = [];
      let anyTruncated = false;

      for (let i = 0; i < pageUris.length; i++) {
        if (pageUris.length > 1) {
          setProgressText(
            `Page ${i + 1} of ${pageUris.length} — Reading document...`
          );
        } else {
          setProgressText(
            "Reading document..."
          );
        }

        const pagePrefix =
          pageUris.length > 1 ? `Page ${i + 1} of ${pageUris.length} — ` : "";
        const ocr = await recognizeImageWithScribe(pageUris[i], {
          signal: scanAbort.signal,
          onProgress: (text) => {
            if (!scanAbort.signal.aborted) setProgressText(pagePrefix + text);
          },
        });
        if (ocr.requestId) requestIds.push(ocr.requestId);
        if (ocr.truncated) anyTruncated = true;
        pageTexts.push(
          pageUris.length > 1 ? `--- Page ${i + 1} ---\n${ocr.text}` : ocr.text
        );
      }

      const stitchedText = pageTexts.join("\n\n");

      setProgressStage("structuring");
      setProgressText("Organizing your record...");
      const structured = await structureScribeText(stitchedText);
      if (scanAbort.signal.aborted) return;

      setProgressStage("done");
      setProgressText("Ready for verification");
      await new Promise((resolve) => setTimeout(resolve, 250));

      setProgressStage(null);
      setIsCapturing(false);

      router.replace({
        pathname: "/intake/ocr-verify",
        params: {
          imageUri: pageUris[0],
          originalFileUri: params.originalUri,
          fileName: params.fileName,
          mimeType: params.mimeType,
          isPdf: params.isPdf ? "true" : "false",
          pdfRasterized: pdfRasterized ? "true" : "false",
          rawOcrText: stitchedText,
          requestIds: JSON.stringify(requestIds),
          truncated: anyTruncated ? "true" : "false",
          structuredExtraction: JSON.stringify(structured),
          ...visitParams,
        },
      });
    } catch (err: unknown) {
      if (isAbortError(err) || scanAbort.signal.aborted) {
        // User cancelled or left the screen: nothing to queue or report.
        setProgressStage(null);
        setIsCapturing(false);
        return;
      }
      setProgressStage(null);
      setIsCapturing(false);

      if (err instanceof ScribeOcrError && !err.retryable) {
        if (err.code === "unauthorized") {
          Alert.alert("Scribe Authentication Error", err.message, [
            { text: "Cancel", style: "cancel" },
            { text: "Server Settings", onPress: () => setConfigVisible(true) },
          ]);
        } else {
          Alert.alert("Document Error", err.message);
        }
        return;
      }

      const reason =
        err instanceof Error
          ? err.message
          : "Scanner is offline.";
      await queueOfflineAndNavigate(
        params.originalUri,
        params.isPdf ? "pdf" : "image",
        params.mimeType,
        params.fileName,
        reason
      );
    }
  };

  const capturePhoto = async () => {
    if (!permission?.granted) {
      await requestPermission();
      return;
    }
    if (!isCameraReady || isCapturing) return;

    try {
      setIsCapturing(true);
      const result = await cameraRef.current?.takePictureAsync({
        quality: 0.9,
      });
      if (result?.uri) {
        const fileName = result.uri.split("/").pop() || `scan-${Date.now()}.jpg`;
        await runScribePipeline({
          originalUri: result.uri,
          fileName,
          mimeType: "image/jpeg",
          isPdf: false,
        });
      } else {
        setIsCapturing(false);
      }
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Camera capture error";
      console.warn("Camera photo capture error:", message);
      Alert.alert(
        "Camera Not Ready",
        "The camera is still initializing. Please try again in a moment."
      );
      setIsCapturing(false);
    }
  };

  const pickFromGallery = async () => {
    if (isCapturing) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.9,
    });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const fileName =
        asset.fileName || asset.uri.split("/").pop() || `gallery-${Date.now()}.jpg`;
      setIsCapturing(true);
      await runScribePipeline({
        originalUri: asset.uri,
        fileName,
        mimeType: asset.mimeType || "image/jpeg",
        isPdf: false,
      });
    }
  };

  const pickPdfReport = async () => {
    if (isCapturing) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: "application/pdf",
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        setIsCapturing(true);
        await runScribePipeline({
          originalUri: asset.uri,
          fileName: asset.name || `report-${Date.now()}.pdf`,
          mimeType: asset.mimeType || "application/pdf",
          isPdf: true,
        });
      }
    } catch (err: unknown) {
      setIsCapturing(false);
      Alert.alert(
        "PDF Selection Failed",
        err instanceof Error ? err.message : "Unable to select PDF document."
      );
    }
  };

  const statusPill = scribeHealth.ready
    ? {
        dot: "#10B981",
        text: "Ready",
        bg: "rgba(16, 185, 129, 0.2)",
        border: "rgba(16, 185, 129, 0.45)",
      }
    : scribeHealth.warmingUp
    ? {
        dot: "#F59E0B",
        text: "Starting up...",
        bg: "rgba(245, 158, 11, 0.2)",
        border: "rgba(245, 158, 11, 0.45)",
      }
    : {
        dot: "#EF4444",
        text: "Offline · Saves for later",
        bg: "rgba(239, 68, 68, 0.2)",
        border: "rgba(239, 68, 68, 0.45)",
      };

  if (!permission?.granted) {
    return (
      <View className="flex-1 items-center justify-center bg-slate-950 px-8">
        <Text className="text-center text-xl font-bold text-white">
          Camera access is needed
        </Text>
        <Text className="mt-2 text-center text-sm leading-5 text-slate-400">
          Allow camera access to scan a prescription or lab report, or choose a
          file from Gallery / PDF below.
        </Text>
        <TouchableOpacity
          onPress={requestPermission}
          className="mt-6 rounded-xl bg-sky-600 px-6 py-4"
        >
          <Text className="font-bold text-white">Allow camera</Text>
        </TouchableOpacity>
        <View className="mt-4 flex-row gap-3">
          <TouchableOpacity
            onPress={pickFromGallery}
            className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3"
          >
            <Text className="text-xs font-semibold text-slate-200">
              Choose Gallery
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={pickPdfReport}
            className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3"
          >
            <Text className="text-xs font-semibold text-slate-200">
              Upload PDF
            </Text>
          </TouchableOpacity>
        </View>
        <ServerConfigModal
          visible={configVisible}
          onClose={() => setConfigVisible(false)}
          onSaved={probeScribe}
        />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-black">
      {/* 1. Camera Viewport */}
      <CameraView
        ref={cameraRef}
        facing="back"
        enableTorch={flash}
        onCameraReady={() => setIsCameraReady(true)}
        style={StyleSheet.absoluteFill}
      />

      {/* Extraction Progress Overlay */}
      {progressStage !== null && (
        <View
          style={StyleSheet.absoluteFill}
          className="z-50 items-center justify-center bg-black/75 px-8"
        >
          <View className="w-full max-w-sm rounded-3xl bg-slate-900 p-8 items-center shadow-2xl border border-slate-800">
            {progressStage === "ocr" && <Scan size={48} color="#38BDF8" />}
            {progressStage === "structuring" && (
              <FileSearch size={48} color="#38BDF8" />
            )}
            {progressStage === "done" && (
              <ShieldCheck size={48} color="#34D399" />
            )}

            {progressStage !== "done" && (
              <ActivityIndicator
                className="mt-4"
                size="large"
                color="#38BDF8"
              />
            )}

            <Text className="mt-5 text-center text-base font-medium text-white">
              {progressText}
            </Text>
            {progressStage === "ocr" && (
              <TouchableOpacity
                onPress={cancelScan}
                className="mt-5 rounded-full border border-slate-600 px-6 py-2"
              >
                <Text className="text-sm font-medium text-slate-200">Cancel</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {/* 2. Top Controls + Live Scribe /health Badge */}
      <View
        style={{ paddingTop: insets.top + 8 }}
        className="absolute left-0 right-0 top-0 z-10 px-5"
      >
        <View className="flex-row items-center justify-between">
          <TouchableOpacity
            onPress={() => router.back()}
            className="h-11 w-11 items-center justify-center rounded-full bg-black/50"
          >
            <X size={22} color="#FFFFFF" />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setConfigVisible(true)}
            activeOpacity={0.75}
            style={{
              backgroundColor: statusPill.bg,
              borderColor: statusPill.border,
            }}
            className="flex-row items-center rounded-full border px-3 py-1.5"
          >
            <View
              style={{ backgroundColor: statusPill.dot }}
              className="mr-2 h-2 w-2 rounded-full"
            />
            <Text className="text-xs font-semibold text-white">
              {statusPill.text}
            </Text>
            <Settings size={12} color="#E2E8F0" style={{ marginLeft: 6 }} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setFlash((v) => !v)}
            className="h-11 w-11 items-center justify-center rounded-full bg-black/50"
          >
            {flash ? (
              <Zap size={22} color="#FBBF24" />
            ) : (
              <ZapOff size={22} color="#FFFFFF" />
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* 3. Document framing guide */}
      <View className="flex-1 items-center justify-center px-8">
        <View className="w-full aspect-[3/4] rounded-2xl border-2 border-dashed border-white/70" />
      </View>

      {/* 4. Bottom Controls — Gallery, Take Photo (Shutter), Upload PDF */}
      <View
        style={{ paddingBottom: Math.max(insets.bottom, 22) }}
        className="absolute bottom-0 left-0 right-0 flex-row items-center justify-between bg-black/55 px-7 pt-5"
      >
        {/* Choose from Gallery */}
        <TouchableOpacity
          onPress={pickFromGallery}
          disabled={isCapturing}
          className="items-center"
        >
          <View className="h-12 w-12 items-center justify-center rounded-full bg-white/20">
            <ImageIcon size={22} color="#FFFFFF" />
          </View>
          <Text className="mt-1 text-[10px] font-semibold text-white/90">
            Gallery
          </Text>
        </TouchableOpacity>

        {/* Take Photo (Shutter) */}
        <TouchableOpacity
          onPress={capturePhoto}
          disabled={!isCameraReady || isCapturing}
          style={{ opacity: !isCameraReady || isCapturing ? 0.6 : 1 }}
          className="items-center"
        >
          <View className="h-[72px] w-[72px] items-center justify-center rounded-full border-4 border-white bg-transparent">
            {isCapturing && progressStage === null ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <View className="h-14 w-14 rounded-full bg-white" />
            )}
          </View>
          <Text className="mt-1 text-[10px] font-semibold text-white/90">
            Take Photo
          </Text>
        </TouchableOpacity>

        {/* Upload PDF Report */}
        <TouchableOpacity
          onPress={pickPdfReport}
          disabled={isCapturing}
          className="items-center"
        >
          <View className="h-12 w-12 items-center justify-center rounded-full bg-sky-500/35 border border-sky-400/50">
            <FileText size={22} color="#FFFFFF" />
          </View>
          <Text className="mt-1 text-[10px] font-semibold text-white/90">
            PDF Report
          </Text>
        </TouchableOpacity>
      </View>

      <ServerConfigModal
        visible={configVisible}
        onClose={() => setConfigVisible(false)}
        onSaved={probeScribe}
      />
    </View>
  );
}
