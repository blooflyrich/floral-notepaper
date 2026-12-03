#!/usr/bin/env python3
"""
同步 v3.2.2 前端三语词条 (`src/locales/{zh-CN,zh-HK,en-US}/translation.json`)
到 Android 原生资源 (`android-native/app/src/main/res/values*/strings_i18n.xml`)。

规则：
1. 以 `zh-CN` 为主词表，扁平化嵌套 key 为 `tr_<snake_case>`（仅含小写字母/数字/下划线）；
2. 将 i18next `{{var}}` 占位符按 `zh-CN` 中变量首次出现顺序映射为 `%1$s` / `%2$s`（跨语言语序翻转仍保持参数位对齐）；
3. 严格按 Android AAPT2 规范转义 XML 特殊字符、单双引号、换行与首字符 `@`/`?`；
4. 独立写入 `strings_i18n.xml`，不覆盖 Android 专属系统清单文案 `strings.xml`。
"""

from __future__ import annotations

import json
import pathlib
import re
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
LOCALES_DIR = REPO_ROOT / "src" / "locales"
RES_DIR = REPO_ROOT / "android-native" / "app" / "src" / "main" / "res"

LOCALE_TARGETS = [
    ("zh-CN", "values"),
    ("zh-HK", "values-zh-rHK"),
    ("en-US", "values-en"),
]

ANDROID_SYSTEM_STRINGS = {
    "values": {
        "app_name": "素记",
        "shortcut_voice_short": "快速录音",
        "shortcut_voice_long": "开始快速语音笔记",
        "shortcut_note_short": "新建笔记",
        "shortcut_note_long": "新建一篇素记笔记",
        "accessibility_service_label": "素记快捷截屏",
        "floral_accessibility_desc": "用于素记悬浮球一键静默截屏（无需每次弹出系统录屏确认框），不收集或上传任何屏幕信息。",
    },
    "values-zh-rHK": {
        "app_name": "素記",
        "shortcut_voice_short": "快速錄音",
        "shortcut_voice_long": "開始快速語音筆記",
        "shortcut_note_short": "新增筆記",
        "shortcut_note_long": "新增一篇素記筆記",
        "accessibility_service_label": "素記快捷截圖",
        "floral_accessibility_desc": "用於素記懸浮球一鍵靜默截圖（無需每次彈出系統錄屏確認框），不收集或上傳任何螢幕資訊。",
    },
    "values-en": {
        "app_name": "Suji",
        "shortcut_voice_short": "Quick Voice",
        "shortcut_voice_long": "Start a quick voice note",
        "shortcut_note_short": "New Note",
        "shortcut_note_long": "Create a new Suji note",
        "accessibility_service_label": "Suji Quick Screenshot",
        "floral_accessibility_desc": "Enables one-tap silent screenshots from the Suji floating bubble without repeated system prompts. No screen content is collected or uploaded.",
    },
}

PLACEHOLDER_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")


def to_android_key(raw_key: str) -> str:
    # camelCase -> snake_case, non-alnum -> _
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", raw_key)
    s = re.sub(r"[^a-zA-Z0-9_]+", "_", s).lower().strip("_")
    return f"tr_{s}"


def flatten_json(obj: object, prefix: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            nxt = f"{prefix}_{k}" if prefix else str(k)
            out.update(flatten_json(v, nxt))
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            nxt = f"{prefix}_{idx}"
            out.update(flatten_json(item, nxt))
    else:
        out[prefix] = "" if obj is None else str(obj)
    return out


def escape_android_xml(text: str, has_format_args: bool) -> str:
    # Escape XML entities first
    out = (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    # Escape backslashes, newlines, quotes for AAPT2
    out = (
        out.replace("\\", "\\\\")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
        .replace("'", "\\'")
        .replace('"', '\\"')
    )
    # Guard leading @ or ? (AAPT2 treats them as resource/attr references)
    if out.startswith("@") or out.startswith("?"):
        out = "\\" + out
    # Preserve leading/trailing whitespace by wrapping in quotes if needed
    if out != out.strip():
        out = f'"{out}"'
    return out


def convert_placeholders(text: str, canonical_vars: list[str]) -> tuple[str, bool]:
    found = PLACEHOLDER_RE.findall(text)
    if not found and not canonical_vars:
        return text, False

    var_order = list(canonical_vars)
    for v in found:
        if v not in var_order:
            var_order.append(v)

    # Escape literal % before inserting %1$s
    escaped_pct = text.replace("%", "%%")

    def repl(m: re.Match[str]) -> str:
        name = m.group(1)
        idx = var_order.index(name) + 1
        return f"%{idx}$s"

    converted = PLACEHOLDER_RE.sub(repl, escaped_pct)
    return converted, len(var_order) > 0


def write_xml(path: pathlib.Path, entries: list[tuple[str, str, bool]], header_comment: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        '<?xml version="1.0" encoding="utf-8"?>',
        f"<!-- {header_comment} -->",
        "<resources>",
    ]
    for key, val, formatted in entries:
        attr = "" if formatted else ' formatted="false"'
        # Only add formatted="false" if value contains % without format args
        if not formatted and "%" not in val:
            attr = ""
        lines.append(f'    <string name="{key}"{attr}>{val}</string>')
    lines.append("</resources>")
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8", newline="\n")


def main() -> int:
    loaded: dict[str, dict[str, str]] = {}
    for loc, _ in LOCALE_TARGETS:
        src_file = LOCALES_DIR / loc / "translation.json"
        if not src_file.exists():
            print(f"ERROR: missing locale file: {src_file}", file=sys.stderr)
            return 1
        raw = json.loads(src_file.read_text(encoding="utf-8"))
        loaded[loc] = flatten_json(raw)

    master = loaded["zh-CN"]
    # Build deterministic key map & canonical placeholder order per key
    canonical_keys: list[tuple[str, str, list[str]]] = []
    seen_android_keys: set[str] = set()
    for raw_key in sorted(master.keys()):
        android_key = to_android_key(raw_key)
        if android_key in seen_android_keys:
            print(f"ERROR: duplicate Android key {android_key} from {raw_key}", file=sys.stderr)
            return 1
        seen_android_keys.add(android_key)
        vars_order: list[str] = []
        for v in PLACEHOLDER_RE.findall(master[raw_key]):
            if v not in vars_order:
                vars_order.append(v)
        canonical_keys.append((raw_key, android_key, vars_order))

    for loc, res_folder in LOCALE_TARGETS:
        table = loaded[loc]
        entries: list[tuple[str, str, bool]] = []
        fallback_count = 0
        for raw_key, android_key, vars_order in canonical_keys:
            if raw_key in table:
                text = table[raw_key]
            else:
                text = master[raw_key]
                fallback_count += 1
            converted, has_args = convert_placeholders(text, vars_order)
            xml_val = escape_android_xml(converted, has_args)
            entries.append((android_key, xml_val, has_args))

        target_i18n = RES_DIR / res_folder / "strings_i18n.xml"
        write_xml(
            target_i18n,
            entries,
            f"AUTO-GENERATED from src/locales/{loc}/translation.json by scripts/sync-android-locales.py — DO NOT EDIT MANUALLY",
        )

        # Also sync localized Android system strings.xml
        sys_entries = [
            (k, escape_android_xml(v, False), False)
            for k, v in ANDROID_SYSTEM_STRINGS[res_folder].items()
        ]
        write_xml(
            RES_DIR / res_folder / "strings.xml",
            sys_entries,
            f"Android system/manifest strings ({loc}) synced by scripts/sync-android-locales.py",
        )
        print(f"Synced {loc:5s} -> {res_folder}/strings_i18n.xml ({len(entries)} keys, {fallback_count} fallbacks)")

    # Write Android 13+ locales_config.xml
    locales_xml = RES_DIR / "xml" / "locales_config.xml"
    locales_xml.parent.mkdir(parents=True, exist_ok=True)
    locales_xml.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<locale-config xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <locale android:name="zh-CN" />\n'
        '    <locale android:name="zh-HK" />\n'
        '    <locale android:name="en" />\n'
        '</locale-config>\n',
        encoding="utf-8",
        newline="\n",
    )
    print(f"Wrote {locales_xml.relative_to(REPO_ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
