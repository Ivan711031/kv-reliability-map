# KV Cache Reliability 研究地圖

用 React Flow 整理 KV cache reliability 的 SOTA 研究（2026-11）。

四層結構：

1. **問題**：Data Integrity／Memory Safety／Service Availability
2. **方法**：Fault Injection、Checksum、選擇性 ECC、Runtime Checking、Replication、Checkpoint…
3. **論文**：每張卡片只放 Problem／Method／Objective／Source
4. **點擊展開**：Fault model、主要實驗結果、對研究的啟示、查證注意事項

另外列出研究缺口（FP8/FP4 KV、quantization scale、post-ECC fault model…）。

## 編輯內容

所有論文資料都在 [`src/data.ts`](src/data.ts)。新增論文只要在 `papers` 陣列加一筆，指定 `method` 即可。版面是自訂的放射狀排版（`layout()`），依葉節點數分配扇形角度，會自動重排。

`verify` 欄位標記查證程度：`read`（讀過全文或相關章節）、`abstract`（只讀過摘要）、`unverified`（只看到標題）。2026 年的 preprint 正式引用前請再確認。

## 本機執行

```bash
npm install
npm run dev
```

## 部署

push 到 `main` 後，GitHub Actions（`.github/workflows/deploy.yml`）會自動 build 並部署到 GitHub Pages。
第一次需要在 repo 的 Settings → Pages → Source 選 **GitHub Actions**。
