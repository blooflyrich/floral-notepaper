//! 全局应用日志：记录启动信息、关键错误与诊断事件，供「生成诊断报告」导出。
//! 纯标准库 + chrono，环形缓冲保留最近若干条，同时输出到 stderr（便于 adb logcat）。

use std::collections::VecDeque;
use std::sync::Mutex;

const CAPACITY: usize = 300;

#[derive(Debug, Clone)]
pub struct LogEntry {
    pub at: String,
    pub level: String,
    pub message: String,
}

static ENTRIES: Mutex<VecDeque<LogEntry>> = Mutex::new(VecDeque::new());

fn now_str() -> String {
    chrono::Local::now()
        .format("%Y-%m-%d %H:%M:%S%.3f")
        .to_string()
}

/// 记录一条日志。level 建议 error/warn/info。
pub fn log(level: &str, message: impl AsRef<str>) {
    let message = message.as_ref();
    let entry = LogEntry {
        at: now_str(),
        level: level.to_string(),
        message: message.to_string(),
    };
    if let Ok(mut q) = ENTRIES.lock() {
        if q.len() >= CAPACITY {
            q.pop_front();
        }
        q.push_back(entry);
    }
    eprintln!("[app-log][{}] {}", level, message);
}

pub fn error(message: impl AsRef<str>) {
    log("error", message);
}

pub fn info(message: impl AsRef<str>) {
    log("info", message);
}

/// 返回全部日志（按时间从旧到新）。
pub fn all() -> Vec<LogEntry> {
    ENTRIES
        .lock()
        .map(|q| q.iter().cloned().collect())
        .unwrap_or_default()
}

/// 生成纯文本诊断报告：系统信息 + 应用日志。
/// 传入的 extra 由调用方补充（数据目录、同步状态、同步日志等）。
pub fn report(extra: &str) -> String {
    let mut out = String::new();
    out.push_str("===== 花笺 诊断报告 =====\n");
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
    let entries = all();
    out.push_str(&format!("===== 应用日志 ({} 条) =====\n", entries.len()));
    for e in entries {
        out.push_str(&format!("[{}] [{}] {}\n", e.at, e.level, e.message));
    }
    out
}
