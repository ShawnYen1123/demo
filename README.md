# ShawnYen 個人網站前端

這是以 Angular 建置的個人網站前端，提供個人簡介、留言板、股票配息查詢及 POE 交易輔助器序號產生等功能。前端透過 API 與後端服務交換資料。

## 功能

- **首頁**：顯示個人簡介與技術技能，並檢查後端服務狀態。
- **留言板**：瀏覽留言、分頁，以及新增、編輯和刪除留言。
- **股票配息查詢**：
  - 管理追蹤股票清單。
  - 查詢所選股票的配息資料。
  - 傳送配息通知。
  - 下載股票清單 JSON 檔案。
- **POE 交易輔助器序號**：輸入機碼，向後端請求產生序號。

> 配息通知目前連結至開發者的 Telegram；一般訪客使用時，可能無法收到預期的通知。

## 技術

- Angular 16
- TypeScript
- PrimeNG
- RxJS
- Angular Router、HttpClient

## 開發環境

請先安裝 Node.js 和 npm，然後在專案目錄執行：

```bash
npm install
npm start
```

開啟 <http://localhost:4200/> 查看網站。修改程式碼後，開發伺服器會自動重新載入。

## 常用指令

```bash
npm start       # 啟動開發伺服器
npm run build   # 建置正式版本
npm test        # 執行單元測試
npm run watch   # 以開發設定持續建置
```

建置輸出位於 `dist/`。

## 專案結構

```text
src/
├── app/
│   ├── board/       # 留言板
│   ├── cdkey/       # POE 序號產生
│   ├── index/       # 首頁
│   ├── service/     # 共用服務，例如檔案下載
│   └── stock/       # 股票清單與配息查詢
└── assets/
    └── images/      # 網站圖片
```

## 後端 API

留言、股票、序號及檔案下載等功能需要後端 API。前端目前使用部署於 `shawnyendemo.onrender.com` 的服務；若要改用其他環境，請檢查各功能元件中的 API URL 設定。
