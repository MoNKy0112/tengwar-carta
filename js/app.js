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
const WORDS_PER_CHARGE = settingInteger(WORD_RECHARGE.every, 3, 1);
const WORD_CHARGE_AMOUNT = settingInteger(WORD_RECHARGE.amount, 1, 1);
const WORD_RECHARGE_ENABLED = WORD_RECHARGE.enabled !== false;
const IDLE_CHARGE_MS = settingInteger(TIME_RECHARGE.intervalSeconds, 60, 1) * 1000;
const IDLE_CHARGE_AMOUNT = settingInteger(TIME_RECHARGE.amount, 1, 1);
const IDLE_RECHARGE_ENABLED = TIME_RECHARGE.enabled !== false;
const REPEAT_QUESTIONS = PALANTIR_SETTINGS.repeatQuestionsAfterAllUsed !== false;
let triviaQuestions = [];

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

function letterTitle() {
  return String(LETTER_CONTENT.title || (CONFIG.game && CONFIG.game.title) || 'La Carta');
}

function letterChapter() {
  return String(LETTER_CONTENT.chapter || (CONFIG.game && CONFIG.game.chapter) || '');
}

async function prepareTriviaQuestions() {
  const configured = Array.isArray(window.TC.PERSONAL_QUESTIONS)
    ? window.TC.PERSONAL_QUESTIONS
    : [];
  const fallback = Array.isArray(CONFIG.ORACLE_TRIVIA) ? CONFIG.ORACLE_TRIVIA : [];
  if (!configured.length) return fallback;

  const prepared = [];
  const seenIds = new Set();
  const keys = ['A', 'B', 'C', 'D'];

  for (let index = 0; index < configured.length; index += 1) {
    const item = configured[index];
    const answers = item && Array.isArray(item.answers)
      ? item.answers.map(function (answer) { return String(answer == null ? '' : answer).trim(); })
      : [];
    const id = item && item.id ? String(item.id).trim() : 'pregunta-personal-' + (index + 1);
    const question = item && typeof item.question === 'string' ? item.question.trim() : '';
    const correct = item && item.correct != null ? String(item.correct).trim() : '';
    const normalizedCorrect = correct.toLocaleLowerCase('es');

    if (!id || seenIds.has(id) || !question || answers.length !== 4 || answers.some(function (answer) { return !answer; })) {
      console.warn('Pregunta personal ignorada: revisa id, question y sus cuatro answers.', item);
      continue;
    }
    if (!answers.some(function (answer) { return answer.toLocaleLowerCase('es') === normalizedCorrect; })) {
      console.warn('Pregunta personal ignorada: correct debe coincidir con una de las cuatro answers.', id);
      continue;
    }

    const options = {};
    keys.forEach(function (key, answerIndex) { options[key] = answers[answerIndex]; });
    try {
      prepared.push({
        id: id,
        question: question,
        options: options,
        correctHash: await sha256WithSalt(correct, CONFIG.game.salt),
        failureMessage: item.failureMessage == null ? '' : String(item.failureMessage).trim(),
        successMessage: item.successMessage == null ? '' : String(item.successMessage).trim()
      });
      seenIds.add(id);
    } catch (error) {
      console.warn('No se pudo preparar la pregunta personal:', id, error);
    }
  }

  if (!prepared.length) {
    console.warn('No hay preguntas personales válidas; se usarán las preguntas de demostración.');
    return fallback;
  }
  return prepared;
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
  const DEFAULT_HINT = 'Seis cifras guardan la Puerta Oeste.';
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

  const eyebrow = $('#letter-eyebrow');
  const title = $('#letter-title');
  const meta = $('#letter-meta');
  const brandSubtitle = $('#brand-subtitle');
  if (eyebrow) eyebrow.textContent = letterChapter();
  if (title) title.textContent = letterTitle();
  if (brandSubtitle) brandSubtitle.textContent = letterTitle();
  document.title = letterTitle() + ' · Minijuego de descifrado';
  if (meta) {
    const total = totalWords();
    meta.textContent = total + (total === 1 ? ' palabra' : ' palabras') + ' · transcripción';
  }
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

      let valid = false;
      try {
        valid = await verifyHash(current, word.hash, CONFIG.game.salt);
      } catch (error) {
        console.error(error);
        ui.toast('No se pudo verificar la palabra en este navegador.', { tone: 'warn' });
        break;
      }

      if (epoch !== gameEpoch || isSolved(index) || currentScreen !== PLAYING) break;
      /* Si el jugador cambió las letras mientras se verificaba, el bucle
         recoge el texto más reciente de la cola. */
      if (ui.getWordText(index) !== current) continue;

      if (!valid) {
        ui.setWordWrong(index, 'Revisa las letras e inténtalo de nuevo.');
        continue;
      }

      const canonical = word.answer || current.trim().toLowerCase();
      state.solvedWords[String(index)] = canonical;
      ui.fillWord(index, canonical);
      ui.setWordSolved(index, { status: 'Descifrada' });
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
    streak += 1;
    if (streak >= WORDS_PER_CHARGE) {
      streak = 0;
      grantOracleCharge('words');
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

  if (badge) {
    badge.textContent = String(count);
    badge.setAttribute('aria-label', count === 1 ? '1 pista disponible' : count + ' pistas disponibles');
  }

  if (button) {
    button.classList.toggle('is-empty', count < REVEAL_COST);
    const detail = count < REVEAL_COST
      ? 'Sin pistas suficientes'
      : count + (count === 1 ? ' pista disponible' : ' pistas disponibles');
    button.setAttribute('aria-label', 'Consultar el Palantír. ' + detail);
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
    hint.textContent = rules.length
      ? 'El Palantír recarga pistas ' + rules.join(' o ') + '. Máximo: ' + MAX_PALANTIR_CHARGES + '.'
      : 'Las recargas del Palantír están desactivadas.';
  }
}

function grantOracleCharge(reason) {
  const current = Math.max(0, Math.floor(Number(state.oracleCharges) || 0));
  const amount = reason === 'idle' ? IDLE_CHARGE_AMOUNT : WORD_CHARGE_AMOUNT;
  const granted = Math.min(amount, Math.max(0, MAX_PALANTIR_CHARGES - current));
  if (!granted) return 0;

  state.oracleCharges = current + granted;
  updateOracleUI();
  save();
  ui.pulseOracle();

  const trigger = reason === 'idle'
    ? 'El Palantír recupera su luz tras la espera'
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
    stepWord: $('#oracle-step-word', dialog),
    stepTrivia: $('#oracle-step-trivia', dialog),
    words: $('#oracle-words', dialog),
    chosen: $('#oracle-chosen', dialog),
    question: $('#oracle-question', dialog),
    options: $('#trivia-options', dialog),
    feedback: $('#trivia-feedback', dialog),
    confirm: $('#trivia-confirm', dialog),
    resultEyebrow: resultDialog ? $('#oracle-result-eyebrow', resultDialog) : null,
    resultTitle: resultDialog ? $('#oracle-result-title', resultDialog) : null,
    resultMessage: resultDialog ? $('#oracle-result-message', resultDialog) : null,
    resultPrimary: resultDialog ? $('#oracle-result-primary', resultDialog) : null,
    resultExit: resultDialog ? $('#oracle-result-exit', resultDialog) : null
  };

  const view = {
    step: 'trivia',
    wordIndex: null,
    trivia: null,
    selectedKey: null,
    checking: false,
    resultMode: null
  };
  let resultTimer = null;

  function remainingCharges() {
    return Math.max(0, Math.floor(Number(state.oracleCharges) || 0));
  }

  function triviaPool() {
    const unused = triviaQuestions.filter(function (item) {
      return item && item.id && state.usedTriviaIds.indexOf(item.id) === -1;
    });
    return unused.length || !REPEAT_QUESTIONS ? unused : triviaQuestions;
  }

  function findTriviaById(id) {
    if (!id) return null;
    return triviaQuestions.find(function (item) {
      return item && item.id === id;
    }) || null;
  }

  function setFeedback(message, tone) {
    if (!els.feedback) return;
    els.feedback.textContent = message;
    els.feedback.dataset.tone = tone || 'neutral';
  }

  function showStep(step) {
    view.step = step;
    if (els.stepWord) els.stepWord.hidden = step !== 'word';
    if (els.stepTrivia) els.stepTrivia.hidden = step !== 'trivia';

    if (step === 'word') {
      if (els.eyebrow) els.eyebrow.textContent = 'El Palantír responde';
      if (els.title) els.title.textContent = 'Elige una palabra';
      if (els.lede) els.lede.textContent = 'Acierto confirmado. Elige qué palabra quieres que el Palantír revele.';
    } else {
      if (els.eyebrow) els.eyebrow.textContent = 'El Palantír pregunta';
      if (els.title) els.title.textContent = 'Responde la pregunta';
      if (els.lede) els.lede.textContent = 'Cada pregunta consume una pista. Si aciertas, después eliges qué palabra revelar.';
    }
  }

  function updateChosen() {
    if (!els.chosen) return;
    const left = remainingCharges();
    els.chosen.textContent = 'Pista usada · ' + (left === 0
      ? 'sin pistas restantes'
      : left + (left === 1 ? ' pista restante' : ' pistas restantes'));
  }

  function renderWordChoices() {
    if (!els.words) return;
    els.words.textContent = '';

    models.filter(function (word) {
      return word.answer && !isSolved(word.index);
    }).forEach(function (word) {
      const count = Array.from(word.answer).length;
      const button = document.createElement('button');
      button.className = 'oracle-word' + (word.physicalOnly ? ' oracle-word--physical' : '');
      button.type = 'button';
      button.dataset.wordIndex = String(word.index);

      const num = document.createElement('span');
      num.className = 'oracle-word__num';
      num.textContent = 'Palabra ' + (word.index + 1);

      const meta = document.createElement('span');
      meta.className = 'oracle-word__meta';
      meta.textContent = (word.physicalOnly ? 'Carta física · ' : '') + count + (count === 1 ? ' letra' : ' letras');

      button.append(num, meta);
      els.words.appendChild(button);
    });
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

  function clearResultTimer() {
    if (resultTimer !== null) {
      window.clearTimeout(resultTimer);
      resultTimer = null;
    }
  }

  /** Muestra una pregunta y consume la pista si es nueva. La pregunta queda
   *  pendiente en el guardado hasta que se responde, para que no se pueda saltar. */
  function presentTrivia(trivia, shouldConsume) {
    clearResultTimer();
    view.trivia = trivia;
    view.wordIndex = null;
    view.resultMode = null;
    resetTriviaUI();

    if (shouldConsume) {
      state.oracleCharges = Math.max(0, remainingCharges() - REVEAL_COST);
      oracleUses += 1;
    }
    if (state.usedTriviaIds.indexOf(trivia.id) === -1) state.usedTriviaIds.push(trivia.id);
    state.pendingTriviaId = trivia.id;
    save();
    updateOracleUI();

    renderTrivia(trivia);
    showStep('trivia');
    updateChosen();
    if (currentScreen === PLAYING) startIdleTimer();
  }

  function toastNoCharges() {
    const recovery = [];
    if (WORD_RECHARGE_ENABLED) recovery.push(WORDS_PER_CHARGE + ' palabras correctas');
    if (IDLE_RECHARGE_ENABLED) recovery.push((IDLE_CHARGE_MS / 1000) + ' s de espera');
    ui.toast(
      recovery.length
        ? 'El Palantír necesita ' + REVEAL_COST + (REVEAL_COST === 1 ? ' pista. Recupérala con ' : ' pistas. Recupéralas con ') + recovery.join(' o ') + '.'
        : 'No hay pistas disponibles y las recargas están desactivadas en settings.js.',
      { tone: 'warn', duration: 4400 }
    );
  }

  function startNewQuestion() {
    if (remainingCharges() < REVEAL_COST) {
      toastNoCharges();
      return false;
    }
    const pool = triviaPool();
    if (!pool.length) {
      ui.toast('No hay preguntas del Palantír configuradas.', { tone: 'warn' });
      return false;
    }
    const trivia = pool[Math.floor(Math.random() * pool.length)];
    presentTrivia(trivia, true);
    return true;
  }

  function closeResultDialog() {
    clearResultTimer();
    if (resultDialog && resultDialog.open) ui.closeModal(resultDialog);
    view.resultMode = null;
  }

  function openWordStep() {
    if (currentScreen !== PLAYING) return;
    view.trivia = null;
    view.wordIndex = null;
    renderWordChoices();
    showStep('word');
    if (els.words && !$('.oracle-word', els.words)) {
      ui.closeModal(dialog);
      return;
    }
    window.setTimeout(function () {
      if (!dialog.open || view.step !== 'word') return;
      const first = $('.oracle-word', els.words);
      if (first) first.focus({ preventScroll: true });
    }, 40);
  }

  function revealWord(index) {
    const word = models[index];
    if (!word || !word.answer || isSolved(index)) return;

    state.solvedWords[String(index)] = word.answer;
    ui.fillWord(index, word.answer);
    ui.setWordSolved(index, { status: 'Revelada por el Palantír' });

    refreshProgress();
    updateOracleUI();
    save();

    closeResultDialog();
    ui.closeModal(dialog);

    if (totalWords() > 0 && solvedCount() >= totalWords()) {
      window.setTimeout(function () {
        if (currentScreen === PLAYING) completeGame();
      }, 240);
    } else {
      ui.toast('Palabra ' + (index + 1) + ' revelada por el Palantír.', { tone: 'success' });
    }
  }

  function attachMessage(base, next) {
    const text = String(base == null ? '' : base).trim();
    return text + (/[.!?…:;)]$/.test(text) ? ' ' : '. ') + next;
  }

  /** Ventana emergente con el mensaje de acierto o fallo. */
  function showResult(mode, trivia, optionText) {
    if (!resultDialog) {
      if (mode === 'success') {
        openWordStep();
      } else if (remainingCharges() >= REVEAL_COST) {
        if (!startNewQuestion()) ui.closeModal(dialog);
      } else {
        ui.closeModal(dialog);
      }
      return;
    }

    clearResultTimer();
    view.resultMode = mode;
    const left = remainingCharges();
    const messageEl = els.resultMessage;

    if (mode === 'success') {
      const base = trivia.successMessage || ('El Palantír asiente: «' + optionText + '» es la respuesta.');
      if (els.resultEyebrow) els.resultEyebrow.textContent = 'El Palantír asiente';
      if (els.resultTitle) els.resultTitle.textContent = 'Respuesta correcta';
      if (messageEl) {
        messageEl.textContent = attachMessage(base, 'Ahora elige la palabra que quieres que revele.');
        messageEl.dataset.tone = 'success';
      }
      if (els.resultPrimary) {
        els.resultPrimary.hidden = false;
        els.resultPrimary.disabled = false;
        els.resultPrimary.textContent = 'Elegir palabra';
      }
      if (els.resultExit) els.resultExit.hidden = true;
    } else {
      const base = trivia.failureMessage || 'El Palantír niega con la cabeza: esa no es la respuesta.';
      if (els.resultEyebrow) els.resultEyebrow.textContent = 'El Palantír niega';
      if (els.resultTitle) els.resultTitle.textContent = 'Respuesta incorrecta';
      if (messageEl) messageEl.dataset.tone = 'error';
      if (els.resultExit) {
        els.resultExit.hidden = false;
        els.resultExit.textContent = 'Salir';
      }
      if (left >= REVEAL_COST) {
        if (messageEl) {
          messageEl.textContent = attachMessage(base, 'Te ' + (left === 1 ? 'queda 1 pista' : 'quedan ' + left + ' pistas') +
            '. ¿Quieres usar otra oportunidad de pista o salir?');
        }
        if (els.resultPrimary) {
          els.resultPrimary.hidden = false;
          els.resultPrimary.disabled = false;
          els.resultPrimary.textContent = 'Otra oportunidad de pista';
        }
      } else {
        if (messageEl) messageEl.textContent = attachMessage(base, 'No quedan pistas: el Palantír se apaga.');
        if (els.resultPrimary) {
          els.resultPrimary.hidden = false;
          els.resultPrimary.disabled = false;
          els.resultPrimary.textContent = 'Volver a la carta';
        }
        if (els.resultExit) els.resultExit.hidden = true;
        resultTimer = window.setTimeout(function () {
          resultTimer = null;
          if (resultDialog.open) exitAfterFailure();
        }, 4200);
      }
    }

    ui.openModal(resultDialog);
    window.setTimeout(function () {
      if (!resultDialog.open || !els.resultPrimary || els.resultPrimary.hidden) return;
      els.resultPrimary.focus({ preventScroll: true });
    }, 40);
  }

  function chooseWordAfterSuccess() {
    closeResultDialog();
    openWordStep();
  }

  function exitAfterFailure() {
    closeResultDialog();
    ui.closeModal(dialog);
  }

  function handleResultPrimary() {
    const mode = view.resultMode;
    if (!mode) return;
    if (mode === 'success') {
      chooseWordAfterSuccess();
      return;
    }
    closeResultDialog();
    if (remainingCharges() >= REVEAL_COST) {
      if (!startNewQuestion()) ui.closeModal(dialog);
    } else {
      ui.closeModal(dialog);
    }
  }

  async function confirmAnswer() {
    if (!els.confirm || view.checking || !view.trivia || !view.selectedKey) return;

    const trivia = view.trivia;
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
    save();
    updateOracleUI();

    if (valid) {
      setFeedback(trivia.successMessage || ('El Palantír asiente: «' + optionText + '».'), 'success');
      showResult('success', trivia, optionText);
    } else {
      setFeedback(trivia.failureMessage || 'El Palantír niega con la cabeza: esa no es la respuesta.', 'error');
      showResult('failure', trivia, optionText);
    }
  }

  /* Eventos del modal. */
  if (els.words) {
    els.words.addEventListener('click', function (event) {
      const button = event.target.closest ? event.target.closest('.oracle-word') : null;
      if (!button) return;
      revealWord(Number(button.dataset.wordIndex));
    });
  }

  if (els.options) {
    els.options.addEventListener('click', function (event) {
      const button = event.target.closest ? event.target.closest('.trivia-option') : null;
      if (button) selectOption(button);
    });
  }

  if (els.confirm) els.confirm.addEventListener('click', confirmAnswer);

  if (resultDialog) {
    if (els.resultPrimary) els.resultPrimary.addEventListener('click', handleResultPrimary);
    if (els.resultExit) els.resultExit.addEventListener('click', exitAfterFailure);
    resultDialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      if (view.resultMode === 'success') chooseWordAfterSuccess();
      else exitAfterFailure();
    });
    resultDialog.addEventListener('close', function () {
      clearResultTimer();
    });
  }

  dialog.addEventListener('close', function () {
    const pending = Boolean(state.pendingTriviaId && findTriviaById(state.pendingTriviaId));
    view.trivia = null;
    view.wordIndex = null;
    view.selectedKey = null;
    view.checking = false;
    view.resultMode = null;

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
        presentTrivia(pending, false);
        return;
      }
      if (state.pendingTriviaId) {
        state.pendingTriviaId = null;
        save();
      }

      if (remainingCharges() < REVEAL_COST) {
        toastNoCharges();
        return;
      }
      const unsolved = models.filter(function (word) { return word.answer && !isSolved(word.index); });
      if (!unsolved.length) {
        ui.toast('No quedan palabras por revelar.', { tone: 'info' });
        return;
      }

      if (!startNewQuestion()) return;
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
  const text = 'He descifrado «' + letterTitle() + '» en ' +
    formatDuration(elapsed) + '.';

  if (window.navigator && typeof window.navigator.share === 'function') {
    window.navigator.share({ title: letterTitle(), text: text }).catch(function () {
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
  ui.setSealError(false, 'Seis cifras guardan la Puerta Oeste.');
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
    const wrong = resultTitle && /incorrecta/i.test(resultTitle.textContent);
    present('Resultado de la pregunta', wrong
      ? 'La respuesta no era correcta y la pista ya se consumió al mostrarse la pregunta.'
      : 'La respuesta es correcta; la pista ya se consumió y ahora puedes elegir una palabra.', wrong ? [
        'Si aún te quedan pistas, elige «Otra oportunidad de pista» para gastar otra y recibir una pregunta nueva.',
        'Si eliges «Salir», el Palantír se cierra sin revelar ninguna palabra.',
        'Si no queda ninguna pista, el aviso se cierra solo y vuelves a la carta.'
      ] : [
        'Pulsa «Elegir palabra» para ver las palabras pendientes.',
        'Elige la palabra que quieras revelar; no cuesta ninguna pista adicional.',
        'La palabra se completará sola y quedará marcada como resuelta.'
      ]);
    return;
  }

  const oracleDialog = $('#modal-oracle');
  if (oracleDialog && oracleDialog.open) {
    const triviaStep = $('#oracle-step-trivia');
    if (triviaStep && !triviaStep.hidden) {
      present('Ayuda con la pregunta', 'Cada pregunta del Palantír consume una pista en cuanto se muestra. Si cierras el Palantír sin responder, la misma pregunta seguirá pendiente al volver.', [
        'Selecciona una de las opciones y pulsa «Responder».',
        'Si fallas, la pista queda gastada y se abre una ventana con el resultado: podrás gastar otra pista para una pregunta nueva o salir.',
        'Si aciertas, se abre una ventana de acierto y después eliges qué palabra revelar.'
      ]);
      return;
    }

    const choices = $('#oracle-words');
    const available = choices ? choices.querySelectorAll('.oracle-word').length : 0;
    present('Elige qué palabra revelar', available
      ? 'Has acertado la pregunta: elige ahora la palabra que el Palantír completará.'
      : 'No hay palabras pendientes para elegir en este momento.', available ? [
        'Elige una palabra pendiente de la lista. Verás cuántas letras tiene; si indica «carta física», consulta la carta impresa.',
        'La palabra se completa sola y cuenta como resuelta, sin coste adicional.',
        'Si prefieres no revelar ninguna, pulsa «Ahora no».'
      ] : [
        'Cierra el Palantír y continúa con las palabras que quedan en la carta.',
        'Si ya descifraste todas, el juego mostrará el mensaje completo.'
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
      'Cierra el panel con la «×», con el botón «Glosario» o tocando fuera; después continúa en las casillas de la carta.'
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
    steps.push('Si necesitas una equivalencia, abre el «Glosario» en la barra superior. El Palantír es opcional; el número de pistas disponibles aparece en su botón.');
    present('Sigue con la palabra ' + wordNumber, description, steps);
    return;
  }

  const charges = Math.max(0, Math.floor(Number(state.oracleCharges) || 0));
  const rechargeMethods = [];
  if (WORD_RECHARGE_ENABLED) rechargeMethods.push(WORDS_PER_CHARGE + (WORDS_PER_CHARGE === 1 ? ' palabra correcta' : ' palabras correctas'));
  if (IDLE_RECHARGE_ENABLED) rechargeMethods.push((IDLE_CHARGE_MS / 1000) + ' segundos');
  const palantirStep = charges > 0
    ? 'Tienes ' + charges + (charges === 1 ? ' pista del Palantír disponible.' : ' pistas del Palantír disponibles.') + ' Responde una pregunta y, si aciertas, elige la palabra que quieres revelar.'
    : (rechargeMethods.length
      ? 'No tienes pistas disponibles. Recupera una con ' + rechargeMethods.join(' o ') + '.'
      : 'No tienes pistas disponibles y las recargas están desactivadas en settings.js.');
  present('Continúa descifrando', 'Llevas ' + solvedCount() + ' de ' + totalWords() + ' palabras resueltas.', [
    'Escribe en español la lectura de cada palabra Tengwar, una letra por casilla; las casillas se validan al completarse.',
    'Abre el «Glosario» de la barra superior si necesitas buscar un signo; el botón «Palantír» está siempre a mano al hacer scroll.',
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
    let valid = false;
    try {
      valid = await verifyHash(written, word.hash, CONFIG.game.salt);
    } catch (error) {
      console.error(error);
      verifyFailed = true;
      break;
    }
    if (!valid) continue;

    clean[key] = word.answer;
    ui.fillWord(index, clean[key]);
    ui.setWordSolved(index, { status: 'Descifrada' });
  }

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
  get streak() { return streak; }
};
