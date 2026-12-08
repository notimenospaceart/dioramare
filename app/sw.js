/* Dioramare · lettore dell’edizione */
const BUILD = "664578e5af-2";
const BLOBS = "dioramare-blob";
const SCOPE = self.registration.scope;
const BASE = new URL("../d/", SCOPE).href;
const GATE = new URL("../", SCOPE).href;
let mem = null;

function db() { return new Promise((res, rej) => { const r = indexedDB.open("dioramare-kp", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbGet(k) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction("s").objectStore("s").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function idbPut(k, v) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction("s", "readwrite"); t.objectStore("s").put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }
async function idbClear() { const d = await db(); return new Promise((res, rej) => { const t = d.transaction("s", "readwrite"); t.objectStore("s").clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }

/* nel database c'è solo la chiave in byte (raw) e l'indice; la CryptoKey si ricrea qui, in memoria (Safari non rilegge una CryptoKey salvata) */
async function state() {
  if (mem) return mem;
  let st = null;
  try { st = (await idbGet("st")) || null; } catch (_) { st = null; }
  if (!st || !st.raw || !st.man) { mem = null; return null; }
  try { mem = { raw: st.raw, man: st.man, key: await crypto.subtle.importKey("raw", st.raw, "AES-GCM", false, ["decrypt"]) }; } catch (_) { mem = null; }
  return mem;
}
async function wipe() { mem = null; try { await idbClear(); } catch (_) {} try { await caches.delete(BLOBS); } catch (_) {} }

const enc = new TextEncoder();
async function open(key, buf, aad) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.subarray(0, 12), additionalData: enc.encode(aad) }, key, buf.subarray(12)));
}
async function gunzip(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()); }

async function blob(id) {
  const c = await caches.open(BLOBS), url = BASE + id + ".bin";
  let r = await c.match(url);
  if (!r) {
    r = await fetch(url, { cache: "no-cache" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("rete");
    await c.put(url, r.clone());
  }
  return new Uint8Array(await r.arrayBuffer());
}

/* nuova versione dell’edizione pubblicata: riscarica l’indice con la chiave già salvata */
async function refresh() {
  const st = await state(); if (!st) return false;
  let r; try { r = await fetch(BASE + "m.bin", { cache: "no-store" }); } catch (_) { return null; }
  if (!r.ok) return null;
  const b = new Uint8Array(await r.arrayBuffer());
  try {
    const man = JSON.parse(new TextDecoder().decode(await open(st.key, b.subarray(24), "m")));
    if (st.man && st.man.b === man.b) return true;
    mem = { raw: st.raw, man, key: st.key }; await idbPut("st", { raw: st.raw, man });
    const c = await caches.open(BLOBS), keep = new Set(Object.values(man.f).map((x) => BASE + x.i + ".bin"));
    for (const q of await c.keys()) if (!keep.has(q.url)) await c.delete(q);
    return true;
  } catch (_) { await wipe(); return false; }
}

function out(ent, plain) { return new Response(plain, { headers: { "Content-Type": ent.t, "Cache-Control": "no-store" } }); }
function toGate(req) { return req.mode === "navigate" ? Response.redirect(GATE + "?k=1", 302) : new Response("", { status: 401 }); }

/* a ogni apertura controlla (al massimo 3 secondi) se è uscita una nuova edizione o se la chiave è cambiata */
async function check() {
  const r = await Promise.race([refresh(), new Promise((res) => setTimeout(() => res(null), 3000))]);
  return r !== false;
}

async function serve(req, rel) {
  let st = await state();
  if (!st) return toGate(req);
  if (req.mode === "navigate" && !(await check())) return toGate(req);
  st = await state(); if (!st) return toGate(req);
  let ent = st.man.f[rel];
  if (!ent) { const ok = await refresh(); if (ok === false) return toGate(req); st = mem; ent = st && st.man.f[rel]; if (!ent) return new Response("Non trovato", { status: 404 }); }
  try {
    let b = await blob(ent.i);
    if (!b) { const ok = await refresh(); if (ok === false) return toGate(req); ent = mem && mem.man.f[rel]; if (!ent) return new Response("Non trovato", { status: 404 }); b = await blob(ent.i); if (!b) return new Response("Non trovato", { status: 404 }); }
    let p = await open(mem.key, b, ent.i);
    if (ent.z) p = await gunzip(p);
    return out(ent, p);
  } catch (e) {
    return new Response("Questa pagina non è ancora salvata su questo dispositivo: serve la connessione.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

self.addEventListener("install", (e) => { e.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", (e) => {
  const req = e.request; if (req.method !== "GET") return;
  const u = new URL(req.url); if (u.origin !== location.origin || !u.href.startsWith(SCOPE)) return;
  let rel = u.pathname.slice(new URL(SCOPE).pathname.length);
  try { rel = decodeURIComponent(rel); } catch (_) {}
  if (rel === "sw.js") return;
  if (rel === "") rel = "index.html";
  e.respondWith(serve(req, rel));
});

/* «Salva tutto il libro su questo dispositivo» */
self.addEventListener("message", (e) => {
  if (!e.data || e.data.tipo !== "tutto") return;
  e.waitUntil((async () => {
    const st = await state(); let n = 0;
    if (st) {
      const ids = Object.values(st.man.f).map((x) => x.i), c = await caches.open(BLOBS);
      let k = 0;
      const lavora = async () => { while (k < ids.length) { const id = ids[k++]; try { if (!(await c.match(BASE + id + ".bin"))) await blob(id); n++; } catch (_) {} } };
      await Promise.all([lavora(), lavora(), lavora(), lavora(), lavora(), lavora()]);
    }
    (await self.clients.matchAll()).forEach((x) => x.postMessage({ tipo: "fatto", n }));
  })());
});
