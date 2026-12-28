//! LoRA 管理：匯入、列出、刪除。
//!
//! LoRA 是用一批圖片訓練出來的小檔案，教模型畫某個角色或畫風。
//!
//! - 介面傳來檔案內容與檔名；存放位置由這裡決定（一律在 models/loras/）。
//! - 只接受 .safetensors（純資料格式，不會執行程式），並檢查裡面真的有 LoRA 權重。
//! - 從檔頭判斷是給哪種模型用的，讓介面能擋下不相容的組合。

use serde::Serialize;
use serde_json::{Map, Value};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request};
use tauri::AppHandle;

/// 檔頭大小上限，避免壞檔案要求配置大量記憶體
const MAX_HEADER: u64 = 64 * 1024 * 1024;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoraFile {
    /// loras 資料夾裡的檔名，和引擎使用的 id 相同
    pub file: String,
    pub name: String,
    pub size_bytes: u64,
    /// sd1、sdxl 或 unknown
    pub family: String,
    /// 訓練時設定的觸發詞；沒有紀錄時為空
    pub trigger: Option<String>,
}

#[derive(Debug, PartialEq)]
pub struct LoraHeader {
    pub family: &'static str,
    pub trigger: Option<String>,
}

/// 讀取 safetensors 檔頭：前 8 個位元組是長度，接著是 JSON
pub fn read_header(mut r: impl Read, total: u64) -> Result<Map<String, Value>, String> {
    let bad = || "NOT_SAFETENSORS".to_string();
    let mut len = [0u8; 8];
    r.read_exact(&mut len).map_err(|_| bad())?;
    let len = u64::from_le_bytes(len);
    if len < 2 || len > MAX_HEADER || len > total.saturating_sub(8) {
        return Err(bad());
    }
    let mut buf = vec![0u8; len as usize];
    r.read_exact(&mut buf).map_err(|_| bad())?;
    let header: Map<String, Value> = serde_json::from_slice(&buf).map_err(|_| bad())?;

    // 每個張量的結尾位置不可超過檔案大小，否則代表檔案沒有下載完整
    let data = total - 8 - len;
    let end = header
        .values()
        .filter_map(|v| v.get("data_offsets")?.get(1)?.as_u64())
        .max()
        .unwrap_or(0);
    if end > data {
        return Err("INCOMPLETE_FILE".into());
    }
    Ok(header)
}

/// 確認是 LoRA，並判斷模型種類與觸發詞
pub fn inspect(header: &Map<String, Value>) -> Result<LoraHeader, String> {
    let is_down = |k: &str| k.contains("lora_down") || k.contains("lora_A") || k.contains("lora.down");
    if !header.keys().any(|k| is_down(k)) {
        return Err("NOT_LORA".into());
    }

    // 跨注意力層的輸入寬度就是文字編碼的寬度：SD 1.x 是 768，SDXL 是 2048
    let width = header.iter().find_map(|(k, v)| {
        if is_down(k) && k.contains("attn2") && k.contains("to_k") {
            v.get("shape")?.get(1)?.as_u64()
        } else {
            None
        }
    });
    let family = match width {
        Some(768) => "sd1",
        Some(2048) => "sdxl",
        _ => "unknown",
    };

    let trigger = header
        .get("__metadata__")
        .and_then(|m| m.get("modelspec.trigger_phrase"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    Ok(LoraHeader { family, trigger })
}

/// 去掉路徑與不安全的字元，只留檔名；一定以 .safetensors 結尾
pub fn safe_name(name: &str) -> Result<String, String> {
    let base = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let stem = match base.len().checked_sub(".safetensors".len()) {
        Some(i) if base.is_char_boundary(i) && base[i..].eq_ignore_ascii_case(".safetensors") => &base[..i],
        _ => return Err("NOT_SAFETENSORS".into()),
    };
    let clean: String = stem
        .chars()
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .take(80)
        .collect();
    let clean = clean.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if clean.is_empty() {
        return Err("BAD_NAME".into());
    }
    Ok(format!("{clean}.safetensors"))
}

/// 存進 dir；檔名重複時加上 -2、-3…，不覆蓋舊檔
pub fn import(dir: &Path, name: &str, bytes: &[u8]) -> Result<LoraFile, String> {
    let name = safe_name(name)?;
    let info = inspect(&read_header(bytes, bytes.len() as u64)?)?;

    let stem = name.trim_end_matches(".safetensors");
    let file = std::iter::once(name.clone())
        .chain((2..).map(|i| format!("{stem}-{i}.safetensors")))
        .find(|f| !dir.join(f).exists())
        .expect("找不到可用的檔名");
    let dest = dir.join(&file);
    // 先寫暫存檔再改名，中途失敗不會留下壞掉的 LoRA
    let part = dir.join(format!("{file}.part"));
    fs::create_dir_all(dir).map_err(|e| format!("IO: {e}"))?;
    let written = fs::write(&part, bytes).and_then(|_| fs::rename(&part, &dest));
    if let Err(e) = written {
        let _ = fs::remove_file(&part);
        return Err(format!("IO: {e}"));
    }
    Ok(describe(file, bytes.len() as u64, info))
}

fn describe(file: String, size_bytes: u64, info: LoraHeader) -> LoraFile {
    LoraFile {
        name: file.trim_end_matches(".safetensors").to_string(),
        file,
        size_bytes,
        family: info.family.into(),
        trigger: info.trigger,
    }
}

/// 列出 dir 裡所有 LoRA；壞掉的檔案略過
pub fn list(dir: &Path) -> Result<Vec<LoraFile>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| format!("IO: {e}"))?.flatten() {
        let file = entry.file_name().to_string_lossy().into_owned();
        if !file.ends_with(".safetensors") {
            continue;
        }
        let Ok(f) = fs::File::open(entry.path()) else { continue };
        let Ok(size) = f.metadata().map(|m| m.len()) else { continue };
        if let Ok(info) = read_header(f, size).and_then(|h| inspect(&h)) {
            out.push(describe(file, size, info));
        }
    }
    out.sort_by(|a, b| a.file.cmp(&b.file));
    Ok(out)
}

/// 刪除 dir 裡的一個 LoRA；檔名不可包含路徑
pub fn remove(dir: &Path, file: &str) -> Result<(), String> {
    if file.contains(['/', '\\']) || !file.ends_with(".safetensors") {
        return Err("BAD_NAME".into());
    }
    fs::remove_file(dir.join(file)).map_err(|e| format!("IO: {e}"))
}

fn loras_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::engine::data_paths(app)?.0.join("loras"))
}

/// 還原介面以 encodeURIComponent 編碼的檔名（HTTP 標頭只能放英數字）
fn percent_decode(s: &str) -> Result<String, String> {
    let mut out = Vec::with_capacity(s.len());
    let mut it = s.bytes();
    while let Some(b) = it.next() {
        if b != b'%' {
            out.push(b);
            continue;
        }
        let mut digit = || it.next().and_then(|c| (c as char).to_digit(16));
        match (digit(), digit()) {
            (Some(hi), Some(lo)) => out.push((hi * 16 + lo) as u8),
            _ => return Err("BAD_NAME".into()),
        }
    }
    String::from_utf8(out).map_err(|_| "BAD_NAME".into())
}

/// 匯入 LoRA：內容放在請求本體，檔名放在 x-file-name 標頭
#[tauri::command(async)]
pub fn lora_import(app: AppHandle, request: Request<'_>) -> Result<LoraFile, String> {
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .ok_or("BAD_NAME")?;
    let name = percent_decode(name)?;
    let dir = loras_dir(&app)?;
    match request.body() {
        InvokeBody::Raw(bytes) => import(&dir, &name, bytes),
        // 部分系統的網頁元件無法直接傳位元組，Tauri 會改用數字陣列
        InvokeBody::Json(v) => {
            let bytes: Vec<u8> = serde_json::from_value(v.clone()).map_err(|_| "NOT_SAFETENSORS")?;
            import(&dir, &name, &bytes)
        }
    }
}

#[tauri::command(async)]
pub fn lora_list(app: AppHandle) -> Result<Vec<LoraFile>, String> {
    list(&loras_dir(&app)?)
}

#[tauri::command]
pub fn lora_delete(app: AppHandle, file: String) -> Result<(), String> {
    remove(&loras_dir(&app)?, &file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lap-lora-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn safetensors(header: Value, data: usize) -> Vec<u8> {
        let h = serde_json::to_vec(&header).unwrap();
        let mut out = (h.len() as u64).to_le_bytes().to_vec();
        out.extend(h);
        out.extend(vec![0u8; data]);
        out
    }

    fn lora(width: u64) -> Vec<u8> {
        safetensors(
            json!({
                "__metadata__": { "modelspec.trigger_phrase": "mychar" },
                "lora_unet_down_blocks_0_attentions_0_transformer_blocks_0_attn2_to_k.lora_down.weight":
                    { "dtype": "F16", "shape": [1, width], "data_offsets": [0, width * 2] }
            }),
            width as usize * 2,
        )
    }

    #[test]
    fn imports_lists_and_deletes() {
        let d = dir("ok");
        let a = import(&d, "我的角色.safetensors", &lora(768)).unwrap();
        assert_eq!((a.file.as_str(), a.name.as_str()), ("我的角色.safetensors", "我的角色"));
        assert_eq!((a.family.as_str(), a.trigger.as_deref()), ("sd1", Some("mychar")));
        // 同名不覆蓋
        let b = import(&d, "我的角色.safetensors", &lora(2048)).unwrap();
        assert_eq!((b.file.as_str(), b.family.as_str()), ("我的角色-2.safetensors", "sdxl"));

        fs::write(d.join("broken.safetensors"), b"xx").unwrap();
        let mut files = list(&d).unwrap();
        files.sort_by(|x, y| x.family.cmp(&y.family));
        assert_eq!(files, [a.clone(), b]);
        remove(&d, &a.file).unwrap();
        assert_eq!(list(&d).unwrap().len(), 1);
    }

    #[test]
    fn rejects_files_that_are_not_loras() {
        let d = dir("bad");
        assert_eq!(import(&d, "a.ckpt", &lora(768)), Err("NOT_SAFETENSORS".into()));
        assert_eq!(import(&d, "a.safetensors", b"hello world"), Err("NOT_SAFETENSORS".into()));
        let checkpoint = safetensors(json!({ "model.weight": { "dtype": "F16", "shape": [1], "data_offsets": [0, 2] } }), 2);
        assert_eq!(import(&d, "a.safetensors", &checkpoint), Err("NOT_LORA".into()));
        let full = lora(768);
        assert_eq!(import(&d, "a.safetensors", &full[..full.len() - 1]), Err("INCOMPLETE_FILE".into()));
        assert_eq!(fs::read_dir(&d).unwrap().count(), 0);
    }

    #[test]
    fn file_names_cannot_escape_the_folder() {
        assert_eq!(safe_name("../../x.safetensors").unwrap(), "x.safetensors");
        assert_eq!(safe_name("C:\\a\\b?.SafeTensors").unwrap(), "b_.safetensors");
        assert!(safe_name("...safetensors").is_err());
        assert!(safe_name("動漫").is_err());
        let d = dir("esc");
        assert_eq!(remove(&d, "../x.safetensors"), Err("BAD_NAME".into()));
    }

    #[test]
    fn decodes_file_names() {
        assert_eq!(percent_decode("%E6%88%91%20a.safetensors").unwrap(), "我 a.safetensors");
        assert!(percent_decode("%E6%8").is_err());
    }

    /// 真的訓練出來的 LoRA：由「真實訓練測試」工作流程執行，需要 LAP_TRAINED_LORA（檔案路徑）
    #[test]
    #[ignore]
    fn trained_lora_can_be_imported() {
        let path = std::env::var("LAP_TRAINED_LORA").expect("LAP_TRAINED_LORA");
        let info = import(&dir("trained"), "我的角色.safetensors", &fs::read(path).unwrap()).unwrap();
        assert_eq!((info.family.as_str(), info.trigger.as_deref()), ("sd1", Some("mychar")));
    }
}
