# Judgement Pro — Court-Grade Headnote Generator

## Problem Statement
Windows 10/11 desktop app to search Indian judgements, auto-generate publication-grade headnotes (Chawla/SCC/AIR standard) via multi-pass Gemini pipeline, and export court-ready PDF/DOCX. Delivered as web app in preview + Windows packaging instructions in `/app/WINDOWS_PACKAGING.md`.

## Architecture
- Backend: FastAPI (`/app/backend/server.py`) — Indian Kanoon scraper (real live queries), PyMuPDF + Tesseract OCR extraction, 5-pass Gemini 3-flash pipeline, WeasyPrint PDF + python-docx export, MongoDB storage
- Frontend: React 3-pane workspace (`/app/frontend/src/App.js`) — Library/Search | Judgement Viewer with numbered paragraphs | Headnote Editor with sentence-to-paragraph traceback and Chawla-style preview modal
- Design: EB Garamond serif for legal preview, Plus Jakarta Sans for UI, JetBrains Mono for citations

## Core Requirements (Locked)
- Kanoon search + upload + URL fetch
- Multi-pass Gemini pipeline (Structural Parse → Issues → Holdings → Ratio/Obiter → Facts → Assembly + Verification)
- Every headnote sentence traceable to source paragraph number
- Court-ready PDF + DOCX with optional advocate letterhead
- Local library with delete + refresh

## Implemented (2026-01)
- Landmark seed data: K.S. Puttaswamy, Navtej Singh Johar
- Indian Kanoon live search (regex handles `/docfragment/` URLs — Jan 2026 layout)
- File upload: PDF (with OCR fallback via Tesseract), DOCX, TXT
- 6-block headnote: catchwords, acts, facts, issues, held, ratio, obiter, cases referred
- Sentence-level traceback pills (¶ N) that scroll and highlight paragraph in viewer
- Approve/Edit/Reject per block
- Court preview modal (Chawla layout) + PDF/DOCX export

## Backlog / v2
- Bulk headnote generation for saved collections
- Firm/multi-user shared library
- "Still good law" citation checker
- Custom firm templates
- Indian Kanoon paid API
- Hindi/regional judgement support
