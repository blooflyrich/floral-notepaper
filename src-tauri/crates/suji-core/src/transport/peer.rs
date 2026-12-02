//! 对端设备标识。发现层只产出这个结构，不做任何认证。

use serde::{Deserialize, Serialize};

/// 一台局域网对端。device_id 用于去重与写保护比对，addr 用于直连。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub device_id: String,
    pub ip: String,
    pub port: u16,
}

impl Peer {
    pub fn new(device_id: impl Into<String>, ip: impl Into<String>, port: u16) -> Self {
        Self {
            device_id: device_id.into(),
            ip: ip.into(),
            port,
        }
    }

    pub fn addr(&self) -> String {
        format!("{}:{}", self.ip, self.port)
    }

    /// 稳定排序键：两端各自发现的 Peer 列表按此排序可保证选出同一个对端。
    pub fn sort_key(&self) -> String {
        format!("{}|{}", self.device_id, self.addr())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addr_and_sort_key_are_stable() {
        let p = Peer::new("dev-b", "192.168.1.9", 17321);
        assert_eq!(p.addr(), "192.168.1.9:17321");
        assert_eq!(p.sort_key(), "dev-b|192.168.1.9:17321");
    }
}
