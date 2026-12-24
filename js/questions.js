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
    },
    {
      id: 'iguana',
      question:'habia una vez una iguana...',
      answers: ['Que fumaba marihuana','que tomaba cafe','que lloraba por sus hijos','que era verde'],
      correct: 'que tomaba cafe',
      failureMessage: 'como va a fumar marihuana una iguana?',
      successMessage: 'a la hora del te'
    },
    {
      id: 'comida-favorita',
      question:'¿Cuál es mi comida favorita?',
      answers: ['Pizza','Sushi','Hamburguesa','Tacos'],
      correct: 'Tacos',
      failureMessage: ':(',
      successMessage: '¡Correcto!'
    },
    {
      id: 'madrugar-trasnochar',
      question:'¿Soy más de madrugar o de trasnochar?',
      answers: ['Madrugar', 'Trasnochar', 'Las dos', 'Ninguna'],
      correct: 'Trasnochar',
      failureMessage: 'Pues no sé...',
      successMessage: '¡Correcto!'
    },
    {
      id: 'sabor-favorito',
      question:'¿Cuál es mi sabor de helado de creepes favorito?',
      answers: ['ChesseCake de limon','Chocolate','Coffe Toffe','Choco Rochelle'],
      correct: 'Choco Rochelle',
      failureMessage: 'o:',
      successMessage: '¡Correcto!'
    },
    {
      id: 'anime',
      question:'¿Cuál es mi anime favorito?',
      answers: ['Naruto','Hunter X Hunter','Dragon Ball','My Hero Academia'],
      correct: 'Hunter X Hunter',
      failureMessage: 'Me duele',
      successMessage: '¡Correcto!'
    },
    {
      id: 'animal',
      question:'¿Cual es mi animal favorito?',
      answers: ['Perro','Gato','Zorro','Mapache'],
      correct: 'Zorro',
      failureMessage: 'ta dificil hasta para mi',
      successMessage: 'o eso creo xD'
    },
    {
      id: 'materia',
      question:'¿En que materia nos conocimos?',
      answers: ['Calculo Integral','Calculo multvariable','Fundamentos de Elec. y Mag.','Fundamentos de mecanica'],
      correct: 'Calculo Integral',
      failureMessage: 'Pues no sé...',
      successMessage: '¡Correcto!'
    },
    {
      id: 'profesion',
      question:'¿Qué quería ser de grande cuando era niño?',
      answers: ['Doctor','Maestro','Veterinario','Ingeniero'],
      correct: 'Veterinario',
      failureMessage: 'Pues no sé...',
      successMessage: '¡Correcto!'
    },
    {
      id: 'materia-favorita',
      question:'¿Cual era mi materia favorita del colegio?',
      answers: ['Educacion Fisica','Ingles','Tecnologia','Ninguna'],
      correct: 'Ninguna',
      failureMessage: 'Todo me aburria jeje',
      successMessage: 'Exacto, todas me aburrian jeje'
    },
    {
      id: 'seleccion-futbol',
      question:'¿Cual es mi seleccion de futbol favorita?',
      answers: ['Colombia','Brasil','Portugal','Inglaterra'],
      correct: 'Brasil',
      failureMessage: 'Nooo',
      successMessage: 'ohh Nicee'
    },
    {
      id: 'apodo',
      question:'¿Cual es mi apodo?',
      answers: ['Gatito','Bobo','Tontito','Osito'],
      correct: 'Gatito',
      failureMessage: ':<',
      successMessage: '<3'
    },
    {
      id: 'numero-favorito',
      question:'¿Cual es mi numero favorito?',
      answers: ['5','7','15','27'],
      correct: '5',
      failureMessage: 'Incorrecto',
      successMessage: '¡Correcto!'
    },
    {
      id: 'amor',
      question:'¿Del 1 al 10 cuanto te amoro?',
      answers: ['1','10','7','3 Millones'],
      correct: '7',
      failureMessage: 'Sad',
      successMessage: '7 siempre es mejor que el 10'
    },
    {
      id: 'super heroe',
      question:'¿Cual es mi superhéroe favorito?',
      answers: ['Wolverine','Batman','Capitan America','Thor'],
      correct: 'Wolverine',
      failureMessage: 'Nooo',
      successMessage: '¡Correcto!'
    },
    {
      id: 'personaje',
      question:'¿Cual es mi personaje del MCU favorito?',
      answers: ['Loki','Capitán América','Wolverine','Profesor Charles Xavier'],
      correct: 'Loki',
      failureMessage: 'Nooo',
      successMessage: '¡Correcto!'
    },
    {
      id: 'villano',
      question:'¿Quien es mi villano favorito?',
      answers: ['Thanos','Magneto','Doctor Doom','Gru'],
      correct: 'Gru',
      failureMessage: 'Nooo JAJAJA',
      successMessage: 'Esooo'
    },
    {
      id: 'personaje-lotr',
      question:'¿Cual es mi personaje favorito de El Señor de los Anillos favorito?',
      answers: ['Frodo','Gandalf','Legolas','Aragorn'],
      correct: 'Aragorn',
      failureMessage: 'Nooo',
      successMessage: '¡Correcto!'
    },
    {
      id: 'lugar-favorito',
      question:'¿Prefiero la playa, la montaña o una ciudad grande?',
      answers: ['La playa','La montaña','Una ciudad grande','No tengo preferencia'],
      correct: 'la montaña',
      failureMessage: 'Nooo',
      successMessage: '¡Correcto!'
    },
    {
      id: 'miedo',
      question:'¿A qué le tengo más miedo?',
      answers: ['a tus golpes','abejas','alturas','oscuridad'],
      correct: 'abejas',
      failureMessage: 'Nooo',
      successMessage: '¡Correcto!'
    },
    {
      id: 'loteria',
      question:'¿Qué haría primero si me ganara la lotería hoy mismo?',
      answers: ['viajar por el mundo','comprar un juego','comprarme coleccionables','comprar comida'],
      correct: 'comprar un juego',
      failureMessage: 'Nooo',
      successMessage: '¡Correcto!'
    },
    {
      id: 'superpoder',
      question:'¿Si pudiera tener cualquier superpoder de estos, cuál elegiría?',
      answers: ['Volar','Invisibilidad','Controlar el agua','Controlar el fuego'],
      correct: 'Volar',
      failureMessage: 'Nooo',
      successMessage: '¡Correcto!'
    }
  ];
})(window);
