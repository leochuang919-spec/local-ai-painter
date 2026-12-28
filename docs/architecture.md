# 架構說明

```
React 介面 ──呼叫──▶ EngineAdapter（packages/engine-api）
                        ├─ MockEngine（開發與測試，不需 GPU）
                        ├─ SdCppEngine（packages/sdcpp-engine：stable-diffusion.cpp 的 sd-server，目前為 CPU 版）
                        └─ 未來引擎外掛（ONNX、ComfyUI 連線…）
Rust 後端（Tauri）：啟動與停止引擎程序（engine.rs）、模型下載與管理（models.rs）；之後加入硬體偵測、歷史紀錄
```

## 原則
1. 介面不直接碰 GPU，只透過 EngineAdapter。換引擎或後端時介面不必修改。
2. 引擎是獨立程序：當機只影響引擎，介面可自動重啟它或退回 CPU 模式。
3. 引擎以 `getCapabilities()` 回報支援的功能，介面依此顯示選項。
4. 錯誤以代碼（`EngineErrorCode`）回傳，介面翻譯成中文說明。
5. 資料存在本機，不收集提示詞與圖片。只有使用者自己登入帳號時，才備份到他自己的 Google 雲端硬碟；不登入也能使用全部繪圖功能。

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
- 模型可附 `recommended`（建議取樣器、步數、CFG、尺寸、提示詞開頭、負面提示詞），顯示在模型卡上並可一鍵複製。
  有建議設定的模型會在 `real-generation.yml` 的 recommended 工作裡用該設定真的畫一張 512×512（`tests/real/recommended.test.ts`），
  並檢查圖片不是灰灰的（VAE 錯誤時常見）。
- 下載後的檔名由清單的 `file` 決定，要能讓 `guessFamily` 判斷出正確種類（例如檔名含 `sd15`），有測試檢查。
- 動漫模型：AAM AnyLoRA Anime Mix（Lykon/AnyLoRA）、Counterfeit V2.5 fp16（gsdf/Counterfeit-V2.5），皆為 CreativeML OpenRAIL-M、內含 VAE 的單一檔案。
- M3：v0.1 發行。

## 繪圖頁（App.tsx、draw/、components/）
- 版面：近期縮圖列、大圖（Viewer）、提示詞與中文詞彙按鈕、畫風、模型卡片（ModelHub）、尺寸、負面提示詞，底部固定生成列與進階設定。
- 選模型時 `applyModel` 會套用該模型的 `recommended`；使用者自己改過的負面提示詞會保留。
- 送出時 `composePrompt` 組成「畫質詞 + 使用者的描述 + 畫風詞」。圖片的 `params` 記錄實際送出的完整提示詞，
  `input` 記錄使用者輸入的內容，「套用設定」用後者還原。
- 目前的模型只懂英文，所以詞彙按鈕顯示中文、寫入英文；提示詞含中文時會提醒。
- 模型卡片的縮圖都是本專案用該模型自己畫的，不使用其他網站的圖片或商標。

## 對話頁（chat/）
- `understand.ts` 用 `lexicon.ts` 的中文詞庫把一句話轉成英文提示詞，並在目前的 `Scene` 上加、換、拿掉東西；全部在本機執行，沒有語言模型。
  聽不懂的字會列在回覆裡，完全聽不懂時不會生成。要增加詞彙只需改 `lexicon.ts`。
- 小修改用 `initImage` 加 `strength` 拿上一張圖接著改（sd-server 的 `init_image`）；換場景、主角或尺寸時重畫。
- 對話存在 localStorage 的 `lap.chat.v1`，只記圖片識別碼，圖本身在歷史紀錄。

## 帳號與同步（account.rs、src/account/）
- 雲端是每個使用者自己的 Google 雲端硬碟，本專案沒有伺服器，也沒有費用。設定方法見 `docs/google-login.md`。
  `catalog/google.json` 沒有用戶端 ID 時，桌面版不顯示「帳號」頁。
- 登入（Rust）：系統瀏覽器 + OAuth PKCE，結果送回 127.0.0.1 的隨機埠。權限只有 `drive.file`。
  長期憑證存在使用者資料夾的 `account.json`（只有本人可讀，未加密），介面拿不到。
- 介面透過 `drive_request` 使用雲端硬碟，Rust 只放行檔案 API，並核對帳號，避免換帳號時寫錯人。
- 本機紀錄（history.ts）存在 IndexedDB，每個帳號分開，保留最近 100 張。登入前的圖要使用者同意才會放進帳號。
- 每張圖是一個 PNG，提示詞與設定寫在 PNG 的 iTXt 區塊。刪除時在雲端檔案加上 `lapDeleted` 標記並丟進垃圾桶，
  其他電腦看到標記才會刪除；使用者自己在雲端硬碟刪掉的，電腦上的圖會保留。
- 設定與對話（docs.ts）各是一個 JSON 檔，兩邊都改過時以較晚修改的為準。
- 模型與 LoRA 目前不同步。
- 測試用假的雲端硬碟（fakeDrive.ts）模擬兩台電腦；真正的 Google 登入需要用戶端 ID，無法在 CI 測試。
