//! 媒体附件同步的纯逻辑：清单比较、base64 编解码、分帧规划。
//!
//! 这里刻意不碰磁盘与网络，方便单测覆盖协议细节；真正的收发编排在
//! `engine::SyncEngine::exchange_attachments`，读写落盘在 `SyncDataStore`。
//!
//! 设计要点：正文只引用相对路径（`images/...` / `audio/...`），字节由对端补齐，
//! 因此清单按「路径」而不是按哈希比较——同一个文件放在两个路径下必须各传一次。

use base64::{engine::general_purpose::STANDARD, Engine as _};

use crate::data::model::{AttachmentMeta, ATTACHMENT_FRAME_BUDGET};
use crate::sync::envelope::AttachmentWire;

/// 单个附件允许的最大原始字节数。base64 膨胀 4/3 后仍须低于 32MB 帧上限，
/// 留出 JSON 键名与路径的余量；超过的文件跳过并在诊断日志告警，而不是撑爆内存。
pub const MAX_SINGLE_ATTACHMENT_BYTES: u64 = 20 * 1024 * 1024;

/// base64 字符串在单帧里的累计预算（4MB 原始字节 → 约 5.3MB 编码后）。
pub fn default_frame_budget() -> usize {
    (ATTACHMENT_FRAME_BUDGET as usize / 3) * 4
}

/// 把本地文件包装成线上格式。
pub fn wire_from_meta(meta: &AttachmentMeta, bytes: &[u8]) -> AttachmentWire {
    AttachmentWire {
        path: meta.path.clone(),
        hash: meta.hash.clone(),
        size: meta.size,
        ext: meta.ext.clone(),
        bytes_b64: STANDARD.encode(bytes),
    }
}

/// 解开线上格式，返回元数据与原始字节。此处只做解码，落盘前还会由
/// `SyncDataStore::write_attachment` 再校验 SHA-256 / 字节数 / 路径白名单。
pub fn decode_wire(wire: &AttachmentWire) -> Result<(AttachmentMeta, Vec<u8>), String> {
    let bytes = STANDARD
        .decode(wire.bytes_b64.as_bytes())
        .map_err(|e| format!("附件 {} base64 解码失败: {e}", wire.path))?;
    Ok((wire.meta(), bytes))
}

/// 把待发送的附件切成若干帧。单个超预算的文件独占一帧；
/// 空输入也返回一帧空负载，用来维持双端「必须有 AttachmentData 帧」的收发顺序。
pub fn plan_frames(items: Vec<AttachmentWire>, max_encoded_bytes: usize) -> Vec<Vec<AttachmentWire>> {
    if items.is_empty() {
        return vec![Vec::new()];
    }
    let mut frames: Vec<Vec<AttachmentWire>> = Vec::new();
    let mut current: Vec<AttachmentWire> = Vec::new();
    let mut current_bytes = 0usize;
    for item in items {
        let encoded = item.bytes_b64.len();
        if !current.is_empty() && current_bytes + encoded > max_encoded_bytes {
            frames.push(std::mem::take(&mut current));
            current_bytes = 0;
        }
        current_bytes += encoded;
        current.push(item);
    }
    if !current.is_empty() {
        frames.push(current);
    }
    frames
}

/// 比较两端清单：返回 (本机需要向对端请求的路径, 同路径但哈希冲突的路径)。
///
/// 同路径不同内容**不会**被请求，也绝不会覆盖本地文件——那通常意味着
/// 两端各自生成了同名文件（或其中一端被手工改动），交给诊断日志暴露更安全。
pub fn missing_paths(
    local: &[AttachmentMeta],
    remote: &[AttachmentMeta],
) -> (Vec<String>, Vec<String>) {
    let local_hashes: std::collections::BTreeMap<&str, &str> = local
        .iter()
        .map(|m| (m.path.as_str(), m.hash.as_str()))
        .collect();
    let mut needed = Vec::new();
    let mut conflicts = Vec::new();
    for item in remote {
        match local_hashes.get(item.path.as_str()) {
            None => needed.push(item.path.clone()),
            Some(hash) if *hash != item.hash => conflicts.push(item.path.clone()),
            Some(_) => {}
        }
    }
    (needed, conflicts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(path: &str, hash: &str, size: u64) -> AttachmentMeta {
        AttachmentMeta {
            path: path.into(),
            hash: hash.into(),
            size,
            ext: "png".into(),
        }
    }

    fn wire(path: &str, bytes: &[u8]) -> AttachmentWire {
        AttachmentWire {
            path: path.into(),
            hash: "h".into(),
            size: bytes.len() as u64,
            ext: "png".into(),
            bytes_b64: STANDARD.encode(bytes),
        }
    }

    #[test]
    fn wire_round_trip_preserves_meta_and_bytes() {
        let m = meta("images/_shared/a.png", "abc", 3);
        let w = wire_from_meta(&m, b"xyz");
        let (back, bytes) = decode_wire(&w).unwrap();
        assert_eq!(back, m);
        assert_eq!(bytes, b"xyz");
    }

    #[test]
    fn decode_rejects_broken_base64() {
        let mut w = wire("images/a.png", b"x");
        w.bytes_b64 = "!!!not-base64!!!".into();
        assert!(decode_wire(&w).is_err());
    }

    #[test]
    fn plan_frames_splits_by_encoded_budget_and_always_emits_one_frame() {
        let items = vec![
            wire("images/a.png", &[0u8; 30]),
            wire("images/b.png", &[0u8; 30]),
            wire("images/c.png", &[0u8; 30]),
        ];
        let frames = plan_frames(items.clone(), 60);
        assert!(frames.len() >= 2, "预算内应分成多帧: {frames:?}");
        let flattened: Vec<_> = frames.iter().flatten().collect();
        assert_eq!(flattened.len(), 3);
        assert_eq!(flattened[0].path, "images/a.png");
        assert_eq!(flattened[2].path, "images/c.png");

        let empty = plan_frames(Vec::new(), 60);
        assert_eq!(empty.len(), 1);
        assert!(empty[0].is_empty(), "空请求也要发一个空帧维持协议顺序");
    }

    #[test]
    fn plan_frames_keeps_oversized_single_item_in_one_frame() {
        let items = vec![wire("audio/x.webm", &[0u8; 100])];
        let frames = plan_frames(items, 10);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].len(), 1);
    }

    #[test]
    fn missing_paths_requests_new_paths_and_flags_conflicts() {
        let local = vec![
            meta("images/a.png", "h1", 1),
            meta("images/b.png", "h2", 1),
        ];
        let remote = vec![
            meta("images/a.png", "h1", 1), // 一致，忽略
            meta("images/b.png", "other", 1), // 同路径不同内容，冲突
            meta("audio/c.webm", "h3", 1),  // 本机缺失，需要请求
        ];
        let (needed, conflicts) = missing_paths(&local, &remote);
        assert_eq!(needed, vec!["audio/c.webm".to_string()]);
        assert_eq!(conflicts, vec!["images/b.png".to_string()]);
    }
}
