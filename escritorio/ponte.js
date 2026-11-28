// Ponte entre o painel (feito originalmente para o claude.ai) e o site.
// O painel pede window.claude.use("db" | "mcp" | "downloads"); aqui cada um é atendido por:
//   db        -> Firestore (Firebase), com as mesmas funções que o painel já usava
//   mcp       -> Apps Script "escritorio-ponte" (Agenda, Drive e planilha da Kariny)
//   downloads -> download normal do navegador
import { auth, db as fs, ehDona, PONTE_URL } from "/assets/kagio-firebase.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Só a dona entra; quem não estiver logado volta para a tela de entrada.
const usuario = new Promise((ok) => {
  const parar = onAuthStateChanged(auth, (u) => {
    if (!u || !ehDona(u)) { location.replace("/escritorio/"); return; }
    parar(); ok(u);
  });
});

document.getElementById("btn-sair")?.addEventListener("click", async () => {
  await signOut(auth); location.replace("/escritorio/");
});

/* ---------------- db (Firestore) ---------------- */
const fotoDoc = (s) => ({ id: s.id, exists: s.exists(), data: () => s.data() });
function erroDb(e) {
  // o painel trata "documento não existe" no update como invalid_argument
  if (e?.code === "not-found") return { code: "invalid_argument", message: e.message };
  return { code: e?.code || "erro", message: e?.message || String(e) };
}
function refDoc(r) {
  return {
    get: async () => fotoDoc(await getDoc(r)),
    set: (d) => setDoc(r, d).catch((e) => { throw erroDb(e); }),
    update: (d) => updateDoc(r, d).catch((e) => { throw erroDb(e); }),
    delete: () => deleteDoc(r).catch((e) => { throw erroDb(e); }),
    onSnapshot: (ok, falha) => onSnapshot(r, (s) => ok(fotoDoc(s)), falha),
  };
}
function refColecao(caminho) {
  const c = collection(fs, caminho);
  return {
    doc: (id) => refDoc(doc(c, id)),
    onSnapshot: (ok, falha) => onSnapshot(c, (q) => ok({ docs: q.docs.map(fotoDoc) }), falha),
  };
}
const dbApi = { collection: refColecao, doc: (caminho) => refDoc(doc(fs, caminho)) };

/* ---------------- mcp (Apps Script) ---------------- */
async function chamar(server, tool, input) {
  if (server === "Notion" || server === "Canva") throw { code: "server_not_connected", message: server + " não é usado no escritório" };
  if (!PONTE_URL) throw { code: "server_not_connected", message: "A ponte com o Google ainda não está configurada" };
  const u = await usuario;
  const token = await u.getIdToken();
  let r;
  try {
    r = await fetch(PONTE_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ token, server, tool, input }) });
  } catch (e) { throw { code: "server_unavailable", message: String(e?.message || e) }; }
  const j = await r.json().catch(() => null);
  if (!j) throw { code: "upstream_error", message: "Resposta inválida da ponte" };
  if (!j.ok) throw { code: j.code || "tool_error", message: j.message || "" };
  return { payload: j.payload };
}
const vigias = [];
const mcpApi = {
  callTool: chamar,
  watchTool(server, tool, input, avisar, opts = {}) {
    let vivo = true;
    const rodar = async () => {
      if (!vivo) return;
      try { avisar({ type: "data", result: await chamar(server, tool, input), cache: { storedAt: Date.now() } }); }
      catch (e) { avisar({ type: "error", error: e }); }
    };
    const v = { server, tool, rodar }; vigias.push(v);
    rodar();
    const t = opts.refetchInterval ? setInterval(rodar, opts.refetchInterval) : null;
    return () => { vivo = false; if (t) clearInterval(t); vigias.splice(vigias.indexOf(v), 1); };
  },
  async invalidate(server, tool) {
    await Promise.all(vigias.filter((v) => v.server === server && (!tool || v.tool === tool)).map((v) => v.rodar()));
  },
};

/* ---------------- downloads ---------------- */
const downloadsApi = {
  async save({ filename, data }) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return { ok: true };
  },
};

// Sem a ponte configurada, o painel mostra Agenda/Drive/planilha como "desligados" em vez de dar erro.
const APIS = { db: dbApi, mcp: PONTE_URL ? mcpApi : null, downloads: downloadsApi };
usuario.then(() => window.__ponteOk((nome) => APIS[nome] || null));
