# Changelog

## v0.1.11 — advanced search filters

- New **Filters** panel next to the search box: author (`f:`), subject phrase (`s:`), date range (`d:`, inclusive UTC days, either side optional), changed file (`dfn:`) and **Patches only**. Fields are combined with the search text, or used on their own, and the panel previews the Xapian query sent to Lore. Pagination keeps the filters; **Find revisions** is unaffected.
- **Patches only** excludes the phrases `Re PATCH` and `Re RFC PATCH` rather than the word `Re`, so titles such as `re-enable …` are kept. Replies with other prefixes (`Re: [net-next PATCH`) can still appear.
- Free text is grouped as `( text )`, so `a OR b` cannot escape the filters; the inner spaces keep public-inbox's date rewriting from reading a closing parenthesis as part of a `d:` value. Text holding only exclusions (`-net`) is attached without a group, which Xapian would otherwise misparse.
- Reversed or incomplete dates block the search and reopen the panel. `Esc` closes an open panel before it closes the reader. Search-text highlighting in messages uses the free text only.
- Tests: Node test for query composition and new `tests/filter_browser.py`. Representative composed queries were also run once against a small in-memory Xapian 2.2.1 index using public-inbox's parser flags; that check is not part of the test suite. No live Lore validation.

## v0.1.10 — resumable, less wasteful revision discovery

- Fixes `Discovery reached query/page/thread limit` appearing for ordinary series such as MGLRU-FG:
  - A query was marked truncated whenever its third page had results, even when that page was short (fewer than 200 entries, so the last one). Short pages now end a query without another request.
  - Every loaded revision adds its own Change-Id and title queries, so a second run after loading several revisions always exceeded eight queries. Queries are now ordered Change-Id → exact title → patch titles → terminology, and queries already exhausted are skipped.
  - Hits from the broad terminology query (for example `s:LRU OR s:MGLRU` from the same author over ±730 days) used up the 32-thread budget on unrelated series. They are now downloaded only if they resemble the series: equal alias title, title-term Jaccard ≥0.3 (the existing rename-edge threshold), or a known patch title. Change-Id, title, patch-title and history-link hits are not filtered.
- Reaching a per-run bound is now an ordinary notice instead of an error, with the number of loaded and waiting candidates. Clicking **Find revisions** again resumes: per-query page offsets, exhausted queries and found candidates persist until the next search, and candidates are scoped to the current series' queries. Bounds per run are unchanged (8 queries, 3 pages, 32 threads).
- Tests: new `tests/discovery_browser.py` (39 related revisions, 450 unrelated terminology hits over a short third page) fails on v0.1.9 and passes now; the historical rename replay still groups all four revisions. Offline fixtures only; no live Lore validation.

## v0.1.9 — empty search pages no longer break revision discovery

- Fixes `Discovery partially failed: Lore did not return a valid Atom feed` (reported on **Find revisions** for MGLRU-FG v9). public-inbox writes the Atom feed header together with the first entry, so a page requested past the last result is a bare `</feed>`. Discovery always requests a second page, so every query failed. A bare `</feed>` (and nothing else) is now read as an empty page. The same defect affected **Next search page** in v0.1.7 and v0.1.8.
- A query without matches returns HTTP 404 with a public-inbox `[No results found]` HTML notice. It is now an empty result instead of an `HTTP 404` discovery error; other 404 responses are still errors.
- Tests: new Node tests use the response shapes in public-inbox `WwwAtomStream.pm` and `SearchView.pm` (newlines inside tags, `title type="html"`, header with the first entry, bare `</feed>`, 404 notice) and fail on v0.1.8. Offline Chromium fixtures now return a bare `</feed>` for later pages. Still no live Lore validation: automated requests receive an Anubis challenge.

## v0.1.8 — collapsible sidebars, faster rendering, no 16 MiB search cap

- Sidebars: header buttons **⟨ Results** / **Timeline ⟩** and keys `[` (left), `]` (right), `\` (both). Keys are ignored in text fields, during IME composition and with Ctrl/Alt/Meta (AltGr allowed); `Esc` is now handled at document level, and focus inside a pane being hidden moves to its toggle. Hidden panes leave the grid at every breakpoint; the preference is stored in site-local storage.
- Search: Atom is parsed as a stream straight into hit metadata (`LoreCore.atomStream`), replacing XML projection + DOMParser. Mail bodies in entry content/summary are dropped as they stream past, so the 16 MiB retained-metadata cap is removed. Remaining bounds: 128 MiB transport and gzip expansion, 10,000 entries per page, 16 KiB per text field, 30 s. Entity, code-point, UTF-8, nesting and root checks reject malformed feeds; only parsed metadata (JSON) is cached, under a new key prefix.
- Performance: message bodies, replies and comparison rows render only when expanded (open state is kept across re-renders; **Expand all** renders everything). Per-message history extraction and per-revision title sets are memoized, the O(n³) same-subject ambiguity check and group lookups use maps, and progress re-renders while threads stream in are throttled. Synthetic benchmark (1,640 messages, 40 revisions, Node 26): first `build()` ~520 ms → ~275 ms; each later rebuild with the same messages ~460 ms → ~3.5 ms.
- Cache: new IndexedDB database `lore-series-reader-v2` with a small `meta` store, so pruning no longer loads every cached body. Opening is bounded by a 3 s timeout and `onblocked`/`onversionchange` handling, so a v0.1.7 tab holding the old database cannot stall requests; the old database is deleted when possible.
- Known trade-off: find-in-page only searches expanded messages.
- Verification: `node --test tests/*.test.cjs` (44 tests, including new streaming-Atom, cache-fallback and memoization tests) and five offline Chromium scripts, including the new `tests/sidebar_browser.py`. Browser tests now honour `CHROMIUM_PATH` and fall back to Playwright's bundled Chromium. No live Lore or Brave validation was performed: the development environment receives an Anubis challenge for automated requests.

## v0.1.7 — bounded streaming Atom search

- Stream Atom search responses, discard entry content and summary before DOM parsing and cache only validated metadata. Keep a 16 MiB metadata cap and separate 128 MiB transport and gzip expansion caps. Preserve on-demand thread loading.
- Report oversized search responses separately from oversized threads. Preserve pagination and the existing verification flow.

## v0.1.6 — byte-oriented parser and on-demand thread loading

- Scan mbox envelope and MIME boundaries in Uint8Array views, decode headers and supported bodies only, and preserve byte offsets, mboxrd escaping and transfer encodings.
- Initial search and pagination fetch only Atom metadata. Select an unloaded hit to fetch its thread; explicit revision discovery, missing-patch search and refresh can still fetch threads. Provisional send-batch grouping is not verified revision history.
- No change to the history parser or main-thread execution model; parsing is still buffered. Browser integration is fixture-based, not live Lore.


## v0.1.1 — renamed series and history clues

- `Find revisions` searches Change-Id, explicit history links, bounded author + title terms and up to two long patch titles, then exact series subjects. Limits: ±730 days for broadened queries, eight queries, three pages each, 32 attempted thread downloads per operation; not a complete archive traversal.
- Terminology aliases explicitly cover `multigenerational LRU`, `multi-gen LRU`, and `MGLRU`; a trailing `Framework`, `Patchset`, or `Series` is ignored only in the series-title alias comparison. Original titles remain visible. General title-token overlap is also supported.
- A renamed pair is eligible for automatic inferred grouping only with same author, adjacent revision numbers, chronological order within 366 days, complete loaded patch lists, cover letters, no conflicting Change-Id, >=3 shared normalized patch titles and Jaccard >=0.5, and equal alias title or title-term Jaccard >=0.6. Ambiguous candidates stay separate. Earlier exact-subject grouping remains unchanged. These are heuristic thresholds, not calibrated probabilities.
- History text parsing recognizes explicit version references, contextual URLs, standalone next-line URLs, numbered footnotes, Message-IDs, lore, patch.msgid.link and Patchwork cover/patch links. Quoted text and diff hunks are excluded. Numbered historical links require same author, an earlier version, and matching target version before auto-grouping; unnumbered links are candidate clues. History text alone is not proof.
- Tests: `node --test tests/core.test.cjs` (15 tests), `python tests/browser_test.py` (baseline Chromium replay), `python tests/rename_browser.py` (historical metadata replay, requires Python Playwright and `/usr/bin/chromium`). The latter starts with only v8, and its mock broad query returns v1/v2/v7/v8 cover metadata; exact-title query returns only v8. All 60 reconstructed messages group into one series. The mock does not emulate the live Xapian ranking or validate network responses.
- Historical metadata from the cover letters listed in `tests/rename-metadata.json`. Patch subject lists are transcribed; some IDs and threading reconstructed; cover bodies are excerpts/summaries, patch diffs omitted. v1→v2: 10/20 normalized patch-title Jaccard; v7→v8: 10/16. Not a full v1–v15 replay. Live lore connection failed DNS in the test environment. The new version is not yet verified against the actual Brave extension runtime or live archive. Arbitrary renames without shared searchable terms, split/merged series, changing authors, duplicate versions, patch content similarity, and exact Git range-diff remain incomplete.

## v0.1.2 — large thread hotfix

- Fixes the v0.1.1 16 MiB thread response limit reported in live use. Search Atom remains limited to 16 MiB; thread mbox download and decompression are each limited to 128 MiB. The timeout is 120 seconds for a thread. A size-limit failure no longer repeats the download through `/all/`. The UI status includes the first failed thread's error and Message-ID.
- Large (>8 MiB) responses are not added to either cache; memory cache limited to 32 MiB. Still buffers the full mbox and parsed messages, so memory usage can exceed the wire size; not a streaming parser. Threads above the new cap require original lore or a future incremental loader. No changes to series grouping or UI layout.
- `node --test tests/api.test.cjs` verifies large plain and gzip responses, search size cap and thread decompression cap using synthetic responses. Live Brave/Lore validation remains the user's next step.

Hotfix verification: 19/19 Node tests (15 core + 4 API); baseline and rename offline Chromium replays passed. Large-thread regression uses an 18 MiB+ synthetic mbox, both plain and gzip, and tests 129 MiB gzip expansion rejection.


## v0.1.3 — timeline and message presentation

- Compact revision rows, independent timeline scrolling, visible loaded-revision count, selected revision auto-scroll and collapsible change summary. The narrow-viewport timeline is no longer hidden. If only one revision is loaded, the sidebar explicitly says so and offers **Find earlier revisions**; a display fix cannot discover missing versions on its own.
- Patch messages distinguish unified diff file headers, hunk headers, additions/deletions, context, commit trailers and C-family lexical tokens (types, keywords, functions, literals, comments, preprocessor directives and operators). Non-C diffs retain diff coloring. Original indentation, diff prefixes and the existing 160,000-character preview bound remain. Original/Raw links retain exact source access.
- Replies in Patches and Discussion share a safe, limited plaintext Markdown-like renderer: nested email quotes (`>`, `>>`, `> >`), collapsible quote blocks of at least 8 lines (auto-open for literal search hits), lists, headings, emphasis, inline code, fenced code, and HTTP(S) links. It is not a full CommonMark parser and does not execute HTML or scripts. C highlighting is lexical, not compiler-aware; quoted blocks may be reformatted visually. Raw mail remains unchanged.
- No changes to series grouping, revision discovery, API limits or caching. No cross-series relationship graph or content fingerprinting.
- Verification: `node --test tests/*.test.cjs` (26 tests), `python tests/browser_test.py`, `python tests/rename_browser.py`, and `python tests/presentation_browser.py`. The last test uses nine synthetic revisions and long cover letters, exercises scrolling to v1, code highlighting, nested quotes, safe HTML escaping, dark mode and narrow layouts. All Chromium tests are offline network fixtures; no live Brave/Lore validation is claimed.

## v0.1.4 — Muted slate dark theme

- Dark UI surfaces use blue-gray charcoal rather than green; links and selection use desaturated slate blue. Inspired by GitHub Dark Dimmed (https://github.com/primer/primitives), with custom accent and syntax colors.
- Diff additions/deletions retain muted green/red, quotes use slate, warnings and matches use restrained amber, and error messages use rose. Light theme, layout, and discovery behavior remain unchanged.
- The existing theme toggle remains available. The original-page launcher follows the currently selected dark/light theme after toggling.

## v0.1.5 — dark default and browser verification recovery

- The muted slate dark theme is selected by default. The toggle still permits light mode; an explicitly selected theme is retained in site-local storage when available.
- The network client now distinguishes recognizable Anubis HTML from an unrelated HTML response, invalid Atom, HTTP errors, and size-limit failures. Validates the response before adding it to the cache, and uses a new cache-key prefix so earlier malformed responses cannot be replayed from the old cache.
- For a recognized Anubis page (including HTTP 403), the current request pauses and shows **Open verification ↗**, **Retry request**, and **Cancel**. Open verification opens an ordinary top-level Lore HTML page in a new tab. Let the site's own JavaScript complete its normal challenge. Return to the reader and select Retry request. The extension retries the original data URL once with same-origin credentials and a fresh HTTP request. It does not execute HTML fetched as data, implement a PoW solver, generate auth cookies, or modify browser identity. The verification tab's URL fragment and the challenge page's markers prevent the reader from automatically obscuring the verification page.
- Cancel or a second challenge stops the current operation, preserving already loaded revisions. Discovery does not continue sending requests after a recognized verification failure, HTTP 403 or HTTP 429. HTTP 429 is reported without a verification prompt; wait for the site's rate limit before manually retrying. If a challenge persists after verifying, check whether the ordinary Lore tab itself has completed the challenge and whether the browser permits the site's cookies and JavaScript. The site's challenge and authorization policy remain authoritative.
- No new extension permissions. No changes to grouping or revision discovery heuristics, theme colors, or response-size caps.
- Verification: `node --test tests/*.test.cjs` (30 tests); `python tests/browser_test.py`, `python tests/rename_browser.py`, `python tests/presentation_browser.py`, `python tests/verification_browser.py` (offline Chromium fixtures). New tests cover a recognizable challenge, explicit one-shot retry, cancellation, non-caching, unrelated HTML, and HTTP 429. The verification browser test substitutes fetch responses and simulates successful authorization; it does not establish actual Anubis cookie compatibility. An attempted unpacked-extension integration at lore.kernel.org was blocked by the execution environment (`ERR_BLOCKED_BY_ADMINISTRATOR`), so the real Brave/Lore PoW flow remains unverified.
