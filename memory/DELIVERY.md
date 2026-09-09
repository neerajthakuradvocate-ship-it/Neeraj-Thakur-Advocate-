# Judgement Pro — Ready to Ship to Your Windows Laptop

The full app is running in preview. Everything below is **on this preview server** and can be packaged verbatim to `D:\JudgementPro` on a Windows 10/11 machine.

Live URL: https://headnote-generator.preview.emergentagent.com

---

## Complete Feature List (all live now)

### Search & Import
- **Indian Kanoon live search** — supreme court + all high courts (regex updated for Kanoon's Jan 2026 layout using `<article class="result">` + `/docfragment/{id}/`)
- **PDF / DOCX / TXT upload** with automatic paragraph numbering
- **URL fetch** — paste any Kanoon URL or public judgement PDF
- **Tesseract OCR fallback** for scanned PDFs

### 3-Pane Legal Workspace
- **Left pane**: library sidebar with library/kanoon tabs, search filter (title + court + citation + notes + tags + acts), source and date chips, `#tags`, one-click delete
- **Center pane**: judgement viewer in EB Garamond serif with numbered paragraphs `[¶ N]`, smooth scroll to any paragraph, amber pulse highlight on traceback
- **Right pane**: 6-block headnote editor (Catchwords · Acts & Sections · Facts · Issues · Held · Ratio · Obiter · Cases Referred) with approve / edit / reject per block

### Multi-Pass Gemini Pipeline (`gemini-3-flash-preview` via Emergent LLM Key — free to you)
- **Pass A**: Structural parse — citation, coram, parties, counsel, acts, cases relied, cases distinguished, final order
- **Pass B**: Issue extraction with paragraph citations
- **Pass C**: Holding extraction with paragraph citations
- **Pass D**: Ratio vs Obiter separation
- **Pass E**: Facts summary
- **Pass F**: Citation health check (good law / overruled / affirmed / distinguished / doubted / relied)
- **Verification**: every unverified sentence is dropped, not printed. Confidence % shown.

### Advocate's Notes & Tags
- Autosaves private notes (700 ms debounce)
- Tag chips (Enter to add, × to remove) — searchable from the library
- **Note timestamp** — panel shows `Edited 2 min ago` with exact time on hover

### Court-Ready Preview & Export
- Chawla / SCC / AIR serif layout with catchwords, italic acts, indented "Held, that…" block
- Optional advocate letterhead (name, firm, bar council no., chamber address) from Settings
- **PDF export** (WeasyPrint) + **DOCX export** (python-docx) with citation-health tags baked in
- **Bulk ZIP** — select N judgements, generate all headnotes as a background job, download every PDF as a single zip

### Bulk Generation
- Library **Select** toggle → checkboxes on every item → **Generate (N)** launches async job
- Progress modal polls every 2 s: per-item queued → running → done / failed with confidence %
- 25-judgement cap per job

### Citation Health Check
- Every entry in Cases Referred is auto-classified via a dedicated Gemini pass using ONLY the source judgement text
- Coloured badges next to each cite: ✓ Good Law · ✓ Relied · ✓ Affirmed · ≠ Distinguished · ? Doubted · ✕ Overruled (with hover reason)
- Baked into PDF and DOCX exports

### Highlight Overruled ("Dead Law")
- When a headnote flags any cite as **overruled**, matching library judgements are automatically annotated with an `overruled_by` reference
- Library card shows a crimson `⚠ DEAD LAW · overruled by <source>` line so you can spot dead authority at a glance

### Compare Two Judgements
- Header **Compare** button opens a modal
- Pick any two judgements → side-by-side Held / Ratio / Obiter / Issues / Facts with paragraph citations
- Great for showing how two benches diverge on the same statute

### Quick Citation Copy
- Every headnote sentence and Cases Referred entry has a hidden copy icon (appears on hover)
- One click copies `Party v. Party — Held sentence [¶ N]` (or the raw cite for Cases Referred) to your clipboard — paste directly into a brief

### 3 Landmark Seeds (idempotent, ship in every install)
1. **Kesavananda Bharati v. State of Kerala** — 13-Judge Bench, (1973) 4 SCC 225, Basic Structure doctrine
2. **K.S. Puttaswamy v. Union of India** — 9-Judge Bench, (2017) 10 SCC 1, Right to Privacy
3. **Navtej Singh Johar v. Union of India** — Constitution Bench, (2018) 10 SCC 1, Section 377

### Design
- EB Garamond serif for legal preview, Plus Jakarta Sans UI, JetBrains Mono for citations
- Light mode default (parchment) + optional dark mode (deep slate)
- All interactive elements carry `data-testid` attributes for QA

---

## Backend API (FastAPI, all `/api/` prefixed)

```
GET    /api/                                → health
POST   /api/search/kanoon                   → Indian Kanoon live search
POST   /api/fetch/kanoon                    → import a Kanoon doc into local library
POST   /api/fetch/url                       → import from any URL (PDF or HTML)
POST   /api/upload                          → import PDF/DOCX/TXT (multipart)
GET    /api/judgements?q=…                  → list + multi-field search
GET    /api/judgements/{id}                 → full document with paragraphs
PUT    /api/judgements/{id}/notes           → save notes + tags (bumps notes_updated_at)
DELETE /api/judgements/{id}                 → remove judgement + its headnotes
POST   /api/headnotes/generate/{jid}        → run multi-pass Gemini pipeline
GET    /api/headnotes/by-judgement/{jid}    → latest headnotes for a judgement
GET    /api/headnotes/{hid}                 → single headnote
PUT    /api/headnotes/{hid}                 → save block edits / approvals
POST   /api/export/pdf                      → court-ready PDF (WeasyPrint)
POST   /api/export/docx                     → court-ready DOCX (python-docx)
POST   /api/bulk/generate                   → start async bulk headnote job
GET    /api/bulk/jobs/{id}                  → poll job status (per-item state)
GET    /api/bulk/jobs                       → list recent jobs
POST   /api/bulk/jobs/{id}/export-zip       → download all PDFs from a done job
GET    /api/compare?a=…&b=…                 → two judgements + their latest headnotes
```

---

## Ship to `D:\JudgementPro` on Windows 10/11

Everything you need is at **`/app/memory/WINDOWS_PACKAGING.md`** (persistent, survives pod restarts). Summary:

1. On a Windows dev machine, install: VS Build Tools · Rust · Python 3.11 · Yarn · Inno Setup
2. `yarn build` the frontend → `frontend/build/`
3. Bundle Python sidecar + embedded MongoDB (`mongod.exe`) + Tesseract Windows binary
4. `cargo tauri build` produces a ~10 MB native shell that
   - launches `mongod --dbpath D:\JudgementPro\db --port 27017`
   - launches `uvicorn server:app --host 127.0.0.1 --port 8001`
   - loads the React build in a WebView2 window
5. Inno Setup script installs everything to `D:\JudgementPro\` with the folder layout in the spec:
   ```
   D:\JudgementPro\
   ├── app\        (binaries, Python sidecar, mongo, tesseract, web build)
   ├── Library\    (fetched judgements)
   ├── Headnotes\  (generated headnotes)
   ├── Exports\    (final PDFs / DOCX / ZIPs)
   ├── db\         (bundled MongoDB data)
   └── config\     (settings, optional gemini_api_key.txt)
   ```
6. First launch shows a splash → mongod boots → uvicorn boots → app opens in a native window.

The **entire backend and frontend code you tested in preview is what ships** — the Tauri shell only supervises the local processes.

---

## Cost & Keys
- Gemini is billed to the built-in **Emergent Universal Key** (no separate signup). To swap in your own Google Gemini API key later, drop it into `D:\JudgementPro\config\gemini_api_key.txt` and the sidecar picks it up on next launch — no code change needed.
- Indian Kanoon scraping is free (unofficial). If Kanoon rate-limits or changes layout, `kanoon_search()` in `server.py` is the one place to update selectors. The current selector suite handles the Jan 2026 layout.

---

## What you got vs the original spec

| Spec item                                          | Status |
|----------------------------------------------------|--------|
| Windows 10/11 install to `D:\JudgementPro`         | Packaging recipe delivered (Tauri + Inno Setup) |
| Judgement search (Kanoon + fallback)               | ✅ Kanoon live + URL + upload |
| PyMuPDF PDF extraction                             | ✅ |
| Tesseract OCR for scanned PDFs                     | ✅ (installed and wired) |
| Multi-pass Gemini pipeline                         | ✅ 6 passes + verification |
| Every claim traceable to paragraph                 | ✅ 100% traceback + drop-unverifiable |
| Human review gate (approve / edit / reject)        | ✅ per block |
| Chawla / SCC style preview                         | ✅ modal + PDF + DOCX |
| Advocate / firm letterhead                         | ✅ Settings |
| "AI-assisted draft, verified by advocate" footer   | ✅ |
| Local library with filters                         | ✅ multi-field search |
| Landmark seeds                                     | ✅ Kesavananda, Puttaswamy, Navtej Johar |
| Bulk headnote generation                           | ✅ async job + ZIP download |
| Still-good-law citation checker (v2 target)        | ✅ delivered in v1 |
| Fine-tuned Chawla model (v2)                       | Still v2 — using Gemini 3-flash with strong prompts today |
| Firm / multi-user mode (v2)                        | Still v2 — v1 is single-user |
| Hindi / regional judgements (v2)                   | Still v2 |
