// 局域网同步设置面板：首次 6 位配对码过滤陌生设备，配对后永久无缝自动同步。
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  describeSyncResult,
  generatePairCode,
  getDeviceId,
  getDeviceName,
  getDiagnosticsReport,
  getRecentLogs,
  getSyncSettings,
  getTrustedDeviceInfos,
  isPaired,
  pairDevice,
  renamePeerDevice,
  setDeviceName,
  setSyncDebounce,
  setSyncEnabled,
  setSyncFallbackPoll,
  triggerSync,
  untrustDevice,
  type DiagEntry,
  type SyncResult,
  type SyncSettings,
  type TrustedDeviceInfo,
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

export function SyncSettingsSection({ active = true }: { active?: boolean }) {
  const { t } = useTranslation();
  const tr = (key: string, fallback: string) => t(key, { defaultValue: fallback });
  const capabilities = useRuntimeCapabilities();

  const [settings, setSettings] = useState<SyncSettings | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [localDeviceName, setLocalDeviceName] = useState("");
  const [editingSelfName, setEditingSelfName] = useState(false);
  const [selfNameDraft, setSelfNameDraft] = useState("");
  const [connected, setConnected] = useState(false);
  const [peers, setPeers] = useState<TrustedDeviceInfo[]>([]);
  const [editingPeerId, setEditingPeerId] = useState<string | null>(null);
  const [peerAliasDraft, setPeerAliasDraft] = useState("");
  const [copiedId, setCopiedId] = useState(false);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const [logs, setLogs] = useState<DiagEntry[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [report, setReport] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [generatedCode, setGeneratedCode] = useState("");
  const [codeCountdown, setCodeCountdown] = useState(0);
  const [inputCode, setInputCode] = useState("");
  const [showPairBox, setShowPairBox] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [s, id, devName, paired, trusted] = await Promise.all([
        getSyncSettings(),
        getDeviceId(),
        getDeviceName(),
        isPaired(),
        getTrustedDeviceInfos(),
      ]);
      setSettings(s);
      setDeviceId(id);
      setLocalDeviceName(devName);
      setConnected(paired);
      setPeers(trusted);
    } catch (e) {
      setNotice(`${tr("sync.loadFailed", "读取同步设置失败")}: ${String(e)}`);
    }
  }, []);

  useEffect(() => {
    // 预热挂起态不触发同步 IPC，仅在设置面板真正打开时刷新（移动端等 230ms 滑入动画结束后发起，零掉帧）
    if (!active) return;
    if (capabilities.mobile) {
      const timer = window.setTimeout(() => {
        void refresh();
      }, 230);
      return () => window.clearTimeout(timer);
    }
    void refresh();
  }, [active, refresh, capabilities.mobile]);

  // 后台每轮同步都会 emit「sync-progress」：仅在设置页打开期间订阅，避免隐藏预热态无谓重渲染。
  useEffect(() => {
    if (!active) return;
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
  }, [active, refresh]);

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

  const changeFallbackPoll = async (secs: number) => {
    try {
      const applied = await setSyncFallbackPoll(secs);
      setSettings((s) => (s ? { ...s, fallbackPollSecs: applied } : s));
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

  useEffect(() => {
    if (codeCountdown <= 0) return;
    const timer = window.setInterval(() => {
      setCodeCountdown((prev) => {
        if (prev <= 1) {
          setGeneratedCode("");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [codeCountdown]);

  const doGenerateCode = async () => {
    setBusy("gen");
    setNotice("");
    try {
      const code = await generatePairCode();
      setGeneratedCode(code);
      setCodeCountdown(180);
      setShowPairBox(true);
      setNotice("已生成 6 位配对码，请在 3 分钟内到另一台设备输入配对");
    } catch (e) {
      setNotice(`生成配对码失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const doPairWithCode = async () => {
    const cleaned = inputCode.replace(/\D/g, "");
    if (cleaned.length !== 6) {
      setNotice("请输入另一台设备生成的 6 位数字配对码");
      return;
    }
    setBusy("pair");
    setNotice("正在局域网验证配对码并同步…");
    try {
      const peerId = await pairDevice(cleaned);
      setInputCode("");
      setGeneratedCode("");
      setCodeCountdown(0);
      setShowPairBox(false);
      setNotice(`配对成功（设备 ${peerId.slice(0, 8)}），后续将自动无缝同步`);
      await refresh();
      await loadLogs();
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy("");
    }
  };

  const doUntrust = async (peerId: string) => {
    setBusy("untrust");
    try {
      await untrustDevice(peerId);
      setNotice(`已移出设备 ${peerId.slice(0, 8)}`);
      await refresh();
    } catch (e) {
      setNotice(`移出设备失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const doSaveSelfName = async () => {
    setBusy("selfName");
    try {
      const resolved = await setDeviceName(selfNameDraft);
      setLocalDeviceName(resolved);
      setEditingSelfName(false);
      setNotice(`本机名称已设为「${resolved}」，下次同步将自动同步到已配对设备`);
    } catch (e) {
      setNotice(`修改本机名称失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const doSavePeerAlias = async (peerId: string) => {
    setBusy("peerAlias");
    try {
      await renamePeerDevice(peerId, peerAliasDraft);
      setEditingPeerId(null);
      setPeerAliasDraft("");
      await refresh();
    } catch (e) {
      setNotice(`修改设备备注失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const doCopyDeviceId = async () => {
    if (!deviceId) return;
    try {
      await navigator.clipboard.writeText(deviceId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // 忽略剪贴板权限异常
    }
  };

  // connected 只表示「本地存有信任记录」；后台每轮的真实结果才能说明此刻是否在线。
  // 否则会出现「已自动连接」与「暂未发现另一台设备」并存的矛盾展示。
  const online =
    connected &&
    lastResult?.status !== "no_peer" &&
    lastResult?.status !== "disabled" &&
    lastResult?.status !== "not_trusted";

  return (
    <section className="pt-2 border-t border-paper-deep/25 space-y-2">
      <label className="block text-[11px] font-body text-ink-faint/70 px-0.5">
        {tr("sync.title", "局域网同步")}
      </label>

      <div className="rounded-lg border border-paper-deep/35 bg-paper-warm/40 px-2.5 py-2 space-y-1.5">
        <p className="text-[10px] leading-relaxed text-ink-soft">
          首次添加新设备用 6 位配对码校验一次，陌生设备不会误连；配对后同 WiFi
          下永久无缝自动同步（纯本地，不经过云）。
        </p>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-ink-faint shrink-0">
            {tr("sync.connection", "连接状态")}
          </span>
          <span className={`text-[10px] ${online ? "text-bamboo" : "text-ink-ghost"}`}>
            {online
              ? "已连接并自动同步"
              : peers.length > 0
                ? "等待已配对设备上线…"
                : "尚未配对设备"}
          </span>
        </div>
        {!capabilities.mobile && !online && (
          <p className="text-[10px] leading-relaxed text-ink-ghost">
            {tr(
              "sync.firewallHint",
              "另一端已打开却一直搜不到？Windows 防火墙可能拦截了局域网入站。请以管理员权限放行 UDP 17320 / TCP 17321，或改用安装包（安装时自动放行）。",
            )}
          </p>
        )}
        {peers.length > 0 && (
          <div className="space-y-1.5 pt-0.5">
            <div className="text-[10px] text-ink-faint">已配对设备（{peers.length} 台）：</div>
            <div className="space-y-1">
              {peers.map((peer) => {
                const shortId = peer.id.slice(0, 8);
                const displayName = peer.alias || peer.name;
                const isEditing = editingPeerId === peer.id;
                return (
                  <div
                    key={peer.id}
                    className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-paper border border-paper-deep/35 text-[10.5px]"
                  >
                    {isEditing ? (
                      <div className="flex-1 flex items-center gap-1 min-w-0">
                        <input
                          type="text"
                          value={peerAliasDraft}
                          onChange={(e) => setPeerAliasDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void doSavePeerAlias(peer.id);
                            if (e.key === "Escape") setEditingPeerId(null);
                          }}
                          placeholder={peer.name || "输入设备备注（留空还原）"}
                          maxLength={48}
                          autoFocus
                          className="flex-1 min-w-0 h-6 px-1.5 rounded border border-bamboo/45 bg-cloud text-[10.5px] text-ink outline-none"
                        />
                        <button
                          type="button"
                          disabled={busy !== ""}
                          onClick={() => void doSavePeerAlias(peer.id)}
                          className="px-1.5 h-6 rounded bg-bamboo text-cloud text-[10px] cursor-pointer shrink-0"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPeerId(null)}
                          className="px-1 h-6 text-[10px] text-ink-ghost cursor-pointer shrink-0"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-ink-soft truncate">
                            {displayName || "未命名设备"}
                          </span>
                          <code
                            title={peer.id}
                            className="text-[9.5px] font-mono text-ink-ghost shrink-0"
                          >
                            {shortId}
                          </code>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busy !== ""}
                            onClick={() => {
                              setEditingPeerId(peer.id);
                              setPeerAliasDraft(peer.alias || peer.name || "");
                            }}
                            className="px-1 text-[10px] text-ink-ghost hover:text-bamboo cursor-pointer"
                            title="备注设备名称"
                          >
                            备注
                          </button>
                          <button
                            type="button"
                            disabled={busy !== ""}
                            onClick={() => void doUntrust(peer.id)}
                            className="px-1 text-[11px] text-ink-ghost hover:text-red-500 cursor-pointer"
                            title="移出此设备"
                          >
                            ×
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 本机设备名称与 ID：桌面端与移动端双端展示，便于多机核对识别 */}
        <div className="pt-1.5 mt-0.5 border-t border-paper-deep/25 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-ink-faint shrink-0">本机设备名</span>
            {editingSelfName ? (
              <div className="flex items-center gap-1 min-w-0 flex-1 justify-end">
                <input
                  type="text"
                  value={selfNameDraft}
                  onChange={(e) => setSelfNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void doSaveSelfName();
                    if (e.key === "Escape") setEditingSelfName(false);
                  }}
                  placeholder="留空自动识别机型/电脑名"
                  maxLength={48}
                  autoFocus
                  className="min-w-0 flex-1 max-w-[160px] h-6 px-1.5 rounded border border-bamboo/45 bg-cloud text-[10.5px] text-ink outline-none"
                />
                <button
                  type="button"
                  disabled={busy !== ""}
                  onClick={() => void doSaveSelfName()}
                  className="px-1.5 h-6 rounded bg-bamboo text-cloud text-[10px] cursor-pointer shrink-0"
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setEditingSelfName(false)}
                  className="px-1 h-6 text-[10px] text-ink-ghost cursor-pointer shrink-0"
                >
                  取消
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[10.5px] font-medium text-ink-soft truncate">
                  {localDeviceName || "—"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelfNameDraft(localDeviceName);
                    setEditingSelfName(true);
                  }}
                  className="text-[10px] text-bamboo hover:underline cursor-pointer shrink-0"
                >
                  改名
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-ink-faint shrink-0">
              {tr("sync.deviceId", "本机设备 ID")}
            </span>
            <div className="flex items-center gap-1.5 min-w-0">
              <code
                className="text-[10px] font-mono text-ink-soft truncate select-all"
                title={deviceId}
              >
                {deviceId ? (capabilities.mobile ? `${deviceId.slice(0, 8)}…` : deviceId) : "—"}
              </code>
              {deviceId && (
                <button
                  type="button"
                  onClick={() => void doCopyDeviceId()}
                  className="text-[10px] text-bamboo hover:underline cursor-pointer shrink-0"
                >
                  {copiedId ? "已复制 ✓" : "复制"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 首次配对 / 添加新电脑（家里 PC + 办公室 PC + 手机） */}
      <div className="rounded-lg border border-paper-deep/35 bg-paper-warm/30 px-2.5 py-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-ink-soft">添加新设备（首次配对）</span>
          {peers.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPairBox((v) => !v)}
              className="text-[10px] text-bamboo hover:underline cursor-pointer"
            >
              {showPairBox ? "收起" : "展开配对"}
            </button>
          )}
        </div>

        {(showPairBox || peers.length === 0) && (
          <div className="space-y-2 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={busy !== ""}
                onClick={() => void doGenerateCode()}
                className="px-2.5 h-7 rounded-lg border border-bamboo/45 text-[11px] text-bamboo hover:bg-bamboo-mist/60 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {busy === "gen" ? "生成中…" : "生成 6 位配对码"}
              </button>
              {generatedCode ? (
                <div className="flex items-center gap-1.5">
                  <code className="px-2 py-0.5 rounded bg-paper border border-bamboo/35 text-[14px] font-mono font-bold tracking-[0.2em] text-bamboo select-all">
                    {generatedCode.slice(0, 3)} {generatedCode.slice(3)}
                  </code>
                  <span className="text-[10px] text-ink-ghost tabular-nums">{codeCountdown}s</span>
                </div>
              ) : (
                <span className="text-[10px] text-ink-ghost">在一台设备点生成，另一台输入</span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void doPairWithCode();
                }}
                placeholder="输入另一台设备的 6 位码"
                className="flex-1 min-w-0 h-7 px-2 rounded-lg border border-paper-deep/45 bg-paper/70 text-[11px] font-mono tracking-widest text-ink-soft outline-none focus:border-bamboo"
              />
              <button
                type="button"
                disabled={busy !== "" || inputCode.length !== 6}
                onClick={() => void doPairWithCode()}
                className="px-3 h-7 rounded-lg bg-bamboo text-cloud text-[11px] hover:opacity-90 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                {busy === "pair" ? "配对中…" : "配对"}
              </button>
            </div>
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
        {busy === "trigger" ? tr("sync.syncing", "正在同步…") : tr("sync.syncNow", "立即同步")}
      </button>

      {/* 去抖项仅桌面展示以保持移动端精简；诊断日志与诊断报告两端都保留，
          排障时用户需要在 App 内直接查看日志或复制报告。 */}
      {!capabilities.mobile && (
        <div className="space-y-2">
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

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-ink-faint shrink-0">
                {tr("sync.fallbackPoll", "低频兜底同步")}
              </span>
              <div className="flex items-center gap-1">
                {[
                  { secs: 0, label: tr("sync.fallbackOff", "关闭（推荐）") },
                  { secs: 300, label: tr("sync.fallbackFiveMin", "每 5 分钟") },
                ].map((opt) => {
                  const activeOpt =
                    opt.secs === 0
                      ? (settings?.fallbackPollSecs ?? 0) === 0
                      : (settings?.fallbackPollSecs ?? 0) > 0;
                  return (
                    <button
                      key={opt.secs}
                      type="button"
                      onClick={() => void changeFallbackPoll(opt.secs)}
                      className={`px-2 h-6 rounded-md text-[10px] transition-colors cursor-pointer whitespace-nowrap ${
                        activeOpt
                          ? "bg-bamboo text-cloud"
                          : "border border-paper-deep/45 text-ink-soft hover:border-bamboo/50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="text-[10px] leading-relaxed text-ink-ghost">
              {tr(
                "sync.fallbackHint",
                "默认纯事件驱动（编辑即推、切回前台/WiFi 重连补同步，省电且静默）；仅单向防火墙阻断推送时开启 5 分钟兜底。",
              )}
            </p>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={toggleLogs}
        className="text-[10px] text-ink-faint hover:text-bamboo cursor-pointer"
      >
        {showLogs ? tr("sync.hideLogs", "收起诊断日志") : tr("sync.showLogs", "查看诊断日志")}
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
