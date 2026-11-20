//! 本地诊断日志（需求 2.5：同步状态与错误信息落盘，便于联调排错）。
//!
//! 纯本地文件，不上传、不遥测。内存保留最近 N 条供 UI 读取。

use std::{
    collections::VecDeque,
    fs,
    io::Write,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use chrono::Local;

use crate::sync::model::SyncPhase;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiagEntry {
    pub at: String,
    pub phase: String,
    pub level: String,
    pub message: String,
}

/// 同步诊断日志。line 级追加写，内存环形缓冲保留最近 200 条。
#[derive(Clone)]
pub struct DiagLog {
    file: Option<PathBuf>,
    entries: Arc<Mutex<VecDeque<DiagEntry>>>,
    /// 文件追加写必须串行：后台同步、被动会话、去抖触发会并发调用 log()。
    /// 原先只锁内存队列、文件各自 open+writeln!，实测 Windows 上出现两行
    /// 内容交织（时间戳插进另一行中间），诊断日志因此不可信。
    write_lock: Arc<Mutex<()>>,
    capacity: usize,
}

impl DiagLog {
    pub fn new(file: Option<PathBuf>) -> Self {
        Self {
            file,
            entries: Arc::new(Mutex::new(VecDeque::with_capacity(200))),
            write_lock: Arc::new(Mutex::new(())),
            capacity: 200,
        }
    }

    pub fn log(&self, phase: SyncPhase, level: &str, message: impl Into<String>) {
        let entry = DiagEntry {
            at: Local::now().format("%Y-%m-%d %H:%M:%S%.3f").to_string(),
            phase: format!("{phase:?}"),
            level: level.to_string(),
            message: message.into(),
        };
        {
            let mut list = self.entries.lock().expect("diag lock poisoned");
            list.push_back(entry.clone());
            while list.len() > self.capacity {
                list.pop_front();
            }
        }
        if let Some(path) = &self.file {
            // 先拼好完整一行，再在写锁内一次性 write_all，避免格式化片段
            // 被另一个线程的写入切开。
            let line = format!(
                "{} [{}/{}] {}\n",
                entry.at, entry.phase, entry.level, entry.message
            );
            let _guard = self.write_lock.lock().expect("diag write lock poisoned");
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = f.write_all(line.as_bytes());
            }
        }
    }

    pub fn recent(&self, n: usize) -> Vec<DiagEntry> {
        let list = self.entries.lock().expect("diag lock poisoned");
        list.iter().rev().take(n).cloned().collect()
    }

    pub fn clear(&self) {
        let mut list = self.entries.lock().expect("diag lock poisoned");
        list.clear();
        if let Some(path) = &self.file {
            let _guard = self.write_lock.lock().expect("diag write lock poisoned");
            let _ = fs::write(path, "");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diag_keeps_recent_entries_in_memory() {
        let log = DiagLog::new(None);
        log.log(SyncPhase::SelfHeal, "info", "修复 1 处");
        log.log(SyncPhase::Exchange, "warn", "状态表分叉");
        let recent = log.recent(10);
        assert_eq!(recent.len(), 2);
        assert_eq!(recent[0].phase, "Exchange"); // 最近的在前
        assert_eq!(recent[1].message, "修复 1 处");
    }

    #[test]
    fn diag_writes_to_file_when_configured() {
        let path = std::env::temp_dir().join(format!(
            "floral-diag-{}-{}.log",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let log = DiagLog::new(Some(path.clone()));
        log.log(SyncPhase::Commit, "info", "写入 3 篇笔记");
        let content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("写入 3 篇笔记"));
        let _ = fs::remove_file(path);
    }

    /// 回归：后台同步 / 被动会话 / 去抖触发会并发写日志。
    /// 修复前两行会交织成 `... [SelfHeal/info] 2026-...本机状态健康 ...`，
    /// 导致真机排障日志不可读。
    #[test]
    fn diag_concurrent_writes_keep_every_line_intact() {
        let path = std::env::temp_dir().join(format!(
            "floral-diag-concurrent-{}-{}.log",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let log = DiagLog::new(Some(path.clone()));
        let threads: Vec<_> = (0..8)
            .map(|i| {
                let log = log.clone();
                std::thread::spawn(move || {
                    for n in 0..50 {
                        log.log(SyncPhase::Connect, "info", format!("thread-{i}-line-{n}"));
                    }
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        let content = fs::read_to_string(&path).unwrap();
        let lines: Vec<&str> = content.lines().collect();
        assert_eq!(lines.len(), 400, "应完整写入 400 行");
        for line in &lines {
            assert!(
                line.matches('[').count() == 1
                    && line.contains(" [Connect/info] thread-")
                    && line.matches("thread-").count() == 1,
                "日志行发生交织: {line}"
            );
        }
        let _ = fs::remove_file(path);
    }
}
