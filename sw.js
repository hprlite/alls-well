// How's Everyone: the small background part. No caching of pages.
// It shows the phone's notifications. The engine sends an empty signal, with no words in it, so
// nothing about anyone travels through the phone maker. When a signal arrives, this file asks the
// engine what is going on, using this phone's own pass (app.js keeps a copy where this file can
// read it), and picks one of these lines:
//   someone else is marked Need help, in any of my groups   the emergency alert, in Dave's words (12/27), one per person:
//        they tapped the red button     "<Name> is urgently asking for help"
//        they missed their check-in     "<Name> hasn't checked in since <day, time>"
//   someone's group was just told, or emailed (steps 3 and 4), and I left that buzz on: "<Name> hasn't checked in"
//   otherwise                          my own missed check-in: what the last step was (Dave, 12/27: the person
//                                      whose check-in is missed gets a buzz at every step, saying what just happened)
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
// My own line, by how far my missed check-in steps have got (me.steps_done: the last step that went).
// 0 is also what a test nudge shows.
var TAP = 'One tap on Doing OK lets everyone know you are fine.';
var MINE = [
  { title: APP, body: 'Have you tapped Doing OK today? One tap and all is well.', tag: 'nudge' },
  { title: APP, body: 'Have you tapped Doing OK today? One tap and all is well.', tag: 'nudge' },
  { title: 'You have not checked in', body: 'We just emailed you a reminder. Nobody else has been told yet. ' + TAP, tag: 'mine2' },
  { title: 'The group has been told', body: 'A post in the group says you have not checked in. ' + TAP, tag: 'mine3' },
  { title: 'Your friends were just emailed', body: 'They have been asked to check on you. ' + TAP, tag: 'mine4' },
  { title: 'You are now marked as Need help', body: 'Everyone\'s phone was alerted, and any family you listed was emailed. If you are OK, open the app and tap Doing OK.', tag: 'mine5' }
];
// What to show for the engine's answer: one line, or two. Kept apart so it can be tested (test/sw.test.js).
function linesFor(s, nowMs) {
  if (!s || !s.ok || !Array.isArray(s.alerts)) return [{ title: APP, body: 'Please open the app and have a look.', tag: 'look' }];
  var me = s.me || {}, step = Math.min(5, Math.max(0, Number(me.steps_done) || 0));
  var mine = MINE[step] || MINE[0];
  var out = [];
  // alerts: anyone in any of my groups I should hear about, whichever group the app last showed. The engine picks them.
  s.alerts.forEach(function (p) {
    if (!p || !p.name) return;
    var since = p.how === 'asked' ? '' : dayTime(p.last_checkin), tag = p.name + (p.group ? '-' + p.group : '');
    // The day and time lead the body: a lock screen cuts a long title short (seen on Dave's iPhone, 12/27).
    if (p.how === 'late') out.push({ title: p.name + " hasn't checked in",
      body: (since ? 'Not since ' + since + '. ' : p.over ? 'Not for more than ' + p.over + ' hours. ' : '') + (p.step === 4 ? 'Friends were just emailed.' : 'The group has been told.') + ' Can you check on them?', tag: 'late-' + tag });
    else out.push(since
      ? { title: p.name + " hasn't checked in",
          body: 'Not since ' + since + '. This may be an emergency. They asked to have this sent when this much time goes by. Please call or go to them now.', tag: 'help-' + tag, help: true }
      : { title: p.name + ' is urgently asking for help',
          body: 'This is likely an emergency. Please call or go to them now.', tag: 'help-' + tag, help: true });
  });
  out.sort(function (a, b) { return (b.help ? 1 : 0) - (a.help ? 1 : 0); });
  if (!out.length) return [mine];
  // Are my own steps running too, or my check-in overdue? Then this signal may be about me: show my line as well.
  var last = Date.parse(me.last_checkin || ''), hours = Number(me.settings && me.settings.start) || 24;
  if (step > 0 || (!me.help_since && !isNaN(last) && nowMs >= last + hours * 3600000)) out.push(mine);
  return out;
}
// "Sat, 8:10 am" on this phone's own clock; '' if the time can't be read.
function dayTime(iso) {
  var d = new Date(iso || '');
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-US', { weekday: 'short' }) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
}
function show(line) {
  var o = { body: line.body, tag: line.tag, icon: 'icon-192.png' };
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
