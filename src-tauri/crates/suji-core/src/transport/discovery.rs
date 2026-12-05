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

/// 配对专用：从发现结果中选出**唯一**一台对端。
///
/// 同步轮次里"挑排序第一个"是可接受的（下一轮还能再试），但配对会把选中的
/// device_id 同时写进 PSK 派生与信任列表，选错就永远同步不上且很难自查。
/// 因此这里宁可明确报错，也不替用户猜。
pub fn select_unique_peer(peers: Vec<Peer>, local_id: &str) -> Result<Peer, String> {
    let mut candidates: Vec<Peer> = peers
        .into_iter()
        .filter(|p| p.device_id != local_id && !p.device_id.is_empty())
        .collect();
    candidates.sort_by(|a, b| a.sort_key().cmp(&b.sort_key()));
    candidates.dedup_by(|a, b| a.device_id == b.device_id);
    match candidates.len() {
        0 => Err(
            "未发现对端：请确认两台设备都已打开同步、连同一个 WiFi，且防火墙允许 UDP 17320"
                .into(),
        ),
        1 => Ok(candidates.pop().expect("长度已确认为 1")),
        n => {
            let list = candidates
                .iter()
                .map(|p| p.device_id.clone())
                .collect::<Vec<_>>()
                .join(", ");
            Err(format!(
                "发现 {n} 台设备（{list}），无法自动确定配对对象；请只保留需要配对的两台设备在线"
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_the_only_peer() {
        let peer = Peer::new("dev-b", "192.168.1.9", 17321);
        let got = select_unique_peer(vec![peer.clone()], "dev-a").unwrap();
        assert_eq!(got, peer);
    }

    #[test]
    fn ignores_self_and_empty_ids() {
        let peers = vec![
            Peer::new("dev-a", "192.168.1.5", 17321),
            Peer::new("", "192.168.1.7", 17321),
            Peer::new("dev-b", "192.168.1.9", 17321),
        ];
        let got = select_unique_peer(peers, "dev-a").unwrap();
        assert_eq!(got.device_id, "dev-b");
    }

    #[test]
    fn reports_no_peer_with_actionable_hint() {
        let err = select_unique_peer(vec![], "dev-a").unwrap_err();
        assert!(err.contains("未发现对端"));
        assert!(err.contains("WiFi"));
    }

    #[test]
    fn refuses_ambiguous_peers() {
        let peers = vec![
            Peer::new("dev-b", "192.168.1.9", 17321),
            Peer::new("dev-c", "192.168.1.10", 17321),
        ];
        let err = select_unique_peer(peers, "dev-a").unwrap_err();
        assert!(err.contains("2 台设备"));
    }

    #[test]
    fn dedups_same_device_seen_on_multiple_addresses() {
        let peers = vec![
            Peer::new("dev-b", "192.168.1.9", 17321),
            Peer::new("dev-b", "192.168.1.10", 17321),
        ];
        let got = select_unique_peer(peers, "dev-a").unwrap();
        assert_eq!(got.device_id, "dev-b");
    }
}
