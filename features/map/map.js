// ============================================================
// map.js — Minimapa con Google Maps JS API + tracking GPS + brújula
//          + ruta peatonal por calles (Directions API).
//
// Multi-modelo: pintamos un AdvancedMarkerElement por cada placement
// de cada modelo (datos vienen de Firestore vía AppEvents.MODELS_LOADED,
// despachado por features/ar-scene/load-models.js). La navegación
// (distancia, flecha, instrucción, ETA) apunta al destino seleccionado
// en el <select id="target-select">. Modo 'auto' sigue al placement más
// cercano; modo 'manual' fija el elegido.
//
// Routing: pedimos walking directions a Google con cache para no sangrar
// quota. Refrescamos sólo si (a) cambia el destino, (b) el usuario se
// desvía > ROUTE_DEVIATION_M del polyline cacheado, o (c) no hay ruta y
// pasaron > ROUTE_REFRESH_MS desde el último intento. Si Directions falla
// (REQUEST_DENIED, ZERO_RESULTS, OVER_QUERY_LIMIT, etc.), caemos a una
// línea recta haversine punteada — la app nunca queda sin guía visual.
//
// Polyline truncado dinámico: en lugar de DirectionsRenderer (que dibuja
// la ruta entera y nunca se acorta), mantenemos nuestro propio
// google.maps.Polyline. En cada GPS fix proyectamos al usuario sobre
// la ruta cacheada y dibujamos solo desde esa proyección hasta el
// destino — así la línea "se consume" al caminar, sin requests extra.
// La distancia y ETA mostradas también se recalculan sobre el tramo
// restante (escalando duration original por la fracción que queda).
//
// Sin edición runtime: los pins no son draggables y no hay click handler
// en el mapa. La fuente de verdad es admin.html → Firestore.
//
// Race conditions: el listener de MODELS_LOADED y el watchPosition se
// registran ANTES del await del SDK de Google Maps, así no perdemos
// eventos si load-models.js termina antes que el SDK cargue. Lo que
// llega temprano se buffea y se renderiza al final del bootstrap.
//
// Requiere en el HTML: #minimap, #map, #toggle-map, #toggle-satellite,
// #distance, #coords-panel, #user-coords, #model-coords, #target-select,
// #nav-arrow, #nav-instruction, #nav-distance, #nav-eta.
// ============================================================

import { MAP_ID } from '../../shared/maps-init.js';

(async () => {
  // ---- DOM refs ----
  const mapEl = document.getElementById('map');
  if (!mapEl) {
    console.warn('map.js: falta #map en el DOM');
    return;
  }

  const userCoordsEl = document.getElementById('user-coords');
  const modelCoordsEl = document.getElementById('model-coords');
  const minimapEl = document.getElementById('minimap');
  const toggleBtn = document.getElementById('toggle-map');
  const satelliteBtn = document.getElementById('toggle-satellite');
  const distanceEl = document.getElementById('distance');
  const navArrowEl = document.getElementById('nav-arrow');
  const navInstructionEl = document.getElementById('nav-instruction');
  const navDistanceEl = document.getElementById('nav-distance');
  const navEtaEl = document.getElementById('nav-eta');
  const targetSelectEl = document.getElementById('target-select');

  // ---- Constantes de routing ----
  // ROUTE_DEVIATION_M: si el usuario está más lejos que esto del polyline
  //   cacheado, asumimos que se desvió y pedimos ruta nueva.
  // ROUTE_REFRESH_MS: ventana mínima entre requests para no sangrar quota
  //   ni saturar la red en transiciones rápidas.
  // ARRIVAL_M: bajo este radio mostramos "Has llegado".
  const ROUTE_DEVIATION_M = 30;
  const ROUTE_REFRESH_MS = 20000;
  const ARRIVAL_M = 10;

  // Color cian leído de tokens.css. Polyline y Circle de Google Maps
  // no aceptan className — el color se pasa como opción del constructor.
  const COLOR_CIAN = getComputedStyle(document.documentElement)
    .getPropertyValue('--brand-cian').trim();

  // ---- Estado ----
  let map = null;
  let userMarker = null;
  let accuracyCircle = null;
  let pathLine = null;
  const modelMarkers = [];
  let placements = [];
  let pendingPlacements = null;
  let firstFix = true;

  // ---- Estado del routing ----
  let directionsService = null;
  let routePolyline = null;        // nuestro propio Polyline (lo truncamos en cada GPS fix)
  let cachedRoute = null;          // DirectionsResult cacheado
  let cachedRouteForKey = null;    // placementKey del destino al que pertenece la ruta
  let cachedRoutePath = [];        // overview_path como array de LatLng (para truncar y detectar desvío)
  let lastRouteRequestAt = 0;      // ms del último intento (éxito o fallo)
  let routeRequestInflight = false;

  const state = {
    userLat: null, userLng: null,
    heading: null, accuracy: null,
    target: null,        // placement actualmente seguido (auto = más cercano, manual = elegido)
    targetMode: 'auto',  // 'auto' | 'manual'
    targetKey: null,     // identidad del placement cuando targetMode === 'manual'
  };

  // Identidad estable de un placement, robusta a reordenamientos del admin.
  // Combinamos modelId+placementId+coords (6 decimales ≈ 11 cm) para que
  // dos placements con mismo id pero coords distintas no colisionen.
  const placementKey = (p) =>
    `${p.modelId || ''}::${p.placementId || ''}::${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

  // ---- Utilidades ----
  const haversine = (lat1, lng1, lat2, lng2) => {
    const R = 6371000, toRad = (d) => d * Math.PI / 180;
    const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  };

  const formatDistance = (m) =>
    m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;

  const fmt = (v) => v == null ? '—' : v.toFixed(6);

  function bearingTo(lat1, lng1, lat2, lng2) {
    const toRad = (d) => d * Math.PI / 180;
    const toDeg = (r) => r * 180 / Math.PI;
    const φ1 = toRad(lat1), φ2 = toRad(lat2);
    const Δλ = toRad(lng2 - lng1);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  function relativeAngle(bearing, heading) {
    return ((bearing - heading + 540) % 360) - 180;
  }

  function instructionFor(relative) {
    const a = Math.abs(relative);
    if (a <= 20)  return 'Adelante';
    if (a >= 135) return 'Date la vuelta';
    return relative > 0 ? 'Gira a la derecha' : 'Gira a la izquierda';
  }

  // Proyección de un punto sobre un segmento. Devuelve la distancia mínima
  // (en metros) y el parámetro t ∈ [0,1] de la proyección sobre el segmento
  // — t=0 cae en A, t=1 en B, valores intermedios entre ambos. Usamos
  // equirectangular local (válido para tramos < ~ km, mucho más rápido que
  // proyecciones esféricas).
  function pointSegmentInfo(plat, plng, alat, alng, blat, blng) {
    const toRad = (d) => d * Math.PI / 180;
    const R = 6371000;
    const lat0 = toRad((alat + blat) / 2);
    const x = (lng) => R * toRad(lng) * Math.cos(lat0);
    const y = (lat) => R * toRad(lat);
    const px = x(plng), py = y(plat);
    const ax = x(alng), ay = y(alat);
    const bx = x(blng), by = y(blat);
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return { dist: Math.hypot(px - ax, py - ay), t: 0 };
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx, cy = ay + t * dy;
    return { dist: Math.hypot(px - cx, py - cy), t };
  }

  function distanceToPath(lat, lng, path) {
    if (!path || path.length < 2) return Infinity;
    let min = Infinity;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const { dist } = pointSegmentInfo(lat, lng, a.lat(), a.lng(), b.lat(), b.lng());
      if (dist < min) min = dist;
    }
    return min;
  }

  // Largo total de un polyline en metros. Acepta tanto LatLng (con .lat()/.lng()
  // como funciones) como literales {lat, lng} — necesario porque el primer
  // punto del path truncado es el literal de la proyección y el resto viene
  // del overview_path original.
  function pathLengthMeters(path) {
    if (!path || path.length < 2) return 0;
    let total = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const aLat = typeof a.lat === 'function' ? a.lat() : a.lat;
      const aLng = typeof a.lng === 'function' ? a.lng() : a.lng;
      const bLat = typeof b.lat === 'function' ? b.lat() : b.lat;
      const bLng = typeof b.lng === 'function' ? b.lng() : b.lng;
      total += haversine(aLat, aLng, bLat, bLng);
    }
    return total;
  }

  function formatDuration(secs) {
    if (!Number.isFinite(secs) || secs < 30) return '< 1 min';
    const mins = Math.round(secs / 60);
    if (mins < 60) return `${mins} min`;
    const hrs = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${hrs} h` : `${hrs} h ${m} min`;
  }

  // Trunca un polyline a partir de la proyección del usuario hacia el destino.
  // El primer punto del resultado es la proyección sobre el segmento más
  // cercano; el resto son los vértices originales del overview_path desde
  // el segmento posterior en adelante.
  function trimPathToUser(uLat, uLng, path) {
    if (!path || path.length < 2) return path || [];
    let bestIdx = 0;
    let bestT = 0;
    let bestDist = Infinity;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const info = pointSegmentInfo(uLat, uLng, a.lat(), a.lng(), b.lat(), b.lng());
      if (info.dist < bestDist) {
        bestDist = info.dist;
        bestIdx = i;
        bestT = info.t;
      }
    }
    const a = path[bestIdx], b = path[bestIdx + 1];
    const projLat = a.lat() + bestT * (b.lat() - a.lat());
    const projLng = a.lng() + bestT * (b.lng() - a.lng());
    const trimmed = [{ lat: projLat, lng: projLng }];
    for (let i = bestIdx + 1; i < path.length; i++) {
      trimmed.push({ lat: path[i].lat(), lng: path[i].lng() });
    }
    return trimmed;
  }

  // Calcula el tramo restante de la ruta cacheada respecto a la posición
  // actual del usuario, escalando el ETA proporcionalmente. Devuelve null
  // si no hay datos suficientes para calcular.
  function computeRemaining() {
    if (!cachedRoute || !cachedRoutePath || cachedRoutePath.length < 2) return null;
    if (state.userLat == null) return null;
    const trimmed = trimPathToUser(state.userLat, state.userLng, cachedRoutePath);
    const remainingMeters = pathLengthMeters(trimmed);
    const leg = cachedRoute.routes[0]?.legs?.[0];
    const totalMeters = leg?.distance?.value || 1;
    const totalSecs = leg?.duration?.value || 0;
    const remainingSecs = totalSecs * (remainingMeters / totalMeters);
    return { trimmed, remainingMeters, remainingSecs };
  }

  // Convierte el HTML que viene en step.instructions ("Gira a la <b>derecha</b>
  // por <b>Calle 7</b>") a texto plano. Usa textContent para evitar inyección.
  function stripHtml(html) {
    const div = document.createElement('div');
    div.innerHTML = html || '';
    return (div.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // Encuentra el siguiente paso de la ruta: el primero cuyo end_location
  // todavía está más lejos que ~5 m del usuario (es decir, no lo completamos).
  function findNextStep(steps, lat, lng) {
    if (!steps || !steps.length) return null;
    for (const step of steps) {
      const end = step.end_location;
      const d = haversine(lat, lng, end.lat(), end.lng());
      if (d > 5) return step;
    }
    return steps[steps.length - 1];
  }

  function findNearest(lat, lng) {
    if (!placements.length) return null;
    let best = null, bestDist = Infinity;
    for (const p of placements) {
      const d = haversine(lat, lng, p.lat, p.lng);
      if (d < bestDist) { bestDist = d; best = p; }
    }
    return best;
  }

  function flattenModels(models) {
    const flat = [];
    (models || []).forEach(m => {
      (m.placements || []).forEach(p => {
        if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return;
        flat.push({
          lat: p.lat,
          lng: p.lng,
          label: p.label || '',
          placementId: p.id || '',
          modelId: m.id || '',
          modelName: m.name || ''
        });
      });
    });
    return flat;
  }

  // ---- Factories de pin/arrow (mantienen las clases CSS de map.css) ----
  function makeModelPin() {
    const wrap = document.createElement('div');
    wrap.className = 'model-pin-wrap';
    wrap.innerHTML = `
      <svg width="26" height="26" viewBox="0 0 26 26">
        <circle cx="13" cy="13" r="10"/>
      </svg>`;
    return wrap;
  }
  function makeUserArrow() {
    const wrap = document.createElement('div');
    wrap.className = 'user-arrow';
    wrap.innerHTML = `
      <svg width="30" height="30" viewBox="0 0 30 30">
        <polygon points="15,2 26,26 15,20 4,26"/>
      </svg>`;
    return wrap;
  }

  // ---- Funciones que tocan el mapa (gateadas con if (!map) return) ----
  function renderPlacements() {
    if (!map) return;
    modelMarkers.forEach(m => { m.map = null; });
    modelMarkers.length = 0;

    placements.forEach(p => {
      const marker = new google.maps.marker.AdvancedMarkerElement({
        position: { lat: p.lat, lng: p.lng },
        content: makeModelPin(),
        map,
        title: p.label || p.modelName || '',
      });
      modelMarkers.push(marker);
    });

    recomputeTarget();
    updateCoordsPanel();
    fitBoundsIfPossible();
  }

  function repopulateSelect() {
    if (!targetSelectEl) return;
    const previousKey = state.targetMode === 'manual' ? state.targetKey : null;

    targetSelectEl.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = 'Auto (más cercano)';
    targetSelectEl.appendChild(autoOpt);

    placements.forEach(p => {
      const opt = document.createElement('option');
      opt.value = placementKey(p);
      opt.textContent = p.label || p.modelName || 'Sin nombre';
      targetSelectEl.appendChild(opt);
    });

    // Preservar selección manual si el placement sigue existiendo.
    if (previousKey && placements.some(p => placementKey(p) === previousKey)) {
      targetSelectEl.value = previousKey;
    } else {
      targetSelectEl.value = 'auto';
      state.targetMode = 'auto';
      state.targetKey = null;
    }
  }

  function recomputeTarget() {
    if (state.targetMode === 'manual' && state.targetKey) {
      const found = placements.find(p => placementKey(p) === state.targetKey);
      if (found) {
        state.target = found;
        return;
      }
      // El placement seleccionado ya no existe (admin lo borró): caemos a auto.
      state.targetMode = 'auto';
      state.targetKey = null;
      if (targetSelectEl) targetSelectEl.value = 'auto';
    }
    if (!placements.length) {
      state.target = null;
      return;
    }
    state.target = state.userLat == null
      ? placements[0]
      : findNearest(state.userLat, state.userLng);
  }

  function updateCoordsPanel() {
    if (userCoordsEl) {
      userCoordsEl.textContent = state.userLat != null
        ? `${fmt(state.userLat)}, ${fmt(state.userLng)}`
        : 'buscando…';
    }
    if (modelCoordsEl) {
      modelCoordsEl.textContent = state.target
        ? `${fmt(state.target.lat)}, ${fmt(state.target.lng)}`
        : '—';
    }
  }

  // Línea recta punteada user→target. Fallback visual si Directions falla
  // o aún no respondió. Se oculta cuando llega la ruta real.
  function drawHaversineFallback(target) {
    if (!map) return;
    const path = [
      { lat: state.userLat, lng: state.userLng },
      { lat: target.lat, lng: target.lng }
    ];
    if (!pathLine) {
      // strokeOpacity:0 + icons = línea punteada (Polyline no soporta dashArray).
      pathLine = new google.maps.Polyline({
        path,
        strokeOpacity: 0,
        icons: [{
          icon: { path: 'M 0,-1 0,1', strokeColor: COLOR_CIAN, strokeOpacity: 0.7, scale: 3 },
          offset: '0',
          repeat: '12px'
        }],
        clickable: false,
        map,
      });
    } else {
      pathLine.setPath(path);
      pathLine.setMap(map);
    }
  }

  function clearRoute() {
    cachedRoute = null;
    cachedRouteForKey = null;
    cachedRoutePath = [];
    if (routePolyline) routePolyline.setMap(null);
  }

  async function ensureDirectionsService() {
    if (directionsService) return;
    await google.maps.importLibrary('routes');
    directionsService = new google.maps.DirectionsService();
  }

  function ensureRoutePolyline() {
    if (routePolyline) return;
    routePolyline = new google.maps.Polyline({
      strokeColor: COLOR_CIAN,
      strokeWeight: 5,
      strokeOpacity: 0.85,
      clickable: false,
      // map se asigna en updateRoutePolyline (cuando hay path válido).
    });
  }

  // Decide si vale la pena pedir una ruta nueva. Las condiciones son
  // disyuntivas: cualquiera dispara la request (con guarda de inflight
  // y throttle de tiempo).
  function shouldRequestRoute(target) {
    if (!target || state.userLat == null) return false;
    if (routeRequestInflight) return false;
    const now = Date.now();
    const targetKey = placementKey(target);
    // (a) Cambió el destino — siempre vale pedir.
    if (targetKey !== cachedRouteForKey) {
      return now - lastRouteRequestAt > 1500; // mini-throttle anti-spam
    }
    // (b) No tenemos ruta cacheada (último intento falló) — reintenta tras throttle.
    if (!cachedRoute) return now - lastRouteRequestAt > ROUTE_REFRESH_MS;
    // (c) Usuario se desvió — refresca tras throttle para guiarlo de nuevo.
    const dev = distanceToPath(state.userLat, state.userLng, cachedRoutePath);
    if (dev > ROUTE_DEVIATION_M && now - lastRouteRequestAt > ROUTE_REFRESH_MS) return true;
    return false;
  }

  async function fetchRoute(target) {
    if (!map) return;
    routeRequestInflight = true;
    lastRouteRequestAt = Date.now();
    // Re-pintar el HUD con "↻ recalculando…" si ya había ruta cacheada.
    updateNavigation();
    try {
      await ensureDirectionsService();
      const result = await directionsService.route({
        origin: { lat: state.userLat, lng: state.userLng },
        destination: { lat: target.lat, lng: target.lng },
        travelMode: google.maps.TravelMode.WALKING,
      });
      // Si el destino cambió mientras estábamos en vuelo, descartamos.
      if (!state.target || placementKey(state.target) !== placementKey(target)) {
        return;
      }
      cachedRoute = result;
      cachedRouteForKey = placementKey(target);
      cachedRoutePath = result.routes[0]?.overview_path || [];
      // updateDistanceAndPath se encarga de pintar el polyline truncado.
      updateDistanceAndPath();
      updateNavigation();
    } catch (err) {
      // Errores típicos: REQUEST_DENIED (key sin Directions habilitado),
      // ZERO_RESULTS (no hay ruta peatonal), OVER_QUERY_LIMIT (cuota).
      console.warn('Directions error:', err?.message || err);
      cachedRoute = null;
      cachedRouteForKey = null;
      cachedRoutePath = [];
      if (routePolyline) routePolyline.setMap(null);
      // updateDistanceAndPath dibujará el haversine fallback en el siguiente tick.
      updateNavigation();
    } finally {
      routeRequestInflight = false;
    }
  }

  function maybeRefreshRoute() {
    if (!state.target) return;
    if (shouldRequestRoute(state.target)) {
      fetchRoute(state.target);
    }
  }

  function updateDistanceAndPath() {
    if (!map) return;

    // Si el destino actual no coincide con el de la ruta cacheada, descartamos.
    if (cachedRouteForKey && (!state.target || placementKey(state.target) !== cachedRouteForKey)) {
      clearRoute();
    }

    if (state.userLat == null || !state.target) {
      if (distanceEl) distanceEl.textContent = '— m';
      if (pathLine) { pathLine.setMap(null); pathLine = null; }
      if (routePolyline) routePolyline.setMap(null);
      return;
    }

    // Disparar fetch si toca (no bloqueante: la respuesta repintará el HUD).
    maybeRefreshRoute();

    const haveRoute = cachedRoute && cachedRouteForKey === placementKey(state.target);
    if (haveRoute) {
      // Truncar polyline desde la proyección del usuario hasta el destino.
      // Esto hace que la línea "se consuma" al caminar, sin requests extra.
      const remaining = computeRemaining();
      if (remaining && remaining.trimmed.length >= 2) {
        ensureRoutePolyline();
        routePolyline.setPath(remaining.trimmed);
        routePolyline.setMap(map);
        if (pathLine) { pathLine.setMap(null); pathLine = null; }
        if (distanceEl) distanceEl.textContent = formatDistance(remaining.remainingMeters);
      } else {
        // Caso degenerado (path < 2 puntos): caemos a haversine.
        if (routePolyline) routePolyline.setMap(null);
        drawHaversineFallback(state.target);
        const dist = haversine(state.userLat, state.userLng, state.target.lat, state.target.lng);
        if (distanceEl) distanceEl.textContent = formatDistance(dist);
      }
    } else {
      // Sin ruta (cargando o falló): mostrar línea recta haversine.
      if (routePolyline) routePolyline.setMap(null);
      drawHaversineFallback(state.target);
      const dist = haversine(state.userLat, state.userLng, state.target.lat, state.target.lng);
      if (distanceEl) distanceEl.textContent = formatDistance(dist);
    }
  }

  function rotateUserArrow() {
    if (!userMarker || state.heading == null) return;
    const svg = userMarker.content?.querySelector('svg');
    if (svg) svg.style.transform = `rotate(${state.heading}deg)`;
  }

  function setEta(text) {
    if (navEtaEl) navEtaEl.textContent = text || '';
  }

  function updateNavigation() {
    if (!navInstructionEl) return;

    if (state.userLat == null) {
      navInstructionEl.textContent = 'Esperando GPS…';
      if (navDistanceEl) navDistanceEl.textContent = '— m';
      setEta('');
      return;
    }
    if (!state.target) {
      navInstructionEl.textContent = 'No hay modelos configurados';
      if (navDistanceEl) navDistanceEl.textContent = '— m';
      setEta('');
      return;
    }

    const { lat: tLat, lng: tLng } = state.target;
    const straightDist = haversine(state.userLat, state.userLng, tLat, tLng);

    // ¿Llegamos? (radio absoluto al destino — vale para ambos modos)
    if (straightDist < ARRIVAL_M) {
      navInstructionEl.textContent = 'Has llegado';
      if (navDistanceEl) navDistanceEl.textContent = formatDistance(straightDist);
      setEta('');
      const svg = navArrowEl?.querySelector('svg');
      if (svg) svg.style.transform = 'rotate(0deg)';
      return;
    }

    const haveRoute = cachedRoute && cachedRouteForKey === placementKey(state.target);

    if (haveRoute) {
      // Modo ruta-real: distancia/ETA dinámicas (recalculadas sobre el tramo
      // restante en cada GPS fix), instrucción del próximo paso real.
      const remaining = computeRemaining();
      const remainingMeters = remaining?.remainingMeters ?? cachedRoute.routes[0].legs[0].distance.value;
      const remainingSecs = remaining?.remainingSecs ?? cachedRoute.routes[0].legs[0].duration.value;

      if (navDistanceEl) navDistanceEl.textContent = formatDistance(remainingMeters);
      // Si está pidiendo ruta nueva (desviación) lo indicamos en el ETA.
      setEta(routeRequestInflight ? '↻ recalculando…' : `≈ ${formatDuration(remainingSecs)}`);

      const leg = cachedRoute.routes[0].legs[0];
      const nextStep = findNextStep(leg.steps, state.userLat, state.userLng);
      if (nextStep) {
        navInstructionEl.textContent = stripHtml(nextStep.instructions);
        // La flecha apunta al final del próximo paso (próxima esquina).
        if (state.heading != null && navArrowEl) {
          const end = nextStep.end_location;
          const bearing = bearingTo(state.userLat, state.userLng, end.lat(), end.lng());
          const relative = relativeAngle(bearing, state.heading);
          const svg = navArrowEl.querySelector('svg');
          if (svg) svg.style.transform = `rotate(${relative}deg)`;
        }
      }
      return;
    }

    // Modo fallback: sin ruta (cargando primera vez o Directions falló).
    // Brújula + haversine en línea recta.
    if (navDistanceEl) navDistanceEl.textContent = formatDistance(straightDist);
    setEta(routeRequestInflight ? 'calculando…' : '');

    if (state.heading == null) {
      navInstructionEl.textContent = 'Mueve el dispositivo para calibrar la brújula';
      return;
    }

    const bearing = bearingTo(state.userLat, state.userLng, tLat, tLng);
    const relative = relativeAngle(bearing, state.heading);
    navInstructionEl.textContent = instructionFor(relative);

    const svg = navArrowEl?.querySelector('svg');
    if (svg) svg.style.transform = `rotate(${relative}deg)`;
  }

  function fitBoundsIfPossible() {
    if (!map) return;
    const points = [];
    if (state.userLat != null) points.push({ lat: state.userLat, lng: state.userLng });
    placements.forEach(p => points.push({ lat: p.lat, lng: p.lng }));
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setCenter(points[0]);
      map.setZoom(17);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    points.forEach(p => bounds.extend(p));
    map.fitBounds(bounds, 24);
  }

  function applyGpsFix(pos) {
    state.userLat = pos.coords.latitude;
    state.userLng = pos.coords.longitude;
    state.accuracy = pos.coords.accuracy;

    // Si el SDK aún no cargó, sólo guardamos las coords. Al final del
    // bootstrap se reaplica el fix una vez que map exista.
    if (!map) return;

    if (!userMarker) {
      userMarker = new google.maps.marker.AdvancedMarkerElement({
        position: { lat: state.userLat, lng: state.userLng },
        content: makeUserArrow(),
        map,
        zIndex: 1000,
      });
    } else {
      userMarker.position = { lat: state.userLat, lng: state.userLng };
    }

    if (state.accuracy != null) {
      if (!accuracyCircle) {
        accuracyCircle = new google.maps.Circle({
          center: { lat: state.userLat, lng: state.userLng },
          radius: state.accuracy,
          strokeColor: COLOR_CIAN,
          strokeWeight: 1,
          fillColor: COLOR_CIAN,
          fillOpacity: 0.18,
          clickable: false,
          map,
        });
      } else {
        accuracyCircle.setCenter({ lat: state.userLat, lng: state.userLng });
        accuracyCircle.setRadius(state.accuracy);
      }
    }

    recomputeTarget();
    if (firstFix) {
      fitBoundsIfPossible();
      firstFix = false;
    }

    rotateUserArrow();
    updateCoordsPanel();
    updateDistanceAndPath();
    updateNavigation();
  }

  // ---- Setup sync (registramos listeners YA, antes del await del SDK) ----
  document.addEventListener(AppEvents.MODELS_LOADED, (e) => {
    const flat = flattenModels(e.detail?.models);
    placements = flat;
    repopulateSelect();
    if (map) {
      renderPlacements();
    } else {
      // El select y el state ya están al día; sólo falta dibujar markers
      // cuando cargue el SDK.
      pendingPlacements = flat;
      recomputeTarget();
      updateCoordsPanel();
    }
  });

  // Selector de destino: cambiar modo auto/manual y recomputar.
  if (targetSelectEl) {
    targetSelectEl.addEventListener('change', (e) => {
      const v = e.target.value;
      if (v === 'auto') {
        state.targetMode = 'auto';
        state.targetKey = null;
      } else {
        state.targetMode = 'manual';
        state.targetKey = v;
      }
      recomputeTarget();
      updateCoordsPanel();
      updateDistanceAndPath();
      updateNavigation();
    });
  }

  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      applyGpsFix,
      (err) => {
        console.warn('GPS error:', err);
        if (userCoordsEl) userCoordsEl.textContent = 'GPS: ' + err.message;
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }

  // ---- Brújula (orientación del dispositivo) ----
  let headingSmoothed = null;
  let absoluteHeadingSeen = false;

  function handleOrientation(e) {
    let h = null;
    const isAbsolute = (e.type === 'deviceorientationabsolute') || (e.absolute === true);

    if (e.webkitCompassHeading != null) {
      h = e.webkitCompassHeading;                     // iOS
      absoluteHeadingSeen = true;
    } else if (isAbsolute && e.alpha != null) {
      h = (360 - e.alpha) % 360;                      // Android absoluto
      absoluteHeadingSeen = true;
    } else if (!absoluteHeadingSeen && e.alpha != null) {
      h = (360 - e.alpha) % 360;                      // Fallback relativo
    }
    if (h == null || isNaN(h)) return;

    if (headingSmoothed == null) {
      headingSmoothed = h;
    } else {
      let diff = h - headingSmoothed;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      headingSmoothed = (headingSmoothed + diff * 0.2 + 360) % 360;
    }
    state.heading = headingSmoothed;
    rotateUserArrow();
    updateNavigation();
  }

  function attachOrientation() {
    window.addEventListener('deviceorientationabsolute', handleOrientation, true);
    window.addEventListener('deviceorientation', handleOrientation, true);
  }

  // iOS necesita que el permiso se pida dentro de un gesto del usuario.
  function askOrientationPermission() {
    const DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      DOE.requestPermission()
        .then((r) => { if (r === 'granted') attachOrientation(); })
        .catch((err) => console.warn('Orientation permission:', err));
    } else {
      attachOrientation();
    }
  }
  document.addEventListener('touchstart', askOrientationPermission, { once: true });
  document.addEventListener('click', askOrientationPermission, { once: true });

  // ---- Expandir / colapsar minimapa ----
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const expanded = minimapEl.classList.toggle('expanded');
      toggleBtn.textContent = expanded ? '⤡' : '⤢';
      // Google Maps detecta el resize automáticamente — sin invalidateSize().
    });
  }

  // ---- Toggle satélite/mapa ----
  // Usa 'hybrid' (satélite + calles/etiquetas) en lugar de 'satellite' puro:
  // mantiene la legibilidad de nombres mientras das contexto visual.
  // El estilo dark del Map ID sólo aplica a 'roadmap' — al pasar a hybrid
  // se ven las imágenes reales de Google sin styling, comportamiento esperado.
  if (satelliteBtn) {
    satelliteBtn.addEventListener('click', () => {
      if (!map) return;
      const isSat = satelliteBtn.classList.toggle('active');
      map.setMapTypeId(isSat ? 'hybrid' : 'roadmap');
      satelliteBtn.textContent = isSat ? 'MAP' : 'SAT';
      const newLabel = isSat ? 'Cambiar a mapa' : 'Cambiar a satélite';
      satelliteBtn.title = newLabel;
      satelliteBtn.setAttribute('aria-label', newLabel);
    });
  }

  updateCoordsPanel();

  // ---- AHORA: cargar el SDK y crear el mapa ----
  await google.maps.importLibrary('maps');
  await google.maps.importLibrary('marker');

  map = new google.maps.Map(mapEl, {
    center: { lat: 4.65, lng: -74.06 },
    zoom: 17,
    mapId: MAP_ID,
    gestureHandling: 'greedy',
    disableDefaultUI: true,
    clickableIcons: false,
  });

  // Render lo que llegó antes de que cargara el SDK.
  if (pendingPlacements) {
    placements = pendingPlacements;
    pendingPlacements = null;
    renderPlacements();
  }
  // Si ya hay GPS fix, sintetizamos un re-apply para crear los markers.
  if (state.userLat != null) {
    applyGpsFix({ coords: {
      latitude: state.userLat,
      longitude: state.userLng,
      accuracy: state.accuracy,
    } });
  }
})();
