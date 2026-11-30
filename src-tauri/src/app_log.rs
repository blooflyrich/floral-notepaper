//! 全局应用日志：记录启动信息、关键错误、崩溃堆栈与诊断事件，供「生成诊断报告」导出。
//! 纯标准库 + chrono：
//! - 内存环形缓冲保留最近 300 条（用于当次会话实时读取）；
//! - 持久化落盘到 `data_dir/app.log`（超过 256 KB 自动轮转到 `app.log.prev`）；
//! - 安装全局 Rust panic hook，崩溃前同步落盘到 `data_dir/crash.log`；
//! - 诊断报告自动合并 `crash.log` + Android 原生 `native-diag.log` + 历史 `app.log` 尾部，
//!   即使 App 刚刚崩溃重启，也能看到崩溃前发生了什么。

use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, Once};

const CAPACITY: usize = 300;
const MAX_LOG_FILE_BYTES: u64 = 256 * 1024;
const REPORT_TAIL_BYTES: usize = 10 * 1024;

#[derive(Debug, Clone)]
pub struct LogEntry {
    pub at: String,
    pub level: String,
    pub message: String,
}

static ENTRIES: Mutex<VecDeque<LogEntry>> = Mutex::new(VecDeque::new());
static LOG_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);
static FILE_WRITE_LOCK: Mutex<()> = Mutex::new(());
static PANIC_HOOK_ONCE: Once = Once::new();

fn now_str() -> String {
    chrono::Local::now()
        .format("%Y-%m-%d %H:%M:%S%.3f")
        .to_string()
}

/// 初始化持久化日志目录（在应用 setup 获得数据目录后第一时间调用）。
pub fn init_file_logging(data_dir: PathBuf) {
    let _ = fs::create_dir_all(&data_dir);
    if let Ok(mut guard) = LOG_DIR.lock() {
        *guard = Some(data_dir.clone());
    }
    // 将初始化前已经写入内存的早期日志补写到磁盘，并打一条会话启动分隔线。
    let early = all();
    let mut header = format!(
        "\n--- session start [{}] v{} ({}/{}) ---\n",
        now_str(),
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    for e in early {
        header.push_str(&format!("[{}] [{}] {}\n", e.at, e.level, e.message));
    }
    append_to_file(&data_dir, "app.log", &header, true);
}

/// 安装全局 Rust panic hook：发生未捕获 panic 时立刻同步落盘到 `crash.log` 与 `app.log`。
pub fn install_panic_hook() {
    PANIC_HOOK_ONCE.call_once(|| {
        let prev = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let thread = std::thread::current();
            let thread_name = thread.name().unwrap_or("unnamed");
            let location = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .unwrap_or_else(|| "unknown".to_string());
            let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = info.payload().downcast_ref::<String>() {
                s.clone()
            } else {
                "non-string panic payload".to_string()
            };
            let record = format!(
                "[{}] [RUST-PANIC] thread={} at={} msg={}\n",
                now_str(),
                thread_name,
                location,
                payload
            );
            eprintln!("{record}");
            if let Ok(guard) = LOG_DIR.lock() {
                if let Some(dir) = guard.as_ref() {
                    append_to_file(dir, "crash.log", &record, true);
                    append_to_file(dir, "app.log", &record, true);
                }
            }
            prev(info);
        }));
    });
}

fn append_to_file(dir: &Path, filename: &str, content: &str, rotate: bool) {
    let _guard = match FILE_WRITE_LOCK.lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    let path = dir.join(filename);
    if rotate {
        if let Ok(meta) = fs::metadata(&path) {
            if meta.len() >= MAX_LOG_FILE_BYTES {
                let prev = dir.join(format!("{filename}.prev"));
                let _ = fs::remove_file(&prev);
                let _ = fs::rename(&path, &prev);
            }
        }
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = file.write_all(content.as_bytes());
        let _ = file.flush();
    }
}

fn read_tail(path: &Path, max_bytes: usize) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let slice = if bytes.len() > max_bytes {
        let mut start = bytes.len() - max_bytes;
        // 对齐到 UTF-8 字符边界或下一行，避免截断中文乱码
        while start < bytes.len() && (bytes[start] & 0xC0) == 0x80 {
            start += 1;
        }
        if let Some(nl) = bytes[start..].iter().position(|&b| b == b'\n') {
            &bytes[start + nl + 1..]
        } else {
            &bytes[start..]
        }
    } else {
        &bytes[..]
    };
    let text = String::from_utf8_lossy(slice).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

/// 记录一条日志。level 建议 error/warn/info。
pub fn log(level: &str, message: impl AsRef<str>) {
    let message = message.as_ref();
    let at = now_str();
    let line = format!("[{at}] [{level}] {message}\n");
    let entry = LogEntry {
        at,
        level: level.to_string(),
        message: message.to_string(),
    };
    if let Ok(mut q) = ENTRIES.lock() {
        if q.len() >= CAPACITY {
            q.pop_front();
        }
        q.push_back(entry);
    }
    if let Ok(guard) = LOG_DIR.lock() {
        if let Some(dir) = guard.as_ref() {
            append_to_file(dir, "app.log", &line, true);
        }
    }
    eprintln!("[app-log][{}] {}", level, message);
}

pub fn error(message: impl AsRef<str>) {
    log("error", message);
}

pub fn info(message: impl AsRef<str>) {
    log("info", message);
}

/// 返回全部内存日志（按时间从旧到新）。
pub fn all() -> Vec<LogEntry> {
    ENTRIES
        .lock()
        .map(|q| q.iter().cloned().collect())
        .unwrap_or_default()
}

/// 生成纯文本诊断报告：系统信息 + 崩溃记录 + 原生层日志 + 持久化历史日志 + 当次应用日志。
pub fn report(extra: &str) -> String {
    let mut out = String::new();
    out.push_str("===== 素记 诊断报告 =====\n");
    out.push_str(&format!("生成时间: {}\n", now_str()));
    out.push_str(&format!("应用版本: {}\n", env!("CARGO_PKG_VERSION")));
    out.push_str(&format!(
        "平台/架构: {} / {}\n",
        std::env::consts::OS,
        std::env::consts::ARCH
    ));
    out.push('\n');
    out.push_str(extra);
    out.push('\n');

    let log_dir = LOG_DIR.lock().ok().and_then(|g| g.clone());
    if let Some(dir) = log_dir {
        let read_either = |name: &str| -> Option<String> {
            let mut parts = Vec::new();
            if let Some(a) = read_tail(&dir.join(name), REPORT_TAIL_BYTES) {
                parts.push(a);
            }
            if let Some(b) = read_tail(&dir.join("files").join(name), REPORT_TAIL_BYTES) {
                parts.push(b);
            }
            if parts.is_empty() {
                None
            } else {
                Some(parts.join("\n"))
            }
        };
        if let Some(crash) = read_either("crash.log") {
            out.push_str("===== 崩溃记录 (crash.log) =====\n");
            out.push_str(&crash);
            out.push_str("\n\n");
        }
        if let Some(native) = read_either("native-diag.log") {
            out.push_str("===== 原生层运行日志 (native-diag.log) =====\n");
            out.push_str(&native);
            out.push_str("\n\n");
        }
        if let Some(history) = read_tail(&dir.join("app.log"), REPORT_TAIL_BYTES) {
            out.push_str("===== 持久化历史日志 (app.log 最近记录) =====\n");
            out.push_str(&history);
            out.push_str("\n\n");
        }
    }

    let entries = all();
    out.push_str(&format!("===== 本次会话内存日志 ({} 条) =====\n", entries.len()));
    for e in entries {
        out.push_str(&format!("[{}] [{}] {}\n", e.at, e.level, e.message));
    }
    out
}
