//! 硬體偵測：CPU、記憶體、顯示卡與顯示記憶體（VRAM），用來建議模型與畫圖設定。
//!
//! 偵測失敗時不會報錯，只會回傳「不知道」（None 或空清單），介面會改用保守的建議。
//! 不會把任何硬體資訊傳到網路上。

use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::process::Command;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    /// nvidia、amd、intel、apple、other
    pub vendor: String,
    pub vram_mb: Option<u64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub os: String,
    pub arch: String,
    pub cpu_name: String,
    pub physical_cores: Option<usize>,
    pub logical_cores: usize,
    pub total_ram_mb: u64,
    pub available_ram_mb: u64,
    /// CPU 是否支援 AVX2（沒有的話 CPU 畫圖會更慢）
    pub avx2: bool,
    pub gpus: Vec<GpuInfo>,
    /// 系統是否裝有 Vulkan（顯示卡加速需要）
    pub vulkan_runtime: bool,
}

/// 依名稱判斷顯示卡廠牌
pub fn vendor_of(name: &str) -> &'static str {
    let n = name.to_lowercase();
    if ["nvidia", "geforce", "quadro", "rtx", "gtx", "tesla"].iter().any(|k| n.contains(k)) {
        "nvidia"
    } else if ["amd", "radeon", "ati "].iter().any(|k| n.contains(k)) {
        "amd"
    } else if n.contains("intel") || n.contains("arc ") {
        "intel"
    } else if n.contains("apple") {
        "apple"
    } else {
        "other"
    }
}

/// 不是真正顯示卡的虛擬裝置（遠端桌面、基本顯示驅動程式等）
fn is_virtual(name: &str) -> bool {
    let n = name.to_lowercase();
    ["basic display", "basic render", "remote display", "virtual", "parsec", "citrix", "mirror"]
        .iter()
        .any(|k| n.contains(k))
}

/// 解析 `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`
pub fn parse_nvidia_smi(out: &str) -> Vec<GpuInfo> {
    out.lines()
        .filter_map(|line| {
            let (name, mem) = line.rsplit_once(',')?;
            let name = name.trim();
            if name.is_empty() {
                return None;
            }
            Some(GpuInfo {
                name: name.to_string(),
                vendor: "nvidia".into(),
                vram_mb: mem.trim().parse::<f64>().ok().map(|m| m as u64),
            })
        })
        .collect()
}

/// Windows 登錄檔記錄的顯示記憶體：可能是數字，或 4/8 個位元組（little endian）
fn registry_bytes(v: &Value) -> Option<u64> {
    match v {
        Value::Number(n) => n.as_u64().or_else(|| n.as_i64().map(|i| i as u64)),
        Value::Array(bytes) if !bytes.is_empty() && bytes.len() <= 8 => {
            let mut out = 0u64;
            for (i, b) in bytes.iter().enumerate() {
                out |= (b.as_u64()? & 0xff) << (8 * i);
            }
            Some(out)
        }
        _ => None,
    }
}

/// 解析 Windows PowerShell 回傳的 JSON（見 WINDOWS_GPU_SCRIPT）
pub fn parse_windows_gpus(json: &str) -> Vec<GpuInfo> {
    let v: Value = match serde_json::from_str(json.trim()) {
        Ok(v) => v,
        Err(_) => return vec![],
    };
    let items = match v {
        Value::Array(a) => a,
        obj @ Value::Object(_) => vec![obj],
        _ => return vec![],
    };
    let mut gpus: Vec<GpuInfo> = vec![];
    for it in items {
        let Some(name) = it.get("Name").and_then(Value::as_str).map(str::trim) else { continue };
        if name.is_empty() || is_virtual(name) || gpus.iter().any(|g| g.name == name) {
            continue;
        }
        let bytes = it
            .get("Q")
            .and_then(registry_bytes)
            .or_else(|| it.get("M").and_then(registry_bytes))
            .filter(|b| *b > 0);
        gpus.push(GpuInfo {
            name: name.to_string(),
            vendor: vendor_of(name).into(),
            vram_mb: bytes.map(|b| b / 1024 / 1024),
        });
    }
    gpus
}

/// 讀取登錄檔中的顯示卡名稱與顯示記憶體（WMI 的 AdapterRAM 最多只能表示 4 GB，所以讀登錄檔）
const WINDOWS_GPU_SCRIPT: &str = r#"$ErrorActionPreference='SilentlyContinue'
$k='HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*'
$r=@(Get-ItemProperty $k | Where-Object { $_.DriverDesc } | ForEach-Object {
  [pscustomobject]@{ Name=$_.DriverDesc; Q=$_.'HardwareInformation.qwMemorySize'; M=$_.'HardwareInformation.MemorySize' } })
ConvertTo-Json -InputObject $r -Compress"#;

fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let mut c = Command::new(cmd);
    c.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW：不要跳出黑色視窗
    }
    let out = c.output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Linux：從 /sys/class/drm 讀取顯示卡廠牌（AMD 可讀到顯示記憶體）
fn linux_gpus(drm: &Path) -> Vec<GpuInfo> {
    let mut gpus = vec![];
    let Ok(entries) = std::fs::read_dir(drm) else { return gpus };
    let mut names: Vec<_> = entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    for n in names {
        if !n.starts_with("card") || n.contains('-') {
            continue;
        }
        let dev = drm.join(&n).join("device");
        let vendor = match std::fs::read_to_string(dev.join("vendor")).unwrap_or_default().trim() {
            "0x10de" => "nvidia",
            "0x1002" => "amd",
            "0x8086" => "intel",
            _ => continue,
        };
        let vram_mb = std::fs::read_to_string(dev.join("mem_info_vram_total"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .map(|b| b / 1024 / 1024);
        let label = match vendor {
            "nvidia" => "NVIDIA GPU",
            "amd" => "AMD GPU",
            _ => "Intel GPU",
        };
        gpus.push(GpuInfo { name: label.into(), vendor: vendor.into(), vram_mb });
    }
    gpus
}

/// 合併多個來源：nvidia-smi 的資料最準確，取代同廠牌的其他結果
pub fn merge_gpus(nvidia: Vec<GpuInfo>, others: Vec<GpuInfo>) -> Vec<GpuInfo> {
    let mut out = nvidia.clone();
    for g in others {
        if !nvidia.is_empty() && g.vendor == "nvidia" {
            continue;
        }
        out.push(g);
    }
    out
}

fn detect_gpus() -> Vec<GpuInfo> {
    let nvidia = run("nvidia-smi", &["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])
        .map(|s| parse_nvidia_smi(&s))
        .unwrap_or_default();
    let others = if cfg!(windows) {
        run("powershell", &["-NoProfile", "-NonInteractive", "-Command", WINDOWS_GPU_SCRIPT])
            .map(|s| parse_windows_gpus(&s))
            .unwrap_or_default()
    } else if cfg!(target_os = "linux") {
        linux_gpus(Path::new("/sys/class/drm"))
    } else {
        vec![]
    };
    merge_gpus(nvidia, others)
}

fn vulkan_runtime() -> bool {
    let candidates: &[&str] = if cfg!(windows) {
        &[r"C:\Windows\System32\vulkan-1.dll"]
    } else if cfg!(target_os = "linux") {
        &[
            "/usr/lib/x86_64-linux-gnu/libvulkan.so.1",
            "/usr/lib64/libvulkan.so.1",
            "/usr/lib/libvulkan.so.1",
            "/lib/x86_64-linux-gnu/libvulkan.so.1",
        ]
    } else {
        &[]
    };
    candidates.iter().any(|p| Path::new(p).is_file())
}

fn avx2() -> bool {
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        std::arch::is_x86_feature_detected!("avx2")
    }
    #[cfg(not(any(target_arch = "x86", target_arch = "x86_64")))]
    {
        false
    }
}

pub fn detect() -> HardwareInfo {
    let sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_memory(MemoryRefreshKind::everything())
            .with_cpu(CpuRefreshKind::nothing()),
    )
    .ok();
    let (cpu_name, logical, total, avail) = match &sys {
        Some(s) => (
            s.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default(),
            s.cpus().len(),
            s.total_memory(),
            s.available_memory(),
        ),
        None => (String::new(), 0, 0, 0),
    };
    HardwareInfo {
        os: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        cpu_name,
        physical_cores: System::physical_core_count().ok(),
        logical_cores: logical.max(std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1)),
        total_ram_mb: total / 1024 / 1024,
        available_ram_mb: avail / 1024 / 1024,
        avx2: avx2(),
        gpus: detect_gpus(),
        vulkan_runtime: vulkan_runtime(),
    }
}

/// 偵測硬體（在背景執行，不會卡住介面）
#[tauri::command]
pub async fn hardware_info() -> Result<HardwareInfo, String> {
    tauri::async_runtime::spawn_blocking(detect).await.map_err(|e| format!("UNKNOWN: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nvidia_smi() {
        let g = parse_nvidia_smi("NVIDIA GeForce RTX 3060, 12288\nNVIDIA GeForce GTX 1650, 4096\n\n");
        assert_eq!(g.len(), 2);
        assert_eq!(g[0].name, "NVIDIA GeForce RTX 3060");
        assert_eq!(g[0].vram_mb, Some(12288));
        assert_eq!(g[1].vram_mb, Some(4096));
        assert!(parse_nvidia_smi("garbage").is_empty());
    }

    #[test]
    fn parses_windows_registry_json() {
        let json = r#"[
          {"Name":"NVIDIA GeForce RTX 4070","Q":12878610432,"M":null},
          {"Name":"Intel(R) UHD Graphics 630","Q":null,"M":[0,0,0,64]},
          {"Name":"Microsoft Basic Display Adapter","Q":null,"M":null},
          {"Name":"NVIDIA GeForce RTX 4070","Q":12878610432,"M":null}
        ]"#;
        let g = parse_windows_gpus(json);
        assert_eq!(g.len(), 2, "{g:?}");
        assert_eq!(g[0].vendor, "nvidia");
        assert_eq!(g[0].vram_mb, Some(12282));
        assert_eq!(g[1].vendor, "intel");
        assert_eq!(g[1].vram_mb, Some(1024));
        // PowerShell 只有一個結果時可能回傳物件而不是陣列
        let one = parse_windows_gpus(r#"{"Name":"AMD Radeon RX 6600","Q":8573157376}"#);
        assert_eq!(one, vec![GpuInfo { name: "AMD Radeon RX 6600".into(), vendor: "amd".into(), vram_mb: Some(8176) }]);
        assert!(parse_windows_gpus("").is_empty());
        assert!(parse_windows_gpus("[]").is_empty());
    }

    #[test]
    fn nvidia_smi_overrides_other_nvidia_entries() {
        let smi = parse_nvidia_smi("NVIDIA GeForce RTX 3080, 10240");
        let reg = vec![
            GpuInfo { name: "NVIDIA GeForce RTX 3080".into(), vendor: "nvidia".into(), vram_mb: Some(4095) },
            GpuInfo { name: "Intel UHD".into(), vendor: "intel".into(), vram_mb: None },
        ];
        let g = merge_gpus(smi, reg);
        assert_eq!(g.len(), 2);
        assert_eq!(g[0].vram_mb, Some(10240));
        assert_eq!(g[1].vendor, "intel");
    }

    #[test]
    fn vendor_detection() {
        assert_eq!(vendor_of("NVIDIA GeForce GTX 1060"), "nvidia");
        assert_eq!(vendor_of("AMD Radeon(TM) Graphics"), "amd");
        assert_eq!(vendor_of("Intel(R) Iris(R) Xe Graphics"), "intel");
        assert_eq!(vendor_of("Something Else"), "other");
    }

    #[test]
    fn reads_linux_drm() {
        let dir = std::env::temp_dir().join(format!("lap-drm-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for (card, vendor, vram) in [("card0", "0x1002", Some("8589934592")), ("card1", "0x8086", None)] {
            let dev = dir.join(card).join("device");
            std::fs::create_dir_all(&dev).unwrap();
            std::fs::write(dev.join("vendor"), format!("{vendor}\n")).unwrap();
            if let Some(v) = vram {
                std::fs::write(dev.join("mem_info_vram_total"), v).unwrap();
            }
        }
        std::fs::create_dir_all(dir.join("card0-HDMI-A-1")).unwrap();
        let g = linux_gpus(&dir);
        assert_eq!(g.len(), 2);
        assert_eq!((g[0].vendor.as_str(), g[0].vram_mb), ("amd", Some(8192)));
        assert_eq!((g[1].vendor.as_str(), g[1].vram_mb), ("intel", None));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 在 GitHub Actions 的 Windows 電腦上確認 PowerShell 偵測指令真的能執行
    #[cfg(windows)]
    #[test]
    fn windows_gpu_script_runs() {
        let out = run("powershell", &["-NoProfile", "-NonInteractive", "-Command", WINDOWS_GPU_SCRIPT])
            .expect("PowerShell 應該能執行");
        let v: Value = serde_json::from_str(out.trim()).expect("應該回傳 JSON");
        assert!(v.is_array(), "{out}");
        println!("Windows 顯示卡：{:?}", parse_windows_gpus(&out));
    }

    #[test]
    fn detects_this_machine() {
        let h = detect();
        assert!(h.total_ram_mb > 0);
        assert!(h.logical_cores > 0);
        assert!(h.available_ram_mb <= h.total_ram_mb);
        println!("{h:?}");
    }
}
