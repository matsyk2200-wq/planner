// Нагадування на телефон для Контент-планера.
// Запускається GitHub Actions кожні 15 хвилин: читає планер кожного користувача з Firestore
// і надсилає push-сповіщення на підписані пристрої.
import admin from 'firebase-admin';
import webpush from 'web-push';
import crypto from 'node:crypto';

const DIGEST_HOUR = 9;          // о котрій приходить ранкове нагадування (місцевий час)
const BEFORE_MIN = 60;          // за скільки хвилин до події з часом
const SITE = 'https://matsyk2200-wq.github.io/planner/';

if (!process.env.FIREBASE_SA) {
  console.log('Секрет FIREBASE_SA ще не додано — пропускаю.');
  process.exit(0);
}
const SA = JSON.parse(process.env.FIREBASE_SA);
admin.initializeApp({ credential: admin.credential.cert(SA) });
// Ключі для push виводяться зі службового ключа, тож окремий секрет не потрібен і вони завжди однакові.
const b64u = b => Buffer.from(b).toString('base64url');
const ecdh = crypto.createECDH('prime256v1');
for (let i = 0; ; i++) { try { ecdh.setPrivateKey(crypto.createHash('sha256').update(SA.private_key + '|vapid|' + i).digest()); break; } catch { if (i > 5) throw new Error('vapid'); } }
const VAPID_PUBLIC = b64u(ecdh.getPublicKey()), VAPID_PRIVATE = b64u(ecdh.getPrivateKey());
webpush.setVapidDetails('mailto:noreply@planer.app', VAPID_PUBLIC, VAPID_PRIVATE);
const db = admin.firestore();

const pad = n => String(n).padStart(2, '0');
const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const money = n => Math.round(n).toLocaleString('uk-UA').replace(/\u00a0/g, ' ') + ' ₴';
const keyOf = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const addDays = (k, n) => { const d = new Date(k + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return keyOf(d); };
const dsh = k => k.slice(8, 10) + '.' + k.slice(5, 7);
function localNow(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: (+p.hour % 24) * 60 + +p.minute };
}
// повтор оплат і підписок: щомісяця / щороку / разово
function occAt(anchor, per, i) {
  const [y, m, d] = anchor.split('-').map(Number);
  const dt = per === 'y' ? new Date(Date.UTC(y + i, m - 1, d)) : new Date(Date.UTC(y, m - 1 + i, d));
  return keyOf(dt);
}
function nextOcc(anchor, per, from) {
  if (!anchor) return ''; if (per === 'once') return anchor;
  let i = 0; while (occAt(anchor, per, i) < from && i < 1200) i++; return occAt(anchor, per, i);
}
const payKey = (p, d) => (p.payPer || 'm') === 'once' ? 'once' : (p.payPer === 'y' ? d.slice(0, 4) : d.slice(0, 7));
function feeDue(p, today) {
  if (!num(p.fee) || !p.payDate) return null; const per = p.payPer || 'm', paid = p.paidK || [];
  if (per === 'once') return paid.includes('once') ? null : p.payDate;
  let i = 0; while (occAt(p.payDate, per, i) < today && i < 1200) i++;
  for (let j = Math.max(0, i - 3); j <= i + 1; j++) { const d = occAt(p.payDate, per, j); if (!paid.includes(payKey(p, d))) return d; }
  return null;
}
const list = (arr, n = 3) => arr.slice(0, n).join(', ') + (arr.length > n ? ` і ще ${arr.length - n}` : '');

function build(S, now, sent) {
  const out = [], today = now.date, tm = addDays(today, 1);
  const P = id => (S.projects || []).find(p => p.id === id);
  const evs = (S.events || []).filter(e => e.date && !e.done);
  const label = e => (e.time ? e.time + ' ' : '') + (e.title || e.type || 'Подія');
  // 1) ранкове нагадування
  if (now.min >= DIGEST_HOUR * 60 && now.min < 22 * 60 && !sent['d:' + today]) {
    const lines = [];
    const tomorrow = evs.filter(e => e.date === tm).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
    const todayL = evs.filter(e => e.date === today).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
    const stages = [];
    (S.events || []).forEach(e => { if (e.done) return; if (e.dShot === tm) stages.push('зняти «' + (e.title || '') + '»'); if (e.dEdit === tm) stages.push('змонтувати «' + (e.title || '') + '»'); });
    if (tomorrow.length) lines.push('Завтра: ' + list(tomorrow.map(label)));
    if (stages.length) lines.push('Дедлайн завтра: ' + list(stages, 2));
    if (todayL.length) lines.push('Сьогодні: ' + list(todayL.map(label)));
    const due = [];
    (S.projects || []).forEach(p => { const d = feeDue(p, today); if (d && d <= today) due.push(`${p.name} ${money(num(p.fee))}`); });
    (S.pays || []).forEach(x => { if (!x.paid && x.date && x.date <= today) { const p = P(x.projectId); due.push(`${p ? p.name : (x.title || 'разова робота')} ${x.bar ? 'бартер' : money(num(x.amount))}`); } });
    (S.events || []).forEach(e => { const d = e.payDate || e.date; if (num(e.price) && !e.paid && d && d <= today) due.push(`${e.title || 'робота'} ${money(num(e.price))}`); });
    if (due.length) lines.push('Отримати оплату: ' + list(due, 2));
    const subs = (S.subs || []).filter(x => { const d = nextOcc(x.date, x.per || 'm', today); return d === tm || d === today; })
      .map(x => `${x.name} ${money(num(x.amount))}${nextOcc(x.date, x.per || 'm', today) === today ? ' (сьогодні)' : ''}`);
    if (subs.length) lines.push('Списання: ' + list(subs, 2));
    if (lines.length) {
      const title = tomorrow.length ? `Завтра ${tomorrow.length} ${tomorrow.length === 1 ? 'подія' : tomorrow.length < 5 ? 'події' : 'подій'}` : todayL.length ? 'Сьогодні в планері' : due.length ? 'Час отримати оплату' : 'Нагадування';
      out.push({ k: 'd:' + today, title, body: lines.join('\n'), tag: 'digest' });
    } else out.push({ k: 'd:' + today, skip: true });
  }
  // 2) за годину до події з часом
  evs.filter(e => e.date === today && /^\d\d:\d\d$/.test(e.time || '')).forEach(e => {
    const [h, m] = e.time.split(':').map(Number), left = h * 60 + m - now.min, k = 'h:' + e.id + ':' + today;
    if (left > 0 && left <= BEFORE_MIN + 15 && !sent[k]) {
      const p = P(e.projectId);
      out.push({ k, title: `О ${e.time}: ${e.title || e.type || 'подія'}`, body: [left <= 20 ? 'Вже скоро' : `Через ${left >= 55 ? 'годину' : left + ' хв'}`, e.timeEnd ? 'до ' + e.timeEnd : '', p ? p.name : ''].filter(Boolean).join(' · '), tag: 'ev-' + e.id });
    }
  });
  const badge = evs.filter(e => e.date <= today).length;
  return { out, badge };
}

const users = await db.collection('users').listDocuments();
let total = 0;
for (const u of users) {
  // публічний ключ для підписки: застосунок читає його зі свого розділу
  const vref = u.collection('meta').doc('vapid');
  if ((await vref.get()).get('pub') !== VAPID_PUBLIC) await vref.set({ pub: VAPID_PUBLIC });
  const subsSnap = await u.collection('push').get();
  if (subsSnap.empty) continue;
  const planSnap = await u.collection('planner').doc('main').get();
  let S = {}; try { S = JSON.parse((planSnap.exists && planSnap.get('data')) || '{}'); } catch { S = {}; }
  console.log('Користувач: пристроїв з нагадуваннями', subsSnap.size);
  const metaRef = u.collection('meta').doc('push');
  const meta = (await metaRef.get()).data() || {}; const sent = meta.sent || {};
  const tz = subsSnap.docs[0].get('tz') || 'Europe/Kyiv';
  let now; try { now = localNow(tz); } catch { now = localNow('Europe/Kyiv'); }
  const { out, badge } = build(S, now, sent);
  if (process.env.TEST_PUSH) out.unshift({ k: 'test:' + Date.now(), title: 'Тест нагадувань ✅', body: 'Якщо ти це бачиш, нагадування на телефон працюють. О 9:00 прийдуть події на завтра, оплати й підписки.', tag: 'test' });
  for (const n of out) {
    sent[n.k] = new Date().toISOString();
    if (n.skip) continue;
    const payload = JSON.stringify({ title: n.title, body: n.body, tag: n.tag, url: SITE, badge });
    for (const d of subsSnap.docs) {
      try { await webpush.sendNotification(d.get('sub'), payload, { TTL: 6 * 3600, urgency: 'high' }); total++; }
      catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) { await d.ref.delete(); console.log('прибрав неактивну підписку'); }
        else console.log('помилка надсилання', e.statusCode || '', e.body || e.message);
      }
    }
  }
  // чистимо старі позначки (старші за 3 дні)
  const cut = Date.now() - 3 * 864e5;
  for (const k of Object.keys(sent)) if (Date.parse(sent[k]) < cut) delete sent[k];
  await metaRef.set({ sent, at: new Date().toISOString() });
}
console.log('Користувачів:', users.length, '· надіслано сповіщень:', total);
