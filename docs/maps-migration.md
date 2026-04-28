# Migración Leaflet → Google Maps JavaScript API

> Documento de trabajo. La sección **Estado** es la fuente de verdad del progreso —
> actualizar al cerrar cada paso. El resto es referencia: decisiones, gotchas y mapeo.

---

## Estado

### Fase 0 — Setup en Google Cloud (sin código)
- [x] Maps JavaScript API habilitada
- [x] API key creada y restringida (HTTP referrers + API restrictions)
- [x] Map ID creado con estilo dark cloud-based
- [ ] Budget alert configurado en Cloud Billing _(pendiente — recordatorio)_

### Fase 1 — `admin.html` (picker)
- [x] Backup de `features/admin/admin.js` → `admin.js.leaflet.bak`
- [x] Bootstrap del loader en `shared/maps-init.js`
- [x] Reemplazo de Leaflet en `admin.html` (CDN) y `admin.js` (lógica)
- [ ] **Test pendiente del usuario**: click en mapa → coords asignadas → guardar en Firestore → recargar → persiste

### Fase 2 — `index.html` (visor minimapa)
- [x] Backup de `features/map/map.js` → `map.js.leaflet.bak`
- [x] Migración de la sección Leaflet en `map.js` (Map, markers, polyline, accuracy) — ahora ES module con top-level await + listener sync para evitar race con `MODELS_LOADED`
- [x] Ajuste de `features/map/map.css` (eliminadas `.brand-path` y `.brand-accuracy`; header actualizado)
- [x] `index.html`: removido CDN de Leaflet, `map.js` cambiado a `type="module"`
- [ ] **Test mobile real con HTTPS pendiente del usuario**: GPS, brújula, pins, navegación al más cercano, expand/collapse

### Fase 3 — Cleanup
- [x] Borrar `*.leaflet.bak` (ambos eliminados 2026-04-28)
- [x] Borrar `prueba.html` (referencias rotas a `features/placement/`, eliminado 2026-04-28)
- [x] Actualizar `README.md`, `CLAUDE.md`, `srs.md` (stack ya no menciona Leaflet/OSM; documentadas también las features añadidas: routing peatonal, ETA, selector de destino, toggle satélite)
- [x] Actualizar `vendor/README.md` (Google Maps no aplica al plan de self-hosting; quitado Leaflet)

---

## Decisiones tomadas

| # | Decisión | Razón |
|---|----------|-------|
| 1 | Migrar de Leaflet+OSM a Google Maps JS API | Pedido del usuario |
| 2 | Usar `AdvancedMarkerElement` (no `Marker` legacy) | `Marker` deprecado feb-2024; `AdvancedMarker` permite HTML/SVG custom (1:1 con `L.divIcon`) |
| 3 | Usar Map ID + estilo cloud-based | Versiona el look dark fuera del código; requisito de `AdvancedMarkerElement` |
| 4 | Centralizar bootstrap + Map ID en `shared/maps-init.js` | Espejo del patrón de `shared/firebase-init.js` (un solo punto de inicialización) |
| 5 | Cargar SDK con el patrón "Dynamic Library Import" | Recomendado por Google (Apr 2023+); compatible con `type="module"` y con IIFE async |
| 6 | `gestureHandling: 'greedy'` en el minimapa | Evita el modo `cooperative` (default mobile) que requiere dos dedos para zoom y choca con `gestures.js` |
| 7 | API key hardcodeada en `shared/maps-init.js` | Espejo de `firebase-init.js` (`apiKey` web no es secreto). Defensa real = restricción por HTTP referrer |

---

## Fase 0 — Setup en Google Cloud

### 0a. API habilitada — listo

### 0b. Crear y restringir la API key

En Cloud Console → **APIs & Services → Credentials → Create credentials → API key**.

Una vez creada, **no usarla sin restringir**. Editar la key y configurar:

**Application restrictions → HTTP referrers:**
```
https://gps-divergency-ar.web.app/*
https://gps-divergency-ar.firebaseapp.com/*
http://localhost/*
http://localhost:*/*
https://*.loca.lt/*
https://*.ngrok-free.app/*
https://*.trycloudflare.com/*
```
(Ajustar la lista de túneles según cuál uses para probar en mobile.)

**API restrictions → Restrict key → seleccionar sólo:**
- Maps JavaScript API

Si después agregás Geocoding/Places, sumarlas a la lista — nunca dejar la key con "Don't restrict key".

### 0c. Crear Map ID con estilo dark

Cloud Console → **Google Maps Platform → Map Styles → Create New Map Style**.

1. Base: partir del template "Aubergine" o "Night" (ambos son dark).
2. Personalizar: paleta del manual (`#03052c` agua/parques de fondo, `#010d73` superficies, `#1d19ab` líneas/admin, `#02f3fe` highlights/POIs).
3. Guardar el estilo y **asociarlo a un Map ID** (Map Management → Create Map ID → Map type: JavaScript → Vector → asociar el estilo creado).
4. Copiar el Map ID.

> Anotar Map ID y la API key. Vamos a meterlos en `shared/maps-init.js` en Fase 1.

### 0d. Budget alert

Cloud Console → **Billing → Budgets & alerts → Create budget**.

- Scope: el proyecto `desarrollo-investigaciones`.
- Amount: arrancar con $20 USD/mes (es muchísimo para este uso; ajustar después).
- Thresholds: 50%, 90%, 100% — email al owner.
- Importante: el budget alert **no corta el servicio**, sólo notifica. Para cortar, hay que configurar **Quotas** en la API explícitamente (Maps JavaScript API → Quotas → setear "Map loads per day" a un máximo).

---

## Fase 1 — `admin.html` (picker)

### Archivos que cambian

| Archivo | Cambio |
|---------|--------|
| `shared/maps-init.js` | **Nuevo**. Bootstrap del loader + export de `MAP_ID`. |
| `admin.html` | Quitar `<link>`+`<script>` de Leaflet (líneas 8-9). Agregar `<script type="module" src="shared/maps-init.js">` antes de `admin.js`. |
| `features/admin/admin.js` | Reescribir bloque mapa picker (líneas 62-113). Importar `MAP_ID` de `maps-init.js`. |
| `features/admin/admin.css` | Verificar selectores `.leaflet-*` (no parece haber) y ajustar `#picker-map` si hace falta. |

### `shared/maps-init.js` (nuevo)

```js
// ============================================================
// maps-init.js — Bootstrap del loader oficial de Google Maps
// (Dynamic Library Import). Después de importarlo, cualquier
// módulo puede:
//
//   const { Map } = await google.maps.importLibrary('maps');
//   const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');
//
// La apiKey y el MAP_ID son públicos por diseño (referer-restricted
// en Cloud Console). La defensa real son las restricciones, no
// ocultar la key.
// ============================================================

const API_KEY = 'TU_API_KEY_RESTRINGIDA';
export const MAP_ID = 'TU_MAP_ID';

// Bootstrap oficial de Google (Apr 2023+).
((g) => {
  let h, a, k, p = 'The Google Maps JavaScript API', c = 'google',
      l = 'importLibrary', q = '__ib__', m = document, b = window;
  b = b[c] || (b[c] = {});
  const d = b.maps || (b.maps = {});
  const r = new Set();
  const e = new URLSearchParams();
  const u = () => h || (h = new Promise(async (f, n) => {
    a = m.createElement('script');
    e.set('libraries', [...r] + '');
    for (k in g) e.set(k.replace(/[A-Z]/g, t => '_' + t[0].toLowerCase()), g[k]);
    e.set('callback', c + '.maps.' + q);
    a.src = `https://maps.${c}apis.com/maps/api/js?` + e;
    d[q] = f;
    a.onerror = () => h = n(Error(p + ' could not load.'));
    a.nonce = m.querySelector('script[nonce]')?.nonce || '';
    m.head.append(a);
  }));
  d[l] ? console.warn(p + ' only loads once. Ignoring:', g)
       : d[l] = (f, ...n) => r.add(f) && u().then(() => d[l](f, ...n));
})({ key: API_KEY, v: 'weekly' });
```

### Mapeo Leaflet → Google Maps en `admin.js`

| Hoy (Leaflet, líneas en `admin.js`) | Google Maps |
|---|---|
| `L.map('picker-map').setView([4.65,-74.06], 13)` (línea 63) | `const { Map } = await google.maps.importLibrary('maps');`<br>`const map = new Map(document.getElementById('picker-map'), { center: {lat:4.65, lng:-74.06}, zoom:13, mapId: MAP_ID, gestureHandling: 'greedy', disableDefaultUI: false });` |
| `L.tileLayer(...).addTo(map)` (líneas 64-67) | (eliminar — los tiles vienen con el `Map`; el estilo lo da el Map ID) |
| `L.circleMarker([lat,lng], { radius, color, fillColor, fillOpacity, weight }).addTo(map)` (líneas 80-86) | `new google.maps.Circle({ center:{lat,lng}, radius:<metros-al-zoom-actual>, strokeColor, fillColor, fillOpacity, map })` **o** `AdvancedMarkerElement` con un SVG circle inline. **Recomendado el segundo** (tamaño en pixels, no en metros — el círculo en metros se deforma con el zoom). |
| `marker.bindTooltip(text)` (línea 88) | `marker.title = text` (sólo desktop hover; en mobile no se ve, pero sirve de fallback accesible). Para mobile real, `InfoWindow` al click. |
| `map.on('click', e => { e.latlng.lat })` (línea 102) | `map.addListener('click', e => { e.latLng.lat() })` — **`latLng` con L mayúscula y son métodos, no propiedades**. |
| `map.fitBounds(L.latLngBounds(points), { padding, maxZoom })` (línea 99) | `const b = new google.maps.LatLngBounds(); points.forEach(p => b.extend({lat:p[0],lng:p[1]})); map.fitBounds(b, 40)` (el segundo arg es padding en pixels — número o `{top,bottom,left,right}`). El `maxZoom` se respeta vía `map.setOptions({maxZoom: 18})` o se controla post-fitBounds con un listener `idle`. |
| `map.setView([lat,lng], 17)` (línea 98) | `map.setCenter({lat,lng}); map.setZoom(17);` |

### Pin del placement en el picker (admin)

Hoy: `L.circleMarker` (cian si activo, azul real si no).

Mañana, con `AdvancedMarkerElement`:

```js
const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');

function makeDot(isActive) {
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <svg width="${isActive ? 20 : 14}" height="${isActive ? 20 : 14}" viewBox="0 0 20 20">
      <circle cx="10" cy="10" r="${isActive ? 9 : 6}"
              fill="${isActive ? '#02f3fe' : '#1d19ab'}"
              stroke="${isActive ? '#02f3fe' : '#1d19ab'}"
              stroke-width="2" fill-opacity="0.7"/>
    </svg>`;
  return wrap;
}

// En refreshMapMarkers():
const marker = new AdvancedMarkerElement({
  position: { lat: p.lat, lng: p.lng },
  content: makeDot(p.id === activePlacementId),
  map,
  title: p.label || model.name || model.id,
});
placementMarkers.set(p.id, marker);
```

Y para limpiarlos: `marker.map = null` (no `map.removeLayer(marker)`).

### Test de aceptación de Fase 1

1. Abrir `/admin.html`.
2. Seleccionar un placement (radio button) y hacer click en el mapa → coords se asignan y el pin se mueve.
3. Botón "Usar GPS" → coords se rellenan con la posición actual.
4. "💾 Guardar" → toast verde.
5. Recargar la página → coords persisten (vienen de Firestore) y el mapa centra/encuadra los pins existentes.
6. Verificar el estilo dark del mapa (Map ID aplicó).

---

## Fase 2 — `index.html` (visor minimapa)

### Archivos que cambian

| Archivo | Cambio |
|---------|--------|
| `index.html` | Quitar `<link>`+`<script>` de Leaflet (líneas 12-13). Agregar `<script type="module" src="shared/maps-init.js">`. |
| `features/map/map.js` | Reescribir la sección Leaflet (Map, markers, accuracy circle, polyline, fitBounds, toggle expand). **No tocar** la lógica de negocio (haversine, bearing, brújula, GPS, navegación al más cercano, listener `MODELS_LOADED`). |
| `features/map/map.css` | Eliminar/ajustar selectores `.leaflet-*`, `.brand-path`, `.brand-accuracy` (los overlays ya no son DOM con clases CSS). |

### Conversión IIFE → IIFE async

`map.js` hoy es `(function () { ... })()`. Para usar `await google.maps.importLibrary(...)`:

```js
(async function () {
  'use strict';
  const { Map } = await google.maps.importLibrary('maps');
  const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');
  // ... resto de la lógica
})();
```

`map.js` se sigue cargando como `<script>` plano (no module) — el `await` top-level no aplica, pero dentro de la función async sí.

### Mapeo Leaflet → Google Maps en `map.js`

| Hoy (Leaflet, líneas en `map.js`) | Google Maps |
|---|---|
| `L.map('map', { zoomControl:false, dragging:true, scrollWheelZoom:false }).setView([4.65,-74.06], 17)` (línea 38) | `new Map(mapEl, { center:{lat:4.65,lng:-74.06}, zoom:17, mapId: MAP_ID, gestureHandling: 'greedy', disableDefaultUI: true, clickableIcons: false, scrollwheel: false })` |
| `L.tileLayer(OSM)` (líneas 45-48) | (eliminar) |
| `L.divIcon({ html: <SVG>, iconSize, iconAnchor })` para `userIcon` y `modelIcon` (líneas 51-69) | Crear un `HTMLDivElement` con el mismo SVG y pasarlo como `content` a `AdvancedMarkerElement`. El `iconAnchor` se traduce a CSS: el contenedor se posiciona con `transform: translate(-50%, -50%)` para anchor centrado (default de `AdvancedMarkerElement` ya está al centro horizontal pero abajo verticalmente; chequear). |
| `L.marker([lat,lng], { icon: modelIcon }).addTo(map)` (línea 138) | `new AdvancedMarkerElement({ position:{lat,lng}, content: <Element>, map, title })` |
| `userMarker.setLatLng([...])` (línea 289) | `userMarker.position = { lat, lng }` (es asignación directa de propiedad, no método) |
| `userMarker.getElement().querySelector('svg').style.transform = rotate(...)` (línea 201) | `userMarker.content.querySelector('svg').style.transform = rotate(...)` (`content` es directamente el elemento) |
| `accuracyCircle = L.circle([lat,lng], { radius, weight, interactive:false })` (línea 294) | `accuracyCircle = new google.maps.Circle({ center:{lat,lng}, radius, strokeColor, fillColor, fillOpacity:0.15, strokeWeight:1, clickable:false, map })` |
| `accuracyCircle.setRadius(r)`, `accuracyCircle.setLatLng([...])` | `accuracyCircle.setRadius(r)`, `accuracyCircle.setCenter({lat,lng})` (`setLatLng` no existe) |
| `pathLine = L.polyline([[a,b],[c,d]], { dashArray:'6,8', weight, opacity })` (línea 189) | Ver "**Polyline punteada**" abajo. |
| `pathLine.setLatLngs(coords)` (línea 194) | `pathLine.setPath([{lat:a,lng:b}, {lat:c,lng:d}])` |
| `map.fitBounds(L.latLngBounds(points), { padding:[24,24], maxZoom:18 })` (línea 246) | `const b = new google.maps.LatLngBounds(); points.forEach(p => b.extend({lat:p[0],lng:p[1]})); map.fitBounds(b, 24);` y forzar maxZoom con `setOptions({maxZoom:18})` antes o un listener `idle` (ver gotcha abajo). |
| `map.invalidateSize()` después de toggle expand (línea 382) | **Eliminar** — Google Maps detecta el resize automáticamente. |
| `map.scrollWheelZoom.enable/disable()` (línea 380) | `map.setOptions({ scrollwheel: <bool>, gestureHandling: <bool ? 'greedy' : 'none'> })` o, más simple, dejar `gestureHandling: 'greedy'` siempre y olvidar el toggle. |
| `marker.bindTooltip(text)` (línea 140) | `marker.title = text` |
| `map.removeLayer(marker)` (línea 134) | `marker.map = null` |

### Polyline punteada (la única traducción no obvia)

Hoy: `dashArray: '6,8'`. Google Maps no lo soporta en `Polyline`. Truco oficial:

```js
const dottedSymbol = {
  path: 'M 0,-1 0,1',
  strokeOpacity: 0.7,
  strokeColor: '<color de --brand-cian>',
  scale: 3,
};
pathLine = new google.maps.Polyline({
  path: [{lat: state.userLat, lng: state.userLng}, {lat: state.nearest.lat, lng: state.nearest.lng}],
  strokeOpacity: 0,                      // base invisible
  icons: [{ icon: dottedSymbol, offset: '0', repeat: '12px' }],
  map,
});
```

El color del path hoy vive en CSS (`.brand-path`). Pasa al JS como string del token (`getComputedStyle(document.documentElement).getPropertyValue('--brand-cian').trim()`) o se hardcodea desde `tokens.css` consultando la variable.

### User-arrow rotando con la brújula — confirmar que sigue funcionando

```js
function rotateUserArrow() {
  if (!userMarker || state.heading == null) return;
  const svg = userMarker.content?.querySelector('svg');
  if (svg) svg.style.transform = `rotate(${state.heading}deg)`;
}
```

Único cambio: `userMarker.getElement()?.querySelector('svg')` → `userMarker.content?.querySelector('svg')`. La rotación CSS sobre el SVG sigue funcionando porque `content` es DOM real.

### Test de aceptación de Fase 2 (en mobile real, HTTPS)

1. GPS detectado → flecha del usuario aparece en el mapa.
2. Brújula calibrada → la flecha rota con el dispositivo.
3. Pins de placements aparecen en sus coords (vienen de `MODELS_LOADED`).
4. Línea punteada del usuario al placement más cercano.
5. Círculo de accuracy alrededor del usuario.
6. Toggle ⤢ expande/colapsa sin glitches de tamaño.
7. Panel `#coords-panel` muestra "TÚ" y "MÁS CERCANO" actualizados.
8. Modelo AR aparece cuando estoy dentro del rango (esto es independiente del mapa, pero confirma que `visible-within` y la escena AR siguen sanas).

---

## Gotchas — atajos al dolor

1. **`map.fitBounds()` y `maxZoom`**: el segundo arg de `fitBounds` es padding, no opciones. Para forzar maxZoom: setear `map.setOptions({ maxZoom: 18 })` antes del `fitBounds`. Si te molesta el comportamiento, usar listener `idle` para revertir maxZoom luego del fit.
2. **`AdvancedMarkerElement` requiere Map ID**. Sin Map ID, lanza warning silencioso y los markers no se ven.
3. **`gestureHandling: 'cooperative'` en mobile** (default sin flag) bloquea zoom con un dedo. Usar `'greedy'`.
4. **`InfoWindow` no se cierra solo al click fuera**: en Leaflet sí. Hay que `map.addListener('click', () => infoWindow.close())`.
5. **Loader corre una sola vez**: si `maps-init.js` se importa dos veces o se incluye dos `<script>` tags con la API key, Google ignora la segunda y warneá en consola. Confirmar que sólo está en `maps-init.js`.
6. **HTTPS obligatorio para `loading=async`**: en `localhost` funciona en HTTP (excepción), pero en otros dominios el SDK exige HTTPS. Tu proyecto ya cumple porque AR exige HTTPS.
7. **Latencia inicial extra**: el SDK pesa ~3× más que Leaflet. En 3G se ve. Si el tiempo de boot del visor importa, considerar `loading=async` (ya lo trae el bootstrap) y no hacer `await importLibrary` hasta después del `MODELS_LOADED` para no bloquear la escena AR.
8. **`map.js` no es module hoy** — pero la API se carga vía `<script type="module">` de `maps-init.js`. Eso está OK: el bootstrap inyecta el script de Google al `<head>` y queda en window global; `map.js` (no module) puede llamar `google.maps.importLibrary(...)` igual.

---

## Rollback

Mientras existan los `*.leaflet.bak` y la URL del CDN de Leaflet en los HTML esté comentada (no borrada en Fase 1/2), el rollback es:

1. `cp features/map/map.js.leaflet.bak features/map/map.js`
2. `cp features/admin/admin.js.leaflet.bak features/admin/admin.js`
3. Descomentar las líneas `<link>` + `<script>` de Leaflet en `index.html` y `admin.html`.
4. Comentar el `<script>` de `shared/maps-init.js`.

El **schema de Firestore (`models/config`) no cambia** en ninguna fase — la migración es 100% client-side. Eso significa que rollback no requiere tocar datos.

---

## Referencias rápidas

- **Maps JS API loader (Dynamic Library Import)**: docs oficiales bajo "Load the Maps JavaScript API".
- **`AdvancedMarkerElement`**: docs oficiales bajo "Advanced markers overview".
- **Cloud-based map styling**: docs oficiales bajo "Cloud-based map styling".
- **Polyline con guiones (workaround)**: docs oficiales bajo "Symbols on a polyline".
- **Pricing actual**: "Google Maps Platform Pricing" (verificar antes de planificar volumen — cambia).
