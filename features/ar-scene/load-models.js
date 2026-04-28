// ============================================================
// load-models.js — Lee la configuración desde Firestore (doc
// `models/config`) y crea las entidades AR dinámicamente.
// Despacha AppEvents.MODELS_LOADED para que otros módulos (ej.
// map.js) sepan cuándo y con qué config arrancar.
//
// Schema (Opción C — agrupado por modelo):
//   { models: [
//       { id, name, glb, scale, rotation, visibleWithin,
//         placements: [{ id, label, lat, lng }] }
//   ] }
// ============================================================

import { loadConfig } from '../../shared/firebase-init.js';

function buildEntity(model, placement) {
  const entity = document.createElement('a-entity');

  entity.setAttribute('gltf-model', `url(${model.glb})`);
  entity.setAttribute('gps-new-entity-place',
    `latitude: ${placement.lat}; longitude: ${placement.lng}`);

  const s = Number.isFinite(model.scale) ? model.scale : 1;
  entity.setAttribute('scale', `${s} ${s} ${s}`);

  const r = Number.isFinite(model.rotation) ? model.rotation : 0;
  entity.setAttribute('rotation', `0 ${r} 0`);

  if (Number.isFinite(model.visibleWithin)) {
    entity.setAttribute('visible-within', `distance: ${model.visibleWithin}`);
  }

  // Marcadores para que map.js / debug puedan correlacionar.
  if (model.id) entity.dataset.modelId = model.id;
  if (placement.id) entity.dataset.placementId = placement.id;

  return entity;
}

function render(scene, data) {
  const models = (data && Array.isArray(data.models)) ? data.models : [];
  let total = 0;

  models.forEach(model => {
    const placements = Array.isArray(model.placements) ? model.placements : [];
    placements.forEach(placement => {
      if (!Number.isFinite(placement.lat) || !Number.isFinite(placement.lng)) return;
      scene.appendChild(buildEntity(model, placement));
      total++;
    });
  });

  document.dispatchEvent(new CustomEvent(AppEvents.MODELS_LOADED, {
    detail: { models }
  }));

  console.info(`load-models: ${total} entidades renderizadas (${models.length} modelos)`);
}

async function loadAndRender() {
  const scene = document.querySelector('a-scene');
  if (!scene) {
    console.warn('load-models: no se encontró <a-scene>');
    return;
  }

  let data = { models: [] };
  try {
    const config = await loadConfig();
    if (config) {
      data = config;
    } else {
      console.warn('load-models: no hay configuración en Firestore (models/config no existe)');
    }
  } catch (err) {
    console.warn('load-models: error leyendo Firestore', err);
  }

  render(scene, data);
}

// Module scripts son defer por defecto, así que el DOM ya está listo.
loadAndRender();
