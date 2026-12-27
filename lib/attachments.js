import zlib from "node:zlib";
import { Problem } from "./store.js";

const MAX_EXTRACTED_CHARS = 50000;
const MAX_ZIP_ENTRIES = 120;
const MAX_UNCOMPRESSED_BYTES = 5 * 1024 * 1024;
const MAX_PDF_STREAM_BYTES = 2 * 1024 * 1024;
const MAX_PDF_PAGES = 80;

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/g, "&");
}

function finalizeExtracted(text, mime, method, pages = null) {
  let clean = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (clean.charCodeAt(0) === 0xfeff) clean = clean.slice(1);
  // Remove null bytes and control chars except tab/newline
  clean = clean.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  if (!clean.trim()) {
    throw new Problem("This file is empty or contains no readable text.");
  }
  if (clean.length > MAX_EXTRACTED_CHARS) {
    throw new Problem(
      "This file exceeds the 50,000-character extraction limit. Split it into smaller files so nothing is truncated.",
    );
  }
  const cleanPages = Array.isArray(pages)
    ? pages.map((pg) => String(pg || "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim()).filter(Boolean)
    : null;
  return {
    text: clean.trim(),
    mime,
    method,
    pages: cleanPages && cleanPages.length ? cleanPages : null,
    lines: clean.trim().split("\n").length,
    paragraphs: clean.trim().split(/\n[ \t]*\n/).filter((x) => x.trim()).length || 1,
  };
}

export function extractTxtBuffer(buffer, mime = "text/plain; charset=utf-8") {
  let text = buffer.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const replacementCount = (text.match(/\uFFFD/g) || []).length;
  if (replacementCount > 5 && replacementCount / Math.max(1, text.length) > 0.02) {
    throw new Problem("This file could not be read as UTF-8 text. Save it as UTF-8 and try again.");
  }
  return finalizeExtracted(text, mime, "utf8_text");
}

/**
 * Pure-Node DOCX (OOXML ZIP) extractor using only zlib.inflateRawSync with strict zip-bomb guards.
 */
function findZipEntry(buf, targetName) {
  // Find End of Central Directory (PK\x05\x06) searching backwards within max 65KB comment window
  const minOffset = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Problem("This DOCX file is invalid or corrupted.");
  }
  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entryCount > MAX_ZIP_ENTRIES) {
    throw new Problem("This DOCX archive has too many internal files to process safely.");
  }
  let pos = cdOffset;
  for (let i = 0; i < entryCount && pos + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.includes("..") || name.startsWith("/")) continue;
    if (name !== targetName) continue;

    if (uncompSize > MAX_UNCOMPRESSED_BYTES || compSize > MAX_UNCOMPRESSED_BYTES) {
      throw new Problem("This DOCX document is too large to extract safely.");
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Problem("This DOCX file is corrupted.");
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const slice = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      return slice;
    }
    if (method === 8) {
      try {
        return zlib.inflateRawSync(slice, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
      } catch {
        throw new Problem("This DOCX file could not be decompressed safely.");
      }
    }
    throw new Problem("This DOCX uses an unsupported compression method.");
  }
  return null;
}

export function extractDocxBuffer(buffer) {
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw new Problem("This file is not a valid DOCX document.");
  }
  const xmlBuf = findZipEntry(buffer, "word/document.xml");
  if (!xmlBuf) {
    throw new Problem("No readable document body was found in this DOCX file.");
  }
  const xml = xmlBuf.toString("utf8");
  // Convert Word paragraph/break/tab tags cleanly before stripping remaining XML tags
  let text = xml
    .replace(/<w:tab\b[^>]*\/>/gi, "\t")
    .replace(/<w:br\b[^>]*\/>/gi, "\n")
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:tc>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  text = decodeXmlEntities(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/ \| \n/g, "\n");

  if (!text.trim()) {
    throw new Problem("This DOCX file contains no selectable text.");
  }
  return finalizeExtracted(
    text,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx_xml",
  );
}

/**
 * Decode a PDF literal string (...) handling escapes and octal codes.
 */
function decodePdfLiteral(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i++;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === "n") out += "\n";
    else if (esc === "r") out += "\n";
    else if (esc === "t") out += "\t";
    else if (esc === "b" || esc === "f") out += " ";
    else if (esc === "(" || esc === ")" || esc === "\\") out += esc;
    else if (esc === "\r" || esc === "\n") {
      if (esc === "\r" && raw[i + 1] === "\n") i++;
    } else if (/[0-7]/.test(esc)) {
      let oct = esc;
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

/**
 * Decode a PDF hex string <...> including UTF-16BE BOM when present.
 */
function decodePdfHex(hex) {
  const clean = String(hex || "").replace(/\s+/g, "");
  if (!clean) return "";
  const padded = clean.length % 2 === 1 ? clean + "0" : clean;
  const bytes = Buffer.from(padded, "hex");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(i));
    }
    return out;
  }
  return bytes.toString("latin1");
}

function extractTextFromPdfContent(content) {
  const parts = [];
  // Match BT ... ET text blocks
  const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
  let m;
  while ((m = btRe.exec(content)) !== null) {
    const block = m[1];
    // Scan literal strings (...), hex strings <...>, TJ arrays, and line breaks (Td/TD/T*/'/")
    let line = "";
    let i = 0;
    while (i < block.length) {
      const ch = block[i];
      if (ch === "(") {
        let depth = 1;
        let j = i + 1;
        while (j < block.length && depth > 0) {
          if (block[j] === "\\") {
            j += 2;
            continue;
          }
          if (block[j] === "(") depth++;
          else if (block[j] === ")") depth--;
          j++;
        }
        line += decodePdfLiteral(block.slice(i + 1, j - 1));
        i = j;
        continue;
      }
      if (ch === "<" && block[i + 1] !== "<") {
        const end = block.indexOf(">", i + 1);
        if (end > i) {
          line += decodePdfHex(block.slice(i + 1, end));
          i = end + 1;
          continue;
        }
      }
      if (ch === "T" && (block[i + 1] === "*" || block[i + 1] === "d" || block[i + 1] === "D")) {
        if (line.trim()) {
          parts.push(line.replace(/[ \t]+/g, " ").trim());
          line = "";
        }
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        if (line.trim()) {
          parts.push(line.replace(/[ \t]+/g, " ").trim());
          line = "";
        }
        i++;
        continue;
      }
      // Large negative kerning inside TJ arrays indicates a word space
      if (ch === "-" && /\d/.test(block[i + 1] || "")) {
        const numMatch = block.slice(i).match(/^-(\d+(?:\.\d+)?)/);
        if (numMatch && Number(numMatch[1]) >= 120 && line && !line.endsWith(" ")) {
          line += " ";
        }
        i += numMatch ? numMatch[0].length : 1;
        continue;
      }
      i++;
    }
    if (line.trim()) parts.push(line.replace(/[ \t]+/g, " ").trim());
  }
  return parts.join("\n").trim();
}

export function extractPdfBuffer(buffer) {
  const header = buffer.subarray(0, 16).toString("latin1");
  if (!header.includes("%PDF-")) {
    throw new Problem("This file is not a valid PDF document.");
  }
  const raw = buffer.toString("latin1");
  if (/\/Encrypt\b/.test(raw)) {
    throw new Problem("This PDF is password-protected or encrypted. Export an unlocked copy and try again.");
  }

  const pages = [];
  const streamRe = /<<([\s\S]{0,1200}?)>>\s*stream\r?\n/g;
  let match;
  let seen = 0;
  while ((match = streamRe.exec(raw)) !== null && seen < MAX_PDF_PAGES * 4) {
    seen++;
    const dict = match[1];
    // Skip embedded font/image/metadata streams
    if (/\/Subtype\s*\/(?:Image|XML|Metadata|Form)\b/i.test(dict)) continue;
    const dataStart = streamRe.lastIndex;
    const endIdx = raw.indexOf("endstream", dataStart);
    if (endIdx < 0) break;
    let slice = buffer.subarray(dataStart, endIdx);
    // Trim trailing CRLF/LF before endstream
    while (slice.length > 0 && (slice[slice.length - 1] === 0x0a || slice[slice.length - 1] === 0x0d)) {
      slice = slice.subarray(0, slice.length - 1);
    }
    let decoded;
    if (/\/FlateDecode\b/i.test(dict)) {
      try {
        decoded = zlib.inflateSync(slice, { maxOutputLength: MAX_PDF_STREAM_BYTES }).toString("latin1");
      } catch {
        continue;
      }
    } else if (!/\/Filter\b/i.test(dict)) {
      if (slice.length > MAX_PDF_STREAM_BYTES) continue;
      decoded = slice.toString("latin1");
    } else {
      continue;
    }
    if (!/\bBT\b/.test(decoded) || !/\bET\b/.test(decoded)) continue;
    const txt = extractTextFromPdfContent(decoded);
    if (txt && txt.length >= 2) {
      pages.push(txt);
      if (pages.length >= MAX_PDF_PAGES) break;
    }
  }

  if (!pages.length) {
    throw new Problem(
      "No selectable text was found in this PDF. It appears to be scanned or image-only — paste the text directly, or configure live AI vision to read screenshots/scans.",
    );
  }
  const combined = pages.join("\n\n");
  return finalizeExtracted(combined, "application/pdf", "pdf_text", pages);
}
