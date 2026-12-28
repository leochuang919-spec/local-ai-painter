//! 桌面程式的 Rust 後端。
//!
//! - 引擎管理（engine.rs）：啟動、監控、停止 stable-diffusion.cpp 的 sd-server
//! - 模型管理（models.rs）：精選模型下載（續傳、SHA-256 驗證）、刪除
//! - 帳號（account.rs）：Google 登入，並代替介面存取雲端硬碟
//! - 圖片儲存（images.rs）：把生成的圖片存到「下載項目」
//! - 之後加入：硬體偵測（CPU、記憶體、GPU、VRAM）

mod account;
mod engine;
mod images;
mod models;

use serde::Serialize;
use tauri::{Manager, RunEvent};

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
        .plugin(tauri_plugin_http::init())
        .manage(account::AccountState::default())
        .manage(engine::EngineState::default())
        .manage(models::Downloads::default())
        .invoke_handler(tauri::generate_handler![
            app_info,
            engine::engine_start,
            engine::engine_stop,
            engine::engine_log,
            engine::engine_paths,
            models::catalog_status,
            models::model_download,
            models::model_cancel,
            models::model_delete,
            images::image_save,
            account::account_current,
            account::account_sign_in,
            account::account_cancel,
            account::account_sign_out,
            account::drive_request
        ])
        .build(tauri::generate_context!())
        .expect("啟動桌面程式失敗")
        .run(|app, event| {
            // 關閉程式時一併停止繪圖引擎
            if let RunEvent::Exit = event {
                app.state::<engine::EngineState>().stop();
            }
        });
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
