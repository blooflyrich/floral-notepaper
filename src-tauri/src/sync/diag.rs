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
    capacity: usize,
}

impl DiagLog {
    pub fn new(file: Option<PathBuf>) -> Self {
        Self {
            file,
            entries: Arc::new(Mutex::new(VecDeque::with_capacity(200))),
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
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(
                    f,
                    "{} [{}/{}] {}",
                    entry.at, entry.phase, entry.level, entry.message
                );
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
}
