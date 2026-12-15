# 本機 AI 繪圖（local-ai-painter）

一套完全免費、開源、在自己電腦上執行的 AI 繪圖桌面軟體。

- 不需要點數、不需要訂閱。
- 圖片在你自己的電腦上生成，模型下載後可離線使用。
- 介面預設為繁體中文，沒有程式基礎也能使用。
- 繪圖引擎採用開源的 [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)（MIT 授權），支援 CPU 與 GPU。

> 目前狀態：開發中，尚未發行可安裝版本。目前的介面使用「模擬引擎」，畫出的是測試圖片，還不是真正的 AI 圖。

## 線上預覽（手機也能看）

https://leochuang919-spec.github.io/local-ai-painter/

## 開發

需要 Node.js 22。

```sh
npm ci
npm run dev:mock   # 在瀏覽器開啟介面（模擬引擎）
npm run check      # 型別檢查與測試
```

架構說明見 [docs/architecture.md](./docs/architecture.md)。

## 授權

本軟體以 [MIT 授權](./LICENSE) 釋出。AI 模型各有其授權，軟體會在下載前顯示。
