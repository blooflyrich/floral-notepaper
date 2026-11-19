//! 纯内容哈希工具：数据层用它判断笔记/图片是否需要传输，不感知任何网络概念。

use sha2::{Digest, Sha256};

/// 计算字节序列的 SHA-256，返回小写十六进制字符串（64 字符）。
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let result = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in result.iter() {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// 笔记正文（Markdown 文本）的内容哈希。
pub fn content_hash(text: &str) -> String {
    sha256_hex(text.as_bytes())
}

/// 附件的 content hash —— 与笔记正文使用同一哈希空间，便于增量同步判重。
pub fn attachment_hash(bytes: &[u8]) -> String {
    sha256_hex(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_known_vectors() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn content_hash_is_deterministic_and_sensitive() {
        let a = content_hash("你好，花笺\n# 标题");
        assert_eq!(a.len(), 64);
        assert_eq!(a, content_hash("你好，花笺\n# 标题"));
        assert_ne!(a, content_hash("你好，花笺\n# 标题。"));
    }

    #[test]
    fn attachment_hash_uses_same_space_as_content_hash() {
        let bytes = b"\x89PNG\r\n\x1a\n fake data";
        assert_eq!(attachment_hash(bytes), sha256_hex(bytes));
    }
}
