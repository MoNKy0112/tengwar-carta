/* ==========================================================================
   crypto.js — Hashing SHA-256 con sal (ES Module, Web Crypto API)
   ========================================================================== */

const encoder = new TextEncoder();
const HEX_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Normaliza el texto antes de cifrarlo: recorta espacios y pasa a minúsculas.
 * @param {*} text
 * @returns {string}
 */
function normalizeText(text) {
  return String(text == null ? '' : text).trim().toLowerCase();
}

/**
 * Obtiene crypto.subtle o lanza un error claro si el contexto no lo soporta.
 * @returns {SubtleCrypto}
 */
function getSubtle() {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API no está disponible en este contexto (se requiere HTTPS o localhost).');
  }
  return subtle;
}

/**
 * Convierte un ArrayBuffer en una cadena hexadecimal en minúsculas.
 * @param {ArrayBuffer} buffer
 * @returns {string}
 */
function bufferToHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Calcula SHA-256 de la concatenación `salt + textoNormalizado`.
 * El texto se normaliza con trim() y toLowerCase().
 *
 * @param {*} text Texto de entrada (código, palabra, etc.).
 * @param {string} [salt=''] Sal proveniente de la configuración.
 * @returns {Promise<string>} Hash hexadecimal de 64 caracteres en minúsculas.
 */
export async function sha256WithSalt(text, salt = '') {
  const normalized = normalizeText(text);
  const salted = String(salt == null ? '' : salt) + normalized;
  const digest = await getSubtle().digest('SHA-256', encoder.encode(salted));
  return bufferToHex(digest);
}

/**
 * Verifica que el hash de `input` (con la misma sal y normalización) coincide
 * con `expectedHash`. La comparación recorre todos los caracteres para no
 * filtrar información por tiempo de ejecución.
 *
 * @param {*} input Texto introducido por el jugador.
 * @param {string} expectedHash Hash hexadecimal esperado (64 caracteres).
 * @param {string} [salt=''] Sal usada al generar el hash esperado.
 * @returns {Promise<boolean>}
 */
export async function verifyHash(input, expectedHash, salt = '') {
  const expected = String(expectedHash == null ? '' : expectedHash).trim().toLowerCase();
  if (!HEX_PATTERN.test(expected)) return false;

  const actual = await sha256WithSalt(input, salt);

  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}
