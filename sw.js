// How's Everyone: the small background part. No caching, nothing stored.
// It also shows the phone nudge. The engine sends an empty signal, with no words in it, so the
// line below is the only thing a nudge ever says. Nothing about anyone travels through the phone maker.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  e.waitUntil(self.registration.showNotification("How's Everyone", {
    body: 'Have you tapped Doing OK today? One tap and all is well.',
    tag: 'nudge', icon: 'icon.svg'
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if ('focus' in list[i]) return list[i].focus();
    return self.clients.openWindow('./');
  }));
});
