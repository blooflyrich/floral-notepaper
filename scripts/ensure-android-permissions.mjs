// 保证 Android 生成工程的 AndroidManifest.xml 声明应用内录音所需权限。
//
// 背景：src-tauri/gen/ 被 .gitignore 忽略，Tauri CLI 重新生成 Android 工程时
// 会丢掉手工加的两条 uses-permission；而麦克风权限缺失会让 WebView 的
// getUserMedia / MediaRecorder 在真机上直接失败（「插入录音文件」仍可用）。
// 因此把权限补丁做成可重复执行的脚本纳入版本控制，出包前跑一次即可。
//
// 用法：
//   node scripts/ensure-android-permissions.mjs
//   FLORAL_ANDROID_BUILD_DIR=E:/android-build node scripts/ensure-android-permissions.mjs
//   node scripts/ensure-android-permissions.mjs /path/to/extra/AndroidManifest.xml
//
// 幂等：已存在权限不会重复插入；保持原文件的换行风格与缩进。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const REQUIRED = [
  "android.permission.RECORD_AUDIO",
  "android.permission.MODIFY_AUDIO_SETTINGS",
];

const targets = [
  path.join(repoRoot, "src-tauri/gen/android/app/src/main/AndroidManifest.xml"),
];
if (process.env.FLORAL_ANDROID_BUILD_DIR) {
  targets.push(
    path.join(process.env.FLORAL_ANDROID_BUILD_DIR, "app/src/main/AndroidManifest.xml"),
  );
}
for (const arg of process.argv.slice(2)) {
  if (!arg.startsWith("--")) targets.push(path.resolve(arg));
}

let changed = 0;
let skipped = 0;
for (const file of targets) {
  if (!fs.existsSync(file)) {
    console.warn(`[android-permissions] 跳过（文件不存在）: ${file}`);
    skipped += 1;
    continue;
  }
  const original = fs.readFileSync(file, "utf8");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const missing = REQUIRED.filter((perm) => !original.includes(perm));
  if (missing.length === 0) {
    console.log(`[android-permissions] 已具备录音权限: ${file}`);
    continue;
  }

  const lines = original.split(/\r?\n/);
  const linesToAdd = missing.map(
    (perm) => `    <uses-permission android:name="${perm}" />`,
  );
  // 插到最后一条 uses-permission 之后；没有则插到 <manifest ...> 开始标签之后。
  let insertAt = lines.findLastIndex((line) => line.includes("<uses-permission"));
  if (insertAt === -1) {
    insertAt = lines.findIndex((line) => line.trimStart().startsWith("<manifest"));
  }
  if (insertAt === -1) {
    console.error(`[android-permissions] 找不到插入位置，跳过: ${file}`);
    skipped += 1;
    continue;
  }
  lines.splice(insertAt + 1, 0, ...linesToAdd);
  fs.writeFileSync(file, lines.join(eol));
  changed += 1;
  console.log(`[android-permissions] 已补齐 ${missing.join(", ")}: ${file}`);
}

console.log(
  `[android-permissions] 完成：${changed} 个文件已更新，${skipped} 个跳过，${targets.length - changed - skipped} 个已是最新。`,
);
