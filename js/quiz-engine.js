// Pure quiz logic for ClassQuiz:
// - Name formatting & duplicate first-name disambiguation
// - Macron- & typo-forgiving fuzzy name matching
// - Smart distractor selection (shared initials, similar length, confusion history)
// - Confusion pair extraction & clearing for Lookalike Showdown
// - Balanced classroom wave builder for Find in the Room
// - Adaptive Duolingo-style Learn Mode wave engine (Stages 0 -> 1 -> 2 -> 3)

export const WAVE_SIZE = 6;
export const MASTERED_STAGE = 3;

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function fullName(s) {
  return `${s.first_name || ""} ${s.last_name || ""}`.trim();
}

export function normalizeName(str) {
  return String(str || "")
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function buildDisplayNames(students, firstNameOnly) {
  const map = new Map();
  if (!firstNameOnly) {
    for (const s of students) {
      map.set(s.student_id, fullName(s));
    }
    return map;
  }

  // Count normalized first names to detect duplicates
  const firstCounts = new Map();
  for (const s of students) {
    const key = normalizeName(s.first_name || fullName(s));
    firstCounts.set(key, (firstCounts.get(key) || 0) + 1);
  }

  // Count first + last initial to handle double collisions
  const initialCounts = new Map();
  for (const s of students) {
    const fk = normalizeName(s.first_name || fullName(s));
    if ((firstCounts.get(fk) || 0) > 1) {
      const li = normalizeName((s.last_name || "").slice(0, 1));
      const ik = `${fk}|${li}`;
      initialCounts.set(ik, (initialCounts.get(ik) || 0) + 1);
    }
  }

  for (const s of students) {
    const first = (s.first_name || "").trim();
    const last = (s.last_name || "").trim();
    if (!first) {
      map.set(s.student_id, fullName(s));
      continue;
    }
    const fk = normalizeName(first);
    if ((firstCounts.get(fk) || 0) <= 1 || !last) {
      map.set(s.student_id, first);
    } else {
      const li = normalizeName(last.slice(0, 1));
      const ik = `${fk}|${li}`;
      if ((initialCounts.get(ik) || 0) <= 1) {
        map.set(s.student_id, `${first} ${last.charAt(0).toUpperCase()}.`);
      } else {
        map.set(s.student_id, fullName(s));
      }
    }
  }

  return map;
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

export function matchTypedName(rawInput, student, firstNameOnly, displayNames) {
  const cleaned = String(rawInput || "").trim().replace(/\s+/g, " ");
  const expected = firstNameOnly
    ? (student.first_name || "").trim() || fullName(student)
    : fullName(student);

  if (!cleaned) {
    return { matched: false, exact: false, reason: "empty", expected };
  }

  const variants = [expected];
  const display = displayNames?.get(student.student_id);
  if (display && !variants.includes(display)) variants.push(display);
  const full = fullName(student);
  if (firstNameOnly && full && !variants.includes(full)) variants.push(full);

  const lowerInput = cleaned.toLowerCase();
  const normInput = normalizeName(cleaned);

  // 1. Exact case-insensitive match
  for (const v of variants) {
    if (lowerInput === v.trim().toLowerCase()) {
      return { matched: true, exact: true, reason: "exact", expected };
    }
  }

  // 2. Macron / diacritic-forgiving match
  for (const v of variants) {
    if (normInput === normalizeName(v)) {
      return { matched: true, exact: false, reason: "macron", expected };
    }
  }

  // 3. 1-edit Levenshtein typo forgiveness for targets with length >= 5
  for (const v of variants) {
    const normTarget = normalizeName(v);
    if (normTarget.length >= 5 && normInput.length >= 4) {
      if (levenshtein(normInput, normTarget) === 1) {
        return { matched: true, exact: false, reason: "typo", expected };
      }
    }
  }

  return { matched: false, exact: false, reason: "wrong", expected };
}

export function recordConfusion(confusions, targetId, pickedId) {
  if (!confusions || !targetId || !pickedId || targetId === pickedId) return;
  if (!confusions[targetId]) confusions[targetId] = {};
  confusions[targetId][pickedId] = (confusions[targetId][pickedId] || 0) + 1;
}

export function getConfusionPairs(students, confusions = {}) {
  const byId = new Map(students.map((s) => [s.student_id, s]));
  const pairMap = new Map();

  for (const [idA, targets] of Object.entries(confusions || {})) {
    if (!targets || typeof targets !== "object" || !byId.has(idA)) continue;
    for (const [idB, rawCount] of Object.entries(targets)) {
      const count = Number(rawCount || 0);
      if (count <= 0 || idA === idB || !byId.has(idB)) continue;
      const [lo, hi] = idA < idB ? [idA, idB] : [idB, idA];
      const key = `${lo}::${hi}`;
      const existing = pairMap.get(key);
      if (existing) {
        existing.count += count;
      } else {
        pairMap.set(key, {
          key,
          a: byId.get(lo),
          b: byId.get(hi),
          count,
        });
      }
    }
  }

  return Array.from(pairMap.values()).sort((x, y) => y.count - x.count);
}

export function clearConfusionPair(confusions, idA, idB) {
  if (!confusions || !idA || !idB) return;
  if (confusions[idA]) {
    delete confusions[idA][idB];
    if (Object.keys(confusions[idA]).length === 0) delete confusions[idA];
  }
  if (confusions[idB]) {
    delete confusions[idB][idA];
    if (Object.keys(confusions[idB]).length === 0) delete confusions[idB];
  }
}

export function buildRoomWaves(students) {
  const pool = shuffle(students);
  const n = pool.length;
  if (n <= 16) return [pool];
  // Split evenly into rooms of 12-16
  const roomCount = Math.ceil(n / 12);
  const perRoom = Math.ceil(n / roomCount);
  const rooms = [];
  for (let i = 0; i < n; i += perRoom) {
    rooms.push(pool.slice(i, i + perRoom));
  }
  return rooms;
}

export function buildShowdownQueue(pairs, promptsPerPair = 6) {
  const queue = [];
  for (const pair of pairs) {
    const targets = [];
    const half = Math.floor(promptsPerPair / 2);
    for (let i = 0; i < half; i++) {
      targets.push(pair.a, pair.b);
    }
    if (targets.length < promptsPerPair) {
      targets.push(Math.random() < 0.5 ? pair.a : pair.b);
    }
    const ordered = shuffle(targets);
    for (const target of ordered) {
      const swap = Math.random() < 0.5;
      queue.push({
        pairKey: pair.key,
        a: pair.a,
        b: pair.b,
        left: swap ? pair.a : pair.b,
        right: swap ? pair.b : pair.a,
        target,
      });
    }
  }
  return queue;
}

export function pickSmartDistractors(target, allStudents, desiredTotal, confusions = {}) {
  const pool = allStudents.filter((s) => s.student_id !== target.student_id);
  const wrongCount = Math.min(Math.max(1, desiredTotal - 1), pool.length);
  if (wrongCount === 0) return [target];

  const tFirst = normalizeName(target.first_name || "");
  const tLast = normalizeName(target.last_name || "");
  const tFirstChar = tFirst.charAt(0);
  const tLastChar = tLast.charAt(0);

  const scored = pool.map((cand) => {
    const cFirst = normalizeName(cand.first_name || "");
    const cLast = normalizeName(cand.last_name || "");
    let score = Math.random() * 14;

    const c1 = confusions?.[target.student_id]?.[cand.student_id] || 0;
    const c2 = confusions?.[cand.student_id]?.[target.student_id] || 0;
    if (c1 + c2 > 0) {
      score += 45 + Math.min(30, (c1 + c2) * 12);
    }

    if (tFirstChar && cFirst.charAt(0) === tFirstChar) {
      score += 18;
    }
    if (tLastChar && cLast.charAt(0) === tLastChar) {
      score += 9;
    }
    if (Math.abs(cFirst.length - tFirst.length) <= 2) {
      score += 5;
    }

    return { cand, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const chosen = scored.slice(0, wrongCount).map((x) => x.cand);
  return shuffle([target, ...chosen]);
}

export function countMastered(students, mastery = {}) {
  let count = 0;
  for (const s of students) {
    if ((mastery[s.student_id] || 0) >= MASTERED_STAGE) count += 1;
  }
  return count;
}

/**
 * Adaptive Duolingo-style Learn Mode engine.
 * Teaches in waves of up to 6 students:
 *   Stage 0 -> 1: Multiple choice (alternating Photo->Name / Name->Photo)
 *   Stage 1 -> 2: Match Pairs board (up to 5 Stage-1 students in wave)
 *                 or reverse MC if only 1 student is at Stage 1
 *   Stage 2 -> 3: Type the Name recall (Mastered!)
 */
export class LearnSession {
  constructor(students, initialMastery = {}, initialConfusions = {}) {
    this.students = students.slice();
    this.byId = new Map(this.students.map((s) => [s.student_id, s]));
    this.mastery = {};
    for (const s of this.students) {
      const val = Number(initialMastery?.[s.student_id] || 0);
      this.mastery[s.student_id] = Math.max(0, Math.min(MASTERED_STAGE, Math.round(val)));
    }
    this.confusions = {};
    if (initialConfusions && typeof initialConfusions === "object") {
      for (const [k, v] of Object.entries(initialConfusions)) {
        if (v && typeof v === "object") {
          this.confusions[k] = { ...v };
        }
      }
    }

    this.waveNumber = 0;
    this.waveIds = [];
    this.recentIds = [];
    this.mcFlip = 0;

    this.stepsCompleted = 0;
    this.correctSteps = 0;
    this.waveCorrect = 0;
    this.waveTotal = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.missedIds = new Set();

    this._initNextWave();
  }

  getStage(studentId) {
    return this.mastery[studentId] || 0;
  }

  setStage(studentId, stage) {
    this.mastery[studentId] = Math.max(0, Math.min(MASTERED_STAGE, stage));
  }

  getMasteredCount() {
    return countMastered(this.students, this.mastery);
  }

  getTotalCount() {
    return this.students.length;
  }

  getRemainingStepsInWave() {
    let rem = 0;
    for (const id of this.waveIds) {
      rem += Math.max(0, MASTERED_STAGE - this.getStage(id));
    }
    return rem;
  }

  getWaveProgress() {
    const total = this.waveIds.length * MASTERED_STAGE;
    if (total === 0) return { done: 1, total: 1 };
    let done = 0;
    for (const id of this.waveIds) {
      done += Math.min(MASTERED_STAGE, this.getStage(id));
    }
    return { done, total };
  }

  isAllMastered() {
    return this.getMasteredCount() >= this.students.length;
  }

  isWaveComplete() {
    return this.waveIds.every((id) => this.getStage(id) >= MASTERED_STAGE);
  }

  _initNextWave() {
    const unmastered = this.students.filter((s) => this.getStage(s.student_id) < MASTERED_STAGE);
    if (unmastered.length === 0) {
      this.waveIds = [];
      return false;
    }
    const inProgress = shuffle(unmastered.filter((s) => this.getStage(s.student_id) > 0));
    const fresh = shuffle(unmastered.filter((s) => this.getStage(s.student_id) === 0));
    const chosen = [...inProgress, ...fresh].slice(0, WAVE_SIZE);
    this.waveIds = chosen.map((s) => s.student_id);
    this.waveNumber += 1;
    this.waveCorrect = 0;
    this.waveTotal = 0;
    this.recentIds = [];
    return true;
  }

  advanceWave() {
    return this._initNextWave();
  }

  _pickFrom(ids) {
    if (ids.length === 1) return ids[0];
    const nonRecent = ids.filter((id) => !this.recentIds.includes(id));
    const pool = nonRecent.length > 0 ? nonRecent : ids;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  _markRecent(id) {
    this.recentIds.push(id);
    if (this.recentIds.length > 2) this.recentIds.shift();
  }

  nextStep() {
    if (this.isWaveComplete()) {
      if (this.isAllMastered()) {
        return { type: "all_done" };
      }
      return {
        type: "wave_complete",
        waveNumber: this.waveNumber,
        masteredCount: this.getMasteredCount(),
        totalCount: this.getTotalCount(),
        waveCorrect: this.waveCorrect,
        waveTotal: this.waveTotal,
      };
    }

    const stage0 = this.waveIds.filter((id) => this.getStage(id) === 0);
    const stage1 = this.waveIds.filter((id) => this.getStage(id) === 1);
    const stage2 = this.waveIds.filter((id) => this.getStage(id) === 2);

    if (stage0.length > 0) {
      const id = this._pickFrom(stage0);
      this._markRecent(id);
      const direction = this.mcFlip % 2 === 0 ? "photo_to_name" : "name_to_photo";
      this.mcFlip += 1;
      return {
        type: "mc",
        direction,
        stageLabel: "Stage 1 · Recognise",
        student: this.byId.get(id),
      };
    }

    if (stage1.length >= 2) {
      const batchIds = shuffle(stage1).slice(0, Math.min(5, stage1.length));
      return {
        type: "match",
        stageLabel: "Stage 2 · Match Pairs",
        students: batchIds.map((id) => this.byId.get(id)),
      };
    }
    if (stage1.length === 1) {
      const id = stage1[0];
      this._markRecent(id);
      const direction = this.mcFlip % 2 === 0 ? "name_to_photo" : "photo_to_name";
      this.mcFlip += 1;
      return {
        type: "mc",
        direction,
        stageLabel: "Stage 2 · Reinforce",
        student: this.byId.get(id),
      };
    }

    const id = this._pickFrom(stage2);
    this._markRecent(id);
    return {
      type: "type",
      stageLabel: "Stage 3 · Type the Name",
      student: this.byId.get(id),
    };
  }

  recordSingleOutcome(studentId, correct, pickedStudentId = null) {
    this.stepsCompleted += 1;
    this.waveTotal += 1;
    const currentStage = this.getStage(studentId);
    if (correct) {
      this.correctSteps += 1;
      this.waveCorrect += 1;
      this.streak += 1;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
      this.setStage(studentId, currentStage + 1);
    } else {
      this.streak = 0;
      this.missedIds.add(studentId);
      if (pickedStudentId) {
        recordConfusion(this.confusions, studentId, pickedStudentId);
      }
      this.setStage(studentId, currentStage);
    }
  }

  recordMatchBoardOutcome(studentIds, mistakeIds) {
    const mistakeSet = new Set(mistakeIds);
    for (const id of studentIds) {
      this.stepsCompleted += 1;
      this.waveTotal += 1;
      if (!mistakeSet.has(id)) {
        this.correctSteps += 1;
        this.waveCorrect += 1;
        this.streak += 1;
        if (this.streak > this.bestStreak) this.bestStreak = this.streak;
        this.setStage(id, this.getStage(id) + 1);
      } else {
        this.streak = 0;
        this.missedIds.add(id);
      }
    }
  }
}
