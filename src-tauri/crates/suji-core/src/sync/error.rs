//! 编排层错误类型。汇聚数据层与传输层错误，并补充状态机自身错误。

use std::fmt;

use crate::data::DataError;
use crate::transport::TransportError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncError {
    pub code: &'static str,
    pub message: String,
}

impl SyncError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl fmt::Display for SyncError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}

impl std::error::Error for SyncError {}

impl From<DataError> for SyncError {
    fn from(e: DataError) -> Self {
        SyncError::new("data", e.message)
    }
}

impl From<TransportError> for SyncError {
    fn from(e: TransportError) -> Self {
        SyncError::new(e.code, e.message)
    }
}

impl From<serde_json::Error> for SyncError {
    fn from(e: serde_json::Error) -> Self {
        SyncError::new("json", e.to_string())
    }
}
