//! 局域网设备发现（需求 2.1）：UDP 广播回退方案。
//!
//! mDNS 不可用时回退到固定端口广播 设备ID + TCP端口。
//! 发现层只做"找到对方"，不做认证；认证由 pairing 模块负责。
//!
//! 报文为单行文本（便于抓包排错）：`FLORAL-DISC|设备ID|TCP端口|时间戳`。

use std::{
    collections::BTreeMap,
    net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use async_trait::async_trait;
use tokio::task::JoinHandle;

use crate::transport::{discovery::Discovery, error::TransportError, peer::Peer};

/// 固定发现端口（需求：UDP 广播用固定端口）。
pub const DISCOVERY_PORT: u16 = 17320;
const BROADCAST_INTERVAL: Duration = Duration::from_secs(2);
/// 对端记录超过此时长未再广播则视为离线。
const PEER_TTL_MS: u128 = 8000;

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn encode_discovery(device_id: &str, tcp_port: u16) -> String {
    format!("FLORAL-DISC|{device_id}|{tcp_port}|{}", now_ms())
}

fn decode_discovery(text: &str) -> Option<(String, u16, u128)> {
    let parts: Vec<&str> = text.trim().split('|').collect();
    if parts.len() != 4 || parts[0] != "FLORAL-DISC" {
        return None;
    }
    let port = parts[2].parse::<u16>().ok()?;
    let ts = parts[3].parse::<u128>().ok()?;
    Some((parts[1].to_string(), port, ts))
}

/// UDP 广播发现器。内部维护 peer 表（带 TTL），并周期性广播自身。
pub struct UdpDiscovery {
    device_id: String,
    tcp_port: u16,
    peers: Arc<Mutex<BTreeMap<String, (Peer, u128)>>>,
    tasks: Mutex<Vec<JoinHandle<()>>>,
    running: Arc<std::sync::atomic::AtomicBool>,
}

impl UdpDiscovery {
    pub fn new(device_id: impl Into<String>, tcp_port: u16) -> Self {
        Self {
            device_id: device_id.into(),
            tcp_port,
            peers: Arc::new(Mutex::new(BTreeMap::new())),
            tasks: Mutex::new(Vec::new()),
            running: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        }
    }

    /// 启动后台广播与接收循环。同步总开关关闭时不要调用本方法。
    pub fn start_loops(&self) -> Result<(), TransportError> {
        let running = self.running.clone();
        if running.swap(true, std::sync::atomic::Ordering::SeqCst) {
            return Ok(()); // 已启动
        }

        // 绑定 0.0.0.0:DISCOVERY_PORT，开启广播与 SO_REUSEADDR
        let std_sock = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, DISCOVERY_PORT))
            .map_err(|e| TransportError::new("bind", format!("UDP 绑定失败: {e}")))?;
        std_sock.set_broadcast(true).ok();
        // 先从 std socket 克隆出接收端，再各自转为 tokio socket（共享同一底层句柄）。
        let std_rx = std_sock
            .try_clone()
            .map_err(|e| TransportError::new("io", e.to_string()))?;
        let rx_sock = tokio::net::UdpSocket::from_std(std_rx)
            .map_err(|e| TransportError::new("bind", e.to_string()))?;
        let tx_sock = tokio::net::UdpSocket::from_std(std_sock)
            .map_err(|e| TransportError::new("bind", e.to_string()))?;

        let device_id = self.device_id.clone();
        let tcp_port = self.tcp_port;
        let peers = self.peers.clone();
        let running_rx = running.clone();

        let recv_task = tokio::spawn(async move {
            let mut buf = [0u8; 512];
            while running_rx.load(std::sync::atomic::Ordering::SeqCst) {
                let Ok(Ok((len, src))) =
                    tokio::time::timeout(Duration::from_millis(500), rx_sock.recv_from(&mut buf))
                        .await
                else {
                    continue;
                };
                let text = String::from_utf8_lossy(&buf[..len]);
                let Some((peer_id, peer_tcp_port, ts)) = decode_discovery(&text) else {
                    continue;
                };
                if peer_id == device_id {
                    continue; // 忽略自己的广播（多网卡可能收到）
                }
                if now_ms().saturating_sub(ts) > PEER_TTL_MS {
                    continue; // 过期报文
                }
                if let IpAddr::V4(ipv4) = src.ip() {
                    let peer = Peer::new(peer_id.clone(), ipv4.to_string(), peer_tcp_port);
                    let mut map = peers.lock().unwrap();
                    map.insert(peer_id, (peer, now_ms()));
                }
            }
        });

        let tx_device = self.device_id.clone();
        let running_tx = running.clone();
        let tx_task = tokio::spawn(async move {
            // 目标：受限广播地址，跨网段场景由路由器决定；同 WiFi 下普遍可用。
            let target = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), DISCOVERY_PORT);
            while running_tx.load(std::sync::atomic::Ordering::SeqCst) {
                let msg = encode_discovery(&tx_device, tcp_port);
                let _ = tx_sock.send_to(msg.as_bytes(), target).await;
                tokio::time::sleep(BROADCAST_INTERVAL).await;
            }
        });

        let mut tasks = self.tasks.lock().unwrap();
        tasks.push(recv_task);
        tasks.push(tx_task);
        Ok(())
    }

    /// 停止广播与接收循环。同步总开关关闭时调用，确保无任何局域网收发。
    pub async fn stop_loops(&self) {
        self.running.store(false, std::sync::atomic::Ordering::SeqCst);
        let handles: Vec<_> = self.tasks.lock().unwrap().drain(..).collect();
        for h in handles {
            h.abort();
            let _ = h.await;
        }
    }
}

#[async_trait]
impl Discovery for UdpDiscovery {
    async fn discover(&self) -> Result<Vec<Peer>, TransportError> {
        // 先淘汰 TTL 过期记录，再返回。
        let mut map = self.peers.lock().unwrap();
        let now = now_ms();
        map.retain(|_, (_, seen)| now.saturating_sub(*seen) <= PEER_TTL_MS);
        Ok(map.values().map(|(p, _)| p.clone()).collect())
    }

    async fn start(&self) -> Result<(), TransportError> {
        self.start_loops()
    }

    async fn stop(&self) {
        self.stop_loops().await;
    }
}

impl Drop for UdpDiscovery {
    fn drop(&mut self) {
        self.running.store(false, std::sync::atomic::Ordering::SeqCst);
        for h in self.tasks.lock().unwrap().iter() {
            h.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_message_round_trip() {
        let msg = encode_discovery("dev-a", 17321);
        let (id, port, ts) = decode_discovery(&msg).unwrap();
        assert_eq!(id, "dev-a");
        assert_eq!(port, 17321);
        assert!(ts > 0);
    }

    #[test]
    fn decode_rejects_garbage() {
        assert!(decode_discovery("garbage").is_none());
        assert!(decode_discovery("FLORAL-DISC|a|notnum|123").is_none());
        assert!(decode_discovery("WRONG|a|12|123").is_none());
    }
}
