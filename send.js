/* Domykacz: wysyłka przypomnień push (uruchamiana przez GitHub Actions co kilka minut).
   Apka zapisuje w kolekcji "push" listę {id, at, t, b} i tokeny urządzeń.
   Skrypt wysyła to, na co przyszła pora, i zapamiętuje wysłane w kolekcji "pushlog".
   Uwaga: logi w publicznym repozytorium są publiczne, dlatego skrypt wypisuje tylko liczby. */
async function run(admin, now) {
  const db = admin.firestore();
  const snap = await db.collection('push').get();
  let sentCount = 0, removed = 0;
  for (const doc of snap.docs) {
    try {
      const d = doc.data() || {};
      const tokens = (Array.isArray(d.tokens) ? d.tokens : []).map(x => x && x.t).filter(Boolean);
      const items = Array.isArray(d.items) ? d.items : [];
      if (!tokens.length || !items.length) continue;
      const logRef = db.collection('pushlog').doc(doc.id);
      const sent = ((await logRef.get()).data() || {}).sent || {};
      /* tylko to, co wypadło w ostatnich 6 godzinach i nie było jeszcze wysłane; najwyżej 5 naraz */
      const due = items.filter(i => i && i.id && +i.at <= now && +i.at > now - 6 * 3600e3 && !sent[i.id]).slice(0, 5);
      if (!due.length) continue;
      const bad = new Set();
      for (const it of due) {
        const res = await admin.messaging().sendEachForMulticast({
          tokens,
          data: {t: String(it.t || 'Domykacz').slice(0, 80), b: String(it.b || '').slice(0, 180), id: String(it.id).slice(0, 90)},
          webpush: {headers: {Urgency: 'high', TTL: '21600'}}
        });
        res.responses.forEach((r, i) => {
          const c = r.error && r.error.code;
          if (c === 'messaging/registration-token-not-registered' || c === 'messaging/invalid-registration-token' || c === 'messaging/invalid-argument') bad.add(tokens[i]);
        });
        sent[it.id] = now;
        sentCount++;
      }
      Object.keys(sent).forEach(k => { if (sent[k] < now - 14 * 864e5) delete sent[k]; });
      await logRef.set({sent});
      if (bad.size) { await doc.ref.update({tokens: (d.tokens || []).filter(x => x && !bad.has(x.t))}); removed += bad.size; }
    } catch (e) {
      console.error('błąd przy jednej z list:', e && e.code ? e.code : 'nieznany');
    }
  }
  return {lists: snap.docs.length, sent: sentCount, removed};
}
module.exports = {run};

if (require.main === module) {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) { console.error('Brak sekretu FIREBASE_SERVICE_ACCOUNT.'); process.exit(1); }
  let key;
  try { key = JSON.parse(raw); } catch (e) { console.error('Sekret FIREBASE_SERVICE_ACCOUNT nie jest poprawnym plikiem JSON.'); process.exit(1); }
  const admin = require('firebase-admin');
  admin.initializeApp({credential: admin.credential.cert(key)});
  run(admin, Date.now())
    .then(r => { console.log('Listy: ' + r.lists + ', wysłane: ' + r.sent + ', usunięte nieaktualne urządzenia: ' + r.removed); process.exit(0); })
    .catch(e => { console.error('Nie udało się:', e && e.code ? e.code : (e && e.message ? e.message.slice(0, 80) : 'błąd')); process.exit(1); });
}
