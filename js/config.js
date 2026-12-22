/* ==========================================================================
   config.js — Configuración y datos del minijuego
   ==========================================================================

   FORMATO DE DATOS
   ────────────────
   CONFIG.game.salt        Sal única para todos los hashes (texto plano).
   CONFIG.game.sealHash    sha256WithSalt(códigoDe6Dígitos, salt).
   CONFIG.game.words       Array ordenado de palabras:
                             { hash: '<hex>', answer: 'palabra', physicalOnly?: true }
                           · hash: sha256WithSalt(answer, salt)
                           · answer: palabra en español (minúsculas, sin signos).
                             Se usa para las casillas, el autocompletado del
                             Palantír y el mensaje final; el hash sigue siendo
                             la fuente de verdad al validar.
                           · physicalOnly: true -> el jugador debe consultar
                             su carta física para resolver esa palabra.
   CONFIG.TENGWAR_MAP      Diccionario de referencia:
                             { symbolChar, spanishLetter, name }
   CONFIG.ORACLE_TRIVIA    Preguntas del Palantír:
                             { id, question, options: { A, B, C, D }, correctHash }
                           · correctHash: sha256WithSalt(opciónCorrecta, salt)

   Todos los hashes se generan con tools/hash-generator.html y usan la misma
   fórmula que js/crypto.js: SHA-256(salt + texto con trim y minúsculas).
   ========================================================================== */
(function (global) {
  'use strict';

  const CONFIG = {
    game: {
      title: 'La Carta de la Puerta Oeste',
      chapter: 'Capítulo I · La Puerta Oeste',

      /* Sal compartida por el código de desbloqueo, las palabras y la trivia. */
      salt: 'mellon',

      /* Código de desbloqueo: 281911 (no se guarda en claro). */
      sealHash: '138da82b48420ba8b7a3f842b54870af03e04c9134b9674ac81259faed6663bb',
      codeLength: 6,

      /* --------------------------------------------------------------------
         EJEMPLO TEMPORAL DE 6 PALABRAS
         Frase de prueba: «la luz de las estrellas brilla».
         Cada hash es SHA-256('mellon' + palabra en minúsculas).
         'estrellas' está marcada como physicalOnly: true (solo carta física).
         Al usar palabras reales, elimina el comentario con la frase.
         -------------------------------------------------------------------- */
      words: [
        { hash: 'bb8e57deb51baa2d609e1862b9d71d9ca613e0b4cde2083d13ea129b1b06c2e4', answer: 'la' },
        { hash: '25f06abecb6547554a38950ddb19adbf135ee2dc1c89d283d23406413dc034b3', answer: 'luz' },
        { hash: 'a3a432ec6534b49e0456e3def02b56909fd6abaf26f07bc565f4de5f0b141482', answer: 'de' },
        { hash: 'ed026bed11ec25f770bd6bd9bc07f19c3934b8bf96316d346d58886f44d5e0ab', answer: 'las' },
        { hash: 'a38937ea1899427b3eb8c0bec84f6c539975c99f1794595bae1a75e71204a156', answer: 'estrellas', physicalOnly: true },
        { hash: '5fbd40d1bf14f88aaf0c539fc9e00a5a3a7e42cab038c11c185dc418b4d933a1', answer: 'brilla' }
      ]
    },

    /* ------------------------------------------------------------------------
       TENGWAR_MAP — Diccionario de referencia editable.
       Sigue la disposición clásica de las fuentes Tengwar (Dan Smith /
       Tengwar Telcontar): las columnas son las témar (1/q/a/z, 2/w/s/x, …)
       y las filas las tyeller (1–6, 7–9).
       symbolChar: carácter/tecla que produce el glifo en las fuentes Tengwar.
       spanishLetter: equivalencia orientativa en español (depende del modo:
       Quenya, Sindarin, uso general…). Ajusta los valores a tu modo.
       name: nombre tradicional de la letra tengwa.
       ------------------------------------------------------------------------ */
    TENGWAR_MAP: [
      /* Témar I–IV · tyeller 1–4 (los signos principales) */
      { symbolChar: '1', spanishLetter: 't', name: 'Tinco' },
      { symbolChar: 'q', spanishLetter: 'p', name: 'Parma' },
      { symbolChar: 'a', spanishLetter: 'ch', name: 'Calma' },
      { symbolChar: 'z', spanishLetter: 'k', name: 'Quesse' },

      { symbolChar: '2', spanishLetter: 'd', name: 'Ando' },
      { symbolChar: 'w', spanishLetter: 'b', name: 'Umbar' },
      { symbolChar: 's', spanishLetter: 'y', name: 'Anga' },       // como la «j» inglesa (/dʒ/)
      { symbolChar: 'x', spanishLetter: 'g', name: 'Ungwe' },

      { symbolChar: '3', spanishLetter: 'z', name: 'Thúle' },      // «th» sorda (/θ/), como la «z» española
      { symbolChar: 'e', spanishLetter: 'f', name: 'Formen' },
      { symbolChar: 'd', spanishLetter: 'sh', name: 'Harma' },     // «sh» inglesa (/ʃ/)
      { symbolChar: 'c', spanishLetter: 'hw', name: 'Hwesta' },

      { symbolChar: '4', spanishLetter: 'd', name: 'Anto' },       // «dh» sonora (/ð/)
      { symbolChar: 'r', spanishLetter: 'v', name: 'Ampa' },
      { symbolChar: 'f', spanishLetter: 'zh', name: 'Anca' },      // como la «j» francesa (/ʒ/)
      { symbolChar: 'v', spanishLetter: 'nqu', name: 'Unque' },

      /* Témar I–IV · tyeller 5–6 (nasales y aproximantes) */
      { symbolChar: '5', spanishLetter: 'n', name: 'Númen' },
      { symbolChar: 't', spanishLetter: 'm', name: 'Malta' },
      { symbolChar: 'g', spanishLetter: 'ñ', name: 'Ñoldo' },
      { symbolChar: 'b', spanishLetter: 'ng', name: 'Ñwalme' },

      { symbolChar: '6', spanishLetter: 'r suave', name: 'Óre' },   // r simple tras vocal
      { symbolChar: 'y', spanishLetter: 'v', name: 'Vala' },
      { symbolChar: 'h', spanishLetter: 'y', name: 'Anna' },       // y consonántica (/j/)
      { symbolChar: 'n', spanishLetter: 'w', name: 'Vilya' },

      /* Tengwar adicionales */
      { symbolChar: '7', spanishLetter: 'r fuerte', name: 'Rómen' }, // r inicial, tras consonante o rr
      { symbolChar: 'u', spanishLetter: 'rd', name: 'Arda' },
      { symbolChar: 'j', spanishLetter: 'l', name: 'Lambe' },
      { symbolChar: 'm', spanishLetter: 'ld', name: 'Alda' },

      { symbolChar: '8', spanishLetter: 's', name: 'Silme' },
      { symbolChar: 'i', spanishLetter: 's', name: 'Silme nuquerna' },
      { symbolChar: 's-final', spanishLetter: 's (final)', name: 'Sa-rince ending' },
      { symbolChar: 'k', spanishLetter: 'ss', name: 'Esse' },
      { symbolChar: ',', spanishLetter: 'ss', name: 'Esse nuquerna' },

      { symbolChar: '9', spanishLetter: 'h', name: 'Hyarmen' },
      { symbolChar: 'o', spanishLetter: 'hw', name: 'Hwesta sindarinwa' },
      { symbolChar: 'l', spanishLetter: 'i', name: 'Yanta' },      // semivocal (e-glide)
      { symbolChar: '.', spanishLetter: 'w', name: 'Úrë' },        // semivocal (u-glide)

      /* Tehtar vocálicas: se muestran sobre el portador corto de la fuente. */
      { symbolChar: 'á', spanishLetter: 'a', name: 'Tehta de a', tehta: 'a' },
      { symbolChar: 'é', spanishLetter: 'e', name: 'Tehta de e', tehta: 'e' },
      { symbolChar: 'í', spanishLetter: 'i', name: 'Tehta de i', tehta: 'i' },
      { symbolChar: 'ó', spanishLetter: 'o', name: 'Tehta de o', tehta: 'o' },
      { symbolChar: 'ú', spanishLetter: 'u', name: 'Tehta de u', tehta: 'u' },
      { symbolChar: 'ý', spanishLetter: 'y (vocálica)', name: 'Tehta de i · Y vocálica', tehta: 'i' },

      /* Dígrafos y equivalencias que ayudan a leer la ortografía española. */
      { symbolChar: 'c-k', spanishLetter: 'c (ca/co/cu)', name: 'C fuerte · Quesse', glyphNames: ['Quesse'] },
      { symbolChar: 'c-soft', spanishLetter: 'c (ce/ci)', name: 'C suave · Thúle', glyphNames: ['Thúle'] },
      { symbolChar: 'j-rough', spanishLetter: 'j', name: 'Harma · jota aproximada', glyphNames: ['Harma'] },
      { symbolChar: 'll', spanishLetter: 'll', name: 'Dígrafo ll · Lambe doble', glyphNames: ['Lambe', 'Lambe'] },
      { symbolChar: 'q-letter', spanishLetter: 'q', name: 'Q · Quesse en qu', glyphNames: ['Quesse'] },
      { symbolChar: 'rr', spanishLetter: 'rr', name: 'Dígrafo rr · Rómen (r fuerte)', glyphNames: ['Rómen'] },
      { symbolChar: 'qu', spanishLetter: 'qu', name: 'Dígrafo qu · Quesse', glyphNames: ['Quesse'] },
      { symbolChar: 'gu', spanishLetter: 'gu', name: 'Dígrafo gu · Ungwe', glyphNames: ['Ungwe'] },
      { symbolChar: 'x-ks', spanishLetter: 'x', name: 'X · sonido ks', glyphNames: ['Quesse', 'Silme'] }
    ],

    /* ------------------------------------------------------------------------
       ORACLE_TRIVIA — 3 preguntas de ejemplo.
       correctHash = sha256WithSalt(texto exacto de la opción correcta, salt).
       La opción correcta no se indica en claro: se comprueba con verifyHash().
       ------------------------------------------------------------------------ */
    ORACLE_TRIVIA: [
      {
        id: 'mellon-meaning',
        question: '¿Qué significa «mellon» en sindarin?',
        options: {
          A: 'Puerta',
          B: 'Amigo',
          C: 'Noche',
          D: 'Rey'
        },
        correctHash: '61e24e649bf5e8458ccee2a216c9cf42da638c1952151cdec35420edd8cf6ad7'
      },
      {
        id: 'pedo-meaning',
        question: 'En «Pedo Mellon a Minno», ¿qué significa «Pedo»?',
        options: {
          A: 'Di, habla',
          B: 'Entra',
          C: 'Amigo',
          D: 'Puerta'
        },
        correctHash: '6fd6d8ff398c1b705571aed9013c479715272533e9929cccb71251795f6c9753'
      },
      {
        id: 'minno-meaning',
        question: '¿Qué significa «Minno»?',
        options: {
          A: 'Amigo',
          B: 'Noche',
          C: 'Entra',
          D: 'Rey'
        },
        correctHash: 'b85e38737c0236edaab348f8ef5b7ea0695d7a35d0b9ed0b9217eb34eb4c29ac'
      }
    ]
  };

  global.TC = global.TC || {};
  global.TC.CONFIG = CONFIG;
  global.TC.TENGWAR_MAP = CONFIG.TENGWAR_MAP;
  global.TC.ORACLE_TRIVIA = CONFIG.ORACLE_TRIVIA;
})(window);
