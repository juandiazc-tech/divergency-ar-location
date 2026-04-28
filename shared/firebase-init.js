// ============================================================
// firebase-init.js — Inicialización de Firebase + helpers de
// acceso al store. Único punto de inicialización del SDK; el
// resto del proyecto importa { loadConfig, saveConfig }.
//
// Base: Firestore (named database `ar-divergencyai-location`)
// Path: models/config  → { version, models: [...] }
// ============================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBMPtIFTW_W1WJC0l59u7vvaHZXF2Mm61I",
  authDomain: "desarrollo-investigaciones.firebaseapp.com",
  projectId: "desarrollo-investigaciones",
  storageBucket: "desarrollo-investigaciones.firebasestorage.app",
  messagingSenderId: "293865702055",
  appId: "1:293865702055:web:2835dfd3290bad52acd182",
  measurementId: "G-7VK5F25J7W"
};

const app = initializeApp(firebaseConfig);

// Named database — sin el segundo arg apuntaría a `(default)`, que está vacía.
const db = getFirestore(app, "ar-divergencyai-location");

const CONFIG_REF = doc(db, "models", "config");

export async function loadConfig() {
  const snap = await getDoc(CONFIG_REF);
  return snap.exists() ? snap.data() : null;
}

export async function saveConfig(data) {
  await setDoc(CONFIG_REF, data);
}
