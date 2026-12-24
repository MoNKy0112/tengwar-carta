/* ==========================================================================
   app.js — Flujo y lógica del minijuego (ES Module)
   Importa crypto.js (verificación SHA-256 con sal) y storage.js (progreso).
   config.js y ui.js se cargan antes como scripts clásicos y exponen window.TC.

   Flujo de pantallas:
     LOCKED    -> pide el código de 6 dígitos del sello
     PLAYING   -> transcriptor palabra a palabra + Palantír + diccionario
     COMPLETED -> mensaje completo en español y opción de reiniciar
   ========================================================================== */
import { sha256WithSalt, verifyHash } from './crypto.js';
import { saveState, loadState, resetState } from './storage.js';

const { CONFIG, ui } = window.TC;
const LETTER_CONTENT = window.TC.LETTER || {};
const SETTINGS = window.TC.SETTINGS || {};
const PALANTIR_SETTINGS = SETTINGS.palantir || {};
const { LOCKED, PLAYING, COMPLETED } = ui.SCREENS;
const $ = ui.$;
const $$ = ui.$$;

function settingInteger(value, fallback, minimum) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(minimum || 0, Math.floor(number)) : fallback;
}

const MAX_PALANTIR_CHARGES = settingInteger(PALANTIR_SETTINGS.maxCharges, 3, 0);
const STARTING_PALANTIR_CHARGES = Math.min(
  MAX_PALANTIR_CHARGES,
  settingInteger(PALANTIR_SETTINGS.startingCharges, 3, 0)
);
const REVEAL_COST = settingInteger(PALANTIR_SETTINGS.costPerReveal, 1, 1);
const WORD_RECHARGE = PALANTIR_SETTINGS.rechargeByCorrectWords || {};
const TIME_RECHARGE = PALANTIR_SETTINGS.rechargeByTime || {};
const QUESTION_RECHARGE = PALANTIR_SETTINGS.rechargeByQuestion || {};
const WORDS_PER_CHARGE = settingInteger(WORD_RECHARGE.every, 3, 1);
const WORD_CHARGE_AMOUNT = settingInteger(WORD_RECHARGE.amount, 1, 1);
const WORD_RECHARGE_ENABLED = WORD_RECHARGE.enabled !== false;
const IDLE_CHARGE_MS = settingInteger(TIME_RECHARGE.intervalSeconds, 60, 1) * 1000;
const IDLE_CHARGE_AMOUNT = settingInteger(TIME_RECHARGE.amount, 1, 1);
const IDLE_RECHARGE_ENABLED = TIME_RECHARGE.enabled !== false;
const QUESTION_RECHARGE_ENABLED = QUESTION_RECHARGE.enabled !== false;
const QUESTION_CHARGE_AMOUNT = settingInteger(QUESTION_RECHARGE.amount, 1, 1);
const RECHARGE_COOLDOWN_MS = settingInteger(QUESTION_RECHARGE.cooldownSeconds, 180, 0) * 1000;
const REPEAT_QUESTIONS = PALANTIR_SETTINGS.repeatQuestionsAfterAllUsed !== false;
let triviaQuestions = [];
let rechargeQuestions = [];

/*
 * Estado de la partida. Su forma coincide exactamente con la que persiste
 * storage.js:
 *   unlocked        -> ya se superó el código del sello
 *   solvedWords     -> { [indiceDePalabra]: texto }
 *   oracleCharges   -> consultas disponibles del Palantír
 *   usedTriviaIds   -> ids de preguntas de trivia ya respondidas
 */
const state = loadState();
state.oracleCharges = Math.min(
  MAX_PALANTIR_CHARGES,
  Math.max(0, Math.floor(Number(state.oracleCharges) || 0))
);

/* Variables de sesión (no se guardan). */
let startedAt = null;
let currentScreen = LOCKED;
let streak = 0;
let oracleUses = 0;
let idleTimer = null;
let oracleCooldownTimer = null;

/* Verificación de hashes: evita comprobaciones simultáneas de una palabra y
   conserva el último texto escrito mientras la anterior sigue en curso. */
const latestChecks = new Map();
const checkingWords = new Set();
/* Cambia al reiniciar para invalidar verificaciones en vuelo. */
let gameEpoch = 0;

/** Modelos en runtime de las palabras de la carta editable. */
let models = [];

let oracle = null;

/* ------------------------------- Utilidades ------------------------------ */

function buildConfigModels() {
  const list = CONFIG && CONFIG.game && Array.isArray(CONFIG.game.words) ? CONFIG.game.words : [];
  return list.map(function (word, index) {
    const rawAnswer = word && word.answer != null ? String(word.answer) : '';
    return {
      index: index,
      hash: word && typeof word.hash === 'string' ? word.hash : '',
      answer: rawAnswer.trim().toLocaleLowerCase('es'),
      punctuation: word && typeof word.punctuation === 'string' ? word.punctuation : '',
      physicalOnly: Boolean(word && word.physicalOnly)
    };
  });
}

/* Separa la carta en palabras y conserva la puntuación final de cada una
   (coma, punto…) para dibujarla en Tengwar sin pedirla en las casillas. */
function parseLetterTokens(text) {
  return String(text == null ? '' : text)
    .split(/\s+/)
    .map(function (token) {
      const raw = token.trim();
      if (!raw) return null;
      const trailing = raw.match(/[^\p{L}\p{N}]+$/u);
      const answer = raw
        .replace(/^[^\p{L}\p{N}]+/u, '')
        .replace(/[^\p{L}\p{N}]+$/u, '')
        .toLocaleLowerCase('es');
      if (!answer) return null;
      return { answer: answer, punctuation: trailing ? trailing[0] : '' };
    })
    .filter(Boolean);
}

async function buildModels() {
  const tokens = parseLetterTokens(LETTER_CONTENT.text);
  if (!tokens.length) return buildConfigModels();

  const physicalNumbers = Array.isArray(LETTER_CONTENT.physicalWordNumbers)
    ? LETTER_CONTENT.physicalWordNumbers.map(Number).filter(function (number) {
      return Number.isInteger(number) && number > 0;
    })
    : [];
  const physicalIndexes = new Set(physicalNumbers.map(function (number) { return number - 1; }));

  return Promise.all(tokens.map(async function (token, index) {
    return {
      index: index,
      hash: await sha256WithSalt(token.answer, CONFIG.game.salt),
      answer: token.answer,
      punctuation: token.punctuation,
      physicalOnly: physicalIndexes.has(index)
    };
  }));
}

function normalizeAnswer(value) {
  return String(value == null ? '' : value).trim().toLocaleLowerCase('es');
}

/** Quita las tildes (á, é, í, ó, ú, ü) pero conserva la ñ. */
function stripTildes(value) {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0301\u0308]/g, '')
    .normalize('NFC');
}

function normalizeTyped(value) {
  return stripTildes(value).trim().toLocaleLowerCase('es');
}

/** ¿Lo escrito coincide con la palabra aunque se omitan o añadan tildes? */
function wordAccepts(word, text) {
  if (!word || word.answer == null) return false;
  return normalizeTyped(text) === normalizeTyped(word.answer);
}

/** Índices de todas las tarjetas cuya palabra coincide con la indicada. */
function equivalentWordIndexes(index) {
  const target = models[index];
  if (!target || !target.answer) return [];
  const key = normalizeAnswer(target.answer);
  return models.filter(function (word) {
    return word && word.answer && normalizeAnswer(word.answer) === key;
  }).map(function (word) {
    return word.index;
  });
}

/**
 * Descifra una palabra y todas sus apariciones repetidas en la carta.
 * @param {number} index
 * @param {{status?: string|((wordIndex:number, isTyped:boolean)=>string)}} [options]
 * @returns {number[]} índices que se han marcado como resueltos ahora
 */
function solveWord(index, options) {
  const opts = options || {};
  const target = models[index];
  if (!target || !target.answer) return [];

  const solvedNow = [];
  equivalentWordIndexes(index).forEach(function (wordIndex) {
    if (isSolved(wordIndex)) return;
    const word = models[wordIndex];
    const canonical = word.answer || target.answer;
    state.solvedWords[String(wordIndex)] = canonical;
    ui.fillWord(wordIndex, canonical);
    let status = 'Descifrada';
    if (typeof opts.status === 'function') status = opts.status(wordIndex, wordIndex === index);
    else if (typeof opts.status === 'string') status = opts.status;
    ui.setWordSolved(wordIndex, { status: status || 'Descifrada' });
    solvedNow.push(wordIndex);
  });
  return solvedNow;
}

/** Una entrada por palabra distinta pendiente de descifrar. */
function unsolvedWordGroups() {
  const seen = new Set();
  const groups = [];
  models.forEach(function (word) {
    if (!word || !word.answer) return;
    const key = normalizeAnswer(word.answer);
    if (seen.has(key)) return;
    const indexes = equivalentWordIndexes(word.index);
    if (!indexes.some(function (index) { return !isSolved(index); })) return;
    seen.add(key);
    groups.push(word);
  });
  return groups;
}

async function prepareQuestionBank(configured, options) {
  const opts = options || {};
  const label = opts.label || 'Pregunta';
  const idPrefix = opts.idPrefix || 'pregunta';
  const fallback = Array.isArray(opts.fallback) ? opts.fallback : [];
  if (!Array.isArray(configured) || !configured.length) return fallback;

  const prepared = [];
  const seenIds = new Set();
  const keys = ['A', 'B', 'C', 'D'];

  for (let index = 0; index < configured.length; index += 1) {
    const item = configured[index];
    const answers = item && Array.isArray(item.answers)
      ? item.answers.map(function (answer) { return String(answer == null ? '' : answer).trim(); })
      : [];
    const id = item && item.id ? String(item.id).trim() : idPrefix + '-' + (index + 1);
    const question = item && typeof item.question === 'string' ? item.question.trim() : '';
    const correct = item && item.correct != null ? String(item.correct).trim() : '';
    const normalizedCorrect = correct.toLocaleLowerCase('es');

    if (!id || seenIds.has(id) || !question || answers.length !== 4 || answers.some(function (answer) { return !answer; })) {
      console.warn(label + ' ignorada: revisa id, question y sus cuatro answers.', item);
      continue;
    }
    if (!answers.some(function (answer) { return answer.toLocaleLowerCase('es') === normalizedCorrect; })) {
      console.warn(label + ' ignorada: correct debe coincidir con una de las cuatro answers.', id);
      continue;
    }

    const optionsMap = {};
    keys.forEach(function (key, answerIndex) { optionsMap[key] = answers[answerIndex]; });
    try {
      prepared.push({
        id: id,
        question: question,
        options: optionsMap,
        correctHash: await sha256WithSalt(correct, CONFIG.game.salt),
        failureMessage: item.failureMessage == null ? '' : String(item.failureMessage).trim(),
        successMessage: item.successMessage == null ? '' : String(item.successMessage).trim()
      });
      seenIds.add(id);
    } catch (error) {
      console.warn('No se pudo preparar la pregunta:', id, error);
    }
  }

  if (!prepared.length) {
    console.warn('No hay preguntas válidas para ' + label.toLocaleLowerCase('es') + '; se usará el respaldo.');
    return fallback;
  }
  return prepared;
}

async function prepareTriviaQuestions() {
  const configured = Array.isArray(window.TC.PERSONAL_QUESTIONS)
    ? window.TC.PERSONAL_QUESTIONS
    : [];
  const fallback = Array.isArray(CONFIG.ORACLE_TRIVIA) ? CONFIG.ORACLE_TRIVIA : [];
  return prepareQuestionBank(configured, {
    label: 'Pregunta personal',
    idPrefix: 'pregunta-personal',
    fallback: fallback
  });
}

async function prepareRechargeQuestions() {
  const configured = Array.isArray(window.TC.RECHARGE_QUESTIONS)
    ? window.TC.RECHARGE_QUESTIONS
    : [];
  return prepareQuestionBank(configured, {
    label: 'Pregunta de recarga',
    idPrefix: 'pregunta-recarga',
    fallback: []
  });
}

function unusedQuestions(bank) {
  return bank.filter(function (item) {
    return item && item.id && state.usedTriviaIds.indexOf(item.id) === -1;
  });
}

function questionPool(bank) {
  const unused = unusedQuestions(bank);
  return unused.length || !REPEAT_QUESTIONS ? unused : bank;
}

/** Solo preguntas de recarga sin usar: estas nunca se repiten. */
function rechargeQuestionsLeft() {
  return unusedQuestions(rechargeQuestions);
}

function formatRechargeCooldown(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes + ':' + String(seconds % 60).padStart(2, '0');
}

function rechargeWaitLabel() {
  if (RECHARGE_COOLDOWN_MS <= 0) return '';
  const seconds = Math.round(RECHARGE_COOLDOWN_MS / 1000);
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return minutes + (minutes === 1 ? ' minuto' : ' minutos');
  }
  return formatRechargeCooldown(RECHARGE_COOLDOWN_MS);
}

function rechargeCooldownRemaining(now) {
  const until = Number(state.rechargeCooldownUntil) || 0;
  return Math.max(0, until - (Number.isFinite(now) ? now : Date.now()));
}

/** 'disabled' | 'exhausted' | 'cooldown' | 'ready' */
function rechargeStatus(now) {
  if (!QUESTION_RECHARGE_ENABLED) return 'disabled';
  if (!rechargeQuestionsLeft().length) return 'exhausted';
  if (rechargeCooldownRemaining(now) > 0) return 'cooldown';
  return 'ready';
}

function rechargeQuestionsAvailable(now) {
  return rechargeStatus(now) === 'ready';
}

function totalWords() {
  return models.length;
}

function isSolved(index) {
  return Object.prototype.hasOwnProperty.call(state.solvedWords, String(index));
}

function solvedCount() {
  let count = 0;
  models.forEach(function (word) {
    if (isSolved(word.index)) count += 1;
  });
  return count;
}

function formatDuration(milliseconds) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = String(Math.floor(total / 60)).padStart(2, '0');
  const seconds = String(total % 60).padStart(2, '0');
  return minutes + ':' + seconds;
}

function save() {
  if (!state.unlocked) return;
  saveState(state);
}

/* --------------------------------- Sello --------------------------------- */

function resetSealForm() {
  const form = $('#seal-form');
  if (form) form.reset();
  $$('.seal-digit').forEach(function (input) {
    input.value = '';
    input.classList.remove('is-filled');
    input.removeAttribute('aria-invalid');
  });
  const submit = $('#seal-submit');
  if (submit) submit.disabled = true;
}

function initSeal() {
  const form = $('#seal-form');
  const group = $('#seal-digits');
  const digits = $$('.seal-digit');
  const submit = $('#seal-submit');
  const hint = $('#seal-hint');
  const DEFAULT_HINT = 'Seis cifras guardan el sello.';
  if (!form || !group || !digits.length) return;

  let checking = false;

  function value() {
    return digits.map(function (input) { return input.value; }).join('');
  }

  function update() {
    const code = value();
    const complete = code.length === digits.length;

    if (submit) submit.disabled = checking || !complete;

    digits.forEach(function (input) {
      input.classList.toggle('is-filled', input.value !== '');
    });

    if (!hint || group.classList.contains('is-error')) return;

    if (code.length === 0) {
      hint.textContent = DEFAULT_HINT;
    } else if (complete) {
      hint.textContent = 'El sello está listo para abrirse.';
    } else {
      const left = digits.length - code.length;
      hint.textContent = 'Faltan ' + left + (left === 1 ? ' cifra' : ' cifras') + ' para completar el sello.';
    }
  }

  digits.forEach(function (input, index) {
    input.addEventListener('input', function () {
      input.value = input.value.replace(/\D/g, '').slice(-1);

      if (input.value && index < digits.length - 1) {
        digits[index + 1].focus();
      }

      if (group.classList.contains('is-error')) {
        ui.setSealError(false, DEFAULT_HINT);
      }
      update();
    });

    input.addEventListener('keydown', function (event) {
      if (event.key === 'Backspace' && !input.value && index > 0) {
        event.preventDefault();
        digits[index - 1].value = '';
        digits[index - 1].classList.remove('is-filled');
        digits[index - 1].focus();
        update();
      } else if (event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault();
        digits[index - 1].focus();
      } else if (event.key === 'ArrowRight' && index < digits.length - 1) {
        event.preventDefault();
        digits[index + 1].focus();
      }
    });

    input.addEventListener('focus', function () {
      input.select();
    });
  });

  group.addEventListener('paste', function (event) {
    event.preventDefault();
    const clipboard = event.clipboardData || window.clipboardData;
    const pasted = (clipboard ? clipboard.getData('text') : '').replace(/\D/g, '').slice(0, digits.length);
    if (!pasted) return;

    digits.forEach(function (input, i) {
      input.value = pasted[i] || '';
    });

    const nextIndex = Math.min(pasted.length, digits.length - 1);
    digits[nextIndex].focus();
    update();
  });

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (checking) return;

    const code = value();

    if (code.length !== digits.length) {
      ui.setSealError(true, 'El sello necesita sus seis cifras.');
      ui.shake(group);
      return;
    }

    checking = true;
    update();

    let valid = false;
    try {
      valid = await verifyHash(code, CONFIG.game.sealHash, CONFIG.game.salt);
    } catch (error) {
      console.error(error);
      checking = false;
      update();
      ui.setSealError(true, 'No se pudo verificar el sello en este navegador.');
      ui.shake(group);
      return;
    }

    checking = false;
    update();

    if (!valid) {
      ui.setSealError(true, 'El sello no cede. Escucha de nuevo el susurro de la puerta.');
      ui.shake(group);
      digits.forEach(function (input) { input.select(); });
      digits[0].focus();
      return;
    }

    ui.setSealError(false, '');
    openGate();
  });

  update();
}

function openGate() {
  state.unlocked = true;
  startedAt = null;
  streak = 0;
  save();
  ui.setSealError(false, '');
  ui.openModal('modal-tutorial');
}

function beginGameAfterTutorial() {
  ui.closeModal('modal-tutorial');
  if (currentScreen !== LOCKED || !state.unlocked) return;
  startedAt = Date.now();
  enterPlaying({ animate: true, focusCell: true });
  ui.toast('El sello cede. La carta despierta.', { tone: 'success' });
}

/* ------------------------------ Pantallas -------------------------------- */

function enterPlaying(options) {
  const opts = options || {};
  currentScreen = PLAYING;
  ui.showView(PLAYING, { animate: opts.animate !== false });
  refreshDashboard();
  startIdleTimer();

  if (opts.focusCell) {
    const wait = (ui.prefersReducedMotion() ? 0 : settingInteger(SETTINGS.ui && SETTINGS.ui.transitionMs, 240, 0)) + 40;
    window.setTimeout(function () {
      if (currentScreen === PLAYING) ui.focusFirstUnsolved();
    }, wait);
  }
}

function refreshDashboard() {
  refreshProgress();
  updateOracleUI();
  document.title = 'Tengwar · Minijuego de descifrado';
}

function refreshProgress() {
  const total = totalWords();
  ui.setProgress(total ? (solvedCount() / total) * 100 : 0);
}

/* ------------------------------ Transcriptor ----------------------------- */

function handleWordComplete(index, text) {
  validateWord(index, text);
}

async function validateWord(index, text) {
  const word = models[index];
  if (!word || isSolved(index) || currentScreen !== PLAYING) return;

  const value = String(text == null ? '' : text);
  if (!value) return;

  /* Si ya hay una comprobación en curso, se encola el texto más reciente. */
  latestChecks.set(index, value);
  if (checkingWords.has(index)) return;

  const epoch = gameEpoch;
  checkingWords.add(index);

  try {
    while (latestChecks.has(index)) {
      const current = latestChecks.get(index);
      latestChecks.delete(index);

      if (epoch !== gameEpoch || isSolved(index) || currentScreen !== PLAYING) break;

      let valid = wordAccepts(word, current);
      if (!valid && !word.answer && word.hash) {
        try {
          valid = await verifyHash(normalizeTyped(current), word.hash, CONFIG.game.salt);
        } catch (error) {
          console.error(error);
          ui.toast('No se pudo verificar la palabra en este navegador.', { tone: 'warn' });
          break;
        }
      }

      if (epoch !== gameEpoch || isSolved(index) || currentScreen !== PLAYING) break;
      /* Si el jugador cambió las letras mientras se verificaba, el bucle
         recoge el texto más reciente de la cola. */
      if (ui.getWordText(index) !== current) continue;

      if (!valid) {
        ui.setWordWrong(index, 'Revisa las letras e inténtalo de nuevo.');
        continue;
      }

      solveWord(index, {
        status: function (wordIndex, isTyped) {
          return isTyped ? 'Descifrada' : 'Descifrada también';
        }
      });
      afterWordSolved({ towardCharge: true });
      break;
    }
  } finally {
    checkingWords.delete(index);
    /* Si mientras terminaba se encoló otro texto, se procesa ahora. */
    if (epoch === gameEpoch && latestChecks.has(index) && !isSolved(index) && currentScreen === PLAYING) {
      const next = latestChecks.get(index);
      latestChecks.delete(index);
      validateWord(index, next);
    }
  }
}

/**
 * Actualiza progreso, guardado, Palantír y foco tras resolver una palabra.
 * @param {{towardCharge:boolean}} options
 */
function afterWordSolved(options) {
  const opts = options || {};
  refreshProgress();
  updateOracleUI();
  save();

  if (totalWords() > 0 && solvedCount() >= totalWords()) {
    completeGame();
    return;
  }

  startIdleTimer();

  if (opts.towardCharge && WORD_RECHARGE_ENABLED) {
    const solvedNow = Math.max(1, Number(opts.count) || 1);
    for (let i = 0; i < solvedNow; i += 1) {
      streak += 1;
      if (streak >= WORDS_PER_CHARGE) {
        streak = 0;
        grantOracleCharge('words');
      }
    }
  }

  window.setTimeout(function () {
    if (currentScreen !== PLAYING) return;
    const active = document.activeElement;
    const canMove = !active || active === document.body ||
      (typeof active.closest === 'function' && active.closest('#word-list'));
    if (canMove) ui.focusFirstUnsolved();
  }, 80);
}

/* -------------------------------- Palantír -------------------------------- */

function updateOracleUI() {
  const count = Math.max(0, Math.floor(Number(state.oracleCharges) || 0));
  const badge = $('#oracle-count');
  const button = $('#oracle-btn');
  const status = rechargeStatus();
  const cooldownText = formatRechargeCooldown(rechargeCooldownRemaining());

  if (badge) {
    badge.textContent = String(count);
    badge.setAttribute('aria-label', count === 1 ? '1 pista disponible' : count + ' pistas disponibles');
  }

  if (button) {
    button.classList.toggle('is-empty', count < REVEAL_COST);
    let detail;
    if (count >= REVEAL_COST) {
      detail = count + (count === 1 ? ' pista disponible' : ' pistas disponibles');
    } else if (status === 'ready') {
      detail = 'Sin pistas suficientes; responde una pregunta de recarga para conseguir ' +
        QUESTION_CHARGE_AMOUNT + (QUESTION_CHARGE_AMOUNT === 1 ? ' pista' : ' pistas');
    } else if (status === 'cooldown') {
      detail = 'Sin pistas suficientes; otra pregunta de recarga estará disponible en ' + cooldownText;
    } else if (status === 'exhausted') {
      detail = 'Sin pistas suficientes; ya no quedan preguntas de recarga';
    } else {
      detail = 'Sin pistas suficientes';
    }
    button.setAttribute('aria-label', 'Consultar el Palantir. ' + detail);
  }

  const hint = $('#palantir-hint');
  if (hint) {
    const rules = [];
    if (WORD_RECHARGE_ENABLED) {
      rules.push('+' + WORD_CHARGE_AMOUNT + ' cada ' + WORDS_PER_CHARGE + (WORDS_PER_CHARGE === 1 ? ' palabra correcta' : ' palabras correctas'));
    }
    if (IDLE_RECHARGE_ENABLED) {
      const seconds = IDLE_CHARGE_MS / 1000;
      rules.push('+' + IDLE_CHARGE_AMOUNT + ' cada ' + seconds + ' s');
    }
    if (status === 'ready') {
      const wait = rechargeWaitLabel();
      rules.push('+' + QUESTION_CHARGE_AMOUNT + ' por pregunta de recarga (' +
        (wait ? 'espera de ' + wait + ' entre respuestas; ' : '') +
        'quedan ' + rechargeQuestionsLeft().length + ')');
    } else if (status === 'cooldown') {
      rules.push('+' + QUESTION_CHARGE_AMOUNT + ' por pregunta de recarga (disponible en ' + cooldownText + ')');
    }
    const joined = rules.length > 1
      ? rules.slice(0, -1).join(', ') + ' o ' + rules[rules.length - 1]
      : rules[0];
    hint.textContent = joined
      ? 'El Palantir recarga pistas ' + joined + '. Máximo: ' + MAX_PALANTIR_CHARGES + '.'
      : 'Las recargas del Palantir están desactivadas.';
  }

  scheduleOracleCooldownTimer();
}

function stopOracleCooldownTimer() {
  if (oracleCooldownTimer !== null) {
    window.clearTimeout(oracleCooldownTimer);
    oracleCooldownTimer = null;
  }
}

function scheduleOracleCooldownTimer() {
  stopOracleCooldownTimer();
  const remaining = rechargeCooldownRemaining();
  if (remaining <= 0 || currentScreen !== PLAYING) return;
  oracleCooldownTimer = window.setTimeout(function () {
    oracleCooldownTimer = null;
    if (currentScreen !== PLAYING) return;
    updateOracleUI();
  }, Math.min(1000, remaining));
}

function grantOracleCharge(reason) {
  const current = Math.max(0, Math.floor(Number(state.oracleCharges) || 0));
  const amount = reason === 'idle'
    ? IDLE_CHARGE_AMOUNT
    : reason === 'question'
      ? QUESTION_CHARGE_AMOUNT
      : WORD_CHARGE_AMOUNT;
  const granted = Math.min(amount, Math.max(0, MAX_PALANTIR_CHARGES - current));
  if (!granted) return 0;

  state.oracleCharges = current + granted;
  updateOracleUI();
  save();
  ui.pulseOracle();

  const trigger = reason === 'idle'
    ? 'El Palantír recupera su luz tras la espera'
    : reason === 'question'
      ? 'Respuesta de recarga correcta'
      : 'Has descifrado ' + WORDS_PER_CHARGE + (WORDS_PER_CHARGE === 1 ? ' palabra' : ' palabras');
  ui.toast(trigger + ': +' + granted + (granted === 1 ? ' pista.' : ' pistas.'), { tone: 'success' });
  return granted;
}

function startIdleTimer() {
  stopIdleTimer();
  if (!IDLE_RECHARGE_ENABLED || currentScreen !== PLAYING) return;
  if (Math.max(0, Number(state.oracleCharges) || 0) >= MAX_PALANTIR_CHARGES) return;

  idleTimer = window.setTimeout(function () {
    idleTimer = null;
    if (currentScreen !== PLAYING) return;
    grantOracleCharge('idle');
    startIdleTimer();
  }, IDLE_CHARGE_MS);
}

function stopIdleTimer() {
  if (idleTimer !== null) {
    window.clearTimeout(idleTimer);
    idleTimer = null;
  }
}

/* --------------------------- Modal del Palantír ---------------------------- */

function initOracle() {
  const dialog = $('#modal-oracle');
  if (!dialog) return;
  const resultDialog = $('#modal-oracle-result');

  const els = {
    eyebrow: $('#oracle-eyebrow', dialog),
    title: $('#oracle-modal-title', dialog),
    lede: $('#oracle-modal-lede', dialog),
    stepTrivia: $('#oracle-step-trivia', dialog),
    chosen: $('#oracle-chosen', dialog),
    question: $('#oracle-question', dialog),
    options: $('#trivia-options', dialog),
    feedback: $('#trivia-feedback', dialog),
    confirm: $('#trivia-confirm', dialog),
    resultEyebrow: resultDialog ? $('#oracle-result-eyebrow', resultDialog) : null,
    resultTitle: resultDialog ? $('#oracle-result-title', resultDialog) : null,
    resultMessage: resultDialog ? $('#oracle-result-message', resultDialog) : null,
    resultRevealed: resultDialog ? $('#oracle-revealed', resultDialog) : null,
    resultQuestion: resultDialog ? $('#oracle-result-question', resultDialog) : null,
    resultPrimary: resultDialog ? $('#oracle-result-primary', resultDialog) : null,
    resultExit: resultDialog ? $('#oracle-result-exit', resultDialog) : null
  };

  const view = {
    mode: 'normal',
    trivia: null,
    selectedKey: null,
    checking: false,
    resultMode: null,
    completionPending: false
  };

  function remainingCharges() {
    return Math.max(0, Math.floor(Number(state.oracleCharges) || 0));
  }

  function rechargeOfferQuestion() {
    return '¿Quieres responder una pregunta de recarga para conseguir ' + QUESTION_CHARGE_AMOUNT +
      (QUESTION_CHARGE_AMOUNT === 1 ? ' pista?' : ' pistas?');
  }

  function rechargeUnavailableText(base) {
    const status = rechargeStatus();
    if (status === 'cooldown') {
      return base + ' Podrás volver a recargar respondiendo una pregunta en ' +
        formatRechargeCooldown(rechargeCooldownRemaining()) + '.';
    }
    if (status === 'exhausted') return base + ' Ya no quedan preguntas de recarga.';
    return base;
  }

  function findTriviaById(id) {
    if (!id) return null;
    const all = triviaQuestions.concat(rechargeQuestions);
    return all.find(function (item) {
      return item && item.id === id;
    }) || null;
  }

  function pickFromBank(bank, options) {
    const opts = options || {};
    const pool = opts.allowRepeat === false ? unusedQuestions(bank) : questionPool(bank);
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function setFeedback(message, tone) {
    if (!els.feedback) return;
    els.feedback.textContent = message;
    els.feedback.dataset.tone = tone || 'neutral';
  }

  function updateChosen() {
    if (!els.chosen) return;
    if (view.mode === 'recharge') {
      els.chosen.textContent = 'Pregunta de recarga · sin coste · no se repite';
      return;
    }
    const left = remainingCharges();
    els.chosen.textContent = 'Pista usada · ' + (left === 0
      ? 'sin pistas restantes'
      : left + (left === 1 ? ' pista restante' : ' pistas restantes'));
  }

  function showTriviaStep() {
    if (els.stepTrivia) els.stepTrivia.hidden = false;
    if (view.mode === 'recharge') {
      const amount = QUESTION_CHARGE_AMOUNT;
      const wait = rechargeWaitLabel();
      if (els.eyebrow) els.eyebrow.textContent = 'El Palantír se recarga';
      if (els.title) els.title.textContent = 'Consigue ' + amount + (amount === 1 ? ' pista' : ' pistas');
      if (els.lede) {
        els.lede.textContent = 'Responde esta pregunta para recuperar ' + amount +
          (amount === 1 ? ' pista' : ' pistas') + '. No gasta ninguna pista y la pregunta no se repetirá.' +
          (wait ? ' Si aciertas, la recarga por pregunta tendrá una espera de ' + wait + '.' : '');
      }
    } else {
      if (els.eyebrow) els.eyebrow.textContent = 'El Palantír pregunta';
      if (els.title) els.title.textContent = 'Responde la pregunta';
      if (els.lede) els.lede.textContent = 'Cada pregunta consume una pista. Si aciertas, el Palantír revelará entre 1 y 3 palabras al azar.';
    }
    updateChosen();
  }

  function selectOption(button) {
    if (!button || button.disabled || view.checking) return;
    const options = $$('.trivia-option', els.options);
    options.forEach(function (option) {
      option.classList.remove('is-selected');
      option.setAttribute('aria-pressed', 'false');
    });
    button.classList.add('is-selected');
    button.setAttribute('aria-pressed', 'true');
    view.selectedKey = button.dataset.optionKey || null;
    if (els.confirm) els.confirm.disabled = !view.selectedKey;
  }

  function renderTrivia(trivia) {
    if (!els.options) return;
    els.options.textContent = '';

    const keys = Object.keys(trivia.options || {});
    keys.forEach(function (key) {
      const option = document.createElement('button');
      option.className = 'trivia-option';
      option.type = 'button';
      option.dataset.optionKey = key;
      option.setAttribute('aria-pressed', 'false');

      const keyEl = document.createElement('span');
      keyEl.className = 'trivia-option__key';
      keyEl.setAttribute('aria-hidden', 'true');
      keyEl.textContent = key;

      const textEl = document.createElement('span');
      textEl.className = 'trivia-option__text';
      textEl.textContent = String(trivia.options[key]);

      option.append(keyEl, textEl);
      els.options.appendChild(option);
    });

    if (els.question) els.question.textContent = trivia.question || '';
    const first = $('.trivia-option', els.options);
    if (first) {
      window.setTimeout(function () {
        if (first.isConnected && dialog.open) first.focus({ preventScroll: true });
      }, 40);
    }
  }

  function resetTriviaUI() {
    view.selectedKey = null;
    view.checking = false;
    if (els.confirm) {
      els.confirm.disabled = true;
      els.confirm.textContent = 'Responder';
    }
    setFeedback('Elige una respuesta y pulsa «Responder».', 'neutral');
  }

  function clearRevealed() {
    if (els.resultRevealed) {
      els.resultRevealed.textContent = '';
      els.resultRevealed.hidden = true;
    }
    if (els.resultQuestion) {
      els.resultQuestion.textContent = '';
      els.resultQuestion.hidden = true;
    }
  }

  function renderRevealedWords(revealed) {
    if (!els.resultRevealed) return;
    els.resultRevealed.textContent = '';
    if (!revealed || !revealed.length) {
      els.resultRevealed.hidden = true;
      return;
    }

    revealed.forEach(function (item) {
      const article = document.createElement('article');
      article.className = 'revealed-word';

      const label = document.createElement('p');
      label.className = 'revealed-word__label';
      label.textContent = 'Palabra ' + (item.index + 1) + ' descifrada';

      const answer = document.createElement('p');
      answer.className = 'revealed-word__answer';
      answer.textContent = item.answer;

      const glyph = document.createElement('div');
      glyph.className = 'revealed-word__glyph';
      glyph.appendChild(ui.createTengwarWord(item.answer, item.punctuation));

      article.append(label, answer, glyph);

      if (item.occurrences > 1) {
        const note = document.createElement('p');
        note.className = 'revealed-word__note';
        note.textContent = 'Aparece ' + item.occurrences + ' veces en la carta; se descifraron todas.';
        article.appendChild(note);
      }

      els.resultRevealed.appendChild(article);
    });
    els.resultRevealed.hidden = false;
  }

  /** Muestra una pregunta normal y consume la pista si es nueva. La normal
   *  queda pendiente en el guardado hasta que se responde, para que no se pueda saltar.
   *  La de recarga se marca como usada al responderla (acierte o falle). */
  function presentTrivia(trivia, options) {
    const opts = options || {};
    view.mode = opts.mode === 'recharge' ? 'recharge' : 'normal';
    view.trivia = trivia;
    view.resultMode = null;
    view.completionPending = false;
    resetTriviaUI();

    if (view.mode === 'normal' && opts.consume !== false) {
      state.oracleCharges = Math.max(0, remainingCharges() - REVEAL_COST);
      oracleUses += 1;
    }
    if (view.mode === 'normal') {
      if (trivia && trivia.id && state.usedTriviaIds.indexOf(trivia.id) === -1) state.usedTriviaIds.push(trivia.id);
      state.pendingTriviaId = trivia.id;
    }
    save();
    updateOracleUI();

    renderTrivia(trivia);
    showTriviaStep();
    if (currentScreen === PLAYING) startIdleTimer();
  }

  function toastNoCharges() {
    const status = rechargeStatus();
    const recovery = [];
    if (WORD_RECHARGE_ENABLED) recovery.push(WORDS_PER_CHARGE + ' palabras correctas');
    if (IDLE_RECHARGE_ENABLED) recovery.push((IDLE_CHARGE_MS / 1000) + ' s de espera');
    let message;
    if (status === 'cooldown') {
      message = 'El Palantír se recarga: podrás responder otra pregunta de recarga en ' +
        formatRechargeCooldown(rechargeCooldownRemaining()) + '.';
      if (recovery.length) message += ' Mientras tanto, recupera pistas con ' + recovery.join(' o ') + '.';
    } else if (status === 'exhausted') {
      message = 'Ya no quedan preguntas de recarga.';
      if (recovery.length) message += ' Recupera pistas con ' + recovery.join(' o ') + '.';
    } else if (recovery.length) {
      message = 'El Palantír necesita ' + REVEAL_COST + (REVEAL_COST === 1 ? ' pista. Recupérala con ' : ' pistas. Recupéralas con ') +
        recovery.join(' o ') + '.';
    } else {
      message = 'No hay pistas disponibles y no hay preguntas de recarga configuradas.';
    }
    ui.toast(message, { tone: 'warn', duration: 5200 });
  }

  function startNormalQuestion() {
    if (remainingCharges() < REVEAL_COST) return false;
    const trivia = pickFromBank(triviaQuestions);
    if (!trivia) return false;
    presentTrivia(trivia, { mode: 'normal', consume: true });
    return true;
  }

  function startRechargeQuestion() {
    if (!rechargeQuestionsAvailable()) return false;
    const trivia = pickFromBank(rechargeQuestions, { allowRepeat: false });
    if (!trivia) return false;
    presentTrivia(trivia, { mode: 'recharge', consume: false });
    return true;
  }

  function closeResultDialog() {
    if (resultDialog && resultDialog.open) ui.closeModal(resultDialog);
    view.resultMode = null;
  }

  function finishIfComplete() {
    if (currentScreen !== PLAYING) return;
    if (!view.completionPending) return;
    if (totalWords() <= 0 || solvedCount() < totalWords()) return;
    view.completionPending = false;
    window.setTimeout(function () {
      if (currentScreen === PLAYING) completeGame();
    }, 140);
  }

  function exitResult() {
    closeResultDialog();
    ui.closeModal(dialog);
    finishIfComplete();
  }

  function revealRandomWords() {
    const groups = unsolvedWordGroups();
    if (!groups.length) return [];

    const count = Math.min(groups.length, 1 + Math.floor(Math.random() * 3));
    const pool = groups.slice();
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = pool[i];
      pool[i] = pool[j];
      pool[j] = temp;
    }

    const revealed = [];
    pool.slice(0, count).forEach(function (word) {
      const occurrences = equivalentWordIndexes(word.index).length;
      const solvedNow = solveWord(word.index, { status: 'Revelada por el Palantír' });
      if (!solvedNow.length) return;
      revealed.push({
        index: word.index,
        answer: word.answer,
        punctuation: word.punctuation || '',
        occurrences: occurrences
      });
    });

    refreshProgress();
    updateOracleUI();
    if (totalWords() > 0 && solvedCount() >= totalWords()) view.completionPending = true;
    save();
    return revealed;
  }

  /** Ventana emergente con el mensaje de acierto, fallo o recarga. */
  function showResult(mode, trivia, optionText, revealed, extra) {
    if (!resultDialog) return;

    clearRevealed();
    view.resultMode = mode;
    const left = remainingCharges();
    const extraData = extra || {};

    let eyebrowText = 'El Palantír responde';
    let titleText = 'Respuesta';
    let messageText = '';
    let messageTone = 'neutral';
    let questionText = '';
    let primaryText = 'Continuar';
    let primaryVisible = true;
    let exitText = 'Salir';
    let exitVisible = true;

    if (mode === 'success') {
      eyebrowText = 'El Palantír asiente';
      messageText = trivia.successMessage || ('El Palantír asiente: «' + optionText + '» es la respuesta.');
      messageTone = 'success';
      if (revealed.length === 1) {
        titleText = 'Palabra ' + (revealed[0].index + 1) + ' descifrada';
      } else if (revealed.length > 1) {
        titleText = revealed.length + ' palabras descifradas';
      } else {
        titleText = 'Sin palabras pendientes';
      }
      renderRevealedWords(revealed);

      if (view.completionPending) {
        questionText = 'Has descifrado todas las palabras de la carta.';
        primaryText = 'Ver el mensaje completo';
        exitVisible = false;
      } else if (!revealed.length) {
        questionText = 'No quedan palabras por revelar.';
        primaryText = 'Volver a la carta';
        exitVisible = false;
      } else if (left >= REVEAL_COST) {
        questionText = '¿Quieres usar otra pista de pregunta?';
        primaryText = 'Sí, usar otra pista';
        exitText = 'No, volver a la carta';
      } else if (rechargeQuestionsAvailable()) {
        questionText = 'No te quedan pistas. ' + rechargeOfferQuestion();
        primaryText = 'Conseguir ' + QUESTION_CHARGE_AMOUNT + (QUESTION_CHARGE_AMOUNT === 1 ? ' pista' : ' pistas');
        exitText = 'No, volver a la carta';
      } else {
        questionText = rechargeUnavailableText('No te quedan pistas.');
        primaryText = 'Volver a la carta';
        exitVisible = false;
      }
    } else if (mode === 'failure') {
      eyebrowText = 'El Palantír niega';
      titleText = 'Respuesta incorrecta';
      messageText = trivia.failureMessage || 'El Palantír niega con la cabeza: esa no es la respuesta.';
      messageTone = 'error';

      if (left >= REVEAL_COST) {
        questionText = 'Te ' + (left === 1 ? 'queda 1 pista' : 'quedan ' + left + ' pistas') +
          '. ¿Quieres usar otra oportunidad de pista o salir?';
        primaryText = 'Otra oportunidad de pista';
        exitText = 'Salir';
      } else if (rechargeQuestionsAvailable()) {
        questionText = 'No quedan pistas. ' + rechargeOfferQuestion();
        primaryText = 'Conseguir ' + QUESTION_CHARGE_AMOUNT + (QUESTION_CHARGE_AMOUNT === 1 ? ' pista' : ' pistas');
        exitText = 'Salir';
      } else {
        questionText = rechargeUnavailableText('No quedan pistas: el Palantír se apaga.');
        primaryText = 'Volver a la carta';
        exitVisible = false;
      }
    } else if (mode === 'recharge-success') {
      const granted = Math.max(0, Math.floor(Number(extraData.granted) || 0));
      const suffix = granted === 1 ? ' pista' : ' pistas';
      eyebrowText = 'El Palantír se recarga';
      titleText = granted > 0 ? granted + suffix + ' recuperada' + (granted === 1 ? '' : 's') : 'Sin pistas recuperadas';
      messageText = trivia.successMessage || ('El Palantír asiente: «' + optionText + '» es la respuesta.');
      messageTone = 'success';

      let cooldownNote = '';
      if (granted > 0) {
        if (rechargeStatus() === 'exhausted') {
          cooldownNote = ' Ya no quedan más preguntas de recarga.';
        } else if (rechargeCooldownRemaining() > 0) {
          cooldownNote = ' Podrás volver a recargar respondiendo otra pregunta en ' +
            formatRechargeCooldown(rechargeCooldownRemaining()) + '.';
        }
      }

      if (granted > 0 && left >= REVEAL_COST) {
        questionText = 'Has recuperado ' + granted + suffix + '.' + cooldownNote + ' ¿Quieres usar ' +
          (granted === 1 ? 'tu pista' : 'tus pistas') + ' en una pregunta del Palantír?';
        primaryText = granted === 1 ? 'Usar mi pista' : 'Usar mis pistas';
        exitText = 'Volver a la carta';
      } else {
        questionText = granted > 0
          ? 'Has recuperado ' + granted + suffix + '.' + cooldownNote
          : 'No se pudo recuperar ninguna pista.' + cooldownNote;
        primaryText = 'Volver a la carta';
        exitVisible = false;
      }
    } else if (mode === 'recharge-failure') {
      eyebrowText = 'El Palantír se recarga';
      titleText = 'Respuesta incorrecta';
      messageText = trivia.failureMessage || 'El Palantír niega con la cabeza: esa no es la respuesta.';
      messageTone = 'error';

      if (rechargeQuestionsAvailable()) {
        questionText = 'No se recuperó ninguna pista. ¿Quieres intentar otra pregunta de recarga?';
        primaryText = 'Otra pregunta de recarga';
        exitText = 'Salir';
      } else {
        questionText = rechargeUnavailableText('No se recuperó ninguna pista.');
        primaryText = 'Volver a la carta';
        exitVisible = false;
      }
    }

    if (els.resultEyebrow) els.resultEyebrow.textContent = eyebrowText;
    if (els.resultTitle) els.resultTitle.textContent = titleText;
    if (els.resultMessage) {
      els.resultMessage.textContent = messageText;
      els.resultMessage.dataset.tone = messageTone;
    }
    if (els.resultQuestion) {
      els.resultQuestion.textContent = questionText;
      els.resultQuestion.hidden = !questionText;
    }
    if (els.resultPrimary) {
      els.resultPrimary.hidden = !primaryVisible;
      els.resultPrimary.disabled = false;
      els.resultPrimary.textContent = primaryText;
    }
    if (els.resultExit) {
      els.resultExit.hidden = !exitVisible;
      els.resultExit.textContent = exitText;
    }

    ui.openModal(resultDialog);
    window.setTimeout(function () {
      if (!resultDialog.open || !els.resultPrimary || els.resultPrimary.hidden) {
        if (resultDialog.open && els.resultExit && !els.resultExit.hidden) {
          els.resultExit.focus({ preventScroll: true });
        }
        return;
      }
      els.resultPrimary.focus({ preventScroll: true });
    }, 40);
  }

  function handleResultPrimary() {
    const mode = view.resultMode;
    if (!mode) return;

    if (mode === 'success') {
      if (view.completionPending) {
        exitResult();
        return;
      }
      closeResultDialog();
      if (remainingCharges() >= REVEAL_COST) {
        if (!startNormalQuestion()) ui.closeModal(dialog);
      } else if (rechargeQuestionsAvailable()) {
        if (!startRechargeQuestion()) ui.closeModal(dialog);
      } else {
        ui.closeModal(dialog);
      }
      return;
    }

    if (mode === 'failure') {
      closeResultDialog();
      if (remainingCharges() >= REVEAL_COST) {
        if (!startNormalQuestion()) ui.closeModal(dialog);
      } else if (rechargeQuestionsAvailable()) {
        if (!startRechargeQuestion()) ui.closeModal(dialog);
      } else {
        ui.closeModal(dialog);
      }
      return;
    }

    if (mode === 'recharge-success') {
      closeResultDialog();
      if (remainingCharges() >= REVEAL_COST) {
        if (!startNormalQuestion()) ui.closeModal(dialog);
      } else {
        ui.closeModal(dialog);
      }
      return;
    }

    if (mode === 'recharge-failure') {
      closeResultDialog();
      if (rechargeQuestionsAvailable()) {
        if (!startRechargeQuestion()) ui.closeModal(dialog);
      } else {
        ui.closeModal(dialog);
      }
    }
  }

  async function confirmAnswer() {
    if (!els.confirm || view.checking || !view.trivia || !view.selectedKey) return;

    const trivia = view.trivia;
    const mode = view.mode;
    const answerKey = view.selectedKey;
    const selected = $('.trivia-option.is-selected', els.options);
    if (!selected) return;
    const optionText = String((trivia.options || {})[answerKey] || '');

    view.checking = true;
    let valid = false;
    try {
      valid = await verifyHash(optionText, trivia.correctHash, CONFIG.game.salt);
    } catch (error) {
      console.error(error);
      view.checking = false;
      setFeedback('No se pudo verificar la respuesta en este navegador.', 'error');
      return;
    }
    view.checking = false;

    if (view.trivia !== trivia || !dialog.open || currentScreen !== PLAYING) return;

    const options = $$('.trivia-option', els.options);
    options.forEach(function (option) {
      option.disabled = true;
      option.classList.remove('is-selected');
      if (option === selected) option.classList.add(valid ? 'is-correct' : 'is-wrong');
      option.setAttribute('aria-pressed', option === selected ? 'true' : 'false');
    });
    view.selectedKey = null;
    if (els.confirm) els.confirm.disabled = true;

    if (state.pendingTriviaId === trivia.id) state.pendingTriviaId = null;
    if (mode === 'recharge' && trivia.id && state.usedTriviaIds.indexOf(trivia.id) === -1) {
      state.usedTriviaIds.push(trivia.id);
    }
    if (valid && mode === 'recharge' && RECHARGE_COOLDOWN_MS > 0) {
      state.rechargeCooldownUntil = Date.now() + RECHARGE_COOLDOWN_MS;
    }
    save();
    updateOracleUI();

    if (valid) {
      setFeedback(trivia.successMessage || ('El Palantír asiente: «' + optionText + '».'), 'success');
      if (mode === 'recharge') {
        const granted = grantOracleCharge('question');
        showResult('recharge-success', trivia, optionText, null, { granted: granted });
      } else {
        const revealed = revealRandomWords();
        showResult('success', trivia, optionText, revealed);
      }
    } else {
      setFeedback(trivia.failureMessage || 'El Palantír niega con la cabeza: esa no es la respuesta.', 'error');
      showResult(mode === 'recharge' ? 'recharge-failure' : 'failure', trivia, optionText);
    }
  }

  /* Eventos del modal. */
  if (els.options) {
    els.options.addEventListener('click', function (event) {
      const button = event.target.closest ? event.target.closest('.trivia-option') : null;
      if (button) selectOption(button);
    });
  }

  if (els.confirm) els.confirm.addEventListener('click', confirmAnswer);

  if (resultDialog) {
    if (els.resultPrimary) els.resultPrimary.addEventListener('click', handleResultPrimary);
    if (els.resultExit) els.resultExit.addEventListener('click', exitResult);
    resultDialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      exitResult();
    });
  }

  dialog.addEventListener('close', function () {
    const pending = Boolean(state.pendingTriviaId && findTriviaById(state.pendingTriviaId));
    view.trivia = null;
    view.selectedKey = null;
    view.checking = false;
    view.resultMode = null;
    view.mode = 'normal';

    if (currentScreen !== PLAYING) return;
    if (pending) {
      ui.toast('El Palantír guarda la pregunta: vuelve para responderla.', { tone: 'info' });
    }
    window.setTimeout(function () {
      if (currentScreen !== PLAYING) return;
      const active = document.activeElement;
      if (!active || active === document.body) ui.focusFirstUnsolved();
    }, 60);
  });

  oracle = {
    open: function () {
      if (currentScreen !== PLAYING || dialog.open) return;

      updateOracleUI();
      const pending = findTriviaById(state.pendingTriviaId);
      if (pending) {
        ui.openModal(dialog);
        presentTrivia(pending, { mode: 'normal', consume: false });
        return;
      }
      if (state.pendingTriviaId) {
        state.pendingTriviaId = null;
        save();
      }

      if (remainingCharges() < REVEAL_COST) {
        if (rechargeQuestionsAvailable() && startRechargeQuestion()) {
          ui.openModal(dialog);
          return;
        }
        toastNoCharges();
        return;
      }

      if (!unsolvedWordGroups().length) {
        ui.toast('No quedan palabras por revelar.', { tone: 'info' });
        return;
      }

      if (!startNormalQuestion()) {
        ui.toast('No hay preguntas del Palantír configuradas.', { tone: 'warn' });
        return;
      }
      ui.openModal(dialog);
    }
  };
}

/* ------------------------------- Victoria -------------------------------- */

function renderCompletedScreen() {
  const raw = models.map(function (word) {
    return word.answer ? word.answer + (word.punctuation || '') : '';
  }).filter(Boolean).join(' ').trim();
  let message = 'La carta ha sido descifrada.';
  if (raw) {
    const sentence = raw.charAt(0).toLocaleUpperCase('es') + raw.slice(1);
    message = /[.!?…»"']$/.test(sentence) ? sentence : sentence + '.';
  }

  const messageEl = $('#completed-message');
  if (messageEl) messageEl.textContent = '«' + message + '»';

  const timeEl = $('#stat-time');
  if (timeEl) timeEl.textContent = formatDuration(startedAt ? Date.now() - startedAt : 0);

  const wordsEl = $('#stat-words');
  if (wordsEl) wordsEl.textContent = solvedCount() + '/' + totalWords();

  const oracleEl = $('#stat-oracle');
  if (oracleEl) oracleEl.textContent = String(oracleUses);
}

function completeGame() {
  if (currentScreen === COMPLETED) return;

  stopIdleTimer();
  stopOracleCooldownTimer();
  gameEpoch += 1;
  latestChecks.clear();
  currentScreen = COMPLETED;
  save();

  ui.setSheet(false);
  ui.closeModal('modal-oracle-result');
  ui.closeModal('modal-oracle');
  renderCompletedScreen();
  ui.showView(COMPLETED, { animate: true });
}

function shareResult() {
  const elapsed = startedAt ? Date.now() - startedAt : 0;
  const text = 'He descifrado la carta en Tengwar en ' +
    formatDuration(elapsed) + '.';
  const title = 'Tengwar · Minijuego de descifrado';

  if (window.navigator && typeof window.navigator.share === 'function') {
    window.navigator.share({ title: title, text: text }).catch(function () {
      /* el usuario canceló el diálogo */
    });
    return;
  }

  if (window.navigator && window.navigator.clipboard && window.navigator.clipboard.writeText) {
    window.navigator.clipboard.writeText(text).then(function () {
      ui.toast('Resultado copiado al portapapeles.', { tone: 'success' });
    }).catch(function () {
      ui.toast(text);
    });
    return;
  }

  ui.toast(text);
}

/* ------------------------------- Reinicio -------------------------------- */

function restart() {
  stopIdleTimer();
  stopOracleCooldownTimer();
  gameEpoch += 1;
  latestChecks.clear();

  Object.assign(state, resetState(), {
    oracleCharges: STARTING_PALANTIR_CHARGES
  });
  startedAt = null;
  streak = 0;
  oracleUses = 0;

  ui.closeModal('modal-oracle-result');
  ui.closeModal('modal-oracle');
  ui.closeModal('modal-confirm');
  ui.closeModal('modal-tutorial');
  ui.resetTranscriptor();
  resetSealForm();
  ui.setSealError(false, 'Seis cifras guardan el sello.');
  ui.setSheet(false);

  currentScreen = LOCKED;
  updateOracleUI();
  refreshProgress();
  ui.setProgress(0);
  ui.showView(LOCKED, { animate: true });
  ui.toast('El sello vuelve a cerrarse.', { tone: 'info' });
}

/* ------------------------------ Ayuda contextual -------------------------- */

function showContextHelp() {
  const title = $('#help-title');
  const summary = $('#help-summary');
  const stepsList = $('#help-steps');
  const dialog = $('#modal-help');
  if (!title || !summary || !stepsList || !dialog) return;

  function present(heading, description, steps) {
    title.textContent = heading;
    summary.textContent = description;
    stepsList.textContent = '';
    steps.forEach(function (text) {
      const item = document.createElement('li');
      item.textContent = text;
      stepsList.appendChild(item);
    });
    ui.openModal(dialog);
  }

  const oracleResult = $('#modal-oracle-result');
  if (oracleResult && oracleResult.open) {
    const resultTitle = $('#oracle-result-title');
    const heading = resultTitle ? resultTitle.textContent : '';
    const wrong = /incorrecta/i.test(heading);
    const recovered = /recuperada/i.test(heading);
    const revealed = /descifrada/i.test(heading);

    if (revealed) {
      present('Palabras descifradas', 'Has acertado la pregunta y el Palantír ha revelado entre 1 y 3 palabras al azar.', [
        'Cada palabra muestra su inscripción en Tengwar y su lectura en español.',
        'Si la palabra aparecía varias veces en la carta, todas sus apariciones quedan descifradas.',
        'Pulsa «Sí, usar otra pista» para responder otra pregunta (gastando otra pista) o «No, volver a la carta» para salir.',
        'Si ya no quedan pistas, puedes conseguir ' + QUESTION_CHARGE_AMOUNT + ' respondiendo una pregunta de recarga (con una espera de ' + (rechargeWaitLabel() || '0 minutos') + ' entre recargas).'
      ]);
      return;
    }

    if (recovered) {
      present('Pistas recuperadas', 'Has respondido bien la pregunta de recarga y has ganado ' + QUESTION_CHARGE_AMOUNT + ' pistas sin gastar ninguna.', [
        'Pulsa «Usar ' + (QUESTION_CHARGE_AMOUNT === 1 ? 'mi pista' : 'mis pistas') + '» para gastarlas en preguntas normales del Palantír.',
        'Cada pregunta revelará entre 1 y 3 palabras aleatorias si aciertas.',
        'La pregunta de recarga se descarta y no vuelve a salir; la próxima recarga por pregunta estará disponible tras una espera de ' + (rechargeWaitLabel() || '0 minutos') + '.',
        'Si eliges «Volver a la carta», las pistas quedan guardadas para cuando quieras usarlas.'
      ]);
      return;
    }

    present('Resultado de la pregunta', wrong
      ? 'La respuesta no era correcta y la pista ya se consumió al mostrarse la pregunta.'
      : 'La respuesta es correcta.', wrong ? [
        'Si aún te quedan pistas, elige «Otra oportunidad de pista» para gastar otra y recibir una pregunta nueva.',
        'Si no te quedan pistas, «Conseguir ' + QUESTION_CHARGE_AMOUNT + ' pistas» abre una pregunta de recarga distinta que no gasta pistas.',
        'Si eliges «Salir» o «Volver a la carta», el Palantír se cierra sin revelar palabras.'
      ] : [
        'El Palantír revela entre 1 y 3 palabras al azar que aún estaban sin descifrar.',
        'Puedes usar otra pista de pregunta o volver a la carta.'
      ]);
    return;
  }

  const oracleDialog = $('#modal-oracle');
  if (oracleDialog && oracleDialog.open) {
    const chosen = $('#oracle-chosen');
    const isRecharge = chosen && /recarga/i.test(chosen.textContent);
    if (isRecharge) {
      present('Pregunta de recarga', 'Respondes una pregunta de recarga porque no te quedan pistas. Esta pregunta no gasta pistas: si aciertas, ganas ' + QUESTION_CHARGE_AMOUNT + ' pistas.', [
        'Selecciona una de las cuatro opciones y pulsa «Responder».',
        'Si aciertas, podrás usar las ' + QUESTION_CHARGE_AMOUNT + ' pistas recuperadas en preguntas normales del Palantír.',
        'Cada pregunta de recarga se descarta al responderla y no se repite. Si aciertas, comienza una espera de ' + (rechargeWaitLabel() || '0 minutos') + ' antes de poder responder otra; si fallas, puedes intentarlo con otra si quedan.',
        'Cuando se agoten todas las preguntas de recarga, ya no se podrá recargar pistas por este método.'
      ]);
      return;
    }

    present('Ayuda con la pregunta', 'Cada pregunta del Palantír consume una pista en cuanto se muestra. Si cierras el Palantír sin responder, la misma pregunta seguirá pendiente al volver.', [
      'Selecciona una de las opciones y pulsa «Responder».',
      'Si fallas, la pista queda gastada y se abre una ventana con el resultado: podrás gastar otra pista para una pregunta nueva, conseguir ' + QUESTION_CHARGE_AMOUNT + ' respondiendo una pregunta de recarga o salir.',
      'Si aciertas, el Palantír revela entre 1 y 3 palabras aleatorias al azar y te muestra su Tengwar y su lectura en español.'
    ]);
    return;
  }

  if (currentScreen === LOCKED) {
    const sealHint = $('#seal-hint');
    const sealGroup = $('#seal-digits');
    const hasError = sealGroup && sealGroup.classList.contains('is-error');
    const description = hasError && sealHint
      ? sealHint.textContent.trim()
      : 'El sello está cerrado. Para empezar, introduce el código de seis cifras que aparece en la pantalla.';
    present('Abre el sello', description, [
      'Escribe una cifra en cada casilla; el cursor avanza automáticamente.',
      'Cuando las seis casillas estén completas, pulsa «Abrir el sello».',
      'Si el código no funciona, revisa las cifras y vuelve a intentarlo.'
    ]);
    return;
  }

  if (currentScreen === COMPLETED) {
    present('La carta está descifrada', 'Has llegado al final de la carta.', [
      'Lee el mensaje completo que aparece en pantalla.',
      'Puedes compartir el resultado o reiniciar la partida para jugar de nuevo.'
    ]);
    return;
  }

  if (document.body.classList.contains('is-sheet-open')) {
    present('Ayuda con el glosario', 'El glosario relaciona cada Tengwar con su nombre y una equivalencia orientativa en español.', [
      'Usa el buscador para probar una letra española o el nombre de un signo.',
      'Compara la forma Tengwar de la tabla con la palabra de la carta.',
      'Cierra el panel con la «×», con el botón del glosario o tocando fuera; después continúa en las casillas de la carta.'
    ]);
    return;
  }

  const activeBox = document.activeElement && document.activeElement.closest
    ? document.activeElement.closest('.letter-box')
    : null;
  const wrongCard = $('.word-card.is-wrong');
  const card = (activeBox && activeBox.closest('.word-card')) || wrongCard;

  if (card) {
    const wordIndex = Number(card.dataset.wordIndex);
    const wordNumber = wordIndex + 1;
    const boxes = $$('.letter-box', card);
    const activeIndex = activeBox ? Number(activeBox.dataset.letterIndex) : -1;
    const isPhysical = card.dataset.physical === 'true';
    const status = $('.word-card__status', card);
    const hasWrong = card.classList.contains('is-wrong');
    const description = hasWrong && status && status.textContent.trim()
      ? 'La palabra ' + wordNumber + ': ' + status.textContent.trim()
      : (activeBox
        ? 'Estás en la palabra ' + wordNumber + (activeIndex >= 0 ? ', casilla ' + (activeIndex + 1) + ' de ' + boxes.length : '') + '.'
        : 'La palabra ' + wordNumber + ' necesita una revisión.');
    const steps = isPhysical
      ? [
          'Consulta la palabra ' + wordNumber + ' en tu carta física y copia su lectura, una letra por casilla.',
          'El cursor avanza al escribir; para corregir, vuelve a la casilla y cambia la letra.',
          'Al completar la palabra se comprobará automáticamente. Si no coincide, revisa las letras marcadas.'
        ]
      : [
          'Lee los signos Tengwar de la palabra ' + wordNumber + ' y escribe su lectura en español, una letra por casilla.',
          'El cursor avanza automáticamente; puedes usar Retroceso para corregir la casilla anterior.',
          'Al completar la palabra se comprobará automáticamente. Si aparece un error, revisa y cambia las letras.'
        ];
    if (!hasWrong && activeBox) steps.unshift('La casilla activa es la ' + (activeIndex + 1) + ' de ' + boxes.length + '.');
    steps.push('Si necesitas una equivalencia, abre el glosario con su icono en la cabecera. El Palantír es opcional; el número de pistas disponibles aparece en su botón.');
    present('Sigue con la palabra ' + wordNumber, description, steps);
    return;
  }

  const charges = Math.max(0, Math.floor(Number(state.oracleCharges) || 0));
  const rechargeMethods = [];
  if (WORD_RECHARGE_ENABLED) rechargeMethods.push(WORDS_PER_CHARGE + (WORDS_PER_CHARGE === 1 ? ' palabra correcta' : ' palabras correctas'));
  if (IDLE_RECHARGE_ENABLED) rechargeMethods.push((IDLE_CHARGE_MS / 1000) + ' segundos');
  const rechargeState = rechargeStatus();
  if (rechargeState === 'ready') {
    rechargeMethods.push('respondiendo una pregunta de recarga (+' + QUESTION_CHARGE_AMOUNT + ' pistas, con una espera de ' + (rechargeWaitLabel() || '0 minutos') + ' entre recargas)');
  } else if (rechargeState === 'cooldown') {
    rechargeMethods.push('esperando ' + formatRechargeCooldown(rechargeCooldownRemaining()) + ' para responder otra pregunta de recarga (+' + QUESTION_CHARGE_AMOUNT + ' pistas)');
  }
  const palantirStep = charges > 0
    ? 'Tienes ' + charges + (charges === 1 ? ' pista del Palantir disponible.' : ' pistas del Palantir disponibles.') + ' Responde una pregunta y, si aciertas, el Palantír revelará entre 1 y 3 palabras al azar.'
    : (rechargeMethods.length
      ? 'No tienes pistas disponibles. Recupera pistas con ' + rechargeMethods.join(', o ') + '.'
      : 'No tienes pistas disponibles y no quedan recargas disponibles.');
  present('Continúa descifrando', 'Llevas ' + solvedCount() + ' de ' + totalWords() + ' palabras resueltas.', [
    'Escribe en español la lectura de cada palabra Tengwar, una letra por casilla; las casillas se validan al completarse, las tildes son opcionales y las palabras repetidas se descifran a la vez.',
    'Abre el glosario con su icono en la cabecera si necesitas buscar un signo; el botón del Palantir está siempre visible arriba.',
    palantirStep
  ]);
}

/* ------------------------------ Inicialización ---------------------------- */

function initGame() {
  const oracleButton = $('#oracle-btn');
  if (oracleButton) {
    oracleButton.addEventListener('click', function () {
      if (oracle) oracle.open();
    });
  }

  const fab = $('#dict-fab');
  if (fab) fab.addEventListener('click', ui.toggleSheet);

  const closeButton = $('#dict-close');
  if (closeButton) closeButton.addEventListener('click', function () { ui.setSheet(false); });

  const dictionaryHelp = $('#dict-help');
  if (dictionaryHelp) dictionaryHelp.addEventListener('click', showContextHelp);

  const backdrop = $('#sheet-backdrop');
  if (backdrop) backdrop.addEventListener('click', function () { ui.setSheet(false); });

  const restartButton = $('#btn-restart');
  if (restartButton) restartButton.addEventListener('click', function () { restart(); });

  const completedRestart = $('#completed-restart');
  if (completedRestart) completedRestart.addEventListener('click', function () { restart(); });

  const footerReset = $('#footer-reset');
  if (footerReset) {
    footerReset.addEventListener('click', function () {
      ui.openModal('modal-confirm');
    });
  }

  const confirmReset = $('#confirm-reset');
  if (confirmReset) {
    confirmReset.addEventListener('click', function () {
      ui.closeModal('modal-confirm');
      restart();
    });
  }

  const completedShare = $('#completed-share');
  if (completedShare) completedShare.addEventListener('click', shareResult);

  const tutorialStart = $('#tutorial-start');
  const tutorialSkip = $('#tutorial-skip');
  const tutorialDialog = $('#modal-tutorial');
  if (tutorialStart) tutorialStart.addEventListener('click', beginGameAfterTutorial);
  if (tutorialSkip) tutorialSkip.addEventListener('click', beginGameAfterTutorial);
  if (tutorialDialog) {
    tutorialDialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      beginGameAfterTutorial();
    });
  }

  const openTutorial = $('#help-open-tutorial');
  if (openTutorial) openTutorial.addEventListener('click', function () { ui.openModal('modal-tutorial'); });

  const helpButton = $('#btn-help');
  if (helpButton) helpButton.addEventListener('click', showContextHelp);

  const oracleHelp = $('#oracle-help');
  if (oracleHelp) oracleHelp.addEventListener('click', showContextHelp);

  updateOracleUI();
  refreshProgress();
}

function initGlobalKeys() {
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && document.body.classList.contains('is-sheet-open')) {
      ui.setSheet(false);
    }
  });

  document.addEventListener('keydown', ui.trapSheetFocus);

  $$('.modal [data-close]').forEach(function (button) {
    button.addEventListener('click', function () {
      ui.closeModal(button.closest('dialog'));
    });
  });
}

async function restore() {
  if (!state.unlocked) {
    currentScreen = LOCKED;
    ui.showView(LOCKED, { animate: false, focus: false });
    refreshDashboard();
    return;
  }

  /* Revalida las palabras guardadas contra los hashes actuales de config.js. */
  const clean = {};
  let verifyFailed = false;

  for (const key of Object.keys(state.solvedWords)) {
    if (!/^\d+$/.test(key)) continue;
    const index = Number(key);
    const word = models[index];
    if (!word || !word.answer || !word.hash) continue;

    const written = state.solvedWords[key];
    let valid = wordAccepts(word, written);
    if (!valid) {
      try {
        valid = await verifyHash(written, word.hash, CONFIG.game.salt);
      } catch (error) {
        console.error(error);
        verifyFailed = true;
        break;
      }
    }
    if (!valid) continue;

    clean[key] = word.answer;
    ui.fillWord(index, clean[key]);
    ui.setWordSolved(index, { status: 'Descifrada' });
  }

  /* Propaga las palabras guardadas a todas sus apariciones repetidas. */
  Object.keys(clean).forEach(function (key) {
    const index = Number(key);
    equivalentWordIndexes(index).forEach(function (sibling) {
      if (clean[String(sibling)] || !models[sibling] || !models[sibling].answer) return;
      clean[String(sibling)] = models[sibling].answer;
      ui.fillWord(sibling, clean[String(sibling)]);
      ui.setWordSolved(sibling, { status: 'Descifrada' });
    });
  });

  const changed = JSON.stringify(clean) !== JSON.stringify(state.solvedWords);
  state.solvedWords = clean;
  if (changed && !verifyFailed) save();
  if (verifyFailed) {
    ui.toast('No se pudo verificar el progreso guardado en este navegador.', { tone: 'warn' });
  }

  startedAt = Date.now();
  streak = 0;
  oracleUses = 0;

  if (totalWords() > 0 && solvedCount() >= totalWords()) {
    currentScreen = COMPLETED;
    refreshDashboard();
    renderCompletedScreen();
    ui.showView(COMPLETED, { animate: false, focus: false });
    return;
  }

  enterPlaying({ animate: false, focusCell: true });
}

async function init() {
  ui.initViewportReveal();
  ui.initDictionary();
  ui.initTutorialExamples();
  models = await buildModels();
  ui.initTranscriptor(models, {
    onWordComplete: handleWordComplete
  });
  triviaQuestions = await prepareTriviaQuestions();
  rechargeQuestions = await prepareRechargeQuestions();
  initSeal();
  initOracle();
  initGame();
  initGlobalKeys();
  ui.syncDictionaryMode();

  await restore();

  window.addEventListener('resize', ui.syncDictionaryMode);
  window.addEventListener('orientationchange', ui.syncDictionaryMode);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { init().catch(console.error); });
} else {
  init().catch(console.error);
}

/* Punto de entrada público para pruebas y depuración. */
window.TC.app = {
  restart: restart,
  completeGame: completeGame,
  get state() { return state; },
  get screen() { return currentScreen; },
  get models() { return models.slice(); },
  get streak() { return streak; },
  get triviaQuestions() { return triviaQuestions.slice(); },
  get rechargeQuestions() { return rechargeQuestions.slice(); },
  stripTildes: stripTildes,
  wordAccepts: wordAccepts
};
