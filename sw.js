// How's Everyone: the small background part. No caching of pages.
// It shows the phone's notifications. The engine sends an empty signal, with no words in it, so
// nothing about anyone travels through the phone maker. When a signal arrives, this file asks the
// engine what is going on, using this phone's own pass (app.js keeps a copy where this file can
// read it), and picks one of three lines:
//   someone else is marked Need help   "<Name> needs help"            the emergency alert
//   otherwise                          "Have you tapped Doing OK today?"   my own missed check-in
//   the engine can't be reached        "Please open the app"          a phone must show something for every signal
// The signal doesn't say which it is. So when someone needs help AND my own check-in is overdue, it shows both.
var API = 'https://n8n-ja2h.srv1857775.hstgr.cloud/webhook/checkin-app';
var PASS_BOX = 'hows-everyone-pass', PASS_AT = './pass-for-nudges';
var APP = "How's Everyone";
var WAIT_MS = 8000;       // how long to wait for the engine before showing the plain line

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

function readPass() {
  return caches.open(PASS_BOX).then(function (c) { return c.match(PASS_AT); }).then(function (r) { return r ? r.text() : ''; });
}
function askEngine(pass) {
  var ctl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = setTimeout(function () { if (ctl) ctl.abort(); }, WAIT_MS);
  return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'state', pass: pass }), signal: ctl ? ctl.signal : undefined })
    .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('engine'); return r.json(); });
}
// What to show for the engine's answer: one line, or two. Kept apart so it can be tested (test/sw.test.js).
function linesFor(s, nowMs) {
  if (!s || !s.ok || !Array.isArray(s.people)) return [{ title: APP, body: 'Please open the app and have a look.', tag: 'look' }];
  var mine = { title: APP, body: 'Have you tapped Doing OK today? One tap and all is well.', tag: 'nudge' };
  var names = s.people.filter(function (p) { return p && p.help_since && !p.me; }).map(function (p) { return p.name; });
  if (!names.length) return [mine];
  var out = [{
    title: names.join(' and ') + (names.length > 1 ? ' need help' : ' needs help'),
    body: 'Please call or go to them now. Tap to open ' + APP + '.',
    tag: 'help', help: true
  }];
  // Is my own check-in overdue too? Then this signal may be my own reminder: show it as well.
  var me = s.me || {}, last = Date.parse(me.last_checkin || ''), hours = Number(me.settings && me.settings.start) || 24;
  if (!me.help_since && !isNaN(last) && nowMs >= last + hours * 3600000) out.push(mine);
  return out;
}
function show(line) {
  var o = { body: line.body, tag: line.tag, icon: 'icon.svg' };
  // A Need help alert is made as hard to miss as a web app can: it stays until tapped and buzzes again
  // if one is already showing (where the phone allows; an iPhone ignores these). It cannot break
  // through Do Not Disturb or a silenced phone.
  if (line.help) { o.requireInteraction = true; o.renotify = true; o.vibrate = [400, 150, 400, 150, 400, 150, 800]; }
  return self.registration.showNotification(line.title, o);
}
self.addEventListener('push', function (e) {
  e.waitUntil(readPass().then(function (pass) { return pass ? askEngine(pass) : null; })
    .catch(function () { return null; }).then(function (s) { return Promise.all(linesFor(s, Date.now()).map(show)); }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if ('focus' in list[i]) return list[i].focus();
    return self.clients.openWindow('./');
  }));
});
