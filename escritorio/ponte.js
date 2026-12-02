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

/* ---------------- área da cliente ----------------
   Para cada cliente com e-mail, o escritório mantém um RESUMO em portal/{e-mail}.
   É só isso que a cliente consegue ler: nome, fase, próxima reunião, combinados e as pastas.
   Valores, anotações, financeiro e comercial nunca vão para lá. */
const NOME_FASE = { onboarding: "Começando", fase1: "Fase 1 · Construção", fase2: "Fase 2 · Implementação", fase3: "Fase 3 · Acompanhamento", pausado: "Em pausa", concluido: "Ciclo concluído" };
const TOTAL_FASE = { fase1: 6, fase2: 4 };
const SEM_ACESSO = ["desistente", "encerrado"];
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// reuniões já feitas no total, somando as fases (Fase 1 tem 6, Fase 2 tem 4)
function reunioesFeitas(c) {
  const r = (c.reuniao || 1) - 1;
  return c.etapa === "fase1" ? r : c.etapa === "fase2" ? 6 + r : c.etapa === "fase3" ? 10 + r : ["pausado", "concluido"].includes(c.etapa) ? null : 0;
}
let CFG = {};
const linkOk = (u) => /^https:\/\//.test(String(u || "")) ? String(u) : "";
// Último plano de ação, para a cliente ver e marcar o que já fez na Área da cliente
function ultimoPlano(c) {
  const pl = Array.isArray(c.planos) ? c.planos : [];
  const p = pl[pl.length - 1];
  if (!p) return null;
  return { n: p.n || pl.length, tema: p.tema || "", data: p.data || "", itens: (p.itens || []).filter((i) => String(i.t || "").trim()).map((i) => ({ t: String(i.t).trim(), ok: !!i.ok })) };
}
function resumoDaCliente(c) {
  const prox = c.proxReuniao?.quando && c.proxReuniao.quando >= hoje() ? { quando: c.proxReuniao.quando, hora: c.proxReuniao.hora || "", link: c.proxReuniao.link || "" } : null;
  const sub = c.drive?.sub || {};
  return {
    ativo: !SEM_ACESSO.includes(c.etapa),
    nome: String(c.nome || "").trim(),
    etapa: c.etapa || "onboarding",
    fase: NOME_FASE[c.etapa] || "",
    reuniao: ["fase1", "fase2", "fase3"].includes(c.etapa) ? (c.reuniao || 1) : null,
    total: TOTAL_FASE[c.etapa] || null,
    prox,
    jornada: { inicio: c.inicio || "", feitas: reunioesFeitas(c) },
    pastas: { planos: sub.planos || "", planilhas: sub.planilhas || "", documentos: sub.documentos || "", contrato: sub.contrato || "" },
    sistema: { web: linkOk(c.links?.painel) || linkOk(CFG.linkSistemaWeb), android: linkOk(CFG.linkSistemaAndroid), ios: linkOk(CFG.linkSistemaIOS) },
    cid: c._id || "",
    plano: ultimoPlano(c),
    planos: (Array.isArray(c.planos) ? c.planos : []).map((p, k) => ({ n: p.n || k + 1, tema: p.tema || "", data: p.data || "", itens: (p.itens || []).filter((i) => String(i.t || "").trim()).map((i) => ({ t: String(i.t).trim(), ok: !!i.ok })) })).filter((p) => p.itens.length),
    avaliacao: c.avaliacaoPedida ? { fase: c.avaliacaoPedida, nomeFase: NOME_FASE[c.avaliacaoPedida] || "", feita: !!(c.avaliacoes && c.avaliacoes[c.avaliacaoPedida]) } : null,
  };
}
const ultimoResumo = new Map();
let ultimosClientes = [];
function sincronizarPortal() {
    ultimosClientes.forEach(async (d) => {
      const c = d.data();
      const email = String(c.email || "").trim().toLowerCase();
      if (!/^[^\s@\/]+@[^\s@\/]+\.[^\s@\/]+$/.test(email)) return;
      const r = resumoDaCliente({ ...c, _id: d.id });
      const j = JSON.stringify(r);
      if (ultimoResumo.get(email) === j) return;
      try {
        const ref = doc(fs, "portal", email);
        const atual = await getDoc(ref);
        const { atualizadoEm, ...semData } = atual.exists() ? atual.data() : {};
        if (atual.exists() && JSON.stringify(semData) === j) { ultimoResumo.set(email, j); return; }
        await setDoc(ref, { ...r, atualizadoEm: new Date().toISOString() });
        ultimoResumo.set(email, j);
      } catch (e) { console.error("portal", email, e); }
    });
}
usuario.then(() => {
  onSnapshot(doc(fs, "config", "geral"), (s) => { CFG = s.exists() ? s.data() : {}; sincronizarPortal(); }, (e) => console.error("portal cfg", e));
  onSnapshot(collection(fs, "clientes"), (q) => { ultimosClientes = q.docs; sincronizarPortal(); }, (e) => console.error("portal", e));
});

// Sem a ponte configurada, o painel mostra Agenda/Drive/planilha como "desligados" em vez de dar erro.
const APIS = { db: dbApi, mcp: PONTE_URL ? mcpApi : null, downloads: downloadsApi };
usuario.then(() => window.__ponteOk((nome) => APIS[nome] || null));
