# Mac 版安裝與開啟

1. 下載後點兩下解壓縮（裡面還有一個 .zip，再點兩下解開），會得到「LocalAIPainter」，把它拖到「應用程式」資料夾。
2. 第一次打開：到「應用程式」資料夾，對 LocalAIPainter **按右鍵 →「打開」→ 再按「打開」**。
   （因為沒有付費的 Apple 開發者簽章，直接雙擊會被擋。）
3. 如果還是被擋：打開「系統設定 → 隱私權與安全性」，往下找到 LocalAIPainter，按「強制打開」或「仍要打開」。
4. 如果出現「已損毀，無法打開」：打開「終端機」，貼上下面這行後按 Enter，再重新打開：
   ```
   xattr -cr /Applications/LocalAIPainter.app
   ```

- Apple 晶片（M1、M2、M3…）的 Mac 會用 Metal 顯示卡加速，速度比 Intel Mac 快很多。
- 看自己是哪一種：左上角蘋果選單 →「關於這台 Mac」，「晶片」寫 Apple M… 就是 Apple 晶片；寫「處理器 Intel」就是 Intel。
