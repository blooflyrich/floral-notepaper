//! WebM EBML 时长头修补器：解决 Chromium / WebView2 的 MediaRecorder 录出的
//! `.webm` 缺少 Duration 元数据，导致 `<audio controls>` 首次点击播放时进度条先跳到
//! 末尾再弹回的问题。纯 TypeScript 无外部依赖，任何非 WebM 或非预期结构均原样返回。

const EBML_HEADER_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const SEEK_HEAD_ID = 0x114d9b74;
const INFO_ID = 0x1549a966;
const CLUSTER_ID = 0x1f43b675;
const TIMECODE_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;

interface VintResult {
  value: number;
  length: number;
  unknown: boolean;
}

function readElementId(buf: Uint8Array, offset: number): { id: number; length: number } | null {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 4 || offset + length > buf.length) return null;
  let id = 0;
  for (let i = 0; i < length; i += 1) {
    id = id * 256 + buf[offset + i];
  }
  return { id, length };
}

function readVintSize(buf: Uint8Array, offset: number): VintResult | null {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > buf.length) return null;
  const firstPayload = first & (mask - 1);
  let value = firstPayload;
  let allOnes = firstPayload === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const b = buf[offset + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, length, unknown: allOnes };
}

function encodeVintSize(value: number, minLength: number): Uint8Array | null {
  if (!Number.isFinite(value) || value < 0) return null;
  for (let len = Math.max(1, minLength); len <= 8; len += 1) {
    // 最大可用值需避开全 1（全 1 表示 unknown size）
    const maxVal = Math.pow(2, 7 * len) - 2;
    if (value <= maxVal) {
      const out = new Uint8Array(len);
      let rem = Math.floor(value);
      for (let i = len - 1; i >= 0; i -= 1) {
        out[i] = rem % 256;
        rem = Math.floor(rem / 256);
      }
      out[0] |= 1 << (8 - len);
      return out;
    }
  }
  return null;
}

function readUintBE(buf: Uint8Array, offset: number, length: number): number {
  let val = 0;
  for (let i = 0; i < length; i += 1) {
    val = val * 256 + buf[offset + i];
  }
  return val;
}

/**
 * 为缺少 `Duration` 元素的 MediaRecorder WebM 字节流写入精确时长（毫秒）。
 * 若输入不是 WebM、已包含正值 Duration、存在前置 SeekHead 或格式异常，原样返回输入字节。
 */
export function patchWebmDuration(bytes: Uint8Array, durationMs: number): Uint8Array {
  if (!(durationMs > 0 && Number.isFinite(durationMs)) || bytes.length < 32) {
    return bytes;
  }

  // 1) 校验 EBML 文件头
  const ebmlId = readElementId(bytes, 0);
  if (!ebmlId || ebmlId.id !== EBML_HEADER_ID) return bytes;
  const ebmlSize = readVintSize(bytes, ebmlId.length);
  if (!ebmlSize || ebmlSize.unknown) return bytes;
  const segOffset = ebmlId.length + ebmlSize.length + ebmlSize.value;
  if (segOffset >= bytes.length) return bytes;

  // 2) 定位 Segment 容器
  const segId = readElementId(bytes, segOffset);
  if (!segId || segId.id !== SEGMENT_ID) return bytes;
  const segSizeOffset = segOffset + segId.length;
  const segSize = readVintSize(bytes, segSizeOffset);
  if (!segSize) return bytes;
  const segBodyStart = segSizeOffset + segSize.length;
  const segBodyEnd = segSize.unknown
    ? bytes.length
    : Math.min(bytes.length, segBodyStart + segSize.value);

  // 3) 在 Segment 内查找 Info（到首个 Cluster 即止；若有 SeekHead 且在 Info 之前则不移动字节偏移）
  let cursor = segBodyStart;
  let hasSeekHeadBeforeInfo = false;
  let infoSizeOffset = -1;
  let infoSize: VintResult | null = null;
  let infoBodyStart = -1;
  let infoBodyEnd = -1;

  while (cursor < segBodyEnd) {
    const elId = readElementId(bytes, cursor);
    if (!elId) break;
    const elSizeOffset = cursor + elId.length;
    const elSize = readVintSize(bytes, elSizeOffset);
    if (!elSize) break;
    const bodyStart = elSizeOffset + elSize.length;
    if (elId.id === CLUSTER_ID) break;
    if (elId.id === SEEK_HEAD_ID) {
      hasSeekHeadBeforeInfo = true;
    }
    if (elId.id === INFO_ID) {
      if (elSize.unknown) return bytes;
      infoSizeOffset = elSizeOffset;
      infoSize = elSize;
      infoBodyStart = bodyStart;
      infoBodyEnd = bodyStart + elSize.value;
      break;
    }
    if (elSize.unknown) break;
    cursor = bodyStart + elSize.value;
  }

  if (infoSizeOffset < 0 || !infoSize || infoBodyEnd > segBodyEnd) {
    return bytes;
  }

  // 4) 解析 Info 子元素：读取 TimecodeScale 并检查是否已有 Duration
  let timecodeScale = 1_000_000; // Matroska 默认 1ms = 1,000,000 ns
  let existingDurationOffset = -1;
  let existingDurationLen = 0;

  let inner = infoBodyStart;
  while (inner < infoBodyEnd) {
    const childId = readElementId(bytes, inner);
    if (!childId) return bytes;
    const childSize = readVintSize(bytes, inner + childId.length);
    if (!childSize || childSize.unknown) return bytes;
    const childBody = inner + childId.length + childSize.length;
    const childEnd = childBody + childSize.value;
    if (childEnd > infoBodyEnd) return bytes;

    if (childId.id === TIMECODE_SCALE_ID && childSize.value >= 1 && childSize.value <= 8) {
      const parsed = readUintBE(bytes, childBody, childSize.value);
      if (parsed > 0) timecodeScale = parsed;
    } else if (childId.id === DURATION_ID) {
      existingDurationOffset = childBody;
      existingDurationLen = childSize.value;
    }
    inner = childEnd;
  }

  const durationTicks = (durationMs * 1_000_000) / timecodeScale;
  if (!(durationTicks > 0 && Number.isFinite(durationTicks))) return bytes;

  // 若已有 Duration 字段：正数有限值直接保留；0 / NaN / Infinity 则原地覆写
  if (existingDurationOffset >= 0) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (existingDurationLen === 8) {
      const current = view.getFloat64(existingDurationOffset, false);
      if (Number.isFinite(current) && current > 0) return bytes;
      const copy = new Uint8Array(bytes);
      new DataView(copy.buffer).setFloat64(existingDurationOffset, durationTicks, false);
      return copy;
    }
    if (existingDurationLen === 4) {
      const current = view.getFloat32(existingDurationOffset, false);
      if (Number.isFinite(current) && current > 0) return bytes;
      const copy = new Uint8Array(bytes);
      new DataView(copy.buffer).setFloat32(existingDurationOffset, durationTicks, false);
      return copy;
    }
    return bytes;
  }

  // 若 SeekHead 在 Info 之前，避免插入字节导致 SeekHead 内部偏移失效
  if (hasSeekHeadBeforeInfo) return bytes;

  // 5) 构造 11 字节的 Duration 元素（ID 0x4489 + Size 0x88 + Float64BE）并追加到 Info 末尾
  const durationEl = new Uint8Array(11);
  durationEl[0] = 0x44;
  durationEl[1] = 0x89;
  durationEl[2] = 0x88;
  new DataView(durationEl.buffer).setFloat64(3, durationTicks, false);

  const newInfoBodyLen = infoSize.value + durationEl.length;
  const newInfoSizeBytes = encodeVintSize(newInfoBodyLen, infoSize.length);
  if (!newInfoSizeBytes) return bytes;

  const totalGrowth = durationEl.length + (newInfoSizeBytes.length - infoSize.length);

  let newSegSizeBytes: Uint8Array | null = null;
  if (!segSize.unknown) {
    newSegSizeBytes = encodeVintSize(segSize.value + totalGrowth, segSize.length);
    if (!newSegSizeBytes || newSegSizeBytes.length !== segSize.length) {
      // 有限 Segment 尺寸超出原 VINT 宽度时保守放弃，避免破坏后续结构
      return bytes;
    }
  }

  const out = new Uint8Array(bytes.length + totalGrowth);
  let writePos = 0;

  // Segment 之前 + Segment ID
  out.set(bytes.subarray(0, segSizeOffset), writePos);
  writePos += segSizeOffset;

  // Segment Size VINT
  if (newSegSizeBytes) {
    out.set(newSegSizeBytes, writePos);
    writePos += newSegSizeBytes.length;
  } else {
    out.set(bytes.subarray(segSizeOffset, segBodyStart), writePos);
    writePos += segSize.length;
  }

  // Segment Body Start → Info Size VINT 之前
  out.set(bytes.subarray(segBodyStart, infoSizeOffset), writePos);
  writePos += infoSizeOffset - segBodyStart;

  // 新的 Info Size VINT
  out.set(newInfoSizeBytes, writePos);
  writePos += newInfoSizeBytes.length;

  // 原 Info 内容
  out.set(bytes.subarray(infoBodyStart, infoBodyEnd), writePos);
  writePos += infoBodyEnd - infoBodyStart;

  // 新插入的 Duration 元素
  out.set(durationEl, writePos);
  writePos += durationEl.length;

  // Info 之后的全部内容（Tracks / Clusters 等）
  out.set(bytes.subarray(infoBodyEnd), writePos);

  return out;
}
