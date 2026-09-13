"""Judgement Pro — Court-Grade Headnote Generator Backend"""
from fastapi import FastAPI, APIRouter, HTTPException, UploadFile, File, Form
from fastapi.responses import Response
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import re
import io
import json
import uuid
import asyncio
import logging
from pathlib import Path
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any

import httpx
from bs4 import BeautifulSoup
import fitz  # PyMuPDF
from PIL import Image
import pytesseract
from pydantic import BaseModel, Field, ConfigDict
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from weasyprint import HTML

from emergentintegrations.llm.chat import LlmChat, UserMessage

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")
GEMINI_MODEL = "gemini-3-flash-preview"

app = FastAPI(title="Judgement Pro")
api_router = APIRouter(prefix="/api")

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("judgement_pro")


# ---------- MODELS ----------
def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Judgement(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    title: str
    court: Optional[str] = None
    date: Optional[str] = None
    citation: Optional[str] = None
    coram: Optional[str] = None
    parties: Optional[str] = None
    counsel: Optional[str] = None
    source: str = "upload"  # upload | kanoon | url
    source_url: Optional[str] = None
    kanoon_id: Optional[str] = None
    paragraphs: List[Dict[str, Any]] = Field(default_factory=list)  # [{n:int, text:str}]
    raw_text: str = ""
    acts: List[str] = Field(default_factory=list)
    tags: List[str] = Field(default_factory=list)
    notes: str = ""
    notes_updated_at: Optional[str] = None
    overruled_by: List[Dict[str, Any]] = Field(default_factory=list)  # [{headnote_id, source_title, cite, note}]
    created_at: str = Field(default_factory=utc_now_iso)


class SearchRequest(BaseModel):
    query: str
    page: int = 0


class FetchKanoonRequest(BaseModel):
    doc_id: str


class FetchUrlRequest(BaseModel):
    url: str


class HeadnoteBlock(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    kind: str  # catchwords | acts | facts | issues | held | ratio | obiter | cases_referred
    label: str
    sentences: List[Dict[str, Any]] = Field(default_factory=list)  # [{text, paras:[int], id}]
    status: str = "pending"  # pending | approved | edited | rejected


class Headnote(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    judgement_id: str
    blocks: List[Dict[str, Any]] = Field(default_factory=list)
    confidence: int = 0
    verification_notes: List[str] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class ExportRequest(BaseModel):
    judgement_id: str
    headnote_id: str
    advocate_name: Optional[str] = ""
    firm_name: Optional[str] = ""
    bar_council: Optional[str] = ""
    chamber_address: Optional[str] = ""
    include_letterhead: bool = True
    include_body: bool = False  # if True, appends full numbered judgement paragraphs


# ---------- HELPERS ----------
PARA_SPLIT_RE = re.compile(r"(?:^|\n)\s*(\d{1,3})\.\s+", re.MULTILINE)


def paragraphize(text: str) -> List[Dict[str, Any]]:
    """Break judgement text into numbered paragraphs. Uses '1.' style markers, falls back to blank-line split."""
    text = text.replace("\r\n", "\n").strip()
    if not text:
        return []
    # Try to find numbered paragraphs like "1. ...", "2. ..."
    matches = list(PARA_SPLIT_RE.finditer(text))
    paras: List[Dict[str, Any]] = []
    if len(matches) >= 3:
        for idx, m in enumerate(matches):
            n = int(m.group(1))
            start = m.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
            body = text[start:end].strip()
            if body:
                paras.append({"n": n, "text": body})
    if not paras:
        chunks = [c.strip() for c in re.split(r"\n\s*\n", text) if c.strip()]
        paras = [{"n": i + 1, "text": c} for i, c in enumerate(chunks)]
    return paras


def extract_pdf_text(pdf_bytes: bytes) -> str:
    """Extract text from PDF; fall back to OCR for scanned pages."""
    text_parts: List[str] = []
    try:
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid PDF: {e}")
    for page in doc:
        txt = page.get_text("text")
        if txt.strip():
            text_parts.append(txt)
        else:
            # OCR fallback
            try:
                pix = page.get_pixmap(dpi=200)
                img = Image.open(io.BytesIO(pix.tobytes("png")))
                ocr_txt = pytesseract.image_to_string(img)
                text_parts.append(ocr_txt)
            except Exception as e:
                logger.warning(f"OCR failed on page: {e}")
    doc.close()
    return "\n\n".join(text_parts)


async def kanoon_search(query: str, page: int = 0) -> List[Dict[str, Any]]:
    """Scrape Indian Kanoon search results."""
    from urllib.parse import quote_plus
    url = f"https://indiankanoon.org/search/?formInput={quote_plus(query)}&pagenum={page}"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    async with httpx.AsyncClient(timeout=25.0, follow_redirects=True) as cx:
        r = await cx.get(url, headers=headers)
    if r.status_code != 200:
        return []
    soup = BeautifulSoup(r.text, "html.parser")
    results = []
    logger.info(f"kanoon_search q='{query}' status={r.status_code} html_len={len(r.text)} results_selected={len(soup.select('article.result'))}")
    # Kanoon uses <article class="result"> containing <h4 class="result_title"><a>, and either <div class="docsource_main"> or "[Constitution]" style tag, plus <div class="headline"> for snippet
    for res in soup.select("article.result, div.result")[:15]:
        title_el = res.select_one(".result_title a") or res.select_one("a")
        if not title_el:
            continue
        href = title_el.get("href", "")
        m = re.search(r"/doc(?:fragment)?/(\d+)", href)
        doc_id = m.group(1) if m else ""
        if not doc_id:
            continue
        court_el = res.select_one(".docsource_main") or res.select_one(".docsource")
        # Fallback: bracketed tag inside result_title like [Constitution] / [Section]
        court = court_el.get_text(strip=True) if court_el else ""
        if not court:
            title_block = res.select_one(".result_title")
            if title_block:
                extras = [a.get_text(strip=True) for a in title_block.select("a")[1:]]
                if extras:
                    court = " · ".join(extras)
        snippet_el = res.select_one(".headline") or res.select_one(".fragment") or res.select_one("p")
        results.append({
            "doc_id": doc_id,
            "title": title_el.get_text(strip=True),
            "court": court,
            "snippet": snippet_el.get_text(" ", strip=True)[:280] if snippet_el else "",
            "url": f"https://indiankanoon.org{href}" if href.startswith("/") else href,
        })
    return results


async def kanoon_fetch_doc(doc_id: str) -> Dict[str, Any]:
    """Fetch judgement text from Indian Kanoon."""
    url = f"https://indiankanoon.org/doc/{doc_id}/"
    headers = {"User-Agent": "Mozilla/5.0 JudgementPro/1.0"}
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as cx:
        r = await cx.get(url, headers=headers)
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Kanoon fetch failed: {r.status_code}")
    soup = BeautifulSoup(r.text, "html.parser")
    title_el = soup.select_one("h2.doc_title") or soup.select_one("title")
    court_el = soup.select_one("h2.doc_author") or soup.select_one("div.docsource_main")
    body = soup.select_one("div.judgments") or soup.select_one("pre") or soup
    # Kanoon uses <p> with id="pre_1" etc for paragraphs
    paras = []
    for p in body.select("p"):
        n_attr = p.get("id", "")
        m = re.match(r"pre_(\d+)", n_attr)
        text = p.get_text(" ", strip=True)
        if not text:
            continue
        n = int(m.group(1)) if m else len(paras) + 1
        paras.append({"n": n, "text": text})
    if not paras:
        raw = body.get_text("\n", strip=True)
        paras = paragraphize(raw)
    raw_text = "\n\n".join(f"{p['n']}. {p['text']}" for p in paras)
    return {
        "title": title_el.get_text(strip=True) if title_el else f"Doc {doc_id}",
        "court": court_el.get_text(strip=True) if court_el else "",
        "paragraphs": paras,
        "raw_text": raw_text,
        "source_url": url,
    }


def _para_map_str(paras: List[Dict[str, Any]], max_chars: int = 22000) -> str:
    """Serialize paragraphs as [P#] text ... for LLM prompt with length limit."""
    out = []
    total = 0
    for p in paras:
        chunk = f"[P{p['n']}] {p['text']}"
        if total + len(chunk) > max_chars:
            out.append("[...truncated for length...]")
            break
        out.append(chunk)
        total += len(chunk)
    return "\n\n".join(out)


async def _gemini_json(system: str, user_text: str, session: str) -> Dict[str, Any]:
    """Call Gemini and parse JSON response (with fenced-block tolerance)."""
    if not EMERGENT_LLM_KEY:
        raise HTTPException(status_code=500, detail="EMERGENT_LLM_KEY missing")
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=session,
        system_message=system,
    ).with_model("gemini", GEMINI_MODEL)
    msg = UserMessage(text=user_text)
    resp = await chat.send_message(msg)
    text = resp if isinstance(resp, str) else str(resp)
    # Strip code fences
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if m:
        text = m.group(1)
    else:
        # find first JSON object
        m = re.search(r"\{.*\}", text, re.DOTALL)
        if m:
            text = m.group(0)
    try:
        return json.loads(text)
    except Exception as e:
        logger.warning(f"Gemini JSON parse failed: {e}; raw={text[:200]}")
        return {}


# ---------- PIPELINE ----------
async def run_headnote_pipeline(judgement: Dict[str, Any]) -> Dict[str, Any]:
    """Multi-pass Gemini pipeline. Returns Headnote dict."""
    paras = judgement.get("paragraphs", [])
    if not paras:
        raise HTTPException(status_code=400, detail="Judgement has no paragraphs")

    para_str = _para_map_str(paras)
    session = f"headnote-{judgement['id']}"
    verification_notes: List[str] = []

    # Pass A: Structural parse — citation, coram, parties, acts/sections, cases cited, final order
    sys_a = (
        "You are an Indian legal reporter following the Chawla/SCC/AIR standard. "
        "Parse the judgement into structured metadata. Return STRICT JSON only."
    )
    prompt_a = f"""Judgement paragraphs (each tagged [P#]):

{para_str}

Return JSON with keys:
{{
 "citation": "e.g. AIR 2018 SC 4321 or (2018) 10 SCC 1",
 "coram": "bench names",
 "parties": "Petitioner v. Respondent",
 "counsel": "counsel for both sides",
 "acts": ["list of Acts & Sections"],
 "cases_relied": [{{"cite":"", "paras":[int]}}],
 "cases_distinguished": [{{"cite":"", "paras":[int]}}],
 "final_order": {{"text":"", "paras":[int]}}
}}
Only include facts explicitly present in the text. Use [] if unknown."""
    parse = await _gemini_json(sys_a, prompt_a, session + "-A")

    # Pass B: Issues (in court's own words)
    sys_b = (
        "You extract the legal issues framed by the court, in the court's own words. "
        "Return STRICT JSON only."
    )
    prompt_b = f"""Paragraphs:

{para_str}

Return JSON: {{"issues":[{{"text":"issue as framed", "paras":[int]}}]}}
Every issue MUST cite the paragraph number(s) where it is found. Do not invent."""
    issues = await _gemini_json(sys_b, prompt_b, session + "-B")

    # Pass C: Holdings with paragraph citations
    sys_c = (
        "You extract the court's holdings (rulings) with exact paragraph citations. "
        "Return STRICT JSON only."
    )
    prompt_c = f"""Paragraphs:

{para_str}

Return JSON: {{"holdings":[{{"text":"one holding sentence", "paras":[int]}}]}}
Each holding must be a single crisp sentence and cite at least one paragraph number. Do not invent."""
    holdings = await _gemini_json(sys_c, prompt_c, session + "-C")

    # Pass D: Ratio vs Obiter separation
    sys_d = (
        "You separate binding ratio decidendi from obiter dicta. Return STRICT JSON only."
    )
    prompt_d = f"""Paragraphs:

{para_str}

Return JSON:
{{
 "ratio":[{{"text":"binding rule of law", "paras":[int]}}],
 "obiter":[{{"text":"passing observation", "paras":[int]}}]
}}
Every entry MUST cite paragraph numbers. Do not invent."""
    ratio_obiter = await _gemini_json(sys_d, prompt_d, session + "-D")

    # Pass E: Facts summary (short)
    sys_e = "You summarize the material facts of the case in 2-4 sentences. Return STRICT JSON only."
    prompt_e = f"""Paragraphs:

{para_str}

Return JSON: {{"facts":[{{"text":"one sentence", "paras":[int]}}]}}"""
    facts = await _gemini_json(sys_e, prompt_e, session + "-E")

    # Pass F: Catchwords (Chawla-style, bold uppercase, dash separated)
    catchword_hint = " — ".join([a for a in (parse.get("acts") or [])][:4]) or "General"

    # Assembly + Verification
    valid_paras = {p["n"] for p in paras}

    def _clean_sentences(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        clean = []
        for it in items or []:
            text = (it.get("text") or "").strip()
            pcites = [int(x) for x in (it.get("paras") or []) if isinstance(x, (int, str)) and str(x).isdigit()]
            pcites = [x for x in pcites if x in valid_paras]
            if not text:
                continue
            if not pcites:
                verification_notes.append(f"Dropped unverifiable claim: {text[:80]}...")
                continue
            clean.append({"id": str(uuid.uuid4()), "text": text, "paras": pcites})
        return clean

    blocks = []
    blocks.append({
        "id": str(uuid.uuid4()),
        "kind": "catchwords",
        "label": "Catchwords",
        "sentences": [{"id": str(uuid.uuid4()), "text": catchword_hint.upper(), "paras": []}],
        "status": "pending",
    })
    if parse.get("acts"):
        blocks.append({
            "id": str(uuid.uuid4()),
            "kind": "acts",
            "label": "Acts & Sections",
            "sentences": [{"id": str(uuid.uuid4()), "text": a, "paras": []} for a in parse["acts"]],
            "status": "pending",
        })
    blocks.append({
        "id": str(uuid.uuid4()),
        "kind": "facts",
        "label": "Facts",
        "sentences": _clean_sentences(facts.get("facts", [])),
        "status": "pending",
    })
    blocks.append({
        "id": str(uuid.uuid4()),
        "kind": "issues",
        "label": "Issues",
        "sentences": _clean_sentences(issues.get("issues", [])),
        "status": "pending",
    })
    blocks.append({
        "id": str(uuid.uuid4()),
        "kind": "held",
        "label": "Held",
        "sentences": _clean_sentences(holdings.get("holdings", [])),
        "status": "pending",
    })
    blocks.append({
        "id": str(uuid.uuid4()),
        "kind": "ratio",
        "label": "Ratio Decidendi",
        "sentences": _clean_sentences(ratio_obiter.get("ratio", [])),
        "status": "pending",
    })
    blocks.append({
        "id": str(uuid.uuid4()),
        "kind": "obiter",
        "label": "Obiter Dicta",
        "sentences": _clean_sentences(ratio_obiter.get("obiter", [])),
        "status": "pending",
    })
    cr = (parse.get("cases_relied") or []) + (parse.get("cases_distinguished") or [])
    if cr:
        cr_sentences = []
        for c in cr:
            cite = c.get("cite") or ""
            if not cite:
                continue
            cr_sentences.append({
                "id": str(uuid.uuid4()),
                "text": cite,
                "paras": [x for x in (c.get("paras") or []) if x in valid_paras],
                "citation_status": "unknown",
                "citation_note": "",
            })
        # Optional: Gemini pass to classify citation health
        if cr_sentences:
            sys_h = (
                "You are a legal citation health checker. For each cited case, determine its status "
                "based ONLY on the given judgement text: good_law, overruled, affirmed, distinguished, "
                "doubted, or relied. Return STRICT JSON only."
            )
            cite_list = "\n".join(f"- {s['text']}" for s in cr_sentences)
            prompt_h = f"""Judgement paragraphs:

{para_str}

Cited cases to classify:
{cite_list}

Return JSON: {{"citations":[{{"cite":"exact cite", "status":"good_law|overruled|affirmed|distinguished|doubted|relied", "note":"short reason (<20 words)"}}]}}
Use 'good_law' as the default when the current judgement does not treat the cited case negatively."""
            try:
                health = await _gemini_json(sys_h, prompt_h, session + "-H")
                by_cite = {}
                for item in health.get("citations", []):
                    cite = (item.get("cite") or "").strip().lower()
                    status = (item.get("status") or "").strip().lower()
                    if status in ("good_law", "overruled", "affirmed", "distinguished", "doubted", "relied"):
                        by_cite[cite] = (status, (item.get("note") or "").strip()[:120])
                for s in cr_sentences:
                    key = s["text"].strip().lower()
                    # try exact then partial contains match
                    hit = by_cite.get(key)
                    if not hit:
                        for k, v in by_cite.items():
                            if k and (k in key or key in k):
                                hit = v
                                break
                    if hit:
                        s["citation_status"], s["citation_note"] = hit
                    else:
                        s["citation_status"] = "good_law"
            except Exception as e:
                logger.warning(f"citation health check failed: {e}")

        blocks.append({
            "id": str(uuid.uuid4()),
            "kind": "cases_referred",
            "label": "Cases Referred",
            "sentences": cr_sentences,
            "status": "pending",
        })

    total_sent = sum(len(b["sentences"]) for b in blocks if b["kind"] not in ("catchwords", "acts"))
    traced = sum(1 for b in blocks if b["kind"] not in ("catchwords", "acts") for s in b["sentences"] if s.get("paras"))
    confidence = int((traced / total_sent) * 100) if total_sent else 0

    hn = Headnote(
        judgement_id=judgement["id"],
        blocks=blocks,
        confidence=confidence,
        verification_notes=verification_notes,
    )
    doc = hn.model_dump()
    await db.headnotes.insert_one(doc)
    # Propagate overruled flags: if this headnote flags any cite as overruled,
    # find matching judgements in the library and record it on them.
    await _propagate_overruled(judgement, doc)
    doc.pop("_id", None)
    return doc


async def _propagate_overruled(source_judgement: Dict[str, Any], headnote: Dict[str, Any]):
    """For each 'overruled' entry in the Cases Referred block, find library judgements whose title/citation contains
    a distinctive substring of the cite and record the overruled reference on them."""
    src_title = source_judgement.get("title", "")
    hn_id = headnote.get("id", "")
    for b in headnote.get("blocks", []):
        if b.get("kind") != "cases_referred":
            continue
        for s in b.get("sentences", []):
            if s.get("citation_status") != "overruled":
                continue
            cite = (s.get("text") or "").strip()
            if not cite or len(cite) < 8:
                continue
            # Distinctive fragment: take part before " v. " if present
            frag = cite.split(" v. ")[0].strip()
            if len(frag) < 4:
                frag = cite[:40]
            frag_escaped = re.escape(frag)
            rx = {"$regex": frag_escaped, "$options": "i"}
            # Find matching judgements (exclude the source itself)
            matches = await db.judgements.find(
                {"$or": [{"title": rx}, {"citation": rx}], "id": {"$ne": source_judgement.get("id")}},
                {"_id": 0, "id": 1, "title": 1},
            ).to_list(20)
            for m in matches:
                # Skip if already recorded for this headnote
                existing = await db.judgements.find_one(
                    {"id": m["id"], "overruled_by.headnote_id": hn_id},
                    {"_id": 0, "id": 1},
                )
                if existing:
                    continue
                await db.judgements.update_one(
                    {"id": m["id"]},
                    {"$push": {"overruled_by": {
                        "headnote_id": hn_id,
                        "source_judgement_id": source_judgement.get("id"),
                        "source_title": src_title,
                        "cite": cite,
                        "note": s.get("citation_note", ""),
                        "at": utc_now_iso(),
                    }}},
                )
                logger.info(f"Marked {m['title']} as overruled by {src_title}")


# ---------- ROUTES ----------
@api_router.get("/")
async def root():
    return {"app": "Judgement Pro", "status": "ok", "model": GEMINI_MODEL}


@api_router.post("/search/kanoon")
async def search_kanoon(body: SearchRequest):
    results = await kanoon_search(body.query, body.page)
    return {"results": results}


@api_router.post("/fetch/kanoon")
async def fetch_kanoon(body: FetchKanoonRequest):
    data = await kanoon_fetch_doc(body.doc_id)
    j = Judgement(
        title=data["title"],
        court=data.get("court"),
        paragraphs=data["paragraphs"],
        raw_text=data["raw_text"],
        source="kanoon",
        source_url=data["source_url"],
        kanoon_id=body.doc_id,
    )
    doc = j.model_dump()
    await db.judgements.insert_one(doc)
    doc.pop("_id", None)
    return doc


@api_router.post("/fetch/url")
async def fetch_url(body: FetchUrlRequest):
    m = re.search(r"indiankanoon\.org/doc(?:fragment)?/(\d+)", body.url)
    if m:
        return await fetch_kanoon(FetchKanoonRequest(doc_id=m.group(1)))
    headers = {"User-Agent": "Mozilla/5.0 JudgementPro/1.0"}
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as cx:
        r = await cx.get(body.url, headers=headers)
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail="Fetch failed")
    if "pdf" in r.headers.get("content-type", "").lower() or body.url.lower().endswith(".pdf"):
        text = extract_pdf_text(r.content)
    else:
        soup = BeautifulSoup(r.text, "html.parser")
        for s in soup(["script", "style", "nav", "header", "footer"]):
            s.decompose()
        text = soup.get_text("\n", strip=True)
    paras = paragraphize(text)
    j = Judgement(
        title=f"Fetched: {body.url[:60]}",
        paragraphs=paras,
        raw_text="\n\n".join(f"{p['n']}. {p['text']}" for p in paras),
        source="url",
        source_url=body.url,
    )
    doc = j.model_dump()
    await db.judgements.insert_one(doc)
    doc.pop("_id", None)
    return doc


@api_router.post("/upload")
async def upload_judgement(file: UploadFile = File(...), title: Optional[str] = Form(None)):
    content = await file.read()
    filename = file.filename or "upload"
    ext = filename.lower().split(".")[-1]
    if ext == "pdf":
        text = extract_pdf_text(content)
    elif ext in ("txt", "text"):
        text = content.decode("utf-8", errors="ignore")
    elif ext == "docx":
        d = Document(io.BytesIO(content))
        text = "\n\n".join(p.text for p in d.paragraphs if p.text.strip())
    else:
        try:
            text = content.decode("utf-8", errors="ignore")
        except Exception:
            raise HTTPException(status_code=400, detail="Unsupported file type")
    paras = paragraphize(text)
    j = Judgement(
        title=title or filename,
        paragraphs=paras,
        raw_text="\n\n".join(f"{p['n']}. {p['text']}" for p in paras),
        source="upload",
    )
    doc = j.model_dump()
    await db.judgements.insert_one(doc)
    doc.pop("_id", None)
    return doc


@api_router.get("/judgements")
async def list_judgements(q: Optional[str] = None):
    query = {}
    if q and q.strip():
        rx = {"$regex": re.escape(q.strip()), "$options": "i"}
        query = {"$or": [
            {"title": rx}, {"court": rx}, {"citation": rx},
            {"notes": rx}, {"tags": rx}, {"acts": rx},
        ]}
    items = await db.judgements.find(query, {"_id": 0, "raw_text": 0}).sort("created_at", -1).to_list(500)
    return items


@api_router.get("/judgements/{jid}")
async def get_judgement(jid: str):
    j = await db.judgements.find_one({"id": jid}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Not found")
    return j


class UpdateJudgementNotes(BaseModel):
    notes: Optional[str] = None
    tags: Optional[List[str]] = None


@api_router.put("/judgements/{jid}/notes")
async def update_judgement_notes(jid: str, body: UpdateJudgementNotes):
    upd: Dict[str, Any] = {}
    if body.notes is not None:
        upd["notes"] = body.notes
        upd["notes_updated_at"] = utc_now_iso()
    if body.tags is not None:
        upd["tags"] = [t.strip() for t in body.tags if t.strip()]
        upd["notes_updated_at"] = utc_now_iso()
    if not upd:
        raise HTTPException(400, "Nothing to update")
    res = await db.judgements.update_one({"id": jid}, {"$set": upd})
    if res.matched_count == 0:
        raise HTTPException(404, "Not found")
    j = await db.judgements.find_one({"id": jid}, {"_id": 0})
    return j


@api_router.delete("/judgements/{jid}")
async def delete_judgement(jid: str):
    await db.judgements.delete_one({"id": jid})
    await db.headnotes.delete_many({"judgement_id": jid})
    return {"ok": True}


@api_router.post("/headnotes/generate/{jid}")
async def generate_headnote(jid: str):
    j = await db.judgements.find_one({"id": jid}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Judgement not found")
    hn = await run_headnote_pipeline(j)
    return hn


@api_router.get("/headnotes/by-judgement/{jid}")
async def headnotes_by_j(jid: str):
    items = await db.headnotes.find({"judgement_id": jid}, {"_id": 0}).sort("created_at", -1).to_list(20)
    return items


@api_router.get("/headnotes/{hid}")
async def get_headnote(hid: str):
    h = await db.headnotes.find_one({"id": hid}, {"_id": 0})
    if not h:
        raise HTTPException(404, "Not found")
    return h


class UpdateHeadnoteRequest(BaseModel):
    blocks: List[Dict[str, Any]]


@api_router.put("/headnotes/{hid}")
async def update_headnote(hid: str, body: UpdateHeadnoteRequest):
    await db.headnotes.update_one(
        {"id": hid},
        {"$set": {"blocks": body.blocks, "updated_at": utc_now_iso()}},
    )
    h = await db.headnotes.find_one({"id": hid}, {"_id": 0})
    return h


# ---------- EXPORT ----------
def _render_chawla_html(j: Dict[str, Any], h: Dict[str, Any], exp: ExportRequest) -> str:
    def esc(s):
        return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    letterhead = ""
    if exp.include_letterhead and (exp.advocate_name or exp.firm_name):
        letterhead = f"""
        <div class='letterhead'>
          <div class='firm'>{esc(exp.firm_name or exp.advocate_name)}</div>
          {f"<div class='adv'>{esc(exp.advocate_name)}</div>" if exp.advocate_name and exp.firm_name else ""}
          {f"<div class='bar'>Bar Council Enrolment No.: {esc(exp.bar_council)}</div>" if exp.bar_council else ""}
          {f"<div class='addr'>{esc(exp.chamber_address)}</div>" if exp.chamber_address else ""}
        </div>
        """

    blocks_html = []
    for b in h.get("blocks", []):
        if b.get("status") == "rejected" or not b.get("sentences"):
            continue
        label = esc(b.get("label", ""))
        if b["kind"] == "catchwords":
            txt = " — ".join(esc(s.get("text", "")) for s in b["sentences"])
            blocks_html.append(f"<div class='catchwords'>{txt}</div>")
            continue
        if b["kind"] == "acts":
            items = ", ".join(esc(s.get("text", "")) for s in b["sentences"])
            blocks_html.append(f"<div class='acts'><em>{items}</em></div>")
            continue
        sents = []
        for s in b["sentences"]:
            paras = s.get("paras") or []
            cite = f" <span class='cite'>[¶ {', '.join(str(p) for p in paras)}]</span>" if paras else ""
            sents.append(f"{esc(s.get('text',''))}{cite}")
        joined = " ".join(sents)
        if b["kind"] == "held":
            blocks_html.append(f"<div class='held'><span class='held-lead'>Held,</span> that {joined}</div>")
        elif b["kind"] == "ratio":
            blocks_html.append(f"<div class='block'><div class='blabel'>Ratio Decidendi.—</div><div class='btext'>{joined}</div></div>")
        elif b["kind"] == "obiter":
            blocks_html.append(f"<div class='block'><div class='blabel'>Obiter Dicta.—</div><div class='btext'>{joined}</div></div>")
        elif b["kind"] == "facts":
            blocks_html.append(f"<div class='block'><div class='blabel'>Facts.—</div><div class='btext'>{joined}</div></div>")
        elif b["kind"] == "issues":
            blocks_html.append(f"<div class='block'><div class='blabel'>Issues.—</div><div class='btext'>{joined}</div></div>")
        elif b["kind"] == "cases_referred":
            def _cite_line(s):
                st = s.get("citation_status")
                labels = {
                    "good_law": ("Good Law", "#155724"),
                    "relied": ("Relied", "#155724"),
                    "affirmed": ("Affirmed", "#155724"),
                    "distinguished": ("Distinguished", "#855800"),
                    "doubted": ("Doubted", "#855800"),
                    "overruled": ("Overruled", "#8B1E1E"),
                }
                tag = ""
                if st in labels:
                    lbl, color = labels[st]
                    tag = f"<span style='display:inline-block;font-size:9pt;color:{color};border:1px solid {color};border-radius:3px;padding:0 4px;margin-right:6px;'>{lbl}</span>"
                return tag + esc(s.get("text", ""))
            items = "<br>".join(_cite_line(s) for s in b["sentences"])
            blocks_html.append(f"<div class='block'><div class='blabel'>Cases Referred.—</div><div class='btext'>{items}</div></div>")

    body_paras = "\n".join(f"<p class='jpara'><span class='pn'>{p['n']}.</span> {esc(p['text'])}</p>" for p in j.get("paragraphs", []))
    body_section = f"<div class='body-title'>JUDGMENT</div>\n{body_paras}" if getattr(exp, "include_body", False) else ""

    return f"""<!doctype html>
<html><head><meta charset='utf-8'><style>
@page {{ size: A4; margin: 22mm 18mm; }}
body {{ font-family: 'EB Garamond', 'Times New Roman', Georgia, serif; color:#111; font-size: 12pt; }}
.letterhead {{ text-align:center; border-bottom:2px double #333; padding-bottom:8px; margin-bottom:14px; }}
.letterhead .firm {{ font-size: 16pt; font-weight: 700; letter-spacing: 0.05em; }}
.letterhead .adv, .letterhead .bar, .letterhead .addr {{ font-size: 10pt; color:#333; }}
.hn-title {{ text-align:center; font-weight:700; font-size:13pt; margin-top:8px; }}
.case-title {{ text-align:center; font-weight:700; font-size: 12.5pt; margin: 6px 0 2px; }}
.court-line {{ text-align:center; font-size: 10.5pt; color:#333; margin-bottom: 10px; }}
.catchwords {{ text-align: justify; font-weight:700; text-transform: uppercase; letter-spacing: 0.06em; font-size: 11pt; margin: 10px 0 8px; border-top: 1px solid #333; border-bottom: 1px solid #333; padding: 6px 0; }}
.acts {{ text-align:center; margin-bottom: 10px; font-size:11pt; }}
.block {{ margin: 8px 0; text-align: justify; }}
.blabel {{ font-weight:700; display:inline; }}
.btext {{ display:inline; }}
.held {{ text-indent: 24px; margin: 12px 0; text-align: justify; font-style: italic; font-size: 12pt; }}
.held-lead {{ font-weight:700; font-style: normal; }}
.cite {{ font-family: 'JetBrains Mono', monospace; font-size: 9pt; color:#8B1E1E; }}
.body-title {{ text-align:center; font-weight:700; margin: 20px 0 8px; border-top: 1px solid #333; padding-top: 10px; }}
.jpara {{ text-align: justify; margin: 6px 0; line-height: 1.55; }}
.pn {{ font-weight:700; margin-right: 4px; }}
.footer {{ margin-top: 24px; border-top:1px solid #999; padding-top:6px; font-size:9pt; color:#555; text-align:center; }}
</style></head>
<body>
{letterhead}
<div class='hn-title'>PUBLICATION HEADNOTE</div>
<div class='case-title'>{esc(j.get('title',''))}</div>
<div class='court-line'>{esc(j.get('court') or '')}{(' — ' + esc(j.get('date'))) if j.get('date') else ''}</div>
{''.join(blocks_html)}
{body_section}
<div class='footer'>AI-assisted draft, verified by advocate. Generated by Judgement Pro.</div>
</body></html>"""


@api_router.post("/export/pdf")
async def export_pdf(body: ExportRequest):
    j = await db.judgements.find_one({"id": body.judgement_id}, {"_id": 0})
    h = await db.headnotes.find_one({"id": body.headnote_id}, {"_id": 0})
    if not j or not h:
        raise HTTPException(404, "Not found")
    html = _render_chawla_html(j, h, body)
    pdf_bytes = HTML(string=html).write_pdf()
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=headnote-{body.judgement_id[:8]}.pdf"},
    )


@api_router.post("/export/docx")
async def export_docx(body: ExportRequest):
    j = await db.judgements.find_one({"id": body.judgement_id}, {"_id": 0})
    h = await db.headnotes.find_one({"id": body.headnote_id}, {"_id": 0})
    if not j or not h:
        raise HTTPException(404, "Not found")
    doc = Document()
    style = doc.styles["Normal"]
    style.font.name = "Georgia"
    style.font.size = Pt(11)

    if body.include_letterhead and (body.advocate_name or body.firm_name):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = p.add_run(body.firm_name or body.advocate_name)
        run.bold = True
        run.font.size = Pt(14)
        for line in [body.advocate_name if body.firm_name else "", body.bar_council and f"Bar Council: {body.bar_council}", body.chamber_address]:
            if line:
                pp = doc.add_paragraph()
                pp.alignment = WD_ALIGN_PARAGRAPH.CENTER
                r = pp.add_run(line)
                r.font.size = Pt(9)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("PUBLICATION HEADNOTE")
    r.bold = True
    r.font.size = Pt(13)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run(j.get("title", ""))
    r.bold = True

    if j.get("court"):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.add_run(j["court"]).font.size = Pt(10)

    for b in h.get("blocks", []):
        if b.get("status") == "rejected" or not b.get("sentences"):
            continue
        if b["kind"] == "catchwords":
            p = doc.add_paragraph()
            r = p.add_run(" — ".join(s.get("text", "").upper() for s in b["sentences"]))
            r.bold = True
            continue
        if b["kind"] == "acts":
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            r = p.add_run(", ".join(s.get("text", "") for s in b["sentences"]))
            r.italic = True
            continue
        p = doc.add_paragraph()
        r = p.add_run(f"{b['label']}.—")
        r.bold = True
        for s in b["sentences"]:
            paras = s.get("paras") or []
            cite = f" [¶ {', '.join(str(x) for x in paras)}]" if paras else ""
            p.add_run(f" {s.get('text','')}{cite}")

    doc.add_paragraph()
    if getattr(body, "include_body", False):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run("JUDGMENT")
        r.bold = True

        for para in j.get("paragraphs", []):
            p = doc.add_paragraph()
            r = p.add_run(f"{para['n']}. ")
            r.bold = True
            p.add_run(para["text"])

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("AI-assisted draft, verified by advocate. Generated by Judgement Pro.")
    r.font.size = Pt(9)
    r.font.color.rgb = RGBColor(0x66, 0x66, 0x66)

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return Response(
        content=buf.read(),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f"attachment; filename=headnote-{body.judgement_id[:8]}.docx"},
    )


# ---------- BULK GENERATION ----------
class BulkGenerateRequest(BaseModel):
    judgement_ids: List[str]


async def _run_bulk_job(job_id: str, jids: List[str]):
    """Background worker: run the headnote pipeline for each judgement sequentially."""
    for jid in jids:
        await db.bulk_jobs.update_one(
            {"id": job_id},
            {"$set": {f"items.{jid}.status": "running", f"items.{jid}.started_at": utc_now_iso()}},
        )
        try:
            j = await db.judgements.find_one({"id": jid}, {"_id": 0})
            if not j:
                await db.bulk_jobs.update_one(
                    {"id": job_id},
                    {"$set": {f"items.{jid}.status": "failed", f"items.{jid}.error": "Judgement not found"},
                     "$inc": {"failed": 1, "completed": 1}},
                )
                continue
            hn = await run_headnote_pipeline(j)
            await db.bulk_jobs.update_one(
                {"id": job_id},
                {"$set": {
                    f"items.{jid}.status": "done",
                    f"items.{jid}.headnote_id": hn["id"],
                    f"items.{jid}.confidence": hn.get("confidence", 0),
                    f"items.{jid}.finished_at": utc_now_iso(),
                }, "$inc": {"succeeded": 1, "completed": 1}},
            )
        except Exception as e:
            logger.exception(f"Bulk job {job_id} failed for {jid}")
            await db.bulk_jobs.update_one(
                {"id": job_id},
                {"$set": {f"items.{jid}.status": "failed", f"items.{jid}.error": str(e)[:200]},
                 "$inc": {"failed": 1, "completed": 1}},
            )
    await db.bulk_jobs.update_one(
        {"id": job_id},
        {"$set": {"status": "done", "finished_at": utc_now_iso()}},
    )


@api_router.post("/bulk/generate")
async def bulk_generate(body: BulkGenerateRequest):
    jids = [x for x in body.judgement_ids if x]
    if not jids:
        raise HTTPException(400, "No judgement_ids provided")
    if len(jids) > 25:
        raise HTTPException(400, "Max 25 judgements per bulk job")
    # Fetch titles so UI can show progress by name
    docs = await db.judgements.find({"id": {"$in": jids}}, {"_id": 0, "id": 1, "title": 1}).to_list(50)
    title_map = {d["id"]: d.get("title", "") for d in docs}
    missing = [x for x in jids if x not in title_map]
    if missing:
        raise HTTPException(404, f"Judgements not found: {missing[:3]}")

    job_id = str(uuid.uuid4())
    items = {
        jid: {"title": title_map[jid], "status": "queued"}
        for jid in jids
    }
    job = {
        "id": job_id,
        "status": "running",
        "total": len(jids),
        "completed": 0,
        "succeeded": 0,
        "failed": 0,
        "created_at": utc_now_iso(),
        "items": items,
        "order": jids,
    }
    await db.bulk_jobs.insert_one(job)
    asyncio.create_task(_run_bulk_job(job_id, jids))
    job.pop("_id", None)
    return job


@api_router.get("/bulk/jobs/{job_id}")
async def bulk_job_status(job_id: str):
    j = await db.bulk_jobs.find_one({"id": job_id}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Job not found")
    return j


@api_router.get("/bulk/jobs")
async def list_bulk_jobs():
    jobs = await db.bulk_jobs.find({}, {"_id": 0, "items": 0}).sort("created_at", -1).to_list(20)
    return jobs


class BulkExportZipRequest(BaseModel):
    advocate_name: Optional[str] = ""
    firm_name: Optional[str] = ""
    bar_council: Optional[str] = ""
    chamber_address: Optional[str] = ""
    include_letterhead: bool = True


@api_router.post("/bulk/jobs/{job_id}/export-zip")
async def bulk_export_zip(job_id: str, body: BulkExportZipRequest):
    """After a bulk job finishes, package every successful headnote as a PDF and stream a single zip."""
    import zipfile
    job = await db.bulk_jobs.find_one({"id": job_id}, {"_id": 0})
    if not job:
        raise HTTPException(404, "Job not found")
    if job.get("status") != "done":
        raise HTTPException(400, "Job still running")

    items = job.get("items", {})
    succeeded = [(jid, meta) for jid, meta in items.items() if meta.get("status") == "done" and meta.get("headnote_id")]
    if not succeeded:
        raise HTTPException(400, "No successful headnotes to export")

    buf = io.BytesIO()
    used_names: set = set()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for jid, meta in succeeded:
            j = await db.judgements.find_one({"id": jid}, {"_id": 0})
            h = await db.headnotes.find_one({"id": meta["headnote_id"]}, {"_id": 0})
            if not j or not h:
                continue
            exp = ExportRequest(
                judgement_id=jid, headnote_id=meta["headnote_id"],
                advocate_name=body.advocate_name or "", firm_name=body.firm_name or "",
                bar_council=body.bar_council or "", chamber_address=body.chamber_address or "",
                include_letterhead=body.include_letterhead,
            )
            html = _render_chawla_html(j, h, exp)
            pdf_bytes = HTML(string=html).write_pdf()
            safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", (j.get("title") or jid)[:80]).strip("_")
            name = f"{safe}.pdf"
            i = 2
            while name in used_names:
                name = f"{safe}_{i}.pdf"; i += 1
            used_names.add(name)
            zf.writestr(name, pdf_bytes)
    buf.seek(0)
    return Response(
        content=buf.read(),
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename=headnotes-{job_id[:8]}.zip"},
    )


@api_router.get("/compare")
async def compare_judgements(a: str, b: str):
    """Return two judgements + their latest headnotes for side-by-side comparison."""
    if a == b:
        raise HTTPException(400, "Choose two different judgements")
    jud_a = await db.judgements.find_one({"id": a}, {"_id": 0})
    jud_b = await db.judgements.find_one({"id": b}, {"_id": 0})
    if not jud_a or not jud_b:
        raise HTTPException(404, "Judgement not found")
    hn_a = await db.headnotes.find_one({"judgement_id": a}, {"_id": 0}, sort=[("created_at", -1)])
    hn_b = await db.headnotes.find_one({"judgement_id": b}, {"_id": 0}, sort=[("created_at", -1)])
    return {"a": {"judgement": jud_a, "headnote": hn_a}, "b": {"judgement": jud_b, "headnote": hn_b}}


# ---------- SETUP ----------
app.include_router(api_router)
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()


@app.on_event("startup")
async def seed_landmarks():
    """Seed 3 landmark cases so app is testable immediately. Idempotent."""
    seed_docs = [
        {
            "title": "Kesavananda Bharati Sripadagalvaru v. State of Kerala",
            "court": "Supreme Court of India — 13-Judge Bench",
            "date": "24 April 1973",
            "citation": "(1973) 4 SCC 225",
            "coram": "S.M. Sikri CJI, A.N. Grover, A.N. Ray, D.G. Palekar, H.R. Khanna, J.M. Shelat, K.K. Mathew, K.S. Hegde, M.H. Beg, P. Jaganmohan Reddy, S.N. Dwivedi, Y.V. Chandrachud, A.K. Mukherjea JJ.",
            "parties": "His Holiness Kesavananda Bharati Sripadagalvaru v. State of Kerala",
            "source": "seed",
            "paragraphs": [
                {"n": 1, "text": "The petitioner, His Holiness Kesavananda Bharati, head of the Edneer Mutt in Kasaragod, Kerala, moved this Court under Article 32 of the Constitution challenging the Kerala Land Reforms Act, 1963 as amended, which sought to impose restrictions on the management of the mutt's properties, as violative of Articles 14, 19(1)(f), 25, 26 and 31 of the Constitution."},
                {"n": 2, "text": "The scope of the reference was widened to consider the correctness of the decision in I.C. Golaknath v. State of Punjab, (1967) 2 SCR 762, which had held that Parliament had no power to amend Part III of the Constitution so as to abridge or take away any of the fundamental rights."},
                {"n": 3, "text": "The Twenty-fourth Constitutional Amendment Act, 1971, the Twenty-fifth Constitutional Amendment Act, 1971 and the Twenty-ninth Constitutional Amendment Act, 1972 were also under challenge, being enacted in the wake of the Golaknath decision."},
                {"n": 4, "text": "The Attorney General appearing for the Union submitted that the amending power under Article 368 is a plenary power, wide enough to abrogate any provision of the Constitution including the fundamental rights, subject only to the procedural requirements laid down in Article 368 itself."},
                {"n": 5, "text": "The petitioners contended that Parliament, being a creature of the Constitution, cannot destroy the very Constitution which brings it into existence, and that the amending power is confined by the essential features which give the Constitution its identity."},
                {"n": 6, "text": "The following questions arise for consideration: (i) Whether the power of Parliament to amend the Constitution under Article 368 is unlimited, or (ii) is that power subject to any implied or inherent limitations arising from the very structure and character of the Constitution."},
                {"n": 7, "text": "Held, by a majority of 7:6, that the power of Parliament to amend the Constitution under Article 368 is not unlimited and does not include the power to abrogate or damage the basic structure or essential features of the Constitution."},
                {"n": 8, "text": "The basic structure of the Constitution is a limitation on the amending power. Though what constitutes the basic structure has been indicated illustratively and not exhaustively, features such as supremacy of the Constitution, republican and democratic form of government, secular character, separation of powers, and federal character are part of the basic structure."},
                {"n": 9, "text": "The decision in I.C. Golaknath v. State of Punjab is overruled to the extent that it held that Parliament has no power to amend Part III of the Constitution. The 24th Constitutional Amendment is valid. The 25th Amendment is valid save that the second part of Article 31C which excluded judicial review of a declaration under it is invalid."},
                {"n": 10, "text": "The 29th Constitutional Amendment, placing certain Kerala land reform statutes in the Ninth Schedule, is valid subject to the rider that the statutes so placed will still be open to challenge if they violate the basic structure of the Constitution."},
                {"n": 11, "text": "The individual writ petitions on the Kerala Land Reforms Act shall now be placed before an appropriate bench for disposal in the light of this judgment. The reference is answered accordingly."},
                {"n": 12, "text": "Every provision of the Constitution can be amended provided in the result the basic foundation and structure of the Constitution remains the same. The amending power cannot be used to make the Constitution lose its identity."},
            ],
            "acts": [
                "Constitution of India — Article 368",
                "Constitution of India — Article 32",
                "Constitution of India — Article 13",
                "Constitution of India — Article 31C",
                "Constitution (24th Amendment) Act, 1971",
                "Constitution (25th Amendment) Act, 1971",
                "Constitution (29th Amendment) Act, 1972",
                "Kerala Land Reforms Act, 1963",
            ],
        },
        {
            "title": "K.S. Puttaswamy (Retd.) v. Union of India",
            "court": "Supreme Court of India — 9-Judge Bench",
            "date": "24 August 2017",
            "citation": "(2017) 10 SCC 1",
            "coram": "J.S. Khehar CJI, J. Chelameswar, S.A. Bobde, R.K. Agrawal, R.F. Nariman, A.M. Sapre, D.Y. Chandrachud, S.K. Kaul, S. Abdul Nazeer JJ.",
            "parties": "Justice K.S. Puttaswamy (Retd.) v. Union of India",
            "source": "seed",
            "paragraphs": [
                {"n": 1, "text": "This reference arises out of a challenge to a scheme brought into force by the Union Government known as the Aadhaar card scheme, and specifically to the constitutional validity of Section 139AA of the Income Tax Act, 1961 which mandates seeding of Aadhaar with PAN."},
                {"n": 2, "text": "The petitioner Justice K.S. Puttaswamy, a retired Judge of the High Court of Karnataka, contended that the right to privacy is a fundamental right under Part III of the Constitution and that the collection of biometric data violates that right."},
                {"n": 3, "text": "The Union of India, appearing through the learned Attorney General, submitted that the earlier decisions in M.P. Sharma v. Satish Chandra and Kharak Singh v. State of U.P. held that privacy is not a fundamental right, and that those decisions being of larger benches, bind the Court."},
                {"n": 4, "text": "The Court framed the following question: Whether the right to privacy is a fundamental right guaranteed under Part III of the Constitution of India."},
                {"n": 5, "text": "Held, the right to privacy is protected as an intrinsic part of the right to life and personal liberty under Article 21 and as a part of the freedoms guaranteed by Part III of the Constitution."},
                {"n": 6, "text": "The decisions in M.P. Sharma v. Satish Chandra and Kharak Singh v. State of U.P., insofar as they hold that the right to privacy is not protected under the Constitution, are overruled."},
                {"n": 7, "text": "Privacy is not lost or surrendered merely because the individual is in a public place. Privacy attaches to the person and includes decisional autonomy, informational privacy, and bodily integrity."},
                {"n": 8, "text": "Any invasion of privacy by the State must satisfy the tests of legality (existence of law), necessity (legitimate State aim) and proportionality (means adopted are proportional to the aim)."},
                {"n": 9, "text": "The Union's argument that constitutional rights cannot be recognized by judicial interpretation stands rejected. The Constitution is a living instrument and its interpretation must respond to changing social needs."},
                {"n": 10, "text": "Reference is answered accordingly. The matter shall be placed before the appropriate Bench for disposal of the individual petitions in light of the ratio laid down herein."},
            ],
            "acts": ["Constitution of India — Article 21", "Constitution of India — Part III", "Income Tax Act, 1961 — Section 139AA"],
        },
        {
            "title": "Navtej Singh Johar v. Union of India",
            "court": "Supreme Court of India — Constitution Bench",
            "date": "6 September 2018",
            "citation": "(2018) 10 SCC 1",
            "coram": "Dipak Misra CJI, R.F. Nariman, A.M. Khanwilkar, D.Y. Chandrachud, Indu Malhotra JJ.",
            "parties": "Navtej Singh Johar v. Union of India",
            "source": "seed",
            "paragraphs": [
                {"n": 1, "text": "The petitioners have challenged the constitutional validity of Section 377 of the Indian Penal Code, 1860 insofar as it criminalises consensual sexual acts between adults in private."},
                {"n": 2, "text": "The provision reads: 'Whoever voluntarily has carnal intercourse against the order of nature with any man, woman or animal, shall be punished with imprisonment for life...' The challenge is confined to consensual acts between adults."},
                {"n": 3, "text": "In Suresh Kumar Koushal v. Naz Foundation, a two-Judge Bench of this Court had upheld Section 377 by reversing the Delhi High Court's judgment in Naz Foundation v. Government of NCT of Delhi."},
                {"n": 4, "text": "The petitioners submit that Section 377, insofar as it criminalises consensual adult conduct, violates Articles 14, 15, 19 and 21 of the Constitution."},
                {"n": 5, "text": "Held, Section 377 of the Indian Penal Code, insofar as it criminalises consensual sexual conduct between adults of the same sex, is unconstitutional and violative of Articles 14, 15, 19(1)(a) and 21 of the Constitution."},
                {"n": 6, "text": "Sexual orientation is an innate attribute of one's identity and cannot be a ground for discrimination. Any classification founded on it fails the test of reasonable classification under Article 14."},
                {"n": 7, "text": "Consensual carnal intercourse between adults, whether homosexual or heterosexual, in private space, does not in any way harm public decency or morality. Therefore, Section 377 must be read down to exclude such consensual acts."},
                {"n": 8, "text": "The decision in Suresh Kumar Koushal v. Naz Foundation is overruled to the extent that it upheld the constitutionality of Section 377 in relation to consensual adult conduct."},
                {"n": 9, "text": "Non-consensual acts, sexual acts with minors, and bestiality shall continue to be offences under Section 377 as they cannot claim the protection of privacy or liberty."},
                {"n": 10, "text": "The writ petitions are allowed to the extent indicated above. Section 377 is read down accordingly."},
            ],
            "acts": ["Indian Penal Code, 1860 — Section 377", "Constitution of India — Article 14", "Constitution of India — Article 15", "Constitution of India — Article 21"],
        },
    ]
    inserted = 0
    for s in seed_docs:
        # Idempotent: skip if a seed with same title already exists
        found = await db.judgements.find_one({"title": s["title"], "source": "seed"})
        if found:
            continue
        j = Judgement(
            title=s["title"], court=s["court"], date=s["date"], citation=s["citation"],
            coram=s["coram"], parties=s["parties"], source=s["source"],
            paragraphs=s["paragraphs"], acts=s["acts"],
            raw_text="\n\n".join(f"{p['n']}. {p['text']}" for p in s["paragraphs"]),
        )
        d = j.model_dump()
        await db.judgements.insert_one(d)
        inserted += 1
    if inserted:
        logger.info(f"Seeded {inserted} landmark judgement(s)")
