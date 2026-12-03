import * as FileSystem from "expo-file-system/legacy";
import { NativeModules } from "react-native";
import { prepareImageForScribe } from "./scribeOcr";

const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

export interface PdfConversionResult {
  pageUris: string[];
  totalPages: number;
  rasterized: boolean;
}

/**
 * Converts a local PDF file (up to `maxPages` pages) into 2048px JPEG page URIs
 * suitable for sequential submission to Scribe OCR (`POST /ocr`).
 *
 * When running inside Expo Go where `react-native-pdf-to-image` native bindings
 * are unavailable, cleanly returns `{ pageUris: [], totalPages: 1, rasterized: false }`
 * so the UI can still upload the original PDF to S3 and accept manual/camera entry.
 */
export async function convertPdfToJpegPages(
  pdfUri: string,
  maxPages = 5
): Promise<PdfConversionResult> {
  const info = await FileSystem.getInfoAsync(pdfUri);
  if (!info.exists) {
    throw new Error("Selected PDF file could not be found.");
  }

  const sizeBytes =
    "size" in info && typeof info.size === "number" ? info.size : 0;
  if (sizeBytes <= 0) {
    throw new Error("Selected PDF file is empty.");
  }
  if (sizeBytes > MAX_PDF_BYTES) {
    throw new Error("PDF file exceeds the 10 MB limit.");
  }

  // Native PDF rasterization requires a custom dev client / standalone build
  if (!NativeModules.PdfToImage) {
    console.info(
      "[pdfToImages] Native PdfToImage module unavailable (Expo Go). Returning raw PDF fallback."
    );
    return {
      pageUris: [],
      totalPages: 1,
      rasterized: false,
    };
  }

  try {
    const pdfToImage = require("react-native-pdf-to-image") as {
      convert: (uri: string) => Promise<{ outputFiles?: string[] }>;
    };

    const result = await pdfToImage.convert(pdfUri);
    const rawFiles = Array.isArray(result?.outputFiles)
      ? result.outputFiles
      : [];

    if (rawFiles.length === 0) {
      return {
        pageUris: [],
        totalPages: 1,
        rasterized: false,
      };
    }

    const totalPages = rawFiles.length;
    const selectedPages = rawFiles.slice(0, maxPages);
    const jpegUris: string[] = [];

    for (const rawPath of selectedPages) {
      const normalizedUri = rawPath.startsWith("file://")
        ? rawPath
        : `file://${rawPath}`;
      const prepared = await prepareImageForScribe(normalizedUri, false);
      jpegUris.push(prepared.uri);
    }

    return {
      pageUris: jpegUris,
      totalPages,
      rasterized: jpegUris.length > 0,
    };
  } catch (err) {
    console.warn(
      "[pdfToImages] Native PDF conversion failed, falling back to raw PDF attachment:",
      err
    );
    return {
      pageUris: [],
      totalPages: 1,
      rasterized: false,
    };
  }
}
