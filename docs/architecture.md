# 架構說明

```
React 介面 ──呼叫──▶ EngineAdapter（packages/engine-api）
                        ├─ MockEngine（開發與測試，不需 GPU）
                        ├─ SdCppEngine（stable-diffusion.cpp 的 sd-server，CPU / Vulkan / CUDA / Metal）【里程碑 M1】
                        └─ 未來引擎外掛（ONNX、ComfyUI 連線…）
Rust 後端（Tauri）：啟動與監控引擎程序、模型下載與驗證、硬體偵測、歷史紀錄
```

## 原則
1. 介面不直接碰 GPU，只透過 EngineAdapter。換引擎或後端時介面不必修改。
2. 引擎是獨立程序：當機只影響引擎，介面可自動重啟它或退回 CPU 模式。
3. 引擎以 `getCapabilities()` 回報支援的功能，介面依此顯示選項。
4. 錯誤以代碼（`EngineErrorCode`）回傳，介面翻譯成中文說明。
5. 所有資料存在本機，不收集提示詞與圖片。

## 里程碑
- M0（本次）：專案骨架、引擎介面、模擬引擎、繁中繪圖介面、CI、手機預覽網頁、Windows 打包。
- M1：接上 stable-diffusion.cpp（sd-server），CI 中以 CPU 真實出圖。
- M2：MVP 功能（模型清單與下載、硬體偵測、首次啟動精靈、歷史紀錄存檔）。
- M3：v0.1 發行。
