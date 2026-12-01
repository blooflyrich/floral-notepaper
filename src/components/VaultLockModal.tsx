import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { hashVaultPin, isValidVaultPin, verifyVaultPin } from "../features/vault/vaultPin";
import {
  isNativeBiometricAvailable,
  requestNativeBiometricAuth,
  triggerNativeHaptic,
} from "../features/platform/floatingBubble";

export type VaultModalMode = "unlock" | "setup" | "change";

interface VaultLockModalProps {
  mode: VaultModalMode;
  storedPinHash?: string;
  isMobile: boolean;
  /** 若用户在未设 PIN 时直接点「移入暗匣」，顶部可给出上下文说明 */
  contextHint?: string | null;
  onUnlockSuccess: () => void;
  onSavePinHash: (nextHash: string) => void;
  onClose: () => void;
}

type SetupStage = "verify-old" | "enter-new" | "confirm-new";

const KEYPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"] as const;

export function VaultLockModal({
  mode,
  storedPinHash,
  isMobile,
  contextHint,
  onUnlockSuccess,
  onSavePinHash,
  onClose,
}: VaultLockModalProps) {
  const biometricReady = isMobile && isNativeBiometricAvailable();
  const [stage, setStage] = useState<SetupStage>(() =>
    mode === "change" && storedPinHash ? "verify-old" : "enter-new",
  );
  const [digits, setDigits] = useState("");
  const [firstPin, setFirstPin] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleBiometric = useCallback(async () => {
    if (!biometricReady || busy) return;
    setBusy(true);
    setErrorMsg(null);
    const res = await requestNativeBiometricAuth("开启素记暗匣", "验证指纹或面容以查看私密笔记");
    setBusy(false);
    if (res.ok) {
      triggerNativeHaptic("confirm");
      onUnlockSuccess();
    } else if (res.reason && res.reason !== "fallback_pin" && res.reason !== "unavailable") {
      setErrorMsg("可继续输入 PIN 码解锁");
    }
  }, [biometricReady, busy, onUnlockSuccess]);

  const submitPin = useCallback(
    async (pinValue: string) => {
      if (busy) return;
      if (!isValidVaultPin(pinValue)) {
        setErrorMsg("请输入 4–6 位数字 PIN 码");
        return;
      }
      setBusy(true);
      setErrorMsg(null);
      try {
        if (mode === "unlock") {
          const ok = await verifyVaultPin(pinValue, storedPinHash);
          if (ok) {
            triggerNativeHaptic("confirm");
            onUnlockSuccess();
          } else {
            triggerNativeHaptic("light");
            setDigits("");
            setErrorMsg("PIN 码不正确，请重试");
          }
          return;
        }

        if (stage === "verify-old") {
          const ok = await verifyVaultPin(pinValue, storedPinHash);
          if (ok) {
            setDigits("");
            setStage("enter-new");
          } else {
            triggerNativeHaptic("light");
            setDigits("");
            setErrorMsg("原 PIN 码不正确");
          }
          return;
        }

        if (stage === "enter-new") {
          setFirstPin(pinValue);
          setDigits("");
          setStage("confirm-new");
          return;
        }

        if (stage === "confirm-new") {
          if (pinValue !== firstPin) {
            triggerNativeHaptic("light");
            setDigits("");
            setFirstPin("");
            setStage("enter-new");
            setErrorMsg("两次输入的 PIN 码不一致，请重新设置");
            return;
          }
          const hashed = await hashVaultPin(pinValue);
          onSavePinHash(hashed);
          triggerNativeHaptic("confirm");
          onUnlockSuccess();
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, firstPin, mode, onSavePinHash, onUnlockSuccess, stage, storedPinHash],
  );

  const appendDigit = useCallback(
    (digit: string) => {
      if (busy) return;
      setErrorMsg(null);
      setDigits((prev) => {
        if (prev.length >= 6) return prev;
        return prev + digit;
      });
    },
    [busy],
  );

  const deleteDigit = useCallback(() => {
    if (busy) return;
    setErrorMsg(null);
    setDigits((prev) => prev.slice(0, -1));
  }, [busy]);

  // 桌面端键盘直接输入数字 / Backspace / Enter / Escape
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        deleteDigit();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        if (digits.length >= 4) {
          void submitPin(digits);
        }
        return;
      }
      if (/^\d$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        appendDigit(event.key);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [appendDigit, deleteDigit, digits, onClose, submitPin]);

  const titleText =
    mode === "unlock"
      ? "开启素记暗匣"
      : stage === "verify-old"
        ? "验证原 PIN 码"
        : stage === "confirm-new"
          ? "再次确认新 PIN 码"
          : mode === "change"
            ? "设置新暗匣 PIN 码"
            : "首次设置暗匣 PIN 码";

  const subtitleText =
    contextHint && mode === "setup" && stage === "enter-new"
      ? contextHint
      : mode === "unlock"
        ? biometricReady
          ? "输入 4–6 位 PIN 码，或点击下方使用指纹 / 面容"
          : "请输入 4–6 位暗匣独立 PIN 码"
        : stage === "verify-old"
          ? "请先输入当前使用的暗匣 PIN 码"
          : stage === "confirm-new"
            ? "请再次输入刚才设置的 PIN 码以确认"
            : biometricReady
              ? "设置 4–6 位兜底 PIN 码后，日常支持指纹 / 面容一键开启"
              : "设置 4–6 位数字 PIN 码（仅保存在本机，用于解锁私密暗匣）";

  return createPortal(
    <div
      className="fixed inset-0 z-[9996] flex items-center justify-center p-4 bg-ink/35 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="floral-glass-pill w-full max-w-[330px] rounded-[24px] p-5 flex flex-col items-center gap-4 border border-paper-deep/50"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 东方竹青双框「匣」印锁 */}
        <div className="w-12 h-12 rounded-2xl bg-bamboo-mist/90 border border-bamboo/30 flex items-center justify-center text-bamboo shadow-xs">
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="4" y="11" width="16" height="10" rx="2.5" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            <circle cx="12" cy="16" r="1.2" fill="currentColor" stroke="none" />
          </svg>
        </div>

        <div className="text-center space-y-1">
          <h3 className="text-[15.5px] font-display font-semibold text-ink">{titleText}</h3>
          <p className="text-[11.5px] text-ink-faint leading-relaxed px-2">{subtitleText}</p>
        </div>

        {/* 6 位密码圆点指示器（支持 4–6 位） */}
        <div className="flex items-center justify-center gap-3 py-1" aria-label="PIN 位数指示">
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const filled = idx < digits.length;
            const optional = idx >= 4;
            return (
              <span
                key={idx}
                className={`rounded-full transition-all duration-150 ${
                  filled
                    ? "w-3 h-3 bg-bamboo scale-110"
                    : optional
                      ? "w-2.5 h-2.5 border border-dashed border-paper-deep/80 bg-transparent"
                      : "w-3 h-3 border border-bamboo/45 bg-paper/70"
                }`}
              />
            );
          })}
        </div>

        {errorMsg ? (
          <p className="text-[11.5px] text-red-500 font-body text-center -mt-1">{errorMsg}</p>
        ) : (
          <p className="text-[10.5px] text-ink-ghost font-body text-center -mt-1">
            {digits.length >= 4 ? `已输入 ${digits.length} 位，点击确认即可` : "支持 4 至 6 位数字"}
          </p>
        )}

        {/* 触感数字键盘 */}
        <div className="grid grid-cols-3 gap-2.5 w-full max-w-[244px]">
          {KEYPAD_KEYS.map((key, idx) => {
            if (key === "") {
              return biometricReady && mode === "unlock" ? (
                <button
                  key={idx}
                  type="button"
                  onClick={() => void handleBiometric()}
                  disabled={busy}
                  title="指纹 / 面容解锁"
                  className="h-12 rounded-2xl bg-bamboo-mist/75 text-bamboo flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 11c0 3.5-.7 6.3-2 8.5" />
                    <path d="M15.5 11.5c0 2.8-.4 5.2-1.3 7.5" />
                    <path d="M8.5 11.5c0 2-.3 3.9-1 5.6" />
                    <path d="M5.5 11a6.5 6.5 0 0 1 13 0c0 1.4-.1 2.7-.4 4" />
                    <path d="M9 5.5A7.5 7.5 0 0 1 19.5 11" />
                    <path d="M4.5 11a7.5 7.5 0 0 1 2-5.1" />
                  </svg>
                </button>
              ) : (
                <div key={idx} />
              );
            }
            if (key === "del") {
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={deleteDigit}
                  disabled={digits.length === 0 || busy}
                  aria-label="删除一位"
                  className="h-12 rounded-2xl bg-paper-warm/70 hover:bg-paper-deep/45 text-ink-soft flex items-center justify-center active:scale-95 transition-all cursor-pointer disabled:opacity-35"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M21 6H8l-6 6 6 6h13a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1z" />
                    <path d="m17 9-6 6M11 9l6 6" />
                  </svg>
                </button>
              );
            }
            return (
              <button
                key={idx}
                type="button"
                onClick={() => appendDigit(key)}
                disabled={busy}
                className="h-12 rounded-2xl bg-cloud/85 hover:bg-bamboo-mist/60 border border-paper-deep/45 text-[18px] font-mono font-medium text-ink flex items-center justify-center active:scale-95 transition-all cursor-pointer"
              >
                {key}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 w-full pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-9 rounded-xl border border-paper-deep/55 text-[12.5px] text-ink-faint hover:text-ink transition-colors cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={digits.length < 4 || busy}
            onClick={() => void submitPin(digits)}
            className="flex-1 h-9 rounded-xl bg-bamboo text-cloud text-[12.5px] font-medium hover:bg-bamboo-light transition-colors cursor-pointer disabled:opacity-40"
          >
            {mode === "unlock" ? "确认解锁" : stage === "enter-new" ? "下一步" : "确认"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
