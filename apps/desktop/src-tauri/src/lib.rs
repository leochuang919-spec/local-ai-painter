//! 桌面程式的 Rust 後端。
//!
//! 目前只提供基本資訊；之後的里程碑會在這裡加入：
//! - 引擎管理（啟動、監控 stable-diffusion.cpp 的 sd-server，失敗時退回 CPU）
//! - 模型下載（續傳、SHA-256 驗證）
//! - 硬體偵測（CPU、記憶體、GPU、VRAM）

use serde::Serialize;

#[derive(Serialize)]
pub struct AppInfo {
    pub version: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
}

/// 回傳軟體版本與作業系統資訊
#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![app_info])
        .run(tauri::generate_context!())
        .expect("啟動桌面程式失敗");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_version() {
        let info = app_info();
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert!(!info.os.is_empty());
    }
}
