//! 同步协议信封（编排层拥有语义解释，传输层只搬这些序列化后的字节）。
//!
//! 帧格式：4 字节大端长度前缀 + JSON 载荷。长度上限防止畸形帧耗尽内存。
//! 加密由传输层 SecureChannel 负责，本层的 encode/decode 只处理明文帧。

use serde::{Deserialize, Serialize};

use crate::data::model::{AttachmentMeta, SyncState};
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
    /// v1.2.8 笔记类型（markdown / plain）。带默认值：旧端没有该字段时
    /// 解析为空串，接收端保持本地已有类型，不会把富文本笔记降级。
    #[serde(default)]
    pub kind: String,
}

/// 同步会话中的一条消息。tag=kind 便于诊断日志阅读。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Envelope {
    /// 握手：声明本机设备 ID 与附件能力。
    ///
    /// `attachments` 带 `#[serde(default)]`：v1.2.7 及更早的端没有这个字段，
    /// 新端解析为 false 后会**整段跳过附件交换**，保持旧协议顺序不变。
    /// 这样「PC 已升级 / 手机还没升级」也不会握手失败或卡死。
    Hello {
        device_id: String,
        #[serde(default)]
        attachments: bool,
    },
    /// 交换状态表（不透明 JSON 字符串，由数据层解释）。
    StateExchange { state_json: String },
    /// 请求指定 doc_id 的正文。
    Want { doc_ids: Vec<String> },
    /// 笔记正文负载（回应 Want，或主动推送）。
    Notes { notes: Vec<NotePayload> },
    /// 附件清单交换：双端各发一次，列出本机已有的媒体相对路径与内容哈希。
    /// 放在 Notes/Want 之后、写保护之前；清单不入状态表，因此不触发写保护指纹。
    AttachmentCatalog { items: Vec<AttachmentMeta> },
    /// 请求对端补齐本机缺失的附件（按相对路径，而不是哈希：
    /// 正文引用的是路径，同哈希不同路径仍需各自补齐）。
    AttachmentRequest { paths: Vec<String> },
    /// 附件字节帧。`remaining` 表示本帧之后还有几帧，0 表示这个方向传输结束；
    /// 即使一个文件都不需要，也必须发一个空帧保持双端收发顺序确定。
    AttachmentData { items: Vec<AttachmentWire>, remaining: u32 },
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

/// 单个媒体附件在线上的形态：元数据 + base64 字节。
/// 接收端用 `hash` / `size` 校验后才允许落盘。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentWire {
    pub path: String,
    pub hash: String,
    pub size: u64,
    pub ext: String,
    pub bytes_b64: String,
}

impl AttachmentWire {
    pub fn meta(&self) -> AttachmentMeta {
        AttachmentMeta {
            path: self.path.clone(),
            hash: self.hash.clone(),
            size: self.size,
            ext: self.ext.clone(),
        }
    }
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
