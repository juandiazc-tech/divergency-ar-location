// ============================================================
// maps-init.js — Bootstrap del loader oficial de Google Maps
// (Dynamic Library Import). Después de importar este módulo,
// cualquier consumidor puede:
//
//   const { Map } = await google.maps.importLibrary('maps');
//   const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');
//
// La API_KEY y el MAP_ID son públicos por diseño: viajan en el
// bundle al navegador. La defensa real son las restricciones por
// HTTP referrer y "API restrictions = Maps JavaScript API"
// configuradas en Cloud Console — ocultar la key no defiende nada.
// ============================================================

const API_KEY = 'AIzaSyBK-y14PG4r9bIH4KfdCbH4KBnuW5ubVlY';
export const MAP_ID = '272e8f83614be52d6b203761';

// Bootstrap oficial publicado por Google (Apr 2023+).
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
})({ key: API_KEY, v: 'weekly', language: 'es', region: 'CO' });
