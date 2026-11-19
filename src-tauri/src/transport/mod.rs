//! 同步传输层（需求 2.0 三层架构的第二层）。
//!
//! 职责边界：只负责"找到对方 + 建立直连 + 加密 + 搬不透明字节"，
//! 完全不解析笔记/状态表语义，不依赖 data 模块。
//! 传输方式可整体替换（局域网 → 其他），数据层的合并逻辑不变。

pub mod channel;
pub mod discovery;
pub mod error;
pub use error::TransportError;
pub mod lan;
pub mod pairing;
pub mod peer;
pub mod tcp;
pub mod udp;
