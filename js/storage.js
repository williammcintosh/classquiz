// Local storage manager for ClassQuiz.
// Default mode: 100% memory-only (closing the tab wipes everything).
// Optional opt-in: IndexedDB ("Remember classes on this device"), storing ONLY
// extracted class metadata, student names/IDs, cropped photo Blobs, mastery progress,
// local confusion pairs, personal-best blitz score, and private memory hooks — NEVER raw PDFs.

const DB_NAME = "classquiz-local-v1";
const DB_VERSION = 1;
const STORE_CLASSES = "classes";
const PREF_REMEMBER_KEY = "classquiz_remember_device";
const PREF_SETTINGS_KEY = "classquiz_settings";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CLASSES)) {
        db.createObjectStore(STORE_CLASSES, { keyPath: "class_id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

async function idbGetAll() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CLASSES, "readonly");
    const req = tx.objectStore(STORE_CLASSES).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbPut(record) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CLASSES, "readwrite");
    tx.objectStore(STORE_CLASSES).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function idbDelete(classId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CLASSES, "readwrite");
    tx.objectStore(STORE_CLASSES).delete(classId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function idbClearAll() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CLASSES, "readwrite");
    tx.objectStore(STORE_CLASSES).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

function cloneConfusions(obj) {
  const out = {};
  if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === "object") {
        out[k] = { ...v };
      }
    }
  }
  return out;
}

export class ClassStore {
  constructor() {
    this.classes = new Map();
    this.objectUrls = new Map(); // class_id -> string[]
    this.rememberOnDevice = this._readRememberPref();
  }

  _readRememberPref() {
    try {
      return localStorage.getItem(PREF_REMEMBER_KEY) === "1";
    } catch {
      return false;
    }
  }

  _writeRememberPref(enabled) {
    try {
      if (enabled) {
        localStorage.setItem(PREF_REMEMBER_KEY, "1");
      } else {
        localStorage.removeItem(PREF_REMEMBER_KEY);
      }
    } catch {
      // ignore storage quota / private mode
    }
  }

  loadSettings() {
    try {
      const raw = localStorage.getItem(PREF_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          namesPerPhoto: clampCount(parsed.namesPerPhoto),
          photosPerName: clampCount(parsed.photosPerName),
          firstNameOnly: !!parsed.firstNameOnly,
        };
      }
    } catch {
      // ignore
    }
    return { namesPerPhoto: 4, photosPerName: 4, firstNameOnly: false };
  }

  saveSettings(settings) {
    try {
      localStorage.setItem(
        PREF_SETTINGS_KEY,
        JSON.stringify({
          namesPerPhoto: clampCount(settings.namesPerPhoto),
          photosPerName: clampCount(settings.photosPerName),
          firstNameOnly: !!settings.firstNameOnly,
        })
      );
    } catch {
      // ignore
    }
  }

  _attachObjectUrls(classRec) {
    this._revokeClassUrls(classRec.class_id);
    const urls = [];
    const students = classRec.students.map((s) => {
      const url = s.photoBlob ? URL.createObjectURL(s.photoBlob) : "";
      if (url) urls.push(url);
      return { ...s, photoUrl: url };
    });
    this.objectUrls.set(classRec.class_id, urls);
    return {
      ...classRec,
      mastery: classRec.mastery && typeof classRec.mastery === "object" ? { ...classRec.mastery } : {},
      confusions: cloneConfusions(classRec.confusions),
      notes: classRec.notes && typeof classRec.notes === "object" ? { ...classRec.notes } : {},
      blitz_best: Number.isFinite(Number(classRec.blitz_best)) ? Number(classRec.blitz_best) : 0,
      students,
    };
  }

  _revokeClassUrls(classId) {
    const urls = this.objectUrls.get(classId);
    if (urls) {
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
      this.objectUrls.delete(classId);
    }
  }

  revokeAllUrls() {
    for (const classId of Array.from(this.objectUrls.keys())) {
      this._revokeClassUrls(classId);
    }
  }

  _stripUrlsForIdb(classRec) {
    // Store ONLY metadata + extracted student records + cropped photo Blobs + local progress/notes (NEVER raw PDF)
    return {
      class_id: classRec.class_id,
      class_name: classRec.class_name,
      parser: classRec.parser,
      created_at: classRec.created_at,
      best_accuracy: classRec.best_accuracy ?? null,
      blitz_best: Number.isFinite(Number(classRec.blitz_best)) ? Number(classRec.blitz_best) : 0,
      wrong_ids: Array.isArray(classRec.wrong_ids) ? classRec.wrong_ids : [],
      errors: Array.isArray(classRec.errors) ? classRec.errors : [],
      mastery: classRec.mastery && typeof classRec.mastery === "object" ? classRec.mastery : {},
      confusions: cloneConfusions(classRec.confusions),
      notes: classRec.notes && typeof classRec.notes === "object" ? classRec.notes : {},
      students: classRec.students.map((s) => ({
        student_id: s.student_id,
        first_name: s.first_name,
        last_name: s.last_name,
        class_code: s.class_code || "",
        page_index: s.page_index ?? 0,
        photoBlob: s.photoBlob,
      })),
    };
  }

  async init() {
    if (!this.rememberOnDevice) return;
    try {
      const saved = await idbGetAll();
      for (const rec of saved) {
        const hydrated = this._attachObjectUrls(rec);
        this.classes.set(hydrated.class_id, hydrated);
      }
    } catch {
      // IndexedDB unavailable; stay in memory-only mode
      this.rememberOnDevice = false;
    }
  }

  listClasses() {
    return Array.from(this.classes.values()).sort((a, b) =>
      (b.created_at || "").localeCompare(a.created_at || "")
    );
  }

  getClass(classId) {
    return this.classes.get(classId) || null;
  }

  async saveClass(classRec) {
    const existing = this.classes.get(classRec.class_id);
    const merged = {
      ...classRec,
      mastery: classRec.mastery ?? existing?.mastery ?? {},
      confusions: classRec.confusions ?? existing?.confusions ?? {},
      notes: classRec.notes ?? existing?.notes ?? {},
      blitz_best: classRec.blitz_best ?? existing?.blitz_best ?? 0,
    };
    const hydrated = this._attachObjectUrls(merged);
    this.classes.set(hydrated.class_id, hydrated);
    if (this.rememberOnDevice) {
      await idbPut(this._stripUrlsForIdb(hydrated));
    }
    return hydrated;
  }

  async renameClass(classId, newName) {
    const rec = this.classes.get(classId);
    if (!rec) return null;
    rec.class_name = newName;
    if (this.rememberOnDevice) {
      await idbPut(this._stripUrlsForIdb(rec));
    }
    return rec;
  }

  async updateResults(classId, accuracy, wrongIds, confusions = null) {
    const rec = this.classes.get(classId);
    if (!rec) return null;
    rec.wrong_ids = Array.isArray(wrongIds) ? wrongIds : [];
    if (accuracy != null && (rec.best_accuracy == null || accuracy > rec.best_accuracy)) {
      rec.best_accuracy = accuracy;
    }
    if (confusions && typeof confusions === "object") {
      rec.confusions = cloneConfusions(confusions);
    }
    if (this.rememberOnDevice) {
      await idbPut(this._stripUrlsForIdb(rec));
    }
    return rec;
  }

  async updateMastery(classId, mastery, confusions = null) {
    const rec = this.classes.get(classId);
    if (!rec) return null;
    rec.mastery = mastery && typeof mastery === "object" ? { ...mastery } : {};
    if (confusions && typeof confusions === "object") {
      rec.confusions = cloneConfusions(confusions);
    }
    if (this.rememberOnDevice) {
      await idbPut(this._stripUrlsForIdb(rec));
    }
    return rec;
  }

  async resetMastery(classId) {
    const rec = this.classes.get(classId);
    if (!rec) return null;
    rec.mastery = {};
    if (this.rememberOnDevice) {
      await idbPut(this._stripUrlsForIdb(rec));
    }
    return rec;
  }

  async updateConfusions(classId, confusions) {
    const rec = this.classes.get(classId);
    if (!rec) return null;
    rec.confusions = cloneConfusions(confusions);
    if (this.rememberOnDevice) {
      await idbPut(this._stripUrlsForIdb(rec));
    }
    return rec;
  }

  async updateBlitzBest(classId, score) {
    const rec = this.classes.get(classId);
    if (!rec) return { record: null, isNewBest: false };
    const prev = Number(rec.blitz_best || 0);
    const isNewBest = score > prev && score > 0;
    if (isNewBest) {
      rec.blitz_best = score;
      if (this.rememberOnDevice) {
        await idbPut(this._stripUrlsForIdb(rec));
      }
    }
    return { record: rec, isNewBest };
  }

  async updateStudentNote(classId, studentId, noteText) {
    const rec = this.classes.get(classId);
    if (!rec) return null;
    if (!rec.notes || typeof rec.notes !== "object") rec.notes = {};
    const cleaned = String(noteText || "").trim().slice(0, 120);
    if (cleaned) {
      rec.notes[studentId] = cleaned;
    } else {
      delete rec.notes[studentId];
    }
    if (this.rememberOnDevice) {
      await idbPut(this._stripUrlsForIdb(rec));
    }
    return rec;
  }

  async deleteClass(classId) {
    this._revokeClassUrls(classId);
    this.classes.delete(classId);
    if (this.rememberOnDevice) {
      try {
        await idbDelete(classId);
      } catch {
        // ignore
      }
    }
  }

  async setRememberOnDevice(enabled) {
    this.rememberOnDevice = !!enabled;
    this._writeRememberPref(this.rememberOnDevice);
    if (this.rememberOnDevice) {
      for (const rec of this.classes.values()) {
        await idbPut(this._stripUrlsForIdb(rec));
      }
    } else {
      try {
        await idbClearAll();
      } catch {
        // ignore
      }
    }
  }

  async clearAllSaved() {
    this.revokeAllUrls();
    this.classes.clear();
    try {
      await idbClearAll();
    } catch {
      // ignore
    }
  }
}

function clampCount(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 4;
  return Math.max(2, Math.min(8, Math.round(n)));
}
