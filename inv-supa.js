/* Inventaire des gîtes — pont vers Supabase.
   Remplace le « runtime » des artifacts Claude (claude.use('db'|'user'|'assets'|'downloads'))
   par Supabase : base « gites », table inv_docs (col, id, data), photos dans le bucket privé « inventaire ».
   L'analyse IA (sample) n'existe pas ici : elle se lance depuis Claude. */
(function () {
  'use strict';
  const URL_SB = 'https://pnqhxoemzprhcnomlkyk.supabase.co';
  const KEY = 'sb_publishable_OgJ0Cc5pWE_AlCvr6aeJ8Q_BfCWrJkT';
  const BUCKET = 'inventaire';
  const sb = supabase.createClient(URL_SB, KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'inv-gites-auth' } });

  const err = (code, msg) => Object.assign(new Error(msg || code), { code });
  const mapErr = e => {
    if (!e) return e;
    if (e.code === '42501' || /row-level security|permission denied/i.test(e.message || '')) return err('invalid_argument', 'droits insuffisants');
    if (e.code === 'P0002') return err('not_found', 'document introuvable');
    return err(e.code || 'upstream_error', e.message);
  };

  /* ---------- connexion ---------- */
  let session = null, role = null;
  const $login = document.createElement('div');
  $login.id = 'login';
  $login.innerHTML = `<style>
    #login{position:fixed;inset:0;z-index:99;background:var(--bg,#f6f7f6);color:var(--ink,#1d2320);display:none;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto}
    #login.open{display:flex}#login form{width:100%;max-width:360px;background:var(--card,#fff);border:1px solid var(--bd,#dfe4e1);border-radius:14px;padding:20px;box-shadow:0 2px 12px rgba(0,0,0,.08);font-family:inherit}
    #login h1{font-size:22px;margin:0 0 4px}#login p{color:var(--mu,#6b746f);margin:0 0 16px;font-size:15px}
    #login label{display:block;font-size:15px;margin:12px 0 4px;font-weight:600}
    #login input{width:100%;box-sizing:border-box;font-size:17px;padding:12px;border:1px solid var(--bd,#ccc);border-radius:10px;background:var(--bg,#fff);color:inherit}
    #login button{width:100%;margin-top:18px;font-size:17px;padding:14px;border:0;border-radius:10px;background:var(--g,#1f7a4d);color:#fff;font-weight:600}
    #login .e{color:var(--r,#b3261e);min-height:20px;margin-top:10px;font-size:15px}</style>
    <form autocomplete="on"><h1>Inventaire des gîtes</h1><p>Connecte-toi une seule fois. Ensuite, l'appli reste connectée sur ce téléphone.</p>
    <label for="li-mail">Adresse e-mail</label><input id="li-mail" name="email" type="email" autocomplete="username" required>
    <label for="li-pw">Mot de passe</label><input id="li-pw" name="pw" type="password" autocomplete="current-password" required>
    <button type="submit">Se connecter</button><div class="e" role="alert"></div></form>`;
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild($login));
  if (document.body) document.body.appendChild($login);

  let resolveReady;
  const ready = new Promise(r => (resolveReady = r));
  async function afterLogin(s) {
    session = s;
    const { data, error } = await sb.rpc('inv_moi');
    if (error && !navigator.onLine) { try { role = localStorage.getItem('inv-role'); } catch (e) { role = null; } }
    else role = error ? null : data;
    try { if (role) localStorage.setItem('inv-role', role); else localStorage.removeItem('inv-role'); } catch (e) {}
    if (!role) {
      $login.classList.add('open');
      $login.querySelector('.e').textContent = 'Ce compte n\'a pas encore accès à l\'inventaire. Demande à Sacha de t\'ajouter.';
      await sb.auth.signOut();
      session = null;
      return;
    }
    $login.classList.remove('open');
    resolveReady();
  }
  $login.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, $e = f.querySelector('.e'), b = f.querySelector('button');
    $e.textContent = ''; b.disabled = true; b.textContent = 'Connexion…';
    const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.pw.value });
    b.disabled = false; b.textContent = 'Se connecter';
    if (error) { $e.textContent = /invalid/i.test(error.message) ? 'E-mail ou mot de passe incorrect.' : 'Connexion impossible. Vérifie le réseau.'; return; }
    afterLogin(data.session);
  });
  sb.auth.getSession().then(({ data }) => { if (data.session) afterLogin(data.session); else $login.classList.add('open'); });
  window.invLogout = async () => { await sb.auth.signOut(); location.reload(); };

  /* ---------- base de données (collections façon artifact) ---------- */
  const store = new Map();          // col -> Map(id -> data)
  const listeners = new Set();       // {col, id?, filt, fn}
  let loaded = false, loading = null;
  const C = n => { if (!store.has(n)) store.set(n, new Map()); return store.get(n); };

  /* Données reçues : les nombres restent des nombres et les identifiants des identifiants. L'appli les écrit tels quels
     dans la page : ils doivent donc être sûrs. */
  const NOMBRES = new Set(['quantite', 'quantite_attendue', 'min', 'max', 'prix', 'prix_achat', 'stock', 'seuil', 'cmd', 'qte', 'ordre', 'nb_anomalies', 'non_verifies', 'delta']);
  const IDENTIFIANTS = /(^|_)(id|ids|photo|photos)$|^photo_(?!.*_le$)|^photos_anciennes$/;
  const idPropre = v => typeof v === 'string' ? v.replace(/[^\w.:-]/g, '') : v;
  function propre(v, cle) {
    if (Array.isArray(v)) return v.map(x => propre(x, cle));
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) if (k !== '__proto__') o[k] = propre(v[k], k); return o; }
    if (NOMBRES.has(cle)) return v == null || v === '' || typeof v === 'number' ? v : (Number.isFinite(+v) ? +v : 0);
    return IDENTIFIANTS.test(cle || '') ? idPropre(v) : v;
  }

  async function loadAll() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('inv_docs').select('col,id,data').range(from, from + 999);
      if (error) throw mapErr(error);
      all.push(...data);
      if (data.length < 1000) break;
    }
    store.clear();
    for (const r of all) C(r.col).set(idPropre(r.id), propre(r.data || {}));
    loaded = true;
    emitAll();
  }
  function ensureLoaded() { if (!loading) loading = loadAll().catch(e => { loading = null; throw e; }); return loading; }

  function snapOf(l) {
    if (l.id) { const d = C(l.col).get(l.id); return { id: l.id, exists: !!d, data: () => (d ? clone(d) : undefined) }; }
    let arr = [...C(l.col).entries()].map(([id, d]) => ({ id, d }));
    for (const w of l.filt.where) arr = arr.filter(x => cmp(x.d[w.f], w.op, w.v));
    if (l.filt.order) { const { f, dir } = l.filt.order; arr.sort((a, b) => { const x = a.d[f], y = b.d[f]; const r = x == null ? -1 : y == null ? 1 : x < y ? -1 : x > y ? 1 : 0; return dir === 'desc' ? -r : r; }); }
    if (l.filt.limit) arr = arr.slice(0, l.filt.limit);
    return { docs: arr.map(x => ({ id: x.id, data: () => clone(x.d) })), size: arr.length, empty: !arr.length };
  }
  const clone = o => JSON.parse(JSON.stringify(o));
  function cmp(a, op, b) {
    switch (op) { case '==': return a === b; case '!=': return a !== b; case '<': return a < b; case '<=': return a <= b; case '>': return a > b; case '>=': return a >= b;
      case 'in': return Array.isArray(b) && b.includes(a); case 'array-contains': return Array.isArray(a) && a.includes(b); default: return false; }
  }
  let emitT = null; const dirty = new Set();
  function emit(col) { dirty.add(col); if (!emitT) emitT = setTimeout(flushEmit, 30); }
  function emitAll() { for (const l of listeners) dirty.add(l.col); if (!emitT) emitT = setTimeout(flushEmit, 0); }
  function flushEmit() { emitT = null; const cols = new Set(dirty); dirty.clear(); for (const l of listeners) if (cols.has(l.col)) { try { l.fn(snapOf(l)); } catch (e) { console.error(e); } } }

  function subscribe(l) {
    listeners.add(l);
    ensureLoaded().then(() => l.fn(snapOf(l)), e => l.err && l.err(e));
    return () => listeners.delete(l);
  }

  // Temps réel : chaque changement de inv_docs met à jour la copie locale.
  let chan = null;
  function startRealtime() {
    if (chan) return;
    chan = sb.channel('inv_docs').on('postgres_changes', { event: '*', schema: 'public', table: 'inv_docs' }, p => {
      if (p.eventType === 'DELETE') { const o = p.old || {}; if (o.col && o.id) { C(o.col).delete(o.id); emit(o.col); } else { loading = null; ensureLoaded(); } return; }
      const r = p.new; if (r && r.col) { C(r.col).set(idPropre(r.id), propre(r.data || {})); emit(r.col); }
    }).subscribe(st => { if (st === 'SUBSCRIBED' && loaded) { loading = null; ensureLoaded(); } });
  }
  // Retour au premier plan ou du réseau : on recharge tout (au cas où un événement a été manqué).
  const refresh = () => { if (session && loaded) { loading = null; ensureLoaded().catch(() => {}); } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('online', refresh);

  const newId = () => { const a = new Uint8Array(15); crypto.getRandomValues(a); return [...a].map(x => 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]).join('').slice(0, 20); };
  const me = () => session?.user?.email || null;

  function docRef(col, id) {
    return {
      id,
      onSnapshot(fn, e) { return subscribe({ col, id, fn, err: e }); },
      async get() { await ensureLoaded(); return snapOf({ col, id }); },
      async set(data) {
        const clean = clone(data);
        const { error } = await sb.from('inv_docs').upsert({ col, id, data: clean, maj_le: new Date().toISOString(), maj_par: me() }, { onConflict: 'col,id' });
        if (error) throw mapErr(error);
        C(col).set(id, clean); emit(col);
      },
      async update(patch) {
        const clean = clone(patch);
        const { error } = await sb.rpc('inv_maj', { p_col: col, p_id: id, p_patch: clean });
        if (error) throw mapErr(error);
        const cur = C(col).get(id); if (cur) { C(col).set(id, deepMerge(cur, clean)); emit(col); }
      },
      async delete() {
        const { error } = await sb.from('inv_docs').delete().eq('col', col).eq('id', id);
        if (error) throw mapErr(error);
        C(col).delete(id); emit(col);
      },
      async acquire() { return { acquired: true }; },
    };
  }
  function deepMerge(a, b) { const o = { ...a }; for (const k in b) { const v = b[k]; o[k] = (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) ? deepMerge(a[k], v) : v; } return o; }
  function query(col, filt) {
    filt = filt || { where: [], order: null, limit: 0 };
    return {
      where: (f, op, v) => query(col, { ...filt, where: [...filt.where, { f, op, v }] }),
      orderBy: (f, dir) => query(col, { ...filt, order: { f, dir: dir || 'asc' } }),
      limit: n => query(col, { ...filt, limit: n }),
      onSnapshot: (fn, e) => subscribe({ col, filt, fn, err: e }),
      async get() { await ensureLoaded(); return snapOf({ col, filt }); },
      doc: id => docRef(col, id || newId()),
      async add(data) { const r = docRef(col, newId()); await r.set(data); return r; },
    };
  }
  const db = {
    collection: n => query(n),
    doc: p => { const i = p.indexOf('/'); return docRef(p.slice(0, i), p.slice(i + 1)); },
  };

  /* ---------- photos (bucket privé) ---------- */
  const signed = new Map(); // id -> {url, exp}
  const want = new Set(); let signT = null;
  const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  const local = new Map(); // id -> objectURL (photos envoyées depuis ce téléphone)
  window.invPhotoUrl = id => {
    if (!id) return PIXEL;
    if (local.has(id)) return local.get(id);
    const s = signed.get(id);
    if (s && s.exp > Date.now() + 60000) return s.url;
    want.add(id); if (!signT) signT = setTimeout(signBatch, 20);
    return PIXEL;
  };
  async function signBatch() {
    signT = null; const ids = [...want]; want.clear(); if (!ids.length || !session) return;
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(part, 6 * 3600);
      if (error) { console.error(error); continue; }
      for (const r of data) if (r.signedUrl) signed.set(r.path, { url: r.signedUrl, exp: Date.now() + 6 * 3600e3 });
    }
    // Remplace les images déjà affichées sans tout redessiner.
    document.querySelectorAll('img[data-pid]').forEach(img => { const s = signed.get(img.dataset.pid); if (s && img.src !== s.url) img.src = s.url; });
    if (typeof window.renderSoon === 'function') window.renderSoon();
  }
  window.invPhotoBlob = async id => {
    const { data, error } = await sb.storage.from(BUCKET).download(id);
    if (error) throw err('photo', error.message);
    return data;
  };
  const assets = {
    async upload(blob) {
      const a = new Uint8Array(16); crypto.getRandomValues(a);
      const id = [...a].map(x => x.toString(16).padStart(2, '0')).join('');
      const { error } = await sb.storage.from(BUCKET).upload(id, blob, { contentType: blob.type || 'image/jpeg', upsert: false });
      if (error) throw mapErr(error);
      try { local.set(id, URL.createObjectURL(blob)); } catch (e) {}
      return { id };
    },
  };

  /* ---------- téléchargements ---------- */
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: /\.html?$/i.test(filename) ? 'text/html' : 'application/octet-stream' });
      const u = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = u; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    },
  };

  /* ---------- utilisateur ---------- */
  const user = {
    canEdit: async () => role === 'admin',
    can: async () => role === 'admin' || role === 'personnel',
    id: async () => me(),
  };

  window.INV = { ready, sb, role: () => role };
  window.claude = {
    async use(name) {
      await ready;
      if (name === 'db') { startRealtime(); return db; }
      if (name === 'user') return user;
      if (name === 'assets') return role === 'admin' || role === 'personnel' ? assets : null;
      if (name === 'downloads') return downloads;
      throw err('not_declared');
    },
  };
})();
