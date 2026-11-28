// 保证 Android 生成工程的 AndroidManifest.xml 声明录音、悬浮窗、截图速记与分享图片所需权限和组件。
//
// 背景：src-tauri/gen/ 被 .gitignore 忽略，Tauri CLI 重新生成 Android 工程时
// 会丢掉手工加的权限与组件声明；本脚本幂等注入，出包前跑一次即可。
//
// 用法：
//   node scripts/ensure-android-permissions.mjs
//   FLORAL_ANDROID_BUILD_DIR=E:/android-build node scripts/ensure-android-permissions.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const REQUIRED = [
  "android.permission.RECORD_AUDIO",
  "android.permission.MODIFY_AUDIO_SETTINGS",
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
  "android.permission.POST_NOTIFICATIONS",
];

const FLOATING_SERVICE_SNIPPET = `        <service
            android:name=".FloatingBubbleService"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="floating_quick_note_bubble" />
        </service>`;

const CAPTURE_SERVICE_SNIPPET = `        <service
            android:name=".ScreenCaptureService"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />`;

const CAPTURE_ACTIVITY_SNIPPET = `        <activity
            android:name=".ScreenCaptureActivity"
            android:exported="false"
            android:excludeFromRecents="true"
            android:launchMode="singleTask"
            android:theme="@android:style/Theme.Translucent.NoTitleBar" />`;

const SHARE_IMAGE_INTENT_FILTER = `            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>`;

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
  const needsFloatingService = !original.includes(".FloatingBubbleService");
  const needsCaptureService = !original.includes(".ScreenCaptureService");
  const needsCaptureActivity = !original.includes(".ScreenCaptureActivity");
  const needsShareIntent = !original.includes('android:mimeType="image/*"');

  if (
    missing.length === 0 &&
    !needsFloatingService &&
    !needsCaptureService &&
    !needsCaptureActivity &&
    !needsShareIntent
  ) {
    console.log(`[android-permissions] 已具备所需权限、悬浮窗/截图服务与分享入口: ${file}`);
    continue;
  }

  const lines = original.split(/\r?\n/);
  const added = [];
  if (missing.length > 0) {
    const linesToAdd = missing.map(
      (perm) => `    <uses-permission android:name="${perm}" />`,
    );
    let insertAt = lines.findLastIndex((line) => line.includes("<uses-permission"));
    if (insertAt === -1) {
      insertAt = lines.findIndex((line) => line.trimStart().startsWith("<manifest"));
    }
    if (insertAt === -1) {
      console.error(`[android-permissions] 找不到权限插入位置，跳过: ${file}`);
      skipped += 1;
      continue;
    }
    lines.splice(insertAt + 1, 0, ...linesToAdd);
    added.push(...missing);
  }

  if (needsShareIntent) {
    const mainActivityStart = lines.findIndex((line) => line.includes(".MainActivity"));
    if (mainActivityStart !== -1) {
      const mainActivityEnd = lines.findIndex(
        (line, idx) => idx > mainActivityStart && line.includes("</activity>"),
      );
      if (mainActivityEnd !== -1) {
        lines.splice(mainActivityEnd, 0, ...SHARE_IMAGE_INTENT_FILTER.split("\n"));
        added.push("ACTION_SEND(image/*)");
      }
    }
  }

  const snippetsToAppend = [];
  if (needsFloatingService) {
    snippetsToAppend.push(FLOATING_SERVICE_SNIPPET);
    added.push("FloatingBubbleService");
  }
  if (needsCaptureService) {
    snippetsToAppend.push(CAPTURE_SERVICE_SNIPPET);
    added.push("ScreenCaptureService");
  }
  if (needsCaptureActivity) {
    snippetsToAppend.push(CAPTURE_ACTIVITY_SNIPPET);
    added.push("ScreenCaptureActivity");
  }
  if (snippetsToAppend.length > 0) {
    const appCloseIdx = lines.findLastIndex((line) => line.includes("</application>"));
    if (appCloseIdx !== -1) {
      const block = snippetsToAppend.join("\n").split("\n");
      lines.splice(appCloseIdx, 0, ...block);
    }
  }

  fs.writeFileSync(file, lines.join(eol));
  changed += 1;
  console.log(`[android-permissions] 已补齐 ${added.join(", ")}: ${file}`);
}

console.log(
  `[android-permissions] 完成：${changed} 个文件已更新，${skipped} 个跳过，${targets.length - changed - skipped} 个已是最新。`,
);
