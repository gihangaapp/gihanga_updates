/**
 * videoDuration.ts
 *
 * Server-side video duration extraction from media bytes.
 *
 * SECURITY/INTEGRITY RULE: the duration used for upload pricing is ALWAYS
 * measured from the actual file bytes on the backend. Values submitted by the
 * browser (form fields, metadata strings, client probes) are never trusted.
 *
 * Two independent strategies, in order:
 *   1. Container parsing in pure TypeScript (no external binary needed):
 *      - MP4 / M4V / MOV: walk ISO-BMFF boxes (`moov` → `mvhd`, falling back
 *        to the longest `trak` → `mdia` → `mdhd`).
 *      - WebM / Matroska: parse the EBML `Segment.Info.Duration` element and
 *        scale it by `Segment.Info.TimecodeScale` (default 1 ms).
 *   2. ffprobe (when available on the host) as a cross-check/fallback for
 *      exotic containers. Opt-in via `probeDurationWithFfprobe` so unit tests
 *      stay hermetic.
 */

export interface DurationResult {
  /** Measured duration in seconds (fractional). */
  durationSeconds: number;
  /** Which strategy produced the value. */
  source: "mp4-mvhd" | "mp4-mdhd" | "webm-info" | "ffprobe" | "none";
}

const MPFT_BASE_TYPES = new Set(["video/mp4", "video/quicktime", "audio/mp4"]);
const WEBM_BASE_TYPES = new Set(["video/webm", "audio/webm"]);

/**
 * Walks top-level ISO-BMFF boxes and returns the payload range of `type`.
 * Handles size==0 (box extends to EOF) and 64-bit largesize boxes.
 */
function findBox(buf: Buffer, start: number, end: number, type: string): { start: number; end: number } | null {
  let offset = start;
  while (offset + 8 <= end) {
    let size = buf.readUInt32BE(offset);
    const boxType = buf.toString("latin1", offset + 4, offset + 8);
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > end) return null;
      const big = buf.readBigUInt64BE(offset + 8);
      if (big > BigInt(end - offset)) return null;
      size = Number(big);
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize) return null; // corrupt — stop scanning this level
    if (boxType === type) {
      return { start: offset + headerSize, end: Math.min(offset + size, end) };
    }
    offset += size;
  }
  return null;
}

function parseMvhd(payloadStart: number, payloadEnd: number, buf: Buffer): number | null {
  if (payloadEnd - payloadStart < 20) return null;
  const version = buf.readUInt8(payloadStart);
  if (version === 1) {
    if (payloadEnd - payloadStart < 28) return null;
    const timescale = buf.readUInt32BE(payloadStart + 20);
    const duration = Number(buf.readBigUInt64BE(payloadStart + 24));
    if (timescale > 0 && Number.isFinite(duration)) return duration / timescale;
    return null;
  }
  const timescale = buf.readUInt32BE(payloadStart + 12);
  const duration = buf.readUInt32BE(payloadStart + 16);
  if (timescale > 0 && Number.isFinite(duration)) return duration / timescale;
  return null;
}

function parseMdhd(payloadStart: number, payloadEnd: number, buf: Buffer): number | null {
  if (payloadEnd - payloadStart < 24) return null;
  const version = buf.readUInt8(payloadStart);
  if (version === 1) {
    if (payloadEnd - payloadStart < 32) return null;
    const timescale = buf.readUInt32BE(payloadStart + 20);
    const duration = Number(buf.readBigUInt64BE(payloadStart + 24));
    if (timescale > 0 && Number.isFinite(duration)) return duration / timescale;
    return null;
  }
  const timescale = buf.readUInt32BE(payloadStart + 12);
  const duration = buf.readUInt32BE(payloadStart + 16);
  if (timescale > 0 && Number.isFinite(duration)) return duration / timescale;
  return null;
}

/** Longest `mdhd` across tracks — the most reliable fallback for fragmented files. */
function longestMdhd(buf: Buffer): number | null {
  const moov = findBox(buf, 0, buf.length, "moov");
  if (!moov) return null;
  let best: number | null = null;
  let trakSearch = moov.start;
  while (trakSearch < moov.end) {
    const trak = findBox(buf, trakSearch, moov.end, "trak");
    if (!trak) break;
    const mdia = findBox(buf, trak.start, trak.end, "mdia");
    if (mdia) {
      const mdhd = findBox(buf, mdia.start, mdia.end, "mdhd");
      if (mdhd) {
        const seconds = parseMdhd(mdhd.start, mdhd.end, buf);
        if (seconds !== null && (best === null || seconds > best)) best = seconds;
      }
    }
    trakSearch = trak.end;
  }
  return best;
}

// ── WebM / Matroska (EBML) ────────────────────────────────────────────────────

/**
 * Reads an EBML variable-length SIZE (marker bit stripped).
 * Returns [value, bytesUsed] or null on malformed input.
 */
function readEbmlSize(buf: Buffer, offset: number): [bigint, number] | null {
  if (offset >= buf.length) return null;
  const first = buf.readUInt8(offset);
  if (first === 0) return null; // invalid vint
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > buf.length) return null;
  // First byte contributes its marker-stripped lower bits.
  let value = BigInt(first & (mask - 1));
  for (let i = 1; i < length; i += 1) {
    value = (value << BigInt(8)) | BigInt(buf.readUInt8(offset + i));
  }
  return [value, length];
}

/**
 * Reads an EBML element ID (marker bit kept — IDs are compared against their
 * canonical all-bits-included form, e.g. Info = 0x1549A966).
 */
function readEbmlId(buf: Buffer, offset: number): [bigint, number] | null {
  if (offset >= buf.length) return null;
  const first = buf.readUInt8(offset);
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 4 || offset + length > buf.length) return null;
  let value = BigInt(first);
  for (let i = 1; i < length; i += 1) {
    value = (value << BigInt(8)) | BigInt(buf.readUInt8(offset + i));
  }
  return [value, length];
}

const EBML_ID_SEGMENT = 0x18538067n;
const EBML_ID_INFO = 0x1549a966n;
const EBML_ID_DURATION = 0x4489n;
const EBML_ID_TIMECODE_SCALE = 0x2ad7b1n;

function parseWebmDuration(buf: Buffer): number | null {
  let offset = 0;
  let segmentRange: { start: number; end: number } | null = null;
  while (offset + 4 <= buf.length) {
    const id = readEbmlId(buf, offset);
    if (!id) return null;
    const [idValue, idLen] = id;
    const size = readEbmlSize(buf, offset + idLen);
    if (!size) return null;
    const [sizeValue, sizeLen] = size;
    const dataStart = offset + idLen + sizeLen;
    if (idValue === EBML_ID_SEGMENT) {
      const unknownMarker = (1n << BigInt(8 * Math.max(sizeLen, 1) - 1)) - 1n;
      const unknown = sizeValue === unknownMarker;
      segmentRange = { start: dataStart, end: unknown ? buf.length : Math.min(dataStart + Number(sizeValue), buf.length) };
      break;
    }
    if (sizeValue === 0n) return null;
    offset = dataStart + Number(sizeValue);
  }
  if (!segmentRange) return null;

  const scanEnd = Math.min(segmentRange.end, segmentRange.start + 3_000_000);
  let cur = segmentRange.start;
  while (cur < scanEnd) {
    const id = readEbmlId(buf, cur);
    if (!id) return null;
    const [idValue, idLen] = id;
    const size = readEbmlSize(buf, cur + idLen);
    if (!size) return null;
    const [sizeValue, sizeLen] = size;
    const dataStart = cur + idLen + sizeLen;
    if (idValue === EBML_ID_INFO) {
      const infoEnd = Math.min(dataStart + Number(sizeValue), segmentRange.end);
      let durationRaw: number | null = null;
      let durationBytes = 0;
      let scaleNs = 1_000_000; // EBML default TimecodeScale = 1 ms in ns
      let inner = dataStart;
      while (inner < infoEnd) {
        const iid = readEbmlId(buf, inner);
        if (!iid) break;
        const [iIdValue, iIdLen] = iid;
        const isize = readEbmlSize(buf, inner + iIdLen);
        if (!isize) break;
        const [iSizeValue, iSizeLen] = isize;
        const iData = inner + iIdLen + iSizeLen;
        const iSizeNum = Number(iSizeValue);
        if (iData + iSizeNum > buf.length) break;
        if (iIdValue === EBML_ID_TIMECODE_SCALE && iSizeNum > 0 && iSizeNum <= 4) {
          let raw = 0n;
          for (let b = 0; b < iSizeNum; b += 1) raw = (raw << 8n) | BigInt(buf.readUInt8(iData + b));
          if (raw > 0n) scaleNs = Number(raw);
        } else if (iIdValue === EBML_ID_DURATION && iSizeNum >= 2 && iSizeNum <= 8) {
          durationBytes = iSizeNum;
          const dv = new DataView(buf.buffer, buf.byteOffset + iData, iSizeNum);
          if (iSizeNum === 4) durationRaw = dv.getFloat32(0);
          else if (iSizeNum === 8) durationRaw = dv.getFloat64(0);
          else {
            // Rare integer-typed Duration — read unsigned big-endian.
            let raw = 0n;
            for (let b = 0; b < iSizeNum; b += 1) raw = (raw << 8n) | BigInt(buf.readUInt8(iData + b));
            durationRaw = Number(raw);
          }
        }
        if (iSizeValue === 0n) break;
        inner = iData + iSizeNum;
      }
      if (durationRaw !== null && Number.isFinite(durationRaw)) {
        // Duration is expressed in TimecodeScale units; scale is in ns.
        const seconds = (durationRaw * scaleNs) / 1_000_000_000;
        if (seconds > 0 && seconds < 60 * 60 * 24) return seconds;
      }
      void durationBytes;
      return null;
    }
    if (sizeValue === 0n) return null;
    cur = dataStart + Number(sizeValue);
  }
  return null;
}

/**
 * Extracts the duration directly from file bytes. Returns `null` when the
 * container cannot be parsed — callers must treat unknown as "not measurable"
 * (see evaluateUploadRequirement's policy flag).
 */
export function extractVideoDurationFromBuffer(buf: Buffer, mimetype?: string): DurationResult | null {
  if (!buf || buf.length < 32) return null;
  const type = (mimetype || "").toLowerCase();
  const sniffFtyp = buf.length > 8 && buf.toString("latin1", 4, 8) === "ftyp";
  const sniffEbml = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;

  if (sniffFtyp || MPFT_BASE_TYPES.has(type)) {
    const moov = findBox(buf, 0, buf.length, "moov");
    if (moov) {
      const mvhd = findBox(buf, moov.start, moov.end, "mvhd");
      if (mvhd) {
        const seconds = parseMvhd(mvhd.start, mvhd.end, buf);
        if (seconds !== null && seconds > 0) {
          return { durationSeconds: seconds, source: "mp4-mvhd" };
        }
      }
      const mdhd = longestMdhd(buf);
      if (mdhd !== null && mdhd > 0) {
        return { durationSeconds: mdhd, source: "mp4-mdhd" };
      }
    }
    // MP4-typed but not yet parsed (e.g. truncated) — fall through to probe.
  }

  if (sniffEbml || WEBM_BASE_TYPES.has(type)) {
    const seconds = parseWebmDuration(buf);
    if (seconds !== null && seconds > 0) {
      return { durationSeconds: seconds, source: "webm-info" };
    }
  }

  return null;
}

/**
 * ffprobe fallback for exotic containers. Only used when the pure parser
 * cannot measure the file AND the binary exists on the host.
 */
export async function probeDurationWithFfprobe(filePath: string): Promise<DurationResult | null> {
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const run = promisify(execFile);
    const { stdout } = await run("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      filePath,
    ], { timeout: 15_000 });
    const seconds = Number(String(stdout).trim());
    if (Number.isFinite(seconds) && seconds > 0) {
      return { durationSeconds: seconds, source: "ffprobe" };
    }
  } catch {
    // ffprobe missing or failed — treated as unmeasurable.
  }
  return null;
}

/** Rounds fractional seconds up to whole seconds (pricing is per started second). */
export function durationSecondsCeil(seconds: number): number {
  return Math.ceil(seconds - 1e-9);
}

