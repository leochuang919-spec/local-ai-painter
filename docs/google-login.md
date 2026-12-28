# 開啟 Google 登入（只要做一次，約 10 分鐘，免費）

為了讓軟體能用 Google 登入，需要由擁有者向 Google 登記這個軟體，拿到一組「用戶端 ID」。
手機或電腦的瀏覽器都可以做，不需要信用卡。畫面上的文字可能會隨 Google 更新而略有不同。

1. **建立專案**：打開 <https://console.cloud.google.com/projectcreate>，專案名稱填 `local-ai-painter`，按「建立」。
2. **開啟雲端硬碟功能**：打開 <https://console.cloud.google.com/apis/library/drive.googleapis.com>，
   確認上方是剛才的專案，按「啟用」。
3. **填寫登入畫面**：打開 <https://console.cloud.google.com/auth/overview>，按「開始」。
   - 應用程式名稱：`本機 AI 繪圖`
   - 支援電子郵件與聯絡資訊：選你自己的 email
   - 目標對象：選「**外部**」
4. **正式發布**：打開 <https://console.cloud.google.com/auth/audience>，按「**發布應用程式**」再確認。
   沒有做這一步的話，每個人每 7 天就要重新登入一次。
5. **建立用戶端 ID**：打開 <https://console.cloud.google.com/auth/clients>，按「建立用戶端」。
   - 應用程式類型：選「**電腦版應用程式**」
   - 名稱：`local-ai-painter`
6. 複製「**用戶端 ID**」（結尾是 `.apps.googleusercontent.com`），貼到專案的討論串。這不是密碼，可以公開。

「用戶端密鑰」請先留著，不要貼到討論串或程式碼。Google 的說明寫電腦版可以不用它；
如果測試登入時 Google 仍然要求，再把它加到 GitHub 的
[Actions secrets](https://github.com/leochuang919-spec/local-ai-painter/settings/secrets/actions/new)，
名稱填 `LAP_GOOGLE_CLIENT_SECRET`。

## 開發者
把用戶端 ID 填進 `catalog/google.json` 的 `clientId`，重新打包即可。
