# CLAUDE.md — gps-divergency-ar

Instrucciones que Claude debe seguir al trabajar en este proyecto.

---

## Sobre el proyecto

App WebAR geolocalizada (A-Frame 1.6 + AR.js 3.4 *location-only* + Google Maps JS API). Hosting: Firebase, sitio `gps-divergency-ar`. Persistencia de config: Cloud Firestore (named DB `ar-divergencyai-location`, colección `models`, doc `config`). Sin auth, sin build step.

### Estructura de carpetas

```
ar-1/
├─ index.html, admin.html, cubo.html   ← entry points (raíz, URLs estables)
├─ features/
│  ├─ admin/       admin.js, admin.css
│  ├─ ar-scene/    visible-within.js, gestures.js, load-models.js
│  ├─ map/         map.js, map.css
│  └─ navigation/  navigation.css   (sin JS aún; HUD pasivo, incluye selector de destino)
├─ shared/
│  ├─ tokens.css, base.css, events.js
│  ├─ firebase-init.js   ← initializeApp + loadConfig/saveConfig
│  └─ maps-init.js       ← bootstrap del loader de Google Maps + MAP_ID
├─ assets/
│  ├─ logos/       (PNG de marca)
│  └─ models/      (GLBs)
├─ docs/           bitácoras (maps-migration.md, etc.)
├─ vendor/         README.md (plan self-hosting de A-Frame/AR.js; libs siguen en CDN)
└─ firebase.json   (public: ".")
```

### Archivos clave

- `index.html` — visor AR. Lee la config desde Firestore (`models/config`) y renderiza entidades dinámicamente. Sin botones de edición runtime: la fuente de verdad de modelos/coords es `admin.html`. UI: panel superior con coords + `<select id="target-select">` (auto/manual) + HUD de navegación (flecha, instrucción, distancia, ETA); minimapa abajo a la derecha con botones `#toggle-satellite` (SAT/MAP) y `#toggle-map` (⤢/⤡).
- `admin.html` — panel de admin. Form con cards por modelo + sub-form por placement, mapa picker (Google Maps + `AdvancedMarkerElement`, click para asignar lat/lng al placement activo), botones "↻ Recargar" (descarta cambios y vuelve a Firestore) y "💾 Guardar" (persiste). Toast notification con resumen + mensajes de error humanos.
- `cubo.html` — sanity check sin GLB (cubo rojo anclado a un punto fijo, no usa Firestore ni Google Maps).
- `shared/firebase-init.js` — **único punto de inicialización del SDK de Firebase**. Importa `firebase-app` y `firebase-firestore` desde el CDN gstatic, expone `loadConfig()` y `saveConfig(data)`. Schema del doc `models/config` (Opción C, agrupado por modelo):
  ```json
  { "version": 1, "models": [
      { "id", "name", "glb", "scale", "rotation", "visibleWithin",
        "placements": [{ "id", "label", "lat", "lng" }] }
  ] }
  ```
- `shared/maps-init.js` — **único punto de inicialización del SDK de Google Maps** (espejo de `firebase-init.js`). Bootstrap de la "Dynamic Library Import" + exporta `MAP_ID`. La `API_KEY` y el `MAP_ID` son públicos por diseño (van en el bundle); la defensa real son las restricciones por HTTP referrer + API restrictions ("Maps JavaScript API" + "Directions API") en Cloud Console. Una vez importado, los consumidores pueden hacer `await google.maps.importLibrary('maps' | 'marker' | 'routes')`.
- `features/admin/admin.js` — **ES module**. Editor in-memory (sin localStorage); fuente de verdad en Firestore. Botón "💾 Guardar" llama `saveConfig(state)`, "↻ Recargar" relee con confirmación. Picker = `google.maps.Map` con `gestureHandling: 'greedy'` y `clickableIcons: false`; pins son `AdvancedMarkerElement` con SVG inline (cian para el activo, azul para los demás). Toast en éxito y error, con `humanizeFirestoreError()` para traducir códigos del SDK.
- `features/admin/admin.css` — estilos del panel + bloque `#toast-container` y `.toast.*`.
- `features/ar-scene/load-models.js` — **ES module**. `loadConfig()` desde Firestore al cargar y crea `<a-entity>` por cada placement. Despacha `AppEvents.MODELS_LOADED` cuando termina. Si Firestore devuelve `null` (doc inexistente), arranca con escena vacía y log warning.
- `features/ar-scene/gestures.js` — rotación / pinch-to-scale (IIFE).
- `features/ar-scene/visible-within.js` — componente A-Frame `visible-within="distance: N"` que oculta entidades fuera de rango (IIFE).
- `features/map/map.js` — **ES module** (necesita `import { MAP_ID }` y top-level `await google.maps.importLibrary(...)`). Minimapa Google Maps + GPS tracking + brújula HUD + **routing peatonal real** (Directions API, modo WALKING). Pinta un `AdvancedMarkerElement` por placement. La navegación sigue al destino seleccionado en `<select id="target-select">` — modo `auto` = más cercano al usuario; modo `manual` = placement fijado por nombre. Identidad estable: `modelId::placementId::lat,lng`. Mantiene su propio `google.maps.Polyline` que se trunca dinámicamente desde la proyección del usuario sobre la ruta cacheada — la línea "se consume" al caminar sin requests extra. Pide ruta nueva sólo cuando cambia destino o desviación > 30 m (throttle 20 s). Si Directions falla, fallback a línea recta haversine punteada. ETA derivado del `duration` original escalado por la fracción restante. Botón SAT alterna `roadmap` ↔ `hybrid`. **Race condition crítica:** el listener de `MODELS_LOADED` y el `watchPosition` se registran *antes* del await del SDK; lo que llegue temprano se buffea y se renderiza al final del bootstrap.
- `features/map/map.css` — estilos del minimapa, pin de modelo y flecha de usuario, estados `.expanded`, botón satélite. (Sin `.brand-path`/`.brand-accuracy` — el polyline y el círculo se estilan vía opciones del constructor de Google Maps, no por clase CSS.)
- `features/navigation/navigation.css` — panel superior: coords del usuario + selector de destino + coords del destino + flecha/instrucción/distancia/ETA.
- `shared/tokens.css` — variables de marca (paleta, tipografía, gradientes). Paths a logos son relativos: `../assets/logos/`.
- `shared/base.css` — estilos page-agnostic: `body` + ocultadores de UI de A-Frame/AR.js. Cargar después de `tokens.css`.
- `shared/events.js` — contrato de CustomEvents (`window.AppEvents`). Cargar antes de los consumidores.
- `docs/maps-migration.md` — bitácora de la migración Leaflet → Google Maps (decisiones, gotchas, estado por fase).
- `vendor/` — destino para self-hosting de A-Frame y AR.js (ver `vendor/README.md`). Google Maps no se self-hostea (requiere su loader oficial). Hoy A-Frame/AR.js se cargan desde CDN.

### Contrato interno (CustomEvents)

Constantes en `shared/events.js` (`window.AppEvents.MODELS_LOADED`). Usar la constante, no el string literal.

| Evento | Constante | Emisor | Receptor | Payload |
|--------|-----------|--------|----------|---------|
| `models-loaded` | `AppEvents.MODELS_LOADED` | `features/ar-scene/load-models.js` | `features/map/map.js` | `{ models: [...] }` (config completa) |

Flujo de datos: Firestore (`models/config`) → `load-models.js` (`loadConfig()` + crea entidades AR) → dispatch `MODELS_LOADED` → `map.js` aplana los placements y los pinta como pins. Una sola fuente de verdad por sesión.

### Notas operativas

- `assets/models/mi_modelo_1.glb` pesa **~19 MB**. Antes de añadir nuevos GLBs o subir cambios, considerar la skill `glb-optimization` (Draco/Meshopt/WebP).
- **Workflow de edición de modelos:** abrir `/admin.html` → editar → "💾 Guardar". Persiste directo en Firestore; `index.html` lo lee al cargar. No hay edición runtime desde `index.html`. Sin redeploy salvo cambios de código/assets.
- **Lista de GLBs disponibles:** hardcodeada en `features/admin/admin.js` (constante `AVAILABLE_GLBS`). Si agregás un GLB nuevo a `assets/models/`, agregá su path a esa constante para que aparezca en el dropdown del admin.
- **Firebase config:** `shared/firebase-init.js` apunta al proyecto `desarrollo-investigaciones`, named DB `ar-divergencyai-location`. `apiKey` web es público por diseño (no es un secreto), pero las **rules de Firestore** son la única defensa real — actualmente abiertas (`allow read, write: if true` en `models/{doc}`). Antes de cualquier `firebase deploy` real, cerrarlas con auth.
- **Google Maps config:** `shared/maps-init.js` hardcodea `API_KEY` y `MAP_ID`. La defensa real son las restricciones por **HTTP referrer** (whitelistear `gps-divergency-ar.web.app`, `localhost`, túneles que uses) + **API restrictions** = "Maps JavaScript API" + "Directions API" en Cloud Console. Habilitar **budget alert** en Cloud Billing antes de tráfico real (pendiente — ver `docs/maps-migration.md`).
- **Servir local:** `type="module"` en `admin.js`, `load-models.js` y `map.js` requiere HTTP (no `file://`). Usar `python -m http.server` o `npx serve` para probar.
- AR.js carga desde `raw.githack.com` — sin SLA. Para producción, mover a `vendor/` (ver `vendor/README.md` para el plan).
- HTTPS obligatorio para cámara, GPS de alta precisión y `DeviceOrientation`. Usar túneles (`localtunnel`/`ngrok`) o `firebase deploy` para probar en móvil. **Nota:** los túneles deben estar whitelisteados en las restricciones HTTP referrer de la API key de Google Maps, o el SDK rechazará el load.

---

## Identidad visual — Divergency AI

Toda UI de este proyecto sigue el manual de marca de Divergency AI. **No improvisar**: las decisiones cromáticas, tipográficas y de gradientes están fijadas.

### Regla fundamental

1. **Nunca hardcodear hex** (`#1d19ab`, `#02f3fe`, etc.). Siempre `var(--brand-…)`.
2. **Nunca usar fuentes** distintas a Poppins (display) y Montserrat (body).
3. En cualquier `<style>` nuevo o archivo CSS nuevo, importar `shared/tokens.css`. El path varía según ubicación del archivo:

```css
/* Desde un CSS dentro de shared/ o features/ */
@import url('../shared/tokens.css');
```

```html
<!-- Desde un HTML en raíz -->
<link rel="stylesheet" href="shared/tokens.css">
```

4. Si necesitas un color o tamaño nuevo, **añádelo a `shared/tokens.css`** primero y úsalo desde ahí. No inline.

### Paleta autorizada

| Variable | Hex | Uso recomendado |
|----------|-----|-----------------|
| `--brand-azul-medianoche` | `#03052c` | Fondos base (preferido para layouts oscuros) |
| `--brand-azul-marino` | `#010d73` | Superficies, paneles, cards |
| `--brand-azul-real` | `#1d19ab` | Acento principal, CTA, links |
| `--brand-cian` | `#02f3fe` | Acento brillante, highlights, estados activos |
| `--brand-gris-900/500/300` | — | Solo en escala monocroma o texto secundario sobre fondo claro |
| `--brand-blanco` | `#ffffff` | Texto principal sobre fondos oscuros |

**Identidad visual base = oscura.** El proyecto debe leerse principalmente sobre `--brand-azul-medianoche` o `--brand-azul-marino`, con texto blanco/`gris-300` y acentos en `--brand-cian` o `--brand-azul-real`.

### Jerarquía tipográfica

| Elemento | Fuente | Peso |
|----------|--------|------|
| Títulos principales, logo, CTA grandes | `var(--font-display)` (Poppins) | 700 |
| Subtítulos, párrafos, UI menor | `var(--font-body)` (Montserrat) | 400 |
| Énfasis dentro de párrafo | `var(--font-body)` | 500 |

No mezclar más de **dos fuentes** en una pieza. No usar Poppins para texto largo (es display, no body).

Cargar las fuentes desde Google Fonts (o equivalente) en cada HTML que las necesite:

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@700&family=Montserrat:wght@400;500&display=swap" rel="stylesheet">
```

### Gradientes

- Solo `var(--brand-grad-tech)` (135°, recorre toda la paleta) y `var(--brand-grad-deep)` (180°, profundidad).
- **Nunca detrás de texto largo** — solo en hero, fondos completos o secciones decorativas.
- No combinar con colores fuera de la paleta.

### Tono de marca

- Tagline: **"Rompe el patrón, crea el futuro"**.
- Valores que la marca quiere transmitir: **Confianza, Innovación, Impacto**.
- Copy: directo, vanguardista, sin adornos. Evitar tono casual/coloquial en superficies de marca (sí permitido en mensajes de debug o estados internos).

### Prohibiciones explícitas (del manual)

- No distorsionar, rotar ni deformar el logo.
- No usar el logo sobre fondos sin contraste suficiente (ej. azul real sobre azul medianoche).
- No usar colores fuera de la paleta para representar la marca.
- No aplicar gradientes detrás de texto largo.
- No reemplazar Poppins/Montserrat por fuentes alternativas sin pedir confirmación.

---

## Estilo de código

- Nombres de archivos en **kebab-case**.
- HTML/CSS/JS estáticos — sin build step ni framework. Mantener así salvo decisión explícita del usuario.
- Organización por dominio: lógica reutilizable bajo `features/<dominio>/`, código compartido bajo `shared/`. HTMLs en raíz.
- IIFEs para scripts independientes (ver `features/ar-scene/gestures.js`, `features/ar-scene/visible-within.js`). Excepción: archivos que importan desde `shared/firebase-init.js` o `shared/maps-init.js` deben ser **ES modules** (`<script type="module">` en el HTML), porque ambos SDKs usan `import` y `map.js` además necesita top-level `await google.maps.importLibrary(...)`. Hoy son `features/admin/admin.js`, `features/ar-scene/load-models.js` y `features/map/map.js`.
- `CustomEvent`s para comunicación entre módulos, no globals. Usar las constantes de `shared/events.js`, no strings literales.
- Antes de hardcodear un color, fuente, gradiente o peso tipográfico: **revisar si ya existe en `shared/tokens.css`**. Si falta, agregarlo allí.
- Los comentarios en código sólo cuando el *por qué* no es evidente (workarounds, invariantes, restricciones del navegador).

---

## Skills relacionadas (globales en `~/.claude/skills/`)

- `glb-optimization` — pipeline para reducir GLBs antes de añadirlos al repo.
- `webar-development` — patrones A-Frame + AR.js, permisos iOS, brújula, GPS.
- `ar-deploy` — Firebase Hosting, headers de caché, túneles HTTPS para móvil.
- `webxr-debugging` — diagnóstico de fallos en cámara/orientación/GPS.

---

## Workflow

- Antes de proponer `git commit` o `git push` con cambios que toquen lógica de permisos, GPS, validación de inputs o despliegue, sugerir `/security-review` (regla heredada del CLAUDE.md global).
- Antes de modificar archivos del proyecto, confirmar con el usuario.
- No ejecutar `git add`/`git commit`/`firebase deploy` sin aprobación explícita.
- Para cambios visuales: validar contra la paleta de `shared/tokens.css` y este documento antes de editar.
