// ========== Gestos: 1 dedo = rotar Y, 2 dedos = pellizco para escalar ==========
(function () {
  const ROT_SENSITIVITY = 0.5;   // grados por pixel
  const MIN_SCALE = 0.05;
  const MAX_SCALE = 100;

  let startX = null, startRotY = 0;
  let pinchStartDist = null;
  const pinchBaseScales = new Map();   // modelo -> escala al empezar el pinch

  const getModels = () => document.querySelectorAll('[gltf-model]');

  function applyRotation(deg) {
    const y = ((deg % 360) + 360) % 360;
    getModels().forEach(m => m.setAttribute('rotation', `0 ${y} 0`));
  }

  function currentY() {
    const r = getModels()[0]?.getAttribute('rotation');
    return r && typeof r === 'object' ? (r.y || 0) : 0;
  }

  // Captura la escala actual de cada modelo para usarla como base del pinch.
  // Así se preservan las proporciones entre modelos (ej. #4 mantiene su 10x respecto a los otros).
  function capturePinchBase() {
    pinchBaseScales.clear();
    getModels().forEach(m => {
      const s = m.getAttribute('scale');
      const v = s && typeof s === 'object' ? (s.x || 1) : 1;
      pinchBaseScales.set(m, v);
    });
  }

  function applyPinchRatio(ratio) {
    getModels().forEach(m => {
      const base = pinchBaseScales.get(m) || 1;
      const s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, base * ratio));
      m.setAttribute('scale', `${s} ${s} ${s}`);
    });
  }

  const touchDist = (a, b) =>
    Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  // No rotar/escalar si el toque empezó sobre UI (mapa, panel, botones).
  // Inofensivo en páginas sin estos elementos.
  const UI_SELECTOR = '#minimap, #coords-panel, #place-btn, #place-status, #edit-btn';
  const onUI = (e) => {
    const t = e.target;
    return t && t.closest && t.closest(UI_SELECTOR);
  };

  // --- Touch ---
  document.body.addEventListener('touchstart', (e) => {
    if (onUI(e)) return;
    if (e.touches.length === 2) {
      pinchStartDist = touchDist(e.touches[0], e.touches[1]);
      capturePinchBase();
      startX = null;   // cancela rotación mientras haya 2 dedos
    } else if (e.touches.length === 1) {
      startX = e.touches[0].clientX;
      startRotY = currentY();
    }
  }, { passive: true });

  document.body.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinchStartDist !== null) {
      e.preventDefault();   // evita el pinch-zoom del navegador
      const d = touchDist(e.touches[0], e.touches[1]);
      applyPinchRatio(d / pinchStartDist);
    } else if (e.touches.length === 1 && startX !== null) {
      const dx = e.touches[0].clientX - startX;
      applyRotation(startRotY + dx * ROT_SENSITIVITY);
    }
  }, { passive: false });

  document.body.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) pinchStartDist = null;
    if (e.touches.length === 0) {
      startX = null;
    } else if (e.touches.length === 1) {
      // Queda un dedo: reinicia rotación desde su posición (sin saltos).
      startX = e.touches[0].clientX;
      startRotY = currentY();
    }
  });
  document.body.addEventListener('touchcancel', () => {
    startX = null; pinchStartDist = null;
  });

  // --- Desktop: mouse rota, rueda escala ---
  let mouseDown = false;
  document.body.addEventListener('mousedown', (e) => {
    if (onUI(e)) return;
    mouseDown = true; startX = e.clientX; startRotY = currentY();
  });
  document.body.addEventListener('mousemove', (e) => {
    if (!mouseDown || startX === null) return;
    applyRotation(startRotY + (e.clientX - startX) * ROT_SENSITIVITY);
  });
  document.body.addEventListener('mouseup', () => {
    mouseDown = false; startX = null;
  });
  document.body.addEventListener('wheel', (e) => {
    if (onUI(e)) return;
    e.preventDefault();
    capturePinchBase();
    applyPinchRatio(1 + (-e.deltaY * 0.002));
  }, { passive: false });
})();
