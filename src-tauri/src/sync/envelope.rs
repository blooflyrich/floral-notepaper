//! 同步协议信封（编排层拥有语义解释，传输层只搬这些序列化后的字节）。
//!
//! 帧格式：4 字节大端长度前缀 + JSON 载荷。长度上限防止畸形帧耗尽内存。
//! 加密由传输层 SecureChannel 负责，本层的 encode/decode 只处理明文帧。

use serde::{Deserialize, Serialize};

use crate::data::model::SyncState;
use crate::sync::error::SyncError;

/// 单帧最大 32MB（容纳较大图片附件；超过则拒绝，避免内存攻击）。
pub const MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;

/// 一条笔记的传输负载（正文 + 其状态元数据）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotePayload {
    pub doc_id: String,
    pub content: String,
    pub rev: u64,
    pub content_hash: String,
    pub base_hash: String,
    pub device_id: String,
    pub updated_at: i64,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub deleted_clock: Option<u64>,
}

/// 同步会话中的一条消息。tag=kind 便于诊断日志阅读。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Envelope {
    /// 握手：声明本机设备 ID。
    Hello { device_id: String },
    /// 交换状态表（不透明 JSON 字符串，由数据层解释）。
    StateExchange { state_json: String },
    /// 请求指定 doc_id 的正文。
    Want { doc_ids: Vec<String> },
    /// 笔记正文负载（回应 Want，或主动推送）。
    Notes { notes: Vec<NotePayload> },
    /// 请求指定附件的 content_hash。
    WantAttachments { hashes: Vec<String> },
    /// 附件负载（content_hash + base64 字节）。
    Attachments { items: Vec<AttachmentWire> },
    /// 写保护二次确认：附本轮开始时的对端状态指纹。
    /// 对端若发现自身状态指纹已变，必须回 Abort。
    Verify { round_id: String, expected_remote_fingerprint: u64 },
    /// 写保护确认通过，附对端此刻的状态指纹与状态表，供发起方二次复核。
    VerifyAck {
        round_id: String,
        current_fingerprint: u64,
        state_json: String,
    },
    /// 本轮放弃写入（写保护触发 / 错误），带原因。
    Abort { reason: String },
    /// 本轮提交完成。
    CommitDone,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentWire {
    pub hash: String,
    pub ext: String,
    /// base64 编码的文件字节。
    pub bytes_b64: String,
}

/// 把状态表打包成 StateExchange 信封。
pub fn state_envelope(state: &SyncState) -> Result<Envelope, SyncError> {
    Ok(Envelope::StateExchange {
        state_json: serde_json::to_string(state)?,
    })
}

/// 从 StateExchange 信封解出状态表。
pub fn state_from_envelope(env: &Envelope) -> Result<SyncState, SyncError> {
    match env {
        Envelope::StateExchange { state_json } => Ok(serde_json::from_str(state_json)?),
        _ => Err(SyncError::new("protocol", "期望 StateExchange 信封")),
    }
}

/// 编码为带长度前缀的帧。
pub fn encode(env: &Envelope) -> Result<Vec<u8>, SyncError> {
    let payload = serde_json::to_vec(env)?;
    if payload.len() > MAX_FRAME_BYTES {
        return Err(SyncError::new("frame_too_large", "消息超过 32MB 上限"));
    }
    let len = payload.len() as u32;
    let mut frame = Vec::with_capacity(4 + payload.len());
    frame.extend_from_slice(&len.to_be_bytes());
    frame.extend_from_slice(&payload);
    Ok(frame)
}

/// 从帧解码。长度不符或非法 JSON 都返回错误。
pub fn decode(frame: &[u8]) -> Result<Envelope, SyncError> {
    if frame.len() < 4 {
        return Err(SyncError::new("frame", "帧长度前缀缺失"));
    }
    let len = u32::from_be_bytes([frame[0], frame[1], frame[2], frame[3]]) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(SyncError::new("frame_too_large", "帧声明长度超过 32MB 上限"));
    }
    if frame.len() != 4 + len {
        return Err(SyncError::new("frame", "帧长度与实际载荷不符"));
    }
    Ok(serde_json::from_slice(&frame[4..])?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_decode_round_trip() {
        let env = Envelope::Want {
            doc_ids: vec!["n1".into(), "n2".into()],
        };
        let frame = encode(&env).unwrap();
        assert_eq!(decode(&frame).unwrap(), env);
    }

    #[test]
    fn state_envelope_carries_full_state() {
        let mut state = SyncState::new("dev-a".into());
        state.watermarks.insert("dev-a".into(), 3);
        let env = state_envelope(&state).unwrap();
        let decoded = decode(&encode(&env).unwrap()).unwrap();
        assert_eq!(state_from_envelope(&decoded).unwrap(), state);
    }

    #[test]
    fn decode_rejects_malformed_frames() {
        assert!(decode(&[1, 2]).is_err(), "过短帧必须拒绝");
        let mut frame = encode(&Envelope::CommitDone).unwrap();
        frame[3] ^= 0xff; // 破坏长度
        assert!(decode(&frame).is_err(), "长度不符必须拒绝");
    }
}
