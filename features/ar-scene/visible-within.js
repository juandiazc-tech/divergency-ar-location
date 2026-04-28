// ============================================================
// visible-within.js — Componente A-Frame que oculta una entidad
// con gps-new-entity-place cuando el usuario está a más de N
// metros. Reutilizable: aplicar a cualquier <a-entity> con
// visible-within="distance: <metros>".
// ============================================================

(function () {
  'use strict';

  if (typeof AFRAME === 'undefined') {
    console.warn('visible-within: AFRAME no disponible');
    return;
  }

  function haversine(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (d) => d * Math.PI / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  AFRAME.registerComponent('visible-within', {
    schema: {
      distance: { type: 'number', default: 5 }
    },

    init() {
      this.lastUserPos = null;
      this.onCameraUpdate = this.onCameraUpdate.bind(this);
      this.onComponentChanged = this.onComponentChanged.bind(this);

      // Oculto hasta el primer fix de GPS — evita ver el modelo lejano
      // por una fracción de segundo al cargar la escena.
      this.el.object3D.visible = false;

      this._attachCamera();
      this.el.addEventListener('componentchanged', this.onComponentChanged);
    },

    // gps-new-camera puede no estar listo en el primer init() si el
    // componente carga antes que <a-scene> termine de parsear; reintentamos.
    _attachCamera() {
      const cam = document.querySelector('[gps-new-camera]');
      if (cam) {
        this.camera = cam;
        cam.addEventListener('gps-camera-update-position', this.onCameraUpdate);
      } else {
        this._retryTimer = setTimeout(() => this._attachCamera(), 500);
      }
    },

    onCameraUpdate(e) {
      this.lastUserPos = e.detail.position;
      this.evaluate();
    },

    // Si cambia gps-new-entity-place (botón "Colocar aquí" o edición
    // desde el mapa) re-evaluamos sin esperar al próximo fix de GPS.
    onComponentChanged(e) {
      if (e.detail.name === 'gps-new-entity-place') this.evaluate();
    },

    update() {
      this.evaluate();
    },

    evaluate() {
      if (!this.lastUserPos) return;
      const place = this.el.getAttribute('gps-new-entity-place');
      if (!place || place.latitude == null || place.longitude == null) return;

      const d = haversine(
        this.lastUserPos.latitude, this.lastUserPos.longitude,
        place.latitude, place.longitude
      );
      this.el.object3D.visible = d <= this.data.distance;
    },

    remove() {
      if (this._retryTimer) clearTimeout(this._retryTimer);
      if (this.camera) {
        this.camera.removeEventListener('gps-camera-update-position', this.onCameraUpdate);
      }
      this.el.removeEventListener('componentchanged', this.onComponentChanged);
    }
  });
})();
