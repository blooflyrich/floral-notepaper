// 局域网同步设置面板：总开关 / 设备 ID / 配对 / 立即同步 / 去抖 / 诊断日志。
// 依赖 M3 注册的 Tauri 同步命令，桌面与 Android 双端通用。
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  generatePairCode,
  getDeviceId,
  getDiagnosticsReport,
  getRecentLogs,
  getSyncSettings,
  isPaired,
  pairDevice,
  setSyncDebounce,
  setSyncEnabled,
  triggerSync,
  type DiagEntry,
  type SyncSettings,
} from "./api";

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

  const [settings, setSettings] = useState<SyncSettings | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [paired, setPaired] = useState(false);
  const [pairCode, setPairCode] = useState("");
  const [peerId, setPeerId] = useState("");
  const [logs, setLogs] = useState<DiagEntry[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [report, setReport] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [s, id, p] = await Promise.all([getSyncSettings(), getDeviceId(), isPaired()]);
      setSettings(s);
      setDeviceId(id);
      setPaired(p);
    } catch (e) {
      setNotice(`${tr("sync.loadFailed", "读取同步设置失败")}: ${String(e)}`);
    }
  }, []);

  useEffect(() => {
    void refresh();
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

  const doGenerateCode = async () => {
    setBusy("code");
    try {
      const code = await generatePairCode();
      setPairCode(code);
      setNotice(tr("sync.codeHint", "把此配对码告诉另一台设备，并在对方设备输入本机设备 ID"));
    } catch (e) {
      setNotice(`${tr("sync.codeFailed", "生成配对码失败")}: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const doPair = async () => {
    if (!peerId.trim() || !pairCode.trim()) {
      setNotice(tr("sync.pairNeedBoth", "请填写对方设备 ID 和配对码"));
      return;
    }
    setBusy("pair");
    try {
      await pairDevice(pairCode.trim(), peerId.trim());
      setPaired(true);
      setNotice(tr("sync.pairOk", "配对成功"));
    } catch (e) {
      setNotice(`${tr("sync.pairFailed", "配对失败")}: ${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const doTrigger = async () => {
    setBusy("trigger");
    try {
      await triggerSync();
      setNotice(tr("sync.triggered", "已触发一轮同步"));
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

  return (
    <section className="pt-2 border-t border-paper-deep/25 space-y-2">
      <label className="block text-[11px] font-body text-ink-faint/70 px-0.5">
        {tr("sync.title", "局域网同步")}
      </label>

      <ToggleRow
        label={tr("sync.enable", "同步总开关")}
        hint={tr("sync.enableHint", "关闭后不广播、不监听、不连接；仅本机使用")}
        checked={settings?.enabled ?? false}
        onChange={(v) => void toggleEnabled(v)}
      />

      <div className="rounded-lg border border-paper-deep/35 bg-paper-warm/40 px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-ink-faint shrink-0">
            {tr("sync.deviceId", "本机设备 ID")}
          </span>
          <code className="text-[10px] text-ink-soft truncate select-all" title={deviceId}>
            {deviceId || "—"}
          </code>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-ink-faint shrink-0">
            {tr("sync.status", "配对状态")}
          </span>
          <span className={`text-[10px] ${paired ? "text-bamboo" : "text-ink-ghost"}`}>
            {paired ? tr("sync.paired", "已配对") : tr("sync.unpaired", "未配对")}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={busy !== ""}
          onClick={() => void doGenerateCode()}
          className="h-8 rounded-lg border border-paper-deep/45 text-[11px] text-ink-soft hover:bg-bamboo-mist/50 disabled:opacity-50 cursor-pointer"
        >
          {tr("sync.genCode", "生成配对码")}
        </button>
        <button
          type="button"
          disabled={busy !== ""}
          onClick={() => void doTrigger()}
          className="h-8 rounded-lg border border-paper-deep/45 text-[11px] text-ink-soft hover:bg-bamboo-mist/50 disabled:opacity-50 cursor-pointer"
        >
          {tr("sync.syncNow", "立即同步")}
        </button>
      </div>

      {pairCode && (
        <div className="rounded-lg border border-bamboo/40 bg-bamboo-mist/30 px-2.5 py-2 text-center">
          <span className="text-[10px] text-ink-faint block">
            {tr("sync.myCode", "本机配对码（发给对方）")}
          </span>
          <span className="font-display text-[20px] tracking-[0.3em] text-ink-soft select-all">
            {pairCode}
          </span>
        </div>
      )}

      <div className="space-y-1.5">
        <label className="block text-[10px] text-ink-faint px-0.5">
          {tr("sync.pairPeer", "与对方设备配对（输入对方的配对码与设备 ID）")}
        </label>
        <div className="flex gap-2">
          <input
            value={pairCode}
            onChange={(e) => setPairCode(e.target.value)}
            placeholder={tr("sync.codePlaceholder", "6 位配对码")}
            className="w-24 h-8 px-2 rounded-lg border border-paper-deep/45 bg-transparent text-[11px] text-ink-soft outline-none focus:border-bamboo"
          />
          <input
            value={peerId}
            onChange={(e) => setPeerId(e.target.value)}
            placeholder={tr("sync.peerIdPlaceholder", "对方设备 ID")}
            className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-paper-deep/45 bg-transparent text-[11px] text-ink-soft outline-none focus:border-bamboo"
          />
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() => void doPair()}
            className="h-8 px-3 rounded-lg border border-bamboo/50 text-[11px] text-bamboo hover:bg-bamboo-mist/60 disabled:opacity-50 cursor-pointer shrink-0"
          >
            {tr("sync.pairBtn", "配对")}
          </button>
        </div>
      </div>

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
          {tr("sync.debounceHint", "桌面端有效；手机端仅打开时同步一次")}
        </span>
      </div>

      <button
        type="button"
        onClick={toggleLogs}
        className="text-[10px] text-ink-faint hover:text-bamboo cursor-pointer"
      >
        {showLogs ? tr("sync.hideLogs", "收起诊断日志") : tr("sync.showLogs", "查看诊断日志")}
      </button>

      {showLogs && (
        <div className="max-h-40 overflow-auto rounded-lg border border-paper-deep/35 bg-paper-warm/40 px-2 py-1.5 space-y-0.5">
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
