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
for (const u of users) {
  const docs = u.collection('docs');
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
