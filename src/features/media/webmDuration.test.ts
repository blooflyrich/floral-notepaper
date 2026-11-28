import { describe, expect, it } from "vitest";
import { patchWebmDuration } from "./webmDuration";

/** 构造一段与 Chromium MediaRecorder 一致、缺少 Duration 的最小 WebM 字节流（unknown-size Segment）。 */
function buildMockMediaRecorderWebm(options?: {
  withDuration?: number;
  timecodeScale?: number;
}): Uint8Array {
  // EBML header: 1A 45 DF A3, size = 4 (0x84), dummy 4 bytes
  const ebml = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01];
  // Segment header: 18 53 80 67 + unknown size (01 FF FF FF FF FF FF FF)
  const seg = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];

  const infoChildren: number[] = [];
  // TimecodeScale: 2A D7 B1, size = 3 (0x83)
  const scale = options?.timecodeScale ?? 1_000_000;
  infoChildren.push(
    0x2a,
    0xd7,
    0xb1,
    0x83,
    (scale >> 16) & 0xff,
    (scale >> 8) & 0xff,
    scale & 0xff,
  );
  if (options?.withDuration !== undefined) {
    const dur = new Uint8Array(8);
    new DataView(dur.buffer).setFloat64(0, options.withDuration, false);
    infoChildren.push(0x44, 0x89, 0x88, ...dur);
  }

  // Info: 15 49 A9 66 + 1-byte size VINT
  const info = [0x15, 0x49, 0xa9, 0x66, 0x80 | infoChildren.length, ...infoChildren];
  // Cluster: 1F 43 B6 75 + size 4 + dummy payload
  const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x84, 0xe7, 0x81, 0x00, 0xaa];

  return new Uint8Array([...ebml, ...seg, ...info, ...cluster]);
}

describe("patchWebmDuration", () => {
  it("向缺少 Duration 的 MediaRecorder WebM 注入准确时长且保持后续 Cluster 完整", () => {
    const raw = buildMockMediaRecorderWebm();
    const patched = patchWebmDuration(raw, 3450);

    expect(patched.length).toBe(raw.length + 11);
    // 查找 0x44 0x89 0x88
    let durIdx = -1;
    for (let i = 0; i < patched.length - 10; i += 1) {
      if (patched[i] === 0x44 && patched[i + 1] === 0x89 && patched[i + 2] === 0x88) {
        durIdx = i;
        break;
      }
    }
    expect(durIdx).toBeGreaterThan(0);
    const val = new DataView(patched.buffer, patched.byteOffset).getFloat64(durIdx + 3, false);
    expect(val).toBeCloseTo(3450, 4);

    // 末尾 Cluster 字节逐字节保持不变
    const clusterTail = patched.subarray(patched.length - 9);
    expect(Array.from(clusterTail)).toEqual([0x1f, 0x43, 0xb6, 0x75, 0x84, 0xe7, 0x81, 0x00, 0xaa]);
  });

  it("遵循非默认 TimecodeScale 换算时长", () => {
    const raw = buildMockMediaRecorderWebm({ timecodeScale: 500_000 }); // 0.5ms per tick
    const patched = patchWebmDuration(raw, 2000);
    let durIdx = -1;
    for (let i = 0; i < patched.length - 10; i += 1) {
      if (patched[i] === 0x44 && patched[i + 1] === 0x89 && patched[i + 2] === 0x88) {
        durIdx = i;
        break;
      }
    }
    expect(durIdx).toBeGreaterThan(0);
    const val = new DataView(patched.buffer, patched.byteOffset).getFloat64(durIdx + 3, false);
    expect(val).toBeCloseTo(4000, 4);
  });

  it("已有正值 Duration 时原样返回不重复插入", () => {
    const raw = buildMockMediaRecorderWebm({ withDuration: 5200 });
    const patched = patchWebmDuration(raw, 3000);
    expect(patched).toBe(raw);
  });

  it("已有 0 值 Duration 时原地覆写为真实时长", () => {
    const raw = buildMockMediaRecorderWebm({ withDuration: 0 });
    const patched = patchWebmDuration(raw, 4200);
    expect(patched.length).toBe(raw.length);
    let durIdx = -1;
    for (let i = 0; i < patched.length - 10; i += 1) {
      if (patched[i] === 0x44 && patched[i + 1] === 0x89 && patched[i + 2] === 0x88) {
        durIdx = i;
        break;
      }
    }
    const val = new DataView(patched.buffer, patched.byteOffset).getFloat64(durIdx + 3, false);
    expect(val).toBeCloseTo(4200, 4);
  });

  it("非 WebM 音频（如 WAV/MP3）原样返回", () => {
    const mp3 = new Uint8Array(64);
    mp3.set([0x49, 0x44, 0x33, 0x03]); // ID3
    expect(patchWebmDuration(mp3, 5000)).toBe(mp3);
  });
});
