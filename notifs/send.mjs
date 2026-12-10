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
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; Lumiii/1.0)' };
async function pinterest(docs) {
  const st = await docs.doc('settings').get();
  const boards = ((st.exists && st.data().v && st.data().v.boards) || []).filter(b => b && b.u && /^https:\/\/([a-z]+\.)?(pinterest\.[a-z.]+|pin\.it)\//i.test(b.u));
  for (const b of boards.slice(0, 12)) {
    const ref = docs.doc('pinb-' + b.id);
    const cur = await ref.get();
    const cv = cur.exists && cur.data().v;
    if (cv && cv.u === b.u && now - (cv.at || 0) < 30 * 60 * 1000) continue;
    let pins = [], err = '';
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
      if (!pins.length) err = 'Aucune épingle trouvée (le tableau est peut-être privé).';
    } catch (e) { err = String(e.message || e).slice(0, 160); }
    await ref.set({ v: { pins, at: now, u: b.u, err }, u: now, s: admin.firestore.FieldValue.serverTimestamp() });
    console.log('Pinterest', b.id, pins.length, err);
  }
}
for (const u of users) {
  const docs = u.collection('docs');
  try { await pinterest(docs); } catch (e) { console.log('Pinterest erreur', e.message); }
  const kref = docs.doc('pushkey');
  const k = await kref.get();
  if (!k.exists || !k.data().v || k.data().v.k !== vapid.publicKey) {
    await kref.set({ v: { k: vapid.publicKey }, u: now, s: admin.firestore.FieldValue.serverTimestamp() });
  }
  const subsSnap = await docs.where(admin.firestore.FieldPath.documentId(), '>=', 'psub-').where(admin.firestore.FieldPath.documentId(), '<', 'psub.').get();
  const subs = subsSnap.docs.map(d => ({ id: d.id, v: d.data().v })).filter(s => s.v && s.v.sub && s.v.on !== false);
  if (!subs.length) continue;
  const q = await docs.doc('pushq').get();
  const items = (q.exists && q.data().v && q.data().v.items) || [];
  const due = items.filter(it => it.at <= now && it.at > now - WINDOW);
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
