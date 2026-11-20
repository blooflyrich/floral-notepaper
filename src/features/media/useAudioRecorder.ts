import { useCallback, useEffect, useRef, useState } from "react";
import { pickRecordingFormat } from "./audio";

export interface RecordedAudio {
  bytes: Uint8Array;
  extension: string;
}

export interface AudioRecorderState {
  isRecording: boolean;
  error: string | null;
  /** 开始录音。失败时设置 error 并返回 false（不抛异常，方便调用方直接 toast）。 */
  start: () => Promise<boolean>;
  /** 停止并返回录音字节；返回 null 表示没有有效录音。 */
  stop: () => Promise<RecordedAudio | null>;
  /** 放弃当前录音并释放麦克风。 */
  cancel: () => void;
}

/**
 * 应用内录音：MediaRecorder + getUserMedia。
 *
 * Android WebView 需要 RECORD_AUDIO 运行时权限且 WebChromeClient 要放行
 * onPermissionRequest；不支持或用户拒绝时给出明确中文错误，让用户可以
 * 退回「插入录音文件」，绝不静默失败。
 */
export function useAudioRecorder(): AudioRecorderState {
  const [isRecording, setIsRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const formatRef = useRef<{ mimeType: string; extension: string } | null>(null);

  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    formatRef.current = null;
    setIsRecording(false);
  }, []);

  useEffect(() => () => release(), [release]);

  const start = useCallback(async (): Promise<boolean> => {
    setError(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("当前环境不支持应用内录音（缺少录音接口），请改用「插入录音文件」");
      return false;
    }
    const format = pickRecordingFormat();
    if (!format) {
      setError("当前环境不支持应用内录音，请改用「插入录音文件」");
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = format.mimeType
        ? new MediaRecorder(stream, { mimeType: format.mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      formatRef.current = format;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.start();
      setIsRecording(true);
      return true;
    } catch (err) {
      release();
      const detail = err instanceof Error ? err.message : String(err ?? "");
      setError(`无法开始录音：${detail}。请检查麦克风权限，或改用「插入录音文件」`);
      return false;
    }
  }, [release]);

  const stop = useCallback((): Promise<RecordedAudio | null> => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      release();
      return Promise.resolve(null);
    }
    const extension = formatRef.current?.extension ?? "webm";
    return new Promise((resolve) => {
      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, {
          type: formatRef.current?.mimeType || "audio/webm",
        });
        release();
        if (blob.size === 0) {
          setError("录音为空，请重试或改用「插入录音文件」");
          resolve(null);
          return;
        }
        try {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          resolve({ bytes, extension });
        } catch (err) {
          setError(`读取录音失败：${err instanceof Error ? err.message : String(err)}`);
          resolve(null);
        }
      };
      recorder.stop();
    });
  }, [release]);

  return { isRecording, error, start, stop, cancel: release };
}
