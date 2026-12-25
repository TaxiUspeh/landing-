import { readFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getHolidayForDate } from '../holiday-calendar.js';

const htmlFiles = ['index.html', 'drivers.html', 'dispatcher.html', 'food.html', 'SHASHDVOR.html'];
const failures = [];
const htmlByFile = new Map();
for (const file of htmlFiles) {
  const html = await readFile(file, 'utf8');
  htmlByFile.set(file, html);
  for (const match of html.matchAll(/<a\b[^>]*target=["']_blank["'][^>]*>/gi)) {
    if (!/rel=["'][^"']*noopener[^"']*["']/i.test(match[0])) failures.push(file + ': target=_blank without noopener');
  }

  for (const scriptMatch of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attributes = scriptMatch[1];
    const source = scriptMatch[2];
    if (/\bsrc\s*=/i.test(attributes)) continue;
    if (/type=["']application\/ld\+json["']/i.test(attributes)) {
      try {
        JSON.parse(source);
      } catch (error) {
        failures.push(file + ': invalid JSON-LD: ' + error.message);
      }
      continue;
    }
    const parseableSource = /type=["']module["']/i.test(attributes)
      ? source.replace(/^\s*import\s+[^;]+;\s*$/gm, '')
      : source;
    try {
      Function(parseableSource);
    } catch (error) {
      failures.push(file + ': inline script syntax error: ' + error.message);
    }
  }
}
const index = htmlByFile.get('index.html');
const drivers = htmlByFile.get('drivers.html');
const dispatcher = htmlByFile.get('dispatcher.html');
const food = htmlByFile.get('food.html');
const shashlyk = htmlByFile.get('SHASHDVOR.html');
for (const expected of ['BASE_PRICE: 800', 'от <strong>800 тенге</strong>', "register('./service-worker.js', { updateViaCache: 'none' })", 'нажмите «Отправить»']) {
  if (!index.includes(expected)) failures.push('index.html: missing ' + expected);
}
for (const expected of [
  'id="taxiCustomerPhone"',
  'id="taxiWishes"',
  'id="taxiFromCitySelect"',
  'Город отправления:',
  'Город назначения:',
  'id="taxi-wishes-toggle"',
  'id="taxiWishesContent"',
  'toggleTaxiWishes()',
  'resetTaxiWishesPanel',
  'Пожелания к заказу',
  "addWish('Нужен универсал')",
  'id="taxi-online-order-button"',
  'id="taxi-whatsapp-order-button"',
  'id="taxi-online-order-panel"',
  'id="taxi-online-order-message"',
  'id="driver-cabinet-link"',
  'href="./drivers.html"',
  'Заказать онлайн',
  'Через WhatsApp',
  'src="./client-orders.js?v=93"'
]) {
  if (!index.includes(expected)) failures.push('index.html: missing hybrid online order behavior ' + expected);
}
for (const expected of [
  "selectedTaxiCity('taxiFromCitySelect')",
  "selectedTaxiCity('taxiCitySelect')",
  'INTERCITY_PRICE_PER_KM: 230',
  'distanceFare(distMeters, CONFIG.TAXI, multiplier, isIntercity)',
  'function isIntercityTaxiRoute(points)',
  'Справочные цены для ручной сверки.',
  'buildTaxiGeocodingQuery(address, city)',
  'fetchWithTimeout(url, timeoutMs = 8000)',
  'getTaxiRatePoints()',
  'getTaxiRoutePoints()',
  'getRouteDistance(coordinates)',
  'data-taxi-stop-city',
  'Повторите расчёт или предложите свою цену.'
]) {
  if (!index.includes(expected)) failures.push('index.html: city-based taxi pricing is missing ' + expected);
}
const taxiCitySelectStart = index.indexOf('<select id="taxiCitySelect"');
const taxiCitySelectEnd = index.indexOf('</select>', taxiCitySelectStart);
if (taxiCitySelectStart < 0 || taxiCitySelectEnd < 0 || /₸/.test(index.slice(taxiCitySelectStart, taxiCitySelectEnd))) {
  failures.push('index.html: fixed fares must not be shown in the destination selector');
}
if (index.includes('calculateTaxiDatabaseFallback') || index.includes('Сумма тарифов из базы')) {
  failures.push('index.html: fixed fare fallback must not override road-distance pricing');
}
if (index.includes('findIntercityRate(destination)') || index.includes('findIntercityRate(origin)')) {
  failures.push('index.html: taxi pricing still infers a city from street text');
}

for (const expected of ['id="clientHome"', 'data-home-page="home"', 'data-home-page="services"', 'data-home-page="trips"', 'data-home-page="more"', 'data-home-service="taxi"', 'data-home-current', 'data-home-modal="busScheduleModal"', 'data-home-modal="stroyDomModal"', 'data-home-modal="techInspectionModal"', 'data-home-modal="insuranceModal"', './client-home.js?v=86', './styles/client-home.css?v=85', 'initClientHome(']) {
  if (!index.includes(expected)) failures.push('index.html: client home missing ' + expected);
}
if (index.includes('servicesActionsCarousel')) failures.push('index.html: retired home carousel remains');

for (const expected of [
  'id="holidayBanner"',
  'id="holidayBannerTitle"',
  'id="holidayBannerText"',
  'updateHolidayBanner()',
  'selectPriceAdjustment({ hour, modeledCars: cars, weather, holiday }, CONFIG.TAXI.MULTIPLIERS)',
  'priceMultiplier = pricingAdjustment.multiplier',
  "holiday: 'taxi_last_holiday_notification'",
  "weather: 'taxi_last_weather_notification'",
  "night: 'taxi_last_night_notification'",
  "document.addEventListener('visibilitychange', handleAppVisibilityChange)",
  '15 * 60 * 1000',
  'data: { url: \'./\' }'
]) {
  if (!index.includes(expected)) failures.push('index.html: missing holiday behavior ' + expected);
}

const holidayBannerIndex = index.indexOf('id="holidayBanner"');
const lineStatusIndex = index.indexOf('id="lineStatus"');
if (holidayBannerIndex === -1 || lineStatusIndex === -1 || holidayBannerIndex > lineStatusIndex) {
  failures.push('index.html: holiday banner must be separate and placed before line status');
}

const lineStatusStart = index.indexOf('window.checkLineStatus = async function()');
const lineStatusEnd = index.indexOf('function debounce(', lineStatusStart);
if (lineStatusStart === -1 || lineStatusEnd === -1) {
  failures.push('index.html: line status logic is missing');
} else {
  const lineStatusScript = index.slice(lineStatusStart, lineStatusEnd);
  for (const expected of [
    "statusEl.setAttribute('onclick', 'window.openMapModal()')",
    'Онлайн-машины:',
    'Модель влияет на тариф.',
    'updateHolidayBanner()'
  ]) {
    if (!lineStatusScript.includes(expected)) failures.push('index.html: line status behavior changed: ' + expected);
  }
  if (lineStatusScript.includes('ПРАЗДНИЧНЫЙ ДЕНЬ')) failures.push('index.html: holiday text still replaces the car status card');
}

const mapStart = index.indexOf('window.simMap = null;');
const mapEnd = index.indexOf('window.togglePreorder = function()', mapStart);
if (mapStart === -1 || mapEnd === -1) {
  failures.push('index.html: map simulation block is missing');
} else {
  const mapSimulation = index.slice(mapStart, mapEnd);
  for (const expected of [
    'Центр и магазины',
    'Школа и южная часть',
    'Западная часть Белоусовки',
    'Северная и восточная часть',
    'Белоусовка — Белокаменка',
    'Белоусовка — Секисовка',
    'Белоусовка — Прогресс',
    'Белоусовка — Черногорка',
    'Белоусовка — Краснопартизанское',
    "overview: 'full'",
    "geometries: 'geojson'",
    'taxiRoute(coordinates',
    'haversineMeters',
    'requestAnimationFrame(animateCars)',
    'initToken !== window.simInitToken',
    'data-map-view="district"',
    'navigator.geolocation.watchPosition',
    'navigator.geolocation.clearWatch',
    'enableHighAccuracy: true',
    'stopSimulationLocationTracking',
    'planApproachToUser',
    'approachRemainingMeters',
    'Онлайн-машина (модель)',
    'водитель ещё не назначен',
    'L.polyline(approachPoints',
    'routeData.duration',
    'approachLastRouteRequestAt',
    'Модель, водитель ещё не назначен',
    "const motionStateKey = 'taxi_sim_motion_v2'",
    'const desiredLocalCarCount = cars <= 2',
    'Math.round(cars * 0.65)',
    'persistSimulationMotionState()',
    'const restoredElapsedMs = restoredMotionState',
    'pauseAtKnownStop',
    'switchCarToRoute',
    'selectApproachCarByRoadTime',
    'taxiTable(coordinates',
    'minimumDuration',
    'findRouteStopIndexes'
  ]) {
    if (!mapSimulation.includes(expected)) failures.push('index.html: map simulation missing ' + expected);
  }

  const districtRouteCount = (mapSimulation.match(/kind: 'district'/g) || []).length;
  const localRouteCount = (mapSimulation.match(/kind: 'local'/g) || []).length;
  if (districtRouteCount !== 5) failures.push('index.html: expected 5 district routes, found ' + districtRouteCount);
  if (localRouteCount !== 4) failures.push('index.html: expected 4 local routes, found ' + localRouteCount);
  if (/const roadNodes\s*=/.test(mapSimulation)) failures.push('index.html: old straight-line road graph remains');
  if (/simInterval|setInterval/.test(mapSimulation)) failures.push('index.html: old interval map animation remains');
  if (/navigator\.geolocation\.getCurrentPosition/.test(mapSimulation)) failures.push('index.html: map still uses one-time geolocation instead of live tracking');
  if (/Водитель назначен/.test(mapSimulation)) failures.push('index.html: simulated car must not be presented as an assigned real driver');
  if (/id: 'local-places'/.test(mapSimulation)) failures.push('index.html: old single local route remains');
  if (/selectApproachCar\s*\(/.test(mapSimulation)) failures.push('index.html: random nearest-car selection remains');
}

const mapOverlayTag = index.match(/<div id="mapOverlayText"[^>]*>/)?.[0] || '';
if (!mapOverlayTag || /whitespace-nowrap/.test(mapOverlayTag)) failures.push('index.html: mobile map status can overflow the screen');

if (/WhatsApp Image 2026-08-24/.test(index)) failures.push('index.html: broken StroyDom image remains');
if (/chip\.innerHTML\s*=/.test(index)) failures.push('index.html: address history uses innerHTML');

for (const expected of [
  'id="driver-account"',
  'id="driver-app-header"',
  'driver-sticky-header',
  'id="driver-install-app-button"',
  'id="driver-install-app-message"',
  'id="driver-documents-modal"',
  'id="driver-documents-open"',
  'id="driver-mobile-primary-action"',
  'data-driver-mobile-action="documents"',
  'Отправить документы в WhatsApp',
  'openDriverDocumentsModal',
  'closeDriverDocumentsModal',
  'src="./driver-install.js?v=61"',
  'id="driver-login-button"',
  'id="driver-account-pending"',
  'id="driver-profile-balance"',
  'id="driver-work-status-card"',
  'id="driver-work-status-detail"',
  'id="driver-balance-history"',
  'id="driver-balance-history-list"',
  'id="driver-balance-history-more"',
  'id="driver-dispatcher-chat"',
  'id="driver-dispatcher-chat-form"',
  'id="driver-dispatcher-chat-list"',
  'Сигналы заказов и чата',
  'id="driver-order-alerts-toggle"',
  'id="driver-order-alerts-test"',
  'id="driver-order-alerts-note"',
  'id="driver-new-order-alert"',
  'id="driver-online-orders"',
  'id="driver-online-orders-list"',
  'Рабочий чат WhatsApp',
  'src="./driver-portal.js?v=90"',
  '<link rel="manifest" href="./drivers.webmanifest">',
  "register('./service-worker.js', { updateViaCache: 'none' })"
]) {
  if (!drivers.includes(expected)) failures.push('drivers.html: missing protected driver portal ' + expected);
}
if (drivers.includes('id="driver-shift-toggle"') || drivers.includes('Выйти на линию')) {
  failures.push('drivers.html: manual driver shift controls must not return');
}
if (/https:\/\/chat\.whatsapp\.com\//i.test(drivers)) failures.push('drivers.html: public orders-chat invite remains in page source');
if (/user-scalable=no|maximum-scale=1(?:\.0)?/i.test(drivers)) failures.push('drivers.html: browser zoom is disabled');

for (const expected of [
  '<meta name="robots" content="noindex, nofollow, noarchive">',
  'id="dispatcher-login-button"',
  'id="dispatcher-user-uid"',
  'id="add-driver-form"',
  'id="online-orders-title"',
  'id="online-orders-list"',
  'id="toggle-online-orders-section"',
  'id="online-orders-content"',
  'data-driver-stat-filter="all"',
  'data-driver-stat-filter="connected"',
  'id="driver-summary-modal"',
  'data-dispatcher-mobile-section="messages"',
  'id="dispatcher-messages-content"',
  'id="dispatcher-messages-form"',
  'id="dispatcher-messages-sound-toggle"',
  'id="dispatcher-mobile-navigation"',
  'data-dispatcher-mobile-section="orders"',
  'data-dispatcher-mobile-section="drivers"',
  'data-dispatcher-mobile-section="settings"',
  'id="mobile-orders-current-button"',
  'id="mobile-orders-history-button"',
  'id="orders-stat-searching"',
  'В кабинете',
  'Свободны',
  'Заняты',
  'id="drivers-list"',
  'src="./dispatcher.js?v=89"'
]) {
  if (!dispatcher.includes(expected)) failures.push('dispatcher.html: missing protected dispatcher behavior ' + expected);
}

for (const [file, html, expected] of [
  ['food.html', food, {
    manifest: '<link rel="manifest" href="./food.webmanifest">',
    canonical: 'https://taxiuspeh.github.io/landing-/food.html'
  }],
  ['SHASHDVOR.html', shashlyk, {
    manifest: '<link rel="manifest" href="./shashlyk.webmanifest">',
    canonical: 'https://taxiuspeh.github.io/landing-/SHASHDVOR.html'
  }]
]) {
  if (/user-scalable=no|maximum-scale=1(?:\.0)?/i.test(html)) failures.push(file + ': browser zoom is disabled');
  if (!html.includes(expected.manifest)) failures.push(file + ': dedicated manifest is missing');
  if (!html.includes(`rel="canonical" href="${expected.canonical}"`)) failures.push(file + ': canonical URL is missing');
  if (!html.includes("register('./service-worker.js', { updateViaCache: 'none' })")) failures.push(file + ': service worker registration is missing');
  for (const expectedText of [
    'function openWhatsAppUrl(url)',
    "const opened = window.open(url, '_blank')",
    'window.location.assign(url)',
    "status: 'prepared'",
    'Подтвердите отправку сообщения в WhatsApp'
  ]) {
    if (!html.includes(expectedText)) failures.push(file + ': missing reliable order behavior ' + expectedText);
  }
}

const foodOrderStart = food.indexOf('function placeOrder()');
const foodOrderEnd = food.indexOf('// --- Helpers ---', foodOrderStart);
const foodOrder = food.slice(foodOrderStart, foodOrderEnd);
if (!foodOrder.includes('openWhatsAppUrl(`https://api.whatsapp.com/send')) failures.push('food.html: order does not open WhatsApp directly');
if (!foodOrder.includes("phoneDigits.length !== 11")) failures.push('food.html: phone validation is missing');
if (!food.includes('Предзаказ подготовлен!') || !food.includes('Заказ подготовлен!')) failures.push('food.html: prepared order wording is missing');
if ((food.match(/function installApp\s*\(/g) || []).length !== 1) failures.push('food.html: installApp must be defined exactly once');

const shashOrderStart = shashlyk.indexOf('function proceedWithOrder()');
const shashOrderEnd = shashlyk.indexOf('// --- Standard Logic', shashOrderStart);
const shashOrder = shashlyk.slice(shashOrderStart, shashOrderEnd);
if (!shashlyk.includes('id="order-phone"')) failures.push('SHASHDVOR.html: customer phone field is missing');
if (!shashOrder.includes('openWhatsAppUrl(`https://wa.me/77055071640')) failures.push('SHASHDVOR.html: order does not open WhatsApp directly');
if (!shashOrder.includes("document.getElementById('order-phone').value = ''")) failures.push('SHASHDVOR.html: order phone cleanup is missing');
if (!shashlyk.includes('Бронь подготовлена!') || !shashlyk.includes('Заявка подготовлена!')) failures.push('SHASHDVOR.html: prepared request wording is missing');

const manifest = JSON.parse(await readFile('site.webmanifest', 'utf8'));
const driversManifest = JSON.parse(await readFile('drivers.webmanifest', 'utf8'));
const foodManifest = JSON.parse(await readFile('food.webmanifest', 'utf8'));
const shashlykManifest = JSON.parse(await readFile('shashlyk.webmanifest', 'utf8'));
const serviceWorker = await readFile('service-worker.js', 'utf8');
const tailwindStyles = await readFile('styles/tailwind.css', 'utf8');
const tailwindConfig = await readFile('tailwind.config.cjs', 'utf8');
const holidayCalendar = await readFile('holiday-calendar.js', 'utf8');
const serviceWorkerSource = await readFile('service-worker.js', 'utf8');

const moduleVersionFiles = [
  'index.html', 'service-worker.js', 'booking-screen.js', 'booking-core.js',
  'client-home.js', 'client-orders.js', 'driver-portal.js', 'delivery-pricing.js',
  'taxi-pricing.js', 'sober-pricing.js'
];
const moduleVersions = new Map();
for (const file of moduleVersionFiles) {
  const source = file === 'index.html' ? index
    : file === 'service-worker.js' ? serviceWorkerSource
      : await readFile(file, 'utf8');
  const pattern = /(?:\.\/)?(?:data\/)?(booking-core|taxi-pricing|delivery-pricing|street-aliases-kz)\.js(?:\?v=(\d+))?/g;
  for (const match of source.matchAll(pattern)) {
    const moduleName = match[1];
    const version = match[2] || '';
    if (!version) failures.push(file + ': missing cache version for ' + moduleName + '.js');
    if (!moduleVersions.has(moduleName)) moduleVersions.set(moduleName, new Set());
    moduleVersions.get(moduleName).add(version);
  }
}
for (const [moduleName, versions] of moduleVersions) {
  if (versions.size > 1) failures.push(moduleName + '.js: inconsistent cache versions ' + [...versions].join(', '));
}
if (!serviceWorkerSource.includes("'./client-order-history.js?v=1'")) {
  failures.push('service-worker.js: client-order-history.js?v=1 is missing from APP_SHELL');
}
if (!serviceWorkerSource.includes("caches.match(event.request, { ignoreSearch: true })")
  || !serviceWorkerSource.includes("const fallbackPage = driverPage ? './drivers.html' : './index.html'")) {
  failures.push('service-worker.js: navigation fallback must preserve the driver cabinet route');
}

const driverPortalSource = await readFile('driver-portal.js', 'utf8');
const dispatcherQuickSearchHtml = await readFile('dispatcher.html', 'utf8');
const dispatcherQuickSearchScript = await readFile('dispatcher.js', 'utf8');
const cacheVersion = Number(serviceWorker.match(/const CACHE_NAME = 'taxi-uspeh-v(\d+)-/)?.[1] || 0);
if (cacheVersion <= 88) failures.push('service-worker.js: classifieds cache version was not updated');
if (!serviceWorker.includes("'./holiday-calendar.js'")) failures.push('service-worker.js: holiday calendar is missing from the app shell');
if (!serviceWorker.includes("'./styles/tailwind.css'")) failures.push('service-worker.js: local Tailwind stylesheet is missing from the app shell');
if (!serviceWorker.includes("addEventListener('notificationclick'")) failures.push('service-worker.js: notification clicks do not open the app');
for (const expected of ['messagingWorkerReady', 'initializeFirebaseMessaging()', 'TAXI_USPEH_GET_MESSAGING_STATUS', 'TAXI_USPEH_MESSAGING_STATUS']) {
  if (!serviceWorkerSource.includes(expected)) failures.push('service-worker.js: Firebase Messaging readiness handshake is missing ' + expected);
}
for (const expected of ['waitForDriverServiceWorkerActivation', 'await registered.update()', 'verifyDriverMessagingWorker', 'TAXI_USPEH_GET_MESSAGING_STATUS', 'TAXI_USPEH_MESSAGING_STATUS', 'new MessageChannel()']) {
  if (!driverPortalSource.includes(expected)) failures.push('driver-portal.js: push worker readiness verification is missing ' + expected);
}
if (/taxi-uspeh-v(?:[1-9]|[1-3][0-9]|4[0-5])(?:-|')/.test(serviceWorker)) failures.push('service-worker.js: stale cache name remains');
if (tailwindStyles.length < 50000) failures.push('styles/tailwind.css: compiled stylesheet is unexpectedly small');
for (const expected of ['.bg-app-green', '.text-app-gold', '.bg-grill-dark', '.text-grill-accent']) {
  if (!tailwindStyles.includes(expected)) failures.push('styles/tailwind.css: missing ' + expected);
}
for (const expected of ["darkMode: 'class'", "'app-green': '#25D366'", "'grill-accent': '#FF8C00'"]) {
  if (!tailwindConfig.includes(expected)) failures.push('tailwind.config.cjs: missing ' + expected);
}
for (const [file, html] of htmlByFile) {
  if (/cdn\.tailwindcss\.com/.test(html)) failures.push(file + ': external Tailwind CDN remains');
  if (!html.includes('./styles/tailwind.css')) failures.push(file + ': local Tailwind stylesheet is missing');
}
if (!dispatcherQuickSearchHtml.includes('id="driver-quick-search"')) failures.push('dispatcher.html: quick driver search field is missing');
if (!dispatcherQuickSearchHtml.includes('id="driver-quick-search-results"')) failures.push('dispatcher.html: quick driver search results are missing');
if (!dispatcherQuickSearchScript.includes('function driverMatchesSearch(')) failures.push('dispatcher.js: unified driver search matcher is missing');
if (!dispatcherQuickSearchScript.includes('function openDriverFromQuickSearch(')) failures.push('dispatcher.js: quick search driver navigation is missing');
for (const expected of ['id="orders-stat-cancelled"', 'data-order-report-filter="cancelled"', 'id="driver-orders-report-modal"']) {
  if (!dispatcherQuickSearchHtml.includes(expected)) failures.push('dispatcher.html: missing full order report control ' + expected);
}
for (const expected of ['function openDriverOrdersReport(', 'function cancellationActorDetails(', "cancelledBy: 'dispatcher'", "cancelledBy: 'client'"]) {
  if (!dispatcherQuickSearchScript.includes(expected)) failures.push('dispatcher.js: missing cancellation or driver report detail ' + expected);
}
if (!drivers.includes('id="driver-mobile-share"')) failures.push('drivers.html: persistent mobile share button is missing');
if (!drivers.includes('href="./index.html"') || !drivers.includes('Пассажир')) failures.push('drivers.html: passenger mode button is missing');
for (const expected of [
  "'./food.webmanifest'",
  "'./shashlyk.webmanifest'",
  "'./food-icon-192.png'",
  "'./food-icon-512.png'",
  "'./shashlyk-icon-192.png'",
  "'./shashlyk-icon-512.png'",
  "'./driver-portal.js?v=90'",
  "'./driver-order-recovery.js?v=2'",
  "'./drivers.webmanifest'",
  "'./dispatcher.html'",
  "'./dispatcher.js?v=89'",
  "'./firebase-config.js'",
  "'./client-orders.js?v=93'",
  "'./client-home.js?v=86'",
  "'./styles/client-home.css?v=85'",
  'const cachedPage = await caches.match(event.request, { ignoreSearch: true })'
]) {
  if (!serviceWorker.includes(expected)) failures.push('service-worker.js: missing ' + expected);
}
for (const expected of ['2026-03-09', '2026-03-24', '2026-03-25', '2026-05-11', '2026-05-27', '2026-10-26', "start: '03-15'", 'fromYear: 2026']) {
  if (!holidayCalendar.includes(expected)) failures.push('holiday-calendar.js: missing official 2026 date ' + expected);
}
if (/\bduration\s*:/.test(holidayCalendar)) failures.push('holiday-calendar.js: duration-based holiday calculation remains');

function localDate(year, month, day) {
  return new Date(year, month - 1, day, 12, 0, 0);
}

for (const testCase of [
  [2026, 1, 1, 'Новый год', false],
  [2026, 1, 2, 'Новый год', false],
  [2026, 1, 3, null, false],
  [2026, 3, 8, 'Международный женский день', false],
  [2026, 3, 9, 'Международный женский день', true],
  [2026, 3, 10, null, false],
  [2026, 3, 15, 'День Конституции Республики Казахстан', false],
  [2026, 3, 21, 'Наурыз мейрамы', false],
  [2026, 3, 23, 'Наурыз мейрамы', false],
  [2026, 3, 24, 'Наурыз мейрамы', true],
  [2026, 3, 25, 'Наурыз мейрамы', true],
  [2026, 3, 26, null, false],
  [2026, 5, 9, 'День Победы', false],
  [2026, 5, 10, null, false],
  [2026, 5, 11, 'День Победы', true],
  [2026, 5, 27, 'Курбан айт', false],
  [2026, 5, 28, null, false],
  [2026, 8, 30, null, false],
  [2026, 10, 25, 'День Республики', false],
  [2026, 10, 26, 'День Республики', true],
  [2026, 10, 27, null, false],
  [2026, 12, 16, 'День Независимости', false],
  [2027, 3, 15, 'День Конституции Республики Казахстан', false]
]) {
  const [year, month, day, expectedName, expectedObserved] = testCase;
  const holiday = getHolidayForDate(localDate(year, month, day));
  const actualName = holiday ? holiday.name : null;
  if (actualName !== expectedName) failures.push(`holiday-calendar.js: ${year}-${month}-${day} expected ${expectedName}, found ${actualName}`);
  if (holiday && holiday.observed !== expectedObserved) failures.push(`holiday-calendar.js: ${year}-${month}-${day} observed flag is incorrect`);
}
for (const [name, appManifest, expectedStart] of [
  ['site.webmanifest', manifest, './'],
  ['drivers.webmanifest', driversManifest, './drivers.html'],
  ['food.webmanifest', foodManifest, './food.html'],
  ['shashlyk.webmanifest', shashlykManifest, './SHASHDVOR.html']
]) {
  if (appManifest.start_url !== expectedStart) failures.push(name + ': incorrect start_url');
  if (name !== 'site.webmanifest' && appManifest.id !== expectedStart) failures.push(name + ': incorrect app id');
  for (const icon of appManifest.icons) {
    await access(resolve(icon.src.replace(/^\.\//, '').replace(/^\/landing-\//, '')))
      .catch(() => failures.push('missing icon: ' + icon.src));
  }
}
for (const file of ['service-worker.js', 'holiday-calendar.js', 'drivers.webmanifest', 'firebase-config.js', 'client-orders.js', 'order-submission-diagnostics.js', 'taxi-search-retry.js', 'driver-portal.js', 'driver-order-recovery.js', 'dispatcher.js', 'firestore.rules', 'firestore.indexes.json', 'functions/index.js', 'functions/new-order-push.js', 'functions/push-token-cleanup.cjs', 'functions/carpool-booking-push.cjs', 'functions/package.json', 'firebase.json', '.firebaserc', 'robots.txt', 'sitemap.xml']) await access(file).catch(() => failures.push('missing ' + file));

for (const file of ['client-home.js', 'client-orders.js', 'order-submission-diagnostics.js', 'taxi-search-retry.js', 'driver-portal.js', 'driver-order-recovery.js', 'dispatcher.js', 'firebase-config.js', 'service-worker.js', 'functions/index.js', 'functions/new-order-push.js', 'functions/push-token-cleanup.cjs', 'functions/carpool-booking-push.cjs']) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) failures.push(`${file}: syntax error: ${result.stderr.trim()}`);
}

const clientOrders = await readFile('client-orders.js', 'utf8');
const orderSubmissionDiagnostics = await readFile('order-submission-diagnostics.js', 'utf8');
const taxiSearchRetry = await readFile('taxi-search-retry.js', 'utf8');
const firebaseConfig = await readFile('firebase-config.js', 'utf8');
const taxiApi = await readFile('taxi-api.js', 'utf8');
const driverPortal = await readFile('driver-portal.js', 'utf8');
const dispatcherScript = await readFile('dispatcher.js', 'utf8');
const firestoreRules = await readFile('firestore.rules', 'utf8');
const driverPushFunctions = await readFile('functions/index.js', 'utf8');
const firestoreIndexes = JSON.parse(await readFile('firestore.indexes.json', 'utf8'));
for (const expected of ['describeSubmissionFailure', 'submissionFailureLabel', 'submissionFailureMessage']) {
  if (!clientOrders.includes(expected)) failures.push('client-orders.js: missing submission diagnostics ' + expected);
}
for (const expected of ["'permission-denied'", 'unavailable:', "'deadline-exceeded'"]) {
  if (!orderSubmissionDiagnostics.includes(expected)) failures.push('order-submission-diagnostics.js: missing Firebase error mapping ' + expected);
}
for (const expected of ["cancelledBy: 'client'", "cancellationRequestedBy: 'client'"]) {
  if (!clientOrders.includes(expected)) failures.push('client-orders.js: missing client cancellation audit field ' + expected);
}
for (const expected of ["requeuedBy: 'driver'", 'requeuedByDriverId: currentDriverId']) {
  if (!driverPortal.includes(expected)) failures.push('driver-portal.js: missing driver requeue audit field ' + expected);
}
for (const expected of ["searchPeriodStartedAt: serverTimestamp()", 'taxiSearchPauseRetryDelay(error, taxiSearchPauseRetryAttempts)']) {
  if (!clientOrders.includes(expected)) failures.push('client-orders.js: missing taxi search retry behavior ' + expected);
}
for (const expected of ["'network-request-failed'", "'deadline-exceeded'", '30000']) {
  if (!taxiSearchRetry.includes(expected)) failures.push('taxi-search-retry.js: missing bounded retry policy ' + expected);
}
if (!driverPortal.includes("searchPeriodStartedAt: serverTimestamp()")) failures.push('driver-portal.js: taxi requeue does not reset search window');
if (!firestoreRules.includes("request.resource.data.searchPeriodStartedAt == request.time")) failures.push('firestore.rules: taxi requeue timestamp is not validated');
for (const expected of ["request.resource.data.cancelledBy == 'client'", "request.resource.data.cancellationRequestedBy == 'client'", "request.resource.data.requeuedBy == 'driver'"]) {
  if (!firestoreRules.includes(expected)) failures.push('firestore.rules: missing order audit permission ' + expected);
}
if (!firestoreIndexes.indexes.some((index) => index.collectionGroup === 'balanceHistory'
  && index.queryScope === 'COLLECTION'
  && index.fields?.[0]?.fieldPath === 'driverId'
  && index.fields?.[1]?.fieldPath === 'changedAt'
  && index.fields?.[1]?.order === 'DESCENDING')) {
  failures.push('firestore.indexes.json: balance history index is missing');
}
if (!firestoreIndexes.indexes.some((index) => index.collectionGroup === 'driverMessages'
  && index.queryScope === 'COLLECTION'
  && index.fields?.[0]?.fieldPath === 'driverUid'
  && index.fields?.[1]?.fieldPath === 'driverId'
  && index.fields?.[2]?.fieldPath === 'createdAt'
  && index.fields?.[2]?.order === 'DESCENDING')) {
  failures.push('firestore.indexes.json: driver messages index is missing');
}
for (const expected of [
  'signInAnonymously',
  'auth.authStateReady()',
  'async function ensureFirebaseUser()',
  'export { app, auth, db, googleProvider, getFirebaseUser, ensureFirebaseUser }'
]) {
  if (!firebaseConfig.includes(expected)) failures.push('firebase-config.js: missing ' + expected);
}
for (const expected of [
  "await import('./firebase-config.js')",
  '/api/taxi/route',
  '/api/taxi/table',
  'Authorization',
  'user.getIdToken()'
]) {
  if (!taxiApi.includes(expected)) failures.push('taxi-api.js: missing ' + expected);
}
for (const expected of [
  'ensureFirebaseUser', "collection(db, 'orders')", "doc(db, 'orderContacts'", "status: 'searching'",
  'window.getDeliveryFareForOrder?.()', 'Подбираем другого водителя', 'CANCELLATION_REQUEST_STATUSES',
  'prepareClientOrderSound()', 'playClientOrderStatusSound(status)', 'signalClientOrderStatusChange(previousStatus, activeOrder)',
  "['accepted', 'arrived']",
  "cancellationRequestStatus: 'pending'", 'компенсацию 500 ₸'
]) {
  if (!clientOrders.includes(expected)) failures.push('client-orders.js: missing ' + expected);
}
for (const expected of [
  'runTransaction',
  "where('status', '==', 'searching')",
  "where('assignedDriverUid', '==', user.uid)",
  'Позвонить клиенту',
  'Notification.requestPermission()',
  'registration.showNotification(title, options)',
  'navigator.vibrate([180, 90, 180])',
  'window.AudioContext || window.webkitAudioContext',
  'snapshot.docChanges()',
  'initialOpenOrdersLoaded',
  'findRecoverableOpenOrders',
  'includeMetadataChanges: true',
  'taxi-uspeh-driver-open-orders-sync-v1',
  'queueRecoveredOpenOrders',
  'refreshDriverOrderWatchesAfterReconnect',
  'navigator.onLine',
  'signalNewOrder(order)',
  'updateOrdersPageTitle()',
  "doc(db, 'driverStates', currentUser.uid)",
  "status: 'busy'",
  "status: 'available'",
  'touchDriverHeartbeat()',
  'repairMissingBusyState()',
  "collection(db, 'balanceHistory')",
  'watchBalanceHistory(currentDriverId)',
  'commissionRate: orderCommission(order).rate',
  'commissionBaseAmount',
  'BALANCE_HISTORY_RESPONSE_TIMEOUT_MS',
  'BALANCE_HISTORY_PAGE_SIZE = 20',
  'BALANCE_HISTORY_EXPANDED_PREFERENCE_KEY',
  'toggleBalanceHistory',
  'stopBalanceHistoryWatch',
  'Нажмите, чтобы показать',
  'loadMoreBalanceHistory',
  "orderBy('changedAt', 'desc')",
  "collection(db, 'driverMessages')",
  "orderBy('createdAt', 'desc')",
  'watchDriverChat(user, driverId)',
  'mobilePrimaryAction',
  'mobileShare',
  'shareTaxiUspehWorkLink()',
  "https://taxiuspeh.github.io/landing-/drivers.html",
  "accepted: ['arrived', 'Я подъехал']",
  "arrived: ['completed', 'Завершить заказ']",
  'updateMobilePrimaryAction()',
  'openDispatcherChatFromMobile()',
  "dataset.driverMobileAction === 'chat'",
  "firebase-messaging.js",
  'enableDriverPushSubscription',
  "doc(db, 'driverPushTokens'",
  'webPushVapidKey',
  'sendDriverChatMessage(event)',
  'playChatSound()',
  'signalDispatcherChatReply()',
  "sender: 'driver'",
  'showBalanceHistoryUnavailable',
  'lastCommissionOrderId',
  "doc(db, 'balanceHistory', orderId)",
  'REQUEUEABLE_ORDER_STATUSES',
  'returnOrderToSearch(orderId, expectedStatus, reason)',
  "requeueReason: REQUEUE_REASONS.some",
  'cancellationRequestStatus === \'pending\'',
  'Ожидайте решения диспетчера'
]) {
  if (!driverPortal.includes(expected)) failures.push('driver-portal.js: missing ' + expected);
}
if (!firestoreRules.includes("resource.data.status == 'accepted' && request.resource.data.status == 'arrived'")) {
  failures.push('firestore.rules: direct accepted-to-arrived transition is missing');
}
if (!firestoreRules.includes("resource.data.status == 'arrived' && request.resource.data.status == 'completed'")) {
  failures.push('firestore.rules: direct arrived-to-completed transition is missing');
}
for (const expected of [
  "collection(db, 'orders')",
  "collection(db, 'orderContacts')",
  "collection(db, 'driverStates')",
  'runTransaction',
  'driverAvailabilityInfo(driver)',
  'Отменить заказ',
  'commissionAmount',
  'commissionBaseAmount',
  'Комиссия ${rate}%',
  'assignOrderManually(orderId, driverId)',
  'manualAssignmentCandidates(order',
  'Введите ID водителя',
  'Назначить водителя',
  'Кабинет водителя ID',
  'Подробнее и действия',
  'setOrderExpanded(orderId, expanded)',
  'openDriverSummary(filter)',
  'driverSummaryFilterDetails(filter)',
  'setOnlineOrdersSectionCollapsed(collapsed)',
  "collection(db, 'driverMessages')",
  'startDriverMessagesListener()',
  'openDriverMessageConversation(driverUid)',
  'sendDispatcherMessage(event)',
  'toggleDispatcherChatSound()',
  'playDispatcherChatSound()',
  'expandedOrderIds',
  "mobileDispatcherSection = 'orders'",
  "mobileOrdersView = 'current'",
  'setMobileDispatcherSection(section',
  'setMobileOrdersView(view)',
  'updateMobileOrdersFilter(currentCount, historyCount)',
  'dataset.orderHistory',
  "resolveClientCancellation(order, 'free')",
  "resolveClientCancellation(order, 'false_call_fee')",
  'Ложный вызов · 500 ₸'
]) {
  if (!dispatcherScript.includes(expected)) failures.push('dispatcher.js: missing ' + expected);
}
for (const expected of [
  'match /orders/{orderId}',
  'match /orderContacts/{orderId}',
  'validClientOrderCreate()',
  'clientRequestsCancellationAfterAssignment()',
  'driverAcceptsSearchingOrder(orderId)',
  'assignedDriverAdvancesOrder(orderId)',
  'assignedDriverReturnsOrderToSearch(orderId)',
  'match /driverStates/{accountUid}',
  'match /driverMessages/{messageId}',
  'validOwnDriverMessageCreate()',
  'validAdminDriverMessageCreate()',
  'adminMarksDriverMessageRead()',
  'driverIsAvailable()',
  'driverBecomesBusyWithOrder(orderId)',
  'driverBecomesAvailableAfter(orderId)',
  'driverBecomesAvailableAfterRequeue(orderId)',
  'validCommissionSettlement(orderId, driverId)',
  'validOwnOnlineCommissionHistoryCreate(entryId)',
  'driverAppliesOwnOnlineCommission(driverId)',
  "resource.data.get('cancellationRequestStatus', '') != 'pending'",
  "'commissionRate', 'commissionBaseAmount', 'commissionAmount'",
  "resource.data.status == 'searching'",
  'match /driverPushTokens/{tokenId}'
]) {
  if (!firestoreRules.includes(expected)) failures.push('firestore.rules: missing ' + expected);
}
for (const expected of [
  "onDocumentCreated(",
  "{ document: 'orders/{orderId}', retry: true, timeoutSeconds: 60 }",
  "collection('driverPushTokens')",
  "where('enabled', '==', true)",
  'createNewOrderPushHandler'
]) {
  if (!driverPushFunctions.includes(expected)) failures.push('functions/index.js: missing ' + expected);
}
const newOrderPushFunctions = await readFile('functions/new-order-push.js', 'utf8');
for (const expected of [
  'sendEachForMulticast',
  'driverPushDeliveries',
  'Some new-order pushes need retry',
  'Откройте кабинет, чтобы посмотреть маршрут и цену.',
  "TTL: '300'"
]) {
  if (!newOrderPushFunctions.includes(expected)) failures.push('functions/new-order-push.js: missing ' + expected);
}
const pushTokenCleanup = await readFile('functions/push-token-cleanup.cjs', 'utf8');
for (const expected of ['runTransaction', 'transaction.delete']) {
  if (!pushTokenCleanup.includes(expected)) failures.push('functions/push-token-cleanup.cjs: missing ' + expected);
}
const carpoolBookingPush = await readFile('functions/carpool-booking-push.cjs', 'utf8');
for (const expected of [
  'driverPushDeliveries',
  'sendEachForMulticast',
  'removeInvalidPushSubscription',
  'Carpool booking push temporarily unavailable'
]) {
  if (!carpoolBookingPush.includes(expected)) failures.push('functions/carpool-booking-push.cjs: missing ' + expected);
}

const auditBookingScreen = await readFile('booking-screen.js', 'utf8');
const auditClientOrders = await readFile('client-orders.js', 'utf8');
const auditDispatcher = await readFile('dispatcher.js', 'utf8');
const auditCatalog = await readFile('data/belousovka-catalog.js', 'utf8');
const auditPushActions = await readFile('functions/push-actions.js', 'utf8');
const auditCabinetCss = await readFile('styles/driver-cabinet.css', 'utf8');
const auditManifest = JSON.parse(await readFile('site.webmanifest', 'utf8'));
const auditPackage = JSON.parse(await readFile('package.json', 'utf8'));

for (const expected of [
  'unique.size === 0',
  "button.addEventListener('click', () => chooseCitySuggestion(item.name))",
  'geocoder.search(query, center, city)',
  'taxi-order-submission-finished',
  "$('bookingDeliveryCalculation').hidden = !full || !deliveryFare?.calculation",
  "$('bookingPriceReason').hidden = !full || !deliveryFare"
]) {
  if (!auditBookingScreen.includes(expected)) failures.push('booking-screen.js: missing ' + expected);
}
for (const forbidden of ['pointerdown', 'geocoder.search(raw)', 'setTimeout(() => { submitting']) {
  if (auditBookingScreen.includes(forbidden)) failures.push('booking-screen.js: obsolete behavior remains: ' + forbidden);
}
for (const expected of [
  'customerOrderReference(user)',
  'customerOrderBatch(orderRef, user)',
  '...coordinateFields(route)',
  'auth.currentUser?.uid',
  'let carpoolClientMounted = false',
  'cargoServiceDetails',
  'auctionServiceDetails'
]) {
  if (!auditClientOrders.includes(expected)) failures.push('client-orders.js: missing ' + expected);
}
for (const expected of ['cargoServiceDetails', 'auctionServiceDetails']) {
  if (!auditDispatcher.includes(expected)) failures.push('dispatcher.js: missing shared order schema ' + expected);
}
for (const expected of ['STREET_ALIASES_KZ', '(?=\\s|$)', 'көшесі|көше']) {
  if (!auditCatalog.includes(expected)) failures.push('data/belousovka-catalog.js: missing ' + expected);
}
for (const expected of ['fcmOptions: { link: url }', 'sober-ready:${orderId}:${soberReadyRevision}']) {
  if (!auditPushActions.includes(expected)) failures.push('functions/push-actions.js: missing ' + expected);
}
if (!auditCabinetCss.includes('flex-wrap: wrap')) failures.push('styles/driver-cabinet.css: narrow wallet wrapping is missing');
if (/maximum-scale=1(?:\\.0)?|user-scalable=no/i.test(index)) failures.push('index.html: mobile zoom must remain available');
if (auditManifest.start_url !== './' || auditManifest.scope !== './'
  || !auditManifest.icons.every(icon => icon.src.startsWith('./'))) {
  failures.push('site.webmanifest: app paths must be relative to the hosting root');
}
if (!serviceWorkerSource.includes("'./order-service-schema.js?v=1'")) failures.push('service-worker.js: shared order schema is missing from APP_SHELL');
if (!auditPackage.scripts.check.includes('scripts/order-service-schema.test.mjs')) failures.push('package.json: shared order schema regression test is not part of npm run check');

if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('Site checks passed (' + htmlFiles.length + ' HTML pages).');

const driverInstall = await readFile('driver-install.js', 'utf8');
for (const event of ['beforeinstallprompt', 'appinstalled']) {
  if (!driverInstall.includes(`addEventListener('${event}'`)) throw new Error(`Missing install handler: ${event}`);
}
