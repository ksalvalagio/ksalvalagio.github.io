// Conexão do site com o Firebase (projeto kagio-escritorio).
// Esta configuração é pública por natureza: só identifica o projeto.
// Quem protege os dados são as regras do Firestore (arquivo firestore.rules, colado no console).
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { initializeFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBDFuuqFqdQJewTQUYEVzExttyz3PnVKl4",
  authDomain: "kagio-escritorio.firebaseapp.com",
  projectId: "kagio-escritorio",
  storageBucket: "kagio-escritorio.firebasestorage.app",
  messagingSenderId: "201000196428",
  appId: "1:201000196428:web:070a26696fcde4222d17e9"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// ignoreUndefinedProperties: campos vazios (undefined) são ignorados em vez de dar erro.
export const db = initializeFirestore(app, { ignoreUndefinedProperties: true });

// Endereço da ponte com Agenda, Drive e planilha (Apps Script "escritorio-ponte").
// Fica vazio até a Kariny implantar o script; aí o escritório passa a usar.
export const PONTE_URL = "https://script.google.com/macros/s/AKfycbw53H0RwvyIkvNzI2Qmc89lXoprQXxa1yamjY3Yq17LUxy6G2nX573_TuPv1VR4xjmt/exec";

// Quem é dona do escritório (vê e mexe em tudo). Precisa bater com a lista em firestore.rules.
export const DONAS = ["contato@kagiocont.com.br"];
export const ehDona = (u) => !!u && u.emailVerified && DONAS.includes(String(u.email || "").toLowerCase());
