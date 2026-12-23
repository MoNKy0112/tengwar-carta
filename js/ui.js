/* ==========================================================================
   ui.js — Interfaz del minijuego (script clásico, expone window.TC.ui)

   Responsabilidades:
   · Cambio de pantallas (locked / playing / completed) con transición suave.
   · Transcriptor: render dinámico de palabras desde config.js, tarjeta de
     «carta física», casillas de una letra y ergonomía de escritura
     (auto-avance, Backspace, pegar, Enter). La validación del hash vive en app.js.
   · Glosario élfico: tabla Tengwar → Español generada desde TENGWAR_MAP,
     con búsqueda y panel desplegable sobre la carta en todos los tamaños.
   · Palantír: animación de brillo al recargar una consulta.
   · Utilidades: modales, avisos (toast), progreso, shake, foco atrapado.
   ========================================================================== */
(function (global) {
  'use strict';

  const doc = document;
  const TC = global.TC || (global.TC = {});
  const CONFIG = TC.CONFIG || {};
  const SETTINGS = TC.SETTINGS || {};
  const uiConfig = SETTINGS.ui || CONFIG.ui || {};

  const transitionMs = typeof uiConfig.transitionMs === 'number' ? uiConfig.transitionMs : 240;
  const toastMs = typeof uiConfig.toastMs === 'number' ? uiConfig.toastMs : 3200;
  const shakeMs = typeof uiConfig.shakeMs === 'number' ? uiConfig.shakeMs : 480;

  const $ = (selector, root) => (root || doc).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || doc).querySelectorAll(selector));

  /* Estados de pantalla del juego. */
  const SCREENS = Object.freeze({
    LOCKED: 'locked',
    PLAYING: 'playing',
    COMPLETED: 'completed'
  });

  let toastTimer = null;
  let sheetTrigger = null;
  let oraclePulseTimer = null;
  let revealTimer = null;
  let revealSettleTimer = null;
  let viewportRevealBound = false;
  let settledFocusBox = null;
  const shakeTimers = new WeakMap();

  function prefersReducedMotion() {
    return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  /* ======================================================================
     TECLADO VIRTUAL · mantiene visible la casilla activa
     ====================================================================== */

  const FOCUSABLE_BOX = '.letter-box, .seal-digit';

  function isMobileLikeViewport() {
    if (!global.matchMedia) return false;
    return global.matchMedia('(max-width: 1024px)').matches ||
      global.matchMedia('(pointer: coarse)').matches;
  }

  /**
   * Desplaza la casilla activa al centro de la ventana visible para que el
   * teclado virtual (o la barra fija del juego) no la tape. En escritorio solo
   * actúa si la casilla quedó fuera de la pantalla.
   * @param {HTMLElement} input
   */
  function revealInput(input) {
    if (!input || typeof input.scrollIntoView !== 'function') return;
    if (input.disabled) return;
    if (doc.activeElement && doc.activeElement !== input) return;

    if (!isMobileLikeViewport()) {
      const rect = input.getBoundingClientRect();
      const height = global.innerHeight || doc.documentElement.clientHeight || 0;
      if (rect.top >= 8 && rect.bottom <= height - 8) return;
    }

    input.scrollIntoView({
      block: 'center',
      inline: 'nearest',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
  }

  function revealActiveBox() {
    const active = doc.activeElement;
    if (!active || typeof active.matches !== 'function' || !active.matches(FOCUSABLE_BOX)) return;
    revealInput(active);
  }

  function scheduleRevealActive() {
    global.clearTimeout(revealTimer);
    global.clearTimeout(revealSettleTimer);
    /* El teclado virtual tarda en abrirse: recolocamos al aparecer y al asentarse. */
    revealTimer = global.setTimeout(revealActiveBox, 160);
    revealSettleTimer = global.setTimeout(revealActiveBox, 460);
  }

  /**
   * Conecta el foco de las casillas y los cambios del viewport visual
   * (apertura/cierre del teclado, rotación). Se puede llamar varias veces.
   */
  function initViewportReveal() {
    if (viewportRevealBound) return;
    viewportRevealBound = true;

    doc.addEventListener('focusout', function (event) {
      const target = event.target && event.target.closest ? event.target.closest(FOCUSABLE_BOX) : null;
      if (target && target === settledFocusBox) settledFocusBox = null;
    }, true);

    doc.addEventListener('focusin', function (event) {
      const target = event.target && event.target.closest ? event.target.closest(FOCUSABLE_BOX) : null;
      if (!target) return;
      /* Si el navegador repite el foco sobre la misma casilla (por ejemplo al
         pulsar la barra fija tras hacer scroll), no arrastramos la vista de
         vuelta a la casilla: el clic debe llegar a su botón. */
      if (target === settledFocusBox) return;
      settledFocusBox = target;
      if (isMobileLikeViewport()) {
        scheduleRevealActive();
        return;
      }
      /* En escritorio se difiere un instante: si el foco solo se estaba
         asentando antes de un clic (barra fija, modales…), la casilla ya no
         será la activa y no se moverá la página. */
      global.setTimeout(function () {
        if (doc.activeElement === target) revealInput(target);
      }, 0);
    });

    if (global.visualViewport && typeof global.visualViewport.addEventListener === 'function') {
      global.visualViewport.addEventListener('resize', scheduleRevealActive);
    }
    global.addEventListener('orientationchange', scheduleRevealActive);
  }

  /* ======================================================================
     TENGWAR · glifos PUA de Tengwar Telcontar y transliteración orientativa
     ====================================================================== */

  /* Cada tengwa ocupa una posición U+E0xx en las fuentes Free Tengwar. */
  const TENGWAR_PUA = Object.freeze({
    'Tinco': 0xE000, 'Parma': 0xE001, 'Calma': 0xE002, 'Quesse': 0xE003,
    'Ando': 0xE004, 'Umbar': 0xE005, 'Anga': 0xE006, 'Ungwe': 0xE007,
    'Thúle': 0xE008, 'Formen': 0xE009, 'Harma': 0xE00A, 'Hwesta': 0xE00B,
    'Anto': 0xE00C, 'Ampa': 0xE00D, 'Anca': 0xE00E, 'Unque': 0xE00F,
    'Númen': 0xE010, 'Malta': 0xE011, 'Ñoldo': 0xE012, 'Ñwalme': 0xE013,
    'Óre': 0xE014, 'Vala': 0xE015, 'Anna': 0xE016, 'Vilya': 0xE017,
    'Rómen': 0xE020, 'Arda': 0xE021, 'Lambe': 0xE022, 'Alda': 0xE023,
    'Silme': 0xE024, 'Silme nuquerna': 0xE025, 'Esse': 0xE026, 'Esse nuquerna': 0xE027,
    'Hyarmen': 0xE028, 'Hwesta sindarinwa': 0xE029, 'Yanta': 0xE02A, 'Úrë': 0xE02B,
    'Sa-rince ending': 0xE058
  });

  const CARRIER_SHORT = 0xE02E;
  const TEHTAR = Object.freeze({ a: 0xE040, e: 0xE046, i: 0xE044, o: 0xE04A, u: 0xE04C });
  const TEHTA_SHAPES = Object.freeze({
    a: { width: 602, height: 549 },
    e: { width: 469, height: 506 },
    i: { width: 285, height: 286 },
    o: { width: 795, height: 836 },
    u: { width: 554, height: 821 }
  });
  const TEHTA_BY_CODE = Object.freeze({
    0xE040: 'a', 0xE046: 'e', 0xE044: 'i', 0xE04A: 'o', 0xE04C: 'u'
  });

  /* Puntuación Tengwar orientativa: la coma es un único punto a media altura
     y el punto final son dos puntos apilados. Se dibuja con CSS para que
     escale con la inscripción y no dependa de glifos ASCII de la fuente. */
  const TENGWAR_PUNCT = Object.freeze({
    ',': { dots: 1, name: 'comma', label: 'coma' },
    '.': { dots: 2, name: 'period', label: 'punto' },
    ';': { dots: 2, name: 'semicolon', label: 'punto y coma' },
    ':': { dots: 3, name: 'colon', label: 'dos puntos' },
    '…': { dots: 3, name: 'ellipsis', label: 'puntos suspensivos' }
  });

  function createTengwarPunctuation(text) {
    const marks = [];
    Array.from(String(text || '')).forEach(function (ch) {
      const spec = TENGWAR_PUNCT[ch];
      if (!spec) return;
      const mark = doc.createElement('span');
      mark.className = 'tengwar-punct tengwar-punct--' + spec.name;
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', spec.label);
      for (let i = 0; i < spec.dots; i += 1) {
        const dot = doc.createElement('span');
        dot.className = 'tengwar-punct__dot';
        mark.appendChild(dot);
      }
      marks.push(mark);
    });
    return marks;
  }

  function createTehtaSvg(vowel) {
    const shape = TEHTA_SHAPES[vowel];
    if (!shape) return null;

    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('tengwar-tehta-svg');
    /* El origen del símbolo conserva las métricas negativas del TTF; el
       contenedor debe arrancar en 0,0 porque <use> se coloca en ese origen. */
    svg.setAttribute('viewBox', '0 0 ' + shape.width + ' ' + shape.height);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.style.width = (shape.width / 2048) + 'em';
    svg.style.height = (shape.height / 2048) + 'em';

    const use = doc.createElementNS('http://www.w3.org/2000/svg', 'use');
    const reference = 'assets/fonts/tengtelc-tehtars.svg#tehta-' + vowel;
    use.setAttribute('href', reference);
    use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', reference);
    use.setAttribute('width', '100%');
    use.setAttribute('height', '100%');
    svg.appendChild(use);
    return svg;
  }

  function initTutorialExamples() {
    $$('[data-tehta-example]').forEach(function (cluster) {
      const svg = createTehtaSvg(cluster.dataset.tehtaExample);
      if (svg) cluster.appendChild(svg);
    });
  }

  const SPANISH_TO_TENGWA = Object.freeze({
    t: 'Tinco', p: 'Parma', k: 'Quesse', q: 'Quesse', c: 'Quesse',
    d: 'Ando', b: 'Umbar', v: 'Vala', g: 'Ungwe', j: 'Anga',
    z: 'Thúle', f: 'Formen', n: 'Númen', m: 'Malta', 'ñ': 'Ñoldo',
    r: 'Óre', l: 'Lambe', s: 'Silme', y: 'Anna', w: 'Vilya', h: 'Hyarmen'
  });

  function stripAccents(ch) {
    return typeof ch.normalize === 'function' ? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : ch;
  }

  /**
   * Translitera una palabra en español a clústeres Tengwar para mostrarla
   * en la inscripción. Cada clúster es { base, tehta|null }: una tengwa con
   * su tehta vocálica superpuesta (o un portador corto para vocales sueltas).
   * Es una aproximación de uso general, suficiente para el transcriptor.
   *
   * @param {string} text
   * @returns {Array<{base:number, tehta:number|null, terminalS?:boolean}>}
   */
  function toTengwarClusters(text) {
    const source = Array.from(String(text == null ? '' : text).trim().toLowerCase());
    const clusters = [];

    function pushBase(name, options) {
      const code = TENGWAR_PUA[name];
      if (typeof code !== 'number') return;
      clusters.push(Object.assign({ base: code, tehta: null }, options || {}));
    }

    function pushVowel(vowel) {
      const tehta = TEHTAR[vowel];
      if (typeof tehta !== 'number') return;
      const last = clusters[clusters.length - 1];
      if (last && last.tehta == null && last.base !== CARRIER_SHORT) {
        last.tehta = tehta;
      } else {
        clusters.push({ base: CARRIER_SHORT, tehta: tehta });
      }
    }

    for (let i = 0; i < source.length; i += 1) {
      const raw = source[i];
      const ch = stripAccents(raw);
      const next = stripAccents(source[i + 1] || '');
      const afterNext = stripAccents(source[i + 2] || '');

      if (TEHTAR[ch]) {
        pushVowel(ch);
        continue;
      }

      /* Dígrafos del español. */
      if (ch === 'c' && next === 'h') { pushBase('Calma'); i += 1; continue; }
      if (ch === 'q' && next === 'u') { pushBase('Quesse'); i += 1; continue; }
      if (ch === 'g' && next === 'u' && (afterNext === 'e' || afterNext === 'i')) { pushBase('Ungwe'); i += 1; continue; }
      if (ch === 'l' && next === 'l') { pushBase('Lambe'); pushBase('Lambe'); i += 1; continue; }
      if (ch === 'r' && next === 'r') { pushBase('Rómen'); i += 1; continue; }

      if (ch === 'c') { pushBase(next === 'e' || next === 'i' ? 'Thúle' : 'Quesse'); continue; }
      if (ch === 'g') { pushBase(next === 'e' || next === 'i' ? 'Anga' : 'Ungwe'); continue; }
      if (ch === 'x') { pushBase('Quesse'); pushBase('Silme'); continue; }
      if (ch === 'r') {
        const previous = stripAccents(source[i - 1] || '');
        const strong = i === 0 || (!TEHTAR[previous] && previous !== 'r');
        pushBase(strong ? 'Rómen' : 'Óre');
        continue;
      }
      if (ch === 's') {
        if (i === source.length - 1 && clusters.length) {
          pushBase('Sa-rince ending', { terminalS: true });
        } else {
          pushBase('Silme');
        }
        continue;
      }
      if (ch === 'y') {
        if (i === source.length - 1) pushVowel('i');
        else pushBase('Anna');
        continue;
      }

      const name = SPANISH_TO_TENGWA[ch];
      if (name) pushBase(name);
    }

    return clusters;
  }

  /* ======================================================================
     VISTAS
     ====================================================================== */

  /**
   * Cambia de pantalla con una transición suave.
   * @param {'locked'|'playing'|'completed'} name
   * @param {{animate?:boolean, focus?:boolean}} [options]
   */
  function showView(name, options) {
    const opts = options || {};
    const animate = opts.animate !== false;
    const focus = opts.focus !== false;

    const current = $('.view.is-active');
    const next = $('.view[data-view="' + name + '"]');
    if (!next) return;

    doc.body.dataset.view = name;

    if (name !== SCREENS.PLAYING) setSheet(false);
    if (current === next) {
      syncDictionaryMode();
      return;
    }

    const reveal = function () {
      if (current) {
        current.classList.remove('is-active', 'is-leaving');
        current.hidden = true;
      }
      next.hidden = false;
      next.classList.add('is-active');
      syncDictionaryMode();

      if (focus) {
        const target = next.querySelector('[data-autofocus]');
        if (target && typeof target.focus === 'function') {
          target.focus({ preventScroll: true });
        }
      }

      global.scrollTo({
        top: 0,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth'
      });
    };

    if (!current || !animate || prefersReducedMotion()) {
      reveal();
      return;
    }

    current.classList.add('is-leaving');
    global.setTimeout(function () {
      current.classList.remove('is-leaving');
      reveal();
    }, transitionMs);
  }

  /* ======================================================================
     GLOSARIO DESPLEGABLE (se abre sobre la carta desde la barra fija)
     ====================================================================== */

  /** El glosario es siempre un panel superpuesto, en escritorio y en móvil. */
  function isSheetMode() {
    return Boolean($('#dictionary'));
  }

  /**
   * Abre o cierra el glosario desplegable.
   * @param {boolean} open
   */
  function setSheet(open) {
    const dictionary = $('#dictionary');
    const fab = $('#dict-fab');
    if (!dictionary) return;

    const isOpen = Boolean(open);
    const wasOpen = doc.body.classList.contains('is-sheet-open');
    doc.body.classList.toggle('is-sheet-open', isOpen);

    dictionary.inert = !isOpen;
    dictionary.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    if (fab) fab.setAttribute('aria-expanded', String(isOpen));

    if (isOpen && !wasOpen) {
      sheetTrigger = doc.activeElement;
      const search = $('#dict-search');
      global.setTimeout(function () {
        if (doc.body.classList.contains('is-sheet-open') && search) {
          search.focus({ preventScroll: true });
        }
      }, 140);
    } else if (!isOpen && wasOpen && sheetTrigger) {
      const trigger = sheetTrigger;
      sheetTrigger = null;
      if (typeof trigger.focus === 'function') trigger.focus({ preventScroll: true });
    }
  }

  function toggleSheet() {
    setSheet(!doc.body.classList.contains('is-sheet-open'));
  }

  /** Mantiene coherente el estado del glosario con la clase del body. */
  function syncDictionaryMode() {
    const dictionary = $('#dictionary');
    const fab = $('#dict-fab');
    if (!dictionary) return;

    const open = doc.body.classList.contains('is-sheet-open');
    dictionary.inert = !open;
    dictionary.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (fab) fab.setAttribute('aria-expanded', String(open));
  }

  /** Mantiene el foco dentro del glosario mientras está abierto. */
  function trapSheetFocus(event) {
    if (event.key !== 'Tab' || !doc.body.classList.contains('is-sheet-open')) return;

    const dictionary = $('#dictionary');
    if (!dictionary) return;

    const focusable = $$(
      'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      dictionary
    ).filter(function (element) {
      return element.getClientRects().length > 0;
    });

    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && doc.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && doc.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ======================================================================
     AVISOS, PROGRESO, MODALES Y SHAKE
     ====================================================================== */

  /**
   * @param {string} message
   * @param {{tone?:'info'|'success'|'warn', duration?:number}} [options]
   */
  function toast(message, options) {
    const opts = options || {};
    const element = $('#toast');
    if (!element) return;

    global.clearTimeout(toastTimer);
    element.textContent = message;
    element.dataset.tone = opts.tone || 'info';
    element.classList.add('is-visible');

    toastTimer = global.setTimeout(function () {
      element.classList.remove('is-visible');
    }, opts.duration || toastMs);
  }

  /**
   * @param {number} percent 0–100
   */
  function setProgress(percent) {
    const track = $('#progress');
    const fill = $('#progress-fill');
    const value = $('#progress-value');
    const safe = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));

    if (fill) fill.style.width = safe + '%';
    if (value) value.textContent = String(safe);
    if (track) {
      track.setAttribute('aria-valuenow', String(safe));
      track.setAttribute('aria-valuetext', safe + '% descifrado');
      track.setAttribute('title', safe + '% descifrado');
    }
  }

  /**
   * @param {string|HTMLDialogElement} target
   */
  function openModal(target) {
    const dialog = typeof target === 'string' ? doc.getElementById(target) : target;
    if (!dialog) return;

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  /**
   * @param {string|HTMLDialogElement} target
   */
  function closeModal(target) {
    const dialog = typeof target === 'string' ? doc.getElementById(target) : target;
    if (!dialog) return;

    if (typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  /** Reinicia y aplica la animación de sacudida. */
  function shake(element) {
    if (!element) return;
    const previous = shakeTimers.get(element);
    if (previous) global.clearTimeout(previous);

    element.classList.remove('is-shaking');
    void element.offsetWidth;
    element.classList.add('is-shaking');

    const timer = global.setTimeout(function () {
      element.classList.remove('is-shaking');
      shakeTimers.delete(element);
    }, shakeMs);
    shakeTimers.set(element, timer);
  }

  /**
   * Marca el grupo de dígitos del sello como erróneo y actualiza la pista.
   * @param {boolean} active
   * @param {string} [message]
   */
  function setSealError(active, message) {
    const group = $('#seal-digits');
    const hint = $('#seal-hint');

    if (group) group.classList.toggle('is-error', Boolean(active));

    if (hint && message !== undefined) {
      hint.textContent = message;
      hint.classList.toggle('is-error', Boolean(active));
    }
  }

  /** Brillo dorado del botón del Palantír al ganar una carga. */
  function pulseOracle() {
    const button = $('#oracle-btn');
    const badge = $('#oracle-count');
    if (!button) return;

    global.clearTimeout(oraclePulseTimer);
    button.classList.remove('is-charged');
    if (badge) badge.classList.remove('is-bumped');
    void button.offsetWidth;
    button.classList.add('is-charged');
    if (badge) badge.classList.add('is-bumped');

    oraclePulseTimer = global.setTimeout(function () {
      button.classList.remove('is-charged');
      if (badge) badge.classList.remove('is-bumped');
    }, 3600);
  }

  /* ======================================================================
     DICCIONARIO ÉLFICO · tabla dinámica desde TENGWAR_MAP
     ====================================================================== */

  function dictionaryEntries() {
    if (Array.isArray(TC.TENGWAR_MAP)) return TC.TENGWAR_MAP;
    if (Array.isArray(CONFIG.TENGWAR_MAP)) return CONFIG.TENGWAR_MAP;
    return [];
  }

  function normalizeDictionarySearch(value) {
    return String(value == null ? '' : value)
      .trim()
      .toLocaleLowerCase('es')
      .replace(/ñ/g, '\uE000')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\uE000/g, 'ñ');
  }

  function dictionaryMatchRank(row, query) {
    if (!query) return 0;
    const spanish = normalizeDictionarySearch(row.dataset.searchSpanish || '');
    const other = normalizeDictionarySearch(row.dataset.searchOther || '');
    if (spanish === query) return 0;
    if (spanish.startsWith(query)) return 1;
    if (spanish.indexOf(query) !== -1) return 2;
    if (other.indexOf(query) !== -1) return 3;
    return 99;
  }

  function filterDictionary() {
    const search = $('#dict-search');
    const tbody = $('#dict-list');
    const empty = $('#dict-empty');
    if (!search || !tbody) return;

    const query = normalizeDictionarySearch(search.value);
    const rows = $$('tr', tbody);
    let visible = 0;

    rows.forEach(function (row) {
      const rank = dictionaryMatchRank(row, query);
      row.hidden = rank === 99;
      row.dataset.matchRank = String(rank);
      if (!row.hidden) visible += 1;
    });

    rows.sort(function (a, b) {
      const rankDifference = Number(a.dataset.matchRank) - Number(b.dataset.matchRank);
      if (rankDifference) return rankDifference;
      const orderDifference = Number(a.dataset.spanishOrder) - Number(b.dataset.spanishOrder);
      return orderDifference || Number(a.dataset.originalOrder) - Number(b.dataset.originalOrder);
    }).forEach(function (row) {
      tbody.appendChild(row);
    });

    if (empty) empty.hidden = visible !== 0;
  }

  /**
   * Genera la tabla de equivalencias Tengwar → Español a partir de
   * TENGWAR_MAP y conecta el buscador. Se puede llamar varias veces.
   * @param {Array<{symbolChar:string, spanishLetter:string, name:string}>} [entries]
   */
  function initDictionary(entries) {
    const tbody = $('#dict-list');
    const search = $('#dict-search');
    const empty = $('#dict-empty');
    if (!tbody) return;

    const collator = new Intl.Collator('es', { sensitivity: 'base' });
    const map = (Array.isArray(entries) ? entries : dictionaryEntries()).slice().sort(function (a, b) {
      const spanishOrder = collator.compare(String(a && a.spanishLetter || ''), String(b && b.spanishLetter || ''));
      return spanishOrder || collator.compare(String(a && a.name || ''), String(b && b.name || ''));
    });
    tbody.textContent = '';

    map.forEach(function (entry, originalOrder) {
      if (!entry || typeof entry !== 'object') return;

      const row = doc.createElement('tr');
      row.className = 'dict-row';

      const name = String(entry.name == null ? '' : entry.name);
      const spanish = String(entry.spanishLetter == null ? '' : entry.spanishLetter);
      const symbol = String(entry.symbolChar == null ? '' : entry.symbolChar);
      const code = TENGWAR_PUA[name];
      const tehtaCode = typeof entry.tehta === 'string' ? TEHTAR[entry.tehta.toLowerCase()] : null;

      const glyphCell = doc.createElement('td');
      glyphCell.className = 'dict-cell dict-cell--glyph';
      const glyph = doc.createElement('span');
      glyph.className = 'tengwar tengwar-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      if (typeof tehtaCode === 'number') {
        const cluster = doc.createElement('span');
        cluster.className = 'tengwar-cluster tengwar-cluster--vowel-sample';
        const carrier = doc.createElement('span');
        carrier.className = 'tengwar-base';
        carrier.textContent = String.fromCodePoint(CARRIER_SHORT);
        const tehta = createTehtaSvg(entry.tehta.toLowerCase());
        if (tehta) cluster.append(carrier, tehta);
        else cluster.appendChild(carrier);
        glyph.appendChild(cluster);
      } else if (Array.isArray(entry.glyphNames) && entry.glyphNames.length) {
        glyph.textContent = entry.glyphNames.map(function (glyphName) {
          return TENGWAR_PUA[glyphName];
        }).filter(function (glyphCode) {
          return typeof glyphCode === 'number';
        }).map(function (glyphCode) {
          return String.fromCodePoint(glyphCode);
        }).join('');
      } else {
        glyph.textContent = typeof code === 'number' ? String.fromCodePoint(code) : symbol;
      }
      glyphCell.appendChild(glyph);

      const nameCell = doc.createElement('td');
      nameCell.className = 'dict-cell dict-cell--name';
      const nameText = doc.createElement('span');
      nameText.className = 'dict-name';
      nameText.textContent = name;
      nameCell.appendChild(nameText);

      const spanishCell = doc.createElement('td');
      spanishCell.className = 'dict-cell dict-cell--meaning';
      const meaning = doc.createElement('span');
      meaning.className = 'dict-meaning';
      meaning.textContent = spanish;
      spanishCell.appendChild(meaning);

      row.dataset.searchSpanish = spanish;
      row.dataset.searchOther = [name, symbol].join(' ');
      row.dataset.spanishOrder = String(originalOrder);
      row.dataset.originalOrder = String(originalOrder);
      row.append(glyphCell, nameCell, spanishCell);
      tbody.appendChild(row);
    });

    if (search && search.dataset.bound !== '1') {
      search.dataset.bound = '1';
      search.addEventListener('input', filterDictionary);
    }

    filterDictionary();
    if (empty) empty.hidden = tbody.children.length !== 0;
  }

  /* ======================================================================
     TRANSCRIPTOR · palabras dinámicas y casillas por letra
     ====================================================================== */

  const EYE_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />' +
    '<circle cx="12" cy="12" r="3" /></svg>';

  const transcriptor = {
    cards: [],
    handlers: {},
    bound: false
  };

  function setCardStatus(info, message, tone) {
    const status = $('.word-card__status', info.card);
    if (!status) return;
    status.textContent = message || '';
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
  }

  function buildTengwarWord(clusters, punctuation) {
    const wrap = doc.createElement('span');
    wrap.className = 'tengwar-word';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.setAttribute('lang', 'qya');

    clusters.forEach(function (cluster) {
      const item = doc.createElement('span');
      item.className = 'tengwar-cluster' + (cluster.terminalS ? ' tengwar-cluster--terminal-s' : '');

      const base = doc.createElement('span');
      base.className = 'tengwar-base';
      base.textContent = String.fromCodePoint(cluster.base);
      item.appendChild(base);

      if (cluster.tehta != null) {
        const tehta = createTehtaSvg(TEHTA_BY_CODE[cluster.tehta]);
        if (tehta) item.appendChild(tehta);
      }

      wrap.appendChild(item);
    });

    /* La puntuación de la carta se añade sola y no se escribe en las casillas. */
    createTengwarPunctuation(punctuation).forEach(function (mark) {
      wrap.appendChild(mark);
    });

    return wrap;
  }

  function createWordCard(word, index, total) {
    const physicalOnly = Boolean(word && word.physicalOnly);
    const answer = String(word && word.answer != null ? word.answer : '').trim().toLowerCase();
    const letters = Array.from(answer);

    const card = doc.createElement('article');
    card.className = 'word-card' + (physicalOnly ? ' word-card--physical' : '');
    card.dataset.wordIndex = String(index);
    card.dataset.physical = physicalOnly ? 'true' : 'false';
    card.setAttribute('aria-label', 'Palabra ' + (index + 1) + ' de ' + total);

    const inscription = doc.createElement('div');
    inscription.className = 'word-card__inscription';

    if (physicalOnly) {
      const physical = doc.createElement('p');
      physical.className = 'word-card__physical';
      physical.innerHTML = EYE_ICON;
      const label = doc.createElement('span');
      label.textContent = 'Consulta tu carta física';
      physical.appendChild(label);
      inscription.appendChild(physical);
    } else {
      inscription.appendChild(buildTengwarWord(toTengwarClusters(answer), word.punctuation));
    }

    const boxes = doc.createElement('div');
    boxes.className = 'letter-boxes';
    boxes.setAttribute('role', 'group');
    boxes.setAttribute(
      'aria-label',
      'Transcribe la palabra ' + (index + 1) + ' (' + letters.length + (letters.length === 1 ? ' letra' : ' letras') + ')'
    );

    letters.forEach(function (_, letterIndex) {
      const input = doc.createElement('input');
      input.className = 'letter-box';
      input.type = 'text';
      input.maxLength = 1;
      input.setAttribute('maxlength', '1');
      input.setAttribute('inputmode', 'text');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('autocorrect', 'off');
      input.setAttribute('spellcheck', 'false');
      input.dataset.wordIndex = String(index);
      input.dataset.letterIndex = String(letterIndex);
      input.setAttribute(
        'aria-label',
        'Letra ' + (letterIndex + 1) + ' de ' + letters.length + ', palabra ' + (index + 1)
      );
      boxes.appendChild(input);
    });

    const status = doc.createElement('p');
    status.className = 'word-card__status';
    status.setAttribute('aria-live', 'polite');
    status.dataset.wordStatus = '';

    if (!letters.length) {
      card.classList.add('is-unconfigured');
      setCardStatus({ card: card }, 'Falta answer en config.js', 'error');
    }

    card.append(inscription, boxes, status);
    return card;
  }

  function cardInfoFor(node) {
    const box = node && node.closest ? node.closest('.letter-box') : null;
    if (!box) return null;
    const card = box.closest('.word-card');
    if (!card) return null;
    const index = Number(card.dataset.wordIndex);
    const info = transcriptor.cards[index];
    if (!info || info.card !== card) return null;
    return { box: box, card: card, info: info };
  }

  function isSolvedCard(card) {
    return Boolean(card && card.classList.contains('is-correct'));
  }

  function inputsFilled(info) {
    return info.inputs.length > 0 && info.inputs.every(function (box) {
      return box.classList.contains('is-filled');
    });
  }

  function setBoxFilled(box) {
    box.classList.toggle('is-filled', box.value !== '');
  }

  function wordTextOf(info) {
    return info.inputs.map(function (box) { return box.value; }).join('');
  }

  function findNextEmpty(info, fromIndex) {
    const inputs = info.inputs;
    for (let i = fromIndex + 1; i < inputs.length; i += 1) {
      if (!inputs[i].classList.contains('is-filled')) return inputs[i];
    }
    for (let i = 0; i < fromIndex; i += 1) {
      if (!inputs[i].classList.contains('is-filled')) return inputs[i];
    }
    return null;
  }

  function clearWrongState(info) {
    if (isSolvedCard(info.card)) return;
    info.card.classList.remove('is-wrong', 'is-shaking');
    setCardStatus(info, '', '');
  }

  function notify(handlerName) {
    const handler = transcriptor.handlers[handlerName];
    if (typeof handler !== 'function') return;
    const args = Array.prototype.slice.call(arguments, 1);
    handler.apply(null, args);
  }

  function onLetterInput(event) {
    const box = event.target && event.target.closest ? event.target.closest('.letter-box') : null;
    if (!box || box.disabled) return;

    const ctx = cardInfoFor(box);
    if (!ctx) return;
    const info = ctx.info;
    const inputs = info.inputs;
    const position = inputs.indexOf(box);

    if (isSolvedCard(info.card)) {
      box.value = '';
      setBoxFilled(box);
      return;
    }

    /* Estado previo (las clases is-filled se actualizan justo después). */
    const wasFull = inputs.every(function (item) { return item.classList.contains('is-filled'); });

    /* Un solo carácter por casilla: sin espacios y el último introducido. */
    const chars = Array.from(box.value).filter(function (ch) { return ch.trim() !== ''; });
    const ch = chars.length ? chars[chars.length - 1] : '';
    box.value = ch;
    setBoxFilled(box);

    clearWrongState(info);
    notify('onWordEdit', info.index);

    if (!ch) return;

    if (!inputsFilled(info)) {
      const nextEmpty = findNextEmpty(info, position);
      if (nextEmpty) nextEmpty.focus();
      return;
    }

    if (wasFull) {
      /* La palabra ya estaba completa: al cambiar una letra sigue completa,
         así que se valida al instante (y el foco avanza a la siguiente casilla). */
      if (position < inputs.length - 1) inputs[position + 1].focus();
      notify('onWordComplete', info.index, wordTextOf(info));
    } else {
      notify('onWordComplete', info.index, wordTextOf(info));
    }
  }

  function onLetterKeydown(event) {
    const box = event.target && event.target.closest ? event.target.closest('.letter-box') : null;
    if (!box) return;

    const ctx = cardInfoFor(box);
    if (!ctx) return;
    const info = ctx.info;
    const inputs = info.inputs;
    const position = inputs.indexOf(box);

    if (event.key === 'Backspace') {
      if (box.value === '') {
        event.preventDefault();
        if (position > 0 && !inputs[position - 1].disabled) {
          const previous = inputs[position - 1];
          previous.value = '';
          setBoxFilled(previous);
          previous.focus();
          clearWrongState(info);
          notify('onWordEdit', info.index);
        }
      }
      return;
    }

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (position > 0) inputs[position - 1].focus();
      return;
    }

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (position < inputs.length - 1) inputs[position + 1].focus();
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      inputs[0].focus();
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      inputs[inputs.length - 1].focus();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      if (box.disabled || isSolvedCard(info.card)) return;
      if (inputsFilled(info)) {
        clearWrongState(info);
        notify('onWordComplete', info.index, wordTextOf(info));
      }
    }
  }

  function onLetterFocus(event) {
    const box = event.target && event.target.closest ? event.target.closest('.letter-box') : null;
    if (!box || box.disabled) return;
    try {
      box.select();
    } catch (error) {
      /* algunos navegadores no permiten select() en focusin */
    }
  }

  function onLetterPaste(event) {
    const box = event.target && event.target.closest ? event.target.closest('.letter-box') : null;
    if (!box || box.disabled) return;

    const ctx = cardInfoFor(box);
    if (!ctx) return;
    const info = ctx.info;
    if (isSolvedCard(info.card)) return;

    const clipboard = event.clipboardData || global.clipboardData;
    const text = clipboard && typeof clipboard.getData === 'function' ? clipboard.getData('text') : '';
    const chars = Array.from(String(text || '')).filter(function (ch) { return !/\s/.test(ch); });
    if (!chars.length) return;
    event.preventDefault();

    const inputs = info.inputs;
    const start = inputs.indexOf(box);
    let cursor = 0;

    for (let i = start; i < inputs.length && cursor < chars.length; i += 1, cursor += 1) {
      inputs[i].value = chars[cursor];
      inputs[i].classList.add('is-filled');
    }

    clearWrongState(info);
    notify('onWordEdit', info.index);

    if (inputsFilled(info)) {
      notify('onWordComplete', info.index, wordTextOf(info));
    } else {
      const nextEmpty = inputs.find(function (item) { return item.value === ''; });
      if (nextEmpty) nextEmpty.focus();
    }
  }

  function bindTranscriptorEvents(list) {
    if (transcriptor.bound) return;
    transcriptor.bound = true;
    list.addEventListener('input', onLetterInput);
    list.addEventListener('keydown', onLetterKeydown);
    list.addEventListener('focusin', onLetterFocus);
    list.addEventListener('paste', onLetterPaste);
  }

  /**
   * Renderiza todas las palabras configuradas y conecta la ergonomía de las
   * casillas. `handlers` recibe callbacks opcionales:
   *   onWordEdit(index), onWordComplete(index, text)
   *
   * @param {Array<{answer:string, physicalOnly?:boolean}>} words
   * @param {{onWordEdit?:Function, onWordComplete?:Function}} [handlers]
   * @returns {Array<object>} descriptores de tarjeta
   */
  function initTranscriptor(words, handlers) {
    const list = $('#word-list');
    transcriptor.handlers = handlers || {};
    transcriptor.cards = [];
    if (!list) return [];

    const items = Array.isArray(words) ? words : [];
    list.textContent = '';

    items.forEach(function (word, index) {
      const card = createWordCard(word, index, items.length);
      list.appendChild(card);
      transcriptor.cards.push({
        index: index,
        card: card,
        inputs: $$('.letter-box', card),
        physicalOnly: Boolean(word && word.physicalOnly),
        answer: String(word && word.answer != null ? word.answer : '').trim().toLowerCase()
      });
    });

    bindTranscriptorEvents(list);
    return transcriptor.cards;
  }

  function getWordCard(index) {
    const info = transcriptor.cards[index];
    return info ? info.card : null;
  }

  function getWordText(index) {
    const info = transcriptor.cards[index];
    return info ? wordTextOf(info) : '';
  }

  function wordIsFilled(index) {
    const info = transcriptor.cards[index];
    return info ? inputsFilled(info) : false;
  }

  /** Escribe las letras indicadas en las casillas de una palabra. */
  function fillWord(index, letters) {
    const info = transcriptor.cards[index];
    if (!info) return;
    const chars = Array.from(String(letters == null ? '' : letters));
    info.inputs.forEach(function (box, i) {
      box.value = chars[i] || '';
      setBoxFilled(box);
    });
  }

  /**
   * Marca una palabra como correcta: verde/dorado y casillas deshabilitadas.
   * @param {number} index
   * @param {{status?:string}} [options]
   */
  function setWordSolved(index, options) {
    const info = transcriptor.cards[index];
    if (!info) return;
    const opts = options || {};

    info.card.classList.remove('is-wrong', 'is-shaking');
    info.card.classList.add('is-correct');
    info.inputs.forEach(function (box) {
      box.disabled = true;
      box.setAttribute('aria-disabled', 'true');
    });
    setCardStatus(info, opts.status || 'Descifrada', 'success');
    info.card.setAttribute(
      'aria-label',
      'Palabra ' + (index + 1) + ' de ' + transcriptor.cards.length + ': descifrada'
    );
  }

  /**
   * Marca una palabra como incorrecta (rojo + shake) sin borrar sus letras.
   * @param {number} index
   * @param {string} [message]
   */
  function setWordWrong(index, message) {
    const info = transcriptor.cards[index];
    if (!info || isSolvedCard(info.card)) return;

    info.card.classList.add('is-wrong');
    setCardStatus(info, message || 'Revisa las letras e inténtalo de nuevo.', 'error');
    shake(info.card);
  }

  /** Limpia el estado de error de una palabra (al volver a escribir). */
  function clearWordWrong(index) {
    const info = transcriptor.cards[index];
    if (info) clearWrongState(info);
  }

  /** Devuelve todas las casillas y tarjetas a su estado vacío inicial. */
  function resetTranscriptor() {
    transcriptor.cards.forEach(function (info) {
      info.card.classList.remove('is-correct', 'is-wrong', 'is-shaking');
      info.inputs.forEach(function (box) {
        box.value = '';
        box.disabled = false;
        box.removeAttribute('aria-disabled');
        box.classList.remove('is-filled');
      });
      setCardStatus(info, '', '');
      info.card.setAttribute(
        'aria-label',
        'Palabra ' + (info.index + 1) + ' de ' + transcriptor.cards.length
      );
    });
  }

  /** Lleva el foco a la primera casilla vacía de la primera palabra pendiente. */
  function focusFirstUnsolved() {
    const pending = transcriptor.cards.filter(function (info) {
      return !isSolvedCard(info.card) && info.inputs.length > 0;
    });
    if (!pending.length) return false;

    const info = pending[0];
    const target = info.inputs.find(function (box) { return box.value === ''; }) || info.inputs[0];
    if (!target || target.disabled) return false;
    target.focus();
    return true;
  }

  /* ======================================================================
     API PÚBLICA
     ====================================================================== */

  TC.ui = {
    SCREENS: SCREENS,
    $: $,
    $$: $$,
    showView: showView,
    setProgress: setProgress,
    toast: toast,
    openModal: openModal,
    closeModal: closeModal,
    shake: shake,
    setSealError: setSealError,
    pulseOracle: pulseOracle,
    initDictionary: initDictionary,
    initTutorialExamples: initTutorialExamples,
    filterDictionary: filterDictionary,
    isSheetMode: isSheetMode,
    setSheet: setSheet,
    toggleSheet: toggleSheet,
    syncDictionaryMode: syncDictionaryMode,
    trapSheetFocus: trapSheetFocus,
    prefersReducedMotion: prefersReducedMotion,
    isMobileLikeViewport: isMobileLikeViewport,
    revealInput: revealInput,
    initViewportReveal: initViewportReveal,
    toTengwarClusters: toTengwarClusters,
    createTengwarWord: function (text, punctuation) {
      return buildTengwarWord(toTengwarClusters(text), punctuation || '');
    },
    initTranscriptor: initTranscriptor,
    resetTranscriptor: resetTranscriptor,
    fillWord: fillWord,
    getWordText: getWordText,
    wordIsFilled: wordIsFilled,
    getWordCard: getWordCard,
    setWordSolved: setWordSolved,
    setWordWrong: setWordWrong,
    clearWordWrong: clearWordWrong,
    focusFirstUnsolved: focusFirstUnsolved
  };
})(window);
