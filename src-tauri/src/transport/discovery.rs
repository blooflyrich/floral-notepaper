//! 设备发现与连接抽象。发现层只做"找到对方"，不做认证；
//! 认证/加密属于 pairing 模块，由编排层在连接建立后调用。

use async_trait::async_trait;

use crate::transport::{channel::Channel, error::TransportError, peer::Peer};

/// 设备发现：mDNS 优先，UDP 广播回退。实现只返回候选对端。
#[async_trait]
pub trait Discovery: Send + Sync {
    async fn discover(&self) -> Result<Vec<Peer>, TransportError>;
    /// 开始/停止监听（"新设备上线"事件源）。默认空实现，UDP 实现会覆写。
    async fn start(&self) -> Result<(), TransportError> {
        Ok(())
    }
    async fn stop(&self) {
    }
}

/// 直连建立：与发现到的 Peer 建立一条字节通道。
#[async_trait]
pub trait Connector: Send + Sync {
    async fn connect(&self, peer: &Peer) -> Result<Box<dyn Channel>, TransportError>;
    /// 本机监听端口（供对端发现）。默认 0 表示不监听。
    fn listen_port(&self) -> u16 {
        0
    }
    /// 本机设备 ID。
    fn local_device_id(&self) -> &str;
}

/// 传输层对编排层暴露的组合接口，便于整体替换（今天局域网，明天换别的）。
pub trait PeerTransport: Discovery + Connector {}
impl<T: Discovery + Connector> PeerTransport for T {}
