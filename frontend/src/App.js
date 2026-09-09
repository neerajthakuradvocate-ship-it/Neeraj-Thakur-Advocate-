import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import "@/App.css";
import {
  Scale, Search, Upload, Sparkles, FileText, Download, Settings,
  Moon, Sun, Check, X, Edit3, ChevronRight, Loader2, Link as LinkIcon,
  BookOpen, Gavel, Trash2, RefreshCw, Copy, GitCompare, AlertTriangle,
} from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const PIPELINE_STEPS = [
  { key: "parse", label: "Structural Parse" },
  { key: "issues", label: "Issue Extraction" },
  { key: "held", label: "Holding Extraction" },
  { key: "ratio", label: "Ratio vs Obiter" },
  { key: "assembly", label: "Headnote Assembly" },
  { key: "verify", label: "Court Verification" },
];

const BLOCK_ORDER = ["catchwords", "acts", "facts", "issues", "held", "ratio", "obiter", "cases_referred"];

function classNames(...a) { return a.filter(Boolean).join(" "); }

function relativeTime(iso) {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Math.max(0, (Date.now() - then) / 1000);
  if (diff < 45) return "just now";
  if (diff < 90) return "1 min ago";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 7200) return "1 hour ago";
  if (diff < 86400) return `${Math.round(diff / 3600)} hours ago`;
  if (diff < 172800) return "yesterday";
  if (diff < 604800) return `${Math.round(diff / 86400)} days ago`;
  return new Date(iso).toLocaleDateString();
}

/* ============== HEADER ============== */
function AppHeader({ dark, setDark, onOpenSettings, onExport, hasHeadnote, onOpenCompare }) {
  return (
    <header className="flex items-center justify-between px-4 h-14 border-b" style={{ borderColor: "var(--jp-border)", background: "var(--jp-paper)" }}>
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded flex items-center justify-center" style={{ background: "var(--jp-navy)" }}>
          <Scale className="w-5 h-5 text-white" />
        </div>
        <div>
          <div className="font-serif-legal text-lg font-bold leading-none">Judgement Pro</div>
          <div className="text-[11px] font-mono-court uppercase tracking-wider" style={{ color: "var(--jp-ink-3)" }}>
            Court-Grade Headnote Generator
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          data-testid="open-compare-button"
          className="jp-btn"
          onClick={onOpenCompare}
          title="Compare two judgements side-by-side"
        >
          <GitCompare className="w-4 h-4" /> Compare
        </button>
        <button
          data-testid="export-court-pdf-button"
          className="jp-btn"
          disabled={!hasHeadnote}
          onClick={() => onExport("pdf")}
          title="Export Court-Ready PDF"
        >
          <Download className="w-4 h-4" /> PDF
        </button>
        <button
          data-testid="export-court-docx-button"
          className="jp-btn"
          disabled={!hasHeadnote}
          onClick={() => onExport("docx")}
          title="Export DOCX"
        >
          <FileText className="w-4 h-4" /> DOCX
        </button>
        <button
          data-testid="theme-toggle-button"
          className="jp-btn"
          onClick={() => setDark(!dark)}
          title="Toggle theme"
        >
          {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
        <button
          data-testid="open-settings-button"
          className="jp-btn"
          onClick={onOpenSettings}
        >
          <Settings className="w-4 h-4" /> Settings
        </button>
      </div>
    </header>
  );
}

/* ============== LIBRARY / SEARCH PANE ============== */
function LibraryPane({ selectedId, onSelect, refreshKey, onLibraryChange, onStartBulk }) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("library"); // library | kanoon
  const [kanoonRes, setKanoonRes] = useState([]);
  const [kanoonLoading, setKanoonLoading] = useState(false);
  const [library, setLibrary] = useState([]);
  const [libLoading, setLibLoading] = useState(false);
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlLoading, setUrlLoading] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [checked, setChecked] = useState(new Set());

  function toggleCheck(id) {
    const next = new Set(checked);
    next.has(id) ? next.delete(id) : next.add(id);
    setChecked(next);
  }
  function exitSelect() { setSelectMode(false); setChecked(new Set()); }

  async function loadLibrary(searchTerm) {
    setLibLoading(true);
    try {
      const url = searchTerm && searchTerm.trim()
        ? `${API}/judgements?q=${encodeURIComponent(searchTerm.trim())}`
        : `${API}/judgements`;
      const { data } = await axios.get(url);
      setLibrary(data);
    } finally { setLibLoading(false); }
  }
  useEffect(() => { loadLibrary(query); }, [refreshKey]);
  useEffect(() => {
    const t = setTimeout(() => { if (tab === "library") loadLibrary(query); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, tab]);

  async function runKanoonSearch() {
    if (!query.trim()) return;
    setKanoonLoading(true);
    setTab("kanoon");
    try {
      const { data } = await axios.post(`${API}/search/kanoon`, { query, page: 0 });
      setKanoonRes(data.results || []);
    } catch (e) {
      setKanoonRes([]);
    } finally { setKanoonLoading(false); }
  }

  async function fetchKanoonDoc(docId) {
    try {
      const { data } = await axios.post(`${API}/fetch/kanoon`, { doc_id: docId });
      await loadLibrary();
      onLibraryChange && onLibraryChange();
      onSelect(data.id);
      setTab("library");
    } catch (e) { alert("Fetch failed: " + (e.response?.data?.detail || e.message)); }
  }

  async function fetchUrl() {
    if (!urlInput.trim()) return;
    setUrlLoading(true);
    try {
      const { data } = await axios.post(`${API}/fetch/url`, { url: urlInput });
      setUrlInput("");
      await loadLibrary();
      onSelect(data.id);
    } catch (e) { alert("URL fetch failed"); }
    finally { setUrlLoading(false); }
  }

  async function handleUpload(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    const fd = new FormData();
    fd.append("file", f);
    fd.append("title", f.name);
    try {
      const { data } = await axios.post(`${API}/upload`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      await loadLibrary();
      onSelect(data.id);
    } catch (err) { alert("Upload failed"); }
    finally { setUploading(false); e.target.value = ""; }
  }

  async function deleteJ(id) {
    if (!window.confirm("Delete this judgement and its headnotes?")) return;
    await axios.delete(`${API}/judgements/${id}`);
    if (id === selectedId) onSelect(null);
    loadLibrary();
  }

  return (
    <div className="flex flex-col h-full jp-scroll" data-testid="library-pane">
      <div className="px-3 py-3 border-b space-y-2" style={{ borderColor: "var(--jp-border)" }}>
        <div className="flex items-center gap-2">
          <Search className="w-4 h-4" style={{ color: "var(--jp-ink-3)" }} />
          <input
            data-testid="kanoon-search-input"
            className="jp-input"
            placeholder="Search library or Indian Kanoon…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && runKanoonSearch()}
          />
        </div>
        <div className="flex gap-2">
          <button data-testid="kanoon-search-button" className="jp-btn jp-btn-primary flex-1 justify-center" onClick={runKanoonSearch}>
            {kanoonLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Kanoon
          </button>
          <button data-testid="upload-judgement-button" className="jp-btn flex-1 justify-center" onClick={() => fileRef.current?.click()}>
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Upload
          </button>
          <input ref={fileRef} type="file" accept=".pdf,.txt,.docx" hidden onChange={handleUpload} />
        </div>
        <div className="flex gap-2">
          <input
            className="jp-input"
            placeholder="Paste judgement URL (Kanoon / PDF)…"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && fetchUrl()}
          />
          <button className="jp-btn" onClick={fetchUrl}>
            {urlLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <LinkIcon className="w-4 h-4" />}
          </button>
        </div>
        <div className="flex gap-1 items-center">
          {["library", "kanoon"].map((t) => (
            <button
              key={t}
              className={classNames("px-3 py-1 text-xs font-semibold rounded", tab === t ? "jp-btn-primary" : "")}
              style={tab !== t ? { color: "var(--jp-ink-2)" } : {}}
              onClick={() => setTab(t)}
            >
              {t === "library" ? `Library (${library.length})` : `Kanoon Results (${kanoonRes.length})`}
            </button>
          ))}
          {tab === "library" && library.length > 0 && (
            <button
              data-testid="toggle-select-mode"
              className={classNames("ml-auto px-2 py-1 text-[11px] font-semibold rounded", selectMode ? "jp-btn-primary" : "jp-btn")}
              onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
              title={selectMode ? "Cancel selection" : "Bulk select for headnote generation"}
            >
              {selectMode ? "Cancel" : "Select"}
            </button>
          )}
        </div>
        {selectMode && (
          <div className="flex items-center gap-2 pt-1">
            <div className="text-[11px] font-mono-court" style={{ color: "var(--jp-ink-2)" }}>
              {checked.size} selected
            </div>
            <button
              className="text-[10px] underline"
              style={{ color: "var(--jp-ink-3)" }}
              onClick={() => setChecked(new Set(library.map((j) => j.id)))}
            >
              select all
            </button>
            <button
              data-testid="bulk-generate-button"
              className="jp-btn jp-btn-crimson ml-auto text-[11px] py-1"
              disabled={checked.size === 0}
              onClick={() => { onStartBulk(Array.from(checked)); exitSelect(); }}
            >
              <Sparkles className="w-3 h-3" /> Generate ({checked.size})
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto jp-scroll">
        {tab === "library" && (
          <div className="p-2 space-y-1">
            {libLoading && <div className="text-xs px-2 py-4" style={{ color: "var(--jp-ink-3)" }}>Loading…</div>}
            {!libLoading && library.length === 0 && (
              <div className="text-xs px-2 py-4" style={{ color: "var(--jp-ink-3)" }}>
                Empty. Search Kanoon or upload a PDF/DOCX.
              </div>
            )}
            {library.map((j) => (
              <div
                key={j.id}
                data-testid={`library-item-${j.id}`}
                onClick={() => (selectMode ? toggleCheck(j.id) : onSelect(j.id))}
                className={classNames(
                  "group px-3 py-2 rounded cursor-pointer border transition-all flex gap-2 items-start",
                  selectedId === j.id && !selectMode ? "border-2" : "border-transparent hover:bg-[var(--jp-elev)]"
                )}
                style={selectedId === j.id && !selectMode ? { background: "var(--jp-elev)", borderColor: "var(--jp-navy)" } : (selectMode && checked.has(j.id) ? { background: "var(--jp-amber-bg)", borderColor: "var(--jp-amber)" } : {})}
              >
                {selectMode && (
                  <input
                    type="checkbox"
                    data-testid={`select-check-${j.id}`}
                    className="mt-1 accent-[var(--jp-navy)]"
                    checked={checked.has(j.id)}
                    onChange={() => toggleCheck(j.id)}
                    onClick={(e) => e.stopPropagation()}
                  />
                )}
                <div className="flex-1 min-w-0">
                <div className="font-serif-legal text-[14px] font-semibold leading-snug line-clamp-2">
                  {j.title}
                </div>
                {(j.overruled_by || []).length > 0 && (
                  <div
                    data-testid={`overruled-badge-${j.id}`}
                    className="mt-1 flex items-center gap-1 text-[10.5px] font-semibold"
                    style={{ color: "var(--jp-crimson)" }}
                    title={`Marked overruled by: ${(j.overruled_by || []).map(o => o.source_title).join(", ")}`}
                  >
                    <AlertTriangle className="w-3 h-3" /> DEAD LAW · overruled by {j.overruled_by[0].source_title.split(" v.")[0]}
                  </div>
                )}
                <div className="text-[11px] mt-1 flex items-center gap-2" style={{ color: "var(--jp-ink-3)" }}>
                  <BookOpen className="w-3 h-3" />
                  <span className="line-clamp-1">{j.court || "—"}</span>
                </div>
                <div className="flex items-center gap-1 mt-1 flex-wrap">
                  <span className="jp-badge">{j.source}</span>
                  {j.date && <span className="jp-badge">{j.date}</span>}
                  {(j.tags || []).slice(0, 3).map((t) => (
                    <span key={t} className="jp-badge jp-badge-slate">#{t}</span>
                  ))}
                  <button
                    className="ml-auto opacity-0 group-hover:opacity-100 text-[var(--jp-crimson)]"
                    onClick={(e) => { e.stopPropagation(); deleteJ(j.id); }}
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === "kanoon" && (
          <div className="p-2 space-y-2">
            {kanoonLoading && <div className="text-xs px-2 py-4 shimmer" style={{ color: "var(--jp-ink-3)" }}>Searching Indian Kanoon…</div>}
            {!kanoonLoading && kanoonRes.length === 0 && (
              <div className="text-xs px-2 py-4" style={{ color: "var(--jp-ink-3)" }}>No results. Try a citation, party name, or Act.</div>
            )}
            {kanoonRes.map((r) => (
              <div key={r.doc_id} className="jp-card p-2.5">
                <div className="font-serif-legal text-[13.5px] font-semibold leading-snug line-clamp-2">{r.title}</div>
                <div className="text-[11px] mt-1" style={{ color: "var(--jp-ink-3)" }}>{r.court}</div>
                {r.snippet && <div className="text-[11.5px] mt-1 line-clamp-2" style={{ color: "var(--jp-ink-2)" }}>{r.snippet}</div>}
                <button
                  data-testid={`fetch-kanoon-${r.doc_id}`}
                  className="jp-btn jp-btn-primary mt-2 w-full justify-center text-[11px] py-1"
                  onClick={() => fetchKanoonDoc(r.doc_id)}
                >
                  Fetch & Import
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============== JUDGEMENT VIEWER PANE ============== */
function NotesTagsPanel({ judgement, onUpdate }) {
  const [notes, setNotes] = useState(judgement.notes || "");
  const [tagInput, setTagInput] = useState("");
  const [tags, setTags] = useState(judgement.tags || []);
  const [saving, setSaving] = useState(false);
  const [savedTick, setSavedTick] = useState(false);
  const [open, setOpen] = useState(!!(judgement.notes || (judgement.tags || []).length));
  const saveTimer = useRef(null);

  useEffect(() => {
    setNotes(judgement.notes || "");
    setTags(judgement.tags || []);
  }, [judgement.id]);

  async function persist(payload) {
    setSaving(true);
    try {
      const { data } = await axios.put(`${API}/judgements/${judgement.id}/notes`, payload);
      onUpdate && onUpdate(data);
      setSavedTick(true);
      setTimeout(() => setSavedTick(false), 1500);
    } finally { setSaving(false); }
  }

  function onNotesChange(v) {
    setNotes(v);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => persist({ notes: v }), 700);
  }

  function addTag() {
    const t = tagInput.trim().replace(/^#/, "");
    if (!t || tags.includes(t)) { setTagInput(""); return; }
    const next = [...tags, t];
    setTags(next);
    setTagInput("");
    persist({ tags: next });
  }

  function removeTag(t) {
    const next = tags.filter((x) => x !== t);
    setTags(next);
    persist({ tags: next });
  }

  return (
    <div className="jp-card mb-6" data-testid="notes-tags-panel">
      <button
        className="w-full flex items-center justify-between px-4 py-2 text-left"
        onClick={() => setOpen(!open)}
        data-testid="toggle-notes-panel"
      >
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4" style={{ color: "var(--jp-navy)" }} />
          <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--jp-ink-2)" }}>
            Advocate's Notes & Tags
          </span>
          {(notes || tags.length > 0) && !saving && !savedTick && judgement.notes_updated_at && (
            <span className="jp-badge jp-badge-emerald" data-testid="notes-updated-badge" title={new Date(judgement.notes_updated_at).toLocaleString()}>
              Edited {relativeTime(judgement.notes_updated_at)}
            </span>
          )}
          {(notes || tags.length > 0) && !judgement.notes_updated_at && !saving && !savedTick && (
            <span className="jp-badge jp-badge-emerald">Saved</span>
          )}
          {saving && <span className="jp-badge jp-badge-amber shimmer">Saving…</span>}
          {savedTick && !saving && <span className="jp-badge jp-badge-emerald"><Check className="w-3 h-3" /> Saved</span>}
        </div>
        <ChevronRight className={classNames("w-4 h-4 transition-transform", open && "rotate-90")} style={{ color: "var(--jp-ink-3)" }} />
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3">
          <div>
            <label className="text-[10px] font-mono-court uppercase tracking-wider" style={{ color: "var(--jp-ink-3)" }}>Private notes</label>
            <textarea
              data-testid="judgement-notes-textarea"
              className="jp-input mt-1 font-serif-legal"
              rows={3}
              placeholder="Your citation strategy, brief points, opposing arguments…"
              value={notes}
              onChange={(e) => onNotesChange(e.target.value)}
            />
          </div>
          <div>
            <label className="text-[10px] font-mono-court uppercase tracking-wider" style={{ color: "var(--jp-ink-3)" }}>Tags</label>
            <div className="flex flex-wrap gap-1 mt-1 items-center">
              {tags.map((t) => (
                <span key={t} className="jp-badge jp-badge-slate flex items-center gap-1" data-testid={`tag-${t}`}>
                  #{t}
                  <button onClick={() => removeTag(t)} className="hover:text-[var(--jp-crimson)]"><X className="w-3 h-3" /></button>
                </span>
              ))}
              <input
                data-testid="tag-input"
                className="jp-input !w-40 !py-1 !text-xs"
                placeholder="add tag + Enter"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }}
                onBlur={addTag}
              />
            </div>
          </div>
          <div className="text-[10.5px] italic" style={{ color: "var(--jp-ink-3)" }}>
            Notes and tags are saved automatically and become searchable from the library sidebar.
          </div>
        </div>
      )}
    </div>
  );
}

function JudgementViewer({ judgement, highlightPara, onClearHighlight, onJudgementUpdate }) {
  const paraRefs = useRef({});
  useEffect(() => {
    if (highlightPara != null && paraRefs.current[highlightPara]) {
      paraRefs.current[highlightPara].scrollIntoView({ behavior: "smooth", block: "center" });
      const t = setTimeout(() => onClearHighlight && onClearHighlight(), 2400);
      return () => clearTimeout(t);
    }
  }, [highlightPara]);

  if (!judgement) {
    return (
      <div className="h-full flex items-center justify-center px-8" style={{ background: "var(--jp-paper)" }}>
        <div className="text-center max-w-md">
          <Gavel className="w-14 h-14 mx-auto mb-4" style={{ color: "var(--jp-ink-3)" }} />
          <h2 className="font-serif-legal text-2xl font-bold mb-2">Select a Judgement</h2>
          <p className="text-sm" style={{ color: "var(--jp-ink-2)" }}>
            Search Indian Kanoon, upload a PDF/DOCX, or pick from the seeded landmarks
            (Puttaswamy, Navtej Johar).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto jp-scroll" style={{ background: "var(--jp-paper)" }} data-testid="judgement-viewer">
      <div className="max-w-3xl mx-auto px-8 py-6">
        <div className="text-center border-b pb-4 mb-6" style={{ borderColor: "var(--jp-border)" }}>
          <h1 className="font-serif-legal text-2xl font-bold mb-1">{judgement.title}</h1>
          <div className="text-sm" style={{ color: "var(--jp-ink-2)" }}>{judgement.court}</div>
          {judgement.date && <div className="text-xs mt-1 font-mono-court" style={{ color: "var(--jp-ink-3)" }}>{judgement.date}</div>}
          {judgement.citation && <div className="text-xs mt-1 font-mono-court" style={{ color: "var(--jp-crimson)" }}>{judgement.citation}</div>}
          {judgement.coram && (
            <div className="text-xs mt-2 italic font-serif-legal max-w-xl mx-auto" style={{ color: "var(--jp-ink-2)" }}>
              Coram: {judgement.coram}
            </div>
          )}
        </div>
        <NotesTagsPanel judgement={judgement} onUpdate={onJudgementUpdate} />
        <div className="font-serif-legal text-[15px] leading-[1.75]">
          {judgement.paragraphs.map((p) => (
            <p
              key={p.n}
              ref={(el) => (paraRefs.current[p.n] = el)}
              data-testid={`judgement-para-${p.n}`}
              className={classNames("mb-4 px-2 py-1 rounded", highlightPara === p.n && "jp-para-highlight")}
            >
              <span className="font-mono-court text-xs font-bold mr-2" style={{ color: "var(--jp-crimson)" }}>
                [¶ {p.n}]
              </span>
              {p.text}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ============== HEADNOTE EDITOR PANE ============== */
function HeadnoteEditor({ judgement, headnote, setHeadnote, generating, pipelineStage, onGenerate, onOpenPreview, onCiteClick }) {
  async function updateBlocks(newBlocks) {
    setHeadnote({ ...headnote, blocks: newBlocks });
    try {
      const { data } = await axios.put(`${API}/headnotes/${headnote.id}`, { blocks: newBlocks });
      setHeadnote(data);
    } catch (e) { /* silent */ }
  }

  function setBlockStatus(bid, status) {
    updateBlocks(headnote.blocks.map((b) => (b.id === bid ? { ...b, status } : b)));
  }

  function editSentence(bid, sid, newText) {
    updateBlocks(headnote.blocks.map((b) => b.id === bid ? {
      ...b, status: "edited",
      sentences: b.sentences.map((s) => s.id === sid ? { ...s, text: newText } : s)
    } : b));
  }

  const sortedBlocks = useMemo(() => {
    if (!headnote?.blocks) return [];
    return [...headnote.blocks].sort((a, b) => BLOCK_ORDER.indexOf(a.kind) - BLOCK_ORDER.indexOf(b.kind));
  }, [headnote]);

  if (!judgement) {
    return <div className="h-full flex items-center justify-center px-6 text-sm" style={{ color: "var(--jp-ink-3)" }}>Pick a judgement to begin.</div>;
  }

  return (
    <div className="h-full flex flex-col" style={{ background: "var(--jp-elev)" }} data-testid="headnote-editor">
      <div className="p-3 border-b" style={{ borderColor: "var(--jp-border)" }}>
        <div className="flex items-center justify-between mb-2">
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--jp-ink-2)" }}>Headnote Studio</div>
          {headnote && (
            <span className="jp-badge jp-badge-emerald">
              <Check className="w-3 h-3" /> {headnote.confidence}% Traced
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <button
            data-testid="generate-headnote-button"
            className="jp-btn jp-btn-crimson flex-1 justify-center"
            onClick={onGenerate}
            disabled={generating}
          >
            {generating ? <><Loader2 className="w-4 h-4 animate-spin" /> Generating…</> : <><Sparkles className="w-4 h-4" /> {headnote ? "Regenerate" : "Generate Headnote"}</>}
          </button>
          {headnote && (
            <button
              data-testid="view-court-preview-button"
              className="jp-btn"
              onClick={onOpenPreview}
              title="Court-ready preview"
            >
              <FileText className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {generating && (
        <div className="p-3 space-y-1.5 border-b" style={{ borderColor: "var(--jp-border)" }}>
          {PIPELINE_STEPS.map((s, i) => {
            const state = i < pipelineStage ? "done" : i === pipelineStage ? "active" : "pending";
            return (
              <div key={s.key} className={classNames("pipeline-step", state)}>
                <span className="font-mono-court font-bold">{i + 1}.</span>
                <span className="flex-1">{s.label}</span>
                {state === "active" && <Loader2 className="w-3 h-3 animate-spin" />}
                {state === "done" && <Check className="w-3 h-3" />}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex-1 overflow-y-auto jp-scroll p-3 space-y-3">
        {!headnote && !generating && (
          <div className="text-xs py-8 text-center" style={{ color: "var(--jp-ink-3)" }}>
            No headnote yet. Click <b>Generate Headnote</b> to run the 6-pass Gemini pipeline.
          </div>
        )}
        {headnote && sortedBlocks.map((block) => (
          <BlockCard
            key={block.id}
            block={block}
            onSetStatus={setBlockStatus}
            onEditSentence={editSentence}
            onCiteClick={onCiteClick}
            judgementTitle={judgement.title}
          />
        ))}
        {headnote?.verification_notes?.length > 0 && (
          <div className="jp-card p-3 text-[11px]" style={{ background: "var(--jp-amber-bg)", borderColor: "var(--jp-amber)", color: "var(--jp-amber)" }}>
            <div className="font-semibold mb-1">Verification notes:</div>
            <ul className="list-disc pl-4 space-y-0.5">
              {headnote.verification_notes.slice(0, 6).map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function BlockCard({ block, onSetStatus, onEditSentence, onCiteClick, judgementTitle }) {
  const [editing, setEditing] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  function copyCitation(s) {
    const paras = (s.paras && s.paras.length) ? ` [¶ ${s.paras.join(", ")}]` : "";
    const line = block.kind === "cases_referred"
      ? s.text + paras
      : `${judgementTitle || "Judgement"} — ${s.text}${paras}`;
    navigator.clipboard.writeText(line).then(() => {
      setCopiedId(s.id);
      setTimeout(() => setCopiedId(null), 1300);
    });
  }
  const badgeMap = {
    approved: <span className="jp-badge jp-badge-emerald"><Check className="w-3 h-3" /> Approved</span>,
    rejected: <span className="jp-badge jp-badge-crimson"><X className="w-3 h-3" /> Rejected</span>,
    edited: <span className="jp-badge jp-badge-amber"><Edit3 className="w-3 h-3" /> Edited</span>,
    pending: <span className="jp-badge">Pending</span>,
  };
  const kindColor = {
    catchwords: "var(--jp-navy)", acts: "var(--jp-navy)", held: "var(--jp-crimson)",
    ratio: "var(--jp-amber)", obiter: "var(--jp-slate)", facts: "var(--jp-ink-2)",
    issues: "var(--jp-ink-2)", cases_referred: "var(--jp-ink-2)",
  };
  return (
    <div className="jp-card p-3" style={{ opacity: block.status === "rejected" ? 0.4 : 1 }}>
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-bold uppercase tracking-wider" style={{ color: kindColor[block.kind] }}>
          {block.label}
        </div>
        <div className="flex items-center gap-1">
          {badgeMap[block.status] || badgeMap.pending}
          <button
            data-testid={`approve-block-${block.kind}`}
            className="jp-btn !p-1 !py-0.5"
            onClick={() => onSetStatus(block.id, block.status === "approved" ? "pending" : "approved")}
            title="Approve"
          >
            <Check className="w-3.5 h-3.5" style={{ color: "var(--jp-emerald)" }} />
          </button>
          <button
            data-testid={`edit-block-${block.kind}`}
            className="jp-btn !p-1 !py-0.5"
            onClick={() => setEditing(editing === "on" ? null : "on")}
            title="Edit"
          >
            <Edit3 className="w-3.5 h-3.5" style={{ color: "var(--jp-amber)" }} />
          </button>
          <button
            className="jp-btn !p-1 !py-0.5"
            onClick={() => onSetStatus(block.id, block.status === "rejected" ? "pending" : "rejected")}
            title="Reject"
          >
            <X className="w-3.5 h-3.5" style={{ color: "var(--jp-crimson)" }} />
          </button>
        </div>
      </div>
      <div className="font-serif-legal text-[14px] leading-relaxed space-y-2" style={{ color: "var(--jp-ink)" }}>
        {block.sentences.length === 0 && <div className="text-xs italic" style={{ color: "var(--jp-ink-3)" }}>Empty.</div>}
        {block.sentences.map((s) => (
          <div key={s.id} data-testid={`traceback-sentence-${s.id}`}>
            {editing === "on" ? (
              <textarea
                className="jp-input font-serif-legal !text-[14px]"
                rows={2}
                defaultValue={s.text}
                onBlur={(e) => { if (e.target.value !== s.text) onEditSentence(block.id, s.id, e.target.value); }}
              />
            ) : (
              <span className="group inline">
                {block.kind === "cases_referred" && s.citation_status && (
                  <CitationHealthBadge status={s.citation_status} note={s.citation_note} />
                )}
                {s.text}
                {s.paras && s.paras.length > 0 && s.paras.map((p) => (
                  <span
                    key={p}
                    className="cite-pill"
                    onClick={() => onCiteClick(p)}
                    title={`Jump to paragraph ${p}`}
                  >
                    ¶ {p}
                  </span>
                ))}
                <button
                  data-testid={`copy-citation-${s.id}`}
                  className="ml-1 opacity-40 group-hover:opacity-100 inline-flex items-center align-middle transition-opacity"
                  onClick={() => copyCitation(s)}
                  title="Copy citation line"
                  style={{ color: copiedId === s.id ? "var(--jp-emerald)" : "var(--jp-ink-3)" }}
                >
                  {copiedId === s.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function CitationHealthBadge({ status, note }) {
  const map = {
    good_law:      { label: "Good Law",      cls: "jp-badge-emerald", icon: "✓" },
    relied:        { label: "Relied On",     cls: "jp-badge-emerald", icon: "✓" },
    affirmed:      { label: "Affirmed",      cls: "jp-badge-emerald", icon: "✓" },
    distinguished: { label: "Distinguished", cls: "jp-badge-amber",   icon: "≠" },
    doubted:       { label: "Doubted",       cls: "jp-badge-amber",   icon: "?" },
    overruled:     { label: "Overruled",     cls: "jp-badge-crimson", icon: "✕" },
    unknown:       { label: "Unverified",    cls: "jp-badge",         icon: "•" },
  };
  const m = map[status] || map.unknown;
  return (
    <span
      className={classNames("jp-badge mr-1.5 align-middle", m.cls)}
      title={note || m.label}
      data-testid={`citation-health-${status}`}
      style={{ fontSize: "10px" }}
    >
      <span style={{ fontFamily: "'JetBrains Mono', monospace", marginRight: 3 }}>{m.icon}</span>
      {m.label}
    </span>
  );
}

/* ============== SETTINGS MODAL ============== */
function SettingsModal({ open, onClose, settings, setSettings }) {
  const [form, setForm] = useState(settings);
  useEffect(() => { setForm(settings); }, [settings, open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="jp-card p-6 w-full max-w-md" onClick={(e) => e.stopPropagation()} style={{ background: "var(--jp-paper)" }}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-serif-legal text-xl font-bold">Advocate & Chamber</h3>
          <button className="jp-btn !p-1" onClick={onClose}><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-3 text-sm">
          {[
            ["advocate_name", "Advocate Name"],
            ["firm_name", "Firm / Chamber Name"],
            ["bar_council", "Bar Council Enrolment No."],
            ["chamber_address", "Chamber Address"],
          ].map(([k, label]) => (
            <div key={k}>
              <label className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--jp-ink-2)" }}>{label}</label>
              <input
                className="jp-input mt-1"
                value={form[k] || ""}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </div>
          ))}
          <label className="flex items-center gap-2 mt-2 text-xs">
            <input
              type="checkbox"
              checked={form.include_letterhead ?? true}
              onChange={(e) => setForm({ ...form, include_letterhead: e.target.checked })}
            />
            Include letterhead on court-ready export
          </label>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button className="jp-btn" onClick={onClose}>Cancel</button>
          <button className="jp-btn jp-btn-primary" onClick={() => { setSettings(form); localStorage.setItem("jp_settings", JSON.stringify(form)); onClose(); }}>Save</button>
        </div>
      </div>
    </div>
  );
}

/* ============== COURT PREVIEW MODAL ============== */
function CourtPreviewModal({ open, onClose, judgement, headnote, settings }) {
  if (!open || !judgement || !headnote) return null;
  const blocks = [...headnote.blocks].sort((a, b) => BLOCK_ORDER.indexOf(a.kind) - BLOCK_ORDER.indexOf(b.kind))
    .filter((b) => b.status !== "rejected" && b.sentences.length > 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center overflow-y-auto py-8" onClick={onClose}>
      <div className="w-full max-w-4xl mx-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-2 px-2">
          <div className="text-white text-sm font-semibold">Court-Ready Preview (Chawla / SCC Style)</div>
          <button className="jp-btn" onClick={onClose}><X className="w-4 h-4" /> Close</button>
        </div>
        <div className="legal-preview jp-scroll" style={{ maxHeight: "85vh", overflowY: "auto" }}>
          {settings.include_letterhead && (settings.advocate_name || settings.firm_name) && (
            <div style={{ textAlign: "center", borderBottom: "2px double #333", paddingBottom: 8, marginBottom: 14 }}>
              <div style={{ fontSize: "16pt", fontWeight: 700, letterSpacing: "0.05em" }}>{settings.firm_name || settings.advocate_name}</div>
              {settings.firm_name && settings.advocate_name && <div style={{ fontSize: "10pt" }}>{settings.advocate_name}</div>}
              {settings.bar_council && <div style={{ fontSize: "10pt" }}>Bar Council Enrolment No.: {settings.bar_council}</div>}
              {settings.chamber_address && <div style={{ fontSize: "10pt" }}>{settings.chamber_address}</div>}
            </div>
          )}
          <div style={{ textAlign: "center", fontWeight: 700, fontSize: "13pt" }}>PUBLICATION HEADNOTE</div>
          <div style={{ textAlign: "center", fontWeight: 700, fontSize: "12.5pt", margin: "6px 0 2px" }}>{judgement.title}</div>
          <div style={{ textAlign: "center", fontSize: "10.5pt", color: "#333", marginBottom: 10 }}>
            {judgement.court}{judgement.date ? ` — ${judgement.date}` : ""}
          </div>
          {blocks.map((b) => {
            if (b.kind === "catchwords") return (
              <div key={b.id} className="catchwords">{b.sentences.map(s => s.text).join(" — ")}</div>
            );
            if (b.kind === "acts") return (
              <div key={b.id} style={{ textAlign: "center", marginBottom: 10, fontStyle: "italic" }}>
                {b.sentences.map(s => s.text).join(", ")}
              </div>
            );
            if (b.kind === "held") return (
              <div key={b.id} className="held-block">
                <span className="held-lead">Held, </span>
                that {b.sentences.map((s, i) => (
                  <span key={s.id}>
                    {s.text}
                    {s.paras?.length > 0 && <span style={{ color: "#8B1E1E", fontFamily: "JetBrains Mono, monospace", fontSize: "9.5pt" }}> [¶ {s.paras.join(", ")}]</span>}
                    {i < b.sentences.length - 1 ? " " : ""}
                  </span>
                ))}
              </div>
            );
            if (b.kind === "cases_referred") return (
              <div key={b.id} style={{ margin: "8px 0" }}>
                <span className="blabel">Cases Referred.—</span><br />
                {b.sentences.map(s => (
                  <div key={s.id}>
                    {s.citation_status && <CitationHealthBadge status={s.citation_status} note={s.citation_note} />}
                    {s.text}
                  </div>
                ))}
              </div>
            );
            return (
              <div key={b.id} style={{ margin: "8px 0", textAlign: "justify" }}>
                <span className="blabel">{b.label}.—</span>{" "}
                {b.sentences.map((s, i) => (
                  <span key={s.id}>
                    {s.text}
                    {s.paras?.length > 0 && <span style={{ color: "#8B1E1E", fontFamily: "JetBrains Mono, monospace", fontSize: "9.5pt" }}> [¶ {s.paras.join(", ")}]</span>}
                    {i < b.sentences.length - 1 ? " " : ""}
                  </span>
                ))}
              </div>
            );
          })}
          <div style={{ marginTop: 24, borderTop: "1px solid #999", paddingTop: 6, fontSize: "9pt", color: "#555", textAlign: "center" }}>
            AI-assisted draft, verified by advocate. Generated by Judgement Pro.
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============== COMPARE MODAL ============== */
function CompareModal({ open, onClose }) {
  const [library, setLibrary] = useState([]);
  const [aId, setAId] = useState("");
  const [bId, setBId] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!open) return;
    axios.get(`${API}/judgements`).then(({ data }) => setLibrary(data));
    setData(null); setErr("");
  }, [open]);

  async function runCompare() {
    if (!aId || !bId || aId === bId) { setErr("Pick two different judgements."); return; }
    setErr(""); setLoading(true);
    try {
      const { data } = await axios.get(`${API}/compare`, { params: { a: aId, b: bId } });
      setData(data);
    } catch (e) { setErr(e.response?.data?.detail || "Compare failed"); }
    finally { setLoading(false); }
  }

  function renderBlocks(side) {
    if (!side) return <div className="text-xs italic" style={{ color: "var(--jp-ink-3)" }}>—</div>;
    const j = side.judgement;
    const h = side.headnote;
    if (!h) return (
      <div className="text-xs italic" style={{ color: "var(--jp-ink-3)" }}>
        No headnote generated yet for this judgement. Generate one first.
      </div>
    );
    const wanted = ["held", "ratio", "obiter", "issues", "facts"];
    const blocks = h.blocks.filter((b) => wanted.includes(b.kind) && b.sentences.length > 0);
    return (
      <div className="space-y-3">
        <div className="text-[11px] font-mono-court" style={{ color: "var(--jp-ink-3)" }}>
          {j.court}{j.citation ? ` · ${j.citation}` : ""}
        </div>
        {blocks.sort((a, b) => wanted.indexOf(a.kind) - wanted.indexOf(b.kind)).map((b) => (
          <div key={b.id}>
            <div className="text-[10px] font-mono-court uppercase tracking-wider mb-1" style={{ color: "var(--jp-crimson)" }}>{b.label}</div>
            <div className="font-serif-legal text-[13.5px] leading-relaxed space-y-1.5">
              {b.sentences.map((s) => (
                <div key={s.id}>
                  {s.text}
                  {s.paras?.length > 0 && <span className="font-mono-court text-[10px] ml-1" style={{ color: "var(--jp-crimson)" }}> [¶ {s.paras.join(", ")}]</span>}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center py-6 overflow-y-auto" onClick={onClose} data-testid="compare-modal">
      <div className="jp-card p-5 w-full max-w-6xl mx-4" onClick={(e) => e.stopPropagation()} style={{ background: "var(--jp-paper)" }}>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="font-serif-legal text-lg font-bold flex items-center gap-2"><GitCompare className="w-4 h-4" /> Compare Two Judgements</h3>
            <div className="text-xs" style={{ color: "var(--jp-ink-3)" }}>
              See how their Held, Ratio and Obiter diverge on the same statute.
            </div>
          </div>
          <button className="jp-btn !p-1" onClick={onClose}><X className="w-4 h-4" /></button>
        </div>
        <div className="grid grid-cols-2 gap-3 mb-3">
          {[["A", aId, setAId], ["B", bId, setBId]].map(([lbl, val, setter]) => (
            <div key={lbl}>
              <label className="text-[10px] font-mono-court uppercase tracking-wider" style={{ color: "var(--jp-ink-3)" }}>Judgement {lbl}</label>
              <select
                data-testid={`compare-select-${lbl.toLowerCase()}`}
                className="jp-input mt-1"
                value={val}
                onChange={(e) => setter(e.target.value)}
              >
                <option value="">— pick a judgement —</option>
                {library.map((j) => (
                  <option key={j.id} value={j.id}>{j.title.slice(0, 90)}</option>
                ))}
              </select>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 mb-4">
          <button
            data-testid="compare-run-button"
            className="jp-btn jp-btn-primary"
            onClick={runCompare}
            disabled={loading || !aId || !bId || aId === bId}
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitCompare className="w-4 h-4" />} Compare
          </button>
          {err && <span className="text-xs" style={{ color: "var(--jp-crimson)" }}>{err}</span>}
        </div>
        {data && (
          <div className="grid grid-cols-2 gap-4 max-h-[65vh] overflow-y-auto jp-scroll">
            {[data.a, data.b].map((side, i) => (
              <div key={i} className="jp-card p-3">
                <div className="font-serif-legal font-bold text-[14px] mb-1 pb-2 border-b" style={{ borderColor: "var(--jp-border)" }}>
                  {side.judgement.title}
                </div>
                {renderBlocks(side)}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============== BULK PROGRESS MODAL ============== */
function BulkProgressModal({ jobId, onClose, onDone, settings }) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const [zipping, setZipping] = useState(false);
  useEffect(() => {
    if (!jobId) return;
    let stop = false;
    async function tick() {
      try {
        const { data } = await axios.get(`${API}/bulk/jobs/${jobId}`);
        if (stop) return;
        setJob(data);
        if (data.status === "done") { onDone && onDone(); return; }
        setTimeout(tick, 2000);
      } catch (e) {
        if (!stop) { setError("Lost connection to job."); }
      }
    }
    tick();
    return () => { stop = true; };
  }, [jobId, onDone]);

  if (!jobId) return null;
  const pct = job ? Math.round((job.completed / job.total) * 100) : 0;
  const items = job ? job.order.map((id) => ({ id, ...job.items[id] })) : [];
  const statusIcon = {
    queued: <span className="jp-badge">queued</span>,
    running: <span className="jp-badge jp-badge-amber shimmer flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> running</span>,
    done: <span className="jp-badge jp-badge-emerald flex items-center gap-1"><Check className="w-3 h-3" /> done</span>,
    failed: <span className="jp-badge jp-badge-crimson flex items-center gap-1"><X className="w-3 h-3" /> failed</span>,
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={onClose} data-testid="bulk-progress-modal">
      <div className="jp-card p-5 w-full max-w-2xl" onClick={(e) => e.stopPropagation()} style={{ background: "var(--jp-paper)" }}>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="font-serif-legal text-lg font-bold">Bulk Headnote Generation</h3>
            <div className="text-xs" style={{ color: "var(--jp-ink-3)" }}>
              Multi-pass Gemini pipeline runs sequentially per judgement (~30-45s each).
            </div>
          </div>
          <button className="jp-btn !p-1" onClick={onClose}><X className="w-4 h-4" /></button>
        </div>

        {error && <div className="text-xs mb-2" style={{ color: "var(--jp-crimson)" }}>{error}</div>}
        {!job && <div className="text-sm shimmer">Starting job…</div>}

        {job && (
          <>
            <div className="mb-3">
              <div className="flex justify-between text-[11px] mb-1 font-mono-court" style={{ color: "var(--jp-ink-2)" }}>
                <span>{job.completed} / {job.total} complete</span>
                <span>succeeded: {job.succeeded} · failed: {job.failed}</span>
              </div>
              <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: "var(--jp-elev)" }}>
                <div className="h-full transition-all" style={{ width: `${pct}%`, background: job.status === "done" ? "var(--jp-emerald)" : "var(--jp-navy)" }} />
              </div>
            </div>
            <div className="max-h-[50vh] overflow-y-auto jp-scroll space-y-1.5 pr-1">
              {items.map((it) => (
                <div key={it.id} className="flex items-center gap-2 px-2 py-1.5 rounded" style={{ background: "var(--jp-elev)" }}>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-serif-legal truncate">{it.title}</div>
                    {it.status === "done" && (
                      <div className="text-[10px] font-mono-court" style={{ color: "var(--jp-ink-3)" }}>
                        confidence {it.confidence}% traced
                      </div>
                    )}
                    {it.status === "failed" && (
                      <div className="text-[10px]" style={{ color: "var(--jp-crimson)" }}>{it.error}</div>
                    )}
                  </div>
                  {statusIcon[it.status] || statusIcon.queued}
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 mt-4">
              {job.status === "done" && job.succeeded > 0 && (
                <button
                  data-testid="bulk-download-zip-button"
                  className="jp-btn jp-btn-crimson"
                  disabled={zipping}
                  onClick={async () => {
                    setZipping(true);
                    try {
                      const res = await axios.post(`${API}/bulk/jobs/${jobId}/export-zip`, {
                        advocate_name: settings?.advocate_name || "",
                        firm_name: settings?.firm_name || "",
                        bar_council: settings?.bar_council || "",
                        chamber_address: settings?.chamber_address || "",
                        include_letterhead: settings?.include_letterhead ?? true,
                      }, { responseType: "blob", timeout: 120000 });
                      const url = window.URL.createObjectURL(new Blob([res.data]));
                      const a = document.createElement("a");
                      a.href = url; a.download = `headnotes-${jobId.slice(0, 8)}.zip`; a.click();
                      window.URL.revokeObjectURL(url);
                    } catch (e) { alert("Zip export failed"); }
                    finally { setZipping(false); }
                  }}
                >
                  {zipping ? <><Loader2 className="w-4 h-4 animate-spin" /> Preparing…</> : <><Download className="w-4 h-4" /> Download {job.succeeded} PDFs as ZIP</>}
                </button>
              )}
              <button
                data-testid="bulk-close-button"
                className="jp-btn jp-btn-primary"
                onClick={onClose}
                disabled={job.status !== "done"}
              >
                {job.status === "done" ? "Close" : "Running… you can keep working"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ============== MAIN APP ============== */
export default function App() {
  const [dark, setDark] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [judgement, setJudgement] = useState(null);
  const [headnote, setHeadnote] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [pipelineStage, setPipelineStage] = useState(0);
  const [highlightPara, setHighlightPara] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [bulkJobId, setBulkJobId] = useState(null);
  const [settings, setSettings] = useState(() => {
    try { return JSON.parse(localStorage.getItem("jp_settings") || "{}"); } catch { return {}; }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    if (!selectedId) { setJudgement(null); setHeadnote(null); return; }
    (async () => {
      const { data } = await axios.get(`${API}/judgements/${selectedId}`);
      setJudgement(data);
      const { data: hns } = await axios.get(`${API}/headnotes/by-judgement/${selectedId}`);
      setHeadnote(hns[0] || null);
    })();
  }, [selectedId]);

  async function onGenerate() {
    if (!selectedId) return;
    setGenerating(true);
    setPipelineStage(0);
    const stageTimer = setInterval(() => {
      setPipelineStage((s) => Math.min(s + 1, PIPELINE_STEPS.length - 1));
    }, 3500);
    try {
      const { data } = await axios.post(`${API}/headnotes/generate/${selectedId}`, {}, { timeout: 180000 });
      clearInterval(stageTimer);
      setPipelineStage(PIPELINE_STEPS.length);
      setTimeout(() => { setHeadnote(data); setGenerating(false); }, 400);
    } catch (e) {
      clearInterval(stageTimer);
      setGenerating(false);
      alert("Generation failed: " + (e.response?.data?.detail || e.message));
    }
  }

  async function onExport(kind) {
    if (!headnote || !judgement) return;
    const payload = {
      judgement_id: judgement.id,
      headnote_id: headnote.id,
      advocate_name: settings.advocate_name || "",
      firm_name: settings.firm_name || "",
      bar_council: settings.bar_council || "",
      chamber_address: settings.chamber_address || "",
      include_letterhead: settings.include_letterhead ?? true,
    };
    try {
      const res = await axios.post(`${API}/export/${kind}`, payload, { responseType: "blob", timeout: 60000 });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = `headnote-${judgement.id.slice(0, 8)}.${kind}`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (e) { alert("Export failed"); }
  }

  return (
    <div className="h-screen w-screen flex flex-col" style={{ background: "var(--jp-bg)" }}>
      <AppHeader
        dark={dark}
        setDark={setDark}
        onOpenSettings={() => setSettingsOpen(true)}
        onExport={onExport}
        hasHeadnote={!!headnote}
        onOpenCompare={() => setCompareOpen(true)}
      />
      <div className="flex-1 flex overflow-hidden">
        <aside className="w-80 border-r shrink-0" style={{ borderColor: "var(--jp-border)", background: "var(--jp-elev)" }}>
          <LibraryPane
            selectedId={selectedId}
            onSelect={setSelectedId}
            refreshKey={refreshKey}
            onLibraryChange={() => setRefreshKey((k) => k + 1)}
            onStartBulk={async (ids) => {
              try {
                const { data } = await axios.post(`${API}/bulk/generate`, { judgement_ids: ids });
                setBulkJobId(data.id);
              } catch (e) { alert("Bulk start failed: " + (e.response?.data?.detail || e.message)); }
            }}
          />
        </aside>
        <main className="flex-1 min-w-0">
          <JudgementViewer
            judgement={judgement}
            highlightPara={highlightPara}
            onClearHighlight={() => setHighlightPara(null)}
            onJudgementUpdate={(updated) => { setJudgement(updated); setRefreshKey((k) => k + 1); }}
          />
        </main>
        <aside className="w-[440px] border-l shrink-0" style={{ borderColor: "var(--jp-border)" }}>
          <HeadnoteEditor
            judgement={judgement}
            headnote={headnote}
            setHeadnote={setHeadnote}
            generating={generating}
            pipelineStage={pipelineStage}
            onGenerate={onGenerate}
            onOpenPreview={() => setPreviewOpen(true)}
            onCiteClick={setHighlightPara}
          />
        </aside>
      </div>
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        setSettings={setSettings}
      />
      <CourtPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        judgement={judgement}
        headnote={headnote}
        settings={settings}
      />
      <BulkProgressModal
        jobId={bulkJobId}
        settings={settings}
        onClose={() => setBulkJobId(null)}
        onDone={() => {
          setRefreshKey((k) => k + 1);
          if (selectedId) {
            axios.get(`${API}/headnotes/by-judgement/${selectedId}`).then(({ data }) => setHeadnote(data[0] || null));
          }
        }}
      />
      <CompareModal open={compareOpen} onClose={() => setCompareOpen(false)} />
    </div>
  );
}
