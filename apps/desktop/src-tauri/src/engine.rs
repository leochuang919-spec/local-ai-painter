//! 引擎管理：啟動、監控與停止 stable-diffusion.cpp 的 sd-server。
//!
//! - sd-server 是獨立程序，只監聽 127.0.0.1 的隨機埠，並以一次性 API 金鑰保護。
//! - 引擎當機只會結束引擎程序，介面不受影響，可再次啟動。
//! - 執行檔位置：環境變數 LAP_SD_SERVER / LAP_SD_SERVER_VULKAN（開發用），
//!   或安裝目錄的 engines/cpu/ 與 engines/vulkan/。
//! - 顯示卡加速：mode = auto（有合適顯示卡就用）、gpu（優先用顯示卡）、cpu（只用 CPU）。
//!   顯示卡版啟動失敗時自動改用 CPU 版，並回報原因（fallback_reason）。

use serde::Serialize;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

use crate::hardware::HardwareInfo;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    pub base_url: String,
    pub api_key: String,
    pub backend: String,
    pub models_dir: String,
    pub log_file: String,
    /// 原本想用顯示卡、但失敗改用 CPU 時的原因
    pub fallback_reason: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EnginePaths {
    pub models_dir: String,
    pub log_file: String,
}

struct Running {
    child: Child,
    info: EngineInfo,
}

#[derive(Default)]
pub struct EngineState(Mutex<Option<Running>>);

impl EngineState {
    /// 停止引擎（程式結束時呼叫）
    pub fn stop(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut r) = guard.take() {
                let _ = r.child.kill();
                let _ = r.child.wait();
            }
        }
    }
}

pub fn binary_name() -> &'static str {
    if cfg!(windows) {
        "sd-server.exe"
    } else {
        "sd-server"
    }
}

/// 依序找出第一個存在的執行檔
pub fn find_binary(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| p.is_file()).cloned()
}

/// 桌面程式畫面的來源（Origin）。Tauri 的 HTTP 外掛會帶上這個標頭，
/// sd-server 預設會以 403 拒絕不認識的來源，所以要明確允許。
/// macOS／Linux 是 tauri://localhost，Windows 是 http(s)://tauri.localhost。
pub const APP_ORIGINS: &str = "tauri://localhost,http://tauri.localhost,https://tauri.localhost";

/// sd-server 的啟動參數
pub fn server_args(port: u16, models_dir: &Path, key_file: &Path, output_dir: &Path) -> Vec<OsString> {
    vec![
        "--listen-ip".into(),
        "127.0.0.1".into(),
        "--listen-port".into(),
        port.to_string().into(),
        "--model-dir".into(),
        models_dir.as_os_str().to_owned(),
        "--api-key-file".into(),
        key_file.as_os_str().to_owned(),
        "--output-dir".into(),
        output_dir.as_os_str().to_owned(),
        "--no-media-view".into(),
        "--cors-origins".into(),
        APP_ORIGINS.into(),
    ]
}

/// 自動模式下是否使用顯示卡：要有 Vulkan，且有一張 4 GB 以上顯示記憶體的顯示卡
pub fn auto_wants_gpu(h: &HardwareInfo) -> bool {
    h.vulkan_runtime
        && h.gpus
            .iter()
            .any(|g| matches!(g.vendor.as_str(), "nvidia" | "amd" | "intel") && g.vram_mb.unwrap_or(0) >= 4096)
}

/// Vulkan 版引擎找不到可用的顯示卡時，會默默改用 CPU；從紀錄判斷
pub fn vulkan_unusable(log: &str) -> bool {
    log.contains("ggml_vulkan: No devices found")
}

const NO_GPU_DEVICE: &str = "vulkan: 沒有找到可用的顯示卡";

/// 決定要依序嘗試哪些引擎（後端名稱、執行檔）
pub fn start_plan(
    mode: &str,
    wants_gpu: bool,
    vulkan: Option<PathBuf>,
    cpu: Option<PathBuf>,
) -> Vec<(&'static str, PathBuf)> {
    let use_gpu = match mode {
        "gpu" => true,
        "cpu" => false,
        _ => wants_gpu,
    };
    let mut plan = Vec::new();
    if use_gpu {
        if let Some(v) = vulkan {
            plan.push(("vulkan", v));
        }
    }
    if let Some(c) = cpu {
        plan.push(("cpu", c));
    }
    plan
}

/// 向作業系統要一個目前沒被使用的埠
pub fn free_port() -> io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}

/// 產生 32 位十六進位的隨機金鑰
pub fn random_key() -> Result<String, String> {
    let mut buf = [0u8; 16];
    getrandom::fill(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

fn write_private(path: &Path, contents: &str) -> io::Result<()> {
    fs::write(path, contents)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

fn tail(path: &Path, max: usize) -> String {
    let text = fs::read_to_string(path).unwrap_or_default();
    let start = text.len().saturating_sub(max);
    let start = (start..text.len()).find(|&i| text.is_char_boundary(i)).unwrap_or(text.len());
    text[start..].to_string()
}

/// 等待伺服器開始接受連線；引擎提早結束時立即回報
fn wait_ready(child: &mut Child, port: u16, timeout: Duration) -> Result<(), String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("引擎提早結束（{status}）"));
        }
        if TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    Err("引擎在時間內沒有回應".into())
}

/// 啟動 sd-server 程序，輸出寫入 log
pub fn spawn_server(
    binary: &Path,
    port: u16,
    models_dir: &Path,
    key_file: &Path,
    work_dir: &Path,
    log: fs::File,
) -> io::Result<Child> {
    let mut cmd = Command::new(binary);
    cmd.args(server_args(port, models_dir, key_file, &work_dir.join("output")))
        .current_dir(work_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log.try_clone()?))
        .stderr(Stdio::from(log));
    #[cfg(target_os = "linux")]
    if let Some(dir) = binary.parent() {
        cmd.env("LD_LIBRARY_PATH", dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
}

pub(crate) fn data_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let models = data.join("models");
    for sub in ["checkpoints", "loras", "vae"] {
        fs::create_dir_all(models.join(sub)).map_err(|e| e.to_string())?;
    }
    let engine_dir = data.join("engine");
    fs::create_dir_all(&engine_dir).map_err(|e| e.to_string())?;
    Ok((models, engine_dir))
}

#[tauri::command]
pub fn engine_paths(app: AppHandle) -> Result<EnginePaths, String> {
    let (models, engine_dir) = data_paths(&app)?;
    Ok(EnginePaths {
        models_dir: models.to_string_lossy().into(),
        log_file: engine_dir.join("sd-server.log").to_string_lossy().into(),
    })
}

/// 啟動一個引擎程序，成功時回傳程序與埠
fn start_one(binary: &Path, models: &Path, key_file: &Path, engine_dir: &Path, log_file: &Path) -> Result<(Child, u16), String> {
    let log = fs::File::create(log_file).map_err(|e| e.to_string())?;
    let port = free_port().map_err(|e| e.to_string())?;
    let mut child = spawn_server(binary, port, models, key_file, engine_dir, log).map_err(|e| e.to_string())?;
    if let Err(e) = wait_ready(&mut child, port, Duration::from_secs(90)) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("{e}\n{}", tail(log_file, 2000)));
    }
    Ok((child, port))
}

/// 啟動引擎（已在執行則直接回傳連線資訊）。mode：auto、gpu、cpu
#[tauri::command]
pub async fn engine_start(
    app: AppHandle,
    state: State<'_, EngineState>,
    mode: Option<String>,
) -> Result<EngineInfo, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(r) = guard.as_mut() {
        if matches!(r.child.try_wait(), Ok(None)) {
            return Ok(r.info.clone());
        }
        *guard = None;
    }

    let res = app.path().resource_dir().ok();
    let pick = |env: &str, sub: &str| {
        let mut c = Vec::new();
        if let Some(p) = std::env::var_os(env) {
            c.push(PathBuf::from(p));
        }
        if let Some(r) = &res {
            c.push(r.join("engines").join(sub).join(binary_name()));
        }
        find_binary(&c)
    };
    let mode = mode.unwrap_or_else(|| "auto".into());
    let wants_gpu = mode == "auto" && auto_wants_gpu(&crate::hardware::detect());
    let plan = start_plan(&mode, wants_gpu, pick("LAP_SD_SERVER_VULKAN", "vulkan"), pick("LAP_SD_SERVER", "cpu"));
    if plan.is_empty() {
        return Err("ENGINE_NOT_BUNDLED".into());
    }

    let (models, engine_dir) = data_paths(&app)?;
    let key = random_key()?;
    let key_file = engine_dir.join("api-key");
    write_private(&key_file, &key).map_err(|e| e.to_string())?;
    let log_file = engine_dir.join("sd-server.log");

    let mut failures: Vec<String> = Vec::new();
    for (backend, binary) in plan {
        match start_one(&binary, &models, &key_file, &engine_dir, &log_file) {
            Ok((mut child, _)) if backend == "vulkan" && vulkan_unusable(&tail(&log_file, 20_000)) => {
                let _ = child.kill();
                let _ = child.wait();
                failures.push(NO_GPU_DEVICE.into());
            }
            Ok((child, port)) => {
                let info = EngineInfo {
                    base_url: format!("http://127.0.0.1:{port}"),
                    api_key: key,
                    backend: backend.into(),
                    models_dir: models.to_string_lossy().into(),
                    log_file: log_file.to_string_lossy().into(),
                    fallback_reason: (!failures.is_empty()).then(|| failures.join("\n")),
                };
                *guard = Some(Running { child, info: info.clone() });
                return Ok(info);
            }
            Err(e) => {
                // 保留失敗紀錄，方便回報問題
                let _ = fs::copy(&log_file, engine_dir.join(format!("sd-server-{backend}-failed.log")));
                failures.push(format!("{backend}: {e}"));
            }
        }
    }
    Err(format!("ENGINE_START_FAILED: {}", failures.join("\n")))
}

/// 目前引擎的連線資訊。Vulkan 版在第一次畫圖時才會初始化顯示卡，
/// 若紀錄顯示找不到顯示卡（實際用 CPU 在畫），就把狀態改成 CPU 並回報原因。
#[tauri::command]
pub fn engine_info(state: State<'_, EngineState>) -> Result<Option<EngineInfo>, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    Ok(guard.as_mut().map(|r| {
        if r.info.backend == "vulkan" && vulkan_unusable(&tail(Path::new(&r.info.log_file), 200_000)) {
            r.info.backend = "cpu".into();
            r.info.fallback_reason = Some(NO_GPU_DEVICE.into());
        }
        r.info.clone()
    }))
}

/// 停止引擎後用新的模式重新啟動（切換顯示卡／CPU 時使用）
#[tauri::command]
pub async fn engine_restart(
    app: AppHandle,
    state: State<'_, EngineState>,
    mode: Option<String>,
) -> Result<EngineInfo, String> {
    state.stop();
    engine_start(app, state, mode).await
}

#[tauri::command]
pub fn engine_stop(state: State<'_, EngineState>) {
    state.stop();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_first_existing_binary() {
        let dir = std::env::temp_dir().join(format!("lap-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let real = dir.join(binary_name());
        fs::write(&real, b"x").unwrap();
        let found = find_binary(&[dir.join("missing"), real.clone()]);
        assert_eq!(found, Some(real));
        assert_eq!(find_binary(&[dir.join("missing")]), None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn builds_local_only_server_args() {
        let args = server_args(4321, Path::new("/m"), Path::new("/k"), Path::new("/o"));
        let s: Vec<String> = args.iter().map(|a| a.to_string_lossy().into()).collect();
        assert_eq!(&s[0..4], ["--listen-ip", "127.0.0.1", "--listen-port", "4321"]);
        assert!(s.windows(2).any(|w| w == ["--model-dir", "/m"]));
        assert!(s.windows(2).any(|w| w == ["--api-key-file", "/k"]));
        assert!(s.windows(2).any(|w| w == ["--cors-origins", APP_ORIGINS]));
        assert!(APP_ORIGINS.split(',').any(|o| o == "tauri://localhost"));
        assert!(APP_ORIGINS.split(',').any(|o| o == "http://tauri.localhost"));
    }

    fn hw(vulkan: bool, gpus: Vec<(&str, Option<u64>)>) -> HardwareInfo {
        HardwareInfo {
            os: "windows".into(),
            arch: "x86_64".into(),
            cpu_name: String::new(),
            physical_cores: None,
            logical_cores: 4,
            total_ram_mb: 16384,
            available_ram_mb: 8000,
            avx2: true,
            gpus: gpus
                .into_iter()
                .map(|(v, m)| crate::hardware::GpuInfo { name: v.into(), vendor: v.into(), vram_mb: m })
                .collect(),
            vulkan_runtime: vulkan,
        }
    }

    #[test]
    fn auto_mode_uses_gpu_only_when_suitable() {
        assert!(auto_wants_gpu(&hw(true, vec![("nvidia", Some(8192))])));
        assert!(!auto_wants_gpu(&hw(false, vec![("nvidia", Some(8192))])), "沒有 Vulkan");
        assert!(!auto_wants_gpu(&hw(true, vec![("intel", Some(128))])), "內建顯示卡記憶體太小");
        assert!(!auto_wants_gpu(&hw(true, vec![("nvidia", None)])), "不知道顯示記憶體大小");
        assert!(!auto_wants_gpu(&hw(true, vec![])));
    }

    #[test]
    fn start_plan_falls_back_to_cpu() {
        let v = Some(PathBuf::from("v"));
        let c = Some(PathBuf::from("c"));
        let names = |p: Vec<(&'static str, PathBuf)>| p.into_iter().map(|(b, _)| b).collect::<Vec<_>>();
        assert_eq!(names(start_plan("auto", true, v.clone(), c.clone())), ["vulkan", "cpu"]);
        assert_eq!(names(start_plan("auto", false, v.clone(), c.clone())), ["cpu"]);
        assert_eq!(names(start_plan("gpu", false, v.clone(), c.clone())), ["vulkan", "cpu"]);
        assert_eq!(names(start_plan("cpu", true, v.clone(), c.clone())), ["cpu"]);
        assert_eq!(names(start_plan("gpu", true, None, c.clone())), ["cpu"], "沒有附顯示卡版");
        assert_eq!(names(start_plan("gpu", true, v.clone(), None)), ["vulkan"]);
        assert!(start_plan("auto", false, v, None).is_empty());
    }

    #[test]
    fn falls_back_when_first_engine_exits_early() {
        // 模擬顯示卡版一啟動就結束：start_one 應回報失敗
        let dir = std::env::temp_dir().join(format!("lap-fb-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let bad = if cfg!(windows) { PathBuf::from(r"C:\Windows\System32\whoami.exe") } else { PathBuf::from("/bin/true") };
        let err = start_one(&bad, &dir, &dir.join("k"), &dir, &dir.join("log")).unwrap_err();
        assert!(err.contains("提早結束"), "{err}");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn detects_vulkan_without_devices() {
        assert!(vulkan_unusable("ggml_vulkan: No devices found.\n[INFO] loading model"));
        assert!(!vulkan_unusable("ggml_vulkan: Found 1 Vulkan devices:\nggml_vulkan: 0 = NVIDIA GeForce RTX 3060"));
    }

    #[test]
    fn random_keys_are_hex_and_unique() {
        let a = random_key().unwrap();
        let b = random_key().unwrap();
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn free_port_is_bindable() {
        // 其他測試同時也在開埠，偶爾會剛好被搶走，所以多試幾次
        let ok = (0..5).any(|_| {
            let port = free_port().unwrap();
            port > 0 && TcpListener::bind(("127.0.0.1", port)).is_ok()
        });
        assert!(ok);
    }

    /// 真實引擎測試：需要 LAP_SD_SERVER（sd-server 路徑）與 LAP_MODELS_DIR。
    /// 由「真實出圖測試」工作流程執行：cargo test -- --ignored real_engine
    #[test]
    #[ignore]
    fn real_engine_starts_and_requires_api_key() {
        use std::io::{Read, Write};
        let binary = PathBuf::from(std::env::var("LAP_SD_SERVER").expect("LAP_SD_SERVER"));
        let models = PathBuf::from(std::env::var("LAP_MODELS_DIR").expect("LAP_MODELS_DIR"));
        let work = std::env::temp_dir().join(format!("lap-real-{}", std::process::id()));
        fs::create_dir_all(&work).unwrap();
        let key = random_key().unwrap();
        let key_file = work.join("api-key");
        write_private(&key_file, &key).unwrap();
        let log_file = work.join("sd-server.log");
        let port = free_port().unwrap();
        let mut child = spawn_server(&binary, port, &models, &key_file, &work, fs::File::create(&log_file).unwrap()).unwrap();
        let ready = wait_ready(&mut child, port, Duration::from_secs(60));
        let get_from = |auth: Option<&str>, origin: Option<&str>| -> String {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let auth = auth.map(|k| format!("Authorization: Bearer {k}\r\n")).unwrap_or_default();
            let origin = origin.map(|o| format!("Origin: {o}\r\n")).unwrap_or_default();
            write!(s, "GET /sdcpp/v1/model-files HTTP/1.1\r\nHost: 127.0.0.1\r\n{auth}{origin}Connection: close\r\n\r\n").unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        };
        let get = |auth: Option<&str>| get_from(auth, None);
        // 桌面程式的請求會帶 Origin 標頭（macOS：tauri://localhost，Windows：http://tauri.localhost）
        let result = ready.map(|_| {
            (
                get(Some(&key)),
                get(None),
                get_from(Some(&key), Some("tauri://localhost")),
                get_from(Some(&key), Some("http://tauri.localhost")),
                get_from(Some(&key), Some("https://evil.example")),
            )
        });
        let _ = child.kill();
        let _ = child.wait();
        let (ok, denied, mac, win, evil) = result.unwrap_or_else(|e| panic!("{e}\n{}", tail(&log_file, 4000)));
        assert!(mac.starts_with("HTTP/1.1 200"), "macOS 來源被拒絕：{mac}");
        assert!(win.starts_with("HTTP/1.1 200"), "Windows 來源被拒絕：{win}");
        assert!(evil.starts_with("HTTP/1.1 403"), "其他網站應被拒絕：{evil}");
        assert!(ok.starts_with("HTTP/1.1 200"), "{ok}");
        assert!(ok.contains("v1-5-pruned-emaonly"), "{ok}");
        assert!(denied.starts_with("HTTP/1.1 401"), "{denied}");
    }

    #[test]
    fn wait_ready_detects_listening_server_and_early_exit() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut sleeper = Command::new(if cfg!(windows) { "cmd" } else { "sleep" })
            .args(if cfg!(windows) { vec!["/C", "timeout", "5"] } else { vec!["5"] })
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        assert!(wait_ready(&mut sleeper, port, Duration::from_secs(5)).is_ok());
        let _ = sleeper.kill();
        let _ = sleeper.wait();
        drop(listener);

        let mut quick = Command::new(if cfg!(windows) { "cmd" } else { "true" })
            .args(if cfg!(windows) { vec!["/C", "exit", "0"] } else { vec![] })
            .spawn()
            .unwrap();
        let port = free_port().unwrap();
        let err = wait_ready(&mut quick, port, Duration::from_secs(5)).unwrap_err();
        assert!(err.contains("提早結束"));
    }
}
