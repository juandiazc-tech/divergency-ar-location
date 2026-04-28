# vendor/

Carpeta destinada a alojar las librerías de terceros **self-hosted**, en lugar de cargarlas desde CDNs externas.

## Por qué self-hostear

Hoy `index.html`, `admin.html` y `cubo.html` cargan A-Frame y AR.js desde:

- `https://aframe.io/releases/1.6.0/aframe.min.js`
- `https://raw.githack.com/AR-js-org/AR.js/3.4.7/...`

`raw.githack.com` **no tiene SLA de producción** (advertencia explícita en `CLAUDE.md`). Si esa URL falla, la app deja de cargar AR.

> **Google Maps no aplica** a este plan: el SDK requiere su loader oficial (`shared/maps-init.js`), que descarga el script principal desde `maps.googleapis.com` con la API key + restricciones por HTTP referrer. No se puede ni se debe self-hostear — Google lo bloquea por términos de servicio.
>
> **Firebase tampoco aplica**: `shared/firebase-init.js` importa `firebase-app` y `firebase-firestore` directamente desde el CDN gstatic, que sí tiene SLA de producción de Google.

## Plan de migración (no ejecutado)

Cuando se aplique, descargar y colocar acá:

```
vendor/
├─ aframe/
│  └─ aframe-1.6.0.min.js
└─ ar.js/
   ├─ ar-threex-location-only.js
   └─ aframe-ar.js
```

Comandos sugeridos (PowerShell):

```powershell
mkdir vendor/aframe, vendor/ar.js
Invoke-WebRequest https://aframe.io/releases/1.6.0/aframe.min.js -OutFile vendor/aframe/aframe-1.6.0.min.js
Invoke-WebRequest https://raw.githubusercontent.com/AR-js-org/AR.js/3.4.7/three.js/build/ar-threex-location-only.js -OutFile vendor/ar.js/ar-threex-location-only.js
Invoke-WebRequest https://raw.githubusercontent.com/AR-js-org/AR.js/3.4.7/aframe/build/aframe-ar.js -OutFile vendor/ar.js/aframe-ar.js
```

Después actualizar las HTML para apuntar a los paths locales:

```html
<script src="vendor/aframe/aframe-1.6.0.min.js"></script>
<script src="vendor/ar.js/ar-threex-location-only.js"></script>
<script src="vendor/ar.js/aframe-ar.js"></script>
```

## Costos

- **+~1.3 MB** al repo (A-Frame ~1MB + AR.js ~300KB).
- Versiones bloqueadas — deja de actualizarse automáticamente, pero esa es la idea (estabilidad sobre frescura).
- Hay que actualizar manualmente cuando salga un fix relevante.

## Headers de caché

Las dependencias self-hosted se beneficiarían de un `Cache-Control: public, max-age=31536000, immutable` en `firebase.json`, ya que sus URLs incluyen versión. Hoy `firebase.json` aplica `no-cache` a todo `**/*.@(html|js|css)`. Considerar excepción para `vendor/**`.
