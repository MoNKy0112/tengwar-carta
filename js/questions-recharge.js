/* ==========================================================================
   questions-recharge.js — Preguntas para RECARGAR pistas del Palantír

   Se usan cuando el jugador no tiene pistas disponibles: responde una de
   estas preguntas (sin gastar pistas) y, si acierta, recupera una pista.

   Duplica la plantilla comentada por cada pregunta. No pongas datos sensibles:
   este archivo se descarga al navegador y las respuestas pueden inspeccionarse.

   Cada pregunta necesita:
     · id único (no lo repitas con las de questions.js)
     · question: texto de la pregunta
     · answers: exactamente cuatro opciones
     · correct: una de las cuatro opciones (se compara sin distinguir mayúsculas)
     · failureMessage / successMessage: mensajes opcionales del Palantír
   ========================================================================== */
(function (global) {
  'use strict';

  global.TC = global.TC || {};
  global.TC.RECHARGE_QUESTIONS = [
    /* PLANTILLA: quita los comentarios y copia este bloque para añadir más.
    {
      id: 'recarga-ejemplo',
      question: '¿Pregunta de ejemplo?',
      answers: ['Opción correcta', 'Opción 2', 'Opción 3', 'Opción 4'],
      correct: 'Opción correcta',
      failureMessage: 'Mensaje si falla',
      successMessage: 'Mensaje si acierta'
    }
    */
    {
      id: 'recarga-cifras-sello',
      question: '¿Cuántas cifras tiene el código del sello?',
      answers: ['4', '5', '6', '7'],
      correct: '6',
      failureMessage: 'Cuenta otra vez las casillas del sello.',
      successMessage: 'Exacto: seis cifras.'
    },
    {
      id: 'recarga-mellon',
      question: '¿Qué significa «mellon» en sindarin?',
      answers: ['Amigo', 'Puerta', 'Noche', 'Rey'],
      correct: 'Amigo',
      failureMessage: 'Casi: piensa en la contraseña que abre la puerta.',
      successMessage: '¡Mellon! Amigo.'
    },
    {
      id: 'recarga-tengwar',
      question: '¿Cómo se llama la escritura élfica de esta carta?',
      answers: ['Tengwar', 'Cirth', 'Runas', 'Latín'],
      correct: 'Tengwar',
      failureMessage: 'No es esa: mira el título de la página.',
      successMessage: 'Sí: Tengwar.'
    },
    {
      id: 'recarga-coma',
      question: '¿Cómo se dibuja la coma en esta carta?',
      answers: ['Un punto dorado a media altura', 'Dos puntos apilados', 'Una raya horizontal', 'Un triángulo'],
      correct: 'Un punto dorado a media altura',
      failureMessage: 'Revisa la leyenda al pie de la carta.',
      successMessage: 'Correcto: un punto dorado a media altura.'
    },
    {
      id: 'recarga-gandalf',
      question: '¿Qué mago grita «¡No puedes pasar!» en Moria?',
      answers: ['Saruman', 'Gandalf', 'Radagast', 'Elrond'],
      correct: 'Gandalf',
      failureMessage: 'No era ese mago.',
      successMessage: '¡Gandalf! El Palantír recupera su luz.'
    },
    {
      id: 'recarga-anillo',
      question: '¿Qué objeto lleva Frodo en «El Señor de los Anillos»?',
      answers: ['Un anillo', 'Una espada', 'Un amuleto', 'Una corona'],
      correct: 'Un anillo',
      failureMessage: 'Piensa en el título de la obra.',
      successMessage: 'Un anillo, sí.'
    }
  ];
})(window);
