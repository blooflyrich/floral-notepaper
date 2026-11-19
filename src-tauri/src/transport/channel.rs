//! 字节通道抽象：传输层只负责把不透明字节可靠地从 A 搬到 B。
//!
//! 关键分层约束：本 trait 的 send/recv 参数是 &[u8] / Vec<u8>，
//! 通道实现（TCP/WebSocket/内存 mock）绝不解析里面是笔记还是状态表。
//! 消息语义由编排层的 envelope 模块解释。

use async_trait::async_trait;

use crate::transport::error::TransportError;

/// 允许 Box<dyn Channel> 本身作为 Channel 使用（转发到内部实现）。
#[async_trait]
impl Channel for Box<dyn Channel> {
    async fn send(&mut self, bytes: &[u8]) -> Result<(), TransportError> {
        (**self).send(bytes).await
    }
    async fn recv(&mut self) -> Result<Vec<u8>, TransportError> {
        (**self).recv().await
    }
    async fn close(&mut self) -> Result<(), TransportError> {
        (**self).close().await
    }
}

/// 一条到对端的双向字节通道。整轮同步内复用，收发均为帧（一条消息一帧）。
#[async_trait]
pub trait Channel: Send {
    /// 发送一帧不透明字节。
    async fn send(&mut self, bytes: &[u8]) -> Result<(), TransportError>;
    /// 接收一帧不透明字节。
    async fn recv(&mut self) -> Result<Vec<u8>, TransportError>;
    /// 关闭通道，释放资源。
    async fn close(&mut self) -> Result<(), TransportError> {
        Ok(())
    }
}
