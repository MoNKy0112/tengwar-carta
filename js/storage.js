/* ==========================================================================
   storage.js — Persistencia del progreso del jugador (ES Module)
   Clave única: 'tengwar_carta_save_v1'
   Forma del estado:
     {
       unlocked: boolean,                 // ya superó el código de 6 dígitos
       solvedWords: { [indice]: texto },  // índice de palabra -> texto escrito
       oracleCharges: number,             // estrellas / ayudas disponibles
       usedTriviaIds: string[],           // ids de preguntas ya presentadas o respondidas
       pendingTriviaId: string|null,      // pregunta pendiente de responder (no se puede saltar)
       rechargeCooldownUntil: number      // ms epoch hasta los que no se puede usar pregunta de recarga (0 = disponible)
     }
   ========================================================================== */

export const STORAGE_KEY = 'tengwar_carta_save_v1';

/* Los valores iniciales y máximos viven en settings.js. */
const ORACLE_SETTINGS = globalThis.TC && globalThis.TC.SETTINGS && globalThis.TC.SETTINGS.palantir
  ? globalThis.TC.SETTINGS.palantir
  : {};
const MAX_ORACLE_CHARGES = Number.isFinite(Number(ORACLE_SETTINGS.maxCharges))
  ? Math.max(0, Math.floor(Number(ORACLE_SETTINGS.maxCharges)))
  : 3;
const INITIAL_ORACLE_CHARGES = Number.isFinite(Number(ORACLE_SETTINGS.startingCharges))
  ? Math.max(0, Math.min(MAX_ORACLE_CHARGES, Math.floor(Number(ORACLE_SETTINGS.startingCharges))))
  : Math.min(3, MAX_ORACLE_CHARGES);

export const DEFAULT_STATE = Object.freeze({
  unlocked: false,
  solvedWords: Object.freeze({}),
  oracleCharges: INITIAL_ORACLE_CHARGES,
  usedTriviaIds: Object.freeze([]),
  pendingTriviaId: null,
  rechargeCooldownUntil: 0
});

/* Reserva en memoria por si localStorage está bloqueado o no existe. */
let memoryRaw = null;

/** @returns {typeof DEFAULT_STATE} Estado inicial nuevo y mutable. */
function createDefaultState() {
  return {
    unlocked: false,
    solvedWords: {},
    oracleCharges: INITIAL_ORACLE_CHARGES,
    usedTriviaIds: [],
    pendingTriviaId: null,
    rechargeCooldownUntil: 0
  };
}

/**
 * Devuelve localStorage si se puede usar; en caso contrario, null.
 * @returns {Storage|null}
 */
function getLocalStorage() {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return null;
    const probe = STORAGE_KEY + '__probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch (error) {
    return null;
  }
}

function readRaw() {
  const storage = getLocalStorage();
  if (!storage) return memoryRaw;
  try {
    return storage.getItem(STORAGE_KEY);
  } catch (error) {
    return memoryRaw;
  }
}

/**
 * @param {string} raw
 * @returns {boolean}
 */
function writeRaw(raw) {
  const storage = getLocalStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, raw);
      memoryRaw = null;
      return true;
    } catch (error) {
      /* cuota agotada o acceso denegado: se intenta la reserva en memoria */
    }
  }
  memoryRaw = raw;
  return false;
}

function removeRaw() {
  memoryRaw = null;
  const storage = getLocalStorage();
  if (!storage) return false;
  try {
    storage.removeItem(STORAGE_KEY);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Normaliza y valida un estado: descarta campos desconocidos y corrige tipos.
 * @param {*} raw
 * @returns {{unlocked:boolean, solvedWords:Object<string,string>, oracleCharges:number, usedTriviaIds:string[], pendingTriviaId:string|null, rechargeCooldownUntil:number}}
 */
function sanitizeState(raw) {
  const state = createDefaultState();

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return state;

  state.unlocked = raw.unlocked === true;

  if (raw.solvedWords && typeof raw.solvedWords === 'object' && !Array.isArray(raw.solvedWords)) {
    Object.keys(raw.solvedWords).forEach((key) => {
      const value = raw.solvedWords[key];
      if (/^\d+$/.test(key) && typeof value === 'string' && value.trim() !== '') {
        state.solvedWords[key] = value;
      }
    });
  }

  const charges = Number(raw.oracleCharges);
  if (Number.isFinite(charges) && charges >= 0) {
    state.oracleCharges = Math.min(MAX_ORACLE_CHARGES, Math.floor(charges));
  }

  if (Array.isArray(raw.usedTriviaIds)) {
    const seen = new Set();
    raw.usedTriviaIds.forEach((id) => {
      if (typeof id === 'string' && id.trim() !== '' && !seen.has(id)) {
        seen.add(id);
        state.usedTriviaIds.push(id);
      }
    });
  }

  if (typeof raw.pendingTriviaId === 'string' && raw.pendingTriviaId.trim() !== '') {
    state.pendingTriviaId = raw.pendingTriviaId;
  }

  const cooldownUntil = Number(raw.rechargeCooldownUntil);
  if (Number.isFinite(cooldownUntil) && cooldownUntil > 0) {
    state.rechargeCooldownUntil = Math.floor(cooldownUntil);
  }

  return state;
}

/**
 * Guarda el progreso bajo la clave 'tengwar_carta_save_v1'.
 * Solo persiste los cinco campos del estado; el resto se ignora.
 *
 * @param {object} state
 * @returns {boolean} true si se guardó; false si solo se retuvo en memoria.
 */
export function saveState(state) {
  const clean = sanitizeState(state);
  try {
    return writeRaw(JSON.stringify(clean));
  } catch (error) {
    return false;
  }
}

/**
 * Carga el progreso guardado. Si no existe o está corrupto, devuelve un
 * estado inicial. Siempre devuelve un objeto nuevo que se puede mutar.
 *
 * @returns {{unlocked:boolean, solvedWords:Object<string,string>, oracleCharges:number, usedTriviaIds:string[], pendingTriviaId:string|null, rechargeCooldownUntil:number}}
 */
export function loadState() {
  const raw = readRaw();
  if (!raw) return createDefaultState();

  try {
    return sanitizeState(JSON.parse(raw));
  } catch (error) {
    return createDefaultState();
  }
}

/**
 * Borra la partida guardada y devuelve el estado inicial.
 *
 * @returns {{unlocked:boolean, solvedWords:Object<string,string>, oracleCharges:number, usedTriviaIds:string[], pendingTriviaId:string|null, rechargeCooldownUntil:number}}
 */
export function resetState() {
  removeRaw();
  return createDefaultState();
}
