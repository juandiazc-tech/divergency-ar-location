# WebAR GPS — `gps-divergency-ar`

Visualizador web de **Realidad Aumentada geolocalizada**: ancla modelos 3D (`.glb`) a coordenadas GPS reales y los muestra superpuestos sobre la cámara del móvil cuando estás cerca. Cero instalación — corre en el navegador.

> **Stack:** A-Frame 1.6 + AR.js 3.4.7 (modo *location-only*) + Three.js + Google Maps JavaScript API (Maps + Markers + Directions). Hosting en Firebase, persistencia en Cloud Firestore.

---

## Páginas

| Archivo | Para qué sirve |
|---------|----------------|
| [`index.html`](index.html) | **Visor AR.** Lee la config desde Firestore (`models/config`) y renderiza N modelos en N ubicaciones. Panel de coordenadas + selector de destino (auto/manual), minimapa con todos los pins, navegación con **ruta peatonal real** (Google Directions, modo WALKING) o haversine de fallback, ETA dinámico, toggle satélite/mapa. Sin edición runtime. |
| [`admin.html`](admin.html) | **Panel de administración.** Form con cards por modelo (GLB, escala, rotación, rango visible) y sub-form por ubicación (lat, lng, etiqueta). Mapa picker (Google Maps + `AdvancedMarkerElement`) — click para asignar coords. Botones "↻ Recargar" (descarta cambios) y "💾 Guardar" (persiste directo en Firestore con toast + mensajes de error humanos). |
| [`cubo.html`](cubo.html) | **Sanity check.** Cubo rojo de 10 m anclado a un punto: si esto funciona, el AR-GPS está OK y cualquier problema en las otras páginas viene del GLB o de la UI. |

---

## Cómo usarlo (usuario final)

Abrí `index.html` desde un móvil **sobre HTTPS** y concedé los tres permisos: ubicación, cámara y orientación. El visor lee la config desde Cloud Firestore (`models/config`) y aparecen los modelos cuando estás dentro del rango configurado (`visibleWithin`).

### Controles del visor

| Acción | Resultado |
|--------|-----------|
| Arrastrar con **1 dedo** sobre la escena | Rota todos los modelos en Y |
| **Pinch** con 2 dedos | Escala todos los modelos (preserva proporciones relativas) |
| Botón **⤢** | Expande/colapsa el minimapa (drag funciona también en modo pequeño) |
| Botón **SAT** / **MAP** | Alterna minimapa entre `roadmap` (estilo dark del Map ID) y `hybrid` (satélite con etiquetas) |
| `<select>` **DESTINO** | "Auto (más cercano)" sigue al placement más próximo; o elegir uno por nombre para fijarlo |

### HUD de navegación

El panel superior muestra tus coordenadas, las del destino seleccionado, una flecha cian con el rumbo relativo y una instrucción contextual:

- **Con ruta peatonal real** (modo normal): la instrucción viene del próximo paso de Google Directions (ej. "Gira a la derecha por Calle 7"); la distancia y el ETA (`≈ 8 min`) se recalculan sobre el tramo restante en cada fix de GPS — el polyline cian "se consume" al caminar. Si te desviás más de 30 m de la ruta, se solicita una nueva (`↻ recalculando…` en el HUD).
- **Sin ruta** (Directions falló o cargando): fallback a brújula + línea recta haversine punteada, con instrucciones genéricas: `Adelante` (±20°), `Gira a la derecha/izquierda`, `Date la vuelta` (≥135°).
- **Has llegado** — a menos de 10 m del destino, en cualquiera de los dos modos.

---

## Arquitectura

```
ar-1/
├── index.html, admin.html, cubo.html   # entry points (raíz, URLs estables)
├── features/
│   ├── admin/
│   │   ├── admin.js               # editor (ES module) + map picker + saveConfig a Firestore
│   │   └── admin.css
│   ├── ar-scene/
│   │   ├── load-models.js         # ES module: loadConfig desde Firestore + dispatch MODELS_LOADED
│   │   ├── visible-within.js      # componente A-Frame: ocultar por distancia
│   │   └── gestures.js            # rotación Y / pinch-to-scale
│   ├── map/
│   │   ├── map.js                 # Google Maps + Directions (walking) + GPS + brújula + nav
│   │   └── map.css
│   └── navigation/
│       └── navigation.css         # estilos del HUD superior + selector de destino
├── shared/
│   ├── tokens.css                 # variables de marca
│   ├── base.css                   # body + ocultadores A-Frame UI
│   ├── events.js                  # contrato de CustomEvents (window.AppEvents)
│   ├── firebase-init.js           # initializeApp + loadConfig/saveConfig
│   └── maps-init.js               # bootstrap del loader de Google Maps + MAP_ID
├── assets/
│   ├── logos/                     # PNG de marca
│   └── models/
│       ├── asset.glb              # ~5 MB
│       └── mi_modelo_1.glb        # ~19 MB
├── docs/
│   └── maps-migration.md          # bitácora de la migración Leaflet → Google Maps
├── vendor/
│   └── README.md                  # plan de self-hosting de A-Frame/AR.js (Google Maps no aplica)
├── firebase.json                  # hosting + headers de caché (public: ".")
└── .firebaserc
```

> **Persistencia:** la config de modelos vive en Cloud Firestore — proyecto `desarrollo-investigaciones`, named DB `ar-divergencyai-location`, doc `models/config`. `shared/firebase-init.js` es el único punto de inicialización del SDK.

### Schema del doc Firestore `models/config` (Opción C — agrupado por modelo)

```json
{
  "version": 1,
  "models": [
    {
      "id": "modelo-1",
      "name": "Punto principal",
      "glb": "assets/models/mi_modelo_1.glb",
      "scale": 2,
      "rotation": 0,
      "visibleWithin": 40,
      "placements": [
        { "id": "place-1", "label": "Coord A", "lat": 4.65, "lng": -74.06 },
        { "id": "place-2", "label": "Coord B", "lat": 4.66, "lng": -74.07 }
      ]
    }
  ]
}
```

Un modelo (un GLB con su escala/rotación) puede tener N placements. Cambiar el GLB de un modelo cambia automáticamente todas sus instancias.

### Flujo de datos

1. `index.html` carga → `features/ar-scene/load-models.js` (ES module) llama `loadConfig()` de `shared/firebase-init.js`, que hace `getDoc(doc(db, 'models', 'config'))`.
2. `load-models.js` recorre `models[]` y por cada `placement` crea un `<a-entity>` con `gltf-model`, `gps-new-entity-place`, `scale`, `rotation`, `visible-within`.
3. Despacha `CustomEvent('models-loaded', { detail: { models } })`.
4. `features/map/map.js` (que tenía el listener registrado **antes** del `await` del SDK de Google Maps, para no perder eventos) aplana los placements y los pinta como pins en el minimapa. Repuebla el `<select>` de destino y, según el modo (`auto`/`manual`), recalcula el target en cada fix de GPS.
5. Si `state.target` cambia o el usuario se desvía > 30 m del polyline cacheado, pide una ruta peatonal a `DirectionsService` (modo WALKING). El polyline se trunca en cliente desde la proyección del usuario hasta el destino, sin gastar requests extra al moverse.

### Comunicación entre componentes

| Evento | Constante | Emisor | Receptor | Payload |
|--------|-----------|--------|----------|---------|
| `models-loaded` | `AppEvents.MODELS_LOADED` | `features/ar-scene/load-models.js` | `features/map/map.js` | `{ models: [...] }` |

---

## Desarrollo local

No hay build ni `package.json`: son archivos estáticos. Pero la cámara y el GPS de alta precisión **requieren HTTPS**, así que un `python -m http.server` no basta para probar en móvil.

### Opción A — Firebase emulator
```bash
firebase emulators:start --only hosting
```

### Opción B — túnel HTTPS hacia tu localhost
```bash
# en una terminal: cualquier server estatico
npx serve .

# en otra: expon HTTPS publico
npx localtunnel --port 3000
# o
ngrok http 3000
```

Abre la URL HTTPS desde el móvil. iOS además exige que el permiso de orientación se pida **dentro de un gesto** del usuario — el código ya lo engancha al primer `touchstart`/`click`, no necesitas hacer nada extra.

---

## Despliegue

```bash
firebase deploy --only hosting
```

`firebase.json` configura:
- `**/*.glb` → `Content-Type: model/gltf-binary`, `Cache-Control: public, max-age=604800` (7 días).
- `**/*.{html,js,css}` → `Cache-Control: no-cache` (cambios visibles inmediatamente).

Sitio: `gps-divergency-ar`.

---

## Editar modelos y coordenadas

Toda la edición vive en `admin.html`. No hay edición runtime desde `index.html`.

### Workflow

1. **Abrí** `/admin.html` en el navegador (vía HTTP, no `file://` — los modules ES requieren servidor).
2. **Editá** modelos y placements visualmente:
   - "+ Agregar modelo" para una nueva card.
   - Click en una ubicación (radio button) para activarla → click en el mapa pone esa coord ahí.
   - "📍" en una ubicación toma tu GPS actual.
   - Editá GLB, escala, rotación, rango visible directamente.
3. **Click "💾 Guardar"** → persiste el doc en Firestore (`models/config`). Toast verde con resumen al completarse.
4. **No hace falta redeploy** salvo que hayas tocado HTML/JS/CSS o GLBs nuevos.

Si la escritura falla, el toast rojo muestra la causa traducida (sin permisos, sin conexión, base inexistente, etc.). Los cambios en RAM antes de "Guardar" se pierden al recargar — la fuente de verdad es siempre Firestore.

---

## Limitaciones conocidas

- **Persistencia en Firestore sin auth.** La config vive en Cloud Firestore (named DB `ar-divergencyai-location`, doc `models/config`). Las rules están abiertas (`allow read, write: if true` en `models/{doc}`) — cualquiera con la URL del admin puede sobreescribir la config en producción. **Cerrarlas con auth antes de un deploy real.**
- **Admin sin autosave intermedio.** Los cambios en RAM antes de "💾 Guardar" se pierden al recargar. Una vez guardados, viven en Firestore y se reflejan en `index.html` automáticamente.
- **Admin sin autenticación.** No hay control de acceso a `/admin.html` ni a las rules de Firestore — ver punto 1.
- **`assets/models/mi_modelo_1.glb` pesa ~19 MB.** Choca con el objetivo de carga <5 s en redes móviles. Candidato a compresión Draco/Meshopt.
- **CDN comunitario para AR.js.** AR.js se sirve desde `raw.githack.com`, sin SLA. Plan de self-hosting documentado en [`vendor/README.md`](vendor/README.md).
- **Google Maps con quota gratuita.** Maps + Markers + Directions consumen del crédito mensual de Google ($200 USD). El minimapa pide una nueva ruta sólo cuando cambia el destino o cuando el usuario se desvía > 30 m del polyline cacheado, con throttle de 20 s; aún así, monitorear consumo en Cloud Console y configurar **budget alert** antes de tráfico real (pendiente — ver `docs/maps-migration.md`).
- **API key y Map ID hardcodeados** en `shared/maps-init.js`. Son públicos por diseño (igual que `apiKey` de Firebase Web). La defensa real son las restricciones por **HTTP referrer** y "API restrictions = Maps JavaScript API + Directions API" en Cloud Console.
- **Precisión GPS y brújula.** Típicamente 5–20 m al aire libre; la brújula depende del magnetómetro y se ve afectada por estructuras metálicas y campos eléctricos. El filtro paso-bajo (factor 0.2) suaviza el jitter pero no compensa interferencias.

---

## Compatibilidad

- ✔ Chrome / Edge en Android (recientes)
- ✔ Safari en iOS (con HTTPS y permiso de orientación en gesto)
- ✘ Navegadores de escritorio sin GPS — los gestos funcionan, pero no la geolocalización útil.

---

## Documentación complementaria

- [`srs.md`](srs.md) — especificación detallada (RFs, RNFs, casos de uso).
- [`docs/maps-migration.md`](docs/maps-migration.md) — bitácora de la migración Leaflet → Google Maps (decisiones, gotchas, estado por fase).

---

## Licencia y atribuciones

- Mapas, tiles y rutas: © Google Maps (sujeto a los [Términos de Google Maps Platform](https://cloud.google.com/maps-platform/terms)).
- AR.js, A-Frame, Three.js — sus respectivas licencias open source.
