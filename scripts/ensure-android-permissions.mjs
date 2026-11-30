// 保证 Android 生成工程的 AndroidManifest.xml、strings.xml 与 res/xml/floral_accessibility_service.xml
// 具备录音、悬浮窗、无弹窗无障碍截屏、截屏兜底服务、悬浮窗媒体选择与系统分享图片所需声明。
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

const ACCESSIBILITY_SERVICE_SNIPPET = `        <service
            android:name=".FloralAccessibilityService"
            android:exported="true"
            android:label="花笺快捷截屏"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/floral_accessibility_service" />
        </service>`;

const CAPTURE_ACTIVITY_SNIPPET = `        <activity
            android:name=".ScreenCaptureActivity"
            android:exported="false"
            android:excludeFromRecents="true"
            android:launchMode="singleTask"
            android:theme="@android:style/Theme.Translucent.NoTitleBar" />`;

const MEDIA_PICKER_ACTIVITY_SNIPPET = `        <activity
            android:name=".FloatingMediaPickerActivity"
            android:exported="false"
            android:excludeFromRecents="true"
            android:theme="@android:style/Theme.Translucent.NoTitleBar" />`;

const SHARE_IMAGE_INTENT_FILTER = `            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>`;

const ACCESSIBILITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault"
    android:canTakeScreenshot="true"
    android:description="@string/floral_accessibility_desc"
    android:notificationTimeout="100" />
`;

const ACCESSIBILITY_STRING_ENTRY =
  '    <string name="floral_accessibility_desc">用于花笺悬浮窗一键无弹窗快捷截屏，仅在主动点击截屏按钮时触发，不读取任何其他页面内容。</string>';

const LIGHT_THEME_XML = `<resources xmlns:tools="http://schemas.android.com/tools">
    <style name="Theme.floral_notepaper" parent="Theme.MaterialComponents.DayNight.NoActionBar">
        <item name="android:windowBackground">#F6F3EC</item>
        <item name="android:colorBackground">#F6F3EC</item>
        <item name="android:statusBarColor">#F6F3EC</item>
        <item name="android:navigationBarColor">#F6F3EC</item>
        <item name="android:windowLightStatusBar">true</item>
    </style>
</resources>
`;

const DARK_THEME_XML = `<resources xmlns:tools="http://schemas.android.com/tools">
    <style name="Theme.floral_notepaper" parent="Theme.MaterialComponents.DayNight.NoActionBar">
        <item name="android:windowBackground">#191B1D</item>
        <item name="android:colorBackground">#191B1D</item>
        <item name="android:statusBarColor">#191B1D</item>
        <item name="android:navigationBarColor">#191B1D</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
</resources>
`;

const roots = [path.join(repoRoot, "src-tauri/gen/android")];
if (process.env.FLORAL_ANDROID_BUILD_DIR) {
  roots.push(path.resolve(process.env.FLORAL_ANDROID_BUILD_DIR));
}

const manifestTargets = roots.map((r) => path.join(r, "app/src/main/AndroidManifest.xml"));
for (const arg of process.argv.slice(2)) {
  if (!arg.startsWith("--")) manifestTargets.push(path.resolve(arg));
}

// 1. 写入 res/xml/floral_accessibility_service.xml 与 strings.xml 描述项
for (const baseRoot of roots) {
  const mainDir = path.join(baseRoot, "app/src/main");
  if (!fs.existsSync(mainDir)) continue;

  const xmlDir = path.join(mainDir, "res/xml");
  fs.mkdirSync(xmlDir, { recursive: true });
  const xmlPath = path.join(xmlDir, "floral_accessibility_service.xml");
  fs.writeFileSync(xmlPath, ACCESSIBILITY_XML, "utf8");

  // 写入与宣纸/松烟墨主题一致的启动窗口底色，消除 Android 冷启动黑白爆闪
  const lightValuesDir = path.join(mainDir, "res/values");
  const darkValuesDir = path.join(mainDir, "res/values-night");
  fs.mkdirSync(lightValuesDir, { recursive: true });
  fs.mkdirSync(darkValuesDir, { recursive: true });
  fs.writeFileSync(path.join(lightValuesDir, "themes.xml"), LIGHT_THEME_XML, "utf8");
  fs.writeFileSync(path.join(darkValuesDir, "themes.xml"), DARK_THEME_XML, "utf8");

  const stringsPath = path.join(mainDir, "res/values/strings.xml");
  if (fs.existsSync(stringsPath)) {
    const raw = fs.readFileSync(stringsPath, "utf8");
    if (!raw.includes("floral_accessibility_desc")) {
      const eol = raw.includes("\r\n") ? "\r\n" : "\n";
      const updated = raw.replace("</resources>", `${ACCESSIBILITY_STRING_ENTRY}${eol}</resources>`);
      fs.writeFileSync(stringsPath, updated, "utf8");
      console.log(`[android-permissions] 已补齐 floral_accessibility_desc: ${stringsPath}`);
    }
  }
}

// 2. 更新 AndroidManifest.xml
let changed = 0;
let skipped = 0;
for (const file of manifestTargets) {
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
  const needsAccessibilityService = !original.includes(".FloralAccessibilityService");
  const needsAccessibilityExportedFix =
    !needsAccessibilityService &&
    /<service[^>]*android:name="\.FloralAccessibilityService"[^>]*android:exported="false"/s.test(
      original,
    );
  const needsCaptureActivity = !original.includes(".ScreenCaptureActivity");
  const needsPickerActivity = !original.includes(".FloatingMediaPickerActivity");
  const needsShareIntent = !original.includes('android:mimeType="image/*"');
  const needsSoftInputResize = !original.includes('android:windowSoftInputMode="adjustResize"');

  if (
    missing.length === 0 &&
    !needsFloatingService &&
    !needsCaptureService &&
    !needsAccessibilityService &&
    !needsAccessibilityExportedFix &&
    !needsCaptureActivity &&
    !needsPickerActivity &&
    !needsShareIntent &&
    !needsSoftInputResize
  ) {
    console.log(`[android-permissions] 已具备全部权限与组件: ${file}`);
    continue;
  }

  let patchedSource = original;
  const added = [];
  if (needsAccessibilityExportedFix) {
    patchedSource = patchedSource.replace(
      /(<service[^>]*android:name="\.FloralAccessibilityService"[^>]*?)android:exported="false"/s,
      '$1android:exported="true"',
    );
    added.push("FloralAccessibilityService(exported=true)");
  }

  const lines = patchedSource.split(/\r?\n/);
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

  if (needsSoftInputResize) {
    const mainActIdx = lines.findIndex((line) => line.includes('android:name=".MainActivity"'));
    if (mainActIdx !== -1) {
      lines.splice(mainActIdx + 1, 0, '            android:windowSoftInputMode="adjustResize"');
      added.push('windowSoftInputMode=adjustResize');
    }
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
  if (needsAccessibilityService) {
    snippetsToAppend.push(ACCESSIBILITY_SERVICE_SNIPPET);
    added.push("FloralAccessibilityService");
  }
  if (needsCaptureActivity) {
    snippetsToAppend.push(CAPTURE_ACTIVITY_SNIPPET);
    added.push("ScreenCaptureActivity");
  }
  if (needsPickerActivity) {
    snippetsToAppend.push(MEDIA_PICKER_ACTIVITY_SNIPPET);
    added.push("FloatingMediaPickerActivity");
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
  `[android-permissions] 完成：${changed} 个文件已更新，${skipped} 个跳过，${manifestTargets.length - changed - skipped} 个已是最新。`,
);
