// Prépare chaque nuit le fond d'écran du lendemain pour les comptes qui ont activé « Fond automatique ».
// Le dessin est fait par l'app elle-même (index.html?wprender=1) dans un Chromium sans écran.
// L'image est rangée dans Firestore « wall/<jeton secret> », lisible par le raccourci iOS à 6h30.
import admin from 'firebase-admin';
import { chromium } from 'playwright';
import crypto from 'node:crypto';

if (!process.env.FIREBASE_SA) { console.log('Secret FIREBASE_SA absent : rien à faire.'); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA)) });
const db = admin.firestore();
const SITE = process.env.SITE || 'https://m4riannebkt.github.io/mon-annee/';
const TZ = 'Europe/Paris';

// Jour visé : demain si on est après midi à Paris, sinon aujourd'hui.
const parisNow = new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
const target = new Date(parisNow); if (parisNow.getHours() >= 12) target.setDate(target.getDate() + 1);
const ymd = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
console.log('Fond pour le', ymd);

const browser = await chromium.launch();
let n = 0;
for (const u of await db.collection('users').listDocuments()) {
  const docs = u.collection('docs');
  const st = await docs.doc('settings').get();
  const settings = st.exists && st.data().v;
  if (!settings || !settings.wp || settings.wp.auto !== true) continue;
  const D = { settings };
  const snap = await docs.get();
  for (const d of snap.docs) {
    const k = d.id, v = d.data().v;
    if (v == null) continue;
    if (/^g-/.test(k) || k === 'p-' + ymd.slice(0, 7) || /^(lmem|zh)$/.test(k)) D[k] = v;
    else if (/^img-/.test(k) && v.kind === 'tel') D[k] = v;
  }
  const kref = docs.doc('wallkey');
  const ks = await kref.get();
  let tok = ks.exists && ks.data().v && ks.data().v.t;
  if (!tok) tok = crypto.randomBytes(24).toString('hex');
  const ctx = await browser.newContext({ timezoneId: TZ, locale: 'fr-FR', viewport: { width: 400, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('Erreur page', e.message));
  await page.clock.setFixedTime(new Date(`${ymd}T11:00:00Z`));
  await page.goto(SITE + 'index.html?wprender=1', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => typeof window.__wpRender === 'function', null, { timeout: 30000 });
  const url = await page.evaluate(d => window.__wpRender(d), D);
  await ctx.close();
  const b64 = String(url).split(',')[1] || '';
  if (b64.length < 1000) { console.log('Image vide pour', u.id); continue; }
  await db.collection('wall').doc(tok).set({ img: b64, d: ymd, at: Date.now() });
  await kref.set({ v: { t: tok, d: ymd, at: Date.now() }, u: Date.now(), s: admin.firestore.FieldValue.serverTimestamp() });
  console.log('Fond prêt', u.id.slice(0, 4) + '…', Math.round(b64.length / 1024), 'Ko');
  n++;
}
await browser.close();
console.log('Fonds préparés :', n);
