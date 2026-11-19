use serde::{Deserialize, Serialize};
use std::{fmt, io};

/// 数据层错误类型。
///
/// 刻意与 tauri / 网络解耦：数据层不引用任何传输或 UI 概念，
/// 保证它能在没有任何网络依赖的情况下独立编译与单元测试。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DataError {
    pub code: String,
    pub message: String,
}

impl DataError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl fmt::Display for DataError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for DataError {}

impl From<io::Error> for DataError {
    fn from(error: io::Error) -> Self {
        Self::new("io", error.to_string())
    }
}

impl From<serde_json::Error> for DataError {
    fn from(error: serde_json::Error) -> Self {
        Self::new("json", error.to_string())
    }
}
