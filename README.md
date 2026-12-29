# Lore Series Reader

[English](README.md) | [繁體中文](README.zh-TW.md)

> **AI-generated project.** This extension was designed and implemented using ChatGPT (OpenAI), under the project maintainer's direction, with human feedback and testing. The v0.1.8–v0.1.11 changes were made with Claude Code (Anthropic). AI-generated code and tests may contain errors; review them before relying on them.

A dependency-free Chromium Manifest V3 extension that turns [lore.kernel.org](https://lore.kernel.org/) search results into a patch-series-oriented review interface. Browse patches, their threaded replies, and the revision history of a single series without navigating individual search hits one at a time.

**Current version: 0.1.11 · Unpacked extension · Experimental**

![Series view in the muted slate theme (offline demonstration)](docs/overview.png)

*Screenshot: v0.1.4 theme preview with synthetic test data; v0.1.5 makes this theme the default.*

## Features

- Group search hits by patch series and revision; retain the original individual mail hits.
- Advanced search: filter by author, date range, subject or changed file, or show patches only.
- Reconstruct nested replies using `Message-ID`, `In-Reply-To` and `References`; deduplicate messages and identify missing patch indices.
- Discover revisions using Change-Id, explicit history links, sender/subject queries and conservative title-similarity heuristics, including some renamed series.
- Navigate known versions in a scrollable timeline with collapsible change summaries.
- Show or hide the search-results sidebar and the revision timeline with buttons inside each sidebar or the `[`, `]` and `\` keys.
- Read unified diffs with C-family lexical highlighting, review trailers, nested email quotes and limited Markdown-like formatting.
- Compare versions by normalized patch subject; open the original mail, download thread mbox or copy a b4 command.
- Muted slate dark theme by default, optional light theme, local caching and a native-browser verification recovery workflow.

- Byte-oriented mbox/MIME parsing; full thread bodies are loaded on demand, and message bodies render only when their patch, reply or comparison row is expanded.

## Installation

1. Download the repository as ZIP and extract it, or clone the repository locally.
2. Open `brave://extensions/` (Brave) or `chrome://extensions/` (Chrome).
3. Enable **Developer mode**, choose **Load unpacked**, and select the repository directory containing `manifest.json`.
4. Open [an MGLRU search](https://lore.kernel.org/all/?q=MGLRU) or [an MGLRU-FG search](https://lore.kernel.org/all/?q=MGLRU-FG). Reload an existing Lore tab after installation.

No build step, Node.js, Python, or native helper is required for installation. There is no signed browser-store release yet.

## Usage

The series view opens automatically on search pages. On individual message or thread pages, choose **Open Series View**. Search and **Next search page** retrieve Atom metadata only. Click a result to download its full thread and reconstruct the series; unloaded send batches are provisional and other messages remain individually selectable. Click **Find revisions** to explicitly retrieve candidate threads and select a revision from the timeline. Use **Find missing patches** to try to complete a revision, and **Original lore ×** to return to the native interface.

### Advanced search

Choose **Filters** next to the search box to open the filter panel. All fields are combined with the search text using AND, and filters also work without any search text. The panel shows the Xapian query that is sent to Lore.

| Field | Meaning | Xapian |
| --- | --- | --- |
| Author | Sender name or email address; a pasted `Name <address>` is matched by address only | `f:` |
| Subject contains | Phrase in the subject | `s:` |
| Date from / Date to | Date of the mail's `Date` header (UTC), both days included; either side may be empty | `d:` |
| Changed file | File name or path in the diff | `dfn:` |
| Patches only | Subject contains `PATCH`, excluding `Re: [PATCH …` and `Re: [RFC PATCH …` replies | `s:` |

Author matches the mail's `From` header, so a patch sent on someone's behalf is found under its sender, not the author named by an in-body `From:` line. Replies with other subject prefixes (for example `Re: [net-next PATCH`) can still appear. Filters are kept across search pages, do not affect **Find revisions**, and are cleared when the page is reloaded.

### Sidebars and keyboard shortcuts

**Results** and **Timeline** at the top of their respective sidebars show or hide the left (search results) and right (revision timeline) sidebars. Keyboard: `[` toggles the left sidebar, `]` the right sidebar, `\` hides or restores both, and `Esc` closes the filter panel if it is open, otherwise returns to the original page. Shortcuts are ignored while typing in a text field, during IME composition, and with Ctrl/Alt/Meta (AltGr is allowed for layouts that need it). The choice is stored in site-local storage.

Collapsed patches, replies and comparison rows are rendered when opened, so the browser's find-in-page only searches expanded messages; use **Expand all** first to search a whole revision.

### Views

The **Mail hits** view retains original search hits. **Patches**, **Discussion**, and **Overview** offer different ways to read the loaded messages. **Compare revisions** is a subject-matched message comparison, not Git range-diff. Review trailers are reported from mail, not independently verified.

### Anubis verification

If a fetch receives a recognizable Anubis challenge page, the extension pauses the request. Choose **Open verification ↗**, allow the site's own JavaScript to complete its normal verification in the browser tab, then return and choose **Retry request**. The original data request is retried once with normal same-origin credentials. **Cancel** preserves already loaded data.

The extension does not implement a PoW solver, generate authorization cookies, or bypass site access controls. A persistent challenge, HTTP 403, or HTTP 429 stops discovery; respect the site's rate limits. Live Anubis/Brave compatibility remains unverified in the development environment.

## Architecture

| File | Purpose |
| --- | --- |
| `manifest.json` | Lore-only Manifest V3 content script configuration |
| `core.js` | Atom, MIME and mbox parsing; thread and series reconstruction; subject-based comparison |
| `api.js` | Same-origin fetch, gzip decoding, bounded requests and local cache |
| `message-render.js` | Safe plaintext message, quote and diff rendering |
| `reader.js` | Shadow DOM UI, search and revision discovery |
| `reader.css` | Responsive layout and themes |
| `tests/` | Unit and offline Chromium regression tests |

Each **Find revisions** run is bounded (up to eight queries, three 200-entry pages per query, and 32 attempted thread downloads). When a run stops at a bound, the notice says so; click **Find revisions** again to continue from the saved query offsets and waiting candidates until a new search. Broad terminology-query hits are downloaded only if they resemble the series (same alias title, title-term Jaccard ≥0.3, or a known patch title); the latest **found** revision is not necessarily the latest revision posted. Matching Change-Ids, explicit version links and conservative subject/patch-title similarity are used to infer membership. Ambiguous matches remain separate unless explicitly included by the user; manual associations are session-only. See [CHANGELOG.md](CHANGELOG.md) for details and heuristic thresholds.

## Privacy and resource limits

The extension requests public data from `lore.kernel.org` only; it has no telemetry, remote code, or external backend. It uses normal site credentials. Theme and sidebar preferences are stored locally, and response caching uses memory and IndexedDB (`lore-series-reader-v2`) on the Lore origin. The v0.1.7 cache database is deleted when possible. Clearing Lore site data removes persistent cache and local preferences.

Search Atom is parsed as a stream directly into hit metadata: entry content and summary (the mail bodies) are discarded as they arrive, so there is no longer a 16 MiB metadata cap. Transport and gzip expansion are each limited to 128 MiB, a search page to 10,000 entries, and search time to 30 seconds; this does not reduce the bytes sent by Lore. Only the compact parsed metadata is cached. Thread responses are limited to 128 MiB before and after gzip decoding and 120 seconds. Responses larger than 8 MiB are not cached, and the in-memory response cache is limited to 32 MiB. The parser buffers full mbox responses, so actual memory consumption can exceed the response size.

## Development and tests

Node.js 18+ for unit tests; Python with Playwright and Chromium for browser tests. Browser tests use `CHROMIUM_PATH` if set, otherwise `/usr/bin/chromium` if present, otherwise Playwright's bundled Chromium (`python -m playwright install chromium`).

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

Packaging verification (v0.1.11): 47/47 Node tests and 7/7 offline Chromium scripts passed (Playwright's bundled Chromium). These use synthetic or reconstructed historical metadata, not live Lore responses. The historical rename fixture records source links in `tests/rename-metadata.json`. Real MV3 installation, live archive retrieval and Anubis cookie behavior need further validation.

## Scope and limitations

The goal is **revision discovery within a single patch series**. Relationships between independent, split, merged or derived series are intentionally out of scope. Arbitrary renames, changed authors, changed Change-Ids, version-number resets and missing history clues may lead to incomplete discovery. Similarity heuristics can also misclassify series. No content fingerprinting or true Git range-diff is implemented. The MIME and Markdown-like parsers intentionally support only a subset of their respective formats; the original mail remains authoritative.

For a bug report, include the Lore URL, extension/browser version, reproduction steps and sanitized console errors. Do not share authorization cookies or private browser data.

## References

- [Linux kernel mailing list archives](https://www.kernel.org/lore.html)
- [public-inbox](https://public-inbox.org/)
- [b4 documentation](https://b4.docs.kernel.org/)
- [Anubis](https://github.com/TecharoHQ/anubis)
- [Primer primitives](https://github.com/primer/primitives) (theme inspiration)
