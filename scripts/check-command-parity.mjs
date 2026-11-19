#!/usr/bin/env node
/**
 * 前后端 Tauri 命令契约检查。
 *
 * 背景：桌面端与 Android 端各自维护一份 generate_handler! 注册表，
 * 曾经出现「前端无条件调用桌面专属命令 → Android 报 Command not found」
 * 以及「前端调用 config_save，Android 却只注册 config_save_mobile」的问题。
 *
 * 本脚本静态比对：
 *   1. src/**\/*.{ts,tsx} 中所有 invoke("xxx") 的命令名
 *   2. src-tauri/src/lib.rs 中桌面 / Android 两份 generate_handler! 注册表
 * 任何前端命令在任一平台缺失，直接以非零退出码失败。
 * 已挂到 `npm run build`，出包前自动拦截。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const libPath = path.join(root, "src-tauri", "src", "lib.rs");
const srcDir = path.join(root, "src");

const lib = fs.readFileSync(libPath, "utf8");

/** 从 generate_handler![...] 块中抽出命令名（取 a::b::cmd 的最后一段）。 */
function extractHandlerCommands(body, blockIndex) {
  const withoutComments = body
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
  const names = new Set();
  for (const raw of withoutComments.split(",")) {
    const item = raw.trim().replace(/,\s*$/, "");
    if (!item) continue;
    const command = item.split("::").pop().trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(command)) {
      console.error(`[契约检查] 注册表 #${blockIndex + 1} 中有无法解析的条目: ${JSON.stringify(item)}`);
      process.exitCode = 1;
      continue;
    }
    names.add(command);
  }
  return names;
}

const handlerBlocks = [];
const handlerPattern = /generate_handler!\s*\[([\s\S]*?)\]/g;
let match;
while ((match = handlerPattern.exec(lib)) !== null) {
  handlerBlocks.push({
    index: match.index,
    commands: extractHandlerCommands(match[1], handlerBlocks.length),
  });
}

// lib.rs 中 Android 入口（mobile_entry_point）之前是桌面 run()，之后是 Android run()。
const androidEntry = lib.indexOf("tauri::mobile_entry_point");
if (handlerBlocks.length !== 2 || androidEntry < 0) {
  console.error(
    `[契约检查] 期望 lib.rs 中有两份 generate_handler! 且存在 Android 入口，实际: ${handlerBlocks.length} 份, androidEntry=${androidEntry}`,
  );
  process.exit(1);
}
const desktop = handlerBlocks.filter((b) => b.index < androidEntry);
const android = handlerBlocks.filter((b) => b.index > androidEntry);
if (desktop.length !== 1 || android.length !== 1) {
  console.error(
    `[契约检查] 无法区分桌面/Android 注册表: desktop=${desktop.length}, android=${android.length}`,
  );
  process.exit(1);
}
const desktopCommands = desktop[0].commands;
const androidCommands = android[0].commands;

/** 递归收集前端源文件。 */
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const frontend = new Map(); // command -> Set<相对路径>
let invokeCallCount = 0;
let literalCallCount = 0;
for (const file of walk(srcDir)) {
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file).replace(/\\/g, "/");
  invokeCallCount += (text.match(/\binvoke(?:<[^>]*>)?\s*\(/g) ?? []).length;
  const pattern = /\binvoke(?:<[^>]*>)?\s*\(\s*["'`]([^"'`]+)["'`]/g;
  let m;
  while ((m = pattern.exec(text)) !== null) {
    literalCallCount++;
    const command = m[1];
    // 插件命令（plugin:xxx|yyy）由插件自身注册，不在 generate_handler! 中。
    if (command.startsWith("plugin:")) continue;
    if (!frontend.has(command)) frontend.set(command, new Set());
    frontend.get(command).add(rel);
  }
}

const frontendCommands = [...frontend.keys()].sort();
const missingDesktop = frontendCommands.filter((c) => !desktopCommands.has(c));
const missingAndroid = frontendCommands.filter((c) => !androidCommands.has(c));
const unusedDesktop = [...desktopCommands].filter((c) => !frontend.has(c)).sort();
const unusedAndroid = [...androidCommands].filter((c) => !frontend.has(c)).sort();

console.log("===== Tauri 命令契约检查 =====");
console.log(`前端 invoke 命令: ${frontendCommands.length} 个（字面量调用 ${literalCallCount} 处）`);
console.log(`桌面注册: ${desktopCommands.size} 个 | Android 注册: ${androidCommands.size} 个`);

if (missingDesktop.length) {
  console.error(`\n❌ 桌面端缺少前端会调用的命令 (${missingDesktop.length}):`);
  for (const c of missingDesktop) console.error(`   - ${c}  ← ${[...frontend.get(c)].join(", ")}`);
}
if (missingAndroid.length) {
  console.error(`\n❌ Android 端缺少前端会调用的命令 (${missingAndroid.length}):`);
  for (const c of missingAndroid) console.error(`   - ${c}  ← ${[...frontend.get(c)].join(", ")}`);
}
if (unusedDesktop.length || unusedAndroid.length) {
  console.warn("\n⚠ 注册了但前端未直接 invoke（可能是兼容别名或事件内部使用，请人工确认）:");
  if (unusedDesktop.length) console.warn(`   桌面: ${unusedDesktop.join(", ")}`);
  if (unusedAndroid.length) console.warn(`   Android: ${unusedAndroid.join(", ")}`);
}
if (invokeCallCount !== literalCallCount) {
  console.warn(
    `\n⚠ 检测到 ${invokeCallCount - literalCallCount} 处非字面量 invoke 调用（动态命令名），本脚本无法覆盖，请人工核对。`,
  );
}

if (missingDesktop.length || missingAndroid.length || process.exitCode === 1) {
  console.error("\n契约检查失败：请先补齐对应平台的命令注册。");
  process.exit(1);
}
console.log("✅ 契约一致：前端所有命令在桌面端与 Android 端均已注册。");
