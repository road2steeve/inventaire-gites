'use strict';
const CATS=['Couverts','Vaisselle','Verres','Ustensiles de cuisine','Casseroles et poêles','Petit électroménager','Linge de maison','Literie','Salle de bain','Produits d\'entretien','Décoration','Mobilier','Électronique','Jeux et livres','Extérieur','Autre'];
const PIECES=['Cuisine','Salon','Salle à manger','Chambre 1','Chambre 2','Salle de bain','Toilettes','Buanderie','Extérieur'];
const EMPL=['Tiroir 1','Tiroir 2','Tiroir 3','Placard haut','Placard bas','Sous évier','Étagère','Armoire','Meuble TV','Frigo','Bac','Table de nuit'];
const STATUTS={gite:'Gîte',deco:'Déco',a_vendre:'À vendre',vendu:'Vendu',retire:'Retiré',remplace:'Remplacé'};
const ACTIFS=['gite','deco','a_vendre'];
const ANOM=['Manquant','Cassé','Abîmé','Quantité différente','Ne fonctionne plus','À remplacer','Déplacé','Vendu'];

const $app=document.getElementById('app'), $modal=document.getElementById('modal');
let db=null,user=null,sample=null,assets=null,downloads=null,canEdit=false,canWrite=false,myId=null,imgOK=false,maxImgs=4;
const S={gites:[],pieces:[],empl:{},obj:{},anom:[],ctrl:[],ventes:[],stock:[],cfg:{},loaded:false,err:null};
const DECL_TYPES=['Cassé','Manquant','Abîmé','Ne fonctionne plus','À remplacer'];
const subbed=new Set();
let V={v:'home'};
const tabId=Math.random().toString(36).slice(2);
const blobCache=new Map(), CAP={}, chains={}, D={}, objChains={};
const Q={running:false,current:null,blocked:null,skip:new Set(),auto:false};

/* ---------- helpers ---------- */
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const j=o=>esc(JSON.stringify(o||{}));
const now=()=>new Date().toISOString();
const byOrdre=(a,b)=>(a.ordre??0)-(b.ordre??0)||String(a.nom).localeCompare(String(b.nom),'fr');
const G=id=>S.gites.find(g=>g.id===id);
const P=id=>S.pieces.find(p=>p.id===id);
const allEmpl=()=>Object.values(S.empl).flat();
const E=id=>allEmpl().find(e=>e.id===id);
const O=(g,id)=>(S.obj[g]||[]).find(o=>o.id===id);
const piecesOf=g=>S.pieces.filter(p=>p.gite_id===g).sort(byOrdre);
const emplOfPiece=pid=>{const g=P(pid)?.gite_id;return (S.empl[g]||[]).filter(e=>e.piece_id===pid)};
const photoUrl=id=>window.invPhotoUrl(id);
const fmtDate=iso=>iso?new Date(iso).toLocaleString('fr-BE',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
function emplTree(pid){
  const list=emplOfPiece(pid);const kids=id=>list.filter(e=>(e.parent_id||null)===id).sort(byOrdre);
  const out=[],seen=new Set();const walk=(id,d)=>{for(const e of kids(id)){if(seen.has(e.id))continue;seen.add(e.id);out.push({e,depth:d});if(d<6)walk(e.id,d+1)}};
  walk(null,0);for(const e of list)if(!seen.has(e.id))out.push({e,depth:0});return out;
}
function orderedEmpl(g){const out=[];for(const p of piecesOf(g))for(const x of emplTree(p.id))out.push(x.e);return out}
const objOfEmpl=eid=>{const e=E(eid);return (S.obj[e?.gite_id]||[]).filter(o=>o.emplacement_id===eid&&ACTIFS.includes(o.statut||'gite')).sort((a,b)=>String(a.nom).localeCompare(String(b.nom),'fr'))};
function emplPath(e){if(!e)return'';const parts=[e.nom];let p=e.parent_id?E(e.parent_id):null,i=0;while(p&&i<6){parts.unshift(p.nom);p=p.parent_id?E(p.parent_id):null;i++}return parts.join(' › ')}
function toast(m){const t=document.getElementById('toast');t.textContent=m;t.classList.add('on');clearTimeout(toast.t);toast.t=setTimeout(()=>t.classList.remove('on'),2600)}
async function W(fn){try{return await fn()}catch(e){console.error(e);toast(e?.code==='invalid_argument'?'Action refusée (droits insuffisants ?).':e?.code==='quota_exceeded'?'Stockage plein.':'Enregistrement impossible, réessaie.');throw e}}
const col=n=>db.collection(n), doc=p=>db.doc(p);
function hdr(t,back,p){return `<header class="top">${back?`<button class="back" data-a="go" data-v="${back}" data-p="${j(p)}" aria-label="Retour">‹</button>`:''}<h1>${esc(t)}</h1>${back?'':`<span class="role">${canEdit?'Admin':canWrite?'Personnel':'Lecture'}</span>`}</header>`+netBar()}
const fmtEur=v=>(v==null||v==='')?'':Number(v).toLocaleString('fr-BE',{style:'currency',currency:'EUR'});

/* ---------- offline outbox ---------- */
const OUT={items:[],syncing:false},LSK='gites-outbox-v1';
try{OUT.items=JSON.parse(localStorage.getItem(LSK)||'[]')||[]}catch{}
function saveOut(){try{localStorage.setItem(LSK,JSON.stringify(OUT.items))}catch{}}
let idbP=null;const memBlobs=new Map();
function idb(){if(idbP)return idbP;idbP=new Promise(res=>{try{const r=indexedDB.open('gites-outbox',1);r.onupgradeneeded=()=>r.result.createObjectStore('blobs');r.onsuccess=()=>res(r.result);r.onerror=()=>res(null)}catch{res(null)}});return idbP}
async function putBlob(k,b){memBlobs.set(k,b);const d=await idb();if(!d)return;try{await new Promise((res,rej)=>{const t=d.transaction('blobs','readwrite');t.objectStore('blobs').put(b,k);t.oncomplete=res;t.onerror=rej})}catch{}}
async function takeBlob(k){if(memBlobs.has(k))return memBlobs.get(k);const d=await idb();if(!d)return null;try{return await new Promise(res=>{const r=d.transaction('blobs').objectStore('blobs').get(k);r.onsuccess=()=>res(r.result||null);r.onerror=()=>res(null)})}catch{return null}}
async function delBlob(k){memBlobs.delete(k);const d=await idb();if(!d)return;try{d.transaction('blobs','readwrite').objectStore('blobs').delete(k)}catch{}}
const timeout=(p,ms)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej({code:'timeout'}),ms))]);
const execOp=op=>op.kind==='set'?doc(op.path).set(op.data):doc(op.path).update(op.data);
async function safeWrite(op){
  op.k=op.k||Date.now().toString(36)+Math.random().toString(36).slice(2,6);
  if(navigator.onLine&&!OUT.items.length){
    try{
      if(op.blob){if(assets)op.data[op.blobField]=(await timeout(assets.upload(op.blob),20000)).id;delete op.blob}
      await timeout(execOp(op),8000);return'ok';
    }catch(e){if(e?.code==='invalid_argument'||e?.code==='quota_exceeded'){toast('Action refusée.');throw e}}
  }
  if(op.blob){await putBlob(op.k,op.blob);op.blobKey=op.k;delete op.blob}
  OUT.items.push(op);saveOut();renderSoon();if(navigator.onLine)setTimeout(flush,1500);return'queued';
}
async function flush(){
  if(OUT.syncing||!OUT.items.length||!db||!navigator.onLine)return;OUT.syncing=true;renderSoon();
  try{while(OUT.items.length){const op=OUT.items[0];
    if(op.blobKey){const b=await takeBlob(op.blobKey);if(b&&assets)op.data[op.blobField]=(await timeout(assets.upload(b),30000)).id;await delBlob(op.blobKey);delete op.blobKey;saveOut()}
    try{await timeout(execOp(op),10000)}catch(e){if(e?.code==='invalid_argument'){OUT.items.shift();saveOut();toast('Une action en attente a été refusée.');continue}throw e}
    OUT.items.shift();saveOut()}
    toast('Synchronisation terminée');
  }catch{}finally{OUT.syncing=false;renderSoon()}
}
window.addEventListener('online',()=>{renderSoon();flush()});window.addEventListener('offline',()=>renderSoon());
setInterval(()=>{if(OUT.items.length)flush()},20000);
function deepMerge(a,b){const o={...a};for(const k in b){const v=b[k];o[k]=(v&&typeof v==='object'&&!Array.isArray(v)&&a[k]&&typeof a[k]==='object')?deepMerge(a[k],v):v}return o}
function pendingDocs(prefix){const m={};for(const op of OUT.items){if(!op.path.startsWith(prefix+'/'))continue;const id=op.path.slice(prefix.length+1);m[id]=op.kind==='set'?{...op.data,__set:true}:deepMerge(m[id]||{},op.data)}return m}
function overlay(arr,prefix){const pm=pendingDocs(prefix);const out=arr.map(x=>pm[x.id]?deepMerge(x,pm[x.id]):x);for(const id in pm)if(pm[id].__set&&!arr.find(x=>x.id===id))out.unshift({id,...pm[id],_pending:true});return out}
const allCtrl=()=>overlay(S.ctrl,'controles'),allAnom=()=>overlay(S.anom,'anomalies');
function netBar(){const n=OUT.items.length;
  if(!navigator.onLine)return `<div class="net off"><span>Hors ligne${n?` · ${n} action(s) en attente`:''}. Continue : tout partira au retour du réseau. Ne ferme pas l'app.</span></div>`;
  if(n)return `<div class="net"><span>${OUT.syncing?'Synchronisation…':n+' action(s) en attente d\'envoi'}</span>${OUT.syncing?'':'<button class="btn sm" data-a="flush">Envoyer</button>'}</div>`;return''}

/* ---------- QR & messages ---------- */
function contactLink(text){const c=S.cfg||{},tel=String(c.tel||'').replace(/[^\d+]/g,'').replace(/^00/,'+');
  if(c.canal==='email'&&c.email)return `mailto:${c.email}?subject=${encodeURIComponent('Message client gîte')}&body=${encodeURIComponent(text)}`;
  if(c.canal==='sms'&&tel)return `sms:${tel}?body=${encodeURIComponent(text)}`;
  if(tel)return `https://wa.me/${tel.replace(/^\+/,'')}?text=${encodeURIComponent(text)}`;return null}
const msgSignal=g=>`Bonjour, nous séjournons au gîte « ${g.nom} ». Nous souhaitons signaler (photo jointe si possible) : `;
const msgBuy=g=>`Bonjour, nous séjournons au gîte « ${g.nom} ». Nous aimerions acheter : `;
const msgItem=o=>`Bonjour, nous séjournons au gîte « ${G(o.gite_id)?.nom||''} ». Nous aimerions acheter « ${o.nom} » (réf. ${o.ref||'-'}${o.prix?', '+fmtEur(o.prix):''}).`;
function qrSvg(text){if(typeof qrcode!=='function'||!text)return '<p class="warn">QR indisponible.</p>';try{const q=qrcode(0,'M');q.addData(text);q.make();return q.createSvgTag({cellSize:4,margin:2,scalable:true})}catch{return '<p class="warn">Texte trop long pour un QR.</p>'}}
function nextRef(g){const ab=(G(g)?.nom||'G').normalize('NFD').replace(/[̀-ͯ]/g,'').split(/\s+/).map(w=>w[0]||'').join('').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,3)||'G';let mx=0;for(const o of S.obj[g]||[]){const m=String(o.ref||'').match(/-(\d+)$/);if(m)mx=Math.max(mx,+m[1])}return ab+'-'+String(mx+1).padStart(3,'0')}
function sheetHtml(title,body){return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4;margin:12mm}body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0}.poster{page-break-after:always;text-align:center;padding:18mm 8mm}.poster h1{font-size:32pt;margin:0 0 4mm}.poster .sub{font-size:15pt;color:#444;margin:0 0 8mm}.poster svg{width:105mm;height:105mm}.poster .how{font-size:13pt;margin:8mm auto 0;max-width:150mm}.poster .g{font-size:12pt;color:#666;margin-top:6mm}.labels{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}.label{border:1px dashed #999;padding:4mm;text-align:center;page-break-inside:avoid}.label svg{width:36mm;height:36mm}.label b{display:block;font-size:12pt;margin-top:2mm}.label .p{font-size:16pt;font-weight:bold}.label small{color:#555;display:block}</style></head><body>${body}<p style="font-size:9pt;color:#888;text-align:center">Ouvre ce fichier dans ton navigateur puis imprime (Ctrl+P / Partager → Imprimer).</p></body></html>`}
function posterHtml(g,kind){const sig=kind==='signal';const link=contactLink(sig?msgSignal(g):msgBuy(g));
  return `<div class="poster"><h1>${sig?'Un souci ? Un objet cassé ?':'Une déco vous plaît ?'}</h1><p class="sub">${sig?'Een probleem? · A problem? Something broken?':'Iets gezien dat u bevalt? · Like a decoration? It\'s for sale.'}</p>${qrSvg(link)}<p class="how">${sig?'Scannez avec l\'appareil photo de votre téléphone. Un message s\'ouvre : décrivez le souci, ajoutez une photo, envoyez. Merci !<br><i>Scan · Scannen — add a photo and send.</i>':'Scannez et indiquez l\'objet souhaité. Prix sur les étiquettes.<br><i>Scan · Scannen — tell us which item.</i>'}</p><p class="g">${esc(g.nom)}</p></div>`}
function labelHtml(o){return `<div class="label">${qrSvg(contactLink(msgItem(o)))}<b>${esc(o.nom)}</b><span class="p">${esc(fmtEur(o.prix))}</span><small>Réf. ${esc(o.ref||'-')}</small><small>Scannez pour l'acheter · Scan to buy</small></div>`}
async function saveFile(filename,html){if(!downloads){toast('Téléchargement indisponible ici.');return}try{await downloads.save({filename,data:html});toast('Fichier enregistré')}catch(e){if(e?.code!=='declined')toast('Téléchargement impossible.')}}
function scanChip(e){const m={brouillon:['Sans analyse','warn-s'],a_analyser:['En attente IA','warn-s'],a_valider:['À valider','warn-s'],valide:['Validé',''],erreur:['Erreur IA','bad-s'],a_refaire:['Photo à refaire','bad-s']};const [t,c]=m[e.scan]||['—',''];return `<span class="chip-s ${c}">${t}</span>`}
function datalist(g){const names=new Set((S.obj[g]||[]).map(o=>o.nom));return `<datalist id="names">${[...names].sort().map(n=>`<option value="${esc(n)}">`).join('')}</datalist>`}
const vMissing=()=>hdr('Introuvable','home')+'<p class="pad muted">Cet élément n\'existe plus, ou les données chargent encore.</p>';

/* ---------- render ---------- */
let rq=false,pendingRender=false;
function isTyping(){const a=document.activeElement;return a&&$app.contains(a)&&((a.tagName==='INPUT'&&!['file','checkbox','radio'].includes(a.type))||a.tagName==='TEXTAREA'||a.tagName==='SELECT')}
function renderSoon(){if(rq)return;rq=true;requestAnimationFrame(()=>{rq=false;if(isTyping()){pendingRender=true;return}render()})}
document.addEventListener('focusout',()=>{if(pendingRender){pendingRender=false;setTimeout(renderSoon,50)}});
function render(){
  const f={home:vHome,scan:vScan,scanP:vScanP,cap:vCap,val:vVal,inv:vInv,ctrlNew:vCtrlNew,ctrl:vCtrl,card:vCard,anom:vAnom,shop:vShop,qr:vQr,cfg:vCfg,stock:vStock,aide:vAide}[V.v]||vHome;
  try{$app.innerHTML=f()}catch(e){console.error(e);$app.innerHTML=hdr('Erreur','home')+'<p class="warn">Affichage impossible. Retourne à l\'accueil.</p>'}
}
function go(v,p){V={v,...(p||{})};render();window.scrollTo(0,0)}

/* ---------- status bar (AI queue) ---------- */
function statusBar(){
  if(!canEdit)return'';
  const pend=allEmpl().filter(e=>e.scan==='a_analyser'&&(e.photos||[]).length);
  if(Q.blocked)return `<p class="warn">${esc(Q.blocked)}</p>`;
  if(!sample||!imgOK)return pend.length?`<p class="note">${pend.length} emplacement(s) en attente d'analyse IA. L'analyse se lance depuis Claude (Sacha), jamais toute seule.</p>`:'';
  if(Q.running){const e=E(Q.current);return `<div class="info"><span class="grow">Analyse IA : ${esc(emplPath(e)||'…')} · ${pend.length} en attente</span>${Q.auto?'<button class="btn sm" data-a="stopAuto">Arrêter l\'auto</button>':''}</div>`}
  if(pend.length)return `<div class="info"><span class="grow">${pend.length} emplacement(s) en attente d'analyse<br><span class="small">« Lancer » utilise le compte Claude de cet appareil, puis analyse aussi les photos suivantes.</span></span><button class="btn sm primary" data-a="runQ">Lancer</button></div>`;
  if(Q.auto)return `<div class="info"><span class="grow">Analyse automatique active : chaque nouvelle photo est analysée dès son arrivée.</span><button class="btn sm" data-a="stopAuto">Arrêter</button></div>`;
  return'';
}

/* ---------- HOME ---------- */
function todoList(){
  const L=[],all=allEmpl(),objs=Object.values(S.obj).flat();
  const an=allAnom().filter(a=>a.statut==='ouverte'&&!a.a_confirmer).length;if(an)L.push({n:an,t:'anomalie(s) à traiter',v:'anom',p:{},c:'bad'});
  const cl=allAnom().filter(a=>a.statut==='ouverte'&&a.a_confirmer).length;
  if(cl)L.push({n:cl,t:'signalement(s) de voyageurs à vérifier (casse)',v:'anom',p:{},c:'bad'});
  if(canEdit){
    for(const g of S.gites){const es=S.empl[g.id]||[];
      const av=es.filter(e=>e.scan==='a_valider'||e.scan==='erreur').length;if(av)L.push({n:av,t:`emplacement(s) à valider · ${g.nom}`,v:'val',p:{g:g.id},c:'warn'});
      const rf=es.filter(e=>e.scan==='a_refaire').length;if(rf)L.push({n:rf,t:`photo(s) à refaire · ${g.nom}`,v:'scan',p:{g:g.id},c:'bad'});
      const ac=(S.obj[g.id]||[]).filter(o=>o.a_compter&&!o.quantite&&ACTIFS.includes(o.statut||'gite')).length;if(ac)L.push({n:ac,t:`objet(s) à compter · ${g.nom}`,v:'inv',p:{g:g.id,f:'compter'},c:'warn'});
      const nl=es.filter(e=>!e.localisation&&(e.source==='excel')&&!String(e.nom).startsWith('À localiser')).length;if(nl)L.push({n:nl,t:`emplacement(s) à nommer · ${g.nom}`,v:'inv',p:{g:g.id},c:'warn'});
    }
  }
  const low=S.stock.filter(isLow).length;if(low)L.push({n:low,t:'article(s) à racheter',v:'stock',p:{t:'racheter'},c:'warn'});
  const sac=S.stock.filter(i=>i.a_compter).length;if(sac&&canWrite)L.push({n:sac,t:'article(s) de stock à compter',v:'stock',p:{t:'compter'},c:'warn'});
  return L;
}
function vHome(){
  let h=hdr('Inventaire des gîtes');
  if(S.err)h+=`<p class="warn">${esc(S.err)}</p>`;
  if(!S.loaded)return h+(S.err?'':'<p class="pad muted">Chargement…</p>');
  h+=statusBar();
  const td=todoList();
  h+=`<section class="card"><h2>À faire</h2>${td.length?td.map(x=>`<button class="item todo" data-a="go" data-v="${x.v}" data-p="${j(x.p)}"><span><b class="${x.c}">${x.n}</b> ${esc(x.t)}</span><span class="muted">›</span></button>`).join(''):'<p class="muted small">Rien à faire pour le moment. 👍</p>'}</section>`;
  if(!S.gites.length)h+=`<p class="pad muted">${canEdit?'Crée ton premier gîte en bas de la page.':'Aucun gîte pour le moment.'}</p>`;
  for(const g of S.gites){
    const objs=(S.obj[g.id]||[]).filter(o=>ACTIFS.includes(o.statut||'gite'));
    const nb=objs.reduce((s,o)=>s+(+o.quantite||0),0);
    const last=allCtrl().find(c=>c.gite_id===g.id&&c.statut==='termine'),enc=allCtrl().find(c=>c.gite_id===g.id&&c.statut==='en_cours');
    h+=`<section class="card gite"><div class="row"><h2 class="grow">${esc(g.nom)}</h2>${canEdit?`<button class="mini" data-a="giteMenu" data-g="${g.id}" aria-label="Options du gîte">⋯</button>`:''}</div>
      <p class="muted small">${nb} objet${nb>1?'s':''} · ${(S.empl[g.id]||[]).length} emplacement${(S.empl[g.id]||[]).length>1?'s':''} · dernier contrôle : ${last?fmtDate(last.fin)+(last.nb_anomalies?` (${last.nb_anomalies} anomalie(s))`:' (conforme)'):'aucun'}</p>
      <div class="row">${canWrite?`<button class="btn primary big" data-a="ctrlStart" data-g="${g.id}">${enc?'Reprendre le contrôle':'Contrôler'}</button>`:''}<button class="btn big" data-a="go" data-v="inv" data-p="${j({g:g.id})}">Inventaire</button></div>
      ${canEdit?`<div class="row"><button class="btn sm" data-a="go" data-v="scan" data-p="${j({g:g.id})}">📷 Ajouter des photos</button><button class="btn sm" data-a="go" data-v="qr" data-p="${j({g:g.id})}">QR clients</button></div>`:''}
    </section>`;
  }
  h+=`<div class="tiles">
    <button class="tile" data-a="go" data-v="anom"><b>⚠️</b>Anomalies</button>
    <button class="tile" data-a="go" data-v="stock"><b>🧻</b>Stock & courses</button>
    <button class="tile" data-a="go" data-v="shop"><b>🏷️</b>Boutique déco</button>
    ${canEdit?'<button class="tile" data-a="decl"><b>💬</b>Message client</button>':''}
    ${canEdit?'<button class="tile" data-a="go" data-v="cfg"><b>⚙️</b>Réglages</button>':''}
    <button class="tile" data-a="go" data-v="aide"><b>❓</b>Aide</button></div>`;
  if(canEdit)h+=`<form class="pad row" data-f="addGite"><input name="nom" placeholder="Nom d'un nouveau gîte" maxlength="60" required><button class="btn sm">Ajouter</button></form>`;
  return h;
}
function giteSheet(g){return `<form class="sheet" data-f="giteEdit" data-g="${g.id}"><h2>${esc(g.nom)}</h2>
  <p class="small muted">Nom du gîte</p><input name="nom" value="${esc(g.nom)}" maxlength="60" required>
  <div class="row"><button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn primary">Enregistrer</button></div>
  <hr style="border:0;border-top:1px solid var(--bd);margin:16px 0">
  <p class="small"><b>Supprimer ce gîte</b> efface tout : pièces, emplacements, objets, contrôles, anomalies et ventes de ce gîte. C'est définitif.</p>
  <input id="delConfirm" placeholder="Tape le nom du gîte pour confirmer" autocomplete="off">
  <button type="button" class="btn danger wide" style="margin-top:6px" data-a="delGite" data-g="${g.id}">Supprimer définitivement</button></form>`}
function vAide(){return hdr('Aide','home')+`<div class="card"><h2>Comment ça marche</h2>
  <p><b>1. Inventaire (une fois).</b> Gîte → 📷 Ajouter des photos → pièce → + Emplacement → photos → Emplacement suivant. Sacha lance ensuite l'analyse IA depuis Claude (jamais toute seule), puis on vérifie dans « À valider ».</p>
  <p><b>2. Contrôle (après chaque départ).</b> Gîte → Contrôler → Contrôle rapide. Compare avec la photo : <b>Tout est OK</b>, ou touche l'objet qui pose problème.</p>
  <p><b>3. Anomalies.</b> Tout ce qui est signalé arrive dans Anomalies. On règle, on retire de l'inventaire ou on ignore.</p>
  <p><b>4. Stock & courses.</b> Papier toilette, café, sacs… Quand un article passe sous le minimum, il va dans « À racheter ». Commander → Reçu remet le stock à jour.</p>
  <p><b>5. Boutique déco.</b> Inventaire → ⋯ sur un objet → statut « À vendre ». Vendu = Boutique → Vendu.</p>
  <p><b>6. Clients.</b> Les QR codes ouvrent WhatsApp avec un message prêt. Message reçu → Accueil → Message client.</p></div>
  <div class="card"><h2>Les couleurs</h2><p class="small"><span class="chip-s">vert</span> tout va bien · <span class="chip-s warn-s">orange</span> à vérifier · <span class="chip-s bad-s">rouge</span> problème ou à refaire</p></div>
  <div class="card"><h2>Pas de réseau ?</h2><p class="small">Ouvre l'app avant d'entrer dans le gîte. Ensuite le contrôle continue sans réseau : tout est envoyé au retour du réseau. Ne ferme pas l'app entre-temps.</p></div>
  <div class="card"><h2>Mon compte</h2><p class="small">Connecté : ${esc(myId||'—')} (${canEdit?'Admin':canWrite?'Personnel':'Lecture'}).</p><button class="btn" data-a="logout">Se déconnecter</button></div>`}

/* ---------- STOCK & COURSES ---------- */
const isLow=i=>!i.cmd&&!i.a_compter&&(i.seuil==null||i.seuil==='' ? (+i.stock||0)<=0 : (+i.stock||0)<=(+i.seuil));
function vStock(){
  let h=hdr('Stock & courses','home');const t=V.t||'racheter';
  const items=[...S.stock].sort((a,b)=>String(a.nom).localeCompare(String(b.nom),'fr'));
  const low=items.filter(isLow),cmd=items.filter(i=>i.cmd),ac=items.filter(i=>i.a_compter);
  h+=`<p class="pad small muted">Produits qu'on consomme et qu'on rachète (papier toilette, café, sacs…). Mets un <b>minimum</b> : en dessous, l'article passe dans « À racheter ».</p>`;
  h+=`<div class="pad chips"><button class="chip ${t==='racheter'?'on':''}" data-a="stockt" data-t="racheter">À racheter (${low.length})</button><button class="chip ${t==='cmd'?'on':''}" data-a="stockt" data-t="cmd">Commandé (${cmd.length})</button>${ac.length?`<button class="chip ${t==='compter'?'on':''}" data-a="stockt" data-t="compter">À compter (${ac.length})</button>`:''}<button class="chip ${t==='tout'?'on':''}" data-a="stockt" data-t="tout">Tout (${items.length})</button></div>`;
  if(t==='compter')h+=`<p class="note">Compte ce qu'il y a en réserve et règle le stock avec − / +. Touche « Modifier » pour fixer le minimum.</p>`;
  const list=t==='racheter'?low:t==='cmd'?cmd:t==='compter'?ac:items;
  if(t==='racheter'&&low.length)h+=`<div class="pad row"><button class="btn" data-a="courses" data-m="copy">Copier la liste de courses</button><a class="btn" href="https://wa.me/?text=${encodeURIComponent(coursesText(low))}" target="_blank" rel="noopener">Envoyer par WhatsApp</a></div>`;
  if(!list.length)h+=`<p class="pad muted">${t==='racheter'?'Rien à racheter. 👍':t==='cmd'?'Aucune commande en cours.':'Aucun article. Ajoute-en un ci-dessous.'}</p>`;
  for(const i of list){
    const st=i.cmd?`<span class="chip-s">commandé ×${i.cmd}</span>`:i.a_compter?'<span class="chip-s warn-s">à compter</span>':isLow(i)?'<span class="chip-s bad-s">à racheter</span>':'<span class="chip-s">ok</span>';
    h+=`<div class="empl"><div class="row"><div class="grow"><b>${esc(i.nom)}</b> ${st}<div class="small muted">${i.fournisseur?esc(i.fournisseur)+' · ':''}minimum : ${i.seuil==null||i.seuil===''?'<i>à définir</i>':esc(i.seuil)}${i.prix?' · '+esc(fmtEur(i.prix)):''}${i.gite_id?' · '+esc(G(i.gite_id)?.nom||''):''}</div></div>
      <div class="step sm"><button data-a="sq2" data-i="${i.id}" data-d="-1">−</button><b>${+i.stock||0}</b><button data-a="sq2" data-i="${i.id}" data-d="1">+</button></div></div>
      <div class="row">${i.cmd?`<button class="btn sm primary" data-a="recu" data-i="${i.id}">Reçu ✓ (+${i.cmd})</button><button class="btn sm" data-a="annulCmd" data-i="${i.id}">Annuler la commande</button>`:`<button class="btn sm ${isLow(i)?'primary':''}" data-a="commander" data-i="${i.id}">Commander</button>`}<button class="btn sm" data-a="stockEdit" data-i="${i.id}">Modifier</button></div></div>`;
  }
  if(canWrite)h+=`<form class="card" data-f="stockAdd"><b>Ajouter un article</b><input name="nom" placeholder="Ex. Papier toilette" required maxlength="60" style="margin-top:6px"><div class="row"><input name="stock" type="number" min="0" placeholder="Stock actuel"><input name="seuil" type="number" min="0" placeholder="Minimum"></div><button class="btn primary wide">Ajouter</button></form>`;
  return h;
}
function coursesText(list){const by={};for(const i of list){const k=i.fournisseur||'Divers';(by[k]=by[k]||[]).push(i)}
  return 'Liste de courses gîtes :\n'+Object.entries(by).map(([f,l])=>`\n${f} :\n`+l.map(i=>`- ${i.nom}${i.seuil?` (stock ${+i.stock||0}, min ${i.seuil})`:''}`).join('\n')).join('\n')}
function stockSheet(i){return `<form class="sheet" data-f="stockSave" data-i="${i?i.id:''}"><h2>${i?'Modifier':'Nouvel article'}</h2>
  <p class="small muted">Nom</p><input name="nom" value="${esc(i?.nom||'')}" required maxlength="60">
  <div class="row"><div class="grow"><p class="small muted">Stock actuel</p><input name="stock" type="number" min="0" value="${esc(i?.stock??0)}"></div><div class="grow"><p class="small muted">Minimum</p><input name="seuil" type="number" min="0" value="${esc(i?.seuil??'')}"></div></div>
  <div class="row"><div class="grow"><p class="small muted">Fournisseur</p><input name="four" value="${esc(i?.fournisseur||'')}" maxlength="60" placeholder="Ex. Colruyt"></div><div class="grow"><p class="small muted">Prix (€)</p><input name="prix" type="number" step="0.01" min="0" value="${esc(i?.prix??'')}"></div></div>
  <p class="small muted">Pour quel gîte ?</p><select name="g"><option value="">Tous (réserve commune)</option>${S.gites.map(g=>`<option value="${g.id}" ${i?.gite_id===g.id?'selected':''}>${esc(g.nom)}</option>`).join('')}</select>
  <div class="row">${i?`<button type="button" class="btn danger" data-a="stockDel" data-i="${i.id}">Supprimer</button>`:''}<button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn primary">Enregistrer</button></div></form>`}

/* ---------- SCAN ---------- */
function vScan(){
  const g=G(V.g);if(!g)return vMissing();
  let h=hdr('Scan — '+g.nom,'home')+statusBar();
  const rf=orderedEmpl(g.id).filter(e=>e.scan==='a_refaire');
  if(rf.length)h+=`<div class="warn"><b>Photos à refaire :</b>${rf.map(e=>`<div class="row"><span class="grow">${esc(P(e.piece_id)?.nom||'')} · ${esc(emplPath(e))}${e.refaire_motif?' — '+esc(e.refaire_motif):''}</span><button class="btn sm" data-a="go" data-v="cap" data-p="${j({e:e.id})}">Refaire</button></div>`).join('')}</div>`;
  h+=`<p class="pad small muted">Choisis une pièce, puis : + Emplacement → photos → Suivant. L'analyse IA se lance ensuite depuis Claude (Sacha), jamais toute seule. Tu valides ensuite dans « À valider ».</p>`;
  for(const p of piecesOf(g.id)){
    const es=emplOfPiece(p.id),ok=es.filter(e=>e.scan==='valide').length;
    h+=`<button class="item" data-a="go" data-v="scanP" data-p="${j({g:g.id,p:p.id})}"><span>${esc(p.nom)}</span><span class="muted small">${es.filter(e=>e.scan==='a_refaire').length?'<span class="chip-s bad-s">à refaire</span> ':''}${es.length} empl. · ${ok} validé(s) ›</span></button>`;
  }
  const exist=new Set(piecesOf(g.id).map(p=>p.nom));
  h+=`<div class="pad"><p class="small muted">Ajouter une pièce :</p><div class="chips">${PIECES.filter(n=>!exist.has(n)).map(n=>`<button class="chip" data-a="addPiece" data-g="${g.id}" data-n="${esc(n)}">+ ${esc(n)}</button>`).join('')}</div>
  <form class="row" data-f="addPiece" data-g="${g.id}"><input name="nom" placeholder="Autre pièce…" maxlength="60" required><button class="btn sm">Ajouter</button></form></div>`;
  const av=(S.empl[g.id]||[]).filter(e=>e.scan==='a_valider'||e.scan==='erreur').length;
  if(av)h+=`<div class="pad"><button class="btn accent wide" data-a="go" data-v="val" data-p="${j({g:g.id})}">${av} emplacement(s) à valider</button></div>`;
  return h;
}
function vScanP(){
  const g=G(V.g),p=P(V.p);if(!g||!p)return vMissing();
  let h=hdr(p.nom+' — '+g.nom,'scan',{g:g.id})+statusBar();
  const tree=emplTree(p.id);
  h+=`<div class="card"><div class="row">${p.photo_piece?`<img class="thumb" style="width:96px;height:72px" src="${photoUrl(p.photo_piece)}" alt="" data-a="zoom" data-id="${p.photo_piece}">`:''}<div class="grow"><b>Vue d'ensemble de la pièce</b><div class="small muted">${p.photo_piece?'Aide le personnel à se repérer.':'À faire en premier : une photo large de toute la pièce.'}</div></div>
    ${assets?`<label class="btn sm ${p.photo_piece?'':'primary'}">${p.photo_piece?'Changer':'Prendre'}<input type="file" accept="image/*" capture="environment" hidden data-in="ppiece" data-pc="${p.id}"></label>`:''}</div></div>`;
  if(V.add)h+=addEmplForm(g,p,tree);else h+=`<div class="pad"><button class="btn primary wide big" data-a="openAdd">+ Emplacement</button></div>`;
  if(!tree.length)h+=`<p class="pad muted">Aucun emplacement. Exemple : « Tiroir 1 », « Placard haut ».</p>`;
  for(const {e,depth} of tree){
    h+=`<div class="item" style="padding-left:${14+depth*18}px">${e.ref_photo?`<img class="thumb" src="${photoUrl(e.ref_photo)}" alt="">`:'<span class="thumb ph"></span>'}
      <div class="grow"><div>${esc(e.nom)}</div>${e.localisation?`<div class="loc">📍 ${esc(e.localisation)}</div>`:''}<div class="small">${scanChip(e)} · ${(e.photos||[]).length} photo(s)</div></div>
      <button class="btn sm" data-a="go" data-v="cap" data-p="${j({e:e.id})}">Photos</button></div>`;
  }
  return h;
}
function addEmplForm(g,p,tree){
  return `<form class="card" data-f="addEmpl" data-g="${g.id}" data-pc="${p.id}">
   <div class="chips">${EMPL.map(n=>`<button type="button" class="chip" data-a="fillName" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>
   <input name="nom" id="emplNom" placeholder="Nom de l'emplacement" maxlength="80" required autocomplete="off">
   <input name="loc" placeholder="Où exactement ? (ex. tiroir du bas, à côté de la plaque de cuisson)" maxlength="140" style="margin-top:6px">
   <p class="small muted">Rangé dans (facultatif) :</p>
   <select name="parent"><option value="">— directement dans la pièce —</option>${tree.map(({e,depth})=>`<option value="${e.id}" ${V.lastParent===e.id?'selected':''}>${'· '.repeat(depth)}${esc(e.nom)}</option>`).join('')}</select>
   <div class="row"><button type="button" class="btn" data-a="closeAdd">Annuler</button><button class="btn primary">Créer → photos</button></div></form>`;
}
function vCap(){
  const e=E(V.e);if(!e)return hdr('Photos','home')+'<p class="pad muted">Chargement…</p>';
  const p=P(e.piece_id),c=CAP[e.id]||{},busy=c.busy||0,photos=c.photos||e.photos||[],ref=c.ref||e.ref_photo;
  let h=hdr(emplPath(e),'scanP',{g:e.gite_id,p:e.piece_id});
  h+=`<div class="pad"><input placeholder="Où exactement ? (ex. tiroir du bas, à côté de la plaque de cuisson)" value="${esc(e.localisation||'')}" maxlength="140" data-in="eloc" data-e="${e.id}"></div>`;
  h+=`<p class="pad small muted">${esc(p?.nom||'')} · 1 à ${maxImgs} photos. Tiroir ouvert à fond, photo du dessus, flash si sombre. Une 2e photo de profil pour les piles.</p>`;
  h+=`<div class="photos pad">${photos.map(id=>`<div class="ph-wrap"><img src="${photoUrl(id)}" alt="" data-a="zoom" data-id="${id}">${id===ref?'<span class="tag">Référence</span>':`<button class="mini" data-a="setRef" data-e="${e.id}" data-id="${id}">Réf.</button>`}<button class="mini x" data-a="rmPhoto" data-e="${e.id}" data-id="${id}">×</button></div>`).join('')}${busy?`<div class="ph-wrap loading">Envoi… (${busy})</div>`:''}</div>`;
  if(e.scan==='a_refaire')h+=`<p class="warn"><b>Photo à refaire</b>${e.refaire_motif?' : '+esc(e.refaire_motif):''}. Supprime les mauvaises photos (×), reprends-en, puis touche « Emplacement suivant ».</p>`;
  if(!photos.length&&!busy)h+='<p class="pad muted">Aucune photo pour le moment.</p>';
  if(!assets)h+=`<p class="warn">Envoi de photos indisponible pour ton compte.</p>`;
  else h+=`<div class="pad row"><label class="btn primary big">Prendre une photo<input type="file" accept="image/*" capture="environment" hidden data-in="photos" data-e="${e.id}"></label><label class="btn big">Galerie<input type="file" accept="image/*" multiple hidden data-in="photos" data-e="${e.id}"></label></div>`;
  if(assets)h+=`<div class="card"><div class="row">${e.photo_situation?`<img class="thumb" style="width:96px;height:72px" src="${photoUrl(e.photo_situation)}" alt="" data-a="zoom" data-id="${e.photo_situation}">`:''}<div class="grow"><b>Photo de situation</b> <span class="small muted">(facultatif)</span><div class="small muted">Recule et photographie le meuble fermé, pour montrer où se trouve « ${esc(e.nom)} ». Pas utilisée pour compter.</div></div>
    <label class="btn sm">${e.photo_situation?'Changer':'Prendre'}<input type="file" accept="image/*" capture="environment" hidden data-in="psit" data-e="${e.id}"></label></div></div>`;
  h+=`<div class="pad"><label class="check"><input type="checkbox" data-in="rapide" data-e="${e.id}" ${e.rapide?'checked':''}> À vérifier à chaque contrôle rapide</label></div>`;
  if(e.scan==='valide')h+=`<p class="note">Emplacement déjà validé : les nouvelles photos servent de référence, sans nouvelle analyse.</p>`;
  h+=`<div class="bottom"><button class="btn" data-a="capDone" data-e="${e.id}" data-next="0">Fin de la pièce</button><button class="btn primary" data-a="capDone" data-e="${e.id}" data-next="1">Emplacement suivant ›</button></div>`;
  return h;
}

/* ---------- photos ---------- */
function loadImg(url){return new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=url})}
async function compress(file){
  let src,w,h,url;
  try{src=await createImageBitmap(file,{imageOrientation:'from-image'});w=src.width;h=src.height}
  catch{url=URL.createObjectURL(file);src=await loadImg(url);w=src.naturalWidth;h=src.naturalHeight}
  const k=Math.min(1,1600/Math.max(w,h)),c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);
  c.getContext('2d').drawImage(src,0,0,c.width,c.height);if(url)URL.revokeObjectURL(url);
  return await new Promise(r=>c.toBlob(r,'image/jpeg',.82));
}
async function getBlob(id){if(blobCache.has(id))return blobCache.get(id);const b=await window.invPhotoBlob(id);blobCache.set(id,b);return b}
function addPhotos(eid,files){
  const c=CAP[eid]=CAP[eid]||{busy:0};c.busy+=files.length;render();
  const run=async()=>{for(const f of files){try{
    const b=await compress(f);const r=await assets.upload(b);blobCache.set(r.id,b);
    const e=E(eid);const photos=[...(c.photos||e?.photos||[]),r.id];const ref=c.ref||e?.ref_photo||r.id;
    c.photos=photos;c.ref=ref;await doc('emplacements/'+eid).update({photos,ref_photo:ref,photos_meta:{[r.id]:now()}});
  }catch(err){console.error(err);toast('Une photo n\'a pas pu être envoyée.')}finally{c.busy--;renderSoon()}}};
  chains[eid]=(chains[eid]||Promise.resolve()).then(run).finally(()=>{if(!c.busy){c.photos=null;c.ref=null}});
  return chains[eid];
}

/* ---------- AI analysis queue ---------- */
async function runQueue(){
  if(Q.running||!sample||!imgOK||!canEdit)return;Q.running=true;Q.blocked=null;renderSoon();
  try{for(;;){
    const next=allEmpl().find(e=>e.scan==='a_analyser'&&(e.photos||[]).length&&!Q.skip.has(e.id));
    if(!next)break;Q.current=next.id;renderSoon();
    let lease;try{lease=await doc('emplacements/'+next.id).acquire({holder:tabId,ttlMs:240000})}catch{lease={acquired:true}}
    if(!lease.acquired){Q.skip.add(next.id);continue}
    const stop=await analyse(next);if(stop)break;
  }}finally{Q.running=false;Q.current=null;renderSoon()}
}
function aiPrompt(e,n){
  const g=G(e.gite_id),p=P(e.piece_id);
  const known=[...new Set((S.obj[e.gite_id]||[]).map(o=>o.nom))].slice(0,150);
  return `Tu réalises l'inventaire d'un gîte (location de vacances).
Gîte : ${g?.nom||''}. Pièce : ${p?.nom||''}. Emplacement : ${emplPath(e)}.
Les ${n} photo(s) jointes montrent TOUTES ce même emplacement, sous différents angles. Compte chaque objet physique UNE SEULE fois, même s'il apparaît sur plusieurs photos.

Règles :
- Liste chaque type d'objet visible et sa quantité.
- Sépare les variantes utiles (ex. « Couteau de table » et « Couteau à steak », « Assiette plate » et « Assiette creuse », « Verre à eau » et « Verre à vin »).
- N'invente jamais. Si des objets sont empilés, emboîtés, en vrac ou en partie cachés, donne ta meilleure estimation avec "min" et "max", et mets "confiance":"basse" avec la raison.
- "haute" = compté un par un, sans doute. "moyenne" = petit doute.
- Ne liste pas le meuble lui-même (tiroir, étagère, placard). Liste les objets mobiles (lampe, plante, cadre, coussin…).
- N'inclus PAS la nourriture, les boissons, les produits consommables (café, sucre, épices, produits d'entretien entamés) ni les affaires personnelles (brosses à dents, vêtements, sacs). Seulement l'équipement qui appartient au gîte.
- Mets "deco":true pour les objets décoratifs.
- Noms courts au singulier, en français. Réutilise si possible ces noms déjà utilisés dans ce gîte quand c'est le même objet : ${known.length?known.join(', '):'(aucun)'}.
- "categorie" parmi : ${CATS.join(', ')}.
- Si une photo est floue, trop sombre ou inexploitable, dis-le dans "remarque".

Réponds uniquement avec ce JSON :
{"objets":[{"nom":"Fourchette","categorie":"Couverts","quantite":12,"min":12,"max":12,"confiance":"haute","raison":"","deco":false}],"remarque":""}`;
}
async function analyse(e){
  try{
    const ids=(e.photos||[]).slice(0,maxImgs);const blobs=[];for(const id of ids)blobs.push(await getBlob(id));
    const res=await sample.json(aiPrompt(e,blobs.length),{images:blobs});
    const raw=Array.isArray(res?.objets)?res.objets:[];
    const props=raw.filter(x=>x&&x.nom).slice(0,80).map(x=>{const q=Math.max(0,Math.round(+x.quantite||0));const conf=['haute','moyenne','basse'].includes(x.confiance)?x.confiance:'moyenne';
      return {nom:String(x.nom).slice(0,80),categorie:CATS.includes(x.categorie)?x.categorie:'Autre',quantite:q,min:Number.isFinite(+x.min)?Math.round(+x.min):q,max:Number.isFinite(+x.max)?Math.round(+x.max):q,confiance:conf,raison:String(x.raison||'').slice(0,160),deco:!!x.deco}});
    await doc('emplacements/'+e.id).update({scan:'a_valider',propositions:props,remarque:String(res?.remarque||'').slice(0,300),analyse_le:now(),erreur:null});
    return false;
  }catch(err){
    const code=err?.code;
    const hard={not_granted:'Tu as refusé l\'accès de l\'app à Claude. Recharge la page pour réessayer.',sampling_disabled:'Claude n\'est pas disponible pour ce compte.',images_unavailable:'Envoi d\'images à Claude indisponible dans cette vue.',not_declared:'Analyse IA désactivée.',capability_disabled:'Analyse IA indisponible dans cette vue.',capability_removed:'Analyse IA indisponible dans cette vue.',session_expired:'Session expirée : reconnecte-toi à Claude.',rate_limited:'Limite d\'utilisation de Claude atteinte. Relance l\'analyse plus tard.'};
    if(hard[code]){Q.blocked=hard[code];return true}
    const msg={invalid_json:'réponse illisible',refused:'analyse refusée',empty_completion:'réponse vide',image_rejected:'photo refusée (format ou taille)',upstream_error:'erreur passagère'}[code]||'erreur inconnue';
    try{await doc('emplacements/'+e.id).update({scan:'erreur',erreur:msg})}catch{}
    Q.skip.add(e.id);return false;
  }
}

/* ---------- VALIDATION ---------- */
function valList(g){const order=orderedEmpl(g);return order.filter(e=>e.scan==='a_valider'||e.scan==='erreur')}
function draftOf(e){if(!D[e.id]||D[e.id].ts!==e.analyse_le)D[e.id]={ts:e.analyse_le,lines:(e.propositions||[]).map(x=>({...x,q0:x.quantite,statut:x.deco?'deco':'gite',sensible:false}))};return D[e.id]}
function vVal(){
  const g=G(V.g);if(!g)return vMissing();
  let h=hdr('À valider — '+g.nom,'home')+statusBar();
  const list=valList(g.id),pend=(S.empl[g.id]||[]).filter(e=>e.scan==='a_analyser').length;
  if(!list.length)return h+`<p class="pad muted">Rien à valider.${pend?` ${pend} emplacement(s) en attente d'analyse.`:''}</p>`;
  const e=list.find(x=>x.id===V.e)||list[0],p=P(e.piece_id),dr=draftOf(e);
  h+=`<p class="pad small muted">${list.length} à valider · ${esc(p?.nom||'')}</p><h2 class="pad">${esc(emplPath(e))}</h2>`;
  h+=`<div class="photos pad">${(e.photos||[]).map(id=>`<img src="${photoUrl(id)}" alt="" data-a="zoom" data-id="${id}">`).join('')}${e.photo_situation?`<div class="ph-wrap"><img src="${photoUrl(e.photo_situation)}" alt="" data-a="zoom" data-id="${e.photo_situation}"><span class="tag">Situation</span></div>`:''}</div>`;
  if(e.scan==='erreur')h+=`<p class="warn">Analyse impossible : ${esc(e.erreur||'erreur inconnue')}. Relance l'IA ou ajoute les objets à la main.</p>`;
  if(e.remarque)h+=`<p class="note">IA : ${esc(e.remarque)}</p>`;
  if(e.scan!=='erreur'&&!dr.lines.length)h+=`<p class="pad muted">L'IA n'a trouvé aucun objet. Emplacement vide ? Ajoute les objets à la main si besoin.</p>`;
  h+=`<p class="pad small muted">Vert = sûr · jaune = petit doute · orange = à vérifier.</p>`;
  h+=dr.lines.map((l,i)=>lineHtml(e.id,l,i)).join('');
  h+=`<div class="pad row"><button class="btn" data-a="addLine" data-e="${e.id}">+ Objet</button><button class="btn" data-a="reAnalyse" data-e="${e.id}">Relancer l'IA</button></div>
  <div class="pad"><button class="btn danger wide" data-a="refaire" data-e="${e.id}">Photo à refaire (prévenir sur place)</button></div>`;
  h+=`<div class="pad"><label class="check"><input type="checkbox" data-in="rapide" data-e="${e.id}" ${e.rapide?'checked':''}> À vérifier à chaque contrôle rapide</label></div>`;
  h+=datalist(g.id);
  h+=`<div class="bottom"><button class="btn" data-a="valSkip" data-e="${e.id}">Passer</button><button class="btn primary" data-a="valOk" data-e="${e.id}">Valider ›</button></div>`;
  return h;
}
function lineHtml(eid,l,i){
  const conf=l.confiance||'moyenne',a=`data-e="${eid}" data-i="${i}"`;
  return `<div class="line conf-${conf}${l.del?' del':''}">
   <div class="row"><input class="grow" value="${esc(l.nom)}" placeholder="Nom de l'objet" data-in="lnom" ${a} list="names"><button class="mini x" data-a="delLine" ${a} aria-label="Supprimer">${l.del?'↺':'×'}</button></div>
   <div class="row"><div class="step"><button data-a="lq" ${a} data-d="-1">−</button><input type="number" inputmode="numeric" min="0" value="${l.quantite}" data-in="lqty" ${a}><button data-a="lq" ${a} data-d="1">+</button></div>
    <select data-in="lstat" ${a}>${['gite','deco','a_vendre'].map(s=>`<option value="${s}" ${l.statut===s?'selected':''}>${STATUTS[s]}</option>`).join('')}</select>
    <label class="check small"><input type="checkbox" data-in="lsens" ${a} ${l.sensible?'checked':''}>Sensible</label></div>
   <div class="small muted">${esc(l.categorie||'Autre')}${l.q0!=null?` · confiance ${esc(conf)}`:' · ajout manuel'}${(l.min!=null&&l.max!=null&&l.min!==l.max)?` · entre ${l.min} et ${l.max}`:''}${l.raison?' · '+esc(l.raison):''}</div></div>`;
}

/* ---------- INVENTAIRE ---------- */
function vInv(){
  const g=G(V.g);if(!g)return vMissing();
  let h=hdr('Inventaire — '+g.nom,'home');
  const q=(V.q||'').trim().toLowerCase(),f=V.f||'tout',filt=q||f!=='tout';
  h+=`<div class="pad"><button class="btn wide" data-a="pdf" data-g="${g.id}">Exporter l'inventaire en PDF (avec photos)</button></div>`;
  h+=`<div class="pad"><input type="search" placeholder="Rechercher un objet ou un emplacement…" value="${esc(V.q||'')}" data-q="1"></div>`;
  h+=`<div class="pad chips">${['tout','compter','a_vendre','deco','sensible'].map(x=>`<button class="chip ${f===x?'on':''}" data-a="invf" data-f="${x}">${{tout:'Tout',compter:'À compter',a_vendre:'À vendre',deco:'Déco',sensible:'Sensibles'}[x]}</button>`).join('')}</div>`;
  let shown=0;
  for(const p of piecesOf(g.id)){
    let ph='';
    for(const {e,depth} of emplTree(p.id)){
      let objs=objOfEmpl(e.id);const em=q&&(e.nom.toLowerCase().includes(q)||p.nom.toLowerCase().includes(q));
      if(q&&!em)objs=objs.filter(o=>String(o.nom).toLowerCase().includes(q)||String(objLoc(o)).toLowerCase().includes(q));
      if(f!=='tout')objs=objs.filter(o=>f==='sensible'?o.sensible:f==='compter'?(o.a_compter&&!o.quantite):o.statut===f);
      if(filt&&!objs.length&&!(em&&f==='tout'))continue;
      shown++;
      const pl=[...(e.photos||[]).map(id=>({id,t:id===e.ref_photo?'Référence':'Comptage',d:photoDate(e,id)})),...(e.photo_situation?[{id:e.photo_situation,t:'Situation',d:e.photo_situation_le||e.cree_le}]:[])];
      ph+=`<div class="empl" style="margin-left:${14+depth*14}px"><div class="empl-h">
        <div class="grow"><b>${esc(e.nom)}</b>${e.localisation?`<div class="loc">📍 ${esc(e.localisation)}</div>`:''}<div class="small">${scanChip(e)}${e.valide_le?' · validé le '+fmtDate(e.valide_le):''}${e.rapide?' <span class="chip-s">contrôle rapide</span>':''}</div></div>
        ${canEdit?`<button class="mini" data-a="emplMenu" data-e="${e.id}" aria-label="Options">⋯</button>`:''}</div>
        ${pl.length?`<div class="photos sm">${pl.map(x=>`<div class="ph-wrap"><img loading="lazy" src="${photoUrl(x.id)}" alt="" data-a="zoom" data-id="${x.id}"><span class="cap">${x.t} · ${fmtDate(x.d)}</span></div>`).join('')}</div>`:''}
        ${objs.map(objRow).join('')||'<div class="small muted">Aucun objet.</div>'}
        ${canEdit&&V.addObj===e.id?`<form class="row" data-f="addObj" data-e="${e.id}"><input name="nom" placeholder="Objet" required list="names"><input name="q" class="n" type="number" value="1" min="1"><button class="btn sm primary">OK</button></form>`:''}</div>`;
    }
    if(ph)h+=`<h3 class="pad">${esc(p.nom)}</h3>`+ph;
  }
  if(!shown)h+=`<p class="pad muted">${filt?'Aucun résultat.':'Inventaire vide. Utilise « Scan & inventaire ».'}</p>`;
  return h+datalist(g.id);
}
function lieuThumb(o){return o.photo_lieu?`<img class="othumb lieu" loading="lazy" title="Où il se trouve" src="${photoUrl(o.photo_lieu)}" alt="" data-a="zoom" data-id="${o.photo_lieu}">`:''}
function objThumb(o){if(o.photo_objet)return `<img class="othumb" loading="lazy" src="${photoUrl(o.photo_objet)}" alt="" data-a="zoom" data-id="${o.photo_objet}">`+lieuThumb(o);return canEdit&&assets?`<label class="ocam" title="Photo de l'objet">Photo<input type="file" accept="image/*" capture="environment" hidden data-in="pobj" data-o="${o.id}"></label>`:''}
function objLoc(o){const e=E(o.emplacement_id);if(!e)return'';const p=P(e.piece_id);return o.localisation||e.localisation||[p?.nom,emplPath(e)].filter(Boolean).join(' › ')}
function objRow(o){
  return `<div class="obj">${objThumb(o)}<span class="grow">${esc(o.nom)}<span class="loc" style="display:block;font-size:12px">📍 ${esc(objLoc(o))}</span>${o.a_compter&&!o.quantite?' <span class="chip-s bad-s">à compter</span>':''}${o.statut&&o.statut!=='gite'?` <span class="chip-s">${STATUTS[o.statut]}${o.prix?' · '+esc(o.prix)+' €':''}</span>`:''}${o.sensible?' <span class="chip-s warn-s">sensible</span>':''}</span>
  ${canEdit?`<div class="step sm"><button data-a="oq" data-o="${o.id}" data-g="${o.gite_id}" data-d="-1">−</button><b>${o.quantite}</b><button data-a="oq" data-o="${o.id}" data-g="${o.gite_id}" data-d="1">+</button></div><button class="mini" data-a="objMenu" data-o="${o.id}" data-g="${o.gite_id}" aria-label="Options">⋯</button>`:`<b>${o.quantite}</b>`}</div>`;
}

/* ---------- CONTRÔLE ---------- */
function eligible(g){return orderedEmpl(g).filter(e=>objOfEmpl(e.id).length)}
function rapideSet(g){return eligible(g).filter(e=>e.rapide||objOfEmpl(e.id).some(o=>o.sensible||o.statut==='a_vendre'))}
function vCtrlNew(){
  const g=G(V.g);if(!g)return vMissing();
  const all=eligible(g.id),rap=rapideSet(g.id);
  let h=hdr('Contrôle — '+g.nom,'home');
  if(!all.length)return h+'<p class="pad muted">Aucun objet validé dans ce gîte. Fais d\'abord l\'inventaire.</p>';
  h+=`<section class="card"><h2>Contrôle rapide</h2><p class="muted small">Après chaque départ. Emplacements marqués « contrôle rapide », objets sensibles et déco à vendre.</p>
    ${rap.length?`<button class="btn primary big wide" data-a="startCtrl" data-g="${g.id}" data-t="rapide">Commencer · ${rap.length} emplacement(s)</button>`:'<p class="note">Aucun emplacement marqué pour le contrôle rapide. Marque-les dans l\'inventaire (menu ⋯ d\'un emplacement).</p>'}</section>
  <section class="card"><h2>Contrôle complet</h2><p class="muted small">Tous les emplacements. Une fois par mois ou après un séjour à problème.</p>
    <button class="btn big wide" data-a="startCtrl" data-g="${g.id}" data-t="complet">Commencer · ${all.length} emplacement(s)</button></section>`;
  return h;
}
const C=id=>allCtrl().find(c=>c.id===id);
function nextEmpl(c,after){const ids=c.empl_ids||[],r=c.resultats||{};const i=after?ids.indexOf(after):-1;for(let k=1;k<=ids.length;k++){const id=ids[(i+k+ids.length)%ids.length];if(!r[id]&&E(id))return id}return null}
function vCtrl(){
  const c=C(V.c);if(!c)return hdr('Contrôle','home')+'<p class="pad muted">Chargement…</p>';
  const g=G(c.gite_id),ids=(c.empl_ids||[]).filter(id=>E(id)),r=c.resultats||{},done=ids.filter(id=>r[id]).length;
  const an=allAnom().filter(a=>a.controle_id===c.id);
  let h=hdr((c.type==='rapide'?'Contrôle rapide':'Contrôle complet')+' — '+(g?.nom||''),'home');
  h+=`<div class="pad"><b>${done}/${ids.length}</b> emplacements vérifiés · ${an.length} anomalie(s)<div class="prog"><i style="width:${ids.length?done/ids.length*100:0}%"></i></div></div>`;
  h+=clientBlock(clientDecls(c.gite_id).filter(a=>!a.emplacement_id||!ids.includes(a.emplacement_id)),c.id);
  for(const p of piecesOf(c.gite_id)){
    const pi=ids.filter(id=>E(id)?.piece_id===p.id);if(!pi.length)continue;const pd=pi.filter(id=>r[id]).length,pa=pi.filter(id=>r[id]==='anomalie').length;
    const first=pi.find(id=>!r[id])||pi[0];
    h+=`<button class="item" data-a="go" data-v="card" data-p="${j({c:c.id,e:first})}"><span>${p.photo_piece?`<img class="thumb" style="vertical-align:middle;margin-right:8px" src="${photoUrl(p.photo_piece)}" alt="">`:''}${esc(p.nom)}</span><span class="small ${pa?'':'muted'}">${pa?`<span class="chip-s bad-s">${pa} anomalie(s)</span> `:''}${pd}/${pi.length} ${pd===pi.length?'✓':'›'}</span></button>`;
  }
  const nx=nextEmpl(c);
  h+=`<div class="bottom">${nx?`<button class="btn" data-a="endCtrl" data-c="${c.id}">Terminer</button><button class="btn primary" data-a="go" data-v="card" data-p="${j({c:c.id,e:nx})}">${done?'Continuer':'Commencer'} ›</button>`:`<button class="btn primary big" data-a="endCtrl" data-c="${c.id}">Terminer le contrôle</button>`}</div>`;
  return h;
}
function vCard(){
  const c=C(V.c),e=E(V.e);if(!c||!e)return hdr('Contrôle','home')+'<p class="pad muted">Chargement…</p>';
  const ids=(c.empl_ids||[]).filter(id=>E(id)),r=c.resultats||{},done=ids.filter(id=>r[id]).length,p=P(e.piece_id);
  const pi=ids.filter(id=>E(id)?.piece_id===e.piece_id),pd=pi.filter(id=>r[id]).length;
  const objs=objOfEmpl(e.id),flags=allAnom().filter(a=>a.controle_id===c.id&&a.emplacement_id===e.id);
  let h=hdr(emplPath(e),'ctrl',{c:c.id});
  h+=`<div class="pad small muted">${esc(p?.nom||'')} ${pd}/${pi.length} · Total ${done}/${ids.length}<div class="prog"><i style="width:${ids.length?done/ids.length*100:0}%"></i></div></div>`;
  if(e.localisation)h+=`<p class="pad loc">📍 ${esc(e.localisation)}</p>`;
  const sit=e.photo_situation||p?.photo_piece;
  if(sit)h+=`<div class="pad"><button class="btn sm" data-a="zoom" data-id="${sit}">Où se trouve cet emplacement ?</button></div>`;
  if(e.ref_photo)h+=`<img class="refimg" src="${photoUrl(e.ref_photo)}" alt="Photo de référence" data-a="zoom" data-id="${e.ref_photo}">`;
  else h+='<p class="pad muted">Pas de photo de référence.</p>';
  h+=clientBlock(clientDecls(e.gite_id,e.id),c.id);
  if(r[e.id])h+=`<p class="info">Déjà vérifié : ${r[e.id]==='ok'?'conforme':'anomalie signalée'}.</p>`;
  h+=`<p class="pad small muted">Compare avec la photo. Touche un objet pour signaler un problème.</p><ul class="clist">${objs.map(o=>{const fl=flags.filter(a=>a.objet_id===o.id);return `<li class="${fl.length?'flag':''}" data-a="signal" data-c="${c.id}" data-e="${e.id}" data-o="${o.id}"><span style="display:flex;gap:8px;align-items:center">${o.photo_objet?`<img class="othumb" src="${photoUrl(o.photo_objet)}" alt="">`:''}${o.photo_lieu?`<img class="othumb lieu" src="${photoUrl(o.photo_lieu)}" alt="">`:''}<span>${esc(o.nom)}${o.localisation?`<span class="loc" style="display:block;font-size:12px">📍 ${esc(o.localisation)}</span>`:''}</span>${fl.length?' · '+esc(fl.map(a=>a.type).join(', ')):''}</span><b>${o.quantite}</b></li>`}).join('')}</ul>`;
  const other=flags.filter(a=>!a.objet_id);if(other.length)h+=`<p class="note">${other.map(a=>esc(a.type+(a.commentaire?' : '+a.commentaire:''))).join('<br>')}</p>`;
  h+=`<div class="pad"><button class="btn wide" data-a="signal" data-c="${c.id}" data-e="${e.id}" data-o="">Autre problème (objet absent de la liste, panne…)</button></div>`;
  h+=`<div class="bottom">${flags.length?`<button class="btn primary big" data-a="emplDone" data-c="${c.id}" data-e="${e.id}" data-r="anomalie">Emplacement suivant ›</button>`:`<button class="btn" data-a="emplDone" data-c="${c.id}" data-e="${e.id}" data-r="skip">Passer</button><button class="btn primary big" data-a="emplDone" data-c="${c.id}" data-e="${e.id}" data-r="ok">Tout est OK ✓</button>`}</div>`;
  return h;
}
function signalSheet(cid,eid,oid){
  const e=E(eid),o=oid?O(e.gite_id,oid):null;
  return `<form class="sheet" data-f="anom" data-c="${cid}" data-e="${eid}" data-o="${oid||''}"><h2>${o?esc(o.nom)+` <span class="muted small">(attendu : ${o.quantite})</span>`:'Autre problème'}</h2>
   ${o?'':'<input name="nom" placeholder="Objet ou élément concerné (ex. lampe, store)" maxlength="80">'}
   <div class="types">${ANOM.map((t,i)=>`<label><input type="radio" name="type" value="${esc(t)}" ${i===0?'checked':''}> ${esc(t)}</label>`).join('')}</div>
   <p class="small muted">Quantité concernée (pour « Quantité différente » : quantité constatée)</p>
   <div class="step"><button type="button" data-a="sq" data-d="-1">−</button><input name="q" type="number" min="0" value="1" inputmode="numeric"><button type="button" data-a="sq" data-d="1">+</button></div>
   <textarea name="com" rows="2" placeholder="Commentaire (facultatif)" style="margin-top:8px"></textarea>
   ${assets?'<label class="btn wide" style="margin-top:8px">Ajouter une photo (facultatif)<input type="file" name="photo" accept="image/*" capture="environment" hidden data-in="sphoto"></label><p class="small muted" id="sphotoName"></p>':''}
   <div class="row"><button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn primary">Enregistrer</button></div></form>`;
}

/* ---------- ANOMALIES ---------- */
function vAnom(){
  let h=hdr('Anomalies','home');const fg=V.g||'';
  if(canEdit)h+=`<div class="pad"><button class="btn wide" data-a="decl" data-g="${fg}">+ Déclaration client</button></div>`;
  h+=`<div class="pad chips"><button class="chip ${!fg?'on':''}" data-a="anomf" data-g="">Tous</button>${S.gites.map(g=>`<button class="chip ${fg===g.id?'on':''}" data-a="anomf" data-g="${g.id}">${esc(g.nom)}</button>`).join('')}</div>`;
  const list=allAnom().filter(a=>(!fg||a.gite_id===fg)).sort((a,b)=>String(b.cree_le).localeCompare(String(a.cree_le)));
  const open=list.filter(a=>a.statut==='ouverte'),closed=list.filter(a=>a.statut!=='ouverte').slice(0,20);
  if(!open.length)h+='<p class="pad muted">Aucune anomalie en attente.</p>';
  h+=open.map(anomCard).join('');
  if(closed.length)h+=`<h3 class="pad">Résolues récemment</h3>`+closed.map(a=>`<div class="pad small muted">${fmtDate(a.resolue_le)} · ${esc(G(a.gite_id)?.nom||'')} · ${esc(a.objet_nom||'')} · ${esc(a.type)} → ${esc(a.resolution||'')}</div>`).join('');
  return h;
}
function anomCard(a){
  const e=E(a.emplacement_id),o=a.objet_id?O(a.gite_id,a.objet_id):null,n=+a.quantite||0;
  let acts='';
  if(canEdit){
    acts+=`<button class="btn sm" data-a="resolve" data-id="${a.id}" data-m="regle">Réglé / remplacé</button>`;
    if(o&&a.type==='Quantité différente')acts+=`<button class="btn sm" data-a="resolve" data-id="${a.id}" data-m="set">Inventaire = ${n}</button>`;
    else if(o&&a.type!=='Déplacé'&&n>0)acts+=`<button class="btn sm" data-a="resolve" data-id="${a.id}" data-m="minus">Retirer ${n} de l'inventaire</button>`;
    acts+=`<button class="btn sm" data-a="resolve" data-id="${a.id}" data-m="ignore">Ignorer</button>`;
  }
  return `<div class="anom"><div class="row"><b class="grow">${esc(a.objet_nom||'—')} · ${esc(a.type)}${n?' · '+n:''} ${a.source==='client'?`<span class="chip-s">${a.canal==='appli_voyageur'?'voyageur · appli':'client'}</span>`:''}${a.a_confirmer?' <span class="chip-s warn-s">à confirmer</span>':''}${a._pending?' <span class="chip-s warn-s">en attente d\'envoi</span>':''}</b>${a.photo?`<img class="thumb" src="${photoUrl(a.photo)}" data-a="zoom" data-id="${a.photo}" alt="">`:''}</div>
   <div class="small muted">${esc(G(a.gite_id)?.nom||'')} · ${esc(P(a.piece_id)?.nom||'')} · ${e?esc(emplPath(e))+' · ':''}${fmtDate(a.cree_le)}${o?` · inventaire : ${o.quantite}`:''}</div>
   ${a.commentaire?`<p class="small">${esc(a.commentaire)}</p>`:''}${acts?`<div class="row">${acts}</div>`:''}</div>`;
}

/* ---------- EXPORT PDF ---------- */
const photoDate=(e,id)=>e.photos_meta?.[id]||e.cree_le;
function loadJsPdf(){if(window.jspdf?.jsPDF)return Promise.resolve(true);return new Promise(res=>{const sc=document.createElement('script');sc.src='vendor/jspdf-4.2.1.umd.min.js';sc.onload=()=>res(!!window.jspdf?.jsPDF);sc.onerror=()=>res(false);document.head.appendChild(sc)})}
async function imgData(id,max=700){const b=await getBlob(id);let src,w,h,url;try{src=await createImageBitmap(b,{imageOrientation:'from-image'});w=src.width;h=src.height}catch{url=URL.createObjectURL(b);src=await loadImg(url);w=src.naturalWidth;h=src.naturalHeight}
  const k=Math.min(1,max/Math.max(w,h)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));c.getContext('2d').drawImage(src,0,0,c.width,c.height);if(url)URL.revokeObjectURL(url);return {data:c.toDataURL('image/jpeg',.65),w:c.width,h:c.height}}
const pdfTxt=s=>String(s??'').replace(/›/g,'>').replace(/•/g,'-').replace(/[—–]/g,'-').replace(/[’‘]/g,"'").replace(/[“”]/g,'"').replace(/…/g,'...').replace(/[\u00A0\u2000-\u200B\u202F]/g,' ').replace(/[^\x00-\xFF€]/g,'');
function dFR(iso){if(!iso)return'-';const d=new Date(iso),p=n=>String(n).padStart(2,'0');return `${p(d.getDate())}/${p(d.getMonth()+1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`}
async function exportPdf(gid,btn){
  const g=G(gid);if(!g)return;if(!downloads){toast('Téléchargement indisponible ici.');return}
  const label=btn.textContent;btn.disabled=true;btn.textContent='Préparation du PDF…';
  try{
    if(!await loadJsPdf()){toast('Module PDF indisponible. Vérifie ta connexion.');return}
    const doc=new window.jspdf.jsPDF({unit:'mm',format:'a4'}),W=210,H=297,M=14;let y=M;
    const ensure=hh=>{if(y+hh>H-M){doc.addPage();y=M}};
    const T=(s,size=10,bold=false,grey=20,indent=0)=>{doc.setFont('helvetica',bold?'bold':'normal');doc.setFontSize(size);doc.setTextColor(grey);const lh=size*0.42;const lines=doc.splitTextToSize(pdfTxt(s),W-2*M-indent);ensure(lines.length*lh+1);doc.text(lines,M+indent,y+lh*0.8);y+=lines.length*lh+1.2};
    const pieces=piecesOf(gid),emps=orderedEmpl(gid),objsAll=(S.obj[gid]||[]).filter(o=>ACTIFS.includes(o.statut||'gite'));
    let total=0;for(const p of pieces)if(p.photo_piece)total++;for(const e of emps)total+=(e.photos||[]).length+(e.photo_situation?1:0);
    let done=0;const tick=()=>{done++;btn.textContent=`PDF : photo ${done}/${total}…`};
    async function row(items,tw=42){
      const got=[];for(const it of items){try{got.push({...it,...await imgData(it.id)})}catch{got.push({...it,err:true})}tick()}
      const per=Math.floor((W-2*M+3)/(tw+3));
      for(let i=0;i<got.length;i+=per){const chunk=got.slice(i,i+per);const hs=chunk.map(x=>x.err?10:Math.min(tw*1.3,tw*x.h/x.w));const rh=Math.max(...hs)+8;ensure(rh);
        chunk.forEach((x,k)=>{const x0=M+k*(tw+3);if(x.err){doc.setFontSize(8);doc.setTextColor(150);doc.text('photo indisponible',x0,y+5)}else{const ih=hs[k],iw=Math.min(tw,ih*x.w/x.h);doc.addImage(x.data,'JPEG',x0,y,iw,ih)}doc.setFont('helvetica','normal');doc.setFontSize(7);doc.setTextColor(90);doc.text(pdfTxt(x.cap),x0,y+hs[k]+3.5,{maxWidth:tw})});
        y+=rh}
    }
    T('Inventaire - '+g.nom,20,true);
    T(`Document établi le ${dFR(now())} · ${pieces.length} pièce(s) · ${emps.length} emplacement(s) · ${objsAll.reduce((s,o)=>s+(+o.quantite||0),0)} objet(s)`,10,false,90);
    T('Chaque photo porte la date à laquelle elle a été prise dans l\'application. Les quantités sont celles validées à la date indiquée.',9,false,110);y+=4;
    for(const p of pieces){const list=emplTree(p.id);if(!list.length&&!p.photo_piece)continue;
      ensure(30);y+=3;doc.setDrawColor(200);doc.line(M,y,W-M,y);y+=3;T(p.nom,15,true);
      if(p.photo_piece)await row([{id:p.photo_piece,cap:'Vue d\'ensemble · '+dFR(p.photo_piece_le||p.cree_le)}],90);
      for(const {e,depth} of list){
        const objs=objOfEmpl(e.id);ensure(16);y+=2;
        T(emplPath(e),11,true,20,depth*4);
        if(e.localisation)T('Où : '+e.localisation,9,false,60,depth*4);
        T(e.valide_le?`Validé le ${dFR(e.valide_le)}`:'Pas encore validé',8,false,110,depth*4);
        const items=[...(e.photos||[]).map(id=>({id,cap:(id===e.ref_photo?'Référence':'Comptage')+' · '+dFR(photoDate(e,id))})),...(e.photo_situation?[{id:e.photo_situation,cap:'Situation · '+dFR(e.photo_situation_le||e.cree_le)}]:[])];
        if(items.length)await row(items);
        const op=objs.flatMap(o=>[...(o.photo_objet?[{id:o.photo_objet,cap:`${o.nom} : ${o.quantite}`}]:[]),...(o.photo_lieu?[{id:o.photo_lieu,cap:`${o.nom} - emplacement`}]:[])]);if(op.length){total+=op.length;await row(op,28)}
        if(!objs.length)T('Aucun objet enregistré.',9,false,110,depth*4+2);
        for(const o of objs)T(`• ${o.nom} : ${o.quantite}${o.statut&&o.statut!=='gite'?' ('+STATUTS[o.statut]+(o.prix?', '+o.prix+' EUR':'')+')':''}${o.sensible?' - sensible':''}`,10,false,30,depth*4+2);
      }
    }
    const n=doc.getNumberOfPages();for(let i=1;i<=n;i++){doc.setPage(i);doc.setFontSize(8);doc.setTextColor(140);doc.text(pdfTxt(`${g.nom} · inventaire du ${dFR(now()).slice(0,10)} · page ${i}/${n}`),W/2,H-6,{align:'center'})}
    const fname=`Inventaire ${g.nom} ${new Date().toISOString().slice(0,10)}.pdf`.replace(/[\\/:*?"<>|]/g,'-');
    btn.textContent='Enregistrement…';
    try{await downloads.save({filename:fname,data:doc.output('blob')});toast('PDF enregistré')}catch(e){if(e?.code!=='declined')toast('Téléchargement impossible.')}
  }catch(err){console.error(err);toast('Erreur pendant la création du PDF.')}
  finally{btn.disabled=false;btn.textContent=label}
}

/* ---------- BOUTIQUE ---------- */
function vShop(){
  let h=hdr('Boutique déco','home');const fg=V.g||'',t=V.t||'vente';
  h+=`<div class="pad chips"><button class="chip ${!fg?'on':''}" data-a="shopf" data-g="">Tous</button>${S.gites.map(g=>`<button class="chip ${fg===g.id?'on':''}" data-a="shopf" data-g="${g.id}">${esc(g.nom)}</button>`).join('')}</div>`;
  const items=S.gites.flatMap(g=>S.obj[g.id]||[]).filter(o=>o.statut==='a_vendre'&&(!fg||o.gite_id===fg)&&(+o.quantite||0)>0);
  const ventes=S.ventes.filter(v=>!fg||v.gite_id===fg);
  const val=items.reduce((s,o)=>s+(+o.prix||0)*(+o.quantite||0),0),ca=ventes.reduce((s,v)=>s+(+v.prix||0),0);
  h+=`<div class="kpi"><div><b>${items.length}</b><span>en vente</span></div><div><b>${fmtEur(val)||'0 €'}</b><span>valeur affichée</span></div><div><b>${fmtEur(ca)||'0 €'}</b><span>vendu (${ventes.length})</span></div></div>`;
  h+=`<div class="pad chips"><button class="chip ${t==='vente'?'on':''}" data-a="shopt" data-t="vente">En vente</button><button class="chip ${t==='ventes'?'on':''}" data-a="shopt" data-t="ventes">Historique des ventes</button></div>`;
  if(t==='vente'){
    if(!items.length)h+='<p class="pad muted">Aucun objet à vendre. Pour en ajouter : Inventaire → ⋯ sur un objet → Statut « À vendre ».</p>';
    for(const o of items){const e=E(o.emplacement_id),img=o.photo_vente||o.photo_objet||e?.ref_photo;
      h+=`<div class="card shopi">${img?`<img src="${photoUrl(img)}" alt="" data-a="zoom" data-id="${img}">`:''}${o.photo_lieu?`<img src="${photoUrl(o.photo_lieu)}" alt="Emplacement" title="Où il se trouve" data-a="zoom" data-id="${o.photo_lieu}">`:''}<div class="grow"><b>${esc(o.nom)}</b> <span class="muted small">réf. ${esc(o.ref||'—')}</span>
        <div><b>${esc(fmtEur(o.prix)||'Prix à fixer')}</b> · ${o.quantite} dispo</div>
        <div class="small muted">${esc(G(o.gite_id)?.nom||'')} · ${esc(P(o.piece_id)?.nom||'')} · ${esc(emplPath(e))}</div>${o.description?`<div class="small">${esc(o.description)}</div>`:''}
        <div class="row">${canWrite?`<button class="btn sm primary" data-a="sell" data-o="${o.id}" data-g="${o.gite_id}">Vendu</button>`:''}${canEdit?`<button class="btn sm" data-a="objMenu" data-o="${o.id}" data-g="${o.gite_id}">Fiche</button>`:''}<button class="btn sm" data-a="label" data-o="${o.id}" data-g="${o.gite_id}">QR</button></div></div></div>`}
  }else{
    if(!ventes.length)h+='<p class="pad muted">Aucune vente enregistrée.</p>';
    h+=ventes.map(v=>`<div class="item"><span class="grow">${esc(v.nom)} ×${v.qte} <span class="muted small">· ${esc(G(v.gite_id)?.nom||'')} · ${v.source==='client_qr'?'via QR':'sur place'}</span></span><span><b>${esc(fmtEur(v.prix))}</b> <span class="small muted">${fmtDate(v.date)}</span></span></div>`).join('');
  }
  return h;
}
function sellSheet(o){return `<form class="sheet" data-f="sell" data-o="${o.id}" data-g="${o.gite_id}"><h2>Vendu : ${esc(o.nom)}</h2><p class="small muted">En stock : ${o.quantite}${o.prix?' · prix affiché '+fmtEur(o.prix):''}</p>
  <p class="small muted">Quantité vendue</p><div class="step"><button type="button" data-a="sq" data-d="-1">−</button><input name="q" type="number" min="1" max="${o.quantite}" value="1" inputmode="numeric"><button type="button" data-a="sq" data-d="1">+</button></div>
  <p class="small muted">Montant total encaissé (€)</p><input name="prix" type="number" step="0.01" min="0" value="${esc(o.prix??'')}">
  <p class="small muted">Origine</p><select name="src"><option value="sur_place">Vente sur place</option><option value="client_qr">Client via QR / message</option></select>
  <div class="row"><button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn primary">Enregistrer la vente</button></div></form>`}
async function recordSale(o,q,prix,src){
  q=Math.max(1,Math.min(+o.quantite||0,q));const nq=(+o.quantite||0)-q;
  await doc('objets/'+o.id).update({quantite:nq,...(nq===0?{statut:'vendu'}:{})});
  await col('ventes').doc().set({objet_id:o.id,gite_id:o.gite_id,nom:o.nom,ref:o.ref||null,qte:q,prix:prix===''||prix==null?null:Math.max(0,+prix),prix_achat:o.prix_achat??null,source:src,date:now(),par:myId});
  await col('mouvements').doc().set({objet_id:o.id,gite_id:o.gite_id,delta:-q,raison:'vente',date:now(),par:myId});
}

/* ---------- QR CLIENTS ---------- */
function vQr(){
  const g=G(V.g);if(!g)return vMissing();
  let h=hdr('QR clients — '+g.nom,'home');
  const ok=!!contactLink('x'),n=(S.obj[g.id]||[]).filter(o=>o.statut==='a_vendre'&&o.quantite>0).length;
  h+=`<p class="pad small muted">Le client scanne avec l'appareil photo de son téléphone. ${({sms:'Un SMS',email:'Un e-mail'})[S.cfg.canal]||'WhatsApp'} s'ouvre avec un message prêt. Il ajoute ses photos et envoie. Aucun compte nécessaire. Tu reçois le message, puis tu l'enregistres ici avec « Déclaration client ».</p>`;
  if(!ok)return h+`<p class="warn">Indique d'abord ton numéro WhatsApp ou ton e-mail.</p><div class="pad"><button class="btn primary wide" data-a="go" data-v="cfg">Réglages</button></div>`;
  h+=`<section class="card poster"><h2>Un souci ? Un objet cassé ?</h2><div class="qr">${qrSvg(contactLink(msgSignal(g)))}</div></section>
  <section class="card poster"><h2>Une déco vous plaît ?</h2><div class="qr">${qrSvg(contactLink(msgBuy(g)))}</div></section>
  <div class="pad"><button class="btn primary wide" data-a="dlPoster" data-g="${g.id}">Télécharger les 2 affiches (A4)</button></div>
  <div class="pad"><button class="btn wide" data-a="dlLabels" data-g="${g.id}" ${n?'':'disabled'}>Télécharger les étiquettes des ${n} déco(s) à vendre</button></div>
  <p class="pad small muted">Teste chaque QR avec ton téléphone avant d'imprimer. Si tu changes un prix, retélécharge l'étiquette.</p>`;
  return h;
}

/* ---------- RÉGLAGES ---------- */
function vCfg(){
  const c=S.cfg||{};
  return hdr('Réglages','home')+`<form class="card" data-f="cfg"><h2>Contact pour les QR clients</h2>
   <p class="small muted">Canal</p><select name="canal">${[['whatsapp','WhatsApp (photos faciles)'],['sms','SMS'],['email','E-mail']].map(([k,v])=>`<option value="${k}" ${(c.canal||'whatsapp')===k?'selected':''}>${v}</option>`).join('')}</select>
   <p class="small muted">Numéro (format international, ex. +32 470 12 34 56)</p><input name="tel" type="tel" value="${esc(c.tel||'')}" placeholder="+32…">
   <p class="small muted">E-mail (si canal e-mail)</p><input name="email" type="email" value="${esc(c.email||'')}">
   <div class="row"><button class="btn primary">Enregistrer</button></div>
   <p class="small muted">Après un changement, retélécharge et réimprime les affiches et étiquettes.</p></form>`;
}

/* ---------- DÉCLARATION CLIENT ---------- */
function declOptions(g){const out=[];for(const p of piecesOf(g))for(const {e} of emplTree(p.id))for(const o of objOfEmpl(e.id))out.push(`<option value="${o.id}">${esc(p.nom)} · ${esc(o.nom)}${o.statut==='a_vendre'?' ('+esc(fmtEur(o.prix)||'à vendre')+')':''}</option>`);return out.join('')}
function declSheet(g){
  if(!g)return '<div class="sheet"><p>Crée d\'abord un gîte.</p><button class="btn" data-a="closeModal">Fermer</button></div>';
  return `<form class="sheet" data-f="decl"><h2>Déclaration client</h2><p class="small muted">À partir d'un message WhatsApp, SMS ou e-mail reçu.</p>
   <select name="g" data-in="declg">${S.gites.map(x=>`<option value="${x.id}" ${x.id===g?'selected':''}>${esc(x.nom)}</option>`).join('')}</select>
   <div class="types"><label><input type="radio" name="nature" value="Achat"> Achat d'une déco</label>${DECL_TYPES.map((t,i)=>`<label><input type="radio" name="nature" value="${esc(t)}" ${i===0?'checked':''}> ${esc(t)}</label>`).join('')}</div>
   <p class="small muted">Objet concerné</p><select name="o" id="declObj"><option value="">— Autre / pas dans la liste —</option>${declOptions(g)}</select>
   <input name="nom" placeholder="Si « Autre » : quoi ? (ex. store chambre 2)" maxlength="80" style="margin-top:6px">
   <p class="small muted">Quantité</p><div class="step"><button type="button" data-a="sq" data-d="-1">−</button><input name="q" type="number" min="1" value="1" inputmode="numeric"><button type="button" data-a="sq" data-d="1">+</button></div>
   <p class="small muted">Montant encaissé (€, pour un achat)</p><input name="prix" type="number" step="0.01" min="0">
   <textarea name="com" rows="2" placeholder="Commentaire (nom du client, date du séjour…)" style="margin-top:8px"></textarea>
   ${assets?'<label class="btn wide" style="margin-top:8px">Joindre la photo reçue (facultatif)<input type="file" name="photo" accept="image/*" hidden data-in="sphoto"></label><p class="small muted" id="sphotoName"></p>':''}
   <div class="row"><button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn primary">Enregistrer</button></div></form>`;
}
function clientDecls(g,eid){return allAnom().filter(a=>a.gite_id===g&&a.statut==='ouverte'&&a.source==='client'&&a.a_confirmer&&(eid===undefined||a.emplacement_id===eid))}
function clientBlock(list,cid){if(!list.length)return'';return `<div class="note"><b>Déclaré par le client — à vérifier :</b>${list.map(a=>`<div class="row"><span class="grow">${esc(a.objet_nom)} · ${esc(a.type)} ×${a.quantite||1}${a.emplacement_id?' · '+esc(emplPath(E(a.emplacement_id))):''}</span><button class="btn sm" data-a="clientOk" data-id="${a.id}" data-c="${cid}">Confirmé</button><button class="btn sm" data-a="clientNo" data-id="${a.id}">Pas constaté</button></div>`).join('')}</div>`}

/* ---------- modal ---------- */
function openModal(html){$modal.innerHTML=html;$modal.classList.add('open')}
function closeModal(){$modal.classList.remove('open');$modal.innerHTML=''}
$modal.addEventListener('click',ev=>{if(ev.target===$modal)closeModal()});
function objSheet(o){
  return `<form class="sheet" data-f="objEdit" data-o="${o.id}" data-g="${o.gite_id}"><h2>Modifier l'objet</h2>
   <input name="nom" value="${esc(o.nom)}" maxlength="80" required>
   <div style="display:flex;gap:8px;flex-wrap:wrap">${o.photo_objet?`<figure style="margin:8px 0 0"><img src="${photoUrl(o.photo_objet)}" alt="" style="max-height:120px;border-radius:8px"><figcaption class="small muted">Objet</figcaption></figure>`:''}${o.photo_lieu?`<figure style="margin:8px 0 0"><img src="${photoUrl(o.photo_lieu)}" alt="" style="max-height:120px;border-radius:8px"><figcaption class="small muted">📍 Où il se trouve</figcaption></figure>`:''}</div>
   ${assets?`<label class="btn wide" style="margin-top:6px">${o.photo_objet?'Changer la photo de l\'objet':'Photo de l\'objet'}<input type="file" name="po" accept="image/*" capture="environment" hidden></label>`:''}
   <p class="small muted">📍 Où se trouve-t-il ?</p><input name="oloc" value="${esc(objLoc(o))}" maxlength="140" placeholder="Ex. tiroir de la cuisine, en haut à droite">
   <p class="small muted">Catégorie</p><select name="cat">${CATS.map(c=>`<option ${o.categorie===c?'selected':''}>${esc(c)}</option>`).join('')}</select>
   <p class="small muted">Statut</p><select name="statut">${Object.entries(STATUTS).map(([k,v])=>`<option value="${k}" ${(o.statut||'gite')===k?'selected':''}>${v}</option>`).join('')}</select>
   <details ${o.statut==='a_vendre'||o.statut==='vendu'?'open':''}><summary class="small muted" style="margin:8px 0">Fiche de vente (si « À vendre »)</summary>
   <div class="row"><input name="prix" type="number" step="0.01" min="0" value="${esc(o.prix??'')}" placeholder="Prix de vente €"><input name="pa" type="number" step="0.01" min="0" value="${esc(o.prix_achat??'')}" placeholder="Prix d'achat €"></div>
   <input name="ref" value="${esc(o.ref||'')}" placeholder="Référence (auto si vide)" maxlength="30">
   <textarea name="desc" rows="2" placeholder="Description pour l'étiquette / le client" style="margin-top:6px">${esc(o.description||'')}</textarea>
   ${assets?'<label class="btn wide" style="margin-top:6px">Photo produit (facultatif)<input type="file" name="pv" accept="image/*" hidden data-in="sphoto"></label><p class="small muted" id="sphotoName"></p>':''}</details>
   <label class="check" style="margin:10px 0"><input type="checkbox" name="sens" ${o.sensible?'checked':''}> Objet sensible (vérifié à chaque contrôle rapide)</label>
   <div class="row"><button type="button" class="btn danger" data-a="delObj" data-o="${o.id}" data-g="${o.gite_id}">Supprimer</button><button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn primary">Enregistrer</button></div></form>`;
}
function emplSheet(e){
  const n=objOfEmpl(e.id).length;
  return `<form class="sheet" data-f="emplEdit" data-e="${e.id}"><h2>${esc(emplPath(e))}</h2>
   <input name="nom" value="${esc(e.nom)}" maxlength="80" required>
   <input name="loc" value="${esc(e.localisation||'')}" placeholder="Où exactement ? (ex. tiroir du bas, à côté de la plaque)" maxlength="140" style="margin-top:6px">
   <label class="check" style="margin:10px 0"><input type="checkbox" name="rapide" ${e.rapide?'checked':''}> À vérifier à chaque contrôle rapide</label>
   <div class="row"><button type="button" class="btn" data-a="go" data-v="cap" data-p="${j({e:e.id})}">Photos de référence</button><button type="button" class="btn" data-a="addObjOpen" data-e="${e.id}">+ Objet</button></div>
   <div class="row">${n?'':`<button type="button" class="btn danger" data-a="delEmpl" data-e="${e.id}">Supprimer l'emplacement</button>`}<button class="btn primary">Enregistrer</button></div>
   ${n?'<p class="small muted">Pour supprimer cet emplacement, retire d\'abord ses objets.</p>':''}</form>`;
}

/* ---------- actions ---------- */
const ACT={
  logout:()=>window.invLogout(),
  go:d=>{closeModal();go(d.v,d.p?JSON.parse(d.p):{})},
  closeModal,
  zoom:d=>openModal(`<div class="sheet zoom" data-a="closeModal"><img src="${photoUrl(d.id)}" alt=""></div>`),
  runQ:()=>{Q.skip.clear();Q.blocked=null;Q.auto=true;runQueue()},
  stopAuto:()=>{Q.auto=false;renderSoon()},
  refaire:d=>openModal(`<form class="sheet" data-f="refaire" data-e="${d.e}"><h2>Photo à refaire</h2><p class="small muted">L'emplacement apparaîtra en rouge sur place, avec ton message.</p><input name="motif" placeholder="Ex. trop sombre, tiroir pas ouvert à fond, il manque le côté gauche" maxlength="140"><div class="row"><button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn danger">Envoyer</button></div></form>`),
  addPiece:d=>W(()=>col('pieces').doc().set({gite_id:d.g,nom:d.n,ordre:Date.now(),cree_le:now()})),
  openAdd:()=>{V.add=true;render();setTimeout(()=>document.getElementById('emplNom')?.focus(),50)},
  closeAdd:()=>{V.add=false;render()},
  fillName:d=>{const i=document.getElementById('emplNom');if(i){i.value=d.n;i.focus()}},
  setRef:d=>{const c=CAP[d.e];if(c&&c.busy){toast('Attends la fin de l\'envoi.');return}return W(()=>doc('emplacements/'+d.e).update({ref_photo:d.id}))},
  rmPhoto:d=>{const c=CAP[d.e];if(c&&c.busy){toast('Attends la fin de l\'envoi.');return}const e=E(d.e);const photos=(e.photos||[]).filter(x=>x!==d.id);return W(()=>doc('emplacements/'+d.e).update({photos,ref_photo:e.ref_photo===d.id?(photos[0]||null):e.ref_photo}))},
  capDone:async d=>{
    const e0=E(d.e);if(chains[d.e]&&CAP[d.e]?.busy)toast('Envoi des photos en cours…');
    await chains[d.e];const e=E(d.e);
    if(e&&(e.photos||[]).length&&['brouillon','erreur','a_refaire'].includes(e.scan)){delete D[e.id];await W(()=>doc('emplacements/'+e.id).update({scan:'a_analyser',refaire_motif:null}))}
    go('scanP',{g:e0.gite_id,p:e0.piece_id,add:d.next==='1',lastParent:e0.parent_id||''});
    if(d.next==='1')setTimeout(()=>document.getElementById('emplNom')?.focus(),50);
    Q.skip.delete(d.e);if(Q.auto)runQueue();
  },
  lq:d=>{const l=D[d.e].lines[+d.i];l.quantite=Math.max(0,(+l.quantite||0)+(+d.d));render()},
  delLine:d=>{const l=D[d.e].lines[+d.i];l.del=!l.del;render()},
  addLine:d=>{const e=E(d.e);draftOf(e).lines.push({nom:'',categorie:'Autre',quantite:1,statut:'gite',sensible:false,confiance:'haute'});render();const ins=$app.querySelectorAll('[data-in=lnom]');ins[ins.length-1]?.focus()},
  reAnalyse:async d=>{delete D[d.e];await W(()=>doc('emplacements/'+d.e).update({scan:'a_analyser'}));Q.skip.delete(d.e);Q.blocked=null;runQueue()},
  valSkip:d=>{const e=E(d.e),list=valList(e.gite_id),i=list.findIndex(x=>x.id===d.e);V.e=list[(i+1)%list.length]?.id;render();window.scrollTo(0,0)},
  valOk:async(d,btn)=>{
    const e=E(d.e),dr=draftOf(e);btn.disabled=true;
    const keep=dr.lines.filter(l=>!l.del&&String(l.nom).trim()&&(+l.quantite||0)>0);
    try{
      for(const l of keep)await col('objets').doc().set({gite_id:e.gite_id,piece_id:e.piece_id,emplacement_id:e.id,nom:String(l.nom).trim(),categorie:l.categorie||'Autre',quantite:+l.quantite,statut:l.statut||'gite',sensible:!!l.sensible,source:l.q0!=null?'ia':'manuel',cree_le:now()});
      const modif=dr.lines.filter(l=>l.q0!=null&&(l.del||+l.quantite!==l.q0)).length,ajout=dr.lines.filter(l=>l.q0==null&&!l.del).length;
      await doc('emplacements/'+e.id).update({scan:'valide',valide_le:now(),stats_ia:{proposees:(e.propositions||[]).length,modifiees:modif,ajoutees:ajout}});
      delete D[e.id];V.e=null;toast(keep.length+' objet(s) enregistré(s)');window.scrollTo(0,0);
    }catch(err){console.error(err);toast('Enregistrement interrompu. Vérifie l\'inventaire avant de revalider.');btn.disabled=false}
  },
  invf:d=>{V.f=d.f;render()},
  oq:d=>{const k=d.o;objChains[k]=(objChains[k]||Promise.resolve()).then(async()=>{const o=O(d.g,k);if(!o)return;const nq=Math.max(0,(+o.quantite||0)+(+d.d));if(nq===o.quantite)return;
    await doc('objets/'+k).update({quantite:nq,a_compter:false});await col('mouvements').doc().set({objet_id:k,gite_id:d.g,delta:nq-o.quantite,raison:'correction',date:now(),par:myId})}).catch(()=>toast('Modification non enregistrée.'))},
  objMenu:d=>{const o=O(d.g,d.o);if(o)openModal(objSheet(o))},
  delObj:(d,btn)=>{if(btn.dataset.sure!=='1'){btn.dataset.sure='1';btn.textContent='Confirmer la suppression';return}closeModal();return W(()=>doc('objets/'+d.o).delete())},
  emplMenu:d=>{const e=E(d.e);if(e)openModal(emplSheet(e))},
  addObjOpen:d=>{closeModal();V.addObj=d.e;render()},
  delEmpl:(d,btn)=>{if(btn.dataset.sure!=='1'){btn.dataset.sure='1';btn.textContent='Confirmer';return}closeModal();return W(()=>doc('emplacements/'+d.e).delete())},
  ctrlStart:d=>{const enc=allCtrl().find(c=>c.gite_id===d.g&&c.statut==='en_cours');enc?go('ctrl',{c:enc.id}):go('ctrlNew',{g:d.g})},
  startCtrl:async(d,btn)=>{btn.disabled=true;const list=d.t==='rapide'?rapideSet(d.g):eligible(d.g);const id=col('controles').doc().id;
    try{await safeWrite({kind:'set',path:'controles/'+id,data:{gite_id:d.g,type:d.t,empl_ids:list.map(e=>e.id),resultats:{},debut:now(),par:myId,statut:'en_cours'}});go('card',{c:id,e:list[0].id})}catch(e){btn.disabled=false;toast('Impossible de démarrer le contrôle.')}},
  emplDone:async d=>{const c=C(d.c);if(d.r!=='skip'){try{await safeWrite({kind:'update',path:'controles/'+d.c,data:{resultats:{[d.e]:d.r}}})}catch{toast('Non enregistré, réessaie.');return}}
    const cc={...c,resultats:{...(c.resultats||{}),...(d.r!=='skip'?{[d.e]:d.r}:{})}};const nx=nextEmpl(cc,d.e);
    if(nx&&nx!==d.e)go('card',{c:d.c,e:nx});else go('ctrl',{c:d.c})},
  signal:d=>openModal(signalSheet(d.c,d.e,d.o)),
  sq:(d,btn)=>{const i=btn.parentElement.querySelector('input');i.value=Math.max(0,(+i.value||0)+(+d.d))},
  endCtrl:async(d,btn)=>{const c=C(d.c);const ids=(c.empl_ids||[]).filter(id=>E(id)),r=c.resultats||{},left=ids.filter(id=>!r[id]).length;
    if(left&&btn.dataset.sure!=='1'){btn.dataset.sure='1';btn.textContent=`${left} non vérifié(s) · confirmer`;return}
    const n=allAnom().filter(a=>a.controle_id===c.id).length;
    try{await safeWrite({kind:'update',path:'controles/'+c.id,data:{statut:'termine',fin:now(),nb_anomalies:n,non_verifies:left}})}catch{return}toast('Contrôle terminé · '+n+' anomalie(s)');go('home')},
  flush:()=>flush(),
  giteMenu:d=>{const g=G(d.g);if(g)openModal(giteSheet(g))},
  delGite:async(d,btn)=>{const g=G(d.g);const v=(document.getElementById('delConfirm')?.value||'').trim();if(v!==g.nom){toast('Tape exactement le nom du gîte pour confirmer.');return}
    btn.disabled=true;btn.textContent='Suppression…';
    try{const paths=[...piecesOf(g.id).map(p=>'pieces/'+p.id),...(S.empl[g.id]||[]).map(e=>'emplacements/'+e.id),...(S.obj[g.id]||[]).map(o=>'objets/'+o.id),...S.anom.filter(a=>a.gite_id===g.id).map(a=>'anomalies/'+a.id),...S.ctrl.filter(c=>c.gite_id===g.id).map(c=>'controles/'+c.id),...S.ventes.filter(v=>v.gite_id===g.id).map(v=>'ventes/'+v.id)];
      for(const p of paths)await doc(p).delete();await doc('gites/'+g.id).delete();closeModal();toast('Gîte supprimé');go('home')}catch(e){console.error(e);btn.disabled=false;btn.textContent='Supprimer définitivement';toast('Suppression interrompue, réessaie.')}},
  stockt:d=>{V.t=d.t;render()},
  sq2:d=>{const i=S.stock.find(x=>x.id===d.i);if(!i)return;const k='st'+d.i;objChains[k]=(objChains[k]||Promise.resolve()).then(()=>{const c=S.stock.find(x=>x.id===d.i);const n=Math.max(0,(+c.stock||0)+(+d.d));if(n!==c.stock||c.a_compter)return doc('stock/'+d.i).update({stock:n,a_compter:false,maj:now()})}).catch(()=>toast('Non enregistré.'))},
  commander:d=>{const i=S.stock.find(x=>x.id===d.i);if(!i)return;const sug=Math.max(1,(+i.seuil||1)*2-(+i.stock||0));openModal(`<form class="sheet" data-f="cmd" data-i="${i.id}"><h2>Commander : ${esc(i.nom)}</h2><p class="small muted">Quantité commandée</p><div class="step"><button type="button" data-a="sq" data-d="-1">−</button><input name="q" type="number" min="1" value="${sug}" inputmode="numeric"><button type="button" data-a="sq" data-d="1">+</button></div><div class="row"><button type="button" class="btn" data-a="closeModal">Annuler</button><button class="btn primary">Marquer commandé</button></div></form>`)},
  recu:async d=>{const i=S.stock.find(x=>x.id===d.i);if(!i)return;await W(()=>doc('stock/'+i.id).update({stock:(+i.stock||0)+(+i.cmd||0),cmd:null,recu_le:now(),maj:now()}));toast('Stock mis à jour')},
  annulCmd:d=>W(()=>doc('stock/'+d.i).update({cmd:null})),
  stockEdit:d=>openModal(stockSheet(S.stock.find(x=>x.id===d.i))),
  stockDel:(d,btn)=>{if(btn.dataset.sure!=='1'){btn.dataset.sure='1';btn.textContent='Confirmer';return}closeModal();return W(()=>doc('stock/'+d.i).delete())},
  courses:async()=>{const t=coursesText(S.stock.filter(isLow));try{await navigator.clipboard.writeText(t);toast('Liste copiée')}catch{openModal(`<div class="sheet"><h2>Liste de courses</h2><textarea rows="12" readonly>${esc(t)}</textarea><button class="btn wide" data-a="closeModal">Fermer</button></div>`)}},
  pdf:(d,btn)=>exportPdf(d.g,btn),
  clientOk:async d=>{try{await safeWrite({kind:'update',path:'anomalies/'+d.id,data:{a_confirmer:false,confirme_le:now(),confirme_par:myId,controle_id:d.c||null}})}catch{}},
  clientNo:async d=>{try{await safeWrite({kind:'update',path:'anomalies/'+d.id,data:{statut:'resolue',resolution:'non constaté au contrôle',resolue_le:now(),resolue_par:myId}})}catch{}},
  sell:d=>{const o=O(d.g,d.o);if(o)openModal(sellSheet(o))},
  label:d=>{const o=O(d.g,d.o);if(o)openModal(`<div class="sheet poster"><h2>${esc(o.nom)}</h2><p>${esc(fmtEur(o.prix))} · réf. ${esc(o.ref||'-')}</p><div class="qr">${qrSvg(contactLink(msgItem(o)))}</div><div class="row"><button class="btn" data-a="closeModal">Fermer</button><button class="btn primary" data-a="dlLabels" data-g="${o.gite_id}" data-o="${o.id}">Télécharger l'étiquette</button></div></div>`)},
  dlPoster:d=>{const g=G(d.g);if(!contactLink('x')){toast('Configure d\'abord ton contact dans Réglages.');return}saveFile(`Affiches QR - ${g.nom}.html`,sheetHtml('Affiches QR '+g.nom,posterHtml(g,'signal')+posterHtml(g,'achat')))},
  dlLabels:d=>{if(!contactLink('x')){toast('Configure d\'abord ton contact dans Réglages.');return}const items=(S.obj[d.g]||[]).filter(o=>o.statut==='a_vendre'&&(!d.o||o.id===d.o));if(!items.length){toast('Aucun objet à vendre.');return}
    saveFile(`Etiquettes - ${G(d.g)?.nom||''}.html`,sheetHtml('Étiquettes',`<div class="labels">${items.map(labelHtml).join('')}</div>`))},
  decl:d=>openModal(declSheet(d.g||V.g||S.gites[0]?.id)),
  shopf:d=>{V.g=d.g;render()},shopt:d=>{V.t=d.t;render()},
  anomf:d=>{V.g=d.g;render()},
  resolve:async d=>{const a=allAnom().find(x=>x.id===d.id);if(!a)return;const o=a.objet_id?O(a.gite_id,a.objet_id):null;
    try{
      if(o&&(d.m==='minus'||d.m==='set')){const nq=d.m==='set'?Math.max(0,+a.quantite||0):Math.max(0,(+o.quantite||0)-(+a.quantite||0));
        const upd={quantite:nq};if(a.type==='Vendu'&&nq===0)upd.statut='vendu';
        await doc('objets/'+o.id).update(upd);
        await col('mouvements').doc().set({objet_id:o.id,gite_id:a.gite_id,delta:nq-o.quantite,raison:a.type==='Vendu'?'vente':d.m==='set'?'correction':'perte_casse',anomalie_id:a.id,date:now(),par:myId})}
      await doc('anomalies/'+a.id).update({statut:'resolue',resolution:{regle:'réglé / remplacé',minus:'quantité retirée',set:'quantité corrigée',ignore:'ignorée'}[d.m],resolue_le:now(),resolue_par:myId});
      toast('Anomalie résolue');
    }catch(e){toast('Action non enregistrée.')}
  },
};
document.addEventListener('click',ev=>{const t=ev.target.closest('[data-a]');if(!t)return;const a=ACT[t.dataset.a];if(!a)return;ev.preventDefault();Promise.resolve().then(()=>a(t.dataset,t,ev)).catch(e=>console.error(e))});

/* ---------- inputs ---------- */
const IN={
  photos:t=>{const files=[...t.files];t.value='';if(files.length&&assets)addPhotos(t.dataset.e,files)},
  pobj:async t=>{const f=t.files[0];t.value='';if(!f||!assets)return;toast('Envoi…');try{const id=(await assets.upload(await compress(f))).id;await doc('objets/'+t.dataset.o).update({photo_objet:id,photo_objet_le:now()});toast('Photo enregistrée')}catch{toast('Photo non envoyée.')}},
  eloc:t=>W(()=>doc('emplacements/'+t.dataset.e).update({localisation:t.value.trim()})),
  ppiece:async t=>{const f=t.files[0];t.value='';if(!f||!assets)return;toast('Envoi…');try{const id=(await assets.upload(await compress(f))).id;await doc('pieces/'+t.dataset.pc).update({photo_piece:id,photo_piece_le:now()});toast('Vue d\'ensemble enregistrée')}catch{toast('Photo non envoyée.')}},
  psit:async t=>{const f=t.files[0];t.value='';if(!f||!assets)return;toast('Envoi…');try{const id=(await assets.upload(await compress(f))).id;await doc('emplacements/'+t.dataset.e).update({photo_situation:id,photo_situation_le:now()});toast('Photo de situation enregistrée')}catch{toast('Photo non envoyée.')}},
  rapide:t=>W(()=>doc('emplacements/'+t.dataset.e).update({rapide:t.checked})),
  lnom:t=>{D[t.dataset.e].lines[+t.dataset.i].nom=t.value},
  lqty:t=>{D[t.dataset.e].lines[+t.dataset.i].quantite=Math.max(0,Math.round(+t.value||0))},
  lstat:t=>{D[t.dataset.e].lines[+t.dataset.i].statut=t.value},
  lsens:t=>{D[t.dataset.e].lines[+t.dataset.i].sensible=t.checked},
  declg:t=>{const s=document.getElementById('declObj');if(s)s.innerHTML='<option value="">— Autre / pas dans la liste —</option>'+declOptions(t.value)},
  sphoto:t=>{const n=document.getElementById('sphotoName');if(n)n.textContent=t.files[0]?.name||''},
};
document.addEventListener('change',ev=>{const t=ev.target,k=t.dataset?.in;if(k&&IN[k])IN[k](t,ev)});
document.addEventListener('input',ev=>{const t=ev.target;
  if(t.dataset?.q){V.q=t.value;const pos=t.selectionStart;render();const n=$app.querySelector('[data-q]');if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch{}}return}
  const k=t.dataset?.in;if(k&&['lnom','lqty'].includes(k))IN[k](t,ev)});

/* ---------- forms ---------- */
const FORM={
  addGite:(fd,f)=>{const nom=String(fd.get('nom')).trim();if(!nom)return;f.reset();return W(()=>col('gites').doc().set({nom,ordre:Date.now(),cree_le:now()}))},
  addPiece:(fd,f)=>{const nom=String(fd.get('nom')).trim();if(!nom)return;f.reset();return W(()=>col('pieces').doc().set({gite_id:f.dataset.g,nom,ordre:Date.now(),cree_le:now()}))},
  addEmpl:async(fd,f)=>{const nom=String(fd.get('nom')).trim();if(!nom)return;const parent=String(fd.get('parent')||'')||null;const ref=col('emplacements').doc();
    await W(()=>ref.set({gite_id:f.dataset.g,piece_id:f.dataset.pc,parent_id:parent,nom,localisation:String(fd.get('loc')||'').trim(),ordre:Date.now(),photos:[],ref_photo:null,rapide:false,scan:'brouillon',cree_le:now()}));
    go('cap',{e:ref.id})},
  addObj:async(fd,f)=>{const e=E(f.dataset.e),nom=String(fd.get('nom')).trim(),q=Math.max(1,+fd.get('q')||1);if(!e||!nom)return;
    await W(()=>col('objets').doc().set({gite_id:e.gite_id,piece_id:e.piece_id,emplacement_id:e.id,nom,categorie:'Autre',quantite:q,statut:'gite',sensible:false,source:'manuel',cree_le:now()}));V.addObj=null;render()},
  objEdit:async(fd,f)=>{const st=String(fd.get('statut')),prix=fd.get('prix'),pa=fd.get('pa'),g=f.dataset.g;let ref=String(fd.get('ref')||'').trim();
    if(!ref&&st==='a_vendre')ref=nextRef(g);
    const upd={nom:String(fd.get('nom')).trim(),categorie:String(fd.get('cat')),statut:st,sensible:fd.get('sens')==='on',prix:prix===''||prix==null?null:Math.max(0,+prix),prix_achat:pa===''||pa==null?null:Math.max(0,+pa),ref:ref||null,description:String(fd.get('desc')||'').trim()};
    {const ol=String(fd.get('oloc')||'').trim(),oo=O(g,f.dataset.o),el=E(oo?.emplacement_id)?.localisation||'';upd.localisation=(ol&&ol!==el)?ol:null}
    const file=fd.get('pv'),fo=fd.get('po');closeModal();
    if(assets&&fo&&fo.size){try{upd.photo_objet=(await assets.upload(await compress(fo))).id;upd.photo_objet_le=now()}catch{toast('Photo de l\'objet non envoyée.')}}
    if(assets&&file&&file.size){try{upd.photo_vente=(await assets.upload(await compress(file))).id}catch{toast('Photo produit non envoyée.')}}
    await W(()=>doc('objets/'+f.dataset.o).update(upd))},
  sell:async(fd,f)=>{const o=O(f.dataset.g,f.dataset.o);if(!o)return;closeModal();try{await recordSale(o,+fd.get('q')||1,fd.get('prix'),String(fd.get('src')));toast('Vente enregistrée')}catch(e){console.error(e);toast('Vente non enregistrée, vérifie le stock.')}},
  refaire:async(fd,f)=>{const id=f.dataset.e;closeModal();delete D[id];await W(()=>doc('emplacements/'+id).update({scan:'a_refaire',refaire_motif:String(fd.get('motif')||'').trim()}));toast('Signalé : à refaire sur place');V.e=null;render()},
  giteEdit:async(fd,f)=>{const nom=String(fd.get('nom')).trim();if(!nom)return;closeModal();await W(()=>doc('gites/'+f.dataset.g).update({nom}))},
  stockAdd:async(fd,f)=>{const nom=String(fd.get('nom')).trim();if(!nom)return;const sl=fd.get('seuil');await W(()=>col('stock').doc().set({nom,stock:Math.max(0,+fd.get('stock')||0),seuil:sl===''?null:Math.max(0,+sl),fournisseur:'',prix:null,gite_id:null,cmd:null,cree_le:now()}));f.reset();toast('Article ajouté')},
  stockSave:async(fd,f)=>{const sl=fd.get('seuil'),pr=fd.get('prix');const data={nom:String(fd.get('nom')).trim(),stock:Math.max(0,+fd.get('stock')||0),seuil:sl===''?null:Math.max(0,+sl),fournisseur:String(fd.get('four')||'').trim(),prix:pr===''?null:Math.max(0,+pr),gite_id:String(fd.get('g')||'')||null,a_compter:false,maj:now()};closeModal();
    if(f.dataset.i)await W(()=>doc('stock/'+f.dataset.i).update(data));else await W(()=>col('stock').doc().set({...data,cmd:null,cree_le:now()}))},
  cmd:async(fd,f)=>{const q=Math.max(1,+fd.get('q')||1);closeModal();await W(()=>doc('stock/'+f.dataset.i).update({cmd:q,cmd_le:now()}));toast('Marqué commandé')},
  cfg:async fd=>{await W(()=>doc('config/app').set({canal:String(fd.get('canal')),tel:String(fd.get('tel')||'').trim(),email:String(fd.get('email')||'').trim(),maj:now()}));toast('Réglages enregistrés');go('home')},
  decl:async(fd,f)=>{const btn=f.querySelector('button:not([type=button])');btn.disabled=true;
    const g=String(fd.get('g')),oid=String(fd.get('o')||''),o=oid?O(g,oid):null,nature=String(fd.get('nature')||''),q=Math.max(1,+fd.get('q')||1),com=String(fd.get('com')||'').trim();
    try{
      if(nature==='Achat'){if(!o){toast('Choisis l\'objet acheté.');btn.disabled=false;return}await recordSale(o,q,fd.get('prix'),'client_qr');closeModal();toast('Vente enregistrée');return}
      let photo=null;const file=fd.get('photo');if(assets&&file&&file.size){try{photo=(await assets.upload(await compress(file))).id}catch{toast('Photo non envoyée.')}}
      await col('anomalies').doc().set({gite_id:g,piece_id:o?.piece_id||null,emplacement_id:o?.emplacement_id||null,objet_id:o?.id||null,objet_nom:o?o.nom:(String(fd.get('nom')||'').trim()||'Autre'),type:nature||'Cassé',quantite:q,quantite_attendue:o?o.quantite:null,commentaire:com,photo,statut:'ouverte',source:'client',a_confirmer:true,controle_id:null,cree_le:now(),par:myId});
      closeModal();toast('Déclaration enregistrée : à confirmer au prochain contrôle');
    }catch(e){console.error(e);btn.disabled=false;toast('Non enregistré, réessaie.')}},
  emplEdit:async(fd,f)=>{closeModal();await W(()=>doc('emplacements/'+f.dataset.e).update({nom:String(fd.get('nom')).trim(),localisation:String(fd.get('loc')||'').trim(),rapide:fd.get('rapide')==='on'}))},
  anom:async(fd,f)=>{
    const btn=f.querySelector('button:not([type=button])');btn.disabled=true;btn.textContent='Envoi…';
    const e=E(f.dataset.e),oid=f.dataset.o||null,o=oid?O(e.gite_id,oid):null;
    try{
      let blob=null;const file=fd.get('photo');if(assets&&file&&file.size){try{blob=await compress(file)}catch{toast('Photo illisible, anomalie enregistrée sans photo.')}}
      const id=col('anomalies').doc().id;
      const r1=await safeWrite({kind:'set',path:'anomalies/'+id,blob,blobField:'photo',data:{gite_id:e.gite_id,piece_id:e.piece_id,emplacement_id:e.id,objet_id:oid,objet_nom:o?o.nom:(String(fd.get('nom')||'').trim()||'Autre'),type:String(fd.get('type')),quantite:Math.max(0,+fd.get('q')||0),quantite_attendue:o?o.quantite:null,commentaire:String(fd.get('com')||'').trim(),photo:null,statut:'ouverte',source:'personnel',controle_id:f.dataset.c,cree_le:now(),par:myId}});
      await safeWrite({kind:'update',path:'controles/'+f.dataset.c,data:{resultats:{[e.id]:'anomalie'}}});
      closeModal();toast(r1==='queued'?'Signalé (envoi au retour du réseau)':'Problème signalé');
    }catch(err){console.error(err);btn.disabled=false;btn.textContent='Enregistrer';toast('Non enregistré, réessaie.')}
  },
};
document.addEventListener('submit',ev=>{const f=ev.target;if(!f.dataset?.f)return;ev.preventDefault();const fn=FORM[f.dataset.f];if(fn)Promise.resolve(fn(new FormData(f),f)).catch(e=>console.error(e))});

/* ---------- data ---------- */
function snapArr(s){return s.docs.map(d=>({id:d.id,...d.data()}))}
function syncGiteSubs(){
  for(const g of S.gites){if(subbed.has(g.id))continue;subbed.add(g.id);
    col('emplacements').where('gite_id','==',g.id).onSnapshot(s=>{S.empl[g.id]=snapArr(s);renderSoon();if(Q.auto&&!Q.running&&!Q.blocked)setTimeout(runQueue,800)},e=>console.error(e));
    col('objets').where('gite_id','==',g.id).onSnapshot(s=>{S.obj[g.id]=snapArr(s);renderSoon()},e=>console.error(e));
  }
}
async function init(){
  if(!window.claude||typeof claude.use!=='function'){S.err='Chargement impossible. Vérifie le réseau puis recharge la page.';render();return}
  await window.INV.ready;
  const timer=setTimeout(()=>{if(!S.loaded){S.err='Les données ne répondent pas encore. Vérifie ta connexion.';render()}},10000);
  [db,user,sample,assets,downloads]=await Promise.all(['db','user','sample','assets','downloads'].map(n=>claude.use(n).catch(()=>null)));
  if(!db){clearTimeout(timer);S.err='Base de données indisponible. Vérifie le réseau puis recharge la page.';render();return}
  if(user){canEdit=!!(await user.canEdit().catch(()=>false));const w=await user.can('data.write').catch(()=>null);canWrite=canEdit||w===null||!!w;myId=await user.id().catch(()=>null)}
  else canWrite=true;
  if(sample){const L=await sample.limits().catch(()=>null);imgOK=!!L?.images;maxImgs=Math.min(4,L?.images?.maxCount||4)}
  col('gites').onSnapshot(s=>{clearTimeout(timer);S.loaded=true;S.err=null;S.gites=snapArr(s).sort(byOrdre);syncGiteSubs();renderSoon()},e=>{clearTimeout(timer);S.err='Erreur de chargement ('+e.code+').';render()});
  col('pieces').onSnapshot(s=>{S.pieces=snapArr(s);renderSoon()},e=>console.error(e));
  col('anomalies').onSnapshot(s=>{S.anom=snapArr(s);renderSoon()},e=>console.error(e));
  col('controles').orderBy('debut','desc').limit(300).onSnapshot(s=>{S.ctrl=snapArr(s);renderSoon()},e=>console.error(e));
  col('ventes').orderBy('date','desc').limit(500).onSnapshot(s=>{S.ventes=snapArr(s);renderSoon()},e=>console.error(e));
  col('stock').onSnapshot(s=>{S.stock=snapArr(s);renderSoon()},e=>console.error(e));
  doc('config/app').onSnapshot(s=>{S.cfg=s.exists?s.data():{};renderSoon()},e=>console.error(e));
  setTimeout(flush,3000);
}
render();init();
