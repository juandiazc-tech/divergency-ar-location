// ============================================================
// admin.js — Editor de configuración de modelos AR.
// Persistencia: Firestore (named DB `ar-divergencyai-location`,
// doc `models/config`) vía shared/firebase-init.js.
//
// Schema (Opción C — agrupado por modelo):
//   { version: 1, models: [
//       { id, name, glb, scale, rotation, visibleWithin,
//         placements: [{ id, label, lat, lng }] }
//   ] }
// ============================================================

import { loadConfig, saveConfig } from '../../shared/firebase-init.js';
import { MAP_ID } from '../../shared/maps-init.js';

// GLBs disponibles en assets/models/. Si agregás más, listalos acá
// (el dropdown del admin se llena desde esta constante).
const AVAILABLE_GLBS = [
  'assets/models/mi_modelo_1.glb',
  'assets/models/asset.glb'
];

// Defaults para nuevas entidades.
const DEFAULT_MODEL = () => ({
  id: nextId('modelo'),
  name: '',
  glb: AVAILABLE_GLBS[0],
  scale: 2,
  rotation: 0,
  visibleWithin: 40,
  placements: [DEFAULT_PLACEMENT()]
});

const DEFAULT_PLACEMENT = () => ({
  id: nextId('place'),
  label: '',
  lat: 4.65,
  lng: -74.06
});

// ---- ID generator (corto, suficiente para la escala del proyecto) ----
let _idCounter = 1;
function nextId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${(_idCounter++).toString(36)}`;
}

// ---- Estado ----
// Modelo de datos en memoria. La UI siempre re-renderiza desde acá.
let state = { version: 1, models: [] };

// ID del placement actualmente "activo" (al que se le aplica el click del mapa).
let activePlacementId = null;

// ---- DOM refs ----
const $list = document.getElementById('models-list');
const $status = document.getElementById('admin-status');
const $btnAdd = document.getElementById('btn-add-model');
const $btnSave = document.getElementById('btn-export');
const $btnReload = document.getElementById('btn-reload');
const tplModel = document.getElementById('tpl-model');
const tplPlacement = document.getElementById('tpl-placement');

// ---- Mapa picker (Google Maps JS API) ----
// Top-level await: este módulo es <script type="module">, soportado.
const { Map: GMap } = await google.maps.importLibrary('maps');
const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');

const map = new GMap(document.getElementById('picker-map'), {
  center: { lat: 4.65, lng: -74.06 },
  zoom: 13,
  mapId: MAP_ID,
  gestureHandling: 'greedy',
  clickableIcons: false,
});

// Marcadores de placements (uno por placement actual, redibujados en cada render).
const placementMarkers = new Map(); // placementId → AdvancedMarkerElement

function makePlacementPin(isActive) {
  const wrap = document.createElement('div');
  const color = isActive ? '#02f3fe' : '#1d19ab';
  const size = isActive ? 22 : 16;
  const r = isActive ? 9 : 6;
  wrap.innerHTML =
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}"
              fill="${color}" fill-opacity="0.7"
              stroke="${color}" stroke-width="2"/>
    </svg>`;
  return wrap;
}

function refreshMapMarkers() {
  placementMarkers.forEach(m => { m.map = null; });
  placementMarkers.clear();

  state.models.forEach(model => {
    model.placements.forEach(p => {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return;
      const isActive = p.id === activePlacementId;
      const marker = new AdvancedMarkerElement({
        position: { lat: p.lat, lng: p.lng },
        content: makePlacementPin(isActive),
        map,
        title: p.label || model.name || model.id,
      });
      placementMarkers.set(p.id, marker);
    });
  });

  // Si hay placements, ajusta el viewport.
  const points = [];
  state.models.forEach(m => m.placements.forEach(p => {
    if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) points.push([p.lat, p.lng]);
  }));
  if (points.length === 1) {
    map.setCenter({ lat: points[0][0], lng: points[0][1] });
    map.setZoom(17);
  } else if (points.length > 1) {
    const bounds = new google.maps.LatLngBounds();
    points.forEach(p => bounds.extend({ lat: p[0], lng: p[1] }));
    map.fitBounds(bounds, 40);
  }
}

map.addListener('click', (e) => {
  if (!activePlacementId) {
    setStatus('Seleccioná una ubicación primero (radio button) para asignarle estas coords.', 'warn');
    return;
  }
  const placement = findPlacement(activePlacementId);
  if (!placement) return;
  placement.lat = +e.latLng.lat().toFixed(6);
  placement.lng = +e.latLng.lng().toFixed(6);
  render();
  setStatus(`Coords actualizadas en "${placement.label || placement.id}".`, 'ok');
});

// ---- Helpers de búsqueda ----
function findModel(id) {
  return state.models.find(m => m.id === id);
}
function findPlacement(id) {
  for (const m of state.models) {
    const p = m.placements.find(p => p.id === id);
    if (p) return p;
  }
  return null;
}
function findModelOfPlacement(id) {
  return state.models.find(m => m.placements.some(p => p.id === id));
}

// ---- Render ----
function render() {
  $list.innerHTML = '';

  if (state.models.length === 0) {
    $list.innerHTML = '<p class="empty-hint">No hay modelos. Agregá uno con el botón de arriba.</p>';
    refreshMapMarkers();
    return;
  }

  state.models.forEach(model => $list.appendChild(renderModel(model)));
  refreshMapMarkers();
}

function renderModel(model) {
  const node = tplModel.content.firstElementChild.cloneNode(true);
  node.dataset.modelId = model.id;

  const $name = node.querySelector('.model-name');
  const $glb = node.querySelector('.model-glb');
  const $scale = node.querySelector('.model-scale');
  const $rotation = node.querySelector('.model-rotation');
  const $visible = node.querySelector('.model-visible');
  const $placementsList = node.querySelector('.placements-list');
  const $btnDeleteModel = node.querySelector('.btn-delete-model');
  const $btnAddPlacement = node.querySelector('.btn-add-placement');

  // Llenar GLB select
  AVAILABLE_GLBS.forEach(path => {
    const opt = document.createElement('option');
    opt.value = path;
    opt.textContent = path.split('/').pop();
    $glb.appendChild(opt);
  });

  // Setear valores
  $name.value = model.name || '';
  $glb.value = AVAILABLE_GLBS.includes(model.glb) ? model.glb : AVAILABLE_GLBS[0];
  $scale.value = model.scale ?? 1;
  $rotation.value = model.rotation ?? 0;
  $visible.value = model.visibleWithin ?? 40;

  // Bind cambios
  $name.addEventListener('input', () => { model.name = $name.value; });
  $glb.addEventListener('change', () => { model.glb = $glb.value; });
  $scale.addEventListener('input', () => { model.scale = parseFloat($scale.value) || 1; });
  $rotation.addEventListener('input', () => { model.rotation = parseFloat($rotation.value) || 0; });
  $visible.addEventListener('input', () => { model.visibleWithin = parseFloat($visible.value) || 40; });

  $btnDeleteModel.addEventListener('click', () => {
    if (!confirm(`¿Eliminar el modelo "${model.name || model.id}" y sus ${model.placements.length} ubicaciones?`)) return;
    state.models = state.models.filter(m => m.id !== model.id);
    // Si el placement activo era de este modelo, deselecciono.
    if (model.placements.some(p => p.id === activePlacementId)) {
      activePlacementId = null;
    }
    render();
  });

  $btnAddPlacement.addEventListener('click', () => {
    const newPlacement = DEFAULT_PLACEMENT();
    model.placements.push(newPlacement);
    activePlacementId = newPlacement.id;
    render();
  });

  // Render placements
  model.placements.forEach((p, idx) => {
    $placementsList.appendChild(renderPlacement(model, p, idx + 1));
  });

  return node;
}

function renderPlacement(model, placement, ordinal) {
  const node = tplPlacement.content.firstElementChild.cloneNode(true);
  node.dataset.placementId = placement.id;

  const $radio = node.querySelector('input[type="radio"]');
  const $labelText = node.querySelector('.placement-label-text');
  const $label = node.querySelector('.placement-label');
  const $lat = node.querySelector('.placement-lat');
  const $lng = node.querySelector('.placement-lng');
  const $btnGps = node.querySelector('.btn-use-gps');
  const $btnDelete = node.querySelector('.btn-delete-placement');

  $radio.value = placement.id;
  $radio.checked = (placement.id === activePlacementId);
  $labelText.textContent = `#${ordinal}`;
  $label.value = placement.label || '';
  $lat.value = placement.lat ?? '';
  $lng.value = placement.lng ?? '';

  if (placement.id === activePlacementId) {
    node.classList.add('active');
  }

  $radio.addEventListener('change', () => {
    if ($radio.checked) {
      activePlacementId = placement.id;
      render();
    }
  });

  $label.addEventListener('input', () => { placement.label = $label.value; });
  $lat.addEventListener('input', () => {
    const v = parseFloat($lat.value);
    if (Number.isFinite(v)) placement.lat = v;
    refreshMapMarkers();
  });
  $lng.addEventListener('input', () => {
    const v = parseFloat($lng.value);
    if (Number.isFinite(v)) placement.lng = v;
    refreshMapMarkers();
  });

  $btnGps.addEventListener('click', () => {
    if (!navigator.geolocation) {
      setStatus('GPS no disponible en este navegador.', 'error');
      return;
    }
    $btnGps.disabled = true;
    const oldText = $btnGps.textContent;
    $btnGps.textContent = '⏳';
    setStatus('Esperando fix de GPS…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        placement.lat = +pos.coords.latitude.toFixed(6);
        placement.lng = +pos.coords.longitude.toFixed(6);
        render();
        setStatus(`GPS aplicado a "${placement.label || placement.id}" (±${Math.round(pos.coords.accuracy)} m).`, 'ok');
      },
      (err) => {
        $btnGps.disabled = false;
        $btnGps.textContent = oldText;
        setStatus('Error GPS: ' + err.message, 'error');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

  $btnDelete.addEventListener('click', () => {
    if (model.placements.length === 1) {
      if (!confirm('Es la única ubicación del modelo. ¿Eliminarla igual? (el modelo quedará sin ubicaciones)')) return;
    } else {
      if (!confirm(`¿Eliminar la ubicación "${placement.label || placement.id}"?`)) return;
    }
    model.placements = model.placements.filter(p => p.id !== placement.id);
    if (placement.id === activePlacementId) activePlacementId = null;
    render();
  });

  return node;
}

// ---- Status banner ----
function setStatus(msg, kind = '') {
  $status.textContent = msg;
  $status.className = 'admin-status' + (kind ? ` ${kind}` : '');
}

// ---- Toast notifications ----
// kind: 'ok' | 'warn' | 'error'
// Auto-dismiss tras `duration` ms; click cierra antes.
function showToast({ kind = 'ok', title, subtitle = '', duration }) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${kind}`;

  const titleEl = document.createElement('div');
  titleEl.className = 'toast-title';
  titleEl.textContent = title;
  toast.appendChild(titleEl);

  if (subtitle) {
    const subEl = document.createElement('div');
    subEl.className = 'toast-subtitle';
    subEl.textContent = subtitle;
    toast.appendChild(subEl);
  }

  const dismiss = () => {
    if (!toast.parentNode) return;
    toast.classList.remove('toast-show');
    toast.classList.add('toast-hide');
    setTimeout(() => toast.remove(), 300);
  };

  toast.addEventListener('click', dismiss);
  container.appendChild(toast);
  // Force layout antes de animar para que la transición se dispare.
  requestAnimationFrame(() => toast.classList.add('toast-show'));

  // Defaults: success más cortos, errores más largos para alcanzar a leer.
  const ms = duration ?? (kind === 'error' ? 7000 : 4000);
  setTimeout(dismiss, ms);
}

// Traduce errores del SDK de Firestore a mensajes legibles.
const FIRESTORE_ERROR_MAP = {
  'permission-denied':   'Sin permiso. Revisá las rules de Firestore.',
  'unavailable':         'Sin conexión. Reintentá en un momento.',
  'unauthenticated':     'Sesión expirada. Recargá la página.',
  'not-found':           'La base no existe. Verificá el nombre en firebase-init.js.',
  'invalid-argument':    'Datos inválidos. Revisá los campos del formulario.',
  'resource-exhausted':  'Cuota de Firestore agotada. Esperá unos minutos.',
  'cancelled':           'Operación cancelada. Reintentá.',
  'aborted':             'Operación abortada. Reintentá.',
  'deadline-exceeded':   'Tiempo de espera agotado. Revisá tu conexión.',
  'failed-precondition': 'Estado inválido. Recargá la página y reintentá.'
};

function humanizeFirestoreError(err) {
  const code = (err && err.code) ? String(err.code).replace(/^firestore\//, '') : '';
  if (FIRESTORE_ERROR_MAP[code]) return FIRESTORE_ERROR_MAP[code];
  // Fallback: a veces el code viene en el message ("[code=permission-denied]").
  const msg = (err && err.message) ? err.message.toLowerCase() : '';
  for (const key of Object.keys(FIRESTORE_ERROR_MAP)) {
    if (msg.includes(key)) return FIRESTORE_ERROR_MAP[key];
  }
  return err && err.message ? err.message : 'Error desconocido.';
}

// ---- Carga inicial desde Firestore ----
async function loadFromFirestore() {
  setStatus('Cargando desde Firestore…');
  try {
    const data = await loadConfig();
    if (!data) {
      state = { version: 1, models: [] };
      setStatus('No hay configuración guardada todavía. Agregá modelos y presioná Guardar.', 'warn');
    } else {
      state = normalizeIncoming(data);
      setStatus(`Cargado: ${countPlacements(state)} ubicaciones en ${state.models.length} modelos.`, 'ok');
    }
  } catch (err) {
    setStatus('Error al leer Firestore: ' + err.message, 'error');
    state = { version: 1, models: [] };
  }
  activePlacementId = state.models[0]?.placements[0]?.id || null;
  render();
}

// Normaliza el JSON entrante: garantiza que cada modelo y placement tengan id.
function normalizeIncoming(json) {
  const out = { version: json.version || 1, models: [] };
  (json.models || []).forEach(m => {
    const model = {
      id: m.id || nextId('modelo'),
      name: m.name || '',
      glb: m.glb || AVAILABLE_GLBS[0],
      scale: Number.isFinite(m.scale) ? m.scale : 1,
      rotation: Number.isFinite(m.rotation) ? m.rotation : 0,
      visibleWithin: Number.isFinite(m.visibleWithin) ? m.visibleWithin : 40,
      placements: []
    };
    (m.placements || []).forEach(p => {
      model.placements.push({
        id: p.id || nextId('place'),
        label: p.label || '',
        lat: Number.isFinite(p.lat) ? p.lat : 0,
        lng: Number.isFinite(p.lng) ? p.lng : 0
      });
    });
    out.models.push(model);
  });
  return out;
}

function countPlacements(s) {
  return s.models.reduce((n, m) => n + m.placements.length, 0);
}

// ---- Guardar en Firestore ----
async function saveToFirestore() {
  // Normalizar antes de guardar — orden estable de campos.
  const out = {
    version: 1,
    models: state.models.map(m => ({
      id: m.id,
      name: m.name || '',
      glb: m.glb,
      scale: m.scale,
      rotation: m.rotation,
      visibleWithin: m.visibleWithin,
      placements: m.placements.map(p => ({
        id: p.id,
        label: p.label || '',
        lat: p.lat,
        lng: p.lng
      }))
    }))
  };

  $btnSave.disabled = true;
  setStatus('Guardando en Firestore…');
  try {
    await saveConfig(out);
    const placements = countPlacements(state);
    const time = new Date().toLocaleTimeString();
    const summary = `${state.models.length} modelo${state.models.length === 1 ? '' : 's'} · ${placements} ubicaci${placements === 1 ? 'ón' : 'ones'} · ${time}`;
    setStatus(`Guardado en Firestore: ${summary}`, 'ok');
    showToast({
      kind: 'ok',
      title: '✅ Guardado correctamente',
      subtitle: summary
    });
  } catch (err) {
    const reason = humanizeFirestoreError(err);
    setStatus('Error al guardar: ' + reason, 'error');
    showToast({
      kind: 'error',
      title: '❌ No se pudo guardar',
      subtitle: reason
    });
    console.error('saveToFirestore:', err);
  } finally {
    $btnSave.disabled = false;
  }
}

// ---- Toolbar bindings ----
$btnAdd.addEventListener('click', () => {
  const newModel = DEFAULT_MODEL();
  state.models.push(newModel);
  activePlacementId = newModel.placements[0]?.id || null;
  render();
  setStatus('Modelo agregado. No olvides "Guardar" para persistir en Firestore.', 'ok');
});

$btnSave.addEventListener('click', saveToFirestore);

$btnReload.addEventListener('click', () => {
  if (!confirm('¿Descartar cambios actuales y recargar desde Firestore?')) return;
  loadFromFirestore();
});

// ---- Boot ----
loadFromFirestore();
