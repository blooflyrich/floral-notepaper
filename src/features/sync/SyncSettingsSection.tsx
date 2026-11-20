// 局域网同步设置面板：总开关 / 自动连接状态 / 最近同步结果 / 立即同步。
//
// v1.2.6 起不再有「配对码」：两端在同一 WiFi 打开应用即自动发现、自动互信、
// 后台持续同步，用户无需任何输入（等价于参考 APK 登录后的无感体验，但不经云）。
// 桌面端额外保留去抖、诊断日志与诊断报告；移动端隐藏这些桌面逻辑项。
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  describeSyncResult,
  getDeviceId,
  getDiagnosticsReport,
  getRecentLogs,
  getSyncSettings,
  getTrustedDevices,
  isPaired,
  setSyncDebounce,
  setSyncEnabled,
  triggerSync,
  type DiagEntry,
  type SyncResult,
  type SyncSettings,
} from "./api";
import { useRuntimeCapabilities } from "../platform/capabilities";

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
      <span className="min-w-0">
        <span className="block text-[12px] font-body text-ink-soft">{label}</span>
        {hint && <span className="block text-[10px] text-ink-ghost">{hint}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 accent-bamboo shrink-0 cursor-pointer"
      />
    </label>
  );
}

export function SyncSettingsSection() {
  const { t } = useTranslation();
  const tr = (key: string, fallback: string) => t(key, { defaultValue: fallback });
  const capabilities = useRuntimeCapabilities();

  const [settings, setSettings] = useState<SyncSettings | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [connected, setConnected] = useState(false);
  const [peers, setPeers] = useState<string[]>([]);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const [logs, setLogs] = useState<DiagEntry[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [report, setReport] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [s, id, paired, trusted] = await Promise.all([
        getSyncSettings(),
        getDeviceId(),
        isPaired(),
        getTrustedDevices(),
      ]);
      setSettings(s);
      setDeviceId(id);
      setConnected(paired);
      setPeers(trusted);
    } catch (e) {
      setNotice(`${tr("sync.loadFailed", "读取同步设置失败")}: ${String(e)}`);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 后台每轮同步都会 emit「sync-progress」：把真实结果显示在面板上，
  // 不再像旧版那样点了按钮只弹「已触发一轮同步」、结果只躺在日志里。
  useEffect(() => {
    let cancelled = false;
    let unlistenProgress: (() => void) | undefined;
    let unlistenPeers: (() => void) | undefined;
    void listen<string>("sync-progress", (event) => {
      try {
        const payload =
          typeof event.payload === "string"
            ? (JSON.parse(event.payload) as SyncResult)
            : (event.payload as unknown as SyncResult);
        if (!cancelled && payload && typeof payload === "object" && "status" in payload) {
          setLastResult(payload);
          setLastSyncAt(new Date());
        }
      } catch {
        // 事件载荷异常不影响设置面板
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenProgress = fn;
    });
    void listen("sync-peers-changed", () => {
      void refresh();
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenPeers = fn;
    });
    return () => {
      cancelled = true;
      unlistenProgress?.();
      unlistenPeers?.();
    };
  }, [refresh]);

  const loadLogs = useCallback(async () => {
    try {
      setLogs(await getRecentLogs(50));
    } catch {
      // 日志读取失败不阻塞设置面板
    }
  }, []);

  const toggleEnabled = async (v: boolean) => {
    setBusy("enabled");
    try {
      await setSyncEnabled(v);
      setSettings((s) => (s ? { ...s, enabled: v } : s));
      setNotice(v ? tr("sync.enabled", "同步已开启") : tr("sync.disabled", "同步已关闭"));
    } catch (e) {
      setNotice(`${tr("sync.setFailed", "设置失败")}: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const changeDebounce = async (ms: number) => {
    if (!Number.isFinite(ms) || ms < 0) return;
    try {
      await setSyncDebounce(ms);
      setSettings((s) => (s ? { ...s, debounceMs: ms } : s));
    } catch (e) {
      setNotice(`${tr("sync.setFailed", "设置失败")}: ${String(e)}`);
    }
  };

  const doTrigger = async () => {
    setBusy("trigger");
    try {
      // 后端现在真正 await 一轮同步并返回 SyncResult。
      const result = await triggerSync();
      setLastResult(result);
      setLastSyncAt(new Date());
      setNotice(describeSyncResult(result));
      await refresh();
      await loadLogs();
    } catch (e) {
      setNotice(`${tr("sync.triggerFailed", "触发同步失败")}: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const toggleLogs = () => {
    const next = !showLogs;
    setShowLogs(next);
    if (next) void loadLogs();
  };

  const doExportReport = async () => {
    setBusy("report");
    try {
      const text = await getDiagnosticsReport();
      setReport(text);
      setShowReport(true);
    } catch (e) {
      setNotice(`${tr("sync.reportFailed", "生成诊断报告失败")}: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const selectAllReport = () => {
    const el = document.getElementById("diagnostics-report-text");
    if (el instanceof HTMLTextAreaElement) el.select();
  };

  // connected 只表示「本地存有信任记录」；后台每轮的真实结果才能说明此刻是否在线。
  // 否则会出现「已自动连接」与「暂未发现另一台设备」并存的矛盾展示。
  const online =
    connected && lastResult?.status !== "no_peer" && lastResult?.status !== "disabled";

  return (
    <section className="pt-2 border-t border-paper-deep/25 space-y-2">
      <label className="block text-[11px] font-body text-ink-faint/70 px-0.5">
        {tr("sync.title", "局域网同步")}
      </label>

      <div className="rounded-lg border border-paper-deep/35 bg-paper-warm/40 px-2.5 py-2 space-y-1">
        <p className="text-[10px] leading-relaxed text-ink-soft">
          {tr(
            "sync.autoHint",
            "同一 WiFi 下打开两台设备即自动连接并同步，无需账号、无需配对码；笔记改动后自动同步（不经过任何云服务）",
          )}
        </p>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-ink-faint shrink-0">
            {tr("sync.connection", "连接状态")}
          </span>
          <span className={`text-[10px] ${online ? "text-bamboo" : "text-ink-ghost"}`}>
            {online
              ? tr("sync.connected", "已自动连接")
              : tr("sync.searching", "正在寻找同一 WiFi 下的设备…")}
          </span>
        </div>
        {/* 桌面端最常见的联调失败原因是防火墙拦截入站：手机能发现 PC，
            PC 却收不到手机广播，且手机连 PC 一直超时。给出可执行的自救提示。 */}
        {!capabilities.mobile && !online && (
          <p className="text-[10px] leading-relaxed text-ink-ghost">
            {tr(
              "sync.firewallHint",
              "另一端已打开却一直搜不到？Windows 防火墙可能拦截了局域网入站。请以管理员权限放行 UDP 17320 / TCP 17321，或改用安装包（安装时自动放行）。",
            )}
          </p>
        )}
        {peers.length > 0 && (
          <div className="text-[10px] text-ink-ghost">
            {tr("sync.connectedDevices", "已连接设备")}：
            {peers.map((id) => (
              <code key={id} title={id} className="ml-1 text-ink-soft">
                {id.slice(0, 8)}
              </code>
            ))}
          </div>
        )}
        {!capabilities.mobile && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-ink-faint shrink-0">
              {tr("sync.deviceId", "本机设备 ID")}
            </span>
            <code className="text-[10px] text-ink-soft truncate select-all" title={deviceId}>
              {deviceId || "—"}
            </code>
          </div>
        )}
      </div>

      <ToggleRow
        label={tr("sync.enable", "同步总开关")}
        hint={tr("sync.enableHint", "关闭后不广播、不监听、不连接；仅本机使用")}
        checked={settings?.enabled ?? false}
        onChange={(v) => void toggleEnabled(v)}
      />

      {lastResult && (
        <div className="rounded-lg border border-paper-deep/35 bg-paper-warm/40 px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-ink-faint shrink-0">
              {tr("sync.lastSync", "最近同步")}
            </span>
            <span className="text-[10px] text-ink-ghost">
              {lastSyncAt ? lastSyncAt.toLocaleTimeString() : "—"}
            </span>
          </div>
          <p
            className={`text-[10px] leading-relaxed ${
              lastResult.status === "failed" || lastResult.status === "not_trusted"
                ? "text-red-500"
                : "text-ink-soft"
            }`}
          >
            {describeSyncResult(lastResult)}
          </p>
        </div>
      )}

      <button
        type="button"
        disabled={busy !== ""}
        onClick={() => void doTrigger()}
        className="w-full h-8 rounded-lg border border-bamboo/50 text-[11px] text-bamboo hover:bg-bamboo-mist/60 disabled:opacity-50 cursor-pointer"
      >
        {busy === "trigger"
          ? tr("sync.syncing", "正在同步…")
          : tr("sync.syncNow", "立即同步")}
      </button>

      {/* 去抖项仅桌面展示以保持移动端精简；诊断日志与诊断报告两端都保留，
          排障时用户需要在 App 内直接查看日志或复制报告。 */}
      {!capabilities.mobile && (
          <div className="flex items-center gap-2">
            <label className="text-[10px] text-ink-faint shrink-0">
              {tr("sync.debounce", "变更后去抖(ms)")}
            </label>
            <input
              type="number"
              min={0}
              step={100}
              value={settings?.debounceMs ?? 1500}
              onChange={(e) => void changeDebounce(Number(e.target.value))}
              className="w-20 h-7 px-2 rounded-lg border border-paper-deep/45 bg-transparent text-[11px] text-ink-soft outline-none focus:border-bamboo"
            />
            <span className="text-[10px] text-ink-ghost">
              {tr("sync.debounceHint", "笔记改动后延迟触发同步")}
            </span>
          </div>
      )}

          <button
            type="button"
            onClick={toggleLogs}
            className="text-[10px] text-ink-faint hover:text-bamboo cursor-pointer"
          >
            {showLogs
              ? tr("sync.hideLogs", "收起诊断日志")
              : tr("sync.showLogs", "查看诊断日志")}
          </button>

          {showLogs && (
            <div className="max-h-56 overflow-auto rounded-lg border border-paper-deep/35 bg-paper-warm/40 px-2 py-1.5 space-y-0.5">
              {logs.length === 0 ? (
                <p className="text-[10px] text-ink-ghost">
                  {tr("sync.noLogs", "暂无日志，触发一轮同步后查看")}
                </p>
              ) : (
                logs.map((entry, i) => (
                  <div key={`${entry.at}-${i}`} className="text-[10px] font-mono leading-relaxed">
                    <span className="text-ink-ghost">{entry.at} </span>
                    <span
                      className={
                        entry.level === "error"
                          ? "text-red-400"
                          : entry.level === "warn"
                            ? "text-amber-500"
                            : "text-ink-soft"
                      }
                    >
                      [{entry.phase}] {entry.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          <div className="pt-1 border-t border-paper-deep/20">
            <button
              type="button"
              disabled={busy !== ""}
              onClick={() => void doExportReport()}
              className="text-[10px] text-ink-faint hover:text-bamboo cursor-pointer disabled:opacity-50"
            >
              {tr("sync.exportReport", "生成诊断报告（反馈问题时发这段文本）")}
            </button>
          </div>

          {showReport && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-ink-ghost">
                  {tr("sync.reportHint", "长按或点下方按钮全选复制，发给开发者即可")}
                </span>
                <button
                  type="button"
                  onClick={selectAllReport}
                  className="text-[10px] text-bamboo hover:underline cursor-pointer"
                >
                  {tr("sync.selectAll", "全选")}
                </button>
              </div>
              <textarea
                id="diagnostics-report-text"
                readOnly
                value={report}
                className="w-full h-44 rounded-lg border border-paper-deep/35 bg-paper-warm/50 px-2 py-1.5 text-[9px] font-mono leading-relaxed text-ink-soft outline-none resize-y select-all"
              />
            </div>
          )}
      {notice && <p className="text-[10px] text-ink-faint px-0.5">{notice}</p>}
    </section>
  );
}
