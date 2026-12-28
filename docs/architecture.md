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
- 繪圖頁勾選的 LoRA 也會套用到對話頁，觸發詞自動加在提示詞最前面。

## LoRA（用圖片訓練出來的角色或畫風）
- `loras.rs` 負責匯入、列出、刪除，檔案放在 `models/loras/`。只收 `.safetensors`，並檢查檔頭確認是 LoRA、適用哪種模型（看跨注意力層的寬度：768 是 SD 1.x，2048 是 SDXL）、以及觸發詞（`modelspec.trigger_phrase`）。
- 介面以位元組直接傳檔案內容給 Rust，檔名放在 `x-file-name` 標頭（經 encodeURIComponent 編碼）。
- 生成時以 `GenerationParams.loras` 傳遞。sd-server 不解析提示詞裡的 `<lora:...>`，只接受請求的 `lora` 欄位。
- 不適用目前模型的 LoRA 會提醒並略過，避免整張圖失敗。
- `tests/real/lora.test.ts` 真的畫三張圖，確認套用 LoRA 會改變圖片、取消後恢復。

## 訓練 LoRA（training/）
- 本機訓練需要 NVIDIA 顯示卡，擁有者沒有，所以在 Google Colab 免費版訓練。Colab 禁止免費使用者以網頁介面為主要操作方式（例如 Gradio），因此做成筆記本表單，不架網頁。
- `train_lora.py` 呼叫鎖定版本的 kohya-ss/sd-scripts：整理圖片 → 下載模型 → 自動標註（wd-vit-tagger-v3，Apache-2.0）→ 訓練。模型與標註工具都核對 SHA-256。
- `train_lora.ipynb` 由 `build_notebook.py` 產生，不要直接修改。改了 `train_lora.py` 或 `catalog/models.json` 後要重新產生，測試會檢查。
- `.github/workflows/training.yml` 用 CPU 真的訓練 20 步，再用引擎套用結果畫圖，並確認軟體能匯入。它無法測試 Colab 本身與顯示卡設定（fp16、AdamW8bit）。
