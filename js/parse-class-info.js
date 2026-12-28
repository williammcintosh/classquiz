// Pure client-side port of parse_class_info.py + KAMAR Web header support
// Extracts class_name, teacher_code, and year from page 1 of a KAMAR classlist PDF.

/**
 * @param {Array<{ bbox: { x0: number, y0: number, x1: number, y1: number }, text: string }>} lines
 * @returns {{ class_name: string, teacher_code: string, year: string }}
 */
export function extractClassInfoFromLines(lines) {
  let class_name = "";
  let teacher_code = "";
  let year = "";

  // 1) Classic KAMAR header: "12SOC Class List for NZP"
  const classicHeader = lines.find((item) =>
    item.text.toLowerCase().includes("class list for")
  );
  if (classicHeader) {
    const headerLine = classicHeader.text;
    const mClass = headerLine.match(/^\s*([A-Z0-9]+)\b/);
    if (mClass) {
      class_name = mClass[1];
    }
    const mTeacher = headerLine.match(/class\s+list\s+for\s+([A-Z]{2,6})\b/i);
    if (mTeacher) {
      teacher_code = mTeacher[1];
    }
  } else {
    // 2) KAMAR Web header in top band (y0 < 75): e.g. "Photolist for 2026 T12 12MAT"
    //    or "Classlist for 2026 ..."
    const webHeader = lines.find(
      (item) =>
        item.bbox &&
        item.bbox.y0 < 75 &&
        /^\s*[A-Za-z]+(?:\s+[A-Za-z]+)?\s+for\s+.+/i.test(item.text)
    );
    if (webHeader) {
      const m = webHeader.text.match(
        /^\s*[A-Za-z]+(?:\s+[A-Za-z]+)?\s+for\s+(.+)$/i
      );
      if (m) {
        let rest = m[1].trim();
        const mYr = rest.match(/\b(20\d{2})\b/);
        if (mYr) {
          year = mYr[1];
          rest = rest.replace(mYr[0], "").replace(/\s+/g, " ").trim();
        }
        // Take the remaining tokens as a clean class label (e.g. "T12-12MAT" or "12MAT")
        const tokens = rest.split(/\s+/).filter(Boolean);
        if (tokens.length > 0) {
          class_name = tokens.join("-");
        }
      }
    }
  }

  // Bottom line often includes date and teacher code in parentheses, e.g. "28 Dec 2026 09:30 am (WMM)"
  if (lines.length > 0) {
    let bottomItem = lines[0];
    for (const item of lines) {
      if (item.bbox.y0 > bottomItem.bbox.y0) {
        bottomItem = item;
      }
    }
    const bottomLine = bottomItem.text;
    const mTeacherParen = bottomLine.match(/\(([A-Z]{2,6})\)/);
    if (mTeacherParen && !teacher_code) {
      teacher_code = mTeacherParen[1];
    }
    const mYear = bottomLine.match(/\b(20\d{2})\b/);
    if (mYear && !year) {
      year = mYear[1];
    }
  }

  // Fallback: scan all lines for a year if not found.
  if (!year) {
    for (const item of lines) {
      const mYear = item.text.match(/\b(20\d{2})\b/);
      if (mYear) {
        year = mYear[1];
        break;
      }
    }
  }

  return { class_name, teacher_code, year };
}

/**
 * Format suggested class name (matches bridge.py suggestName).
 * @param {{ class_name: string, teacher_code: string, year: string }} parts
 * @returns {string}
 */
export function formatClassSuggestion(parts) {
  if (!parts?.class_name) return "";
  return [parts?.class_name, parts?.teacher_code, parts?.year]
    .filter(Boolean)
    .join("-")
    .trim();
}
