// Infografis tunggal yang merangkum berita dunia 3 Desember 2026.
// main.ts menyalin assets/entry.jpg ke /output/entry.png secara deterministik sambil memeriksa batas ukuran dan piksel gate.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 1_048_576;
const MAX_DIMENSION = 1024;
const MAX_HEADER_SCAN_BYTES = 4 * 1024 * 1024;
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type Dimensions = {
  width: number;
  height: number;
};

type DimensionsResult =
  | { status: "ok"; dimensions: Dimensions }
  | { status: "scan_limit" }
  | { status: "invalid" };

// Membaca dimensi PNG dari chunk IHDR
function readPngDimensions(buf: Buffer): Dimensions | null {
  if (buf.length < 24) {
    return null;
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (buf[i] !== PNG_SIGNATURE[i]) {
      return null;
    }
  }
  if (
    buf[12] !== 0x49 ||
    buf[13] !== 0x48 ||
    buf[14] !== 0x44 ||
    buf[15] !== 0x52
  ) {
    return null;
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

// Membaca dimensi JPEG dari header frame (SOF) hanya pada 4 MiB pertama
function readJpegDimensions(buf: Buffer): DimensionsResult {
  const view = buf.subarray(0, MAX_HEADER_SCAN_BYTES);
  const capped = buf.length > MAX_HEADER_SCAN_BYTES;

  if (view.length < 2 || view[0] !== 0xff || view[1] !== 0xd8) {
    return { status: "invalid" };
  }

  let offset = 2;
  while (offset < view.length) {
    if (view[offset] !== 0xff) {
      return { status: "invalid" };
    }
    while (offset < view.length && view[offset] === 0xff) {
      offset++;
    }
    if (offset >= view.length) {
      return { status: capped ? "scan_limit" : "invalid" };
    }

    const marker = view[offset++];

    // Penanda mandiri tanpa panjang payload
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }
    // EOI atau SOS menandakan tidak ada header SOF lagi
    if (marker === 0xd9 || marker === 0xda) {
      return { status: "invalid" };
    }

    if (offset + 2 > view.length) {
      return { status: capped ? "scan_limit" : "invalid" };
    }
    const segmentLength = view.readUInt16BE(offset);
    if (segmentLength < 2) {
      return { status: "invalid" };
    }

    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;

    if (isSof) {
      if (segmentLength < 7) {
        return { status: "invalid" };
      }
      if (offset + 7 > view.length) {
        return { status: capped ? "scan_limit" : "invalid" };
      }
      return {
        status: "ok",
        dimensions: {
          height: view.readUInt16BE(offset + 3),
          width: view.readUInt16BE(offset + 5),
        },
      };
    }

    if (offset + segmentLength > view.length) {
      return { status: capped ? "scan_limit" : "invalid" };
    }
    offset += segmentLength;
  }

  return { status: capped ? "scan_limit" : "invalid" };
}

function isJpegSignature(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function readImageDimensions(buf: Buffer): DimensionsResult {
  const png = readPngDimensions(buf);
  if (png !== null) {
    return { status: "ok", dimensions: png };
  }
  return readJpegDimensions(buf);
}

const sourcePath = fileURLToPath(new URL("./assets/entry.jpg", import.meta.url));
const envOutputDir = process.env.MAKEFUN_OUTPUT_DIR;
const outputDir = envOutputDir || "/output";
const outputPath = join(outputDir, "entry.png");

const bytes = readFileSync(sourcePath);

// Pastikan aset diawali penanda JPEG sebelum disalin
if (!isJpegSignature(bytes)) {
  console.error(
    "Invalid asset: assets/entry.jpg does not start with JPEG signature 0xFF 0xD8 0xFF",
  );
  process.exitCode = 1;
} else {
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(outputPath, bytes);

  const dimensionResult = readImageDimensions(bytes);
  const dimensions =
    dimensionResult.status === "ok" ? dimensionResult.dimensions : null;

  if (envOutputDir) {
    const pixelSize = dimensions
      ? `${dimensions.width}x${dimensions.height}`
      : "unknown";
    console.error(`Copied ${outputPath}: ${bytes.byteLength} bytes, ${pixelSize} px`);
  }

  const violations: string[] = [];

  if (bytes.byteLength > MAX_BYTES) {
    violations.push(
      `Size limit exceeded: ${bytes.byteLength} bytes > ${MAX_BYTES} bytes`,
    );
  }

  if (dimensionResult.status === "scan_limit") {
    violations.push(
      `JPEG frame header not found within first ${MAX_HEADER_SCAN_BYTES} bytes (4 MiB)`,
    );
  } else if (dimensionResult.status === "invalid") {
    violations.push("Unable to read image dimensions from PNG IHDR or JPEG frame header");
  } else if (
    dimensionResult.dimensions.width > MAX_DIMENSION ||
    dimensionResult.dimensions.height > MAX_DIMENSION
  ) {
    violations.push(
      `Dimension limit exceeded: ${dimensionResult.dimensions.width}x${dimensionResult.dimensions.height} > ${MAX_DIMENSION}x${MAX_DIMENSION} pixels`,
    );
  }

  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(violation);
    }
    process.exitCode = 1;
  }
}
