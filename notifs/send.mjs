// Envoie les notifications prévues par l'app (doc « pushq ») aux appareils abonnés (docs « psub-* »).
// Tourne toutes les 5 minutes sur GitHub Actions. Aucune clé dans ce fichier : le compte de service
// est dans le secret FIREBASE_SA, la clé VAPID privée est créée au 1er passage et gardée dans Firestore
// (collection « server », inaccessible depuis l'app).
import admin from 'firebase-admin';
import webpush from 'web-push';

if (!process.env.FIREBASE_SA) { console.log('Secret FIREBASE_SA absent : rien à faire.'); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA)) });
const db = admin.firestore();
const now = Date.now();
const WINDOW = 45 * 60 * 1000; // une notif en retard de plus de 45 min n'est plus envoyée

const vref = db.collection('server').doc('vapid');
let vs = await vref.get();
let vapid = vs.exists ? vs.data() : null;
if (!vapid || !vapid.publicKey) { vapid = webpush.generateVAPIDKeys(); await vref.set(vapid); console.log('Clés VAPID créées'); }
webpush.setVapidDetails('https://m4riannebkt.github.io/mon-annee/', vapid.publicKey, vapid.privateKey);

const users = await db.collection('users').listDocuments();
let sentN = 0;
let needFond = false;
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; Lumiii/1.0)' };
async function pinterest(docs) {
  const st = await docs.doc('settings').get();
  const boards = ((st.exists && st.data().v && st.data().v.boards) || []).filter(b => b && b.u && /^https:\/\/([a-z]+\.)?(pinterest\.[a-z.]+|pin\.it)\//i.test(b.u));
  for (const b of boards.slice(0, 12)) {
    const ref = docs.doc('pinb-' + b.id);
    const cur = await ref.get();
    const cv = cur.exists && cur.data().v;
    if (cv && cv.u === b.u && cv.total !== undefined && now - (cv.at || 0) < 30 * 60 * 1000) continue;
    let pins = [], err = '', total = 0;
    try {
      let url = b.u;
      if (/pin\.it\//i.test(url)) { const r = await fetch(url, { redirect: 'follow', headers: UA }); url = r.url; }
      const seg = new URL(url).pathname.split('/').filter(Boolean);
      if (!seg.length || seg[0] === 'pin' || seg.length < 2) throw new Error('Ce lien n’est pas un tableau Pinterest (ouvre le tableau, puis copie son lien).');
      const rss = `https://www.pinterest.com/${seg[0]}/${seg[1]}.rss`;
      const r = await fetch(rss, { headers: UA });
      if (!r.ok) throw new Error('Tableau introuvable ou privé (il doit être public).');
      const xml = await r.text();
      for (const it of xml.split('<item>').slice(1, 31)) {
        const link = (it.match(/<link>([^<]+)<\/link>/) || [])[1] || '';
        const title = ((it.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) || [])[1] || '').trim().slice(0, 120);
        let img = (it.match(/https:\/\/i\.pinimg\.com\/[^"'\s<>&]+/) || [])[0] || '';
        if (img) img = img.replace(/\/(236x|170x|474x|originals)\//, '/564x/');
        if (img && /^https:\/\/i\.pinimg\.com\/[\w\/.-]+$/.test(img)) pins.push({ img, link, t: title });
      }
      try {
        const wr = await fetch(`https://widgets.pinterest.com/v3/pidgets/boards/${seg[0]}/${seg[1]}/pins/`, { headers: UA });
        if (wr.ok) {
          const wj = await wr.json();
          total = (wj.data && wj.data.board && wj.data.board.pin_count) || 0;
          const have = new Set(pins.map(p => p.img));
          for (const pn of ((wj.data && wj.data.pins) || [])) {
            const im = pn.images && (pn.images['564x'] || pn.images['474x'] || pn.images['237x'] || Object.values(pn.images)[0]);
            let img = (im && im.url) || '';
            img = img.replace(/\/(236x|237x|170x|474x|originals)\//, '/564x/');
            if (!img || have.has(img) || !/^https:\/\/i\.pinimg\.com\/[\w\/.-]+$/.test(img)) continue;
            have.add(img);
            pins.push({ img, link: pn.id ? `https://www.pinterest.com/pin/${pn.id}/` : '', t: String(pn.description || '').trim().slice(0, 120) });
          }
        }
        console.log('Pinterest widget', b.id, wr.status, 'total tableau', total);
      } catch (e) { console.log('Pinterest widget erreur', e.message); }
      if (!pins.length) err = 'Aucune épingle trouvée (le tableau est peut-être privé).';
    } catch (e) { err = String(e.message || e).slice(0, 160); }
    await ref.set({ v: { pins, at: now, u: b.u, err, total }, u: now, s: admin.firestore.FieldValue.serverTimestamp() });
    console.log('Pinterest', b.id, pins.length, err);
  }
}
const NTS = [process.env.NOTION_TOKEN, process.env.NOTION_TOKEN_2, process.env.NOTION_TOKEN_3].filter(Boolean);
const NT = NTS.length > 0;
let NH = {};
const nUse = i => { NH = { Authorization: 'Bearer ' + NTS[i], 'Notion-Version': '2022-06-28' }; };
function rt(a) { return (a || []).map(x => x.plain_text || '').join(''); }
async function nBlocks(id, depth, out) {
  let cursor = '';
  for (let i = 0; i < 10; i++) {
    const r = await fetch(`https://api.notion.com/v1/blocks/${id}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`, { headers: NH });
    if (!r.ok) throw new Error(r.status === 404 ? 'Page introuvable : partage-la avec ton intégration Lumiii (… › Connexions).' : 'Notion ' + r.status);
    const j = await r.json();
    for (const b of j.results || []) {
      const v = b[b.type] || {};
      let t = rt(v.rich_text);
      if (b.type === 'to_do') t = (v.checked ? '[x] ' : '[ ] ') + t;
      else if (/^heading/.test(b.type)) t = '## ' + t;
      else if (/list_item$/.test(b.type)) t = '- ' + t;
      else if (b.type === 'child_page') t = '# ' + (v.title || '');
      else if (b.type === 'child_database') t = '(base de données) ' + (v.title || '');
      if (t) out.push('  '.repeat(Math.max(0, 2 - depth)) + t);
      if (b.has_children && depth > 0 && b.type !== 'child_page' && out.join('\n').length < 60000) await nBlocks(b.id, depth - 1, out);
    }
    if (!j.has_more) break; cursor = j.next_cursor;
  }
}
async function notion(docs) {
  if (!NT) return;
  const st = await docs.doc('settings').get();
  const pages = ((st.exists && st.data().v && st.data().v.notionPages) || []).filter(p => p && /^[0-9a-f]{32}$/.test(p.id));
  for (const pg of pages.slice(0, 15)) {
    const ref = docs.doc('notion-' + pg.id);
    const cur = await ref.get();
    const cv = cur.exists && cur.data().v;
    if (cv && now - (cv.at || 0) < 30 * 60 * 1000 && !pg.force) continue;
    let title = '', text = '', err = '';
    let found = false;
    for (let ti = 0; ti < NTS.length && !found; ti++) {
      nUse(ti);
      const r = await fetch('https://api.notion.com/v1/pages/' + pg.id, { headers: NH });
      if (!r.ok) { err = r.status === 404 ? 'Page introuvable : dans Notion, ••• › Connexions › ajoute Lumiii (dans le bon compte).' : 'Notion ' + r.status; continue; }
      found = true; err = '';
      try {
        const j = await r.json(); const tp = Object.values(j.properties || {}).find(x => x.type === 'title'); title = tp ? rt(tp.title) : '';
        const out = []; await nBlocks(pg.id, 2, out); text = out.join('\n').slice(0, 80000);
      } catch (e) { err = String(e.message || e).slice(0, 200); }
    }
    await ref.set({ v: { id: pg.id, title: title || (cv && cv.title) || 'Page Notion', text, err, at: now }, u: now, s: admin.firestore.FieldValue.serverTimestamp() });
    console.log('Notion', pg.id, text.length, err);
  }
}
for (const u of users) {
  const docs = u.collection('docs');
  try { await pinterest(docs); } catch (e) { console.log('Pinterest erreur', e.message); }
  try { await notion(docs); } catch (e) { console.log('Notion erreur', e.message); }
  try {
    const st = await docs.doc('settings').get(); const wp = st.exists && st.data().v && st.data().v.wp;
    if (wp && wp.auto === true && !(await docs.doc('wallkey').get()).exists) {
      const fref = u.collection('meta').doc('fond'); const fa = await fref.get();
      if (!fa.exists || now - (fa.data().at || 0) > 30 * 60 * 1000) { await fref.set({ at: now }); needFond = true; }
    }
  } catch (e) { console.log('Fond erreur', e.message); }
  const kref = docs.doc('pushkey');
  const k = await kref.get();
  if (!k.exists || !k.data().v || k.data().v.k !== vapid.publicKey) {
    await kref.set({ v: { k: vapid.publicKey }, u: now, s: admin.firestore.FieldValue.serverTimestamp() });
  }
  const subsSnap = await docs.where(admin.firestore.FieldPath.documentId(), '>=', 'psub-').where(admin.firestore.FieldPath.documentId(), '<', 'psub.').get();
  const subs = subsSnap.docs.map(d => ({ id: d.id, v: d.data().v })).filter(s => s.v && s.v.sub && s.v.on !== false);
  console.log('Appareils abonnés :', subs.length);
  if (!subs.length) continue;
  const q = await docs.doc('pushq').get();
  const items = (q.exists && q.data().v && q.data().v.items) || [];
  const due = items.filter(it => it.at <= now && it.at > now - WINDOW);
  const nx = items.filter(it => it.at > now).sort((a, b) => a.at - b.at)[0];
  console.log('Prévues :', items.length, '· à envoyer :', due.length, '· prochaine :', nx ? new Date(nx.at).toISOString() : '-');
  if (!due.length) continue;
  const sref = u.collection('meta').doc('pushsent');
  const ss = await sref.get();
  const sent = new Set((ss.exists && ss.data().ids) || []);
  const todo = due.filter(it => !sent.has(it.id)).slice(0, 6);
  for (const it of todo) {
    sent.add(it.id);
    const payload = JSON.stringify({ t: it.t, b: it.b || '', u: it.u || './', tag: it.id });
    for (const s of subs) {
      try { await webpush.sendNotification(s.v.sub, payload, { TTL: 3600, urgency: 'high' }); sentN++; }
      catch (e) {
        console.log('Échec', s.id, e.statusCode);
        if (e.statusCode === 404 || e.statusCode === 410) await docs.doc(s.id).set({ v: null, u: now, s: admin.firestore.FieldValue.serverTimestamp() });
      }
    }
  }
  await sref.set({ ids: [...sent].slice(-600) });
}
console.log('Notifications envoyées :', sentN);
if (needFond && process.env.GITHUB_OUTPUT) { (await import('node:fs')).appendFileSync(process.env.GITHUB_OUTPUT, 'fond=1\n'); console.log('Premier fond demandé'); }
