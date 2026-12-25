const CACHE_NAME = 'taxi-uspeh-v147-audit-fixes';
const APP_SHELL = [
  './carpool-availability.js?v=85',
  './passenger-request-alerts.js?v=85',
  './carpool-common.js?v=82',
  './carpool-feed.js?v=82',
  './passenger-request-store.js?v=82',
  './carpool-requests.js?v=85',
  './carpool-bookings.js?v=82',
  './carpool-api.js?v=85',
  './carpool-ui.js?v=85',
  './carpool-work.js?v=85',
  './carpool-cities.mjs?v=80',
  './styles/carpool.css?v=82',
  './cargo-fare.js?v=77',
  './assistance-booking.js?v=78',
  './cargo-work.js?v=79',
  './cargo-controls.js?v=77',
  './styles/cargo-work.css?v=77',
  './',
  './sober-fare.js?v=74',
  './sober-pricing.js?v=80',
  './sober-dispatch.js?v=74',
  './driver-finance.js?v=79',
  './driver-services.mjs?v=78',
  './cargo-profile-controls.js?v=78',
  './driver-finance-controls.js?v=79',
  './index.html',
  './bus-schedule.js?v=76',
  './local-bus-schedule.js?v=76',
  './styles/bus-schedule.css?v=76',
  './customer-pricing.js?v=79',
  './customer-price-control.js?v=79',
  './customer-pricing-settings.js?v=78',
  './styles/customer-pricing.css?v=67',
  './client-home.js?v=85',
  './styles/client-home.css?v=85',
  './vehicle-categories.js?v=78',
  './vehicle-category-controls.js?v=79',
  './styles/vehicle-categories.css?v=69',
  './auction-core.js?v=79',
  './styles/auction.css?v=51',
  './styles/tailwind.css',
  './styles/booking-screen.css?v=77',
  './booking-screen.js?v=117',
  './taxi-api.js?v=1',
  './booking-route.js?v=78',
  './booking-sheet.js?v=54',
  './booking-core.js?v=90',
  './data/street-aliases-kz.js?v=1',
  './data/belousovka-catalog.js?v=2',
  './data/local-geo.js?v=1',
  './data/belousovka-house-search.js?v=3',
  './data/belousovka-house-point.js?v=1',
  './taxi-pricing.js?v=82',
  './pricing-adjustments.js?v=63',
  './delivery-pricing.js?v=82',
  './client-orders.js?v=92',
  './client-order-history.js?v=1',
  './order-service-schema.js?v=1',
  './pending-submission.js?v=1',
  './order-submission-diagnostics.js?v=1',
  './taxi-search-retry.js?v=1',
  './holiday-calendar.js',
  './drivers.html',
  './drivers.webmanifest',
  './driver-install.js?v=61',
  './driver-portal.js?v=89',
  './driver-order-recovery.js?v=2',
  './order-time.js?v=71',
  './driver-cabinet.js?v=79',
  './styles/driver-cabinet.css?v=72',
  './dispatcher.html',
  './dispatcher.js?v=88',
  './firebase-config.js',
  './food.html',
  './SHASHDVOR.html',
  './food.webmanifest',
  './shashlyk.webmanifest',
  './food-icon-192.png',
  './food-icon-512.png',
  './shashlyk-icon-192.png',
  './shashlyk-icon-512.png',
  './site.webmanifest',
  './favicon-32x32.png',
  './favicon-192x192.png',
  './apple-touch-icon.png',
  './pwa-icon-512x512.png',
  './pwa-maskable-512x512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(
    APP_SHELL.map(url => new Request(url, { cache: 'reload' }))
  )));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const requestUrl = new URL(event.request.url);
        const driverPage = /(?:^|\\/)drivers\\.html$/i.test(requestUrl.pathname);
        const fallbackPage = driverPage ? './drivers.html' : './index.html';
        const cachedPage = await caches.match(event.request, { ignoreSearch: true });
        return cachedPage || await caches.match(fallbackPage) || fetch(fallbackPage);
      })
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
      if (response.ok && new URL(event.request.url).origin === self.location.origin) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      }
      return response;
    }))
  );
});

self.addEventListener('notificationclick', event => {
  if (!event.notification.data?.url) return;
  event.stopImmediatePropagation();
  event.notification.close();
  const requestedUrl = event.notification.data && event.notification.data.url
    ? event.notification.data.url
    : './';
  const targetUrl = new URL(requestedUrl, self.registration.scope).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      const appClient = windowClients.find(client => client.url.startsWith(self.registration.scope));
      if (appClient) {
        if ('navigate' in appClient) {
          return appClient.navigate(targetUrl).then(navigatedClient => {
            return navigatedClient && 'focus' in navigatedClient ? navigatedClient.focus() : appClient.focus();
          });
        }
        return appClient.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow(targetUrl) : undefined;
    })
  );
});

// FCM использует этот уже зарегистрированный PWA service worker. В пуш не кладём
// адрес или телефон клиента: водитель увидит детали только после входа в кабинет.
let messagingWorkerReady = false;
let messagingWorkerError = 'push/worker-messaging-unavailable';

function initializeFirebaseMessaging() {
  if (messagingWorkerReady) return true;
  try {
    importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
    importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
    if (!firebase.apps?.length) {
      firebase.initializeApp({
        apiKey: 'AIzaSyDD9akfhmRpCwyWBRx1FJd-2mSjoItLLjE',
        authDomain: 'taxiuspeh-76d55.firebaseapp.com',
        projectId: 'taxiuspeh-76d55',
        storageBucket: 'taxiuspeh-76d55.firebasestorage.app',
        messagingSenderId: '678422371368',
        appId: '1:678422371368:web:64c7b4b48c102b3efda91d'
      });
    }
    const messaging = firebase.messaging();
    messaging.onBackgroundMessage(async payload => {
      // FCM already displays notification payloads (including console test messages).
      if (payload?.notification) return;
      const data = payload?.data || {};
      const url = data.url || './drivers.html#driver-online-orders';
      const tag = data.type === 'push_test' ? 'taxi-uspeh-push-test' : data.orderId ? `taxi-uspeh-order-${data.orderId}` : 'taxi-uspeh-order';
      if (data.type === 'passenger_request') {
        const age = Date.now() - Number(data.createdAt);
        if (!Number.isFinite(age) || age < -60000 || age > 300000) return;
      }
      if (data.type === 'new_order' || data.type === 'passenger_request') {
        // The open cabinet or another delivery path may already have shown this alert.
        try {
          if ((await self.registration.getNotifications({ tag })).length) return;
        } catch { /* Notification replacement still uses the same tag. */ }
      }
      return self.registration.showNotification(data.title || 'Новый онлайн-заказ', {
        body: data.body || 'Откройте кабинет, чтобы посмотреть маршрут и цену.',
        icon: './pwa-icon-512x512.png',
        badge: './favicon-192x192.png',
        tag,
        renotify: data.type !== 'passenger_request',
        vibrate: [180, 90, 180],
        data: { url }
      });
    });
    messagingWorkerReady = true;
    messagingWorkerError = '';
    return true;
  } catch (error) {
    messagingWorkerReady = false;
    messagingWorkerError = 'push/worker-messaging-unavailable';
    console.warn('Firebase Messaging недоступен в service worker:', error.message);
    return false;
  }
}

initializeFirebaseMessaging();

self.addEventListener('message', event => {
  if (event.data?.type !== 'TAXI_USPEH_GET_MESSAGING_STATUS') return;
  // If the SDK failed during a transient network error at worker startup, retry
  // initialization when the driver explicitly reconnects notifications.
  if (!messagingWorkerReady) initializeFirebaseMessaging();
  event.ports?.[0]?.postMessage({
    type: 'TAXI_USPEH_MESSAGING_STATUS',
    ready: messagingWorkerReady,
    error: messagingWorkerError
  });
});
