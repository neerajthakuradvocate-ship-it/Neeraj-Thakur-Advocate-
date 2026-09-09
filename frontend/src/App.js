import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import "@/App.css";
import {
  Scale, Search, Upload, Sparkles, FileText, Download, Settings,
  Moon, Sun, Check, X, Edit3, ChevronRight, Loader2, Link as LinkIcon,
  BookOpen, Gavel, Trash2, RefreshCw,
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

/* ============== HEADER ============== */
function AppHeader({ dark, setDark, onOpenSettings, onExport, hasHeadnote }) {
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
function LibraryPane({ selectedId, onSelect, refreshKey, onLibraryChange }) {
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

  async function loadLibrary() {
    setLibLoading(true);
    try {
      const { data } = await axios.get(`${API}/judgements`);
      setLibrary(data);
    } finally { setLibLoading(false); }
  }
  useEffect(() => { loadLibrary(); }, [refreshKey]);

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
            placeholder="Search Indian Kanoon or library…"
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
        <div className="flex gap-1">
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
        </div>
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
                onClick={() => onSelect(j.id)}
                className={classNames(
                  "group px-3 py-2 rounded cursor-pointer border transition-all",
                  selectedId === j.id ? "border-2" : "border-transparent hover:bg-[var(--jp-elev)]"
                )}
                style={selectedId === j.id ? { background: "var(--jp-elev)", borderColor: "var(--jp-navy)" } : {}}
              >
                <div className="font-serif-legal text-[14px] font-semibold leading-snug line-clamp-2">
                  {j.title}
                </div>
                <div className="text-[11px] mt-1 flex items-center gap-2" style={{ color: "var(--jp-ink-3)" }}>
                  <BookOpen className="w-3 h-3" />
                  <span className="line-clamp-1">{j.court || "—"}</span>
                </div>
                <div className="flex items-center gap-1 mt-1">
                  <span className="jp-badge">{j.source}</span>
                  {j.date && <span className="jp-badge">{j.date}</span>}
                  <button
                    className="ml-auto opacity-0 group-hover:opacity-100 text-[var(--jp-crimson)]"
                    onClick={(e) => { e.stopPropagation(); deleteJ(j.id); }}
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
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
function JudgementViewer({ judgement, highlightPara, onClearHighlight }) {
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

function BlockCard({ block, onSetStatus, onEditSentence, onCiteClick }) {
  const [editing, setEditing] = useState(null);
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
              <span>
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
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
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
                {b.sentences.map(s => <div key={s.id}>{s.text}</div>)}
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
      />
      <div className="flex-1 flex overflow-hidden">
        <aside className="w-80 border-r shrink-0" style={{ borderColor: "var(--jp-border)", background: "var(--jp-elev)" }}>
          <LibraryPane
            selectedId={selectedId}
            onSelect={setSelectedId}
            refreshKey={refreshKey}
            onLibraryChange={() => setRefreshKey((k) => k + 1)}
          />
        </aside>
        <main className="flex-1 min-w-0">
          <JudgementViewer
            judgement={judgement}
            highlightPara={highlightPara}
            onClearHighlight={() => setHighlightPara(null)}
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
    </div>
  );
}
