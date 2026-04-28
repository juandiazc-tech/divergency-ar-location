// ============================================================
// events.js — Contrato de CustomEvents entre módulos.
// Fuente única de verdad para los nombres de eventos. Importar
// desde features/ y consumirlos en lugar de strings sueltos.
//
// Uso (vía window global; los modules ES también pueden leer
// `window.AppEvents`):
//
//   <script src="shared/events.js"></script>     ← antes de los consumidores
//   document.dispatchEvent(new CustomEvent(AppEvents.MODELS_LOADED, ...));
//
// Payloads esperados:
//   MODELS_LOADED     → { models: [...] }  (config completa leída de Firestore)
// ============================================================

window.AppEvents = Object.freeze({
  MODELS_LOADED: 'models-loaded'
});
