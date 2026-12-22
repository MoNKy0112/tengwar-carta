/* ==========================================================================
   questions.js — Preguntas personalizadas del Palantír

   Duplica la plantilla comentada por cada pregunta. No pongas datos sensibles:
   este archivo se descarga al navegador y las respuestas pueden inspeccionarse.

   Si el array queda vacío, la app conserva las preguntas de demostración de
   config.js hasta que añadas las tuyas.
   ========================================================================== */
(function (global) {
  'use strict';

  global.TC = global.TC || {};
  global.TC.PERSONAL_QUESTIONS = [
    /* PLANTILLA: quita los comentarios y copia este bloque para añadir más.
    {
      id: 'color-favorito',
      question: '¿Cuál es mi color favorito?',
      answers: ['Morado', 'Azul', 'Verde', 'Negro'],
      correct: 'Morado',
      failureMessage: 'Como pudiste fallar esto tan sencillo :o',
      successMessage: 'Muy Bieeen :)'
    }
    */
   {
      id: 'color-favorito',
      question: '¿Cuál es mi color favorito?',
      answers: ['Morado', 'Azul', 'Verde', 'Negro'],
      correct: 'Morado',
      failureMessage: 'Como pudiste fallar esto tan sencillo :o',
      successMessage: 'Muy Bieeen :)'
    },
    {
      id: 'equipo-favorito',
      question: '¿Cuál es mi equipo favorito?',
      answers: ['Real Madrid', 'Barcelona', 'Atletico de Madrid', 'Manchester United'],
      correct: 'Real Madrid',
      failureMessage: 'Noooo weey',
      successMessage: 'Esoooo'
    },
    {
      id: 'pelicula-favorita',
      question: '¿Cuál es mi saga de películas favorita?',
      answers: ['El Señor de los Anillos', 'Avengers', 'Star Wars', 'Shrek'],
      correct: 'El Señor de los Anillos',
      failureMessage: 'Como pudiste fallar esto tan sencillo :o',
      successMessage: 'Sencillito'
    }
  ];
})(window);
