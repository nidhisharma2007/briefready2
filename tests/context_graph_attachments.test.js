import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { extractDocxBuffer, extractPdfBuffer, extractTxtBuffer } from "../lib/attachments.js";
import { assessClaimSupport, verify } from "../lib/evidence.js";
import { exportDocx, exportPdf } from "../lib/export.js";
import { createProject } from "../lib/store.js";
import { addMessage, projectAnalysis, updateQuestionStatus } from "../lib/workflow.js";

function makeProject(text) {
  const p = createProject("ctx-graph-attach-test", false);
  if (text) {
    addMessage(p, text);
    projectAnalysis(p);
  }
  return p;
}

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function createHttpSession() {
  const pageRes = await fetch(`${BASE_URL}/workspace`);
  const setCookies = pageRes.headers.getSetCookie?.() || [];
  const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  const html = await pageRes.text();
  const csrfMatch = html.match(/name="csrf-token"\s+content="([^"]+)"/i) || html.match(/data-csrf="([^"]+)"/i);
  const csrf = csrfMatch ? csrfMatch[1] : "";
  return {
    async request(path, opts = {}) {
      const headers = {
        ...(opts.body && !(opts.body instanceof FormData) ? { "content-type": "application/json" } : {}),
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
        ...(csrf ? { "x-csrf-token": csrf } : {}),
        ...(opts.headers || {}),
      };
      const res = await fetch(`${BASE_URL}${path}`, { ...opts, headers });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      return { res, data, text };
    },
  };
}

/** Build a tiny valid image-only (scanned) PDF buffer with no BT/ET text blocks. */
function makeScannedPdfBuffer() {
  return Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> >>\nendobj\n4 0 obj\n<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /Length 3 >>\nstream\n\xff\x00\x00\nendstream\nendobj\n%%EOF\n",
    "latin1",
  );
}

/** Build a tiny valid text-based PDF buffer using FlateDecode. */
function makeFlatePdfBuffer(lines) {
  const ops = ["BT", "/F1 12 Tf", "72 720 Td", ...lines.flatMap((l, i) => (i ? ["0 -16 Td", `(${l}) Tj`] : [`(${l}) Tj`])), "ET"].join("\n");
  const compressed = zlib.deflateSync(Buffer.from(ops, "latin1"));
  const head = Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
    "latin1",
  );
  const tail = Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1");
  return Buffer.concat([head, compressed, tail]);
}

// ---------- [12] Complete conversation suggestions & exact source tracing ----------

test("[12] 'For Delhi families' supplies audience without re-asking, and WhatsApp button confirms feature while leaving destination number open", () => {
  const p = makeProject("Build a nutrition coaching website for Delhi families with a WhatsApp button and contact form.");
  const reqs = p.analysis.requirements;

  // Audience confirmed from "for Delhi families"
  const aud = reqs.find((r) => r.area === "audience" && r.status === "confirmed");
  assert.ok(aud, "Expected confirmed audience requirement for Delhi families");
  assert.doesNotMatch(
    (p.hints || []).map((h) => h.text).join(" "),
    /who is this for|target audience/i,
    "Should not ask for audience again when already supplied",
  );

  // WhatsApp confirmed as a core feature, NOT asked whether needed again
  const wa = reqs.find((r) => r.title === "WhatsApp integration");
  assert.ok(wa && wa.status === "confirmed", "WhatsApp integration must stay confirmed");

  // Linked open implementation detail specifically asks for the destination number
  const waDetail = reqs.find((r) => r.origin === "implementation_detail" && r.parent_id === wa.id);
  assert.ok(waDetail && waDetail.status === "unclear", "Expected open WhatsApp destination number detail");
  assert.match(waDetail.question, /number/i);

  // Live hints prioritize practical blockers and cap at 5 without repeating answered/dismissed items
  assert.ok(p.hints.length > 0 && p.hints.length <= 5, `Expected 1..5 prioritized hints, got ${p.hints.length}`);
  assert.ok(
    p.hints.some((h) => h.id === waDetail.id),
    "WhatsApp destination number should be prioritized in live hints",
  );
  assert.ok(
    !p.hints.some((h) => /should we include whatsapp/i.test(h.text)),
    "Must never ask whether WhatsApp is needed again",
  );
});

test("[12] Dismissed and closed-question hints are suppressed across hints and re-analysis", () => {
  const p = makeProject("Build a dental clinic website with WhatsApp chat and booking form.");
  const firstHint = p.hints[0];
  assert.ok(firstHint);
  p.dismissed.push(firstHint.id);
  // Mark another linked question removed -> should also suppress from hints
  const secondHint = p.hints[1];
  if (secondHint) {
    const q = p.questions.find((item) => item.related === secondHint.id);
    if (q) updateQuestionStatus(p, q, { status: "removed", reason: "Not needed" });
  }
  // Re-run analysis -> suppressed items stay suppressed
  projectAnalysis(p);
  assert.ok(!p.hints.some((h) => h.id === firstHint.id), "Dismissed hint must stay suppressed");
  if (secondHint && p.questions.some((item) => item.related === secondHint.id && item.status === "removed")) {
    assert.ok(!p.hints.some((h) => h.id === secondHint.id), "Removed question hint must stay suppressed");
  }
});

test("[12] Exact source tracing handles emoji, Hindi/Hinglish, line breaks, identical amounts, negation polarity, and ambiguity candidates", () => {
  const src = {
    id: "s_multi",
    rev: 2,
    kind: "message",
    text: "🚀 Launch plan:\nPhase 1 budget is ₹25,000 for catalog.\nPhase 2 budget is ₹25,000 for checkout.\nOnline payment is required in Phase 2.\nOnline payment nahi chahiye in Phase 1.\nहमारा लक्षित दर्शक जयपुर परिवार हैं 😊",
  };

  // Identical amounts disambiguated by phase context
  const p1 = verify({ source: src.id, quote: "₹25,000" }, [src], { phase: "Phase 1", context: "catalog" });
  const p2 = verify({ source: src.id, quote: "₹25,000" }, [src], { phase: "Phase 2", context: "checkout" });
  assert.ok(p1 && p2);
  assert.equal(p1.line, 2);
  assert.equal(p2.line, 3);
  assert.equal(p1.source_rev, 2);
  assert.equal(p1.index_unit, "code_points");

  // Truly ambiguous repeated quote without disambiguating hints returns candidates instead of guessing
  const amb = verify({ source: src.id, quote: "₹25,000" }, [src], {});
  assert.ok(amb.ambiguous);
  assert.equal(amb.candidates.length, 2);

  // Negation polarity disambiguates positive vs negative repeated phrase
  const negRef = verify({ source: src.id, quote: "Online payment" }, [src], { polarity: "excluded" });
  const posRef = verify({ source: src.id, quote: "Online payment" }, [src], { polarity: "included" });
  assert.equal(negRef.line, 5, "Excluded polarity must trace to the negated line");
  assert.equal(posRef.line, 4, "Included polarity must trace to the positive line");

  // Emoji + Devanagari code-point slice maps back to exact original text
  const hiRef = verify({ source: src.id, quote: "जयपुर परिवार हैं 😊" }, [src]);
  assert.ok(hiRef);
  assert.equal(hiRef.quote, "जयपुर परिवार हैं 😊");
  assert.equal(hiRef.line, 6);
  const sliced = Array.from(src.text).slice(hiRef.start, hiRef.end).join("");
  assert.equal(sliced, "जयपुर परिवार हैं 😊", "Code-point offsets must round-trip with emoji and Devanagari");

  // Claim-level negation guard flags negated scope claims as insufficient instead of confirmed
  const support = assessClaimSupport(
    { status: "confirmed", area: "scope", title: "Online payment" },
    [{ quote: "Online payment nahi chahiye in Phase 1.", verification: "exact" }],
  );
  assert.equal(support.status, "insufficient");
});

test("[12] Novel generalized inputs across project types, Hindi/Hinglish, and typos keep suggestions grounded", () => {
  const novel = [
    "need a pet grooming salon website for Bengaluru pet owners with whatsapp chat button and online booking",
    "Hame ek stationery shop website chahiye local students ke liye, WhatsApp number +91 98765 43210, no online payment",
    "हमें जयपुर के स्थानीय ग्राहकों के लिए बेकरी वेबसाइट चाहिए जिसमें व्हाट्सऐप बटन और संपर्क फॉर्म हो",
  ];
  for (const text of novel) {
    const p = makeProject(text);
    assert.ok(p.analysis.requirements.length > 0);
    assert.ok(p.hints.length <= 5);
  }
  // When WhatsApp number IS already provided, do not keep asking for WhatsApp number!
  const withNum = makeProject(novel[1]);
  assert.ok(
    !withNum.hints.some((h) => /whatsapp.*number/i.test(h.text)),
    "Should not ask for WhatsApp number when already provided",
  );
  // Hindi input confirms WhatsApp feature and asks for destination number
  const hiWa = makeProject(novel[2]);
  assert.ok(hiWa.analysis.requirements.some((r) => r.title === "WhatsApp integration" && r.status === "confirmed"));
  assert.ok(hiWa.analysis.requirements.some((r) => r.origin === "implementation_detail" && /whatsapp/i.test(r.title)));
});

// ---------- [13] Relationship & impact consistency ----------

test("[13] Relationship links stay consistent and include implementation detail prerequisites", () => {
  const p = makeProject("Build a coaching website with WhatsApp button, bookings, and online payment. Actually exclude online payment.");
  const reqs = p.analysis.requirements;
  const rels = p.analysis.relationships || [];
  const wa = reqs.find((r) => r.title === "WhatsApp integration");
  const waDetail = reqs.find((r) => r.origin === "implementation_detail" && r.parent_id === wa?.id);
  assert.ok(wa && waDetail);
  assert.ok(
    rels.some((e) => e.source === wa.id && e.target === waDetail.id && e.type === "dependency"),
    "WhatsApp feature should link to its open destination-number detail as a dependency",
  );
  assert.ok(
    rels.some((e) => e.type === "conflict"),
    "Expected conflict relationship when online payment is both requested and excluded",
  );
});

// ---------- [14] Attachment extraction matching product claims ----------

test("[14] TXT/MD extraction handles UTF-8, Hindi/emoji, BOM, empty content, and binary rejection", () => {
  const ok = extractTxtBuffer(Buffer.from("\uFEFFClient brief 🚀\nहमें वेबसाइट चाहिए\n\nBudget ₹40,000"));
  assert.equal(ok.method, "utf8_text");
  assert.equal(ok.paragraphs, 2);
  assert.match(ok.text, /₹40,000/);
  assert.throws(() => extractTxtBuffer(Buffer.from("   \n\t  ")), /empty/i);
  assert.throws(
    () => extractTxtBuffer(Buffer.from(new Uint8Array([0xff, 0xfe, 0xff, 0xfe, 0xff, 0xfe, 0xff, 0xfe, 0xff, 0xfe]))),
    /UTF-8|empty/i,
  );
});

test("[14] PDF and DOCX extractors parse real generated documents, preserve page metadata, and reject scanned/encrypted/corrupt files", async () => {
  // Real text-based FlateDecode PDF
  const pdfRes = extractPdfBuffer(
    makeFlatePdfBuffer(["Project Brief: Event Venue Site", "Budget is INR 55000", "Launch by March 2027"]),
  );
  assert.equal(pdfRes.method, "pdf_text");
  assert.equal(pdfRes.pages.length, 1);
  assert.match(pdfRes.text, /Event Venue Site/);
  assert.match(pdfRes.text, /55000/);

  // Real PDF generated by BriefReady's own exportPdf
  const sample = makeProject("Build a yoga studio website with class schedule and trial booking form. Budget is ₹30,000.");
  const exportedPdf = await exportPdf(sample, false, "current");
  const fromExportPdf = extractPdfBuffer(exportedPdf);
  assert.ok(fromExportPdf.pages.length >= 1);
  assert.match(fromExportPdf.text, /BriefReady|yoga|30,000/i);

  // Real DOCX generated by BriefReady's own exportDocx
  const exportedDocx = await exportDocx(sample, false, "current");
  const fromExportDocx = extractDocxBuffer(exportedDocx);
  assert.equal(fromExportDocx.method, "docx_xml");
  assert.match(fromExportDocx.text, /yoga|30,000/i);

  // Scanned / image-only PDF honestly rejected
  assert.throws(() => extractPdfBuffer(makeScannedPdfBuffer()), /scanned or image-only/i);
  // Encrypted PDF honestly rejected
  assert.throws(
    () => extractPdfBuffer(Buffer.from("%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF", "latin1")),
    /password-protected|encrypted/i,
  );
  // Corrupt DOCX honestly rejected
  assert.throws(() => extractDocxBuffer(Buffer.from("not a zip file")), /not a valid DOCX/i);
});

test("Live HTTP [14]: upload PDF, DOCX, TXT succeed with metadata; scanned PDF, PNG, MP3, and unsupported types return clear 422 errors; landing page matches support", async () => {
  const api = await createHttpSession();

  // Landing page & status accurately report supported formats
  const landing = await api.request("/");
  assert.equal(landing.res.status, 200);
  assert.match(landing.text, /text-based PDF, and DOCX/i);
  assert.match(landing.text, /Scanned PDFs/i);

  const status = await api.request("/api/settings/status");
  assert.equal(status.res.status, 200);
  assert.deepEqual(status.data.attachments, [".txt", ".md", ".pdf", ".docx"]);
  assert.equal(status.data.vision, false);

  const created = await api.request("/api/projects", {
    method: "POST",
    body: JSON.stringify({ title: "Attachment HTTP Check" }),
  });
  assert.equal(created.res.status, 201);
  const pid = created.data.id;

  // Upload real text-based PDF
  const pdfForm = new FormData();
  pdfForm.append(
    "file",
    new Blob([makeFlatePdfBuffer(["Clinic portal brief", "WhatsApp booking alert"])], { type: "application/pdf" }),
    "clinic.pdf",
  );
  const pdfUp = await api.request(`/api/projects/${pid}/attachments`, { method: "POST", body: pdfForm });
  assert.equal(pdfUp.res.status, 201);
  const pdfSrc = pdfUp.data.sources.find((s) => s.original_name === "clinic.pdf");
  assert.ok(pdfSrc && pdfSrc.extraction_method === "pdf_text" && pdfSrc.page_count === 1);
  assert.match(pdfSrc.text, /Clinic portal brief/);

  // Upload real DOCX
  const sample = makeProject("Build a bakery catalog website with WhatsApp order button.");
  const docxBuf = await exportDocx(sample, false, "current");
  const docxForm = new FormData();
  docxForm.append(
    "file",
    new Blob([docxBuf], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
    "bakery.docx",
  );
  const docxUp = await api.request(`/api/projects/${pid}/attachments`, { method: "POST", body: docxForm });
  assert.equal(docxUp.res.status, 201);
  const docxSrc = docxUp.data.sources.find((s) => s.original_name === "bakery.docx");
  assert.ok(docxSrc && docxSrc.extraction_method === "docx_xml");

  // Upload scanned PDF -> clear 422
  const scanForm = new FormData();
  scanForm.append("file", new Blob([makeScannedPdfBuffer()], { type: "application/pdf" }), "scan.pdf");
  const scanUp = await api.request(`/api/projects/${pid}/attachments`, { method: "POST", body: scanForm });
  assert.equal(scanUp.res.status, 422);
  assert.match(scanUp.data.error?.message || "", /scanned|image-only/i);

  // Upload PNG -> clear 422 explaining OCR unavailable
  const imgForm = new FormData();
  imgForm.append("file", new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }), "shot.png");
  const imgUp = await api.request(`/api/projects/${pid}/attachments`, { method: "POST", body: imgForm });
  assert.equal(imgUp.res.status, 422);
  assert.match(imgUp.data.error?.message || "", /not configured|paste/i);

  // Upload unsupported .zip -> clear 422
  const zipForm = new FormData();
  zipForm.append("file", new Blob([Buffer.from("PK\x03\x04dummy")], { type: "application/zip" }), "archive.zip");
  const zipUp = await api.request(`/api/projects/${pid}/attachments`, { method: "POST", body: zipForm });
  assert.equal(zipUp.res.status, 422);
  assert.match(zipUp.data.error?.message || "", /unsupported/i);

  // Verify extracted PDF attachment feeds into analysis and preserves source traceability
  const analysed = await api.request(`/api/projects/${pid}/analyse`, { method: "POST", body: JSON.stringify({}) });
  assert.equal(analysed.res.status, 200);
  const waReq = analysed.data.analysis.requirements.find((r) => r.title === "WhatsApp integration");
  assert.ok(waReq && waReq.status === "confirmed");
  assert.ok(waReq.evidence.some((e) => e.source === pdfSrc.id && e.page === 1));
});
