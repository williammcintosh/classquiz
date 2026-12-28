// 100% client-side Kamar PDF parser using self-hosted pdfjs-dist.
// Faithfully ports pdf_parser.py (Medium -> Small -> Large auto-detection).
// Zero network calls, zero uploads, zero AI.

import * as pdfjsLib from "../vendor/pdfjs/pdf.min.mjs";
import { extractClassInfoFromLines, formatClassSuggestion } from "./parse-class-info.js";

const WORKER_URL = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_URL;

// Shared pre-warmed PDFWorker so loading a local PDF triggers ZERO network requests.
let sharedWorker = null;

export function prewarmPdfWorker() {
  if (!sharedWorker && typeof Worker !== "undefined") {
    try {
      sharedWorker = new pdfjsLib.PDFWorker({ name: "classquiz-pdf-worker" });
    } catch {
      sharedWorker = null;
    }
  }
  return sharedWorker;
}

const MEDIUM_TILE_W = 198.0 - 45.0; // 153
const MEDIUM_TILE_H = 184.0 - 106.0; // 78
const MEDIUM_TOL = 2.0;

const SMALL_TILE_W = 155.0;
const SMALL_TILE_H = 42.0;
const SMALL_TOL = 2.5;

const ID_CARD_HEADER_W = 236.0;
const ID_CARD_HEADER_H = 25.0;
const ID_CARD_HEADER_TOL = 6.0;
const ID_CARD_HEIGHT = 196.0;

const LARGE_NAME_MAX_GAP = 25.0;
const LARGE_NAME_X_PAD = 15.0;

// Render scale for cropping photos (3.0 => 216 DPI, crisp & fast)
const CROP_SCALE = 3.0;

export function safeName(s) {
  return (s || "")
    .replace(/[^\p{L}\p{N}_-]/gu, "")
    .replace(/^[_-]+|[_-]+$/g, "");
}

export async function classIdForName(className) {
  const safePart = safeName(className).toLowerCase();
  if (!safePart) return "";
  const bytes = new TextEncoder().encode((className || "").trim());
  let hex = "";
  if (globalThis.crypto?.subtle) {
    const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
    hex = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 6);
  } else {
    // Deterministic fallback for non-secure contexts
    let h = 2166136261;
    for (const b of bytes) {
      h ^= b;
      h = Math.imul(h, 16777619);
    }
    hex = (h >>> 0).toString(16).padStart(6, "0").slice(0, 6);
  }
  return `${safePart}-${hex}`;
}

function mulMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function rectFromBounds(minX, minY, maxX, maxY, m) {
  const pts = [
    applyMatrix(m, minX, minY),
    applyMatrix(m, maxX, minY),
    applyMatrix(m, maxX, maxY),
    applyMatrix(m, minX, maxY),
  ];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [px, py] of pts) {
    if (px < x0) x0 = px;
    if (py < y0) y0 = py;
    if (px > x1) x1 = px;
    if (py > y1) y1 = py;
  }
  return { x0, y0, x1, y1, width: x1 - x0, height: y1 - y0 };
}

function isTileRect(r, w, h, tol) {
  return Math.abs(r.width - w) <= tol && Math.abs(r.height - h) <= tol;
}

function tileContainsRect(tile, r, eps = 1.0) {
  return (
    tile.x0 - eps <= r.x0 &&
    tile.y0 - eps <= r.y0 &&
    tile.x1 + eps >= r.x1 &&
    tile.y1 + eps >= r.y1
  );
}

/**
 * Walk PDF.js operator list to extract:
 * - filledRects: all filled path bounding boxes in top-left PDF points
 * - imageRects: all painted image bounding boxes in top-left PDF points
 */
async function extractPageGeometry(page) {
  const viewport = page.getViewport({ scale: 1.0 });
  const opList = await page.getOperatorList();
  const OPS = pdfjsLib.OPS;

  const filledRects = [];
  const imageRects = [];

  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let pathBounds = null;

  function extendBounds(minX, minY, maxX, maxY) {
    if (!pathBounds) {
      pathBounds = [minX, minY, maxX, maxY];
    } else {
      if (minX < pathBounds[0]) pathBounds[0] = minX;
      if (minY < pathBounds[1]) pathBounds[1] = minY;
      if (maxX > pathBounds[2]) pathBounds[2] = maxX;
      if (maxY > pathBounds[3]) pathBounds[3] = maxY;
    }
  }

  function addPathFromSubOps(ops, args, minMax) {
    if (minMax && minMax.length === 4 && Number.isFinite(minMax[0])) {
      extendBounds(minMax[0], minMax[1], minMax[2], minMax[3]);
      return;
    }
    if (!ops || !args) return;
    let idx = 0;
    for (let j = 0; j < ops.length; j++) {
      const sub = ops[j];
      if (sub === OPS.moveTo || sub === OPS.lineTo) {
        const x = args[idx++];
        const y = args[idx++];
        extendBounds(x, y, x, y);
      } else if (sub === OPS.curveTo) {
        for (let k = 0; k < 3; k++) {
          const x = args[idx++];
          const y = args[idx++];
          extendBounds(x, y, x, y);
        }
      } else if (sub === OPS.curveTo2 || sub === OPS.curveTo3) {
        for (let k = 0; k < 2; k++) {
          const x = args[idx++];
          const y = args[idx++];
          extendBounds(x, y, x, y);
        }
      } else if (sub === OPS.rectangle) {
        const x = args[idx++];
        const y = args[idx++];
        const w = args[idx++];
        const h = args[idx++];
        extendBounds(Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h));
      }
    }
  }

  const fnArray = opList.fnArray;
  const argsArray = opList.argsArray;

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];

    switch (fn) {
      case OPS.save:
        stack.push(ctm.slice());
        break;
      case OPS.restore:
        ctm = stack.length > 0 ? stack.pop() : [1, 0, 0, 1, 0, 0];
        break;
      case OPS.transform:
        ctm = mulMatrix(ctm, args);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push(ctm.slice());
        if (args && Array.isArray(args[0]) && args[0].length === 6) {
          ctm = mulMatrix(ctm, args[0]);
        }
        break;
      case OPS.paintFormXObjectEnd:
        ctm = stack.length > 0 ? stack.pop() : [1, 0, 0, 1, 0, 0];
        break;
      case OPS.constructPath:
        addPathFromSubOps(args?.[0], args?.[1], args?.[2]);
        break;
      case OPS.rectangle:
        if (args && args.length >= 4) {
          const [x, y, w, h] = args;
          extendBounds(Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h));
        }
        break;
      case OPS.moveTo:
      case OPS.lineTo:
        if (args && args.length >= 2) {
          extendBounds(args[0], args[1], args[0], args[1]);
        }
        break;
      case OPS.fill:
      case OPS.eoFill:
      case OPS.fillStroke:
      case OPS.eoFillStroke:
      case OPS.closeFillStroke:
      case OPS.closeEOFillStroke:
        if (pathBounds) {
          const totalM = mulMatrix(viewport.transform, ctm);
          filledRects.push(
            rectFromBounds(pathBounds[0], pathBounds[1], pathBounds[2], pathBounds[3], totalM)
          );
          pathBounds = null;
        }
        break;
      case OPS.stroke:
      case OPS.closeStroke:
      case OPS.endPath:
        pathBounds = null;
        break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintJpegXObject:
      case OPS.paintImageMaskXObject: {
        const totalM = mulMatrix(viewport.transform, ctm);
        const r = rectFromBounds(0, 0, 1, 1, totalM);
        if (r.width > 1 && r.height > 1) {
          imageRects.push(r);
        }
        break;
      }
      default:
        break;
    }
  }

  return { filledRects, imageRects, viewport };
}

/**
 * Extract text lines from a PDF.js page in top-left PDF points,
 * closely matching PyMuPDF's page.get_text("dict") line bboxes & text.
 */
async function extractPageTextLines(page, clipRect = null) {
  const viewport = page.getViewport({ scale: 1.0 });
  const textContent = await page.getTextContent();

  // Convert each text item into a top-left span box (preserving PDF paint order)
  const spans = [];
  let paintIdx = 0;
  for (const item of textContent.items) {
    paintIdx += 1;
    if (typeof item.str !== "string" || item.str.length === 0) continue;
    const t = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontH =
      item.height > 0
        ? item.height
        : Math.hypot(t[0], t[1]) || Math.hypot(t[2], t[3]) || 10;
    // Skip wide synthetic whitespace items PDF.js inserts between separate columns
    if (item.str.trim().length === 0 && (item.width || 0) > Math.max(12, fontH * 1.5)) {
      continue;
    }
    const x0 = t[4];
    const baselineY = t[5];
    const y0 = baselineY - fontH * 0.85;
    const y1 = baselineY + fontH * 0.15;
    const x1 = x0 + (item.width || 0);

    if (clipRect) {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      if (
        cx < clipRect.x0 - 1.5 ||
        cx > clipRect.x1 + 1.5 ||
        cy < clipRect.y0 - 1.5 ||
        cy > clipRect.y1 + 1.5
      ) {
        continue;
      }
    }

    spans.push({
      str: item.str,
      x0,
      y0,
      x1,
      y1,
      baselineY,
      fontH,
      paintIdx,
    });
  }

  // Group spans by baselineY (within tolerance)
  spans.sort((a, b) => a.baselineY - b.baselineY || a.x0 - b.x0);

  const rawLines = [];
  for (const sp of spans) {
    let target = null;
    for (let i = rawLines.length - 1; i >= 0; i--) {
      const ln = rawLines[i];
      const tol = Math.max(2.5, Math.min(ln.fontH, sp.fontH) * 0.45);
      if (Math.abs(sp.baselineY - ln.baselineY) <= tol) {
        // If clipRect is null (full page), don't merge spans far apart horizontally
        // that belong to different columns/tiles!
        if (!clipRect) {
          // Check horizontal proximity to existing spans in this line
          const gap = sp.x0 - ln.x1;
          if (gap > Math.max(18, ln.fontH * 2.5)) {
            continue;
          }
        }
        target = ln;
        break;
      }
      if (sp.baselineY - ln.baselineY > 12) break;
    }

    if (!target) {
      rawLines.push({
        baselineY: sp.baselineY,
        fontH: sp.fontH,
        x0: sp.x0,
        y0: sp.y0,
        x1: sp.x1,
        y1: sp.y1,
        spans: [sp],
      });
    } else {
      target.spans.push(sp);
      if (sp.x0 < target.x0) target.x0 = sp.x0;
      if (sp.y0 < target.y0) target.y0 = sp.y0;
      if (sp.x1 > target.x1) target.x1 = sp.x1;
      if (sp.y1 > target.y1) target.y1 = sp.y1;
    }
  }

  const lines = [];
  for (const ln of rawLines) {
    // Drop earlier-painted spans that are horizontally overlapped by a later-painted span
    // (handles PDFs where old text lies underneath a newer painted tile/text layer).
    const visibleSpans = ln.spans.filter((sp) => {
      for (const other of ln.spans) {
        if (other === sp || other.paintIdx <= sp.paintIdx) continue;
        const overlap = Math.min(sp.x1, other.x1) - Math.max(sp.x0, other.x0);
        const spWidth = Math.max(1, sp.x1 - sp.x0);
        if (overlap > Math.min(4, spWidth * 0.4)) {
          return false;
        }
      }
      return true;
    });
    visibleSpans.sort((a, b) => a.x0 - b.x0);
    let text = "";
    let prevEnd = null;
    for (const sp of visibleSpans) {
      if (
        prevEnd !== null &&
        sp.x0 - prevEnd > Math.max(2.0, sp.fontH * 0.25) &&
        text.length > 0 &&
        !text.endsWith(" ") &&
        !sp.str.startsWith(" ")
      ) {
        text += " ";
      }
      text += sp.str;
      prevEnd = sp.x1;
    }
    const trimmed = text.trim();
    if (trimmed) {
      lines.push({
        bbox: { x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1 },
        text: trimmed,
      });
    }
  }

  lines.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  return lines;
}

function getAllTiles(filledRects, w, h, tol) {
  const tiles = filledRects.filter((r) => isTileRect(r, w, h, tol));
  tiles.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  return tiles;
}

function isPortraitPhotoRect(r, minW = 15, minH = 20) {
  if (!r || r.width < minW || r.height < minH) return false;
  const ar = r.width / r.height;
  return ar >= 0.45 && ar <= 1.25;
}

function findPhotoRect(imageRects, tile) {
  const candidates = [];
  for (const r of imageRects) {
    if (!tileContainsRect(tile, r)) continue;
    // Skip full-tile background / drop-shadow images (e.g. 161x86 in KAMAR Web Medium)
    if (r.width > tile.width * 0.85) continue;
    candidates.push(r);
  }
  if (candidates.length === 0) return null;
  const portraits = candidates.filter((r) => isPortraitPhotoRect(r, 15, 20));
  if (portraits.length > 0) {
    // Prefer the right-most / largest portrait inside the tile
    portraits.sort((a, b) => b.width * b.height - a.width * a.height);
    return portraits[0];
  }
  return candidates[0];
}

function findIdCardPortrait(imageRects, headerRect) {
  const cardBox = {
    x0: headerRect.x0 - 4,
    y0: headerRect.y1 - 2,
    x1: headerRect.x1 + 4,
    y1: headerRect.y0 + ID_CARD_HEIGHT,
  };
  const midX = headerRect.x0 + headerRect.width * 0.55;
  const leftPortraits = [];
  for (const r of imageRects) {
    if (!tileContainsRect(cardBox, r, 2.0)) continue;
    // Portrait aspect ratio excludes the wide bottom barcode (198x27, ar ~ 7.3)
    if (!isPortraitPhotoRect(r, 30, 40)) continue;
    // Left half of the card excludes the right-side school crest/logo (45x58 at x0+179)
    const cx = (r.x0 + r.x1) / 2;
    if (cx > midX) continue;
    leftPortraits.push(r);
  }
  if (leftPortraits.length === 0) return null;
  leftPortraits.sort((a, b) => b.width * b.height - a.width * a.height);
  return leftPortraits[0];
}

async function extractLinesLeftOfPhoto(page, tile, photoRect) {
  const midX = photoRect.x0;
  const lines = await extractPageTextLines(page, tile);
  const leftLines = [];
  for (const ln of lines) {
    if (ln.bbox.x1 <= midX + 1.5) {
      leftLines.push(ln);
    }
  }
  leftLines.sort((a, b) => a.bbox.y0 - b.bbox.y0);
  return leftLines.map((l) => l.text);
}

function filterLargeNameLines(lines) {
  const out = [];
  for (const item of lines) {
    const t = item.text;
    const tl = t.toLowerCase();
    if (item.bbox && item.bbox.y0 < 75) continue;
    if (tl.includes("class list for") || /^\s*[a-z]+\s+for\s+20\d{2}/i.test(t)) continue;
    if (tl.startsWith("students:")) continue;
    if (tl.startsWith("kamar")) continue;
    if (t.includes("(") && t.includes(")") && (tl.includes("am") || tl.includes("pm"))) continue;
    if (!t.includes(",")) continue;
    out.push(item);
  }
  return out;
}

function parseLargeNameLine(text) {
  if (text.includes(",")) {
    const idx = text.indexOf(",");
    const last = text.slice(0, idx).trim();
    const first = text.slice(idx + 1).trim();
    return [first, last];
  }
  const parts = text.split(/\s+/);
  if (parts.length >= 2) {
    return [parts[0].trim(), parts.slice(1).join(" ").trim()];
  }
  return [text.trim(), ""];
}

/**
 * Render a PDF page once onto a temporary canvas and crop all requested photo rects
 * into PNG Blobs. Releases the full-page canvas immediately afterward.
 */
async function cropPhotosFromPage(page, rects, scale = CROP_SCALE) {
  if (rects.length === 0) return [];
  const viewport = page.getViewport({ scale });
  const pageCanvas = document.createElement("canvas");
  pageCanvas.width = Math.ceil(viewport.width);
  pageCanvas.height = Math.ceil(viewport.height);
  const ctx = pageCanvas.getContext("2d", { willReadFrequently: false });

  await page.render({ canvasContext: ctx, viewport }).promise;

  const blobs = [];
  for (const r of rects) {
    const sx = Math.max(0, Math.floor(r.x0 * scale));
    const sy = Math.max(0, Math.floor(r.y0 * scale));
    const sw = Math.max(1, Math.min(pageCanvas.width - sx, Math.ceil(r.width * scale)));
    const sh = Math.max(1, Math.min(pageCanvas.height - sy, Math.ceil(r.height * scale)));

    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const cropCtx = cropCanvas.getContext("2d");
    cropCtx.drawImage(pageCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    const blob = await new Promise((resolve, reject) => {
      cropCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Failed to encode student photo"))),
        "image/png"
      );
    });
    blobs.push(blob);
    cropCanvas.width = 0;
    cropCanvas.height = 0;
  }

  // Release page canvas memory immediately
  pageCanvas.width = 0;
  pageCanvas.height = 0;
  return blobs;
}

async function openPdfDoc(arrayBuffer) {
  const data = new Uint8Array(arrayBuffer);
  const worker = prewarmPdfWorker();
  const loadingTask = pdfjsLib.getDocument({
    data,
    worker: worker || undefined,
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  return loadingTask.promise;
}

/**
 * Quickly read page 1 of a PDF to suggest a class name (no photo rendering).
 * @param {ArrayBuffer} arrayBuffer
 */
export async function suggestClassInfo(arrayBuffer) {
  const doc = await openPdfDoc(arrayBuffer.slice(0));
  try {
    if (doc.numPages === 0) {
      return { suggestion: "", parts: { class_name: "", teacher_code: "", year: "" } };
    }
    const page1 = await doc.getPage(1);
    // Use full-page text lines with wider horizontal tolerance for header/footer
    const lines = await extractHeaderFooterLines(page1);
    const parts = extractClassInfoFromLines(lines);
    const suggestion = formatClassSuggestion(parts);
    return { suggestion, parts };
  } finally {
    await doc.destroy();
  }
}

/**
 * Extract full-width horizontal lines (used for page 1 header/footer class info).
 */
async function extractHeaderFooterLines(page) {
  const viewport = page.getViewport({ scale: 1.0 });
  const textContent = await page.getTextContent();
  const spans = [];
  for (const item of textContent.items) {
    if (typeof item.str !== "string" || item.str.length === 0) continue;
    const t = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontH =
      item.height > 0
        ? item.height
        : Math.hypot(t[0], t[1]) || Math.hypot(t[2], t[3]) || 10;
    const x0 = t[4];
    const baselineY = t[5];
    spans.push({
      str: item.str,
      x0,
      y0: baselineY - fontH * 0.85,
      x1: x0 + (item.width || 0),
      y1: baselineY + fontH * 0.15,
      baselineY,
      fontH,
    });
  }
  spans.sort((a, b) => a.baselineY - b.baselineY || a.x0 - b.x0);
  const groups = [];
  for (const sp of spans) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(sp.baselineY - last.baselineY) <= Math.max(3, sp.fontH * 0.45)) {
      last.spans.push(sp);
      last.x0 = Math.min(last.x0, sp.x0);
      last.y0 = Math.min(last.y0, sp.y0);
      last.x1 = Math.max(last.x1, sp.x1);
      last.y1 = Math.max(last.y1, sp.y1);
    } else {
      groups.push({
        baselineY: sp.baselineY,
        x0: sp.x0,
        y0: sp.y0,
        x1: sp.x1,
        y1: sp.y1,
        spans: [sp],
      });
    }
  }
  return groups
    .map((g) => {
      g.spans.sort((a, b) => a.x0 - b.x0);
      let text = "";
      let prevEnd = null;
      for (const sp of g.spans) {
        if (
          prevEnd !== null &&
          sp.x0 - prevEnd > Math.max(2.0, sp.fontH * 0.25) &&
          text.length > 0 &&
          !text.endsWith(" ") &&
          !sp.str.startsWith(" ")
        ) {
          text += " ";
        }
        text += sp.str;
        prevEnd = sp.x1;
      }
      return {
        bbox: { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 },
        text: text.trim(),
      };
    })
    .filter((l) => l.text.length > 0);
}

async function parseMedium(doc, pageGeoms, onProgress) {
  const students = [];
  const errors = [];

  for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex++) {
    const page = await doc.getPage(pageIndex + 1);
    const { filledRects, imageRects } = pageGeoms[pageIndex];
    const tiles = getAllTiles(filledRects, MEDIUM_TILE_W, MEDIUM_TILE_H, MEDIUM_TOL);

    const pending = [];
    for (let tileIndex = 0; tileIndex < tiles.length; tileIndex++) {
      const tile = tiles[tileIndex];
      try {
        const photoRect = findPhotoRect(imageRects, tile);
        if (!photoRect) {
          throw new Error("No photo found inside tile");
        }
        const lines = await extractLinesLeftOfPhoto(page, tile, photoRect);
        const student_id = lines[0] || "";
        const first_name = lines[1] || "";
        const last_name = lines[2] || "";
        const class_code = lines[3] || "";
        if (!student_id) {
          throw new Error(`Missing student_id; got lines=${JSON.stringify(lines)}`);
        }
        pending.push({
          rec: {
            student_id,
            first_name,
            last_name,
            class_code,
            photo_file: `${safeName(student_id)}_${safeName(first_name)}_${safeName(last_name)}.png`,
            page_index: pageIndex,
            tile_index: tileIndex,
          },
          photoRect,
        });
      } catch (e) {
        errors.push({
          page_index: pageIndex,
          tile_index: tileIndex,
          error: e?.message || String(e),
        });
      }
    }

    if (pending.length > 0) {
      if (onProgress) onProgress(`Cropping photos on page ${pageIndex + 1} of ${doc.numPages}…`);
      const blobs = await cropPhotosFromPage(
        page,
        pending.map((p) => p.photoRect)
      );
      for (let i = 0; i < pending.length; i++) {
        students.push({ ...pending[i].rec, photoBlob: blobs[i] });
      }
    }
  }

  return { students, errors, parser: "medium" };
}

async function parseSmall(doc, pageGeoms, onProgress) {
  const students = [];
  const errors = [];

  for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex++) {
    const page = await doc.getPage(pageIndex + 1);
    const { filledRects, imageRects } = pageGeoms[pageIndex];
    let tiles = getAllTiles(filledRects, SMALL_TILE_W, SMALL_TILE_H, SMALL_TOL);

    // In small format, there are duplicate tiles; only use ones that contain a photo.
    tiles = tiles.filter((t) => findPhotoRect(imageRects, t) !== null);

    const pending = [];
    for (let tileIndex = 0; tileIndex < tiles.length; tileIndex++) {
      const tile = tiles[tileIndex];
      try {
        const photoRect = findPhotoRect(imageRects, tile);
        if (!photoRect) {
          throw new Error("No photo found inside tile");
        }
        const lines = await extractLinesLeftOfPhoto(page, tile, photoRect);
        const student_id = lines[0] || "";
        let nameLine = "";
        let class_code = "";
        if (lines.length >= 3) {
          nameLine = lines.slice(1, -1).join(" ").trim();
          class_code = lines[lines.length - 1].trim();
        } else if (lines.length === 2) {
          nameLine = lines[1].trim();
        }
        if (!student_id) {
          throw new Error(`Missing student_id; got lines=${JSON.stringify(lines)}`);
        }
        const words = nameLine.split(/\s+/).filter(Boolean);
        let first_name = nameLine;
        let last_name = "";
        if (words.length >= 2) {
          first_name = words.slice(0, -1).join(" ");
          last_name = words[words.length - 1];
        }
        pending.push({
          rec: {
            student_id,
            first_name,
            last_name,
            class_code,
            photo_file: `${safeName(student_id)}_${safeName(first_name)}_${safeName(last_name)}.png`,
            page_index: pageIndex,
            tile_index: tileIndex,
          },
          photoRect,
        });
      } catch (e) {
        errors.push({
          page_index: pageIndex,
          tile_index: tileIndex,
          error: e?.message || String(e),
        });
      }
    }

    if (pending.length > 0) {
      if (onProgress) onProgress(`Cropping photos on page ${pageIndex + 1} of ${doc.numPages}…`);
      const blobs = await cropPhotosFromPage(
        page,
        pending.map((p) => p.photoRect)
      );
      for (let i = 0; i < pending.length; i++) {
        students.push({ ...pending[i].rec, photoBlob: blobs[i] });
      }
    }
  }

  const firstTileY0 = (() => {
    const g0 = pageGeoms[0];
    if (!g0) return 999;
    const t0 = getAllTiles(g0.filledRects, SMALL_TILE_W, SMALL_TILE_H, SMALL_TOL).filter(
      (t) => findPhotoRect(g0.imageRects, t) !== null
    );
    return t0.length > 0 ? t0[0].y0 : 999;
  })();
  return { students, errors, parser: firstTileY0 < 95 ? "small-no-header" : "small" };
}

async function parseLarge(doc, pageGeoms, onProgress) {
  const students = [];
  const errors = [];
  let globalIndex = 0;

  for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex++) {
    const page = await doc.getPage(pageIndex + 1);
    const { imageRects } = pageGeoms[pageIndex];
    const sortedImgs = imageRects
      .filter((r) => isPortraitPhotoRect(r, 40, 50))
      .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const pageLines = await extractPageTextLines(page, null);
    const nameLines = filterLargeNameLines(pageLines);

    const pending = [];
    for (const imgRect of sortedImgs) {
      try {
        const candidates = [];
        for (const item of nameLines) {
          const bbox = item.bbox;
          if (bbox.y0 < imgRect.y1 - 2.0) continue;
          if (bbox.y0 - imgRect.y1 > LARGE_NAME_MAX_GAP) continue;
          const cx = (bbox.x0 + bbox.x1) / 2.0;
          if (cx < imgRect.x0 - LARGE_NAME_X_PAD || cx > imgRect.x1 + LARGE_NAME_X_PAD) {
            continue;
          }
          candidates.push(item);
        }

        let nameLine = "";
        if (candidates.length > 0) {
          candidates.sort((a, b) => a.bbox.y0 - b.bbox.y0);
          nameLine = candidates[0].text;
        } else {
          const below = nameLines.filter((item) => item.bbox.y0 >= imgRect.y1 - 2.0);
          if (below.length === 0) {
            throw new Error("No name line found for image");
          }
          below.sort((a, b) => a.bbox.y0 - b.bbox.y0);
          nameLine = below[0].text;
        }

        const [first_name, last_name] = parseLargeNameLine(nameLine);
        const student_id = `LARGE-${String(globalIndex + 1).padStart(3, "0")}`;
        globalIndex += 1;

        pending.push({
          rec: {
            student_id,
            first_name,
            last_name,
            class_code: "",
            photo_file: `${safeName(student_id)}_${safeName(first_name)}_${safeName(last_name)}.png`,
            page_index: pageIndex,
          },
          photoRect: imgRect,
        });
      } catch (e) {
        errors.push({
          page_index: pageIndex,
          error: e?.message || String(e),
        });
      }
    }

    if (pending.length > 0) {
      if (onProgress) onProgress(`Cropping photos on page ${pageIndex + 1} of ${doc.numPages}…`);
      const blobs = await cropPhotosFromPage(
        page,
        pending.map((p) => p.photoRect)
      );
      for (let i = 0; i < pending.length; i++) {
        students.push({ ...pending[i].rec, photoBlob: blobs[i] });
      }
    }
  }

  return { students, errors, parser: "large" };
}

/**
 * Parse a Kamar classlist PDF completely in the browser.
 * Auto-detects format in order: Medium -> Small -> Large.
 * @param {ArrayBuffer} arrayBuffer
 * @param {(msg: string) => void} [onProgress]
 */
async function parseIdCards(doc, pageGeoms, onProgress) {
  const students = [];
  const errors = [];
  let globalIndex = 0;

  for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex++) {
    const page = await doc.getPage(pageIndex + 1);
    const { filledRects, imageRects } = pageGeoms[pageIndex];
    const headers = getAllTiles(
      filledRects,
      ID_CARD_HEADER_W,
      ID_CARD_HEADER_H,
      ID_CARD_HEADER_TOL
    );

    const pending = [];
    for (let cardIndex = 0; cardIndex < headers.length; cardIndex++) {
      const header = headers[cardIndex];
      try {
        const photoRect = findIdCardPortrait(imageRects, header);
        if (!photoRect) {
          throw new Error("No student portrait photo found in ID card");
        }

        const cardBody = {
          x0: header.x0 - 4,
          y0: header.y1 - 1,
          x1: header.x1 + 4,
          y1: header.y0 + ID_CARD_HEIGHT,
        };
        const lines = await extractPageTextLines(page, cardBody);
        lines.sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);

        // Full name sits directly below the school header bar and above the portrait/fields, with no ':'
        const nameCandidates = lines.filter(
          (ln) =>
            ln.bbox.y0 >= header.y1 - 1 &&
            ln.bbox.y0 < photoRect.y0 + 6 &&
            !ln.text.includes(":")
        );
        const nameLine = (
          nameCandidates[0]?.text ||
          lines.find((ln) => !ln.text.includes(":"))?.text ||
          ""
        ).trim();
        if (!nameLine) {
          throw new Error("Missing student name in ID card");
        }

        const words = nameLine.split(/\s+/).filter(Boolean);
        let first_name = nameLine;
        let last_name = "";
        if (words.length >= 2) {
          first_name = words.slice(0, -1).join(" ");
          last_name = words[words.length - 1];
        }

        let student_id = "";
        let class_code = "";
        for (const ln of lines) {
          const mId = ln.text.match(/^\s*id\s*:\s*(.+)$/i);
          if (mId && !student_id) {
            student_id = mId[1].trim();
            continue;
          }
          const mCls = ln.text.match(/^\s*(?:tutor|form|class|group)\s*:\s*(.+)$/i);
          if (mCls && !class_code) {
            class_code = mCls[1].trim();
          }
        }

        if (!student_id) {
          student_id = `IDCARD-${String(globalIndex + 1).padStart(3, "0")}`;
        }
        globalIndex += 1;

        pending.push({
          rec: {
            student_id,
            first_name,
            last_name,
            class_code,
            photo_file: `${safeName(student_id)}_${safeName(first_name)}_${safeName(last_name)}.png`,
            page_index: pageIndex,
            tile_index: cardIndex,
          },
          photoRect,
        });
      } catch (e) {
        errors.push({
          page_index: pageIndex,
          tile_index: cardIndex,
          error: e?.message || String(e),
        });
      }
    }

    if (pending.length > 0) {
      if (onProgress) onProgress(`Cropping ID card photos on page ${pageIndex + 1} of ${doc.numPages}…`);
      const blobs = await cropPhotosFromPage(
        page,
        pending.map((p) => p.photoRect)
      );
      for (let i = 0; i < pending.length; i++) {
        students.push({ ...pending[i].rec, photoBlob: blobs[i] });
      }
    }
  }

  return { students, errors, parser: "id-cards" };
}

export async function parseClassPdf(arrayBuffer, onProgress) {
  if (onProgress) onProgress("Reading PDF pages locally…");
  const doc = await openPdfDoc(arrayBuffer.slice(0));
  try {
    if (doc.numPages === 0) {
      throw new Error("PDF has no pages");
    }

    const page1 = await doc.getPage(1);
    const headerFooterLines = await extractHeaderFooterLines(page1);
    const info = extractClassInfoFromLines(headerFooterLines);
    const suggestion = formatClassSuggestion(info);

    // Pre-extract geometry for all pages once
    const pageGeoms = [];
    for (let i = 0; i < doc.numPages; i++) {
      const page = await doc.getPage(i + 1);
      pageGeoms.push(await extractPageGeometry(page));
    }

    // Auto-detect: ID Cards -> Medium -> Small / Small (No Header) -> Large
    const hasIdCards = pageGeoms.some((g) =>
      getAllTiles(
        g.filledRects,
        ID_CARD_HEADER_W,
        ID_CARD_HEADER_H,
        ID_CARD_HEADER_TOL
      ).some((h) => findIdCardPortrait(g.imageRects, h) !== null)
    );
    if (hasIdCards) {
      const res = await parseIdCards(doc, pageGeoms, onProgress);
      if (res.students.length > 0) {
        return { ...res, info, suggestion };
      }
    }

    const hasMediumTiles = pageGeoms.some(
      (g) => getAllTiles(g.filledRects, MEDIUM_TILE_W, MEDIUM_TILE_H, MEDIUM_TOL).length > 0
    );
    if (hasMediumTiles) {
      const res = await parseMedium(doc, pageGeoms, onProgress);
      if (res.students.length > 0) {
        return { ...res, info, suggestion };
      }
    }

    const hasSmallTiles = pageGeoms.some(
      (g) =>
        getAllTiles(g.filledRects, SMALL_TILE_W, SMALL_TILE_H, SMALL_TOL).some(
          (t) => findPhotoRect(g.imageRects, t) !== null
        )
    );
    if (hasSmallTiles) {
      const res = await parseSmall(doc, pageGeoms, onProgress);
      if (res.students.length > 0) {
        return { ...res, info, suggestion };
      }
    }

    const res = await parseLarge(doc, pageGeoms, onProgress);
    if (res.students.length > 0) {
      return { ...res, info, suggestion };
    }

    throw new Error(
      "Could not detect any student photos and names. Supported KAMAR photo PDFs: ID Cards, Photos (Small, No Header), Photos (Small), Photos (Medium), and Photos (Large)."
    );
  } finally {
    await doc.destroy();
  }
}
