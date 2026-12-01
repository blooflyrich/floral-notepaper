// 保证 Android 工程具备「素记 (com.suji.notes)」完整包名迁移、权限、无障碍截屏、
// 悬浮窗录音前景服务类型、主题底色与长按图标快捷方式（快速录音 / 新建笔记）。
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
  "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.USE_BIOMETRIC",
];

const FLOATING_SERVICE_SNIPPET = `        <service
            android:name=".FloatingBubbleService"
            android:exported="false"
            android:foregroundServiceType="specialUse|microphone">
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
            android:label="素记快捷截屏"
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

const SHORTCUTS_META_SNIPPET = `            <meta-data
                android:name="android.app.shortcuts"
                android:resource="@xml/shortcuts" />`;

const ACCESSIBILITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault"
    android:canTakeScreenshot="true"
    android:description="@string/floral_accessibility_desc"
    android:notificationTimeout="100" />
`;

const SHORTCUTS_XML = `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
    <shortcut
        android:shortcutId="quick_voice"
        android:enabled="true"
        android:icon="@drawable/ic_shortcut_voice"
        android:shortcutShortLabel="@string/shortcut_voice_short"
        android:shortcutLongLabel="@string/shortcut_voice_long">
        <intent
            android:action="com.suji.notes.ACTION_QUICK_VOICE"
            android:targetPackage="com.suji.notes"
            android:targetClass="com.suji.notes.MainActivity" />
    </shortcut>
    <shortcut
        android:shortcutId="quick_new_note"
        android:enabled="true"
        android:icon="@drawable/ic_shortcut_note"
        android:shortcutShortLabel="@string/shortcut_note_short"
        android:shortcutLongLabel="@string/shortcut_note_long">
        <intent
            android:action="com.suji.notes.ACTION_QUICK_NEW_NOTE"
            android:targetPackage="com.suji.notes"
            android:targetClass="com.suji.notes.MainActivity" />
    </shortcut>
</shortcuts>
`;

const SHORTCUT_VOICE_ICON_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="48dp"
    android:height="48dp"
    android:viewportWidth="48"
    android:viewportHeight="48">
    <path
        android:fillColor="#EBF2EC"
        android:pathData="M24,2A22,22 0 1,1 23.99,2Z" />
    <path
        android:fillColor="#2D5A3D"
        android:pathData="M24,13a3.8,3.8 0 0,0 -3.8,3.8v7.4a3.8,3.8 0 0,0 7.6,0v-7.4A3.8,3.8 0 0,0 24,13z" />
    <path
        android:fillColor="#00000000"
        android:strokeColor="#2D5A3D"
        android:strokeWidth="2.3"
        android:strokeLineCap="round"
        android:pathData="M16.5,23.5a7.5,7.5 0 0,0 15,0" />
    <path
        android:fillColor="#00000000"
        android:strokeColor="#2D5A3D"
        android:strokeWidth="2.3"
        android:strokeLineCap="round"
        android:pathData="M24,31v4.2M20.2,35.2h7.6" />
</vector>
`;

const SHORTCUT_NOTE_ICON_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="48dp"
    android:height="48dp"
    android:viewportWidth="48"
    android:viewportHeight="48">
    <path
        android:fillColor="#EBF2EC"
        android:pathData="M24,2A22,22 0 1,1 23.99,2Z" />
    <path
        android:fillColor="#00000000"
        android:strokeColor="#2D5A3D"
        android:strokeWidth="2.2"
        android:strokeLineJoin="round"
        android:strokeLineCap="round"
        android:pathData="M17,13.5h10.5l5.5,5.5v15.5a2,2 0 0,1 -2,2H17a2,2 0 0,1 -2,-2v-19a2,2 0 0,1 2,-2z" />
    <path
        android:fillColor="#2D5A3D"
        android:pathData="M27.5,13.5L33,19h-4a1.5,1.5 0 0,1 -1.5,-1.5z" />
    <path
        android:fillColor="#00000000"
        android:strokeColor="#2D5A3D"
        android:strokeWidth="2.1"
        android:strokeLineCap="round"
        android:pathData="M19.2,24.5h9.6M19.2,29.5h6.5" />
</vector>
`;

const STRINGS_XML = `<resources>
    <string name="app_name">素记</string>
    <string name="main_activity_title">素记</string>
    <string name="floral_accessibility_desc">用于素记悬浮窗一键无弹窗快捷截屏，仅在主动点击截屏按钮时触发，不读取任何其他页面内容。</string>
    <string name="shortcut_voice_short">快速录音</string>
    <string name="shortcut_voice_long">开始快速语音笔记</string>
    <string name="shortcut_note_short">新建笔记</string>
    <string name="shortcut_note_long">新建一篇素记笔记</string>
</resources>
`;

const LIGHT_THEME_XML = `<resources xmlns:tools="http://schemas.android.com/tools">
    <style name="Theme.suji" parent="Theme.MaterialComponents.DayNight.NoActionBar">
        <item name="android:windowBackground">#F6F3EC</item>
        <item name="android:colorBackground">#F6F3EC</item>
        <item name="android:statusBarColor">#F6F3EC</item>
        <item name="android:navigationBarColor">#F6F3EC</item>
        <item name="android:windowLightStatusBar">true</item>
    </style>
</resources>
`;

const DARK_THEME_XML = `<resources xmlns:tools="http://schemas.android.com/tools">
    <style name="Theme.suji" parent="Theme.MaterialComponents.DayNight.NoActionBar">
        <item name="android:windowBackground">#191B1D</item>
        <item name="android:colorBackground">#191B1D</item>
        <item name="android:statusBarColor">#191B1D</item>
        <item name="android:navigationBarColor">#191B1D</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
</resources>
`;

// v3.0.3：Android 12+ (API 31+) 专属系统开屏主题，配合 UiModeManager.setApplicationNightMode
// 实现「进程未起先对齐浅/深底色 + 透明底素记折角矢量标」，根治深色系统下黑底白块图标硬切亮色爆闪。
const LIGHT_THEME_V31_XML = `<resources>
    <style name="Theme.suji" parent="Theme.MaterialComponents.DayNight.NoActionBar">
        <item name="android:windowBackground">#F6F3EC</item>
        <item name="android:colorBackground">#F6F3EC</item>
        <item name="android:statusBarColor">#F6F3EC</item>
        <item name="android:navigationBarColor">#F6F3EC</item>
        <item name="android:windowLightStatusBar">true</item>
        <item name="android:windowSplashScreenBackground">#F6F3EC</item>
        <item name="android:windowSplashScreenAnimatedIcon">@drawable/ic_suji_splash</item>
        <item name="android:windowSplashScreenIconBackgroundColor">@android:color/transparent</item>
    </style>
</resources>
`;

const DARK_THEME_V31_XML = `<resources>
    <style name="Theme.suji" parent="Theme.MaterialComponents.DayNight.NoActionBar">
        <item name="android:windowBackground">#191B1D</item>
        <item name="android:colorBackground">#191B1D</item>
        <item name="android:statusBarColor">#191B1D</item>
        <item name="android:navigationBarColor">#191B1D</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowSplashScreenBackground">#191B1D</item>
        <item name="android:windowSplashScreenAnimatedIcon">@drawable/ic_suji_splash</item>
        <item name="android:windowSplashScreenIconBackgroundColor">@android:color/transparent</item>
    </style>
</resources>
`;

// Android 12+ 开屏安全圆规范：288dp 画布，主体 116dp 居中落在 192dp 安全圆内，纯透明背景零白块。
const SPLASH_ICON_LIGHT_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="288dp"
    android:height="288dp"
    android:viewportWidth="288"
    android:viewportHeight="288">
    <group
        android:pivotX="138"
        android:pivotY="148"
        android:rotation="-6">
        <path
            android:fillColor="#E3DDD0"
            android:pathData="M118,112 L158,112 Q168,112 168,122 L168,174 Q168,184 158,184 L118,184 Q108,184 108,174 L108,122 Q108,112 118,112 Z" />
    </group>
    <path
        android:fillColor="#FFFDF9"
        android:strokeColor="#382D5A3D"
        android:strokeWidth="1.6"
        android:pathData="M126,102 L158,102 L180,124 L180,174 Q180,184 170,184 L126,184 Q116,184 116,174 L116,112 Q116,102 126,102 Z" />
    <path
        android:fillColor="#D92D5A3D"
        android:pathData="M129,130 L148,130 Q150.25,130 150.25,132.25 Q150.25,134.5 148,134.5 L129,134.5 Q126.75,134.5 126.75,132.25 Q126.75,130 129,130 Z" />
    <path
        android:fillColor="#5E466853"
        android:pathData="M129,144 L165,144 Q166.9,144 166.9,145.9 Q166.9,147.8 165,147.8 L129,147.8 Q127.1,147.8 127.1,145.9 Q127.1,144 129,144 Z" />
    <path
        android:fillColor="#40466853"
        android:pathData="M129,156 L156,156 Q157.9,156 157.9,157.9 Q157.9,159.8 156,159.8 L129,159.8 Q127.1,159.8 127.1,157.9 Q127.1,156 129,156 Z" />
    <path
        android:fillColor="#2D5A3D"
        android:pathData="M158,102 L180,124 L164,124 Q158,124 158,118 Z" />
</vector>
`;

const SPLASH_ICON_DARK_XML = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="288dp"
    android:height="288dp"
    android:viewportWidth="288"
    android:viewportHeight="288">
    <group
        android:pivotX="138"
        android:pivotY="148"
        android:rotation="-6">
        <path
            android:fillColor="#2F3633"
            android:pathData="M118,112 L158,112 Q168,112 168,122 L168,174 Q168,184 158,184 L118,184 Q108,184 108,174 L108,122 Q108,112 118,112 Z" />
    </group>
    <path
        android:fillColor="#252B28"
        android:strokeColor="#4A4FAA70"
        android:strokeWidth="1.6"
        android:pathData="M126,102 L158,102 L180,124 L180,174 Q180,184 170,184 L126,184 Q116,184 116,174 L116,112 Q116,102 126,102 Z" />
    <path
        android:fillColor="#E04FAA70"
        android:pathData="M129,130 L148,130 Q150.25,130 150.25,132.25 Q150.25,134.5 148,134.5 L129,134.5 Q126.75,134.5 126.75,132.25 Q126.75,130 129,130 Z" />
    <path
        android:fillColor="#6698ADA0"
        android:pathData="M129,144 L165,144 Q166.9,144 166.9,145.9 Q166.9,147.8 165,147.8 L129,147.8 Q127.1,147.8 127.1,145.9 Q127.1,144 129,144 Z" />
    <path
        android:fillColor="#4798ADA0"
        android:pathData="M129,156 L156,156 Q157.9,156 157.9,157.9 Q157.9,159.8 156,159.8 L129,159.8 Q127.1,159.8 127.1,157.9 Q127.1,156 129,156 Z" />
    <path
        android:fillColor="#4FAA70"
        android:pathData="M158,102 L180,124 L164,124 Q158,124 158,118 Z" />
</vector>
`;

const roots = [path.join(repoRoot, "src-tauri/gen/android")];
if (process.env.FLORAL_ANDROID_BUILD_DIR) {
  roots.push(path.resolve(process.env.FLORAL_ANDROID_BUILD_DIR));
}

const manifestTargets = roots.map((r) => path.join(r, "app/src/main/AndroidManifest.xml"));
for (const arg of process.argv.slice(2)) {
  if (!arg.startsWith("--")) manifestTargets.push(path.resolve(arg));
}

// 1. 迁移 Android 包名（com.floral_notepaper.app -> com.suji.notes）与资源文件
for (const baseRoot of roots) {
  const appDir = path.join(baseRoot, "app");
  const mainDir = path.join(appDir, "src/main");
  if (!fs.existsSync(mainDir)) continue;

  // 1a. 更新 build.gradle.kts 中的 namespace 与 applicationId
  const gradlePath = path.join(appDir, "build.gradle.kts");
  if (fs.existsSync(gradlePath)) {
    const rawGradle = fs.readFileSync(gradlePath, "utf8");
    const nextGradle = rawGradle
      .replace(/namespace\s*=\s*"com\.floral_notepaper\.app"/g, 'namespace = "com.suji.notes"')
      .replace(/applicationId\s*=\s*"com\.floral_notepaper\.app"/g, 'applicationId = "com.suji.notes"');
    if (nextGradle !== rawGradle) {
      fs.writeFileSync(gradlePath, nextGradle, "utf8");
      console.log(`[android-permissions] 已迁移 build.gradle.kts 包名 -> com.suji.notes: ${gradlePath}`);
    }
  }

  // 1b. 迁移 generated/* 从 java/com/floral_notepaper/app -> java/com/suji/notes
  const oldPkgRoot = path.join(mainDir, "java/com/floral_notepaper");
  const oldGenDir = path.join(oldPkgRoot, "app/generated");
  const newPkgDir = path.join(mainDir, "java/com/suji/notes");
  const newGenDir = path.join(newPkgDir, "generated");
  fs.mkdirSync(newGenDir, { recursive: true });
  if (fs.existsSync(oldGenDir)) {
    for (const fileName of fs.readdirSync(oldGenDir)) {
      const srcFile = path.join(oldGenDir, fileName);
      if (!fs.statSync(srcFile).isFile()) continue;
      let content = fs.readFileSync(srcFile, "utf8");
      content = content
        .replace(/com\.floral_notepaper\.app/g, "com.suji.notes")
        .replace(/System\.loadLibrary\("floral_notepaper_lib"\)/g, 'System.loadLibrary("suji_lib")');
      fs.writeFileSync(path.join(newGenDir, fileName), content, "utf8");
    }
    fs.rmSync(oldPkgRoot, { recursive: true, force: true });
    console.log(`[android-permissions] 已迁移 generated Kotlin 源码 -> ${newGenDir}`);
  } else {
    // 幂等保证现有 newGenDir 内的包名与 so 库名均已指向 com.suji.notes / suji_lib
    for (const fileName of fs.readdirSync(newGenDir)) {
      const targetFile = path.join(newGenDir, fileName);
      if (!fs.statSync(targetFile).isFile()) continue;
      const raw = fs.readFileSync(targetFile, "utf8");
      const next = raw
        .replace(/com\.floral_notepaper\.app/g, "com.suji.notes")
        .replace(/System\.loadLibrary\("floral_notepaper_lib"\)/g, 'System.loadLibrary("suji_lib")');
      if (next !== raw) {
        fs.writeFileSync(targetFile, next, "utf8");
      }
    }
  }

  // 1c. 清理旧的 libfloral_notepaper_lib.so，避免打进新 APK 冗余占空间
  const staleSo = path.join(mainDir, "jniLibs/arm64-v8a/libfloral_notepaper_lib.so");
  if (fs.existsSync(staleSo)) {
    fs.rmSync(staleSo, { force: true });
    console.log(`[android-permissions] 已清理旧版 so: ${staleSo}`);
  }

  // 1d. 写入 XML 与矢量图标资源
  const xmlDir = path.join(mainDir, "res/xml");
  const drawableDir = path.join(mainDir, "res/drawable");
  const drawableNightDir = path.join(mainDir, "res/drawable-night");
  const lightValuesDir = path.join(mainDir, "res/values");
  const darkValuesDir = path.join(mainDir, "res/values-night");
  const lightValuesV31Dir = path.join(mainDir, "res/values-v31");
  const darkValuesV31Dir = path.join(mainDir, "res/values-night-v31");
  fs.mkdirSync(xmlDir, { recursive: true });
  fs.mkdirSync(drawableDir, { recursive: true });
  fs.mkdirSync(drawableNightDir, { recursive: true });
  fs.mkdirSync(lightValuesDir, { recursive: true });
  fs.mkdirSync(darkValuesDir, { recursive: true });
  fs.mkdirSync(lightValuesV31Dir, { recursive: true });
  fs.mkdirSync(darkValuesV31Dir, { recursive: true });

  fs.writeFileSync(path.join(xmlDir, "floral_accessibility_service.xml"), ACCESSIBILITY_XML, "utf8");
  fs.writeFileSync(path.join(xmlDir, "shortcuts.xml"), SHORTCUTS_XML, "utf8");
  fs.writeFileSync(path.join(drawableDir, "ic_shortcut_voice.xml"), SHORTCUT_VOICE_ICON_XML, "utf8");
  fs.writeFileSync(path.join(drawableDir, "ic_shortcut_note.xml"), SHORTCUT_NOTE_ICON_XML, "utf8");
  fs.writeFileSync(path.join(drawableDir, "ic_suji_splash.xml"), SPLASH_ICON_LIGHT_XML, "utf8");
  fs.writeFileSync(path.join(drawableNightDir, "ic_suji_splash.xml"), SPLASH_ICON_DARK_XML, "utf8");
  fs.writeFileSync(path.join(lightValuesDir, "themes.xml"), LIGHT_THEME_XML, "utf8");
  fs.writeFileSync(path.join(darkValuesDir, "themes.xml"), DARK_THEME_XML, "utf8");
  fs.writeFileSync(path.join(lightValuesV31Dir, "themes.xml"), LIGHT_THEME_V31_XML, "utf8");
  fs.writeFileSync(path.join(darkValuesV31Dir, "themes.xml"), DARK_THEME_V31_XML, "utf8");
  fs.writeFileSync(path.join(lightValuesDir, "strings.xml"), STRINGS_XML, "utf8");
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

  let patchedSource = original;
  const added = [];

  // 2a. 主题名与圆角图标升级
  if (patchedSource.includes("@style/Theme.floral_notepaper")) {
    patchedSource = patchedSource.replace(/@style\/Theme\.floral_notepaper/g, "@style/Theme.suji");
    added.push("Theme.suji");
  }
  if (!patchedSource.includes('android:roundIcon="@mipmap/ic_launcher_round"')) {
    patchedSource = patchedSource.replace(
      'android:icon="@mipmap/ic_launcher"',
      'android:icon="@mipmap/ic_launcher"\n        android:roundIcon="@mipmap/ic_launcher_round"',
    );
    added.push("roundIcon");
  }

  // 2b. 更新悬浮窗服务 foregroundServiceType 支持 specialUse|microphone
  if (
    patchedSource.includes(".FloatingBubbleService") &&
    !patchedSource.includes('android:foregroundServiceType="specialUse|microphone"')
  ) {
    patchedSource = patchedSource.replace(
      /(<service[^>]*android:name="\.FloatingBubbleService"[^>]*?)android:foregroundServiceType="specialUse"/s,
      '$1android:foregroundServiceType="specialUse|microphone"',
    );
    added.push("FloatingBubbleService(specialUse|microphone)");
  }

  // 2c. 更新无障碍截屏服务名称与 exported="true"
  if (
    /<service[^>]*android:name="\.FloralAccessibilityService"[^>]*android:exported="false"/s.test(
      patchedSource,
    )
  ) {
    patchedSource = patchedSource.replace(
      /(<service[^>]*android:name="\.FloralAccessibilityService"[^>]*?)android:exported="false"/s,
      '$1android:exported="true"',
    );
    added.push("FloralAccessibilityService(exported=true)");
  }
  if (patchedSource.includes('android:label="花笺快捷截屏"')) {
    patchedSource = patchedSource.replace(
      'android:label="花笺快捷截屏"',
      'android:label="素记快捷截屏"',
    );
    added.push("label=素记快捷截屏");
  }

  const missing = REQUIRED.filter((perm) => !patchedSource.includes(perm));
  const needsFloatingService = !patchedSource.includes(".FloatingBubbleService");
  const needsCaptureService = !patchedSource.includes(".ScreenCaptureService");
  const needsAccessibilityService = !patchedSource.includes(".FloralAccessibilityService");
  const needsCaptureActivity = !patchedSource.includes(".ScreenCaptureActivity");
  const needsPickerActivity = !patchedSource.includes(".FloatingMediaPickerActivity");
  const needsShareIntent = !patchedSource.includes('android:mimeType="image/*"');
  const needsSoftInputResize = !patchedSource.includes('android:windowSoftInputMode="adjustResize"');
  const needsShortcutsMeta = !patchedSource.includes('android:name="android.app.shortcuts"');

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
      added.push("windowSoftInputMode=adjustResize");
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

  if (needsShortcutsMeta) {
    const mainActivityStart = lines.findIndex((line) => line.includes(".MainActivity"));
    if (mainActivityStart !== -1) {
      const mainActivityEnd = lines.findIndex(
        (line, idx) => idx > mainActivityStart && line.includes("</activity>"),
      );
      if (mainActivityEnd !== -1) {
        lines.splice(mainActivityEnd, 0, ...SHORTCUTS_META_SNIPPET.split("\n"));
        added.push("android.app.shortcuts");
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
      lines.splice(appCloseIdx, 0, ...snippetsToAppend.join("\n").split("\n"));
    }
  }

  const nextOutput = lines.join(eol);
  if (nextOutput !== original) {
    fs.writeFileSync(file, nextOutput, "utf8");
    console.log(`[android-permissions] 已更新 (${added.join(", ")}): ${file}`);
    changed += 1;
  } else {
    console.log(`[android-permissions] 已是最新 Suji 配置: ${file}`);
  }
}

console.log(`[android-permissions] 完成（更新 ${changed} 个，跳过 ${skipped} 个）。`);
