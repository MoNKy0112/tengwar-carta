/* ==========================================================================
   questions-recharge.js — Preguntas para RECARGAR pistas del Palantír

   Se usan cuando el jugador no tiene pistas disponibles: responde una de
   estas preguntas (sin gastar pistas) y, si acierta, recupera 3 pistas.
   Cada pregunta se usa una sola vez; al acertar comienza un cooldown de
   3 minutos y, cuando se agotan todas, ya no se puede recargar así.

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
      id: 'jugador-favorito',
      question:'¿Cuál es mi jugador retiradode futbol favorito ?',
      answers: ['Falcao','El pibe','Eden Hazard','Zinedine Zidane'],
      correct: 'Eden Hazard',
      failureMessage: 'Taba complejita la verdad',
      successMessage: ':O no me lo esperaba'
    },
    {
      id: 'recarga-comunidad-anillo',
      question: '¿Cuántos miembros forman la Comunidad del Anillo?',
      answers: ['7', '8', '9', '10'],
      correct: '9',
      failureMessage: 'Cuenta otra vez: Frodo, Sam, Merry, Pippin, Gandalf, Aragorn, Boromir, Legolas y Gimli.',
      successMessage: '¡Nueve! La Comunidad queda formada.'
    },
    {
      id: 'recarga-palantir-saruman',
      question: '¿Cómo se llama la esfera que usa Saruman para ver a lo lejos?',
      answers: ['Palantír', 'Silmaril', 'Anillo Único', 'Espejo de Galadriel'],
      correct: 'Palantír',
      failureMessage: 'No es esa: piensa en la piedra vidente de Saruman.',
      successMessage: '¡Palantír! Saruman observa a través de ella.'
    },
    {
      id: 'recarga-monte-destino',
      question: '¿Dónde se destruye el Anillo Único?',
      answers: ['En el Monte del Destino', 'En Rivendel', 'En Minas Tirith', 'En Isengard'],
      correct: 'En el Monte del Destino',
      failureMessage: 'No es ese lugar: el Anillo debe volver al fuego donde fue forjado.',
      successMessage: '¡En el Monte del Destino, en Mordor!'
    },
    {
      id: 'recarga-gollum',
      question: '¿Qué criatura guía a Frodo y Sam hasta Mordor?',
      answers: ['Gollum', 'Faramir', 'Boromir', 'Théoden'],
      correct: 'Gollum',
      failureMessage: 'No: esa criatura no los guía hasta Mordor.',
      successMessage: '¡Gollum! Los guía, aunque no sea de fiar.'
    },
  ];
})(window);
