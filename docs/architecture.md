# 架構說明

```
React 介面 ──呼叫──▶ EngineAdapter（packages/engine-api）
                        ├─ MockEngine（開發與測試，不需 GPU）
                        ├─ SdCppEngine（packages/sdcpp-engine：stable-diffusion.cpp 的 sd-server，目前為 CPU 版）
                        └─ 未來引擎外掛（ONNX、ComfyUI 連線…）
Rust 後端（Tauri）：啟動與停止引擎程序（engine.rs）、模型下載與管理（models.rs）、硬體偵測（hardware.rs）；之後加入歷史紀錄
```

## 原則
1. 介面不直接碰 GPU，只透過 EngineAdapter。換引擎或後端時介面不必修改。
2. 引擎是獨立程序：當機只影響引擎，介面可自動重啟它或退回 CPU 模式。
3. 引擎以 `getCapabilities()` 回報支援的功能，介面依此顯示選項。
4. 錯誤以代碼（`EngineErrorCode`）回傳，介面翻譯成中文說明。
5. 所有資料存在本機，不收集提示詞與圖片。

## 里程碑
- M0（本次）：專案骨架、引擎介面、模擬引擎、繁中繪圖介面、CI、手機預覽網頁、Windows 打包。
- M1（完成）：接上 stable-diffusion.cpp（sd-server），CI 中以 CPU 真實出圖。
- M2 第一部分：一鍵下載模型、模型管理頁、首次啟動引導。
- M2 第二部分：硬體偵測、自動建議設定、GPU（Vulkan）加速。

## 引擎與模型的來源
- 引擎版本鎖定在 `engines/sdcpp.json`（官方 GitHub Releases，SHA-256 驗證）。`scripts/fetch-engine.mjs` 下載。
- 精選模型清單在 `catalog/models.json`（來源、授權、SHA-256）。`scripts/fetch-model.mjs` 下載。
- 桌面版啟動流程：Rust `engine_start` 找到 `engines/cpu/sd-server`，以隨機埠與一次性 API 金鑰啟動，只監聽 127.0.0.1；
  介面用 Tauri HTTP 外掛連線。模型放在使用者資料夾的 `models/checkpoints/`。
- 開發時可設定環境變數 `LAP_SD_SERVER` 指向自己的 sd-server。

## 模型下載（models.rs）
- Rust 編譯時內嵌 `catalog/models.json`，只下載清單內的模型，網址不可由介面任意指定。
- 下載先寫入 `.part`，中斷後用 HTTP Range 續傳；完成後檢查大小與 SHA-256，不符就刪除。
- 下載前檢查硬碟空間（多留 512 MB），進度以 `model-download-progress` 事件傳給介面。
- 使用者必須先勾選同意模型授權條款才能下載。
- `.github/workflows/verify-catalog.yml`：修改清單時與每週一次，實際下載每個模型核對大小與 SHA-256。
- M3：v0.1 發行。

## 硬體偵測（hardware.rs）與建議設定（apps/desktop/src/hardware/recommend.ts）
- Rust 偵測：處理器名稱與核心數、記憶體、AVX2、顯示卡與顯示記憶體（nvidia-smi；Windows 讀登錄檔；Linux 讀 /sys/class/drm）、是否裝有 Vulkan。
- 偵測失敗不會報錯，介面改用一般電腦的建議設定。硬體資訊不會上傳。
- `recommend()` 依硬體選模型、尺寸、步數；引擎不支援顯示卡時一律用 CPU 建議。
- 手機預覽可用 `?hw=gpu`、`?hw=low` 模擬不同電腦。Windows 上的偵測指令由 Windows 工作流程實際執行測試。
