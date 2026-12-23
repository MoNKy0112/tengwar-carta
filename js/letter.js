/* ==========================================================================
   letter.js — Carta editable para crear pruebas rápidamente

   Cambia title, chapter y text. No hay que calcular hashes: la app los genera
   al abrirse. physicalWordNumbers usa posiciones desde 1 (por ejemplo, [5]
   marca la quinta palabra para consultar la carta física).

   Escribe text en una sola frase sin poner saltos de palabra con guiones.
   La aplicación separa por espacios, quita puntuación de los extremos y añade
   el punto final al mensaje descifrado.
   ========================================================================== */
(function (global) {
  'use strict';

  global.TC = global.TC || {};
  global.TC.LETTER = {
    title: 'La Carta de la Puerta Oeste',
    chapter: 'Capítulo I · La Puerta Oeste',
    // text: 'Eres una luz muy brillante que ilumina mi camino, gracias por estar siempre a mi lado.',
    // text: 'Pulguis, espero estes teniendo una hermosa navidad y año nuevo, queria recordarte que eres la mujer mas hermosa e inteligente del mundo y decirte que cada dia me enamoras mas y mas con tu encantadora forma de ser, tu brillante y acogedora sonrisa, tu calida y contagiosa risa, tu espectacular amabilidad, tu gran lealtad, tu encantador sentido del humor y un sinfin de detalles que siempre me sorprenden. Te agradezco por darme tanto amor, tantas alegrías, por siempre estar a mi lado y apoyarme. Espero todo lo que quieras para este año se cumpla y que sepas que estare ahi para ti en cada momento sin importar nada, eres mi vida y te amoro muchisimo. Para mi hermosa osita de tu gracioso y fastidiosito gatito. ',
    text: 'Pulguis, espero estes teniendo una hermosa Navidad y Año Nuevo. Queria recordarte que eres la mujer más hermosa e inteligente del mundo y decirte que cada día me enamoras más y más con tu encantadora forma de ser, tu brillante y acogedora sonrisa, tu cálida y contagiosa risa, tu espectacular amabilidad, tu gran lealtad, tu encantador sentido del humor y un sinfín de detalles que siempre me sorprenden. Te agradezco por darme tanto amor, tantas alegrías y por siempre estar a mi lado y apoyarme. Espero todo lo que quieras para este año se cumpla y que sepas que estaré ahí para ti en todo momento. Eres mi vida y te amoro muchísimo. Para mi hermosa osita, de tu gracioso y fastidiosito gatito.',

    physicalWordNumbers: []
  };
})(window);
