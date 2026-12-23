# CLAUDE.md

本機 AI 繪圖（local-ai-painter）：免費開源、在使用者電腦上執行的 AI 繪圖桌面軟體。

## 與擁有者溝通
- 擁有者看不懂英文，也沒有程式背景。所有說明、PR 描述、提交訊息摘要都用**繁體中文**、白話解釋。
- 介面文字一律放在 `apps/desktop/src/i18n/zh-TW.ts`，預設繁體中文；不要在元件裡寫死文字。
- 開發者只有 Android 手機與低效能學校電腦：不可要求本機編譯或 GPU。

## 架構（詳見 docs/architecture.md）
- `packages/engine-api`：引擎介面 `EngineAdapter`、參數驗證。所有引擎都要實作它。
- `packages/mock-engine`：模擬引擎，不需 GPU 與模型，用於開發與測試。
- `packages/sdcpp-engine`：真實引擎連接器（sd-server 原生 API `/sdcpp/v1`）。
- `engines/sdcpp.json`（引擎版本鎖定）、`catalog/models.json`（模型來源、授權、大小、SHA-256；Rust 與介面共用，修改後由 verify-catalog 工作流程實際下載核對）。
- `apps/desktop`：React + TypeScript 介面（Vite），`src-tauri/` 是 Tauri 2 的 Rust 後端。
- 真實引擎是 stable-diffusion.cpp 的 `sd-server`，以 Tauri sidecar 方式啟動，介面只透過 EngineAdapter 呼叫。

## 指令
- `npm ci`：安裝
- `npm run check`：型別檢查 + 全部測試（提交前必跑）
- `npm run dev:mock`：在瀏覽器以模擬引擎開啟介面（`?delay=200`、`?fail=OUT_OF_MEMORY` 可測試慢速與錯誤）
- `npm run build:web`：建置網頁
- `cd apps/desktop/src-tauri && cargo test`：Rust 測試（需先 `npm run build:web`）
- `python training/build_notebook.py`：修改 `training/train_lora.py` 或模型清單後，重新產生 Colab 訓練筆記本（測試：`python -m unittest discover training`，需要 Pillow）
- `npm run test:real`：真實出圖測試，需要啟動中的 sd-server（見 `.github/workflows/real-generation.yml`；雲端開發環境無法下載模型，交給 GitHub Actions）

## 規則
- 一個 PR 只做一件事；沒有測試的功能不合併。
- 不可只做好看但無法生成的介面：真實引擎功能需有真實出圖測試（GitHub Actions，CPU）。
- 不訓練新模型；付費雲端服務不可成為必要條件。
- 模型只從可靠來源下載，必須記錄授權與 SHA-256。
- 引擎版本鎖定；升級需獨立 PR 並通過真實出圖測試。
