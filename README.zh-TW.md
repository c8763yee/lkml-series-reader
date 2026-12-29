# Lore Series Reader

[English](README.md) | [繁體中文](README.zh-TW.md)

> **本專案由 AI 製作。** 本擴充功能由 ChatGPT（OpenAI）依專案維護者的指示設計及實作，並由維護者提供實機測試與回饋。v0.1.8 至 v0.1.11 的修改則使用 Claude Code（Anthropic）完成。AI 產生的程式碼與測試可能存在錯誤，使用前應自行檢查。

適用於 Chromium 的 Manifest V3 擴充功能，將 [lore.kernel.org](https://lore.kernel.org/) 的搜尋結果整合為以 Patch series 為單位的審查介面。使用者不必逐封開啟搜尋結果，即可集中閱讀 Patch、巢狀回覆及同一系列的版本演進。

**目前版本：0.1.11 · 未封裝擴充功能 · 實驗性版本**

![低彩度藍灰主題的 Series View（離線展示）](docs/overview.png)

*截圖為 v0.1.4 使用合成測試資料的主題預覽；v0.1.5 將此主題設為預設。*

## 功能

- 依 Patch series 與版本整合搜尋結果，保留原始郵件搜尋命中項目。
- 進階搜尋：可依作者、日期範圍、標題、修改檔案篩選，或只顯示 Patch。
- 使用 `Message-ID`、`In-Reply-To` 與 `References` 重建巢狀回覆、去除重複郵件並辨識缺漏的 Patch 編號。
- 使用 Change-Id、歷史版本連結、寄件者與標題查詢，以及保守的標題相似度規則探索版本，支援部分 Series 改名情境。
- 可獨立捲動的版本時間軸與可收合的修改摘要。
- 可用各側邊欄內的按鈕或 `[`、`]`、`\` 鍵顯示或隱藏左側搜尋結果與右側版本時間軸。
- Unified Diff、C 語言詞彙層級的語法上色、Review Trailer、巢狀郵件引用與部分 Markdown-like 語法。
- 依正規化 Patch 標題比較版本，開啟原始郵件、下載討論串 mbox 或複製 b4 指令。
- 預設低彩度藍灰深色主題，可切換淺色主題，並支援本機快取與瀏覽器原生驗證復原流程。

- 使用位元組導向的 mbox/MIME 解析器，並依需求載入完整討論串；郵件內文只在展開 Patch、回覆或比較列時才渲染。

## 安裝方式

1. 下載 Repository ZIP 並解壓縮，或將 Repository clone 至本機。
2. 開啟 `brave://extensions/`（Brave）或 `chrome://extensions/`（Chrome）。
3. 啟用開發人員模式（Developer mode），選擇 **Load unpacked**，並選取包含 `manifest.json` 的目錄。
4. 開啟 [MGLRU 搜尋頁面](https://lore.kernel.org/all/?q=MGLRU) 或 [MGLRU-FG 搜尋頁面](https://lore.kernel.org/all/?q=MGLRU-FG)。若已開啟 Lore 頁面，請重新整理。

安裝不需要建置步驟、Node.js、Python 或原生輔助程式。目前尚未發布經瀏覽器商店簽署的版本。

## 使用方式

搜尋頁面預設開啟 Series View；在個別郵件或討論串頁面，則可點選 **Open Series View**。搜尋與 **Next search page** 僅載入 Atom 中繼資料。點選搜尋結果後才下載完整討論串並重建 Series；尚未載入的寄送批次僅暫時分組，其餘郵件可個別選取。點選 **Find revisions** 後才主動下載候選版本的討論串，並使用時間軸切換。可使用 **Find missing patches** 嘗試補齊缺漏，或以 **Original lore ×** 返回原始介面。

### 進階搜尋

點選搜尋框旁的 **Filters** 開啟篩選面板。所有欄位會與搜尋框的文字以 AND 組合，也可以只用篩選條件搜尋；面板會顯示實際送往 Lore 的 Xapian 查詢。

| 欄位 | 說明 | Xapian |
| --- | --- | --- |
| Author | 寄件者姓名或電子郵件地址；貼上 `姓名 <地址>` 時只比對地址 | `f:` |
| Subject contains | 標題中的片語 | `s:` |
| Date from／Date to | 郵件 `Date` 標頭的日期（UTC），包含起訖當日，可只填一側 | `d:` |
| Changed file | Diff 中的檔名或路徑 | `dfn:` |
| Patches only | 標題含 `PATCH`，並排除 `Re: [PATCH …` 與 `Re: [RFC PATCH …` 回覆 | `s:` |

Author 比對的是郵件的 `From` 標頭，因此代寄的 Patch 會列在寄件者名下，而非內文 `From:` 所列的作者。使用其他標題字首的回覆（例如 `Re: [net-next PATCH`）仍可能出現。篩選條件在換頁時會保留，不影響 **Find revisions**，重新載入頁面後會清除。

### 側邊欄與鍵盤快速鍵

按一下 **Search results** 或 **Revision timeline** 標題旁的箭頭，即可收合或展開該側邊欄。鍵盤操作：`[` 切換左側、`]` 切換右側、`\` 同時隱藏或還原兩側、`Esc` 會先關閉已開啟的篩選面板，否則返回原始頁面。在文字欄位輸入、輸入法組字中，或按住 Ctrl／Alt／Meta 時不會觸發（需要 AltGr 的鍵盤配置除外）。設定會儲存在網站本機儲存空間。

收合中的 Patch、回覆與比較列會在展開時才渲染，因此瀏覽器的頁內搜尋只會找到已展開的郵件；若要搜尋整個版本，請先點選 **Expand all**。

### 閱讀檢視

**Mail hits** 保留個別郵件搜尋結果；**Patches**、**Discussion** 與 **Overview** 提供不同閱讀方式。**Compare revisions** 依標題配對並比較郵件內容，並非 Git range-diff。Review Trailer 取自郵件，未經獨立驗證。

### Anubis 驗證

若 fetch 收到可辨識的 Anubis 驗證頁面，擴充功能會暫停請求。點選 **Open verification ↗**，讓網站自己的 JavaScript 在瀏覽器分頁完成正常驗證，返回閱讀介面後點選 **Retry request**。原始資料請求會使用同源憑證重試一次。**Cancel** 可取消操作並保留已載入的資料。

擴充功能不自行實作 PoW Solver、不產生授權 Cookie，也不規避網站存取控制。持續收到驗證頁面、HTTP 403 或 HTTP 429 時會停止探索；請遵守網站的請求頻率限制。開發環境尚未完成真實 Anubis 與 Brave 相容性驗證。

## 專案架構

| 檔案 | 職責 |
| --- | --- |
| `manifest.json` | 僅適用於 Lore 的 Manifest V3 Content Script 設定 |
| `core.js` | Atom、MIME、mbox 解析；討論串及 Series 重建；標題配對比較 |
| `api.js` | 同源請求、Gzip 解壓縮、請求限制及本機快取 |
| `message-render.js` | 安全的純文字郵件、引用與 Diff 渲染 |
| `reader.js` | Shadow DOM 介面、搜尋與版本探索 |
| `reader.css` | 響應式版面及主題 |
| `tests/` | 單元測試與離線 Chromium 回歸測試 |

每次執行 **Find revisions** 最多執行八組查詢，每組最多三頁（每頁 200 筆），並嘗試下載最多 32 個討論串。達到上限時會以提示說明；再按一次 **Find revisions** 即可從已記錄的查詢進度與待下載候選接續，直到下一次搜尋為止。關鍵字廣泛查詢的結果只有在與該 Series 相似時才會下載（別名標題相同、標題詞 Jaccard ≥0.3，或與已知 Patch 標題相同）。介面上的最新版本指「目前找到的最新版本」，不保證是實際最新發布版本。版本關聯依 Change-Id、明確的歷史連結及保守的 Series／Patch 標題相似度規則判定；有歧義的候選項目維持獨立，除非使用者手動整合。手動關聯僅保留於目前工作階段。詳細規則及門檻請見 [CHANGELOG.md](CHANGELOG.md)。

## 隱私與資源限制

擴充功能僅向 `lore.kernel.org` 請求公開資料，不含遙測、遠端程式碼或外部後端，並使用網站的正常憑證。主題與側邊欄偏好儲存在本機，回應快取使用記憶體及 Lore 網域下的 IndexedDB（`lore-series-reader-v2`），並會盡可能刪除 v0.1.7 的快取資料庫。清除 Lore 網站資料即可移除持久化快取及本機偏好。

Atom 搜尋以串流方式直接解析為搜尋結果中繼資料：郵件正文與摘要（content 與 summary）在接收時即捨棄，因此不再有 16 MiB 的中繼資料上限。傳輸及解壓縮後的上限皆為 128 MiB，每頁最多 10,000 筆，逾時 30 秒；此機制不會減少 Lore 傳送的資料量。快取只保存解析後的精簡中繼資料。討論串下載與解壓縮後的上限皆為 128 MiB、逾時 120 秒。超過 8 MiB 的回應不寫入快取，記憶體回應快取上限為 32 MiB。解析器仍需緩衝完整 mbox，實際記憶體用量可能高於回應大小。

## 開發與測試

單元測試需要 Node.js 18 以上版本；瀏覽器測試需要 Python、Playwright 與 Chromium。瀏覽器測試優先使用 `CHROMIUM_PATH`，其次為 `/usr/bin/chromium`（若存在），否則使用 Playwright 內建的 Chromium（`python -m playwright install chromium`）。

```sh
node --test tests/*.test.cjs
python -m pip install playwright
python tests/browser_test.py
python tests/rename_browser.py
python tests/presentation_browser.py
python tests/verification_browser.py
python tests/sidebar_browser.py
python tests/filter_browser.py
python tests/discovery_browser.py
```

封裝時重新驗證（v0.1.11）：47/47 項 Node 單元測試及 7/7 組離線 Chromium 測試通過（使用 Playwright 內建 Chromium）。測試使用合成資料或重建的歷史郵件中繼資料，並非真實 Lore 回應。改名測試資料的來源連結記錄於 `tests/rename-metadata.json`。實際 MV3 安裝、線上資料擷取及 Anubis Cookie 行為仍需進一步驗證。

## 設計範圍與限制

目前目標是**同一 Patch series 的版本演進探索**。不同 Series 之間的拆分、合併或衍生關係不在設計範圍內。任意改名、作者或 Change-Id 變更、版本號碼重置、歷史線索缺漏，都可能造成版本探索不完整；相似度規則也可能誤判。尚未實作 Patch Content Fingerprinting 或真正的 Git range-diff。MIME 與 Markdown-like Parser 僅支援部分格式，原始郵件仍是權威來源。

回報問題時，請提供 Lore 網址、擴充功能與瀏覽器版本、重現步驟及已去除敏感資訊的 Console 錯誤。請勿提供授權 Cookie 或私人瀏覽器資料。

## 參考資料

- [Linux Kernel 郵件論壇封存](https://www.kernel.org/lore.html)
- [public-inbox](https://public-inbox.org/)
- [b4 文件](https://b4.docs.kernel.org/)
- [Anubis](https://github.com/TecharoHQ/anubis)
- [Primer primitives](https://github.com/primer/primitives)（主題配色參考）
