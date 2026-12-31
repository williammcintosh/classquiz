// ClassQuiz 100% browser-side web app controller.
// Zero uploads, zero AI, zero external requests during PDF processing or gameplay.

import {
  prewarmPdfWorker,
  suggestClassInfo,
  parseClassPdf,
  classIdForName,
} from "./pdf-parser.js";
import { ClassStore } from "./storage.js";
import { sound } from "./sound.js";
import {
  shuffle,
  fullName,
  buildDisplayNames,
  matchTypedName,
  pickSmartDistractors,
  recordConfusion,
  getConfusionPairs,
  clearConfusionPair,
  buildRoomWaves,
  buildShowdownQueue,
  countMastered,
  LearnSession,
} from "./quiz-engine.js";

const MODE = {
  LEARN: "learn",
  FIND_ROOM: "find_room",
  SPEED_BLITZ: "speed_blitz",
  FLASHCARDS: "flashcards",
  SHOWDOWN: "showdown",
  MATCH_PAIRS: "match_pairs",
  TYPE_NAME: "type_name",
  PHOTO_TO_NAME: "photo_to_name",
  NAME_TO_PHOTO: "name_to_photo",
};

const BLITZ_DURATION_MS = 60_000;

const AFFIRMATIONS = [
  "Spot on!",
  "Nailed it.",
  "Too easy.",
  "Locked in.",
  "Sharp!",
  "Choice!",
  "Right on the money.",
  "You know this one.",
];

const store = new ClassStore();
let settings = store.loadSettings();

// Active session state
let activeClassId = null;
let allClassStudents = [];
let displayNames = new Map();
let sessionConfusions = {};
let mode = MODE.PHOTO_TO_NAME;
let isReplayMissed = false;

// Quick-mode state
let quizQueue = [];
let currentIndex = 0;
let correctCount = 0;
let attemptsCount = 0;
let wrongList = [];
let streak = 0;
let bestStreak = 0;
let lock = false;
let feedbackTimer = null;
let pendingFeedbackFn = null;
let feedbackPaused = false;
let noteDialogOpen = false;
let feedbackContinueBtn = null;

// Learn Mode state
let learnSession = null;
let activeLearnStep = null;

// Match Pairs state
let matchRounds = [];
let matchRoundIndex = 0;
let matchBoardStudents = [];
let matchMatchedIds = new Set();
let matchMistakeIds = new Set();
let matchSelectedPhoto = null;
let matchSelectedName = null;
let matchChecking = false;

// Type the Name state
let activeTypeStudent = null;
let typeHintLevel = 0;

// Find in the Room state
let roomWaves = [];
let roomWaveIndex = 0;
let roomFoundIds = new Set();
let roomRemainingTargets = [];
let roomCurrentTarget = null;
let roomTotalFound = 0;
let roomTotalStudents = 0;

// Speed Blitz state
let blitzTimerId = null;
let blitzEndsAt = 0;
let blitzActive = false;
let blitzNewBest = false;

// Swipe Flashcards state
let flashDeck = [];
let flashCurrent = null;
let flashFlipped = false;
let flashClearedCount = 0;
let flashTotalUnique = 0;
let flashPointerStartX = null;
let flashPointerMoved = false;

// Lookalike Showdown state
let showdownQueue = [];
let showdownIndex = 0;
let showdownPairMistakes = new Map();
let showdownClearedPairs = 0;

// Cue bar target student
let cueTargetStudent = null;

// Pending PDF in processView
let pendingPdfBuffer = null;
let pendingPdfFilename = "";

// DOM references
const logoStackEl = document.getElementById("logoStack");
const soundToggleBtn = document.getElementById("soundToggleBtn");
const soundOnIcon = document.getElementById("soundOnIcon");
const soundOffIcon = document.getElementById("soundOffIcon");
const settingsBtn = document.getElementById("settingsBtn");

const homeView = document.getElementById("homeView");
const processView = document.getElementById("processView");
const previewView = document.getElementById("previewView");
const modeView = document.getElementById("modeView");
const quizView = document.getElementById("quizView");
const endView = document.getElementById("endView");

const classListEl = document.getElementById("classList");
const createClassBtn = document.getElementById("createClassBtn");
const tryExampleBtn = document.getElementById("tryExampleBtn");
const homeToastEl = document.getElementById("homeToast");

const rememberToggle = document.getElementById("rememberToggle");
const storageStatusText = document.getElementById("storageStatusText");
const clearSavedBtn = document.getElementById("clearSavedBtn");

const instructionsToggle = document.getElementById("instructionsToggle");
const instructionsDrawer = document.getElementById("instructionsDrawer");
const dropZone = document.getElementById("dropZone");
const pdfInput = document.getElementById("pdfInput");
const fileNameEl = document.getElementById("fileName");
const classNameSection = document.getElementById("classNameSection");
const classNameInput = document.getElementById("classNameInput");
const processBtn = document.getElementById("processBtn");
const processToastEl = document.getElementById("processToast");
const backToHomeFromProcess = document.getElementById("backToHomeFromProcess");

const previewTitleEl = document.getElementById("previewTitle");
const previewRenameBtn = document.getElementById("previewRenameBtn");
const previewMetaEl = document.getElementById("previewMeta");
const previewWarningsEl = document.getElementById("previewWarnings");
const previewGridEl = document.getElementById("previewGrid");
const previewStartBtn = document.getElementById("previewStartBtn");
const previewHomeBtn = document.getElementById("previewHomeBtn");

const modeClassLabelEl = document.getElementById("modeClassLabel");
const modeMasteryTextEl = document.getElementById("modeMasteryText");
const modeMasteryBarEl = document.getElementById("modeMasteryBar");
const resetMasteryBtn = document.getElementById("resetMasteryBtn");
const firstNameOnlyToggle = document.getElementById("firstNameOnlyToggle");
const modeRosterBtn = document.getElementById("modeRosterBtn");
const modeLearnBtn = document.getElementById("modeLearn");
const modeShowdownWrap = document.getElementById("modeShowdownWrap");
const modeShowdownBtn = document.getElementById("modeShowdown");
const modeShowdownBadgeEl = document.getElementById("modeShowdownBadge");
const modeFindRoomBtn = document.getElementById("modeFindRoom");
const modeSpeedBlitzBtn = document.getElementById("modeSpeedBlitz");
const blitzBestBadgeEl = document.getElementById("blitzBestBadge");
const modeFlashcardsBtn = document.getElementById("modeFlashcards");
const modeMatchPairsBtn = document.getElementById("modeMatchPairs");
const modeTypeNameBtn = document.getElementById("modeTypeName");
const modePhotoNameBtn = document.getElementById("modePhotoName");
const modeNamePhotoBtn = document.getElementById("modeNamePhoto");
const backToHomeFromMode = document.getElementById("backToHomeFromMode");

const hudEl = document.getElementById("hud");
const hudProgressPillEl = document.getElementById("hudProgressPill");
const progressEl = document.getElementById("progress");
const streakPillEl = document.getElementById("streakPill");
const streakCountEl = document.getElementById("streakCount");
const blitzTimerPillEl = document.getElementById("blitzTimerPill");
const blitzTimerTextEl = document.getElementById("blitzTimerText");
const hudRightLabelEl = document.getElementById("hudRightLabel");
const correctEl = document.getElementById("correct");

const quizProgressBarEl = document.getElementById("quizProgressBar");
const quizClassNameEl = document.getElementById("quizClassName");
const learnStageBadgeEl = document.getElementById("learnStageBadge");
const photoFrame = document.getElementById("photoFrame");
const photoEl = document.getElementById("photo");
const quizPromptEl = document.getElementById("quizPrompt");
const promptTitleEl = document.getElementById("promptTitle");
const promptSubEl = document.getElementById("promptSub");
const nameTargetEl = document.getElementById("nameTarget");
const answersEl = document.getElementById("answers");
const matchBoardEl = document.getElementById("matchBoard");
const matchPhotosEl = document.getElementById("matchPhotos");
const matchNamesEl = document.getElementById("matchNames");
const typeStageEl = document.getElementById("typeStage");
const typeFormEl = document.getElementById("typeForm");
const typeInputEl = document.getElementById("typeInput");
const typeSubmitBtn = document.getElementById("typeSubmitBtn");
const typeHintBtn = document.getElementById("typeHintBtn");
const typeRevealBtn = document.getElementById("typeRevealBtn");
const typeHintPreviewEl = document.getElementById("typeHintPreview");

const findRoomStageEl = document.getElementById("findRoomStage");
const findRoomPromptEl = document.getElementById("findRoomPrompt");
const findRoomTargetEl = document.getElementById("findRoomTarget");
const findRoomSubEl = document.getElementById("findRoomSub");
const findRoomGridEl = document.getElementById("findRoomGrid");

const flashcardStageEl = document.getElementById("flashcardStage");
const flashcardCardEl = document.getElementById("flashcardCard");
const flashcardFrontEl = document.getElementById("flashcardFront");
const flashcardPhotoEl = document.getElementById("flashcardPhoto");
const flashcardBackEl = document.getElementById("flashcardBack");
const flashcardBackPhotoEl = document.getElementById("flashcardBackPhoto");
const flashcardNameEl = document.getElementById("flashcardName");
const flashcardCueEl = document.getElementById("flashcardCue");
const flashcardNoteBtn = document.getElementById("flashcardNoteBtn");
const flashcardActionsEl = document.getElementById("flashcardActions");
const flashStillBtn = document.getElementById("flashStillBtn");
const flashGotItBtn = document.getElementById("flashGotItBtn");

const showdownStageEl = document.getElementById("showdownStage");
const showdownTargetEl = document.getElementById("showdownTarget");
const showdownSubEl = document.getElementById("showdownSub");
const showdownCardsEl = document.getElementById("showdownCards");

const waveBannerEl = document.getElementById("waveBanner");
const waveTitleEl = document.getElementById("waveTitle");
const waveSubEl = document.getElementById("waveSub");
const waveMasteryBarEl = document.getElementById("waveMasteryBar");
const nextWaveBtn = document.getElementById("nextWaveBtn");
const waveHomeBtn = document.getElementById("waveHomeBtn");

const toastEl = document.getElementById("toast");
const quizCueBarEl = document.getElementById("quizCueBar");
const quizCueTextEl = document.getElementById("quizCueText");
const quizAddNoteBtn = document.getElementById("quizAddNoteBtn");
const quizBackBtn = document.getElementById("quizBackBtn");

const confettiContainer = document.getElementById("confettiContainer");
const endNewBestBadgeEl = document.getElementById("endNewBestBadge");
const endTitleEl = document.getElementById("endTitle");
const endStatsEl = document.getElementById("endStats");
const endListEl = document.getElementById("endList");
const replayMissedBtn = document.getElementById("replayMissedBtn");
const practiceMixupsBtn = document.getElementById("practiceMixupsBtn");
const restartBtn = document.getElementById("restartBtn");
const endModeBtn = document.getElementById("endModeBtn");
const endHomeBtn = document.getElementById("endHomeBtn");

const modalOverlay = document.getElementById("modalOverlay");
const modalTitleEl = document.getElementById("modalTitle");
const modalBodyEl = document.getElementById("modalBody");
const modalCancelBtn = document.getElementById("modalCancelBtn");
const modalConfirmBtn = document.getElementById("modalConfirmBtn");

let modalConfirmHandler = null;

// --- Helpers ---

function formatParserLabel(parser) {
  switch (parser) {
    case "id_cards":
    case "id-cards":
      return "ID Cards";
    case "small_no_header":
    case "small-no-header":
      return "Photos (Small, No Header)";
    case "small":
      return "Photos (Small)";
    case "medium":
      return "Photos (Medium)";
    case "large":
      return "Photos (Large)";
    default:
      return parser || "KAMAR";
  }
}

function displayNameOf(student) {
  return displayNames.get(student.student_id) || fullName(student);
}

function getStudentNote(studentId) {
  const cls = store.getClass(activeClassId);
  return (cls?.notes && cls.notes[studentId]) || "";
}

function randomAffirmation() {
  return AFFIRMATIONS[Math.floor(Math.random() * AFFIRMATIONS.length)];
}

function setToast(el, msg, type = "") {
  el.textContent = msg || "";
  el.className = "toast" + (type ? " " + type : "");
}

function hideCueBar() {
  cueTargetStudent = null;
  quizCueBarEl.classList.add("hidden");
  quizCueTextEl.classList.add("hidden");
  quizCueTextEl.textContent = "";
}

function showCueBar(student, allowAdd = true) {
  if (!student) {
    hideCueBar();
    return;
  }
  cueTargetStudent = student;
  const note = getStudentNote(student.student_id);
  if (note) {
    quizCueTextEl.textContent = `Cue: ${note}`;
    quizCueTextEl.classList.remove("hidden");
    quizAddNoteBtn.textContent = "Edit hook";
  } else {
    quizCueTextEl.textContent = "";
    quizCueTextEl.classList.add("hidden");
    quizAddNoteBtn.textContent = "+ Add memory hook";
  }
  quizAddNoteBtn.classList.toggle("hidden", !allowAdd);
  if (note || allowAdd) {
    quizCueBarEl.classList.remove("hidden");
  } else {
    quizCueBarEl.classList.add("hidden");
  }
}

function updateSoundUi() {
  const muted = sound.muted;
  soundOnIcon.classList.toggle("hidden", muted);
  soundOffIcon.classList.toggle("hidden", !muted);
  soundToggleBtn.classList.toggle("isMuted", muted);
  soundToggleBtn.setAttribute("aria-label", muted ? "Unmute sound effects" : "Mute sound effects");
  soundToggleBtn.title = muted ? "Sound effects muted" : "Sound effects on";
}

function updateStreakUi(currentStreak) {
  if (currentStreak >= 2) {
    streakPillEl.classList.remove("hidden");
    streakCountEl.textContent = String(currentStreak);
    streakPillEl.classList.remove("pop");
    void streakPillEl.offsetWidth;
    streakPillEl.classList.add("pop");
  } else {
    streakPillEl.classList.add("hidden");
    streakCountEl.textContent = "0";
  }
}

function setProgressBar(done, total) {
  const safeTotal = Math.max(1, total);
  const pct = Math.max(0, Math.min(100, Math.round((done / safeTotal) * 100)));
  quizProgressBarEl.max = 100;
  quizProgressBarEl.value = pct;
}

function clearFeedbackTimer() {
  if (feedbackTimer) {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
  }
  pendingFeedbackFn = null;
  feedbackPaused = false;
  noteDialogOpen = false;
  if (feedbackContinueBtn) feedbackContinueBtn.classList.add("hidden");
}

function scheduleFeedback(fn, delay) {
  if (feedbackTimer) clearTimeout(feedbackTimer);
  pendingFeedbackFn = fn;
  if (noteDialogOpen) {
    // The memory-hook dialog opened before this continuation was scheduled
    // (Learn Mode schedules it after an async save). Hold it until the dialog closes.
    feedbackTimer = null;
    feedbackPaused = true;
    return;
  }
  feedbackPaused = false;
  if (feedbackContinueBtn) feedbackContinueBtn.classList.add("hidden");
  feedbackTimer = setTimeout(() => {
    feedbackTimer = null;
    const next = pendingFeedbackFn;
    pendingFeedbackFn = null;
    if (next) next();
  }, delay);
}

function pauseFeedbackForNote() {
  noteDialogOpen = true;
  if (feedbackTimer) {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
  }
  feedbackPaused = !!pendingFeedbackFn;
}

function resumeFeedbackAfterNote() {
  noteDialogOpen = false;
  if (!feedbackPaused || !pendingFeedbackFn) return;
  feedbackPaused = false;
  if (!feedbackContinueBtn) {
    feedbackContinueBtn = document.createElement("button");
    feedbackContinueBtn.type = "button";
    feedbackContinueBtn.id = "feedbackContinueBtn";
    feedbackContinueBtn.className = "primaryBtn smallBtn feedbackContinueBtn";
    feedbackContinueBtn.textContent = "Continue →";
    feedbackContinueBtn.addEventListener("click", () => {
      const next = pendingFeedbackFn;
      clearFeedbackTimer();
      if (next) next();
    });
    quizCueBarEl.appendChild(feedbackContinueBtn);
  }
  feedbackContinueBtn.classList.remove("hidden");
  quizCueBarEl.classList.remove("hidden");
  feedbackContinueBtn.focus();
}

function stopBlitzTimer() {
  if (blitzTimerId) {
    clearInterval(blitzTimerId);
    blitzTimerId = null;
  }
  blitzActive = false;
  blitzTimerPillEl.classList.add("hidden");
  blitzTimerPillEl.classList.remove("urgent");
  quizProgressBarEl.classList.remove("blitzBar", "blitzUrgent");
}

function addWrongUnique(student) {
  if (!student) return;
  if (!wrongList.some((w) => w.student_id === student.student_id)) {
    wrongList.push(student);
  }
}

function playSuccessSound(currentStreak) {
  if (currentStreak > 0 && currentStreak % 5 === 0) {
    sound.playStreak();
  } else {
    sound.playCorrect();
  }
}

function hideQuizSubViews() {
  photoFrame.classList.add("hidden");
  quizPromptEl.classList.add("hidden");
  nameTargetEl.classList.add("hidden");
  answersEl.classList.add("hidden");
  answersEl.classList.remove("photoGrid");
  matchBoardEl.classList.add("hidden");
  typeStageEl.classList.add("hidden");
  findRoomStageEl.classList.add("hidden");
  flashcardStageEl.classList.add("hidden");
  showdownStageEl.classList.add("hidden");
  waveBannerEl.classList.add("hidden");
  learnStageBadgeEl.classList.add("hidden");
  hideCueBar();
}

function hideAllViews() {
  clearFeedbackTimer();
  stopBlitzTimer();
  homeView.classList.add("hidden");
  processView.classList.add("hidden");
  previewView.classList.add("hidden");
  modeView.classList.add("hidden");
  quizView.classList.add("hidden");
  endView.classList.add("hidden");
  clearConfetti();
}

function updateStorageUi() {
  rememberToggle.checked = store.rememberOnDevice;
  const hasClasses = store.listClasses().length > 0;
  if (store.rememberOnDevice) {
    storageStatusText.textContent =
      "Saved in this browser on this device only. Your original PDF is not stored by ClassQuiz.";
    clearSavedBtn.classList.toggle("hidden", !hasClasses);
  } else {
    storageStatusText.textContent =
      "Leave unticked to clear your class when you close or refresh this page.";
    clearSavedBtn.classList.add("hidden");
  }
}

// --- HOME VIEW ---

function showHomeView() {
  hideAllViews();
  homeView.classList.remove("hidden");
  updateStorageUi();
  renderClasses();
}

function renderClasses() {
  const classes = store.listClasses();
  classListEl.textContent = "";

  if (!classes.length) {
    const empty = document.createElement("div");
    empty.className = "emptyClasses";
    empty.textContent =
      'No classes loaded yet. Click "Load Classlist PDF" or "Try Example Class" to get started.';
    classListEl.appendChild(empty);
    return;
  }

  for (const cls of classes) {
    const card = document.createElement("div");
    card.className = "classCard";

    const info = document.createElement("div");
    info.className = "classInfo";

    const nameRow = document.createElement("div");
    nameRow.className = "classNameRow";

    const nameEl = document.createElement("div");
    nameEl.className = "className";
    nameEl.textContent = cls.class_name;
    nameRow.appendChild(nameEl);

    const masteredCount = countMastered(cls.students, cls.mastery);
    if (masteredCount > 0) {
      const mPill = document.createElement("span");
      mPill.className = "pill";
      mPill.textContent = `${masteredCount}/${cls.students.length} mastered`;
      nameRow.appendChild(mPill);
    }

    if (cls.blitz_best > 0) {
      const bPill = document.createElement("span");
      bPill.className = "miniBadge";
      bPill.textContent = `⚡ Blitz Best: ${cls.blitz_best}`;
      nameRow.appendChild(bPill);
    }

    const metaEl = document.createElement("div");
    metaEl.className = "classMeta";
    const parts = [`${cls.students.length} students`];
    if (cls.parser) parts.push(formatParserLabel(cls.parser));
    if (cls.best_accuracy != null) parts.push(`Best ${cls.best_accuracy}%`);
    const noteCount = Object.keys(cls.notes || {}).length;
    if (noteCount > 0) parts.push(`${noteCount} hook${noteCount === 1 ? "" : "s"}`);
    metaEl.textContent = parts.join(" · ");

    info.appendChild(nameRow);
    info.appendChild(metaEl);

    const actions = document.createElement("div");
    actions.className = "classCardActions";

    const playBtn = document.createElement("button");
    playBtn.className = "primaryBtn smallBtn";
    playBtn.type = "button";
    playBtn.textContent = "Practise";
    playBtn.addEventListener("click", () => {
      activeClassId = cls.class_id;
      showModeView();
    });

    const rosterBtn = document.createElement("button");
    rosterBtn.className = "secondaryBtn smallBtn";
    rosterBtn.type = "button";
    rosterBtn.textContent = "Roster";
    rosterBtn.addEventListener("click", () => {
      activeClassId = cls.class_id;
      showPreviewView(cls);
    });

    const renameBtn = document.createElement("button");
    renameBtn.className = "secondaryBtn smallBtn";
    renameBtn.type = "button";
    renameBtn.textContent = "Rename";
    renameBtn.addEventListener("click", () => openRenameModal(cls));

    const delBtn = document.createElement("button");
    delBtn.className = "secondaryBtn smallBtn dangerTextBtn";
    delBtn.type = "button";
    delBtn.textContent = "Remove";
    delBtn.addEventListener("click", () => {
      openConfirmModal({
        title: "Remove class?",
        body: `Remove "${cls.class_name}" from this browser?`,
        confirmText: "Remove",
        danger: true,
        onConfirm: async () => {
          await store.deleteClass(cls.class_id);
          if (activeClassId === cls.class_id) activeClassId = null;
          updateStorageUi();
          renderClasses();
        },
      });
    });

    actions.appendChild(playBtn);
    actions.appendChild(rosterBtn);
    actions.appendChild(renameBtn);
    actions.appendChild(delBtn);

    card.appendChild(info);
    card.appendChild(actions);
    classListEl.appendChild(card);
  }
}

// --- PROCESS PDF VIEW ---

function showProcessView() {
  hideAllViews();
  processView.classList.remove("hidden");
  pendingPdfBuffer = null;
  pendingPdfFilename = "";
  pdfInput.value = "";
  fileNameEl.textContent = "or drag and drop your KAMAR PDF here";
  classNameInput.value = "";
  classNameSection.classList.add("hidden");
  processBtn.disabled = true;
  setToast(processToastEl, "");
}

async function handleSelectedFile(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    setToast(processToastEl, "Please choose a .pdf classlist exported from KAMAR.", "bad");
    return;
  }
  pendingPdfFilename = file.name;
  fileNameEl.textContent = file.name;
  setToast(processToastEl, "Reading PDF metadata locally…");

  try {
    pendingPdfBuffer = await file.arrayBuffer();
    const suggestion = await suggestClassInfo(pendingPdfBuffer, file.name);
    classNameInput.value = suggestion.suggestion || file.name.replace(/\.pdf$/i, "");
    classNameSection.classList.remove("hidden");
    processBtn.disabled = !classNameInput.value.trim();
    setToast(processToastEl, "");
  } catch (err) {
    pendingPdfBuffer = null;
    classNameSection.classList.add("hidden");
    setToast(processToastEl, `Could not read PDF: ${err?.message || err}`, "bad");
  }
}

async function processPendingPdf() {
  if (!pendingPdfBuffer) return;
  const className = classNameInput.value.trim() || pendingPdfFilename.replace(/\.pdf$/i, "") || "My Class";
  processBtn.disabled = true;
  setToast(processToastEl, "Extracting student photos & names locally…");

  try {
    const parsed = await parseClassPdf(pendingPdfBuffer, (p) => { if (typeof p === 'string') setToast(processToastEl, p); else if (p && p.message) setToast(processToastEl, p.message); });
    if (!parsed.students.length) {
      setToast(
        processToastEl,
        "No student photos were found in that PDF. Check that it is one of the 5 KAMAR photo PDF formats.",
        "bad"
      );
      processBtn.disabled = false;
      return;
    }

    const record = await store.saveClass({
      class_id: await classIdForName(className),
      class_name: className,
      parser: parsed.parser,
      created_at: new Date().toISOString(),
      errors: parsed.errors || [],
      students: parsed.students,
    });

    pendingPdfBuffer = null;
    activeClassId = record.class_id;
    updateStorageUi();
    showPreviewView(record);
  } catch (err) {
    setToast(processToastEl, `Failed to parse PDF: ${err?.message || err}`, "bad");
    processBtn.disabled = false;
  }
}

async function loadExampleClass() {
  tryExampleBtn.disabled = true;
  setToast(homeToastEl, "Loading NASA astronaut example class…");
  try {
    const resp = await fetch("assets/example-classlist.pdf");
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const buf = await resp.arrayBuffer();
    const suggestion = await suggestClassInfo(buf, "example-classlist.pdf");
    const className = suggestion.suggestion || "12AST-NSA-2026";
    const parsed = await parseClassPdf(buf, (p) => { if (typeof p === 'string') setToast(homeToastEl, p); else if (p && p.message) setToast(homeToastEl, p.message); });
    const record = await store.saveClass({
      class_id: await classIdForName(className),
      class_name: className,
      parser: parsed.parser,
      created_at: new Date().toISOString(),
      errors: parsed.errors || [],
      students: parsed.students,
    });
    activeClassId = record.class_id;
    setToast(homeToastEl, "");
    updateStorageUi();
    showPreviewView(record);
  } catch (err) {
    setToast(homeToastEl, `Could not load example class: ${err?.message || err}`, "bad");
  } finally {
    tryExampleBtn.disabled = false;
  }
}

// --- ROSTER PREVIEW VIEW (with Private Memory Hooks) ---

function showPreviewView(cls) {
  hideAllViews();
  previewView.classList.remove("hidden");
  previewTitleEl.textContent = cls.class_name;
  previewMetaEl.textContent = `${cls.students.length} students · Format: ${formatParserLabel(cls.parser)}`;

  if (cls.errors && cls.errors.length) {
    previewWarningsEl.textContent = `Notes: ${cls.errors.join(" · ")}`;
    previewWarningsEl.classList.remove("hidden");
  } else {
    previewWarningsEl.classList.add("hidden");
    previewWarningsEl.textContent = "";
  }

  renderRosterGrid(cls);
}

function renderRosterGrid(cls) {
  previewGridEl.textContent = "";
  for (const s of cls.students) {
    const card = document.createElement("div");
    card.className = "rosterCard";

    const photoWrap = document.createElement("div");
    photoWrap.className = "rosterPhotoWrap";
    const img = document.createElement("img");
    img.src = s.photoUrl;
    img.alt = fullName(s);
    img.loading = "lazy";
    photoWrap.appendChild(img);

    const body = document.createElement("div");
    body.className = "rosterBody";

    const name = document.createElement("div");
    name.className = "rosterName";
    name.textContent = fullName(s);
    body.appendChild(name);

    if (s.student_id) {
      const sid = document.createElement("div");
      sid.className = "rosterId";
      sid.textContent = s.student_id;
      body.appendChild(sid);
    }

    const noteRow = document.createElement("div");
    noteRow.className = "rosterNoteRow";
    const existingNote = (cls.notes && cls.notes[s.student_id]) || "";
    if (existingNote) {
      const pill = document.createElement("span");
      pill.className = "cuePill rosterNotePill";
      pill.textContent = existingNote;
      pill.title = existingNote;
      noteRow.appendChild(pill);
    }

    const noteBtn = document.createElement("button");
    noteBtn.className = "rosterNoteBtn";
    noteBtn.type = "button";
    noteBtn.dataset.noteStudentId = s.student_id;
    noteBtn.textContent = existingNote ? "✎ Edit note" : "+ Add note";
    noteBtn.addEventListener("click", () => {
      openNoteModal(cls.class_id, s, () => {
        const refreshed = store.getClass(cls.class_id);
        if (refreshed) renderRosterGrid(refreshed);
      });
    });
    noteRow.appendChild(noteBtn);
    body.appendChild(noteRow);

    card.appendChild(photoWrap);
    card.appendChild(body);
    previewGridEl.appendChild(card);
  }
}

// --- MODE PICKER VIEW ---

function refreshModeHeader(cls) {
  const mastered = countMastered(cls.students, cls.mastery);
  const total = cls.students.length;
  modeMasteryTextEl.textContent = `${mastered} / ${total} mastered`;
  modeMasteryBarEl.max = Math.max(1, total);
  modeMasteryBarEl.value = mastered;
  resetMasteryBtn.classList.toggle("hidden", mastered === 0);

  const pairs = getConfusionPairs(cls.students, cls.confusions);
  if (pairs.length > 0) {
    modeShowdownWrap.classList.remove("hidden");
    modeShowdownBadgeEl.textContent = `${pairs.length} mix-up pair${pairs.length === 1 ? "" : "s"} ready`;
  } else {
    modeShowdownWrap.classList.add("hidden");
  }

  if (cls.blitz_best > 0) {
    blitzBestBadgeEl.textContent = `Best: ${cls.blitz_best}`;
    blitzBestBadgeEl.classList.remove("hidden");
  } else {
    blitzBestBadgeEl.classList.add("hidden");
  }
}

function showModeView() {
  const cls = store.getClass(activeClassId);
  if (!cls) {
    showHomeView();
    return;
  }
  hideAllViews();
  modeView.classList.remove("hidden");
  modeClassLabelEl.textContent = `${cls.class_name} (${cls.students.length})`;
  firstNameOnlyToggle.checked = !!settings.firstNameOnly;
  refreshModeHeader(cls);
}

// --- UNIFIED QUIZ START ---

function startQuiz(selectedMode, customStudents = null) {
  const cls = store.getClass(activeClassId);
  if (!cls || !cls.students.length) {
    showHomeView();
    return;
  }

  mode = selectedMode;
  isReplayMissed = Array.isArray(customStudents);
  allClassStudents = cls.students.slice();
  displayNames = buildDisplayNames(allClassStudents, settings.firstNameOnly);
  sessionConfusions = {};
  if (cls.confusions && typeof cls.confusions === "object") {
    for (const [k, v] of Object.entries(cls.confusions)) {
      if (v && typeof v === "object") sessionConfusions[k] = { ...v };
    }
  }

  const targetStudents = isReplayMissed ? customStudents.slice() : allClassStudents.slice();
  correctCount = 0;
  attemptsCount = 0;
  wrongList = [];
  streak = 0;
  bestStreak = 0;
  lock = false;
  blitzNewBest = false;

  hideAllViews();
  hideQuizSubViews();
  quizView.classList.remove("hidden");
  hudEl.classList.remove("hidden");
  hudProgressPillEl.classList.remove("hidden");
  quizClassNameEl.textContent = cls.class_name;
  setToast(toastEl, "");
  updateStreakUi(0);

  if (mode === MODE.LEARN) {
    learnSession = new LearnSession(allClassStudents, cls.mastery, sessionConfusions);
    activeLearnStep = null;
    hudRightLabelEl.textContent = "mastered";
    updateLearnHud();
    showNextLearnStep();
    return;
  }

  learnSession = null;
  activeLearnStep = null;

  if (mode === MODE.FIND_ROOM) {
    hudRightLabelEl.textContent = "found";
    roomWaves = buildRoomWaves(targetStudents);
    roomWaveIndex = 0;
    roomTotalFound = 0;
    roomTotalStudents = targetStudents.length;
    startFindRoomWave();
    return;
  }

  if (mode === MODE.SPEED_BLITZ) {
    hudRightLabelEl.textContent = "score";
    hudProgressPillEl.classList.add("hidden");
    quizQueue = shuffle(allClassStudents);
    currentIndex = 0;
    startBlitzTimer();
    showSpeedBlitzQuestion();
    return;
  }

  if (mode === MODE.FLASHCARDS) {
    hudRightLabelEl.textContent = "got it";
    flashDeck = shuffle(targetStudents);
    flashClearedCount = 0;
    flashTotalUnique = targetStudents.length;
    showNextFlashcard();
    return;
  }

  if (mode === MODE.SHOWDOWN) {
    const pairs = getConfusionPairs(allClassStudents, sessionConfusions);
    if (!pairs.length) {
      showModeView();
      return;
    }
    hudRightLabelEl.textContent = "correct";
    showdownQueue = buildShowdownQueue(pairs, 6);
    showdownIndex = 0;
    showdownPairMistakes = new Map(pairs.map((p) => [p.key, 0]));
    showdownClearedPairs = 0;
    showNextShowdownQuestion();
    return;
  }

  if (mode === MODE.MATCH_PAIRS) {
    hudRightLabelEl.textContent = "matched";
    const shuffled = shuffle(targetStudents);
    matchRounds = [];
    const boardSize = shuffled.length <= 6 ? shuffled.length : 5;
    for (let i = 0; i < shuffled.length; i += boardSize) {
      matchRounds.push(shuffled.slice(i, i + boardSize));
    }
    matchRoundIndex = 0;
    showStandaloneMatchRound();
    return;
  }

  if (mode === MODE.TYPE_NAME) {
    hudRightLabelEl.textContent = "correct";
    quizQueue = shuffle(targetStudents);
    currentIndex = 0;
    showStandaloneTypeQuestion();
    return;
  }

  // Classic Photo -> Name or Name -> Photo
  hudRightLabelEl.textContent = "correct";
  quizQueue = shuffle(targetStudents);
  currentIndex = 0;
  showStandaloneMcQuestion();
}

function updateQuickHud(doneSteps, totalSteps) {
  progressEl.textContent = `${doneSteps}/${totalSteps}`;
  correctEl.textContent = String(correctCount);
  setProgressBar(doneSteps, totalSteps);
  updateStreakUi(streak);
}

// --- LEARN MODE ---

function updateLearnHud() {
  if (!learnSession) return;
  const wp = learnSession.getWaveProgress();
  progressEl.textContent = `W${learnSession.waveNumber}`;
  correctEl.textContent = `${learnSession.getMasteredCount()}/${learnSession.getTotalCount()}`;
  setProgressBar(wp.done, wp.total);
  updateStreakUi(learnSession.streak);
}

async function persistLearnState() {
  if (!learnSession || !activeClassId) return;
  await store.updateMastery(activeClassId, learnSession.mastery, learnSession.confusions);
}

function showNextLearnStep() {
  clearFeedbackTimer();
  hideQuizSubViews();
  setToast(toastEl, "");
  lock = false;

  const step = learnSession.nextStep();
  activeLearnStep = step;
  updateLearnHud();

  if (step.type === "all_done") {
    showLearnFinalResults();
    return;
  }

  if (step.type === "wave_complete") {
    sound.playCelebration();
    waveBannerEl.classList.remove("hidden");
    waveTitleEl.textContent = `Wave ${step.waveNumber} complete!`;
    const pct = step.waveTotal ? Math.round((step.waveCorrect / step.waveTotal) * 100) : 100;
    waveSubEl.textContent = `${step.masteredCount} of ${step.totalCount} students mastered · ${pct}% wave accuracy`;
    waveMasteryBarEl.max = Math.max(1, step.totalCount);
    waveMasteryBarEl.value = step.masteredCount;
    persistLearnState();
    return;
  }

  learnStageBadgeEl.textContent = `Wave ${learnSession.waveNumber} · ${step.stageLabel}`;
  learnStageBadgeEl.classList.remove("hidden");

  if (step.type === "mc") {
    renderMcQuestion(step.student, step.direction, async (correct, pickedId) => {
      learnSession.recordSingleOutcome(step.student.student_id, correct, pickedId);
      await persistLearnState();
      updateLearnHud();
      scheduleFeedback(showNextLearnStep, correct ? 650 : 1250);
    });
    return;
  }

  if (step.type === "match") {
    renderMatchBoard(step.students, async (mistakeIds) => {
      const ids = step.students.map((s) => s.student_id);
      learnSession.recordMatchBoardOutcome(ids, mistakeIds);
      await persistLearnState();
      updateLearnHud();
      scheduleFeedback(showNextLearnStep, 650);
    });
    return;
  }

  if (step.type === "type") {
    renderTypeQuestion(step.student, async (correct) => {
      learnSession.recordSingleOutcome(step.student.student_id, correct);
      await persistLearnState();
      updateLearnHud();
      scheduleFeedback(showNextLearnStep, correct ? 700 : 1400);
    });
  }
}

async function showLearnFinalResults() {
  await persistLearnState();
  const total = learnSession.stepsCompleted;
  const correct = learnSession.correctSteps;
  const pct = total ? Math.round((correct / total) * 100) : 100;
  const missedStudents = allClassStudents.filter((s) => learnSession.missedIds.has(s.student_id));
  await store.updateResults(
    activeClassId,
    pct,
    missedStudents.map((s) => s.student_id),
    learnSession.confusions
  );
  renderResultsView({
    title: "Class Mastered!",
    stats: [
      { val: `${learnSession.getMasteredCount()}/${learnSession.getTotalCount()}`, label: "Mastered" },
      { val: `${pct}%`, label: "Accuracy" },
      { val: String(learnSession.bestStreak), label: "Best Streak" },
    ],
    missedStudents,
    allowReplayMissed: false,
    celebrate: true,
  });
}

// --- MULTIPLE CHOICE (Classic, Learn Stage 1, Speed Blitz) ---

function renderMcQuestion(current, direction, onDone, opts = {}) {
  lock = false;
  hideQuizSubViews();
  if (mode === MODE.LEARN && activeLearnStep?.stageLabel) {
    learnStageBadgeEl.textContent = `Wave ${learnSession.waveNumber} · ${activeLearnStep.stageLabel}`;
    learnStageBadgeEl.classList.remove("hidden");
  }
  quizPromptEl.classList.remove("hidden");
  answersEl.classList.remove("hidden");
  answersEl.textContent = "";

  const isPhotoToName = direction === "photo_to_name";
  const choiceCount = opts.choiceCount || (isPhotoToName ? settings.namesPerPhoto : settings.photosPerName);
  const conf = mode === MODE.LEARN && learnSession ? learnSession.confusions : sessionConfusions;
  const choices = pickSmartDistractors(current, allClassStudents, choiceCount, conf);

  if (isPhotoToName) {
    photoFrame.classList.remove("hidden");
    photoEl.src = current.photoUrl;
    photoEl.alt = "";
    promptTitleEl.textContent = mode === MODE.SPEED_BLITZ ? "Quick! Who is this?" : "Who is this?";
    promptSubEl.textContent = "Tap the matching name (or press 1–" + choices.length + ")";
    nameTargetEl.classList.add("hidden");
    answersEl.classList.remove("photoGrid");
  } else {
    photoFrame.classList.add("hidden");
    promptTitleEl.textContent = "Find this student";
    promptSubEl.textContent = "Tap the matching photo";
    nameTargetEl.textContent = displayNameOf(current);
    nameTargetEl.classList.remove("hidden");
    answersEl.classList.add("photoGrid");
  }

  choices.forEach((student, idx) => {
    const btn = document.createElement("button");
    btn.className = isPhotoToName ? "answerBtn" : "answerBtn photoChoice";
    btn.type = "button";
    btn.dataset.studentId = student.student_id;

    const keyTag = document.createElement("span");
    keyTag.className = "keyHint";
    keyTag.textContent = String(idx + 1);
    btn.appendChild(keyTag);

    if (isPhotoToName) {
      const span = document.createElement("span");
      span.textContent = displayNameOf(student);
      btn.appendChild(span);
    } else {
      const wrap = document.createElement("div");
      wrap.className = "photoChoiceWrap";
      const img = document.createElement("img");
      img.src = student.photoUrl;
      img.alt = "Student option";
      wrap.appendChild(img);
      btn.appendChild(wrap);
    }

    btn.addEventListener("click", () => handleMcGuess(btn, student, current, direction, onDone));
    answersEl.appendChild(btn);
  });
}

// --- FEEDBACK MARKS (tick / cross + label, so results never rely on colour alone) ---
const SVG_NS = "http://www.w3.org/2000/svg";

function clearFeedbackMarks(root) {
  root.querySelectorAll(".feedbackMark").forEach((m) => m.remove());
}

function makeFeedbackMark(kind, label) {
  const mark = document.createElement("span");
  mark.className = "feedbackMark " + kind;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "3.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (kind === "selected") {
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", "12");
    dot.setAttribute("cy", "12");
    dot.setAttribute("r", "6");
    dot.setAttribute("fill", "currentColor");
    dot.setAttribute("stroke", "none");
    svg.appendChild(dot);
  } else {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", kind === "correct" ? "M5 12.5l4.5 4.5L19 7.5" : "M6 6l12 12M18 6L6 18");
    svg.appendChild(path);
  }
  mark.appendChild(svg);
  if (label) {
    const text = document.createElement("span");
    text.textContent = label;
    mark.appendChild(text);
  } else {
    mark.classList.add(kind === "selected" ? "selectedDot" : "tick");
    const sr = document.createElement("span");
    sr.className = "srOnly";
    sr.textContent = kind === "selected" ? "Selected" : kind === "wrong" ? "Not a match" : "Matched";
    mark.appendChild(sr);
  }
  return mark;
}

function handleMcGuess(btn, picked, current, direction, onDone) {
  if (lock) return;
  lock = true;

  const isCorrect = picked.student_id === current.student_id;
  const allBtns = Array.from(answersEl.querySelectorAll("button"));
  for (const b of allBtns) {
    b.disabled = true;
    if (b.dataset.studentId === current.student_id) {
      b.classList.add("correct");
      b.appendChild(makeFeedbackMark("correct", "Correct answer"));
    }
  }

  if (isCorrect) {
    const nextStreak = mode === MODE.LEARN && learnSession ? learnSession.streak + 1 : streak + 1;
    playSuccessSound(nextStreak);
    setToast(toastEl, randomAffirmation(), "good");
    hideCueBar();
  } else {
    btn.classList.add("wrong");
    btn.appendChild(makeFeedbackMark("wrong", "Your answer"));
    sound.playWrong();
    setToast(
      toastEl,
      `Incorrect. Your answer: ${displayNameOf(picked)}. Correct answer: ${displayNameOf(current)}.`,
      "bad"
    );
    showCueBar(current, mode !== MODE.SPEED_BLITZ);
  }

  onDone(isCorrect, isCorrect ? null : picked.student_id);
}

function showStandaloneMcQuestion() {
  clearFeedbackTimer();
  if (currentIndex >= quizQueue.length) {
    showResults();
    return;
  }
  const current = quizQueue[currentIndex];
  setToast(toastEl, "");
  updateQuickHud(currentIndex, quizQueue.length);

  const direction = mode === MODE.NAME_TO_PHOTO ? "name_to_photo" : "photo_to_name";
  renderMcQuestion(current, direction, (correct, pickedId) => {
    attemptsCount += 1;
    if (correct) {
      correctCount += 1;
      streak += 1;
      if (streak > bestStreak) bestStreak = streak;
    } else {
      streak = 0;
      addWrongUnique(current);
      if (pickedId) {
        recordConfusion(sessionConfusions, current.student_id, pickedId);
        store.updateConfusions(activeClassId, sessionConfusions);
      }
    }
    currentIndex += 1;
    updateQuickHud(currentIndex, quizQueue.length);
    scheduleFeedback(showStandaloneMcQuestion, correct ? 600 : 1200);
  });
}

// --- FIND IN THE ROOM (GRID MODE) ---

function startFindRoomWave() {
  clearFeedbackTimer();
  if (roomWaveIndex >= roomWaves.length) {
    showResults();
    return;
  }

  const waveStudents = roomWaves[roomWaveIndex];
  roomFoundIds = new Set();
  roomRemainingTargets = shuffle(waveStudents);
  roomCurrentTarget = roomRemainingTargets[0] || null;
  lock = false;

  hideQuizSubViews();
  findRoomStageEl.classList.remove("hidden");
  setToast(toastEl, "");
  updateQuickHud(roomTotalFound, roomTotalStudents);

  const roomLabel = roomWaves.length > 1 ? `Room ${roomWaveIndex + 1} of ${roomWaves.length} · ` : "";
  findRoomSubEl.textContent = `${roomLabel}Tap their face in the classroom grid`;

  findRoomGridEl.textContent = "";
  for (const s of waveStudents) {
    const btn = document.createElement("button");
    btn.className = "roomSeatBtn";
    btn.type = "button";
    btn.dataset.studentId = s.student_id;

    const photoWrap = document.createElement("div");
    photoWrap.className = "roomSeatPhoto";
    const img = document.createElement("img");
    img.src = s.photoUrl;
    img.alt = "";
    btn.setAttribute("aria-label", "Seat " + (waveStudents.indexOf(s) + 1) + " of " + waveStudents.length);
    photoWrap.appendChild(img);
    btn.appendChild(photoWrap);

    btn.addEventListener("click", () => handleFindRoomTap(s, btn));
    findRoomGridEl.appendChild(btn);
  }

  updateFindRoomPrompt();
}

function updateFindRoomPrompt() {
  if (!roomCurrentTarget) return;
  findRoomPromptEl.textContent = "Find";
  findRoomTargetEl.textContent = displayNameOf(roomCurrentTarget);
}

function handleFindRoomTap(clicked, btn) {
  if (lock || !roomCurrentTarget || roomFoundIds.has(clicked.student_id)) return;
  attemptsCount += 1;

  if (clicked.student_id === roomCurrentTarget.student_id) {
    roomFoundIds.add(clicked.student_id);
    roomTotalFound += 1;
    correctCount += 1;
    streak += 1;
    if (streak > bestStreak) bestStreak = streak;
    playSuccessSound(streak);

    btn.classList.remove("wrong");
    btn.classList.add("found");
    btn.disabled = true;
    if (btn._wrongTimer) {
      clearTimeout(btn._wrongTimer);
      btn._wrongTimer = null;
    }
    btn.querySelectorAll(".roomSeatReveal, .roomSeatError").forEach((el) => el.remove());

    const check = document.createElement("span");
    check.className = "roomSeatCheck";
    check.textContent = "✓";
    btn.appendChild(check);

    setToast(toastEl, randomAffirmation(), "good");
    hideCueBar();
    updateQuickHud(roomTotalFound, roomTotalStudents);

    roomRemainingTargets.shift();
    if (roomRemainingTargets.length === 0) {
      lock = true;
      roomWaveIndex += 1;
      scheduleFeedback(startFindRoomWave, 550);
    } else {
      roomCurrentTarget = roomRemainingTargets[0];
      updateFindRoomPrompt();
    }
  } else {
    streak = 0;
    sound.playWrong();
    addWrongUnique(roomCurrentTarget);
    recordConfusion(sessionConfusions, roomCurrentTarget.student_id, clicked.student_id);
    store.updateConfusions(activeClassId, sessionConfusions);
    updateStreakUi(0);

    btn.classList.remove("wrong");
    void btn.offsetWidth;
    btn.classList.add("wrong");

    const existingReveal = btn.querySelector(".roomSeatReveal");
    if (existingReveal) existingReveal.remove();
    btn.querySelectorAll(".roomSeatError").forEach((el) => el.remove());
    if (btn._wrongTimer) clearTimeout(btn._wrongTimer);
    const cross = makeFeedbackMark("wrong", "");
    cross.classList.remove("feedbackMark", "tick");
    cross.classList.add("roomSeatError");
    cross.querySelector(".srOnly")?.remove();
    btn.appendChild(cross);
    const reveal = document.createElement("div");
    reveal.className = "roomSeatReveal";
    reveal.textContent = displayNameOf(clicked);
    btn.appendChild(reveal);
    btn._wrongTimer = setTimeout(() => {
      btn._wrongTimer = null;
      btn.classList.remove("wrong");
      reveal.remove();
      cross.remove();
    }, 1100);

    setToast(toastEl, `That's ${displayNameOf(clicked)} — keep looking for ${displayNameOf(roomCurrentTarget)}`, "bad");
    showCueBar(roomCurrentTarget, true);
  }
}

// --- SPEED BLITZ (60-SECOND ARCADE RUN) ---

function formatBlitzClock(msLeft) {
  const sec = Math.max(0, Math.ceil(msLeft / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function startBlitzTimer() {
  stopBlitzTimer();
  blitzActive = true;
  blitzEndsAt = performance.now() + BLITZ_DURATION_MS;
  blitzTimerPillEl.classList.remove("hidden", "urgent");
  quizProgressBarEl.classList.add("blitzBar");
  quizProgressBarEl.max = 100;
  quizProgressBarEl.value = 100;
  blitzTimerTextEl.textContent = formatBlitzClock(BLITZ_DURATION_MS);

  blitzTimerId = setInterval(() => {
    const left = Math.max(0, blitzEndsAt - performance.now());
    blitzTimerTextEl.textContent = formatBlitzClock(left);
    const pct = Math.round((left / BLITZ_DURATION_MS) * 100);
    quizProgressBarEl.value = pct;
    const isUrgent = left <= 10_000;
    blitzTimerPillEl.classList.toggle("urgent", isUrgent);
    quizProgressBarEl.classList.toggle("blitzUrgent", isUrgent);
    if (left <= 0) {
      finishSpeedBlitz();
    }
  }, 100);
}

async function finishSpeedBlitz() {
  if (!blitzActive && mode !== MODE.SPEED_BLITZ) return;
  stopBlitzTimer();
  clearFeedbackTimer();
  lock = true;
  sound.playTimeUp();

  const { isNewBest } = await store.updateBlitzBest(activeClassId, correctCount);
  blitzNewBest = isNewBest;
  await store.updateConfusions(activeClassId, sessionConfusions);

  const pct = attemptsCount ? Math.round((correctCount / attemptsCount) * 100) : 0;
  const cls = store.getClass(activeClassId);
  renderResultsView({
    title: "Time's Up!",
    newBest: blitzNewBest,
    stats: [
      { val: String(correctCount), label: "Score" },
      { val: `${pct}%`, label: "Accuracy" },
      { val: String(bestStreak), label: "Best Streak" },
      { val: String(cls?.blitz_best || correctCount), label: "Personal Best" },
    ],
    missedStudents: wrongList,
    allowReplayMissed: false,
    celebrate: blitzNewBest || correctCount >= 10,
  });
}

function showSpeedBlitzQuestion() {
  clearFeedbackTimer();
  if (!blitzActive) return;
  if (currentIndex >= quizQueue.length) {
    quizQueue = shuffle(allClassStudents);
    currentIndex = 0;
  }
  const current = quizQueue[currentIndex];
  setToast(toastEl, "");
  correctEl.textContent = String(correctCount);
  updateStreakUi(streak);

  renderMcQuestion(
    current,
    "photo_to_name",
    (correct, pickedId) => {
      if (!blitzActive) return;
      attemptsCount += 1;
      if (correct) {
        correctCount += 1;
        streak += 1;
        if (streak > bestStreak) bestStreak = streak;
      } else {
        streak = 0;
        addWrongUnique(current);
        if (pickedId) {
          recordConfusion(sessionConfusions, current.student_id, pickedId);
        }
      }
      correctEl.textContent = String(correctCount);
      updateStreakUi(streak);
      currentIndex += 1;
      scheduleFeedback(showSpeedBlitzQuestion, correct ? 320 : 680);
    },
    { choiceCount: 4 }
  );
}

// --- SWIPE FLASHCARDS (ANKI-STYLE) ---

function showNextFlashcard() {
  clearFeedbackTimer();
  if (flashDeck.length === 0) {
    showResults();
    return;
  }

  flashCurrent = flashDeck[0];
  flashFlipped = false;
  lock = false;

  hideQuizSubViews();
  flashcardStageEl.classList.remove("hidden");
  flashcardCardEl.classList.remove("is-flipped", "swipe-preview-left", "swipe-preview-right");
  flashcardFrontEl.classList.remove("hidden");
  flashcardBackEl.classList.add("hidden");
  flashcardActionsEl.classList.add("hidden");
  flashcardNoteBtn.classList.add("hidden");

  flashcardPhotoEl.src = flashCurrent.photoUrl;
  flashcardBackPhotoEl.src = flashCurrent.photoUrl;
  flashcardNameEl.textContent = displayNameOf(flashCurrent);
  refreshFlashcardCue();

  setToast(toastEl, "");
  updateQuickHud(flashClearedCount, flashTotalUnique);
}

function refreshFlashcardCue() {
  if (!flashCurrent) return;
  const note = getStudentNote(flashCurrent.student_id);
  if (note) {
    flashcardCueEl.textContent = `Cue: ${note}`;
    flashcardCueEl.classList.remove("hidden");
    flashcardNoteBtn.textContent = "✎ Edit memory hook";
  } else {
    flashcardCueEl.textContent = "";
    flashcardCueEl.classList.add("hidden");
    flashcardNoteBtn.textContent = "+ Add memory hook";
  }
}

function flipFlashcard() {
  if (mode !== MODE.FLASHCARDS || !flashCurrent || flashFlipped) return;
  flashFlipped = true;
  sound.playFlip();
  flashcardCardEl.classList.add("is-flipped");
  flashcardFrontEl.classList.add("hidden");
  flashcardBackEl.classList.remove("hidden");
  flashcardActionsEl.classList.remove("hidden");
  flashcardNoteBtn.classList.remove("hidden");
}

function answerFlashcard(gotIt) {
  if (mode !== MODE.FLASHCARDS || !flashCurrent || !flashFlipped || lock) return;
  lock = true;
  attemptsCount += 1;
  const cardStudent = flashDeck.shift();

  if (gotIt) {
    flashClearedCount += 1;
    correctCount += 1;
    streak += 1;
    if (streak > bestStreak) bestStreak = streak;
    playSuccessSound(streak);
    flashcardCardEl.classList.add("swipe-preview-right");
    setToast(toastEl, randomAffirmation(), "good");
  } else {
    streak = 0;
    sound.playWrong();
    addWrongUnique(cardStudent);
    const insertAt = Math.min(3, flashDeck.length);
    flashDeck.splice(insertAt, 0, cardStudent);
    flashcardCardEl.classList.add("swipe-preview-left");
    setToast(toastEl, "We'll bring this one back shortly.", "bad");
  }

  updateQuickHud(flashClearedCount, flashTotalUnique);
  scheduleFeedback(showNextFlashcard, 260);
}

// --- LOOKALIKE SHOWDOWN ---

function showNextShowdownQuestion() {
  clearFeedbackTimer();
  if (showdownIndex >= showdownQueue.length) {
    showShowdownResults();
    return;
  }

  const item = showdownQueue[showdownIndex];
  lock = false;
  hideQuizSubViews();
  showdownStageEl.classList.remove("hidden");
  setToast(toastEl, "");
  updateQuickHud(showdownIndex, showdownQueue.length);

  showdownTargetEl.textContent = `Which one is ${displayNameOf(item.target)}?`;
  showdownSubEl.textContent = "Tap the matching face (or press 1 / 2)";

  showdownCardsEl.textContent = "";
  [item.left, item.right].forEach((student, idx) => {
    const btn = document.createElement("button");
    btn.className = "showdownCardBtn";
    btn.type = "button";
    btn.dataset.studentId = student.student_id;

    const keyTag = document.createElement("span");
    keyTag.className = "showdownKeyTag";
    keyTag.textContent = String(idx + 1);
    btn.appendChild(keyTag);

    const wrap = document.createElement("div");
    wrap.className = "showdownPhotoWrap";
    const img = document.createElement("img");
    img.src = student.photoUrl;
    img.alt = "Lookalike candidate";
    wrap.appendChild(img);
    btn.appendChild(wrap);

    const reveal = document.createElement("div");
    reveal.className = "showdownRevealName";
    reveal.textContent = "";
    btn.appendChild(reveal);

    btn.addEventListener("click", () => handleShowdownGuess(btn, student, item));
    showdownCardsEl.appendChild(btn);
  });
}

async function handleShowdownGuess(btn, picked, item) {
  if (lock) return;
  lock = true;
  attemptsCount += 1;

  const isCorrect = picked.student_id === item.target.student_id;
  const btns = Array.from(showdownCardsEl.querySelectorAll("button"));
  for (const b of btns) {
    b.disabled = true;
    const stu = b.dataset.studentId === item.left.student_id ? item.left : item.right;
    const rev = b.querySelector(".showdownRevealName");
    if (rev) rev.textContent = displayNameOf(stu);
    if (b.dataset.studentId === item.target.student_id) {
      b.classList.add("correct");
      b.appendChild(makeFeedbackMark("correct", "Correct answer"));
    }
  }

  if (isCorrect) {
    correctCount += 1;
    streak += 1;
    if (streak > bestStreak) bestStreak = streak;
    playSuccessSound(streak);
    setToast(toastEl, randomAffirmation(), "good");
    hideCueBar();
  } else {
    btn.classList.add("wrong");
    btn.appendChild(makeFeedbackMark("wrong", "Your answer"));
    streak = 0;
    sound.playWrong();
    addWrongUnique(item.target);
    showdownPairMistakes.set(item.pairKey, (showdownPairMistakes.get(item.pairKey) || 0) + 1);
    setToast(toastEl, `Incorrect. Your answer: ${displayNameOf(picked)}. Correct answer: ${displayNameOf(item.target)}.`, "bad");
    showCueBar(item.target, true);
  }

  const isLastOfPair =
    showdownIndex + 1 >= showdownQueue.length ||
    showdownQueue[showdownIndex + 1].pairKey !== item.pairKey;
  if (isLastOfPair && (showdownPairMistakes.get(item.pairKey) || 0) === 0) {
    clearConfusionPair(sessionConfusions, item.a.student_id, item.b.student_id);
    showdownClearedPairs += 1;
    await store.updateConfusions(activeClassId, sessionConfusions);
    setToast(toastEl, "Mix-up pair cleared! 🎉", "good");
  }

  showdownIndex += 1;
  updateQuickHud(showdownIndex, showdownQueue.length);
  scheduleFeedback(showNextShowdownQuestion, isCorrect ? 620 : 1200);
}

async function showShowdownResults() {
  await store.updateConfusions(activeClassId, sessionConfusions);
  const pct = attemptsCount ? Math.round((correctCount / attemptsCount) * 100) : 100;
  renderResultsView({
    title: showdownClearedPairs > 0 ? "Mix-ups Cleared!" : "Showdown Complete",
    stats: [
      { val: `${correctCount}/${attemptsCount}`, label: "Score" },
      { val: `${pct}%`, label: "Accuracy" },
      { val: String(showdownClearedPairs), label: "Pairs Cleared" },
    ],
    missedStudents: wrongList,
    allowReplayMissed: false,
    celebrate: pct >= 85 || showdownClearedPairs > 0,
  });
}

// --- MATCH PAIRS ---

function renderMatchBoard(students, onBoardComplete) {
  hideQuizSubViews();
  if (mode === MODE.LEARN && activeLearnStep?.stageLabel) {
    learnStageBadgeEl.textContent = `Wave ${learnSession.waveNumber} · ${activeLearnStep.stageLabel}`;
    learnStageBadgeEl.classList.remove("hidden");
  }
  quizPromptEl.classList.remove("hidden");
  promptTitleEl.textContent = "Match the pairs";
  promptSubEl.textContent = "Tap a photo and its matching name";
  nameTargetEl.classList.add("hidden");
  matchBoardEl.classList.remove("hidden");

  matchBoardStudents = students.slice();
  matchMatchedIds = new Set();
  matchMistakeIds = new Set();
  matchSelectedPhoto = null;
  matchSelectedName = null;
  matchChecking = false;

  matchPhotosEl.textContent = "";
  matchNamesEl.textContent = "";

  const photoOrder = shuffle(students);
  const nameOrder = shuffle(students);

  for (const s of photoOrder) {
    const btn = document.createElement("button");
    btn.className = "matchTile photoTile";
    btn.setAttribute("aria-pressed", "false");
    btn.type = "button";
    btn.dataset.studentId = s.student_id;
    btn.setAttribute("aria-label", "Photo " + (photoOrder.indexOf(s) + 1) + " of " + photoOrder.length);
    const img = document.createElement("img");
    img.src = s.photoUrl;
    img.alt = "";
    btn.appendChild(img);
    btn.addEventListener("click", () => handleMatchTileTap("photo", s.student_id, btn, onBoardComplete));
    matchPhotosEl.appendChild(btn);
  }

  for (const s of nameOrder) {
    const btn = document.createElement("button");
    btn.className = "matchTile";
    btn.setAttribute("aria-pressed", "false");
    btn.type = "button";
    btn.dataset.studentId = s.student_id;
    btn.textContent = displayNameOf(s);
    btn.addEventListener("click", () => handleMatchTileTap("name", s.student_id, btn, onBoardComplete));
    matchNamesEl.appendChild(btn);
  }
}

function handleMatchTileTap(side, studentId, btn, onBoardComplete) {
  if (matchChecking || matchMatchedIds.has(studentId)) return;
  sound.playTap();

  const deselect = (b) => {
    b.classList.remove("selected");
    b.setAttribute("aria-pressed", "false");
    clearFeedbackMarks(b);
  };
  const select = (b) => {
    b.classList.add("selected");
    b.setAttribute("aria-pressed", "true");
    clearFeedbackMarks(b);
    b.appendChild(makeFeedbackMark("selected", ""));
  };

  if (side === "photo") {
    if (matchSelectedPhoto?.btn === btn) {
      deselect(btn);
      matchSelectedPhoto = null;
      return;
    }
    if (matchSelectedPhoto) deselect(matchSelectedPhoto.btn);
    matchSelectedPhoto = { id: studentId, btn };
    select(btn);
  } else {
    if (matchSelectedName?.btn === btn) {
      deselect(btn);
      matchSelectedName = null;
      return;
    }
    if (matchSelectedName) deselect(matchSelectedName.btn);
    matchSelectedName = { id: studentId, btn };
    select(btn);
  }

  if (!matchSelectedPhoto || !matchSelectedName) return;

  matchChecking = true;
  const p = matchSelectedPhoto;
  const n = matchSelectedName;
  attemptsCount += 1;

  if (p.id === n.id) {
    matchMatchedIds.add(p.id);
    p.btn.classList.remove("selected");
    n.btn.classList.remove("selected");
    clearFeedbackMarks(p.btn);
    clearFeedbackMarks(n.btn);
    p.btn.setAttribute("aria-pressed", "false");
    n.btn.setAttribute("aria-pressed", "false");
    p.btn.classList.add("matched");
    n.btn.classList.add("matched");
    p.btn.appendChild(makeFeedbackMark("correct", ""));
    n.btn.appendChild(makeFeedbackMark("correct", ""));
    p.btn.disabled = true;
    n.btn.disabled = true;
    matchSelectedPhoto = null;
    matchSelectedName = null;
    matchChecking = false;

    if (mode === MODE.MATCH_PAIRS) {
      correctCount += 1;
      streak += 1;
      if (streak > bestStreak) bestStreak = streak;
      playSuccessSound(streak);
      updateQuickHud(correctCount, allClassStudents.length);
    } else {
      playSuccessSound((learnSession?.streak || 0) + 1);
    }
    setToast(toastEl, randomAffirmation(), "good");

    if (matchMatchedIds.size === matchBoardStudents.length) {
      onBoardComplete(Array.from(matchMistakeIds));
    }
  } else {
    matchMistakeIds.add(p.id);
    matchMistakeIds.add(n.id);
    recordConfusion(sessionConfusions, p.id, n.id);
    store.updateConfusions(activeClassId, sessionConfusions);
    if (mode === MODE.MATCH_PAIRS) {
      streak = 0;
      updateStreakUi(0);
    }
    sound.playWrong();
    p.btn.classList.remove("selected");
    n.btn.classList.remove("selected");
    clearFeedbackMarks(p.btn);
    clearFeedbackMarks(n.btn);
    p.btn.setAttribute("aria-pressed", "false");
    n.btn.setAttribute("aria-pressed", "false");
    p.btn.classList.add("wrong");
    n.btn.classList.add("wrong");
    p.btn.appendChild(makeFeedbackMark("wrong", ""));
    n.btn.appendChild(makeFeedbackMark("wrong", ""));
    setToast(toastEl, "Not a match — try again", "bad");

    setTimeout(() => {
      p.btn.classList.remove("wrong");
      n.btn.classList.remove("wrong");
      clearFeedbackMarks(p.btn);
      clearFeedbackMarks(n.btn);
      matchSelectedPhoto = null;
      matchSelectedName = null;
      matchChecking = false;
    }, 900);
  }
}

function showStandaloneMatchRound() {
  clearFeedbackTimer();
  if (matchRoundIndex >= matchRounds.length) {
    showResults();
    return;
  }
  const board = matchRounds[matchRoundIndex];
  const totalCount = matchRounds.reduce((acc, r) => acc + r.length, 0);
  setToast(toastEl, "");
  updateQuickHud(correctCount, totalCount);

  renderMatchBoard(board, (mistakeIds) => {
    for (const id of mistakeIds) {
      const stu = allClassStudents.find((s) => s.student_id === id);
      if (stu) addWrongUnique(stu);
    }
    matchRoundIndex += 1;
    scheduleFeedback(showStandaloneMatchRound, 500);
  });
}

// --- TYPE THE NAME ---

let activeTypeDoneCallback = null;

function renderTypeQuestion(student, onDone) {
  hideQuizSubViews();
  if (mode === MODE.LEARN && activeLearnStep?.stageLabel) {
    learnStageBadgeEl.textContent = `Wave ${learnSession.waveNumber} · ${activeLearnStep.stageLabel}`;
    learnStageBadgeEl.classList.remove("hidden");
  }
  photoFrame.classList.remove("hidden");
  photoEl.src = student.photoUrl;
  photoEl.alt = "Student photo";

  quizPromptEl.classList.remove("hidden");
  promptTitleEl.textContent = "Type their name";
  promptSubEl.textContent = settings.firstNameOnly
    ? "First name (macron & typo friendly)"
    : "Full name (macron & typo friendly)";
  nameTargetEl.classList.add("hidden");

  typeStageEl.classList.remove("hidden");
  activeTypeStudent = student;
  activeTypeDoneCallback = onDone;
  typeHintLevel = 0;
  lock = false;

  typeInputEl.value = "";
  typeInputEl.disabled = false;
  typeInputEl.classList.remove("correct", "wrong");
  typeSubmitBtn.disabled = false;
  typeHintBtn.disabled = false;
  typeRevealBtn.disabled = false;
  typeHintPreviewEl.textContent = "";
  typeInputEl.focus();
}

function buildHintText(target, level) {
  const words = target.trim().split(/\s+/);
  return words
    .map((w) => {
      const chars = Array.from(w);
      const revealCount = Math.min(chars.length, level);
      return chars.map((ch, i) => (i < revealCount ? ch : "•")).join("");
    })
    .join("  ");
}

function handleTypeSubmit(e) {
  e.preventDefault();
  if (lock || !activeTypeStudent || !activeTypeDoneCallback) return;

  const res = matchTypedName(typeInputEl.value, activeTypeStudent, settings.firstNameOnly, displayNames);
  if (res.reason === "empty") {
    typeInputEl.focus();
    return;
  }

  lock = true;
  typeInputEl.disabled = true;
  typeSubmitBtn.disabled = true;
  typeHintBtn.disabled = true;
  typeRevealBtn.disabled = true;

  if (res.matched) {
    typeInputEl.classList.add("correct");
    const nextStreak = mode === MODE.LEARN && learnSession ? learnSession.streak + 1 : streak + 1;
    playSuccessSound(nextStreak);
    if (res.reason === "macron") {
      setToast(toastEl, `Correct! Exact spelling: ${res.expected}`, "good");
    } else if (res.reason === "typo") {
      setToast(toastEl, `Close enough! Exact spelling: ${res.expected}`, "good");
    } else {
      setToast(toastEl, randomAffirmation(), "good");
    }
    hideCueBar();
    activeTypeDoneCallback(true);
  } else {
    typeInputEl.classList.add("wrong");
    sound.playWrong();
    setToast(toastEl, `Answer: ${res.expected}`, "bad");
    showCueBar(activeTypeStudent, true);
    activeTypeDoneCallback(false);
  }
}

function handleTypeHint() {
  if (lock || !activeTypeStudent) return;
  typeHintLevel += 1;
  const target = settings.firstNameOnly
    ? (activeTypeStudent.first_name || "").trim() || fullName(activeTypeStudent)
    : fullName(activeTypeStudent);
  typeHintPreviewEl.textContent = buildHintText(target, typeHintLevel);
  const note = getStudentNote(activeTypeStudent.student_id);
  if (note) {
    showCueBar(activeTypeStudent, false);
  }
  typeInputEl.focus();
}

function handleTypeReveal() {
  if (lock || !activeTypeStudent || !activeTypeDoneCallback) return;
  lock = true;
  typeInputEl.disabled = true;
  typeSubmitBtn.disabled = true;
  typeHintBtn.disabled = true;
  typeRevealBtn.disabled = true;

  const target = settings.firstNameOnly
    ? (activeTypeStudent.first_name || "").trim() || fullName(activeTypeStudent)
    : fullName(activeTypeStudent);
  typeInputEl.value = target;
  typeInputEl.classList.add("wrong");
  sound.playWrong();
  setToast(toastEl, `Answer: ${target}`, "bad");
  showCueBar(activeTypeStudent, true);
  activeTypeDoneCallback(false);
}

function showStandaloneTypeQuestion() {
  clearFeedbackTimer();
  if (currentIndex >= quizQueue.length) {
    showResults();
    return;
  }
  const current = quizQueue[currentIndex];
  setToast(toastEl, "");
  updateQuickHud(currentIndex, quizQueue.length);

  renderTypeQuestion(current, (correct) => {
    attemptsCount += 1;
    if (correct) {
      correctCount += 1;
      streak += 1;
      if (streak > bestStreak) bestStreak = streak;
    } else {
      streak = 0;
      addWrongUnique(current);
    }
    currentIndex += 1;
    updateQuickHud(currentIndex, quizQueue.length);
    scheduleFeedback(showStandaloneTypeQuestion, correct ? 700 : 1400);
  });
}

// --- RESULTS VIEW ---

function encouragement(pct) {
  if (pct === 100) return "Flawless!";
  if (pct >= 85) return "Brilliant run!";
  if (pct >= 65) return "Getting sharp!";
  return "Good warm-up!";
}

async function showResults() {
  const denom =
    mode === MODE.FIND_ROOM
      ? Math.max(1, attemptsCount)
      : mode === MODE.FLASHCARDS
        ? Math.max(1, attemptsCount)
        : mode === MODE.MATCH_PAIRS
          ? Math.max(1, attemptsCount)
          : Math.max(1, quizQueue.length);

  const totalItems =
    mode === MODE.FIND_ROOM
      ? roomTotalStudents
      : mode === MODE.FLASHCARDS
        ? flashTotalUnique
        : mode === MODE.MATCH_PAIRS
          ? matchRounds.reduce((acc, r) => acc + r.length, 0)
          : quizQueue.length;

  const pct = Math.min(100, Math.round((correctCount / denom) * 100));

  await store.updateResults(
    activeClassId,
    pct,
    wrongList.map((s) => s.student_id),
    sessionConfusions
  );

  renderResultsView({
    title: encouragement(pct),
    stats: [
      { val: `${correctCount}/${totalItems}`, label: mode === MODE.FLASHCARDS ? "Cleared" : "Score" },
      { val: `${pct}%`, label: "Accuracy" },
      { val: String(bestStreak), label: "Best Streak" },
    ],
    missedStudents: wrongList,
    allowReplayMissed: wrongList.length > 0 && mode !== MODE.MATCH_PAIRS,
    celebrate: pct >= 85,
  });
}

function renderResultsView({ title, stats, missedStudents, allowReplayMissed, celebrate, newBest = false }) {
  hideAllViews();
  endView.classList.remove("hidden");
  endTitleEl.textContent = title;
  endNewBestBadgeEl.classList.toggle("hidden", !newBest);

  endStatsEl.textContent = "";
  for (const st of stats) {
    const card = document.createElement("div");
    card.className = "statCard";
    const val = document.createElement("div");
    val.className = "statVal";
    val.textContent = st.val;
    const lbl = document.createElement("div");
    lbl.className = "statLabel";
    lbl.textContent = st.label;
    card.appendChild(val);
    card.appendChild(lbl);
    endStatsEl.appendChild(card);
  }

  renderResultsMissedList(missedStudents);

  replayMissedBtn.classList.toggle("hidden", !allowReplayMissed || !missedStudents.length);

  const cls = store.getClass(activeClassId);
  const pairs = cls ? getConfusionPairs(cls.students, cls.confusions) : [];
  practiceMixupsBtn.classList.toggle("hidden", pairs.length === 0);

  if (celebrate) {
    sound.playCelebration();
    launchConfetti();
  }
}

function renderResultsMissedList(missedStudents) {
  endListEl.textContent = "";
  if (!missedStudents.length) return;

  const lbl = document.createElement("div");
  lbl.className = "endSectionLabel";
  lbl.textContent = `Students to review (${missedStudents.length})`;
  endListEl.appendChild(lbl);

  for (const s of missedStudents) {
    const row = document.createElement("div");
    row.className = "endRow";

    const img = document.createElement("img");
    img.className = "endThumb";
    img.src = s.photoUrl;
    img.alt = fullName(s);
    row.appendChild(img);

    const info = document.createElement("div");
    info.className = "endRowInfo";
    const nameEl = document.createElement("div");
    nameEl.className = "endRowName";
    nameEl.textContent = fullName(s);
    info.appendChild(nameEl);

    const existingNote = getStudentNote(s.student_id);
    if (existingNote) {
      const cue = document.createElement("span");
      cue.className = "cuePill";
      cue.textContent = `Cue: ${existingNote}`;
      info.appendChild(cue);
    }
    row.appendChild(info);

    const noteBtn = document.createElement("button");
    noteBtn.className = "secondaryBtn smallBtn";
    noteBtn.type = "button";
    noteBtn.textContent = existingNote ? "Edit hook" : "+ Add hook";
    noteBtn.addEventListener("click", () => {
      openNoteModal(activeClassId, s, () => renderResultsMissedList(missedStudents));
    });
    row.appendChild(noteBtn);

    endListEl.appendChild(row);
  }
}

function clearConfetti() {
  confettiContainer.classList.add("hidden");
  confettiContainer.textContent = "";
}

function launchConfetti() {
  confettiContainer.textContent = "";
  confettiContainer.classList.remove("hidden");
  for (let i = 0; i < 24; i++) {
    const piece = document.createElement("div");
    piece.className = `confettiPiece c${i % 8}`;
    confettiContainer.appendChild(piece);
  }
  setTimeout(clearConfetti, 2300);
}

// --- MODALS ---

let modalReturnFocus = null;
const modalCardEl = modalOverlay.querySelector(".modalCard");
if (modalCardEl && !modalCardEl.hasAttribute("tabindex")) modalCardEl.setAttribute("tabindex", "-1");

function modalFocusables() {
  return Array.from(
    modalOverlay.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

function setModalBackgroundInert(on) {
  for (const el of document.body.children) {
    if (el === modalOverlay || el.tagName === "SCRIPT") continue;
    if (on) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }
}

function afterModalOpen() {
  if (!modalReturnFocus) modalReturnFocus = document.activeElement;
  setModalBackgroundInert(true);
  const destructive = modalConfirmBtn.classList.contains("dangerBtn");
  const first = modalBodyEl.querySelector("input, select, textarea") || (destructive ? modalCancelBtn : modalConfirmBtn);
  (first || modalCardEl).focus();
}

function openConfirmModal({ title, body, confirmText = "Confirm", danger = false, onConfirm }) {
  modalTitleEl.textContent = title;
  modalBodyEl.textContent = "";
  const p = document.createElement("p");
  p.textContent = body;
  modalBodyEl.appendChild(p);
  modalConfirmBtn.textContent = confirmText;
  modalConfirmBtn.className = danger ? "primaryBtn smallBtn dangerBtn" : "primaryBtn smallBtn";
  modalConfirmHandler = onConfirm;
  modalOverlay.classList.remove("hidden");
  modalOverlay.setAttribute("aria-hidden", "false");
  afterModalOpen();
}

function openRenameModal(cls) {
  modalTitleEl.textContent = "Rename class";
  modalBodyEl.textContent = "";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "inputField";
  input.setAttribute("aria-label", "Class name");
  input.value = cls.class_name;
  modalBodyEl.appendChild(input);

  modalConfirmBtn.textContent = "Save";
  modalConfirmBtn.className = "primaryBtn smallBtn";
  modalConfirmHandler = async () => {
    const next = input.value.trim();
    if (!next) return;
    await store.renameClass(cls.class_id, next);
    if (!previewView.classList.contains("hidden")) {
      previewTitleEl.textContent = next;
    }
    if (!modeView.classList.contains("hidden")) {
      modeClassLabelEl.textContent = `${next} (${cls.students.length})`;
    }
    renderClasses();
  };
  modalOverlay.classList.remove("hidden");
  modalOverlay.setAttribute("aria-hidden", "false");
  afterModalOpen();
  input.focus();
  input.select();
}

function openNoteModal(classId, student, onSaved) {
  const cls = store.getClass(classId);
  if (!cls || !student) return;
  const existing = (cls.notes && cls.notes[student.student_id]) || "";

  modalTitleEl.textContent = `Memory hook for ${fullName(student)}`;
  modalBodyEl.textContent = "";

  const hint = document.createElement("div");
  hint.textContent =
    'A short local-only cue (e.g. "front left", "glasses", pronunciation). Shows automatically when you miss them or flip their flashcard.';
  modalBodyEl.appendChild(hint);

  const input = document.createElement("input");
  input.type = "text";
  input.className = "inputField";
  input.maxLength = 120;
  input.placeholder = "e.g. front row, glasses";
  input.id = "noteInput";
  input.setAttribute("aria-label", "Memory hook");
  input.value = existing;
  modalBodyEl.appendChild(input);

  modalConfirmBtn.textContent = "Save hook";
  modalConfirmBtn.className = "primaryBtn smallBtn";
  modalConfirmHandler = async () => {
    await store.updateStudentNote(classId, student.student_id, input.value);
    if (typeof onSaved === "function") onSaved();
  };

  modalOverlay.classList.remove("hidden");
  modalOverlay.setAttribute("aria-hidden", "false");
  afterModalOpen();
  input.focus();
  input.select();
}

function openSettingsModal() {
  modalTitleEl.textContent = "Quiz settings";
  modalBodyEl.textContent = "";

  const makeSelectRow = (labelText, currentVal, onChange) => {
    const row = document.createElement("div");
    row.className = "settingRow";
    const lbl = document.createElement("label");
    lbl.textContent = labelText;
    const sel = document.createElement("select");
    const selId = "settingSelect" + Math.random().toString(36).slice(2, 8);
    sel.id = selId;
    lbl.htmlFor = selId;
    sel.className = "settingSelect";
    for (let n = 2; n <= 8; n++) {
      const opt = document.createElement("option");
      opt.value = String(n);
      opt.textContent = String(n);
      if (n === currentVal) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener("change", () => onChange(Number(sel.value)));
    row.appendChild(lbl);
    row.appendChild(sel);
    return row;
  };

  let draftNames = settings.namesPerPhoto;
  let draftPhotos = settings.photosPerName;
  modalBodyEl.appendChild(makeSelectRow("Names per photo (classic)", draftNames, (v) => (draftNames = v)));
  modalBodyEl.appendChild(makeSelectRow("Photos per name (classic)", draftPhotos, (v) => (draftPhotos = v)));

  modalConfirmBtn.textContent = "Save";
  modalConfirmBtn.className = "primaryBtn smallBtn";
  modalConfirmHandler = () => {
    settings.namesPerPhoto = draftNames;
    settings.photosPerName = draftPhotos;
    store.saveSettings(settings);
  };
  modalOverlay.classList.remove("hidden");
  modalOverlay.setAttribute("aria-hidden", "false");
  afterModalOpen();
}

function closeModal() {
  modalOverlay.classList.add("hidden");
  modalOverlay.setAttribute("aria-hidden", "true");
  modalConfirmHandler = null;
  setModalBackgroundInert(false);
  const back = modalReturnFocus;
  modalReturnFocus = null;
  if (back && typeof back.focus === "function" && document.contains(back) && back.getClientRects().length > 0) {
    back.focus();
  } else if (feedbackContinueBtn && !feedbackContinueBtn.classList.contains("hidden")) {
    feedbackContinueBtn.focus();
  }
  resumeFeedbackAfterNote();
}

// --- EVENT WIRING ---

logoStackEl.addEventListener("click", showHomeView);

soundToggleBtn.addEventListener("click", () => {
  sound.toggleMute();
  updateSoundUi();
});

settingsBtn.addEventListener("click", openSettingsModal);
createClassBtn.addEventListener("click", showProcessView);
tryExampleBtn.addEventListener("click", loadExampleClass);

rememberToggle.addEventListener("change", async () => {
  await store.setRememberOnDevice(rememberToggle.checked);
  updateStorageUi();
});

clearSavedBtn.addEventListener("click", () => {
  openConfirmModal({
    title: "Clear all saved classes?",
    body: "This removes all saved class rosters, mastery progress, personal bests, and memory hooks from this browser.",
    confirmText: "Clear everything",
    danger: true,
    onConfirm: async () => {
      await store.clearAllSaved();
      activeClassId = null;
      updateStorageUi();
      renderClasses();
    },
  });
});

instructionsToggle.addEventListener("click", () => {
  const expanded = instructionsToggle.getAttribute("aria-expanded") === "true";
  instructionsToggle.setAttribute("aria-expanded", String(!expanded));
  instructionsDrawer.classList.toggle("hidden", expanded);
});

pdfInput.addEventListener("change", () => {
  if (pdfInput.files && pdfInput.files[0]) {
    handleSelectedFile(pdfInput.files[0]);
  }
});

dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});

dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("dragover");
});

dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) handleSelectedFile(file);
});

classNameInput.addEventListener("input", () => {
  processBtn.disabled = !pendingPdfBuffer || !classNameInput.value.trim();
});

processBtn.addEventListener("click", processPendingPdf);
backToHomeFromProcess.addEventListener("click", showHomeView);

previewRenameBtn.addEventListener("click", () => {
  const cls = store.getClass(activeClassId);
  if (cls) openRenameModal(cls);
});
previewStartBtn.addEventListener("click", showModeView);
previewHomeBtn.addEventListener("click", showHomeView);

firstNameOnlyToggle.addEventListener("change", () => {
  settings.firstNameOnly = firstNameOnlyToggle.checked;
  store.saveSettings(settings);
});

modeRosterBtn.addEventListener("click", () => {
  const cls = store.getClass(activeClassId);
  if (cls) showPreviewView(cls);
});

resetMasteryBtn.addEventListener("click", () => {
  const cls = store.getClass(activeClassId);
  if (!cls) return;
  openConfirmModal({
    title: "Reset mastery progress?",
    body: `Reset Learn Mode progress for "${cls.class_name}" back to 0?`,
    confirmText: "Reset",
    danger: true,
    onConfirm: async () => {
      await store.resetMastery(cls.class_id);
      refreshModeHeader(cls);
    },
  });
});

modeLearnBtn.addEventListener("click", () => startQuiz(MODE.LEARN));
modeShowdownBtn.addEventListener("click", () => startQuiz(MODE.SHOWDOWN));
modeFindRoomBtn.addEventListener("click", () => startQuiz(MODE.FIND_ROOM));
modeSpeedBlitzBtn.addEventListener("click", () => startQuiz(MODE.SPEED_BLITZ));
modeFlashcardsBtn.addEventListener("click", () => startQuiz(MODE.FLASHCARDS));
modeMatchPairsBtn.addEventListener("click", () => startQuiz(MODE.MATCH_PAIRS));
modeTypeNameBtn.addEventListener("click", () => startQuiz(MODE.TYPE_NAME));
modePhotoNameBtn.addEventListener("click", () => startQuiz(MODE.PHOTO_TO_NAME));
modeNamePhotoBtn.addEventListener("click", () => startQuiz(MODE.NAME_TO_PHOTO));
backToHomeFromMode.addEventListener("click", showHomeView);

// Flashcard click, buttons, and pointer swipe
flashcardCardEl.addEventListener("click", (e) => {
  if (e.target === flashcardNoteBtn || flashcardNoteBtn.contains(e.target)) return;
  if (flashPointerMoved) {
    flashPointerMoved = false;
    return;
  }
  if (!flashFlipped) flipFlashcard();
});

flashcardCardEl.addEventListener("pointerdown", (e) => {
  if (e.target === flashcardNoteBtn || flashcardNoteBtn.contains(e.target)) return;
  flashPointerStartX = e.clientX;
  flashPointerMoved = false;
});

flashcardCardEl.addEventListener("pointermove", (e) => {
  if (flashPointerStartX == null || !flashFlipped) return;
  const dx = e.clientX - flashPointerStartX;
  if (Math.abs(dx) > 12) flashPointerMoved = true;
  flashcardCardEl.classList.toggle("swipe-preview-left", dx < -40);
  flashcardCardEl.classList.toggle("swipe-preview-right", dx > 40);
});

flashcardCardEl.addEventListener("pointerup", (e) => {
  if (flashPointerStartX == null) return;
  const dx = e.clientX - flashPointerStartX;
  flashPointerStartX = null;
  flashcardCardEl.classList.remove("swipe-preview-left", "swipe-preview-right");
  if (flashFlipped && dx < -70) {
    answerFlashcard(false);
  } else if (flashFlipped && dx > 70) {
    answerFlashcard(true);
  }
});

flashcardNoteBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  if (!flashCurrent) return;
  openNoteModal(activeClassId, flashCurrent, refreshFlashcardCue);
});

flashStillBtn.addEventListener("click", () => answerFlashcard(false));
flashGotItBtn.addEventListener("click", () => answerFlashcard(true));

// Quiz inline memory hook button
quizAddNoteBtn.addEventListener("click", () => {
  if (!cueTargetStudent) return;
  pauseFeedbackForNote();
  const target = cueTargetStudent;
  openNoteModal(activeClassId, target, () => {
    showCueBar(target, true);
  });
});

// Type the Name form
typeFormEl.addEventListener("submit", handleTypeSubmit);
typeHintBtn.addEventListener("click", handleTypeHint);
typeRevealBtn.addEventListener("click", handleTypeReveal);

// Learn wave banner
nextWaveBtn.addEventListener("click", () => {
  if (!learnSession) return;
  learnSession.advanceWave();
  showNextLearnStep();
});
waveHomeBtn.addEventListener("click", showModeView);

// Quiz back button
quizBackBtn.addEventListener("click", showModeView);

// Results buttons
replayMissedBtn.addEventListener("click", () => {
  if (!wrongList.length) return;
  startQuiz(mode, wrongList.slice());
});
practiceMixupsBtn.addEventListener("click", () => startQuiz(MODE.SHOWDOWN));
restartBtn.addEventListener("click", () => startQuiz(mode));
endModeBtn.addEventListener("click", showModeView);
endHomeBtn.addEventListener("click", showHomeView);

// Modal buttons
modalCancelBtn.addEventListener("click", closeModal);
modalConfirmBtn.addEventListener("click", async () => {
  const fn = modalConfirmHandler;
  closeModal();
  if (typeof fn === "function") await fn();
});
modalOverlay.addEventListener("click", (e) => {
  if (e.target === modalOverlay) closeModal();
});

// Global keyboard shortcuts
document.addEventListener("keydown", (e) => {
  if (!modalOverlay.classList.contains("hidden")) {
    if (e.key === "Escape") closeModal();
    if (e.key === "Tab") {
      const items = modalFocusables();
      if (items.length) {
        const first = items[0];
        const last = items[items.length - 1];
        if (!modalOverlay.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && (document.activeElement === first || document.activeElement === modalCardEl)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    if (e.key === "Enter" && document.activeElement?.tagName === "INPUT") {
      e.preventDefault();
      modalConfirmBtn.click();
    }
    return;
  }

  if (quizView.classList.contains("hidden")) return;
  if (document.activeElement === typeInputEl) return;

  if (mode === MODE.FLASHCARDS && !flashcardStageEl.classList.contains("hidden")) {
    const ae = document.activeElement;
    const focusedControl = ae && ae !== document.body && ae !== flashcardCardEl ? ae.closest("button, a, input, select, textarea") : null;
    const focusOnControl = !!focusedControl && focusedControl.getClientRects().length > 0;
    if ((e.key === " " || e.key === "Enter") && focusOnControl) {
      return; // let the focused button handle its own activation
    }
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (!flashFlipped) flipFlashcard();
    } else if (e.key === "ArrowLeft" && flashFlipped) {
      e.preventDefault();
      answerFlashcard(false);
    } else if (e.key === "ArrowRight" && flashFlipped) {
      e.preventDefault();
      answerFlashcard(true);
    }
    return;
  }

  if (mode === MODE.SHOWDOWN && !showdownStageEl.classList.contains("hidden") && !lock) {
    const btns = showdownCardsEl.querySelectorAll("button:not(:disabled)");
    if ((e.key === "1" || e.key === "ArrowLeft") && btns[0]) {
      e.preventDefault();
      btns[0].click();
    } else if ((e.key === "2" || e.key === "ArrowRight") && btns[1]) {
      e.preventDefault();
      btns[1].click();
    }
    return;
  }

  if (!answersEl.classList.contains("hidden") && !lock) {
    const num = Number(e.key);
    if (num >= 1 && num <= 8) {
      const btn = answersEl.querySelectorAll("button:not(:disabled)")[num - 1];
      if (btn) {
        e.preventDefault();
        btn.click();
      }
    }
  }
});

window.addEventListener("beforeunload", () => {
  store.revokeAllUrls();
});

// Expose minimal read-only debug hook for automated parity & gameplay tests (no secrets, no network)
window.__classquizDebug = {
  getClasses: () =>
    store.listClasses().map((c) => ({
      class_id: c.class_id,
      class_name: c.class_name,
      parser: c.parser,
      errors: c.errors,
      mastery: { ...(c.mastery || {}) },
      notes: { ...(c.notes || {}) },
      blitz_best: c.blitz_best || 0,
      confusionPairs: getConfusionPairs(c.students, c.confusions).map((p) => ({
        a: p.a.student_id,
        b: p.b.student_id,
        count: p.count,
      })),
      students: c.students.map((s) => ({
        student_id: s.student_id,
        first_name: s.first_name,
        last_name: s.last_name,
        class_code: s.class_code,
        page_index: s.page_index,
        photoBytes: s.photoBlob ? s.photoBlob.size : 0,
      })),
    })),
  getQuizState: () => {
    const cur =
      mode === MODE.TYPE_NAME
        ? activeTypeStudent
        : mode === MODE.FIND_ROOM
          ? roomCurrentTarget
          : mode === MODE.FLASHCARDS
            ? flashCurrent
            : mode === MODE.SHOWDOWN
              ? showdownQueue[showdownIndex]?.target
              : mode === MODE.LEARN && activeLearnStep?.student
                ? activeLearnStep.student
                : quizQueue[currentIndex];
    return {
      mode,
      streak: mode === MODE.LEARN && learnSession ? learnSession.streak : streak,
      correctCount,
      blitzActive,
      learnWave: learnSession ? learnSession.waveNumber : 0,
      learnMastered: learnSession ? learnSession.getMasteredCount() : 0,
      learnStep: activeLearnStep
        ? {
            type: activeLearnStep.type,
            direction: activeLearnStep.direction || null,
            studentId: activeLearnStep.student?.student_id || null,
            studentIds: activeLearnStep.students?.map((s) => s.student_id) || null,
          }
        : null,
      currentStudent: cur
        ? {
            student_id: cur.student_id,
            first_name: cur.first_name,
            last_name: cur.last_name,
          }
        : null,
    };
  },
  endBlitzNow: () => {
    if (mode === MODE.SPEED_BLITZ && blitzActive) {
      finishSpeedBlitz();
    }
  },
};

// Boot
async function init() {
  updateSoundUi();
  prewarmPdfWorker();
  await store.init();
  showHomeView();
}

init();
