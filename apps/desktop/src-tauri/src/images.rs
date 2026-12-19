//! 把生成的圖片存到使用者的「下載項目」資料夾。
//!
//! - 介面只傳圖片資料與種子，檔名與位置由這裡決定（不能寫到任意路徑）。
//! - 只接受 PNG。檔名重複時自動加上 -2、-3…，不會覆蓋舊檔。

use base64::Engine as _;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const PNG_MAGIC: &[u8] = b"\x89PNG\r\n\x1a\n";

/// 把 data:image/png;base64,... 轉成位元組，並確認是 PNG
pub fn decode_png_data_url(data_url: &str) -> Result<Vec<u8>, String> {
    let b64 = data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or("NOT_PNG: 只能儲存 PNG 圖片")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| format!("BAD_IMAGE: {e}"))?;
    if !bytes.starts_with(PNG_MAGIC) {
        return Err("NOT_PNG: 圖片內容不是 PNG".into());
    }
    Ok(bytes)
}

/// 在 dir 裡找一個不重複的檔名，例如 ai-42.png、ai-42-2.png
pub fn unique_path(dir: &Path, seed: u64) -> PathBuf {
    let first = dir.join(format!("ai-{seed}.png"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|i| dir.join(format!("ai-{seed}-{i}.png")))
        .find(|p| !p.exists())
        .expect("找不到可用的檔名")
}

pub fn save_png(dir: &Path, seed: u64, data_url: &str) -> Result<PathBuf, String> {
    let bytes = decode_png_data_url(data_url)?;
    std::fs::create_dir_all(dir).map_err(|e| format!("IO: {e}"))?;
    let path = unique_path(dir, seed);
    std::fs::write(&path, bytes).map_err(|e| format!("IO: {e}"))?;
    Ok(path)
}

/// 存到「下載項目」，回傳完整路徑
#[tauri::command]
pub fn image_save(app: AppHandle, data_url: String, seed: u64) -> Result<String, String> {
    let dir = app
        .path()
        .download_dir()
        .map_err(|e| format!("NO_DOWNLOAD_DIR: {e}"))?;
    save_png(&dir, seed, &data_url).map(|p| p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_url() -> String {
        let mut bytes = PNG_MAGIC.to_vec();
        bytes.extend_from_slice(b"rest-of-image");
        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes))
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lap-images-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn saves_png_without_overwriting() {
        let dir = tmp("save");
        let a = save_png(&dir, 42, &png_url()).unwrap();
        let b = save_png(&dir, 42, &png_url()).unwrap();
        assert_eq!(a.file_name().unwrap(), "ai-42.png");
        assert_eq!(b.file_name().unwrap(), "ai-42-2.png");
        assert!(std::fs::read(&a).unwrap().starts_with(PNG_MAGIC));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_non_png() {
        assert!(decode_png_data_url("data:image/svg+xml;base64,PHN2Zz4=").unwrap_err().starts_with("NOT_PNG"));
        assert!(decode_png_data_url("data:image/png;base64,aGVsbG8=").unwrap_err().starts_with("NOT_PNG"));
        assert!(decode_png_data_url("data:image/png;base64,***").unwrap_err().starts_with("BAD_IMAGE"));
    }
}
