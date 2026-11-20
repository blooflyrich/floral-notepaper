//! 加密配对（需求 2.1）：一次性配对码派生预共享密钥（PSK），
//! ChaCha20-Poly1305 加密每条消息，并提供设备校验。
//!
//! 分层约束：本模块属于传输层。它包装原始 [Channel]，对上仍暴露 [Channel]
//! 接口（明文帧），编排层不感知加密细节。发现层找到谁、加不加密无关；
//! 认证只在连接建立后进行。
//!
//! 无账号、无服务器：配对码由用户在两端各输入一次，之后 PSK 落盘自动信任。

use async_trait::async_trait;
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    ChaCha20Poly1305, Nonce,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, path::{Path, PathBuf}};
use uuid::Uuid;

use crate::transport::{channel::Channel, error::TransportError, peer::Peer};

/// nonce 长度（ChaCha20-Poly1305 标准 96 位）。
const NONCE_LEN: usize = 12;

/// 从 6 位配对码与两端设备 ID（排序后）派生 32 字节密钥。
/// 双方输入相同配对码 + 相同 device_id 集合 → 派生出相同 PSK，无需传输密钥本身。
pub fn derive_psk(pair_code: &str, device_a: &str, device_b: &str) -> [u8; 32] {
    let mut ids = [device_a, device_b];
    ids.sort_unstable();
    let mut hasher = Sha256::new();
    hasher.update(b"floral-lan-sync-v1|");
    hasher.update(pair_code.trim().as_bytes());
    hasher.update(b"|");
    hasher.update(ids[0].as_bytes());
    hasher.update(b"|");
    hasher.update(ids[1].as_bytes());
    let digest = hasher.finalize();
    let mut key = [0u8; 32];
    key.copy_from_slice(&digest[..32]);
    key
}

/// 生成 6 位数字配对码（密码学随机，取 UUID v4 字节取模）。
pub fn generate_pair_code() -> String {
    let uuid = Uuid::new_v4();
    let bytes = uuid.as_bytes();
    let n = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) % 1_000_000;
    format!("{n:06}")
}

/// 校验配对码格式：恰好 6 位数字。
pub fn is_valid_pair_code(code: &str) -> bool {
    code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit())
}

/// 是否为本机使用的标准 UUID 设备 ID。
/// 旧版允许手填「对方设备 ID」，实测被填成 6 位配对码；用形态即可识别坏记录。
pub fn is_uuid_device_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok()
}

/// 加密一帧：nonce(12) || ciphertext。nonce 每次随机，杜绝重用。
pub fn encrypt(psk: &[u8; 32], plaintext: &[u8]) -> Result<Vec<u8>, TransportError> {
    let cipher = ChaCha20Poly1305::new_from_slice(psk)
        .map_err(|_| TransportError::new("crypto", "无效的 PSK 长度"))?;
    let uuid = Uuid::new_v4();
    let uuid_bytes = uuid.as_bytes();
    let mut nonce_bytes = [0u8; NONCE_LEN];
    nonce_bytes.copy_from_slice(&uuid_bytes[..NONCE_LEN]);
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext)
        .map_err(|_| TransportError::new("crypto", "加密失败"))?;
    let mut out = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// 解密一帧，认证失败（密钥错误/密文被篡改）时返回错误，绝不返回明文。
pub fn decrypt(psk: &[u8; 32], framed: &[u8]) -> Result<Vec<u8>, TransportError> {
    if framed.len() < NONCE_LEN + 16 {
        return Err(TransportError::new("crypto", "密文帧过短"));
    }
    let cipher = ChaCha20Poly1305::new_from_slice(psk)
        .map_err(|_| TransportError::new("crypto", "无效的 PSK 长度"))?;
    cipher
        .decrypt(Nonce::from_slice(&framed[..NONCE_LEN]), &framed[NONCE_LEN..])
        .map_err(|_| TransportError::new("auth", "设备校验失败：密钥不匹配或数据被篡改"))
}

/// 信任状态落盘结构：PSK（hex）+ 已信任设备 ID 集合。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PairingRecord {
    pub psk_hex: String,
    #[serde(default)]
    pub trusted_devices: BTreeSet<String>,
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

fn hex_decode(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        out[i] = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// 配对凭据存储：PSK 与信任设备列表持久化到应用私有目录。
#[derive(Clone)]
pub struct PairingStore {
    path: PathBuf,
}

impl PairingStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn load(&self) -> Option<PairingRecord> {
        let bytes = fs::read(&self.path).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn save(&self, record: &PairingRecord) -> Result<(), TransportError> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| TransportError::new("io", format!("创建配对目录失败: {e}")))?;
        }
        let bytes = serde_json::to_vec_pretty(record)
            .map_err(|e| TransportError::new("io", format!("序列化配对信息失败: {e}")))?;
        fs::write(&self.path, bytes)
            .map_err(|e| TransportError::new("io", format!("写入配对信息失败: {e}")))
    }

    /// 用配对码建立与新设备的配对，成功后 PSK 落盘、设备加入信任列表。
    pub fn pair(&self, pair_code: &str, local_id: &str, peer: &Peer) -> Result<[u8; 32], TransportError> {
        if !is_valid_pair_code(pair_code) {
            return Err(TransportError::new("pair_code", "配对码必须是 6 位数字"));
        }
        let psk = derive_psk(pair_code, local_id, &peer.device_id);
        let mut record = self.load().unwrap_or(PairingRecord {
            psk_hex: hex_encode(&psk),
            trusted_devices: BTreeSet::new(),
        });
        // 若已有 PSK，必须用同一配对码派生结果一致，防止误配不同网络
        let existing = hex_decode(&record.psk_hex)
            .ok_or_else(|| TransportError::new("pairing", "已存 PSK 损坏"))?;
        if existing != psk {
            return Err(TransportError::new("pairing", "配对码与已配对网络不一致"));
        }
        record.trusted_devices.insert(peer.device_id.clone());
        self.save(&record)?;
        Ok(psk)
    }

    /// 清除旧配对凭据，供「重新配对」使用。
    ///
    /// 用户可能输错过配对码、换过设备或重装过 App；旧 PSK 会让 `pair()` 以
    /// 「配对码与已配对网络不一致」拒绝新码，导致永远无法自救。显式重新配对
    /// 必须先清干净，再由两端用同一个新码各自重建。
    pub fn reset(&self) -> Result<(), TransportError> {
        if self.path.exists() {
            fs::remove_file(&self.path).map_err(|e| {
                TransportError::new("io", format!("清除旧配对信息失败: {e}"))
            })?;
        }
        Ok(())
    }

    pub fn psk(&self) -> Option<[u8; 32]> {
        hex_decode(&self.load()?.psk_hex)
    }

    /// 已信任设备 ID 列表（诊断报告用，便于一眼看出配对是否配错对象）。
    pub fn trusted_devices(&self) -> Vec<String> {
        self.load()
            .map(|r| r.trusted_devices.into_iter().collect())
            .unwrap_or_default()
    }

    /// 是否残留旧版错误配对（信任列表里混入了配对码等非 UUID 值）。
    pub fn has_legacy_invalid_trust(&self) -> bool {
        self.trusted_devices()
            .iter()
            .any(|id| !is_uuid_device_id(id))
    }

    pub fn is_trusted(&self, device_id: &str) -> bool {
        self.load()
            .map(|r| r.trusted_devices.contains(device_id))
            .unwrap_or(false)
    }
}

/// 加密通道：包装原始 Channel，send 自动加密、recv 自动解密并校验对端身份。
pub struct SecureChannel<C: Channel> {
    inner: C,
    psk: [u8; 32],
    expected_peer: String,
}

impl<C: Channel> SecureChannel<C> {
    pub fn wrap(inner: C, psk: [u8; 32], expected_peer: impl Into<String>) -> Self {
        Self {
            inner,
            psk,
            expected_peer: expected_peer.into(),
        }
    }

    /// 握手：向对端证明自己持有同一 PSK，并校验对端 device_id。
    /// 握手帧格式：明文 JSON {"deviceId": "...", "proof": hex(HMAC-like)}。
    /// 这里用"加密一段固定文本"作为持有 PSK 的证明，避免引入额外 HMAC 依赖。
    pub async fn handshake(&mut self, local_id: &str) -> Result<(), TransportError> {
        let hello = format!("FLORAL-HANDSHAKE|{local_id}");
        let framed = encrypt(&self.psk, hello.as_bytes())?;
        self.inner.send(&framed).await?;
        let reply = self.inner.recv().await?;
        let plain = decrypt(&self.psk, &reply)?;
        let text = String::from_utf8_lossy(&plain);
        let peer_id = text
            .strip_prefix("FLORAL-HANDSHAKE-ACK|")
            .ok_or_else(|| TransportError::new("auth", "对端握手响应格式错误"))?;
        if peer_id != self.expected_peer {
            return Err(TransportError::new(
                "auth",
                format!("设备身份不符：期望 {}，实际 {}", self.expected_peer, peer_id),
            ));
        }
        Ok(())
    }

    /// 作为服务端接受握手：验证对端证明，回送自己的 device_id。
    pub async fn accept_handshake(&mut self, local_id: &str) -> Result<String, TransportError> {
        let framed = self.inner.recv().await?;
        let plain = decrypt(&self.psk, &framed)?;
        let text = String::from_utf8_lossy(&plain);
        let peer_id = text
            .strip_prefix("FLORAL-HANDSHAKE|")
            .ok_or_else(|| TransportError::new("auth", "对端握手请求格式错误"))?
            .to_string();
        if peer_id != self.expected_peer {
            return Err(TransportError::new("auth", "对端设备 ID 与预期不符"));
        }
        let ack = format!("FLORAL-HANDSHAKE-ACK|{local_id}");
        let reply = encrypt(&self.psk, ack.as_bytes())?;
        self.inner.send(&reply).await?;
        Ok(peer_id)
    }
}

#[async_trait]
impl<C: Channel> Channel for SecureChannel<C> {
    async fn send(&mut self, bytes: &[u8]) -> Result<(), TransportError> {
        let framed = encrypt(&self.psk, bytes)?;
        self.inner.send(&framed).await
    }

    async fn recv(&mut self) -> Result<Vec<u8>, TransportError> {
        let framed = self.inner.recv().await?;
        decrypt(&self.psk, &framed)
    }

    async fn close(&mut self) -> Result<(), TransportError> {
        self.inner.close().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pair_code_generation_and_validation() {
        let code = generate_pair_code();
        assert!(is_valid_pair_code(&code), "生成的是 6 位数字: {code}");
        assert!(!is_valid_pair_code("12345"));
        assert!(!is_valid_pair_code("abcdef"));
        assert!(!is_valid_pair_code("1234567"));
    }

    #[test]
    fn both_devices_derive_same_psk_regardless_of_id_order() {
        let a = derive_psk("123456", "dev-a", "dev-b");
        let b = derive_psk("123456", "dev-b", "dev-a");
        assert_eq!(a, b);
    }

    #[test]
    fn different_pair_code_yields_different_psk() {
        let a = derive_psk("123456", "dev-a", "dev-b");
        let b = derive_psk("654321", "dev-a", "dev-b");
        assert_ne!(a, b);
    }

    #[test]
    fn encrypt_decrypt_round_trip_and_tamper_detection() {
        let psk = derive_psk("123456", "dev-a", "dev-b");
        let framed = encrypt(&psk, b"hello sync").unwrap();
        assert_eq!(decrypt(&psk, &framed).unwrap(), b"hello sync");

        let mut tampered = framed.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xff;
        assert!(decrypt(&psk, &tampered).is_err(), "篡改必须被认证标签检出");

        let wrong_psk = derive_psk("000000", "dev-a", "dev-b");
        assert!(decrypt(&wrong_psk, &framed).is_err(), "错误密钥必须解密失败");
    }

    #[test]
    fn pairing_store_round_trip_and_device_trust() {
        let path = std::env::temp_dir().join(format!(
            "floral-pairing-{}-{}.json",
            std::process::id(),
            Uuid::new_v4().simple()
        ));
        let store = PairingStore::new(path.clone());
        let peer = Peer::new("dev-b", "192.168.1.9", 17321);
        let psk = store.pair("123456", "dev-a", &peer).unwrap();
        assert_eq!(store.psk(), Some(psk));
        assert!(store.is_trusted("dev-b"));
        assert!(!store.is_trusted("dev-x"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn pairing_rejects_mismatched_code_for_existing_network() {
        let path = std::env::temp_dir().join(format!(
            "floral-pairing-mismatch-{}-{}.json",
            std::process::id(),
            Uuid::new_v4().simple()
        ));
        let store = PairingStore::new(path.clone());
        let peer = Peer::new("dev-b", "192.168.1.9", 17321);
        store.pair("123456", "dev-a", &peer).unwrap();
        let result = store.pair("654321", "dev-a", &peer);
        assert!(result.is_err());
        let _ = fs::remove_file(path);
    }

    #[test]
    fn reset_clears_wrong_pairing_and_allows_a_fresh_code() {
        let path = std::env::temp_dir().join(format!(
            "floral-pairing-reset-{}-{}.json",
            std::process::id(),
            Uuid::new_v4().simple()
        ));
        let store = PairingStore::new(path.clone());
        // 模拟用户把 6 位配对码误当成对方设备 ID 配错了。
        let wrong_peer = Peer::new("324367", "192.168.1.9", 17321);
        let wrong_psk = store.pair("324367", "dev-a", &wrong_peer).unwrap();
        assert!(store.is_trusted("324367"));
        assert_eq!(store.trusted_devices(), vec!["324367".to_string()]);

        store.reset().unwrap();
        assert!(store.psk().is_none(), "重置后不应再有 PSK");
        assert!(store.trusted_devices().is_empty());

        // 用真实对端 ID + 新码重新配对必须成功，且信任列表换成真实 ID。
        let real_peer = Peer::new("dev-b-uuid", "192.168.1.9", 17321);
        let new_psk = store.pair("854423", "dev-a", &real_peer).unwrap();
        assert_ne!(new_psk, wrong_psk);
        assert!(store.is_trusted("dev-b-uuid"));
        assert!(!store.is_trusted("324367"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn both_sides_derive_same_psk_with_each_others_real_id() {
        let a = derive_psk("854423", "dev-a", "dev-b-uuid");
        let b = derive_psk("854423", "dev-b-uuid", "dev-a");
        assert_eq!(a, b, "两端各自发现对方真实 ID 后必须派生出同一 PSK");
    }

    #[test]
    fn detects_legacy_pair_code_written_as_device_id() {
        assert!(is_uuid_device_id("e78a4c6d-819b-4ddf-8eda-fc181f9406c9"));
        assert!(!is_uuid_device_id("324367"));
        assert!(!is_uuid_device_id(""));
        assert!(!is_uuid_device_id("dev-a"));
    }

    #[test]
    fn legacy_invalid_trust_is_detected_and_clears_after_reset() {
        let path = std::env::temp_dir().join(format!(
            "floral-pairing-legacy-{}-{}.json",
            std::process::id(),
            Uuid::new_v4().simple()
        ));
        let store = PairingStore::new(path.clone());
        store
            .pair(
                "324367",
                "b703bac9-7870-4a13-8736-afaf19459a42",
                &Peer::new("324367", "192.168.1.9", 17321),
            )
            .unwrap();
        assert!(store.has_legacy_invalid_trust());
        store.reset().unwrap();
        assert!(!store.has_legacy_invalid_trust());
        let _ = fs::remove_file(path);
    }
}
