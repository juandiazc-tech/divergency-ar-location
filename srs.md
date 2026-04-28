# Software Requirements Specification (SRS)
## WebAR GPS — Visualizador de modelos 3D geolocalizados

> Documento descriptivo del estado **actual** del proyecto (no aspiracional).
> Última revisión: 2026-04-28.

---

> ## ⚠️ Actualización 2026-04-28 — Fase 3: migración a Google Maps + routing peatonal
>
> Leaflet + OpenStreetMap **fueron reemplazados** por Google Maps JavaScript API. La migración va más allá del simple swap visual: agrega routing peatonal real, ETA dinámico y selector manual de destino. Bitácora completa en [`docs/maps-migration.md`](docs/maps-migration.md).
>
> **Stack nuevo (sección 5.1):**
> - Mapas: **Google Maps JavaScript API** (`maps`, `marker`, `routes`) + estilo dark vía Map ID cloud-based.
> - Bootstrap del SDK: nuevo módulo [`shared/maps-init.js`](shared/maps-init.js) (Dynamic Library Import; expone `MAP_ID`).
>
> **Cambios en RFs:**
> - **RF-17 / RF-18 / RF-19 / RF-20 / RF-24:** Leaflet → Google Maps. Markers son `AdvancedMarkerElement`, no `L.marker`/`L.divIcon`. `gestureHandling: 'greedy'` evita el modo cooperativo de mobile que choca con `gestures.js`. Pins de placement: cian para el activo, azul para los demás (mismo contrato visual).
> - **RF-15:** umbral de "Has llegado" pasa de **3 m a 10 m** (`ARRIVAL_M` en `map.js`) — más realista con la precisión típica del GPS móvil (5–20 m).
> - **RF-NEW-34 — Routing peatonal real (Directions API).** En cada cambio de target o desviación > 30 m del polyline, el visor pide a `DirectionsService` una ruta `travelMode: WALKING` y dibuja un `google.maps.Polyline` truncado dinámicamente: en cada GPS fix se proyecta al usuario sobre la ruta cacheada y se redibuja sólo desde la proyección hasta el destino. Sin requests extra al moverse. Throttle: 20 s entre intentos cuando no hay ruta o hay desviación. Si Directions falla (`REQUEST_DENIED`, `ZERO_RESULTS`, `OVER_QUERY_LIMIT`), el visor degrada a línea recta haversine punteada — la app nunca queda sin guía visual.
> - **RF-NEW-35 — ETA dinámico.** El HUD muestra `≈ N min` derivado del `duration` original escalado por la fracción del path restante. Mientras se está pidiendo una ruta nueva, muestra `↻ recalculando…`.
> - **RF-NEW-36 — Instrucciones reales del próximo paso.** Cuando hay ruta cacheada, la instrucción del HUD viene de `step.instructions` de Directions (HTML stripeado a texto plano) en vez del genérico "Adelante / Gira a la derecha". Se elige el primer paso cuyo `end_location` está a > 5 m del usuario.
> - **RF-NEW-37 — Selector de destino (`<select id="target-select">`).** Permite alternar entre "Auto (más cercano)" y un placement específico por nombre. La selección manual se preserva entre cargas de Firestore mientras el placement siga existiendo (identidad estable: `modelId::placementId::lat,lng`).
> - **RF-NEW-38 — Toggle satélite/mapa (`#toggle-satellite`).** Botón SAT alterna entre `roadmap` (estilo dark del Map ID) y `hybrid` (imágenes satelitales con etiquetas). El estilo del Map ID sólo aplica a `roadmap` — comportamiento esperado.
> - **RF-23 (admin):** se agrega botón **"↻ Recargar"** que descarta cambios en RAM y vuelve a `loadConfig()`.
> - **RNF-09:** la atribución ODbL ya no aplica (no se usa OSM); rige los Términos de Google Maps Platform.
> - **RNF-10:** `features/map/map.js` deja de ser IIFE puro para volverse **ES module** (necesita `import { MAP_ID }` y top-level `await google.maps.importLibrary(...)`). El listener de `MODELS_LOADED` y el `watchPosition` se registran **antes** del await del SDK para no perder eventos. `features/admin/admin.js` ya era ES module.
>
> **Limitaciones nuevas (sección 8):**
> - Costo: Maps + Markers + Directions consumen el crédito gratuito mensual de Google ($200 USD). Configurar **budget alert** en Cloud Billing antes de tráfico real (pendiente — ver `maps-migration.md` Fase 0).
> - API key y Map ID son públicos por diseño (viajan en el bundle al cliente). Defensa real: restricción por **HTTP referrer** + **API restrictions** = "Maps JavaScript API" + "Directions API" en Cloud Console.
>
> **Archivos eliminados en esta fase:** `features/admin/admin.js.leaflet.bak`, `features/map/map.js.leaflet.bak`, `prueba.html`.
>
> El resto del documento describe el diseño anterior. Cuando entre en conflicto con esta nota, prevalece la nota.

---

> ## ⚠️ Actualización 2026-04-28 — Fase 2: persistencia en Firestore
>
> La persistencia de la config de modelos migró de `data/models.json` (estático en repo) a **Cloud Firestore**:
>
> - Proyecto Firebase: `desarrollo-investigaciones`
> - Named database: `ar-divergencyai-location`
> - Colección / doc: `models/config`
> - Inicialización del SDK: [`shared/firebase-init.js`](shared/firebase-init.js) (expone `loadConfig()` y `saveConfig(data)`).
> - `data/models.json` y la carpeta `data/` **fueron eliminados**.
>
> **Cambios en el comportamiento documentado más abajo:**
> - **RF-04 / RF-21:** `load-models.js` llama `loadConfig()` (que internamente hace `getDoc(doc(db, 'models', 'config'))`) en lugar de `fetch('data/models.json')`. Es ES module.
> - **RF-22:** si Firestore devuelve `null` (doc inexistente) o falla, el visor degrada a escena vacía igual que antes.
> - **RF-23 (e):** "exportar JSON" fue reemplazado por **"💾 Guardar"** que llama `saveConfig(state)` (escribe el doc en Firestore). El admin no descarga archivos.
> - **RF-31 / RF-32:** la fuente de la config en index/admin pasa a ser Firestore.
> - **Sección 5.4 (admin):** ya no hay paso "reemplazar `data/models.json` en el repo + `firebase deploy`". Guardar persiste directo.
> - **CU-2 (configurar):** los pasos 6-7 quedan obsoletos. Se reduce a "click 💾 Guardar".
> - **Sección 7 (eventos):** el payload de `MODELS_LOADED` es la config leída de Firestore, no del JSON.
> - **Sección 8 (limitaciones):** "persistencia vía git" → "persistencia en Firestore con rules abiertas (`allow read, write: if true` en `models/{doc}`)".
> - **Sección 9 (trabajo futuro):** "Persistencia en backend (Firestore + Auth)" pasa a ser **realizada parcialmente** (falta Auth).
> - **Restricción nueva:** los HTMLs deben servirse vía HTTP/HTTPS — `file://` rompe los `<script type="module">` de admin.js y load-models.js.
>
> El resto del documento describe el diseño original. Cuando entre en conflicto con esta nota, prevalece la nota.

---

### 1. Introducción

#### 1.1 Propósito
Especificar los requisitos funcionales y no funcionales de la aplicación web `gps-divergency-ar`: una experiencia de Realidad Aumentada sin marcadores que ancla modelos 3D (`.glb`) a coordenadas geográficas reales y los superpone sobre la cámara del dispositivo cuando el usuario se encuentra en el área correspondiente.

#### 1.2 Alcance
La app cubre el **frontend de visualización (público) + panel de administración (autor único)**. La config de modelos vive en `data/models.json` (versionada en git). No incluye backend, autenticación, base de datos ni subida de modelos por interfaz: los `.glb` se sirven como archivos estáticos desde Firebase Hosting; los cambios de config requieren `firebase deploy`.

#### 1.3 Definiciones
- **AR sin marcador (location-based AR):** AR que usa GPS + brújula del dispositivo para anclar contenido, sin imágenes objetivo.
- **GLB:** formato binario de glTF 2.0.
- **Bearing:** rumbo geográfico (0°=Norte, sentido horario).
- **Heading:** orientación actual del dispositivo respecto al Norte magnético.

---

### 2. Descripción general

#### 2.1 Perspectiva del producto
Aplicación web pura (HTML + JS, sin build step) que se ejecuta en navegadores móviles modernos sobre HTTPS. Se compone de tres páginas independientes (visor, admin, sanity check) y se despliega en Firebase Hosting.

#### 2.2 Funciones principales
- **Visor (`index.html`):** renderiza N modelos 3D en N ubicaciones (lat/lng) sobre la cámara, con minimapa que muestra todos los pins + posición del usuario, HUD que indica dirección y distancia al placement más cercano, gestos de rotación y escala.
- **Admin (`admin.html`):** form para gestionar modelos (GLB, escala, rotación, rango visible) y sus ubicaciones (lat, lng, etiqueta). Mapa Leaflet picker — click para asignar coords. Botón GPS para autollenar con la ubicación actual. Exporta `models.json` como descarga.

#### 2.3 Tipos de usuario
- **Visitante:** abre `index.html`, concede permisos (ubicación, cámara, orientación), visualiza los modelos. **No edita.**
- **Administrador:** edita `data/models.json` vía `admin.html`, exporta el JSON, lo commitea al repo y deploya. **Acceso a `admin.html` no está restringido por auth** — la barrera real es el control del repo y del deploy.

#### 2.4 Restricciones
- Visor requiere HTTPS (cámara, GPS de alta precisión y `DeviceOrientation` en iOS).
- Requiere dispositivo con GPS y giroscopio/magnetómetro para AR. El admin funciona también en desktop (sin GPS, podés usar el mapa picker).
- Precisión de posición sujeta a la del GPS del dispositivo (típicamente 5–20 m al aire libre).
- Admin **sin autosave**: cambios no exportados se pierden al recargar (decisión deliberada — Opción 1 del workflow).

---

### 3. Requisitos funcionales

#### 3.1 Visualización AR
- **RF-01** El sistema debe inicializar la escena AR con la cámara trasera del dispositivo (`sourceType: webcam`, `videoTexture: true`).
- **RF-02** El sistema debe colocar entidades `gltf-model` en coordenadas absolutas mediante el componente `gps-new-entity-place` de AR.js.
- **RF-03** El sistema debe iluminar la escena con luz ambiente + direccional para que los materiales PBR del GLB se muestren correctamente.
- **RF-04** El sistema debe soportar **N modelos en N ubicaciones** definidos en `data/models.json` (schema agrupado por modelo: cada modelo tiene un array `placements`). `features/ar-scene/load-models.js` hace `fetch` del JSON y crea las entidades `<a-entity>` dinámicamente. Reutiliza el GLB cacheado por URL para minimizar descargas.
- **RF-05** El sistema debe usar `gpsMinDistance: 5` para evitar reposicionamientos por ruido de GPS menores a 5 m.
- **RF-05b** El sistema debe permitir ocultar entidades AR cuando la distancia usuario→entidad supera un umbral configurable, mediante el componente `visible-within="distance: <m>"` (`features/ar-scene/visible-within.js`). La entidad arranca oculta hasta el primer fix de GPS y reevalúa al cambiar `gps-new-entity-place`.

#### 3.2 Geolocalización y seguimiento
- **RF-06** El sistema debe iniciar `navigator.geolocation.watchPosition` con `enableHighAccuracy: true`, `maximumAge: 3000`, `timeout: 15000`.
- **RF-07** El sistema debe mostrar la posición del usuario en el minimapa como flecha azul rotable.
- **RF-08** El sistema debe dibujar un círculo de precisión alrededor del usuario usando `pos.coords.accuracy`.
- **RF-09** El sistema debe calcular la distancia entre usuario y modelo mediante la fórmula de Haversine y mostrarla formateada (m hasta 1 km, km a partir de ahí).

#### 3.3 Brújula y navegación asistida
- **RF-10** El sistema debe leer la orientación con `deviceorientationabsolute` y, como fallback, `deviceorientation`.
- **RF-11** En iOS el sistema debe solicitar permiso de orientación dentro de un gesto del usuario (`DeviceOrientationEvent.requestPermission()`).
- **RF-12** El sistema debe usar `webkitCompassHeading` cuando esté disponible y, en su defecto, derivar el heading desde `alpha` (`(360 − alpha) mod 360`).
- **RF-13** El sistema debe suavizar el heading con un filtro paso-bajo (factor 0.2) que maneje correctamente el wrap 0↔360.
- **RF-14** El sistema debe calcular el bearing usuario→modelo, derivar el ángulo relativo `[-180, 180]` y mostrar instrucción textual: `Adelante` (|θ|≤20°), `Gira a la derecha`, `Gira a la izquierda`, o `Date la vuelta` (|θ|≥135°).
- **RF-15** El sistema debe mostrar `Has llegado` cuando la distancia sea menor a 3 m.
- **RF-16** El sistema debe rotar la flecha del HUD `transform: rotate(θ)` según el ángulo relativo.

#### 3.4 Minimapa (visor `index.html`)
- **RF-17** El sistema debe renderizar un mapa Leaflet con tiles de OpenStreetMap (atribución ODbL visible).
- **RF-18** El minimapa debe mostrar: un pin azul por cada placement de cada modelo (no draggables), una flecha cian (usuario, rota con la brújula), un círculo de precisión y una línea punteada al placement más cercano.
- **RF-19** El minimapa debe poder colapsarse (160×160 px en esquina inferior derecha) o expandirse (cajón inferior 100vw × 50vh). El drag panea siempre; el zoom por rueda solo cuando está expandido.
- **RF-20** El mapa debe ajustarse (`fitBounds`) para mostrar al usuario + todos los placements. Se recalcula al primer fix de GPS y al recibir `MODELS_LOADED`.

#### 3.5 Carga y administración de modelos
- **RF-21** `features/ar-scene/load-models.js` debe hacer `fetch('data/models.json', { cache: 'no-cache' })` al inicio, parsear el JSON, crear un `<a-entity>` por cada placement con los atributos `gltf-model`, `gps-new-entity-place`, `scale`, `rotation` y `visible-within`, y despachar `CustomEvent(AppEvents.MODELS_LOADED, { detail: { models } })`.
- **RF-22** Si el fetch falla (404 o error de red), el visor debe degradar a una escena vacía (sin entidades) y loguear warning, sin romper la inicialización del minimapa o los gestos.
- **RF-23** `admin.html` debe permitir: (a) cargar la config actual desde `data/models.json`, (b) agregar/eliminar modelos, (c) por modelo: editar nombre, GLB (dropdown desde `AVAILABLE_GLBS`), escala, rotación y rango visible, (d) por modelo, gestionar placements: agregar/eliminar/editar `label`, `lat`, `lng`, (e) exportar la config a un download de `models.json`.
- **RF-24** El mapa picker de `admin.html` debe asignar `lat`/`lng` al placement marcado como activo cuando el usuario hace click en cualquier punto del mapa. Los placements ya configurados aparecen como círculos en el mapa (cian para el activo, azul para los demás).
- **RF-25** La comunicación entre `load-models.js` y `map.js` debe usar la constante `AppEvents.MODELS_LOADED` definida en `shared/events.js`, no strings literales.

#### 3.6 Interacción con el modelo (gestos)
- **RF-26** Un dedo arrastrando horizontalmente debe rotar todos los modelos sobre el eje Y (sensibilidad 0.5°/px).
- **RF-27** Pinch con dos dedos debe escalar uniformemente todos los modelos, preservando las **proporciones relativas** entre ellos al capturar la escala base por modelo al inicio del gesto.
- **RF-28** La escala debe estar acotada entre 0.05× y 100×.
- **RF-29** En desktop, arrastre con mouse rota y rueda escala (con `e.preventDefault()` para evitar zoom de página).
- **RF-30** Los gestos **no deben dispararse** cuando el toque se origina sobre la UI (`#minimap, #coords-panel`). Selectores adicionales pueden agregarse a la constante `UI_SELECTOR` en `gestures.js`.

#### 3.7 Páginas / modos
- **RF-31** `index.html` (visor) renderiza la escena AR + minimapa + HUD a partir de `data/models.json`. No tiene controles de edición runtime.
- **RF-32** `admin.html` (panel) ofrece form + map picker + export, single-page sin navegación. Carga inicial vía fetch de `data/models.json`.
- **RF-33** `cubo.html` debe servir como prueba mínima de AR-GPS (cubo rojo sin GLB) para diagnosticar problemas de tracking sin coste de descarga. No usa `data/models.json`.

---

### 4. Requisitos no funcionales

#### 4.1 Rendimiento
- **RNF-01** Las peticiones de los `.glb` deben servirse con `Cache-Control: public, max-age=604800` (7 días) para evitar redescargas.
- **RNF-02** El HTML/JS/CSS debe servirse con `Cache-Control: no-cache` para reflejar cambios sin invalidación manual.
- **RNF-03** El renderizado AR debe sostener una experiencia fluida en gama media móvil (objetivo ≥ 30 FPS).

#### 4.2 Compatibilidad
- **RNF-04** Compatible con Chrome y Edge móviles modernos sobre Android.
- **RNF-05** Compatible con Safari iOS, asumiendo que el permiso de orientación se solicita en un gesto.
- **RNF-06** No debe requerir instalación de app nativa.

#### 4.3 Seguridad y privacidad
- **RNF-07** Debe servirse exclusivamente sobre HTTPS.
- **RNF-08** No se deben enviar la posición del usuario ni datos personales a ningún servidor (todo el procesamiento es client-side).
- **RNF-09** El uso de tiles de OSM debe mantener la atribución requerida por ODbL.

#### 4.4 Mantenibilidad
- **RNF-10** El código de minimapa (`features/map/map.js`), gestos (`features/ar-scene/gestures.js`) y componentes A-Frame (`features/ar-scene/visible-within.js`) debe permanecer aislado en IIFEs para no contaminar el scope global.
- **RNF-11** La comunicación entre componentes debe pasar por `CustomEvent`s usando las constantes de `shared/events.js`, no strings literales ni variables globales ad hoc.
- **RNF-12** La organización debe seguir separación por dominio: `features/<dominio>/` para lógica reutilizable, `shared/` para código común, `vendor/` para libs self-hosted, HTMLs en raíz como entry points (mantiene URLs estables del deploy de Firebase).

---

### 5. Arquitectura

#### 5.1 Stack
| Capa | Tecnología |
|------|------------|
| Render AR | A-Frame 1.6.0 + AR.js 3.4.7 (`ar-threex-location-only` + `aframe-ar`) |
| 3D | Three.js (transitivo de AR.js) |
| Mapas | Leaflet 1.9.4 + tiles de OpenStreetMap |
| APIs del navegador | Geolocation, DeviceOrientation, getUserMedia |
| Hosting | Firebase Hosting (sitio `gps-divergency-ar`) |

#### 5.2 Estructura del repositorio
```
ar-1/
├── index.html, admin.html, cubo.html   # entry points (raíz, URLs estables)
├── data/
│   └── models.json                # config: lista de modelos + placements (Opción C)
├── features/
│   ├── admin/
│   │   ├── admin.js               # editor in-memory + map picker + export
│   │   └── admin.css
│   ├── ar-scene/
│   │   ├── load-models.js         # fetch JSON + crea entidades + dispatch MODELS_LOADED
│   │   ├── visible-within.js      # componente A-Frame: ocultar entidad por distancia
│   │   └── gestures.js            # rotación Y / pinch-to-scale
│   ├── map/
│   │   ├── map.js                 # Leaflet + tracking + brújula + nav al más cercano
│   │   └── map.css
│   └── navigation/
│       └── navigation.css         # estilos del HUD superior
├── shared/
│   ├── tokens.css                 # variables de marca
│   ├── base.css                   # body + ocultadores A-Frame UI
│   └── events.js                  # contrato de CustomEvents (window.AppEvents)
├── assets/
│   ├── logos/                     # PNG de marca
│   └── models/
│       ├── asset.glb              # ~5 MB
│       └── mi_modelo_1.glb        # ~19 MB
├── vendor/
│   └── README.md                  # plan de self-hosting (libs siguen en CDN)
├── firebase.json                  # config de Hosting (public: ".", headers de caché)
└── .firebaserc
```

#### 5.3 Flujo en `index.html` (visor)
1. Carga `<a-scene>` vacía (sin entidades hardcodeadas), cámara y luces.
2. `features/map/map.js` arranca su IIFE: inicializa Leaflet, lanza `watchPosition`, engancha `deviceorientation` y registra el listener de `AppEvents.MODELS_LOADED`.
3. `features/ar-scene/load-models.js` hace `fetch('data/models.json')`, recorre `models[*].placements[*]`, crea un `<a-entity>` por placement con los atributos correspondientes y los `appendChild`ea a la escena.
4. Despacha `CustomEvent(AppEvents.MODELS_LOADED, { detail: { models } })`.
5. `map.js` aplana los placements, los pinta como pins en el minimapa y calcula el más cercano al usuario para la navegación.
6. `features/ar-scene/visible-within.js` (registrado por entidad vía atributo) escucha `gps-camera-update-position` y togglea la visibilidad de cada entidad según distancia haversine al usuario.

#### 5.4 Flujo en `admin.html` (panel)
1. `features/admin/admin.js` inicializa el mapa picker (Leaflet propio) y hace `fetch('data/models.json')` para cargar la config actual.
2. Renderiza el formulario: una `model-card` por cada modelo, con sus inputs y un sub-form por cada placement.
3. Un radio-button por placement marca el "activo". Click en el mapa picker asigna lat/lng al placement activo. Botón "📍" usa `getCurrentPosition` para autollenar.
4. Cualquier edición actualiza el modelo en RAM (`state`) y re-renderiza la UI + los markers del mapa.
5. Click "⬇ Exportar JSON" serializa `state` con orden estable de campos, crea un `Blob` `application/json` y dispara la descarga de `models.json`.
6. El admin reemplaza manualmente `data/models.json` en el repo y ejecuta `firebase deploy`.

---

### 6. Casos de uso

#### CU-1: Visualizar modelos cerca de su ubicación
1. Usuario abre `index.html` desde su móvil.
2. Concede permisos de cámara, ubicación y orientación.
3. El HUD indica dirección y distancia al placement más cercano.
4. Se desplaza físicamente hacia él.
5. El modelo aparece superpuesto en la cámara cuando está dentro del rango `visibleWithin`.

#### CU-2: Configurar la app desde el admin
1. Administrador abre `/admin.html`.
2. Carga inicial: la app hace `fetch('data/models.json')` y popula el formulario.
3. Click "+ Agregar modelo" → nueva card. Selecciona un GLB del dropdown, ajusta escala/rotación/rango.
4. Click el radio del placement activo → click en el mapa picker → coords asignadas.
5. (Opcional) Botón "📍" en una ubicación → la app obtiene fix GPS y autollena.
6. Click "⬇ Exportar JSON" → descarga `models.json`.
7. Reemplaza `data/models.json` en el repo y `firebase deploy`.

#### CU-3: Diagnóstico de tracking
1. Usuario abre `cubo.html`.
2. Si el cubo rojo aparece estable en su sitio → el AR-GPS funciona; cualquier problema con `index.html` se atribuye al GLB, al fetch de `data/models.json` o a la lógica de la escena.

---

### 7. Eventos personalizados (contrato interno)

Constantes definidas en `shared/events.js` y expuestas como `window.AppEvents`. El uso de las constantes es obligatorio (RNF-11/RF-25).

| Evento | Constante | Emisor | Receptor | Payload |
|--------|-----------|--------|----------|---------|
| `models-loaded` | `AppEvents.MODELS_LOADED` | `features/ar-scene/load-models.js` | `features/map/map.js` | `{ models: [...] }` (config completa de `data/models.json`) |

---

### 8. Limitaciones conocidas

- **Persistencia vía git.** La fuente de verdad es `data/models.json` versionado. Cambios requieren `firebase deploy`. No hay edición en vivo entre dispositivos.
- **Admin sin autosave.** Si se cierra `admin.html` antes de exportar, los cambios se pierden (decisión deliberada — Opción 1 del workflow). Único antídoto: exportar seguido.
- **Admin sin autenticación.** Cualquiera con la URL `/admin.html` puede usar el panel y exportar JSON, pero no puede deployar sin acceso al repo y a Firebase. La barrera real es operativa, no de la app.
- **Lista de GLBs hardcodeada.** Los GLBs disponibles para asignar en el admin viven en la constante `AVAILABLE_GLBS` de `features/admin/admin.js`. Subir un GLB nuevo a `assets/models/` requiere agregarlo también a esa constante.
- **Modelo grande.** `assets/models/mi_modelo_1.glb` (~19 MB) tensiona el RNF-01 en redes móviles; recomendable comprimir con Draco/Meshopt.
- **CDN comunitario.** AR.js se sirve desde `raw.githack.com`, sin SLA para producción. Plan de self-hosting documentado en `vendor/README.md` (no ejecutado).
- **Precisión de brújula.** Depende de la calibración del magnetómetro; el filtro paso-bajo reduce jitter pero no compensa interferencias magnéticas locales.

---

### 9. Trabajo futuro (fuera del alcance actual)

- **Autosave con localStorage** en el admin (Opción 2 del workflow).
- **Persistencia en backend** (Firestore + Auth) para edición en vivo multi-dispositivo (Opción C del workflow inicial).
- **Auto-deploy** del JSON desde el admin (GitHub API o Cloud Function) para evitar el reemplazo manual + `firebase deploy`.
- **Listado dinámico de GLBs** leyendo el contenido real de `assets/models/` en lugar de la constante hardcodeada.
- **Subida de GLBs por interfaz** con validación de tamaño/formato.
- **Roles y autenticación** (Firebase Auth) para separar admin de usuario.
- **Modo offline** con tiles cacheadas y `.glb` en service worker.
- **Animaciones, sonido espacial e interacciones por proximidad** en el visor.
