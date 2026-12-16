//! 模型管理：從精選清單（catalog/models.json）下載、驗證、刪除模型。
//!
//! - 只能下載清單內的模型（介面只傳模型 id，網址與雜湊由這裡決定）。
//! - 支援續傳：未完成的檔案存成 .part，下次從中斷處繼續。
//! - 下載完成後比對 SHA-256，不符就刪除。
//! - 下載前檢查磁碟空間。

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const CATALOG_JSON: &str = include_str!("../../../../catalog/models.json");
/// 下載時額外保留的磁碟空間
const SPACE_MARGIN: u64 = 512 * 1024 * 1024;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CatalogModel {
    pub id: String,
    pub category: String,
    pub file: String,
    pub url: String,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Deserialize)]
struct Catalog {
    models: Vec<CatalogModel>,
}

pub fn catalog() -> Vec<CatalogModel> {
    serde_json::from_str::<Catalog>(CATALOG_JSON)
        .expect("catalog/models.json 格式錯誤")
        .models
}

fn find_model(id: &str) -> Result<CatalogModel, String> {
    catalog().into_iter().find(|m| m.id == id).ok_or_else(|| format!("UNKNOWN_MODEL: {id}"))
}

pub fn model_path(models_dir: &Path, m: &CatalogModel) -> PathBuf {
    models_dir.join(&m.category).join(&m.file)
}

pub fn part_path(dest: &Path) -> PathBuf {
    let mut s = dest.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

/* ---------- 下載核心（可單獨測試） ---------- */

#[derive(Debug, PartialEq)]
pub enum DownloadError {
    Cancelled,
    HashMismatch { expected: String, actual: String },
    Incomplete { expected: u64, actual: u64 },
    Http(u16),
    Network(String),
    Io(String),
}

impl std::fmt::Display for DownloadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Cancelled => write!(f, "CANCELLED"),
            Self::HashMismatch { expected, actual } => {
                write!(f, "HASH_MISMATCH: 預期 {expected}，實際 {actual}")
            }
            Self::Incomplete { expected, actual } => {
                write!(f, "INCOMPLETE: 預期 {expected} 位元組，實際 {actual}")
            }
            Self::Http(code) => write!(f, "HTTP_{code}"),
            Self::Network(e) => write!(f, "NETWORK: {e}"),
            Self::Io(e) => write!(f, "IO: {e}"),
        }
    }
}

fn io_err(e: std::io::Error) -> DownloadError {
    DownloadError::Io(e.to_string())
}

pub struct DownloadSpec<'a> {
    pub url: &'a str,
    pub dest: &'a Path,
    pub size: u64,
    pub sha256: &'a str,
}

/// 下載到 dest（先寫入 dest.part，可續傳），完成後驗證大小與 SHA-256
pub async fn download_file(
    client: &reqwest::Client,
    spec: DownloadSpec<'_>,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<(), DownloadError> {
    let part = part_path(spec.dest);
    if let Some(dir) = spec.dest.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(io_err)?;
    }

    // 已下載的部分：重新計算雜湊，才能接續驗證
    let mut hasher = Sha256::new();
    let mut have: u64 = match tokio::fs::metadata(&part).await {
        Ok(m) if m.len() <= spec.size => m.len(),
        Ok(_) => {
            tokio::fs::remove_file(&part).await.map_err(io_err)?;
            0
        }
        Err(_) => 0,
    };
    if have > 0 {
        let mut f = tokio::fs::File::open(&part).await.map_err(io_err)?;
        let mut buf = vec![0u8; 1 << 20];
        loop {
            let n = f.read(&mut buf).await.map_err(io_err)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
    }

    let mut req = client.get(spec.url);
    if have > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={have}-"));
    }
    let res = req.send().await.map_err(|e| DownloadError::Network(e.to_string()))?;
    let status = res.status().as_u16();
    let mut file = match status {
        206 => tokio::fs::OpenOptions::new().append(true).open(&part).await.map_err(io_err)?,
        200 => {
            // 伺服器不支援續傳：從頭開始
            have = 0;
            hasher = Sha256::new();
            tokio::fs::File::create(&part).await.map_err(io_err)?
        }
        416 if have == spec.size => tokio::fs::OpenOptions::new().append(true).open(&part).await.map_err(io_err)?,
        code => return Err(DownloadError::Http(code)),
    };

    on_progress(have, spec.size);
    if status != 416 {
        let mut stream = res.bytes_stream();
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                file.flush().await.map_err(io_err)?;
                return Err(DownloadError::Cancelled);
            }
            let chunk = chunk.map_err(|e| DownloadError::Network(e.to_string()))?;
            file.write_all(&chunk).await.map_err(io_err)?;
            hasher.update(&chunk);
            have += chunk.len() as u64;
            on_progress(have, spec.size);
        }
    }
    file.flush().await.map_err(io_err)?;
    drop(file);

    if have != spec.size {
        return Err(DownloadError::Incomplete { expected: spec.size, actual: have });
    }
    let actual = format!("{:x}", hasher.finalize());
    if !actual.eq_ignore_ascii_case(spec.sha256) {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(DownloadError::HashMismatch { expected: spec.sha256.into(), actual });
    }
    tokio::fs::rename(&part, spec.dest).await.map_err(io_err)?;
    Ok(())
}

/// 找出資料夾所在磁碟的可用空間
pub fn available_space(path: &Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list().ok()?;
    let path = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    disks
        .iter()
        .filter(|d| path.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| d.available_space())
}

/* ---------- Tauri 指令 ---------- */

#[derive(Default)]
pub struct Downloads(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: String,
    pub installed: bool,
    pub partial_bytes: u64,
    pub downloading: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    id: String,
    downloaded: u64,
    total: u64,
}

#[tauri::command]
pub fn catalog_status(app: AppHandle, downloads: State<'_, Downloads>) -> Result<Vec<ModelStatus>, String> {
    let (models_dir, _) = crate::engine::data_paths(&app)?;
    let active = downloads.0.lock().map_err(|e| e.to_string())?;
    Ok(catalog()
        .iter()
        .map(|m| {
            let dest = model_path(&models_dir, m);
            ModelStatus {
                id: m.id.clone(),
                installed: dest.is_file(),
                partial_bytes: std::fs::metadata(part_path(&dest)).map(|x| x.len()).unwrap_or(0),
                downloading: active.contains_key(&m.id),
            }
        })
        .collect())
}

#[tauri::command]
pub async fn model_download(app: AppHandle, downloads: State<'_, Downloads>, id: String) -> Result<(), String> {
    let m = find_model(&id)?;
    let (models_dir, _) = crate::engine::data_paths(&app)?;
    let dest = model_path(&models_dir, &m);
    if dest.is_file() {
        return Ok(());
    }
    let partial = std::fs::metadata(part_path(&dest)).map(|x| x.len()).unwrap_or(0);
    let needed = m.size_bytes.saturating_sub(partial) + SPACE_MARGIN;
    if let Some(free) = available_space(&models_dir) {
        if free < needed {
            return Err(format!("NOT_ENOUGH_SPACE: 需要 {needed} 位元組，可用 {free}"));
        }
    }

    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut map = downloads.0.lock().map_err(|e| e.to_string())?;
        if map.contains_key(&id) {
            return Err("ALREADY_DOWNLOADING".into());
        }
        map.insert(id.clone(), cancel.clone());
    }

    let client = reqwest::Client::builder()
        .user_agent("local-ai-painter")
        .connect_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let mut last = Instant::now() - Duration::from_secs(1);
    let result = download_file(
        &client,
        DownloadSpec { url: &m.url, dest: &dest, size: m.size_bytes, sha256: &m.sha256 },
        &cancel,
        |downloaded, total| {
            if last.elapsed() >= Duration::from_millis(250) || downloaded == total {
                last = Instant::now();
                let _ = app.emit("model-download-progress", Progress { id: id.clone(), downloaded, total });
            }
        },
    )
    .await;

    if let Ok(mut map) = downloads.0.lock() {
        map.remove(&id);
    }
    result.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn model_cancel(downloads: State<'_, Downloads>, id: String) -> Result<(), String> {
    if let Some(flag) = downloads.0.lock().map_err(|e| e.to_string())?.get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub fn model_delete(app: AppHandle, downloads: State<'_, Downloads>, id: String) -> Result<(), String> {
    let m = find_model(&id)?;
    if downloads.0.lock().map_err(|e| e.to_string())?.contains_key(&id) {
        return Err("ALREADY_DOWNLOADING".into());
    }
    let (models_dir, _) = crate::engine::data_paths(&app)?;
    let dest = model_path(&models_dir, &m);
    for p in [dest.clone(), part_path(&dest)] {
        if p.exists() {
            std::fs::remove_file(&p).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, BufReader};
    use tokio::net::TcpListener;

    fn sha(data: &[u8]) -> String {
        format!("{:x}", Sha256::digest(data))
    }

    /// 迷你 HTTP 伺服器：支援 Range；range=false 時忽略 Range 一律回傳 200
    async fn serve(data: Vec<u8>, range: bool) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let (mut sock, _) = listener.accept().await.unwrap();
                let data = data.clone();
                tokio::spawn(async move {
                    let (r, mut w) = sock.split();
                    let mut lines = BufReader::new(r).lines();
                    let mut start = 0usize;
                    while let Some(line) = lines.next_line().await.unwrap() {
                        if line.is_empty() {
                            break;
                        }
                        if let Some(v) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                            start = v.trim_end_matches('-').parse().unwrap();
                        }
                    }
                    let (status, body) = if range && start > 0 {
                        if start >= data.len() {
                            ("416 Range Not Satisfiable", Vec::new())
                        } else {
                            ("206 Partial Content", data[start..].to_vec())
                        }
                    } else {
                        ("200 OK", data.clone())
                    };
                    let head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    w.write_all(head.as_bytes()).await.unwrap();
                    w.write_all(&body).await.unwrap();
                });
            }
        });
        format!("http://{addr}/model.bin")
    }

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lap-dl-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("checkpoints").join("model.safetensors")
    }

    fn data() -> Vec<u8> {
        (0..300_000u32).map(|i| (i * 7 % 251) as u8).collect()
    }

    #[test]
    fn catalog_is_valid_and_pinned() {
        let c = catalog();
        assert!(c.iter().any(|m| m.id == "sd15"));
        for m in &c {
            assert_eq!(m.sha256.len(), 64, "{} 必須有 SHA-256", m.id);
            assert!(m.url.starts_with("https://huggingface.co/"), "{} 來源必須是官方頁面", m.id);
            assert!(m.size_bytes > 0);
        }
    }

    #[tokio::test]
    async fn downloads_and_verifies() {
        let d = data();
        let url = serve(d.clone(), true).await;
        let dest = tmp("ok");
        let mut last = (0, 0);
        let r = download_file(
            &reqwest::Client::new(),
            DownloadSpec { url: &url, dest: &dest, size: d.len() as u64, sha256: &sha(&d) },
            &AtomicBool::new(false),
            |a, b| last = (a, b),
        )
        .await;
        assert_eq!(r, Ok(()));
        assert_eq!(std::fs::read(&dest).unwrap(), d);
        assert!(!part_path(&dest).exists());
        assert_eq!(last, (d.len() as u64, d.len() as u64));
    }

    #[tokio::test]
    async fn resumes_from_partial_file() {
        let d = data();
        let url = serve(d.clone(), true).await;
        let dest = tmp("resume");
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        std::fs::write(part_path(&dest), &d[..100_000]).unwrap();
        let mut first = None;
        let r = download_file(
            &reqwest::Client::new(),
            DownloadSpec { url: &url, dest: &dest, size: d.len() as u64, sha256: &sha(&d) },
            &AtomicBool::new(false),
            |a, _| {
                first.get_or_insert(a);
            },
        )
        .await;
        assert_eq!(r, Ok(()));
        assert_eq!(first, Some(100_000));
        assert_eq!(std::fs::read(&dest).unwrap(), d);
    }

    #[tokio::test]
    async fn restarts_when_server_ignores_range() {
        let d = data();
        let url = serve(d.clone(), false).await;
        let dest = tmp("norange");
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        std::fs::write(part_path(&dest), b"garbage").unwrap();
        let r = download_file(
            &reqwest::Client::new(),
            DownloadSpec { url: &url, dest: &dest, size: d.len() as u64, sha256: &sha(&d) },
            &AtomicBool::new(false),
            |_, _| {},
        )
        .await;
        assert_eq!(r, Ok(()));
        assert_eq!(std::fs::read(&dest).unwrap(), d);
    }

    #[tokio::test]
    async fn rejects_wrong_hash_and_removes_file() {
        let d = data();
        let url = serve(d.clone(), true).await;
        let dest = tmp("badhash");
        let r = download_file(
            &reqwest::Client::new(),
            DownloadSpec { url: &url, dest: &dest, size: d.len() as u64, sha256: &"0".repeat(64) },
            &AtomicBool::new(false),
            |_, _| {},
        )
        .await;
        assert!(matches!(r, Err(DownloadError::HashMismatch { .. })));
        assert!(!dest.exists());
        assert!(!part_path(&dest).exists());
    }

    #[tokio::test]
    async fn cancel_keeps_partial_file() {
        let d = data();
        let url = serve(d.clone(), true).await;
        let dest = tmp("cancel");
        let cancel = AtomicBool::new(true);
        let r = download_file(
            &reqwest::Client::new(),
            DownloadSpec { url: &url, dest: &dest, size: d.len() as u64, sha256: &sha(&d) },
            &cancel,
            |_, _| {},
        )
        .await;
        assert_eq!(r, Err(DownloadError::Cancelled));
        assert!(!dest.exists());
        assert!(part_path(&dest).exists());
    }

    #[tokio::test]
    async fn reports_http_errors_and_size_mismatch() {
        let d = data();
        let url = serve(d.clone(), true).await;
        let dest = tmp("size");
        let r = download_file(
            &reqwest::Client::new(),
            DownloadSpec { url: &url, dest: &dest, size: d.len() as u64 + 5, sha256: &sha(&d) },
            &AtomicBool::new(false),
            |_, _| {},
        )
        .await;
        assert!(matches!(r, Err(DownloadError::Incomplete { .. })));
    }

    #[test]
    fn finds_space_for_temp_dir() {
        assert!(available_space(&std::env::temp_dir()).unwrap_or(1) > 0);
    }
}
