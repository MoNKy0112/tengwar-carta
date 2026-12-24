/* ==========================================================================
   settings.js — Ajustes rápidos del minijuego
   Edita estos valores para probar la economía de pistas sin tocar app.js.
   ========================================================================== */
(function (global) {
  'use strict';

  global.TC = global.TC || {};
  global.TC.SETTINGS = {
    palantir: {
      startingCharges: 3,
      maxCharges: 7,
      costPerReveal: 1,
      rechargeByCorrectWords: {
        enabled: true,
        every: 3,
        amount: 1
      },
      rechargeByTime: {
        enabled: true,
        intervalSeconds: 60,
        amount: 1
      },
      rechargeByQuestion: {
        enabled: true,
        amount: 3,
        cooldownSeconds: 180
      },
      /* Solo afecta a las preguntas personales; las de recarga nunca se repiten. */
      repeatQuestionsAfterAllUsed: true
    },
    ui: {
      transitionMs: 240,
      toastMs: 3200,
      shakeMs: 480
    }
  };
})(window);
