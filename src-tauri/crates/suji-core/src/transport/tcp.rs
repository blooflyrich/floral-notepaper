//! 局域网直连（需求 2.1）：TCP 帧通道 + 监听器。
//!
//! 帧格式与 sync::envelope 一致（4 字节大端长度 + JSON），但本模块只搬字节，
//! 不解析里面是心跳还是笔记。加密由 transport::pairing::SecureChannel 叠加。

use std::io;

use async_trait::async_trait;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

use crate::transport::{
    channel::Channel,
    error::TransportError,
    peer::Peer,
};

/// 单帧上限：在 sync::envelope::MAX_FRAME_BYTES（32MB 明文）基础上预留加密头尾开销
///（4B 内层长度 + 12B Nonce + 16B Poly1305 Tag），避免贴近上限的合法加密帧被 TCP 层拦截。
const MAX_FRAME: usize = 32 * 1024 * 1024 + 4096;

/// 基于 TCP 的字节通道。
pub struct TcpChannel {
    stream: TcpStream,
}

impl TcpChannel {
    fn new(stream: TcpStream) -> Self {
        Self { stream }
    }

    /// 读取一帧（长度前缀 + 载荷）。
    pub async fn recv_frame(&mut self) -> Result<Vec<u8>, TransportError> {
        let len = self.stream.read_u32().await.map_err(map_io)? as usize;
        if len > MAX_FRAME {
            return Err(TransportError::new("frame", "对方帧超过 32MB 上限"));
        }
        let mut buf = vec![0u8; len];
        self.stream.read_exact(&mut buf).await.map_err(map_io)?;
        Ok(buf)
    }

    /// 写入一帧。
    pub async fn send_frame(&mut self, payload: &[u8]) -> Result<(), TransportError> {
        if payload.len() > MAX_FRAME {
            return Err(TransportError::new("frame", "发送帧超过 32MB 上限"));
        }
        self.stream
            .write_u32(payload.len() as u32)
            .await
            .map_err(map_io)?;
        self.stream.write_all(payload).await.map_err(map_io)?;
        self.stream.flush().await.map_err(map_io)?;
        Ok(())
    }
}

fn map_io(e: io::Error) -> TransportError {
    TransportError::new("io", format!("TCP IO 错误: {e}"))
}

#[async_trait]
impl Channel for TcpChannel {
    async fn send(&mut self, bytes: &[u8]) -> Result<(), TransportError> {
        self.send_frame(bytes).await
    }
    async fn recv(&mut self) -> Result<Vec<u8>, TransportError> {
        self.recv_frame().await
    }
    async fn close(&mut self) -> Result<(), TransportError> {
        self.stream.shutdown().await.map_err(map_io)
    }
}

/// 连接器：主动连接对端监听端口。
pub struct TcpConnector {
    pub local_device_id: String,
}

#[async_trait]
impl crate::transport::discovery::Connector for TcpConnector {
    async fn connect(&self, peer: &Peer) -> Result<Box<dyn Channel>, TransportError> {
        let stream = TcpStream::connect(peer.addr())
            .await
            .map_err(|e| TransportError::new("connect", format!("连接 {} 失败: {e}", peer.addr())))?;
        stream.set_nodelay(true).ok();
        Ok(Box::new(TcpChannel::new(stream)))
    }

    fn local_device_id(&self) -> &str {
        &self.local_device_id
    }
}

/// 监听端：接受对端连接，把原始通道交给上层（上层再叠 SecureChannel 并跑会话）。
pub struct TcpAcceptor {
    listener: TcpListener,
    local_addr: std::net::SocketAddr,
}

impl TcpAcceptor {
    /// 在指定端口监听（0 表示由系统分配）。
    pub async fn bind(port: u16) -> Result<Self, TransportError> {
        let listener = TcpListener::bind(("0.0.0.0", port))
            .await
            .map_err(|e| TransportError::new("bind", format!("监听 TCP {port} 失败: {e}")))?;
        let local_addr = listener
            .local_addr()
            .map_err(|e| TransportError::new("bind", e.to_string()))?;
        Ok(Self { listener, local_addr })
    }

    pub fn port(&self) -> u16 {
        self.local_addr.port()
    }

    /// 接受一个连接。返回原始通道与对端地址。
    pub async fn accept(&self) -> Result<(Box<dyn Channel>, std::net::SocketAddr), TransportError> {
        let (stream, addr) = self
            .listener
            .accept()
            .await
            .map_err(|e| TransportError::new("accept", format!("接受连接失败: {e}")))?;
        stream.set_nodelay(true).ok();
        Ok((Box::new(TcpChannel::new(stream)), addr))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn tcp_channel_round_trip() {
        let acceptor = TcpAcceptor::bind(0).await.unwrap();
        let port = acceptor.port();
        let peer = Peer::new("dev-b", "127.0.0.1", port);
        let connector = TcpConnector {
            local_device_id: "dev-a".into(),
        };
        let client_task = tokio::spawn(async move {
            let mut ch = crate::transport::discovery::Connector::connect(&connector, &peer)
                .await
                .unwrap();
            ch.send(b"hello frame").await.unwrap();
            let reply = ch.recv().await.unwrap();
            assert_eq!(reply, b"world frame");
        });
        let (mut server_ch, _addr) = acceptor.accept().await.unwrap();
        let got = server_ch.recv().await.unwrap();
        assert_eq!(got, b"hello frame");
        server_ch.send(b"world frame").await.unwrap();
        client_task.await.unwrap();
    }
}
