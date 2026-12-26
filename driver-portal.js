import { createPassengerRequestAlerts } from './passenger-request-alerts.js?v=85';
import { findRecoverableOpenOrders, latestOrderChangeMillis } from './driver-order-recovery.js?v=2';
import { initCarpoolWork } from './carpool-work.js?v=85';
import { createCarpoolApi } from './carpool-api.js?v=85';
import { isMeteredCargo, cargoCanComplete, cargoFareDescription } from './cargo-fare.js?v=77';
import { createCargoWorkControls } from './cargo-controls.js?v=77';
import { updateCargoWork } from './cargo-work.js?v=79';
import { navigationRoute } from './booking-route.js?v=78';
import { orderTimeInfo } from './order-time.js?v=71';
import { normalizeCity } from './booking-core.js?v=78';
import { serviceEnabled, allowedOrderServices, profileForOrder, assignmentVehicle, serviceDirection } from './driver-services.mjs?v=78';
import { priceDescription, retryPriceConflict } from './customer-pricing.js?v=78';
import { initDriverCabinet } from './driver-cabinet.js?v=79';
import { financeSettings, hasFinanceSettings, fundingFor, hasOrderFunds, reserveCommission, orderCommission, commissionReason, reservedCommission } from './driver-finance.js?v=79';
import { driverCanServeOrder, driverCategorySummary, orderCategorySummary } from './vehicle-categories.js?v=78';
import { auctionOfferId, currentAuctionOffer, validAuctionPrice, validArrivalMinutes, OFFER_LIFETIME_MS } from './auction-core.js?v=79';
import { app, auth, db, googleProvider } from './firebase-config.js';
import {
    getRedirectResult,
    onAuthStateChanged,
    signInWithPopup,
    signInWithRedirect,
    signOut
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
    Timestamp,
    addDoc,
    collection,
    doc,
    getDoc,
    getDocs,
    limit,
    onSnapshot,
    orderBy,
    query,
    runTransaction,
    serverTimestamp,
    setDoc,
    startAfter,
    updateDoc,
    where
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
    getMessaging,
    getToken,
    onMessage,
    isSupported as isMessagingSupported
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';

let unsubscribeOwnOffers = null;
let unsubscribeAuctionOrders = null;
let auctionOrders = [];
const ownAuctionOffers = new Map();
const auctionDrafts = new Map();
let withdrawingOffers = false;

const ACTIVE_ORDER_STATUSES = new Set(['accepted', 'en_route', 'arrived', 'in_trip']);
const REQUEUEABLE_ORDER_STATUSES = new Set(['accepted', 'en_route', 'arrived']);
const REQUEUE_REASONS = [
    ['car_issue', 'Неисправность автомобиля'],
    ['cannot_continue', 'Не могу продолжить заказ'],
    ['other', 'Другая причина']
];
const CLIENT_CANCELLATION_REASON_LABELS = {
    plans_changed: 'Изменились планы',
    no_longer_needed: 'Такси больше не нужно',
    called_other_taxi: 'Заказал другое такси',
    other: 'Другая причина'
};
const NEXT_ORDER_STATUS = {
    accepted: ['arrived', 'Я подъехал'],
    // Старый промежуточный статус оставлен только для заказов, созданных до упрощения.
    en_route: ['arrived', 'Я подъехал'],
    arrived: ['completed', 'Завершить заказ'],
    in_trip: ['completed', 'Завершить поездку']
};
const ORDER_ALERTS_PREFERENCE_KEY = 'taxi-uspeh-driver-order-alerts';
const DEFAULT_PAGE_TITLE = document.title;
const DRIVER_HEARTBEAT_INTERVAL_MS = 60 * 1000;
const BALANCE_HISTORY_RESPONSE_TIMEOUT_MS = 6000;
const BALANCE_HISTORY_PAGE_SIZE = 20;
const BALANCE_HISTORY_EXPANDED_PREFERENCE_KEY = 'taxi-uspeh-driver-balance-history-expanded';
const DRIVER_PUSH_DEVICE_ID_KEY = 'taxi-uspeh-driver-push-device-id-v1';
const DRIVER_PUSH_BINDING_KEY = 'taxi-uspeh-driver-push-binding-v2';
const DRIVER_PUSH_TIMEOUT_MS = 15000;
const OFFLINE_DRIVER_STATE = Object.freeze({ status: 'offline', activeOrderId: '' });
const AVAILABLE_DRIVER_STATE = Object.freeze({ status: 'available', activeOrderId: '' });

const elements = {
    loading: document.getElementById('driver-auth-loading'),
    signedOut: document.getElementById('driver-signed-out'),
    signedIn: document.getElementById('driver-signed-in'),
    loginButton: document.getElementById('driver-login-button'),
    logoutButton: document.getElementById('driver-logout-button'),
    userPhoto: document.getElementById('driver-user-photo'),
    userPlaceholder: document.getElementById('driver-user-placeholder'),
    userName: document.getElementById('driver-user-name'),
    userEmail: document.getElementById('driver-user-email'),
    userUid: document.getElementById('driver-user-uid'),
    copyUid: document.getElementById('driver-copy-uid'),
    pending: document.getElementById('driver-account-pending'),
    profile: document.getElementById('driver-profile'),
    profileName: document.getElementById('driver-profile-name'),
    profileCar: document.getElementById('driver-profile-car'),
    profileBalance: document.getElementById('driver-profile-balance'),
    workStatusCard: document.getElementById('driver-work-status-card'),
    workStatusIcon: document.getElementById('driver-work-status-icon'),
    workStatus: document.getElementById('driver-work-status'),
    workStatusDetail: document.getElementById('driver-work-status-detail'),
    balanceHistoryToggle: document.getElementById('driver-balance-history-toggle'),
    balanceHistoryContent: document.getElementById('driver-balance-history-content'),
    balanceHistorySummary: document.getElementById('driver-balance-history-summary'),
    balanceHistoryIcon: document.getElementById('driver-balance-history-icon'),
    balanceHistoryLoading: document.getElementById('driver-balance-history-loading'),
    balanceHistoryEmpty: document.getElementById('driver-balance-history-empty'),
    balanceHistoryList: document.getElementById('driver-balance-history-list'),
    balanceHistoryMore: document.getElementById('driver-balance-history-more'),
    dispatcherChatToggle: document.getElementById('driver-dispatcher-chat-toggle'),
    dispatcherChatContent: document.getElementById('driver-dispatcher-chat-content'),
    dispatcherChatSummary: document.getElementById('driver-dispatcher-chat-summary'),
    dispatcherChatIcon: document.getElementById('driver-dispatcher-chat-icon'),
    dispatcherChatLoading: document.getElementById('driver-dispatcher-chat-loading'),
    dispatcherChatEmpty: document.getElementById('driver-dispatcher-chat-empty'),
    dispatcherChatList: document.getElementById('driver-dispatcher-chat-list'),
    dispatcherChatForm: document.getElementById('driver-dispatcher-chat-form'),
    dispatcherChatInput: document.getElementById('driver-dispatcher-chat-input'),
    dispatcherChatSend: document.getElementById('driver-dispatcher-chat-send'),
    dispatcherChatMessage: document.getElementById('driver-dispatcher-chat-message'),
    mobileShare: document.getElementById('driver-mobile-share'),
    mobileShareIcon: document.getElementById('driver-mobile-share-icon'),
    mobileShareLabel: document.getElementById('driver-mobile-share-label'),
    mobilePrimaryAction: document.getElementById('driver-mobile-primary-action'),
    mobilePrimaryIcon: document.getElementById('driver-mobile-primary-icon'),
    mobilePrimaryLabel: document.getElementById('driver-mobile-primary-label'),
    ordersSection: document.getElementById('driver-online-orders'),
    ordersLoading: document.getElementById('driver-orders-loading'),
    ordersEmpty: document.getElementById('driver-online-orders-empty'),
    ordersList: document.getElementById('driver-online-orders-list'),
    ordersMessage: document.getElementById('driver-online-orders-message'),
    ordersLink: document.getElementById('driver-orders-link'),
    ordersUnavailable: document.getElementById('driver-orders-unavailable'),
    alertsToggle: document.getElementById('driver-order-alerts-toggle'),
    alertsRetry: document.getElementById('driver-order-alerts-retry'),
    alertsDiagnostic: document.getElementById('driver-order-alerts-diagnostic'),
    alertsTest: document.getElementById('driver-order-alerts-test'),
    alertsPushTest: document.getElementById('driver-order-alerts-push-test'),
    alertsPushTestResult: document.getElementById('driver-order-alerts-push-test-result'),
    alertsStatus: document.getElementById('driver-order-alerts-status'),
    alertsIcon: document.getElementById('driver-order-alerts-icon'),
    alertsNote: document.getElementById('driver-order-alerts-note'),
    newOrderAlert: document.getElementById('driver-new-order-alert'),
    newOrderAlertTitle: document.getElementById('driver-new-order-alert-title'),
    newOrderAlertRoute: document.getElementById('driver-new-order-alert-route'),
    newOrderAlertPrice: document.getElementById('driver-new-order-alert-price'),
    newOrderAlertView: document.getElementById('driver-new-order-alert-view'),
    newOrderAlertClose: document.getElementById('driver-new-order-alert-close'),
    message: document.getElementById('driver-auth-message')
};

const cabinet = initDriverCabinet({
    onViewChange(view) {
        dispatcherChatExpanded = view === 'chat';
        if (dispatcherChatExpanded) dispatcherChatHasNewReply = false;
        updateDriverChatControls();
    },
    onFilterChange(filter) { ordersTab = filter; renderOnlineOrders(); },
    onHistoryPeriodChange(period) { changeBalanceHistoryPeriod(period); }
});
let ordersTab = 'new';
let ordersDirection = 'all';
let openServicesKey = '';
const directionFilter = document.createElement('select');
directionFilter.id = 'driver-service-filter'; directionFilter.className = 'form-control mt-2';
directionFilter.setAttribute('aria-label', 'Направление заказов');
for (const [value, label] of [['all', 'Все заказы'], ['passenger', 'Легковые'], ['cargo', 'Грузовые']]) {
    const option = document.createElement('option'); option.value = value; option.textContent = label; directionFilter.append(option);
}
elements.ordersList?.before(directionFilter);
directionFilter.addEventListener('change', () => { ordersDirection = directionFilter.value; renderOnlineOrders(); });
let previousActiveOrderIds = new Set();
const orderDisclosureState = new Map();
const orderTimeModels = new WeakMap();

let authActionInProgress = false;
let orderActionInProgress = false;
let currentUser = null;
let currentDriverId = '';
const carpoolApi = createCarpoolApi();
const carpoolWork = initCarpoolWork(document.getElementById('driver-view-carpool'), carpoolApi);
let requestAlertStorage;
try { requestAlertStorage = window.sessionStorage; } catch {}
const requestAlerts = createPassengerRequestAlerts({ api: carpoolApi, storage: requestAlertStorage, onAlert: signalPassengerRequest });
let currentDriver = null;
let currentAccount = null;
let currentBaseEligible = false;
let currentDriverState = OFFLINE_DRIVER_STATE;
let currentCanTakeOrders = false;
let openOrders = [];
let assignedOrders = [];
let unsubscribeAccount = null;
let unsubscribeDriver = null;
let unsubscribeDriverState = null;
let unsubscribeBalanceHistory = null;
let unsubscribeDispatcherChat = null;
let unsubscribeOpenOrders = null;
let unsubscribeAssignedOrders = null;
let watchedOrdersUserUid = '';
let assignedOrdersLoaded = false;
let openOrdersLoaded = false;
let driverStateActionInProgress = false;
let heartbeatInProgress = false;
let heartbeatTimer = null;
let legacyStateRepairInProgress = false;
let orderAlertsEnabled = readOrderAlertsPreference();
let orderAudioContext = null;
let initialOpenOrdersLoaded = false;
let seenOpenOrderIds = new Set();
let pendingRecoveredOpenOrders = new Map();
let signaledRecoveredOpenOrderIds = new Set();
let lastOrderWatchRefreshAt = 0;
let currentAlertOrderId = '';
let currentAlertRequestId = '';
let newOrderAlertTimer = null;
let requestedOrderHandled = false;
let watchedHistoryDriverId = '';
let balanceHistory = [];
let balanceHistoryPeriod = 'all';
let balanceHistoryPeriodStart = null;
let balanceHistoryGeneration = 0;
let balanceHistoryLoadTimer = null;
let balanceHistoryCursor = null;
let balanceHistoryHasMore = false;
let balanceHistoryLoadingMore = false;
let balanceHistoryInitialLoaded = false;
let balanceHistoryExpanded = readBalanceHistoryExpandedPreference();
let dispatcherChatExpanded = false;
let driverChatMessages = [];
let driverChatLoaded = false;
let driverChatSendInProgress = false;
let driverChatInitialLoaded = false;
let dispatcherChatHasNewReply = false;
let mobileShareResetTimer = null;
let driverPushVapidKey = '';
let driverPushState = 'not_configured';
let driverPushTestInProgress = false;
let driverPushTestReceived = false;
let unsubscribePushForeground = null;
let driverPushSyncInProgress = false;
let driverPushDisconnectInProgress = false;
let driverPushGeneration = 0;
let driverPushObservedIdentity = '';
let driverPushDiagnostic = '';
let driverPushMemoryBinding = '';
let driverPushMemoryDeviceId = '';

function setHidden(element, hidden) {
    if (element) element.classList.toggle('hidden', hidden);
}

function readOrderAlertsPreference() {
    try {
        return localStorage.getItem(ORDER_ALERTS_PREFERENCE_KEY) === 'enabled';
    } catch {
        return false;
    }
}

function readBalanceHistoryExpandedPreference() {
    try {
        return localStorage.getItem(BALANCE_HISTORY_EXPANDED_PREFERENCE_KEY) === 'expanded';
    } catch {
        return false;
    }
}

function saveBalanceHistoryExpandedPreference() {
    try {
        localStorage.setItem(BALANCE_HISTORY_EXPANDED_PREFERENCE_KEY, balanceHistoryExpanded ? 'expanded' : 'collapsed');
    } catch (error) {
        console.warn('Не удалось сохранить вид истории баланса:', error.message);
    }
}

function saveOrderAlertsPreference() {
    try {
        localStorage.setItem(ORDER_ALERTS_PREFERENCE_KEY, orderAlertsEnabled ? 'enabled' : 'disabled');
    } catch (error) {
        console.warn('Не удалось сохранить настройку уведомлений:', error.message);
    }
}

function notificationPermission() {
    return 'Notification' in window ? Notification.permission : 'unsupported';
}

function canConfigureDriverPush() {
    return Boolean(currentUser && currentDriver && currentDriverId && currentBaseEligible);
}

function getDriverPushDeviceId() {
    try {
        if (driverPushMemoryDeviceId) return driverPushMemoryDeviceId;
        const stored = localStorage.getItem(DRIVER_PUSH_DEVICE_ID_KEY);
        if (stored) return (driverPushMemoryDeviceId = stored);
        const generated = globalThis.crypto?.randomUUID?.()
            || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
        localStorage.setItem(DRIVER_PUSH_DEVICE_ID_KEY, generated);
        return (driverPushMemoryDeviceId = generated);
    } catch {
        return (driverPushMemoryDeviceId ||= `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
    }
}

function driverPushIdentity() {
    return `${currentUser?.uid || ''}:${currentDriverId}`;
}

function driverPushTokenRef(context = { uid: currentUser?.uid, driverId: currentDriverId }) {
    const id = driverPushTokenId(context);
    return id ? doc(db, 'driverPushTokens', id) : null;
}

function driverPushTokenId(context = { uid: currentUser?.uid, driverId: currentDriverId }) {
    if (!context.uid || !context.driverId) return '';
    // Keep each account/card/device registration separate. Never overwrite a legacy
    // document whose immutable uid or driverId may belong to a previous binding.
    return `${context.uid}-${getDriverPushDeviceId()}-v2-${encodeURIComponent(context.driverId)}`;
}

function readDriverPushBinding() {
    try { return localStorage.getItem(DRIVER_PUSH_BINDING_KEY) || driverPushMemoryBinding; }
    catch { return driverPushMemoryBinding; }
}

function rememberDriverPushBinding(binding) {
    driverPushMemoryBinding = binding;
    try { localStorage.setItem(DRIVER_PUSH_BINDING_KEY, binding); } catch { /* Session-only storage. */ }
}

function pushTimeout(promise) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error('Push operation timed out'), { code: 'push/timeout' })), DRIVER_PUSH_TIMEOUT_MS);
        })
    ]).finally(() => clearTimeout(timer));
}

async function waitForDriverServiceWorkerActivation(registration) {
    const installing = registration?.installing;
    if (!installing) return;
    await new Promise((resolve, reject) => {
        const onStateChange = () => {
            if (installing.state === 'activated') {
                installing.removeEventListener('statechange', onStateChange);
                resolve();
            } else if (installing.state === 'redundant') {
                installing.removeEventListener('statechange', onStateChange);
                reject(Object.assign(new Error('Service worker update failed'), { code: 'push/worker-update-failed' }));
            }
        };
        installing.addEventListener('statechange', onStateChange);
        onStateChange();
    });
}

async function verifyDriverMessagingWorker(registration) {
    const worker = registration?.active;
    if (!worker) throw Object.assign(new Error('Active service worker is unavailable'), { code: 'push/worker-inactive' });
    if (typeof MessageChannel !== 'function') {
        throw Object.assign(new Error('Service worker status check is unsupported'), { code: 'push/worker-status-unsupported' });
    }
    return new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => {
            channel.port1.close();
            reject(Object.assign(new Error('Service worker status check timed out'), { code: 'push/worker-status-timeout' }));
        }, 5000);
        channel.port1.onmessage = event => {
            clearTimeout(timer);
            channel.port1.close();
            const status = event.data;
            if (status?.type === 'TAXI_USPEH_MESSAGING_STATUS' && status.ready === true) {
                resolve(true);
                return;
            }
            reject(Object.assign(new Error('Firebase background messaging is unavailable'), {
                code: status?.error || 'push/worker-messaging-unavailable'
            }));
        };
        try {
            worker.postMessage({ type: 'TAXI_USPEH_GET_MESSAGING_STATUS' }, [channel.port2]);
        } catch (error) {
            clearTimeout(timer);
            channel.port1.close();
            reject(Object.assign(error, { code: 'push/worker-status-failed' }));
        }
    });
}

function safePushErrorCode(error) {
    const code = typeof error?.code === 'string' ? error.code : String(error?.name || 'unknown');
    // Firebase messages can contain tokens/endpoints. Only expose bounded codes.
    return /^[a-zA-Z][a-zA-Z0-9_/-]{0,80}$/.test(code) ? code : 'unknown';
}

const DRIVER_PUSH_STAGES = {
    permission: 'разрешение уведомлений', support: 'поддержка браузера',
    settings: 'загрузка настроек', key: 'ключ Web Push', worker: 'фоновый обработчик',
    subscription: 'подписка телефона', token: 'регистрация в Firebase', save: 'сохранение подключения',
    disconnect: 'отключение уведомлений'
};

function setDriverPushState(state, diagnostic = '') {
    driverPushState = state;
    driverPushDiagnostic = diagnostic;
    updateOrderAlertsControls();
}

function showDriverPushError(stage, error) {
    const code = safePushErrorCode(error);
    setDriverPushState('error', `Этап: ${DRIVER_PUSH_STAGES[stage] || stage}. Код: ${code}. Версия: 60.`);
    console.warn('Подключение пушей:', stage, code);
}

async function enableDriverPushSubscription({ requestPermission = false, refresh = false } = {}) {
    const identity = driverPushIdentity();
    if (driverPushObservedIdentity !== identity) {
        driverPushObservedIdentity = identity;
        driverPushGeneration += 1;
    }
    if (!canConfigureDriverPush()) {
        setDriverPushState('account_needed');
        return false;
    }
    if (!window.isSecureContext || !('serviceWorker' in navigator)) {
        setDriverPushState('unsupported');
        return false;
    }
    if (!orderAlertsEnabled || driverPushSyncInProgress || driverPushDisconnectInProgress) return false;
    driverPushSyncInProgress = true;
    const generation = driverPushGeneration;
    const context = { uid: currentUser.uid, driverId: currentDriverId };
    const isCurrent = () => generation === driverPushGeneration && identity === driverPushIdentity() && orderAlertsEnabled && canConfigureDriverPush();
    const assertCurrent = () => {
        if (!isCurrent()) throw Object.assign(new Error('Account changed'), { code: 'push/context-changed' });
    };
    let stage = 'permission';
    const runStage = async (nextStage, task) => {
        assertCurrent();
        stage = nextStage;
        setDriverPushState('connecting', `Этап: ${DRIVER_PUSH_STAGES[stage]}. Версия: 59.`);
        const value = await pushTimeout(Promise.resolve().then(task));
        assertCurrent();
        return value;
    };
    setDriverPushState('connecting');
    try {
        // Request permission directly in the click handler's user gesture, before network work.
        let permission = notificationPermission();
        if (permission === 'default' && requestPermission) permission = await Notification.requestPermission();
        assertCurrent();
        if (permission !== 'granted') {
            setDriverPushState(permission === 'denied' ? 'denied' : 'permission_needed');
            return false;
        }
        if (!await runStage('support', () => isMessagingSupported())) {
            setDriverPushState('unsupported');
            return false;
        }
        const settings = await runStage('settings', () => getDoc(doc(db, 'settings', 'driverPortal')));
        const key = settings.exists() ? settings.data().webPushVapidKey : '';
        driverPushVapidKey = typeof key === 'string' ? key.trim() : '';
        if (!driverPushVapidKey) {
            setDriverPushState('not_configured');
            return false;
        }
        stage = 'key';
        // An uncompressed P-256 public key is 65 bytes (87 URL-safe base64 characters).
        if (!/^[A-Za-z0-9_-]{87}=?$/.test(driverPushVapidKey)
            || atob(driverPushVapidKey.replace(/-/g, '+').replace(/_/g, '/')).charCodeAt(0) !== 4) {
            throw Object.assign(new Error('Invalid Web Push public key'), { code: 'push/invalid-vapid-key' });
        }
        const registration = await runStage('worker', async () => {
            const registered = await navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' });
            await registered.update();
            await waitForDriverServiceWorkerActivation(registered);
            const readyRegistration = await navigator.serviceWorker.ready;
            await verifyDriverMessagingWorker(readyRegistration);
            return readyRegistration;
        });
        const binding = `${identity}:${driverPushVapidKey}`;
        if (refresh || readDriverPushBinding() !== binding) {
            await runStage('subscription', async () => {
                const previous = await registration.pushManager.getSubscription();
                if (previous && !await previous.unsubscribe()) {
                    throw Object.assign(new Error('Subscription reset failed'), { code: 'push/reset-failed' });
                }
            });
            // Unsubscribing this browser's endpoint prevents old account/card tokens
            // delivering here. getToken renews FCM's cached token for the new endpoint.
        }
        const token = await runStage('token', () => getToken(getMessaging(app), {
            vapidKey: driverPushVapidKey,
            serviceWorkerRegistration: registration
        }));
        if (!token) throw Object.assign(new Error('Empty Firebase token'), { code: 'push/token-missing' });
        await runStage('save', () => setDoc(driverPushTokenRef(context), {
            uid: context.uid,
            driverId: context.driverId,
            token,
            enabled: true,
            updatedAt: serverTimestamp()
        }));
        rememberDriverPushBinding(binding);
        listenForTestPushes();
        setDriverPushState('enabled');
        return true;
    } catch (error) {
        if (isCurrent()) showDriverPushError(stage, error);
        return false;
    } finally {
        driverPushSyncInProgress = false;
        updateOrderAlertsControls();
        // A new account/card can arrive while an old registration is awaiting Firebase.
        if (!driverPushDisconnectInProgress && orderAlertsEnabled && canConfigureDriverPush() && identity !== driverPushIdentity()) {
            void loadDriverPushSettings();
        }
    }
}

async function disableDriverPushSubscription() {
    if (driverPushDisconnectInProgress) return;
    driverPushDisconnectInProgress = true;
    const identity = driverPushIdentity();
    updateOrderAlertsControls();
    driverPushGeneration += 1;
    const context = { uid: currentUser?.uid, driverId: currentDriverId };
    const binding = readDriverPushBinding();
    try {
        if ('serviceWorker' in navigator) {
            const registration = await pushTimeout(navigator.serviceWorker.getRegistration());
            const subscription = registration && await pushTimeout(registration.pushManager.getSubscription());
            if (subscription && !await pushTimeout(subscription.unsubscribe())) {
                throw Object.assign(new Error('Unsubscribe failed'), { code: 'push/reset-failed' });
            }
        }
        rememberDriverPushBinding('');
        const tokenRef = driverPushTokenRef(context);
        if (tokenRef && binding.startsWith(`${context.uid}:${context.driverId}:`)) {
            await pushTimeout(setDoc(tokenRef, { enabled: false, updatedAt: serverTimestamp() }, { merge: true }));
        }
        if (identity === driverPushIdentity()) setDriverPushState('disabled');
    } catch (error) {
        if (identity === driverPushIdentity()) showDriverPushError('disconnect', error);
    } finally {
        driverPushDisconnectInProgress = false;
        updateOrderAlertsControls();
        if (orderAlertsEnabled && canConfigureDriverPush() && identity !== driverPushIdentity()) void loadDriverPushSettings();
    }
}

async function loadDriverPushSettings() {
    if (!canConfigureDriverPush()) {
        setDriverPushState('account_needed');
        return;
    }
    if (orderAlertsEnabled) await enableDriverPushSubscription();
}

async function retryDriverPushSubscription() {
    if (!orderAlertsEnabled || driverPushSyncInProgress || driverPushDisconnectInProgress) return;
    await enableDriverPushSubscription({ requestPermission: true, refresh: true });
}

function showPushTestResult(message) {
    if (!elements.alertsPushTestResult) return;
    elements.alertsPushTestResult.textContent = message;
    setHidden(elements.alertsPushTestResult, !message);
}

function listenForTestPushes() {
    if (unsubscribePushForeground) return;
    unsubscribePushForeground = onMessage(getMessaging(app), async payload => {
        const data = payload?.data || {};
        if (data.type === 'passenger_request') { if (orderAlertsEnabled && canReceivePassengerRequests()) requestAlerts.receive(data); return; }
        if (data.type === 'carpool' && orderAlertsEnabled && canConfigureDriverPush()) {
            await showSystemNotification({ title: data.title || 'Попутки', body: data.body || 'Изменение бронирования', tag: data.orderId || 'carpool', url: './drivers.html?carpool=1' });
            return;
        }
        if (data.type !== 'push_test' || !orderAlertsEnabled || !canConfigureDriverPush()) return;
        driverPushTestReceived = true;
        showPushTestResult('Тестовый пуш получен на это устройство.');
        // An open page receives FCM through onMessage, not onBackgroundMessage.
        try {
            const registration = await navigator.serviceWorker.ready;
            await registration.showNotification(data.title || 'Тестовое уведомление «Такси Успех»', {
                body: data.body || 'Пуш на это устройство получен.',
                icon: './pwa-icon-512x512.png', badge: './favicon-192x192.png',
                tag: 'taxi-uspeh-push-test', data: { url: './drivers.html#driver-order-alerts' }
            });
        } catch {
            showPushTestResult('Тестовый пуш получен в открытом кабинете, но браузер не показал системное уведомление.');
        }
    });
}

async function testDriverPush() {
    if (driverPushTestInProgress || driverPushSyncInProgress || driverPushDisconnectInProgress
        || driverPushState !== 'enabled' || !orderAlertsEnabled || !canConfigureDriverPush()) return;
    const identity = driverPushIdentity();
    const generation = driverPushGeneration;
    const isCurrent = () => identity === driverPushIdentity() && generation === driverPushGeneration && orderAlertsEnabled;
    driverPushTestInProgress = true;
    driverPushTestReceived = false;
    showPushTestResult('Запрашиваем тестовый пуш. Сверните кабинет и заблокируйте экран: сервер отправит уведомление через 10 секунд после начала проверки.');
    updateOrderAlertsControls();
    try {
        const send = httpsCallable(getFunctions(app, 'us-central1'), 'sendDriverTestPush', { timeout: 60000 });
        const result = await send({ subscriptionId: driverPushTokenId() });
        if (!isCurrent() || driverPushTestReceived) return;
        if (result.data?.accepted !== true) throw Object.assign(new Error('Unexpected response'), { code: 'functions/unknown' });
        showPushTestResult('Тестовый пуш передан в Firebase. Проверьте уведомления на этом устройстве.');
    } catch (error) {
        if (!isCurrent()) return;
        const code = safePushErrorCode(error);
        const message = code === 'functions/resource-exhausted'
            ? 'Повторить тест можно через минуту.'
            : code === 'functions/failed-precondition'
                ? 'Подключение устарело. Нажмите «Повторить подключение», затем повторите тест.'
                : code === 'functions/permission-denied' || code === 'functions/unauthenticated'
                    ? 'Не удалось подтвердить аккаунт. Проверьте вход и привязку карточки водителя.'
                    : code === 'functions/not-found'
                        ? 'Серверная функция теста ещё не опубликована. Передайте это сообщение диспетчеру.'
                        : 'Не удалось подтвердить отправку теста. Передайте диспетчеру код для проверки сервера уведомлений.';
        showPushTestResult(`${message} Код: ${code}.`);
    } finally {
        driverPushTestInProgress = false;
        if (!isCurrent()) showPushTestResult('');
        updateOrderAlertsControls();
    }
}

function updateOrderAlertsControls() {
    if (!elements.alertsToggle || !elements.alertsStatus || !elements.alertsIcon) return;
    const permission = notificationPermission();
    const invitation = document.getElementById('driver-notification-invite');
    if (invitation) {
        invitation.hidden = orderAlertsEnabled && driverPushState === 'enabled' && permission === 'granted';
        invitation.textContent = orderAlertsEnabled ? 'Проверить подключение уведомлений' : 'Включить уведомления о заказах';
    }
    const disableSlot = document.getElementById('driver-alert-disable-slot');
    const mainActions = elements.alertsPushTest?.parentElement;
    if (disableSlot && mainActions) (orderAlertsEnabled ? disableSlot : mainActions).prepend(elements.alertsToggle);
    const toggleIcon = elements.alertsToggle.querySelector('i');
    const toggleLabel = elements.alertsToggle.querySelector('span');
    const statusIcon = elements.alertsIcon.querySelector('i');
    const busy = driverPushSyncInProgress || driverPushDisconnectInProgress;
    elements.alertsToggle.disabled = busy;
    elements.alertsToggle.setAttribute('aria-busy', String(busy));
    if (elements.alertsRetry) {
        setHidden(elements.alertsRetry, !orderAlertsEnabled);
        elements.alertsRetry.disabled = busy;
        elements.alertsRetry.textContent = driverPushSyncInProgress ? 'Подключаем…' : 'Повторить подключение';
    }
    if (elements.alertsDiagnostic) {
        elements.alertsDiagnostic.textContent = driverPushDiagnostic;
        setHidden(elements.alertsDiagnostic, !driverPushDiagnostic);
    }
    if (elements.alertsPushTest) {
        setHidden(elements.alertsPushTest, !orderAlertsEnabled);
        elements.alertsPushTest.disabled = busy || driverPushTestInProgress || driverPushState !== 'enabled';
        elements.alertsPushTest.textContent = driverPushTestInProgress ? 'Отправляем тест…' : 'Отправить тестовый пуш';
        elements.alertsPushTest.setAttribute('aria-busy', String(driverPushTestInProgress));
    }
    if (!orderAlertsEnabled) {
        showPushTestResult('');
        elements.alertsToggle.className = 'rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-3 text-sm font-extrabold shadow-sm';
        toggleIcon.className = 'fas fa-bell mr-2';
        toggleLabel.textContent = 'Включить уведомления';
        statusIcon.className = 'fas fa-bell-slash';
        elements.alertsStatus.textContent = driverPushState === 'error'
            ? 'Звук выключен. Отключение фоновых уведомлений завершилось с ошибкой.'
            : 'Включите звук заказов и чата, а также фоновые уведомления новых заказов.';
        if (elements.alertsNote) elements.alertsNote.textContent = 'Разрешение уведомлений запрашивается отдельно на каждом телефоне.';
        setHidden(elements.alertsTest, true);
        return;
    }
    elements.alertsToggle.className = 'rounded-xl border border-red-200 dark:border-red-800 bg-white dark:bg-gray-800 text-red-700 dark:text-red-300 px-4 py-3 text-sm font-extrabold';
    toggleIcon.className = 'fas fa-bell-slash mr-2';
    toggleLabel.textContent = 'Отключить сигналы';
    statusIcon.className = 'fas fa-bell';
    setHidden(elements.alertsTest, false);
    let status;
    let note;
    if (driverPushState === 'connecting') {
        status = 'Подключаем телефон к фоновым уведомлениям…';
        note = 'Дождитесь завершения подключения. Звук заказов остаётся включённым.';
    } else if (permission === 'denied') {
        status = 'Звук включён. Уведомления заблокированы в браузере.';
        note = 'Разрешите уведомления для сайта в настройках браузера и нажмите «Повторить подключение».';
    } else if (permission === 'unsupported' || driverPushState === 'unsupported') {
        status = 'Звук включён. Этот браузер не поддерживает фоновые уведомления.';
        note = 'Откройте кабинет в актуальном Chrome на Android.';
    } else if (driverPushState === 'error') {
        status = 'Звук включён. Не удалось подключить фоновые уведомления.';
        note = driverPushDiagnostic.includes('permission-denied')
            ? 'Firebase отклонил доступ. Передайте диспетчеру код ниже для проверки привязки аккаунта и правил.'
            : driverPushDiagnostic.includes('invalid-vapid-key')
                ? 'Диспетчеру нужно проверить открытый ключ Web Push в настройках приложения.'
                : 'Нажмите «Повторить подключение». Если ошибка повторится, передайте диспетчеру код ниже.';
    } else if (driverPushState === 'account_needed') {
        status = 'Звук включён. Подключение пушей пока недоступно для этой карточки.';
        note = 'Проверьте привязку Google-аккаунта и доступ к заказам в карточке водителя.';
    } else if (driverPushState === 'not_configured') {
        status = 'Звук включён. В настройках отсутствует ключ Web Push.';
        note = 'Диспетчеру нужно настроить ключ уведомлений, затем нажмите «Повторить подключение».';
    } else if (driverPushState === 'enabled' && permission === 'granted') {
        status = 'Уведомления подключены. Звук заказов и чата включён.';
        note = 'Уведомления подключены. Тестовый пуш отправляется только на это устройство с задержкой 10 секунд — чтобы вы успели заблокировать экран.';
    } else {
        status = 'Звук включён. Разрешите фоновые уведомления для этого телефона.';
        note = 'Нажмите «Повторить подключение» и разрешите уведомления, если появится запрос.';
    }
    elements.alertsStatus.textContent = status;
    if (elements.alertsNote) elements.alertsNote.textContent = note;
}

function getOrderAudioContext() {
    if (orderAudioContext) return orderAudioContext;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    orderAudioContext = new AudioContextClass();
    return orderAudioContext;
}

async function prepareOrderSound() {
    const context = getOrderAudioContext();
    if (context?.state === 'suspended') await context.resume();
    return context;
}

async function playOrderSound() {
    try {
        const context = await prepareOrderSound();
        if (!context || context.state !== 'running') return;
        const startAt = context.currentTime;
        for (const [offset, frequency] of [[0, 880], [0.32, 1046]]) {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.type = 'sine';
            oscillator.frequency.value = frequency;
            gain.gain.setValueAtTime(0.0001, startAt + offset);
            gain.gain.exponentialRampToValueAtTime(0.16, startAt + offset + 0.025);
            gain.gain.exponentialRampToValueAtTime(0.0001, startAt + offset + 0.24);
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start(startAt + offset);
            oscillator.stop(startAt + offset + 0.25);
        }
    } catch (error) {
        console.warn('Звуковой сигнал недоступен:', error.message);
    }
}

async function playChatSound() {
    try {
        const context = await prepareOrderSound();
        if (!context || context.state !== 'running') return;
        const startAt = context.currentTime;
        for (const [offset, frequency] of [[0, 659], [0.16, 784]]) {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.type = 'sine';
            oscillator.frequency.value = frequency;
            gain.gain.setValueAtTime(0.0001, startAt + offset);
            gain.gain.exponentialRampToValueAtTime(0.11, startAt + offset + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, startAt + offset + 0.13);
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start(startAt + offset);
            oscillator.stop(startAt + offset + 0.14);
        }
    } catch (error) {
        console.warn('Звуковой сигнал чата недоступен:', error.message);
    }
}

function vibrateForOrder() {
    if ('vibrate' in navigator) navigator.vibrate([180, 90, 180]);
}

function vibrateForChat() {
    if ('vibrate' in navigator) navigator.vibrate([90, 70, 90]);
}

function hideNewOrderAlert() {
    if (newOrderAlertTimer) clearTimeout(newOrderAlertTimer);
    newOrderAlertTimer = null;
    currentAlertOrderId = ''; currentAlertRequestId = '';
    setHidden(elements.newOrderAlert, true);
}

function showNewOrderAlert({ title, route, price, orderId = '', requestId = '' }) {
    if (!elements.newOrderAlert) return;
    if (newOrderAlertTimer) clearTimeout(newOrderAlertTimer);
    currentAlertOrderId = orderId; currentAlertRequestId = requestId;
    elements.newOrderAlertTitle.textContent = title;
    elements.newOrderAlertRoute.textContent = route;
    elements.newOrderAlertPrice.textContent = price;
    elements.newOrderAlertView.textContent = requestId ? 'Посмотреть заявку' : orderId ? 'Посмотреть заказ' : 'Перейти к заказам';
    setHidden(elements.newOrderAlert, false);
    newOrderAlertTimer = setTimeout(hideNewOrderAlert, 15000);
}

function scrollToOrder(orderId = '') {
    const match = assignedOrders.find(order => order.id === orderId);
    const nextTab = match ? (ACTIVE_ORDER_STATUSES.has(match.status) ? 'current' : 'history') : 'new';
    orderDisclosureState.set(orderId, true);
    cabinet?.open('orders', { scroll:false });
    if (ordersTab !== nextTab) { ordersTab = nextTab; renderOnlineOrders(); }
    const orderCard = orderId ? document.getElementById(`driver-order-${orderId}`) : null;
    const disclosure = orderCard?.querySelector('.cabinet-order-disclosure');
    if (disclosure) disclosure.open = true;
    const target = orderCard || elements.ordersSection;
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (orderCard) {
        orderCard.classList.add('ring-4', 'ring-yellow-300');
        setTimeout(() => orderCard.classList.remove('ring-4', 'ring-yellow-300'), 2500);
    }
}

async function showSystemNotification({ title, body, tag, url, silent = false }) {
    if (notificationPermission() !== 'granted') return false;
    const options = {
        body,
        icon: './favicon-192x192.png',
        badge: './favicon-32x32.png',
        ...(silent ? { silent: true } : { vibrate: [180, 90, 180] }),
        tag,
        renotify: true,
        data: { url }
    };

    try {
        if ('serviceWorker' in navigator) {
            const registration = await navigator.serviceWorker.getRegistration()
                || await navigator.serviceWorker.ready;
            if (registration) {
                try { if ((await registration.getNotifications({ tag })).length) return true; }
                catch { /* Notification lookup is optional; still attempt delivery. */ }
                await registration.showNotification(title, options);
                return true;
            }
        }
        const notification = new Notification(title, options);
        const notificationOrderId = new URL(url, window.location.href).searchParams.get('order') || '';
        notification.onclick = () => {
            window.focus();
            const requestId = new URL(url, window.location.href).searchParams.get('request');
            if (requestId) openPassengerRequest(requestId); else if (new URL(url, window.location.href).searchParams.has('carpool')) cabinet?.open('carpool'); else scrollToOrder(notificationOrderId);
            notification.close();
        };
        return true;
    } catch (error) {
        console.warn('Системное уведомление недоступно:', error.message);
        return false;
    }
}

function orderRoutePoints(order) {
    const start = order.fromAddress || 'Адрес подачи не указан';
    const stops = Array.isArray(order.stops)
        ? order.stops.map((stop) => String(stop || '').trim()).filter(Boolean)
        : [];
    const destination = order.toAddress || 'Адрес назначения не указан';
    return [start, ...stops, destination];
}

function orderRoute(order) {
    return orderRoutePoints(order).join(' → ');
}

// Display cleanup only: stored addresses and navigation retain the original text.
function compactOrderAddress(address) {
    const value = String(address || '').trim();
    const parts = value.match(/^(.*?)\s*\(([^()]+)\)$/u);
    if (!parts) return normalizeCity(value);
    const name = normalizeCity(parts[1].trim());
    const city = normalizeCity(parts[2].trim());
    return name.toLocaleLowerCase('ru-RU') === city.toLocaleLowerCase('ru-RU')
        ? name : `${name} (${city})`;
}

function createOrderRoute(order) {
    const route = document.createElement('dl'); route.className = 'cabinet-order-route';
    const points = orderRoutePoints(order);
    points.forEach((address, index) => {
        const label = index === 0 ? 'Откуда' : index === points.length - 1 ? 'Куда' : `Через ${index}`;
        const row = document.createElement('div'); row.className = 'cabinet-route-point';
        row.append(createText('dt', 'cabinet-route-label', label), createText('dd', 'cabinet-route-address', compactOrderAddress(address)));
        route.append(row);
    });
    return route;
}

function orderNavigationUrl(order) {
    const routeText = navigationRoute(order, orderRoutePoints(order));
    return `https://yandex.kz/maps/?mode=routes&rtext=${encodeURIComponent(routeText)}&rtt=auto`;
}

function canReceivePassengerRequests() {
    return Boolean(currentUser && currentAccount?.active === true && currentDriver?.status === 'active'
        && currentDriver.authUid === currentUser.uid && currentDriver.carpoolEnabled === true && serviceEnabled(currentDriver));
}

function openPassengerRequest(id) { cabinet?.open('carpool'); carpoolWork?.openRequests?.(id); }

function signalPassengerRequest({ requestId, title, body }) {
    if (!orderAlertsEnabled || !canReceivePassengerRequests()) return;
    showNewOrderAlert({ title, route: body, price: '', requestId });
    if (!document.hidden) { void playOrderSound(); vibrateForOrder(); }
    void showSystemNotification({ title, body, tag: `taxi-uspeh-order-passenger_request_${requestId}`, url: `./drivers.html?carpool=1&request=${encodeURIComponent(requestId)}`, silent: !document.hidden });
}

function driverOpenOrdersSyncKey(kind) {
    return `taxi-uspeh-driver-open-orders-sync-v1:${currentUser?.uid || 'unknown'}:${kind}`;
}

function readDriverOpenOrdersLastSync(kind) {
    try {
        const value = Number(localStorage.getItem(driverOpenOrdersSyncKey(kind)));
        return Number.isFinite(value) && value > 0 ? value : 0;
    } catch {
        return 0;
    }
}

function saveDriverOpenOrdersLastSync(kind, orders = []) {
    // Use Firestore order timestamps, not the device clock, which may be ahead
    // and otherwise hide orders created while this device was disconnected.
    const latestOrderChange = latestOrderChangeMillis(orders);
    const marker = Math.max(readDriverOpenOrdersLastSync(kind), latestOrderChange, 1);
    try { localStorage.setItem(driverOpenOrdersSyncKey(kind), String(marker)); }
    catch (error) { console.warn('Не удалось сохранить отметку синхронизации заказов:', error.message); }
}

function queueRecoveredOpenOrders(orders) {
    if (!orderAlertsEnabled) return;
    for (const order of orders) {
        if (!order?.id || signaledRecoveredOpenOrderIds.has(order.id) || !driverCanServeOrder(currentDriver, order)) continue;
        pendingRecoveredOpenOrders.set(order.id, order);
    }
    flushPendingRecoveredOpenOrders();
}

function flushPendingRecoveredOpenOrders() {
    if (!orderAlertsEnabled || !currentCanTakeOrders || !pendingRecoveredOpenOrders.size) return;
    const currentlyOpen = new Map([...openOrders, ...auctionOrders].map(order => [order.id, order]));
    for (const [orderId, queuedOrder] of pendingRecoveredOpenOrders) {
        pendingRecoveredOpenOrders.delete(orderId);
        const current = currentlyOpen.get(orderId);
        if (!current || !['searching', 'bidding'].includes(current.status)
            || !driverCanServeOrder(currentDriver, current)
            || signaledRecoveredOpenOrderIds.has(orderId)) continue;
        signaledRecoveredOpenOrderIds.add(orderId);
        signalNewOrder(current || queuedOrder);
    }
}

function signalNewOrder(order) {
    if (!orderAlertsEnabled || !currentCanTakeOrders) return;
    const route = orderRoute(order);
    const price = order.priceText || 'Цена уточняется';
    showNewOrderAlert({ title: 'Новый онлайн-заказ', route, price, orderId: order.id });
    void playOrderSound();
    vibrateForOrder();
    void showSystemNotification({
        title: 'Новый заказ — Такси «Успех»',
        body: `${route}\n${price}`,
        tag: `taxi-uspeh-order-${order.id}`,
        url: `./drivers.html?order=${encodeURIComponent(order.id)}#driver-online-orders`
    });
}

async function testOrderAlerts() {
    if (!orderAlertsEnabled) return;
    await prepareOrderSound().catch(() => null);
    showNewOrderAlert({
        title: 'Проверка звука',
        route: 'Местная проверка звука и вибрации',
        price: 'Доставка пушей с сервера этой кнопкой не проверяется'
    });
    void playOrderSound();
    vibrateForOrder();
    await showSystemNotification({
        title: 'Проверка — Такси «Успех»',
        body: 'Местная проверка уведомления. Доставка пушей с сервера не проверялась.',
        tag: 'taxi-uspeh-driver-alert-test',
        url: './drivers.html#driver-online-orders'
    });
}

async function toggleOrderAlerts() {
    if (driverPushSyncInProgress || driverPushDisconnectInProgress) return;
    if (orderAlertsEnabled) {
        orderAlertsEnabled = false;
        void requestAlerts.setContext(null, false);
        saveOrderAlertsPreference();
        hideNewOrderAlert();
        if ('vibrate' in navigator) navigator.vibrate(0);
        await disableDriverPushSubscription();
        updateOrderAlertsControls();
        return;
    }

    orderAlertsEnabled = true;
    void requestAlerts.setContext(currentUser, canReceivePassengerRequests());
    saveOrderAlertsPreference();
    void prepareOrderSound().catch(() => null);
    await enableDriverPushSubscription({ requestPermission: true });
    updateOrderAlertsControls();
}

function updateOrdersPageTitle() {
    const availableCount = currentCanTakeOrders ? [...openOrders, ...auctionOrders].filter(order => driverCanServeOrder(currentDriver, order)).length : 0;
    const assignedCount = assignedOrders.filter((order) => ACTIVE_ORDER_STATUSES.has(order.status)).length;
    const visibleCount = availableCount + assignedCount;
    document.title = visibleCount > 0 ? `(${visibleCount}) Заказы — Такси «Успех»` : DEFAULT_PAGE_TITLE;
}

function scrollRequestedOrderIntoView() {
    if (requestedOrderHandled) return;
    const requestedOrderId = new URLSearchParams(window.location.search).get('order');
    if (!requestedOrderId) {
        requestedOrderHandled = true;
        return;
    }
    const knownOrder = [...assignedOrders,...openOrders,...auctionOrders].some(order => order.id === requestedOrderId);
    if (!knownOrder) return;
    requestedOrderHandled = true;
    requestAnimationFrame(() => scrollToOrder(requestedOrderId));
}

function showMessage(text) {
    if (!elements.message) return;
    elements.message.textContent = text;
    setHidden(elements.message, !text);
}

function showOrdersMessage(text, success = false) {
    if (!elements.ordersMessage) return;
    elements.ordersMessage.textContent = text;
    elements.ordersMessage.className = text
        ? `m-3 rounded-lg border p-3 text-xs ${success
            ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800 text-green-800 dark:text-green-300'
            : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'}`
        : 'hidden m-3 rounded-lg border p-3 text-xs';
}

function setAuthButtonBusy(busy) {
    authActionInProgress = busy;
    if (!elements.loginButton) return;
    elements.loginButton.disabled = busy;
    elements.loginButton.classList.toggle('opacity-60', busy);
    elements.loginButton.querySelector('span').textContent = busy ? 'Открываем Google…' : 'Войти через Google';
}

function formatMoney(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return 'Не указан';
    return new Intl.NumberFormat('ru-RU').format(amount) + ' ₸';
}

function formatSignedMoney(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '—';
    return `${amount > 0 ? '+' : ''}${formatMoney(amount)}`;
}

function balanceHistoryTime(entry) {
    if (!entry.changedAt?.toDate) return 'Только что';
    return new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    }).format(entry.changedAt.toDate());
}

function balanceHistoryMillis(entry) {
    return entry.changedAt?.toMillis ? entry.changedAt.toMillis() : 0;
}

function driverChatMillis(message) {
    return message.createdAt?.toMillis ? message.createdAt.toMillis() : 0;
}

function driverChatTime(message) {
    if (!message.createdAt?.toDate) return 'Отправляем…';
    return new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    }).format(message.createdAt.toDate());
}

function showDispatcherChatMessage(text, success = false) {
    const message = elements.dispatcherChatMessage;
    if (!message) return;
    message.textContent = text;
    message.className = text
        ? `text-xs ${success ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`
        : 'hidden text-xs';
}

function updateDriverChatControls() {
    cabinet?.updateUnread(dispatcherChatHasNewReply);
    setHidden(elements.dispatcherChatContent, !dispatcherChatExpanded);
    if (elements.dispatcherChatToggle) {
        elements.dispatcherChatToggle.setAttribute('aria-expanded', String(dispatcherChatExpanded));
    }
    if (elements.dispatcherChatIcon) {
        elements.dispatcherChatIcon.className = dispatcherChatExpanded
            ? 'fas fa-chevron-up flex-shrink-0 text-sky-700 dark:text-sky-300 transition-transform'
            : 'fas fa-chevron-down flex-shrink-0 text-sky-700 dark:text-sky-300 transition-transform';
    }
    if (elements.dispatcherChatSummary) {
        const latest = [...driverChatMessages].sort((a, b) => driverChatMillis(b) - driverChatMillis(a))[0];
        if (dispatcherChatExpanded) elements.dispatcherChatSummary.textContent = 'Свернуть переписку';
        else if (dispatcherChatHasNewReply) elements.dispatcherChatSummary.textContent = 'Новое сообщение от диспетчера';
        else if (latest) elements.dispatcherChatSummary.textContent = `Последнее: ${latest.sender === 'dispatcher' ? 'диспетчер' : 'вы'} · ${driverChatTime(latest)}`;
        else if (driverChatLoaded) elements.dispatcherChatSummary.textContent = 'Переписка пока пуста';
        else elements.dispatcherChatSummary.textContent = 'Нажмите, чтобы написать диспетчеру';
    }
}

function updateMobilePrimaryAction() {
    const action = elements.mobilePrimaryAction;
    if (!action || !elements.mobilePrimaryIcon || !elements.mobilePrimaryLabel) return;

    const hasDriverCabinet = Boolean(currentUser && currentDriver && currentDriverId && !elements.profile.classList.contains('hidden'));
    const wasCabinetEnabled = cabinet?.enabled;
    cabinet?.setEnabled(hasDriverCabinet);
    if (hasDriverCabinet && !wasCabinetEnabled && window.location.hash === '#driver-order-alerts') {
        cabinet?.open('profile', { scroll: false });
    }
    action.dataset.driverMobileAction = hasDriverCabinet ? 'chat' : 'documents';
    action.className = hasDriverCabinet
        ? 'bg-sky-600 hover:bg-sky-700 text-white flex-grow min-w-0 py-3 rounded-xl text-sm font-bold shadow-md flex items-center justify-center gap-1'
        : 'bg-green-600 hover:bg-green-700 text-white flex-grow min-w-0 py-3 rounded-xl text-sm font-bold shadow-md flex items-center justify-center gap-1';
    elements.mobilePrimaryIcon.className = hasDriverCabinet
        ? 'fas fa-comments text-lg'
        : 'fab fa-whatsapp text-lg';
    elements.mobilePrimaryLabel.textContent = hasDriverCabinet ? 'Написать диспетчеру' : 'Стать водителем';
    action.setAttribute('aria-label', hasDriverCabinet ? 'Написать диспетчеру' : 'Стать водителем');
}

function setMobileShareFeedback(label, iconClass = 'fas fa-check text-lg') {
    if (!elements.mobileShareLabel || !elements.mobileShareIcon) return;
    elements.mobileShareLabel.textContent = label;
    elements.mobileShareIcon.className = iconClass;
    if (mobileShareResetTimer) window.clearTimeout(mobileShareResetTimer);
    mobileShareResetTimer = window.setTimeout(() => {
        elements.mobileShareLabel.textContent = 'Поделиться';
        elements.mobileShareIcon.className = 'fas fa-share-nodes text-lg';
    }, 2200);
}

async function copyTaxiUspehWorkLink(url) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        return true;
    }
    const temporaryInput = document.createElement('textarea');
    temporaryInput.value = url;
    temporaryInput.setAttribute('readonly', '');
    temporaryInput.style.position = 'fixed';
    temporaryInput.style.opacity = '0';
    document.body.append(temporaryInput);
    temporaryInput.select();
    const copied = document.execCommand('copy');
    temporaryInput.remove();
    return copied;
}

async function shareTaxiUspehWorkLink() {
    const url = 'https://taxiuspeh.github.io/landing-/drivers.html';
    const shareData = {
        title: 'Работа в такси «Успех»',
        text: 'Присоединяйтесь к водителям Такси «Успех»',
        url
    };
    try {
        if (navigator.share) {
            await navigator.share(shareData);
            return;
        }
        await copyTaxiUspehWorkLink(url);
        setMobileShareFeedback('Готово');
    } catch (error) {
        if (error?.name === 'AbortError') return;
        try {
            const copied = await copyTaxiUspehWorkLink(url);
            setMobileShareFeedback(copied ? 'Готово' : 'Ошибка', copied ? 'fas fa-check text-lg' : 'fas fa-triangle-exclamation text-lg');
        } catch {
            setMobileShareFeedback('Ошибка', 'fas fa-triangle-exclamation text-lg');
        }
    }
}

function openDispatcherChatFromMobile() {
    if (!currentUser || !currentDriver || !currentDriverId) return;
    cabinet?.open('chat');
    dispatcherChatExpanded = true;
    dispatcherChatHasNewReply = false;
    updateDriverChatControls();
    const chatSection = document.getElementById('driver-dispatcher-chat');
    chatSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => elements.dispatcherChatInput?.focus(), 350);
}

function renderDriverChat() {
    const messages = [...driverChatMessages].sort((a, b) => driverChatMillis(a) - driverChatMillis(b));
    elements.dispatcherChatList.replaceChildren();
    for (const message of messages) {
        const own = message.sender === 'driver';
        const item = document.createElement('article');
        item.className = `max-w-[88%] rounded-2xl px-3 py-2 text-xs ${own
            ? 'ml-auto bg-sky-600 text-white'
            : 'mr-auto bg-white text-slate-800 shadow-sm dark:bg-slate-800 dark:text-slate-100'}`;
        item.append(
            createText('p', own ? 'font-extrabold text-sky-100' : 'font-extrabold text-sky-700 dark:text-sky-300', own ? 'Вы' : 'Диспетчер'),
            createText('p', 'mt-1 whitespace-pre-wrap break-words', message.text || ''),
            createText('p', own ? 'mt-1 text-[10px] text-sky-100' : 'mt-1 text-[10px] text-slate-500 dark:text-slate-400', driverChatTime(message))
        );
        elements.dispatcherChatList.append(item);
    }
    setHidden(elements.dispatcherChatLoading, true);
    setHidden(elements.dispatcherChatEmpty, messages.length !== 0);
    setHidden(elements.dispatcherChatList, messages.length === 0);
    updateDriverChatControls();
}

function stopDriverChatWatch(clearData = false) {
    if (unsubscribeDispatcherChat) unsubscribeDispatcherChat();
    unsubscribeDispatcherChat = null;
    if (clearData) {
        driverChatMessages = [];
        driverChatLoaded = false;
        driverChatInitialLoaded = false;
        dispatcherChatHasNewReply = false;
    }
    driverChatSendInProgress = false;
    setHidden(elements.dispatcherChatLoading, false);
    setHidden(elements.dispatcherChatEmpty, true);
    setHidden(elements.dispatcherChatList, true);
    showDispatcherChatMessage('');
    updateDriverChatControls();
}

function watchDriverChat(user, driverId) {
    const normalizedDriverId = String(driverId || '');
    if (!user || !normalizedDriverId || unsubscribeDispatcherChat) return;
    driverChatLoaded = false;
    driverChatInitialLoaded = false;
    setHidden(elements.dispatcherChatLoading, false);
    unsubscribeDispatcherChat = onSnapshot(
        query(
            collection(db, 'driverMessages'),
            where('driverUid', '==', user.uid),
            where('driverId', '==', normalizedDriverId),
            orderBy('createdAt', 'desc'),
            limit(100)
        ),
        (snapshot) => {
            const incomingReplies = driverChatInitialLoaded
                ? snapshot.docChanges()
                    .filter((change) => change.type === 'added' && change.doc.data().sender === 'dispatcher')
                    .map((change) => ({ id: change.doc.id, ...change.doc.data() }))
                : [];
            driverChatMessages = snapshot.docs.map((snapshotDoc) => ({ id: snapshotDoc.id, ...snapshotDoc.data() }));
            driverChatLoaded = true;
            renderDriverChat();
            driverChatInitialLoaded = true;
            if (incomingReplies.length) signalDispatcherChatReply();
        },
        (error) => {
            console.warn('Чат с диспетчером не загрузился:', error.code || error.message);
            driverChatMessages = [];
            driverChatLoaded = true;
            setHidden(elements.dispatcherChatLoading, true);
            setHidden(elements.dispatcherChatList, true);
            setHidden(elements.dispatcherChatEmpty, false);
            const emptyText = elements.dispatcherChatEmpty?.querySelector('p');
            if (emptyText) emptyText.textContent = error.code === 'permission-denied'
                ? 'Чат будет доступен после публикации новых правил Firebase'
                : 'Не удалось загрузить переписку. Проверьте интернет.';
            updateDriverChatControls();
        }
    );
}

function toggleDispatcherChat() {
    dispatcherChatExpanded = !dispatcherChatExpanded;
    if (dispatcherChatExpanded) dispatcherChatHasNewReply = false;
    updateDriverChatControls();
}

function signalDispatcherChatReply() {
    dispatcherChatHasNewReply = true;
    updateDriverChatControls();
    if (!orderAlertsEnabled) return;
    void playChatSound();
    vibrateForChat();
}

async function sendDriverChatMessage(event) {
    event.preventDefault();
    const text = elements.dispatcherChatInput?.value.trim() || '';
    if (!text) return showDispatcherChatMessage('Напишите сообщение для диспетчера.');
    if (!currentUser || !currentDriver || !currentDriverId || driverChatSendInProgress) {
        return showDispatcherChatMessage('Кабинет водителя ещё не подключён.');
    }

    driverChatSendInProgress = true;
    elements.dispatcherChatSend.disabled = true;
    showDispatcherChatMessage('');
    try {
        await addDoc(collection(db, 'driverMessages'), {
            driverUid: currentUser.uid,
            driverId: currentDriverId,
            driverName: currentDriver.name || 'Водитель',
            driverCar: currentDriver.car || '',
            sender: 'driver',
            text,
            createdAt: serverTimestamp(),
            readByDispatcher: false,
            dispatcherReadAt: null
        });
        elements.dispatcherChatInput.value = '';
        showDispatcherChatMessage('Сообщение отправлено диспетчеру.', true);
    } catch (error) {
        console.warn('Не удалось отправить сообщение диспетчеру:', error.code || error.message);
        showDispatcherChatMessage(
            error.code === 'permission-denied'
                ? 'Чат ещё не включён в правилах Firebase. Обновите правила и опубликуйте их.'
                : 'Не удалось отправить сообщение. Проверьте интернет.'
        );
    } finally {
        driverChatSendInProgress = false;
        elements.dispatcherChatSend.disabled = false;
    }
}

function updateBalanceHistoryControls() {
    const latest = [...balanceHistory]
        .sort((a, b) => balanceHistoryMillis(b) - balanceHistoryMillis(a))[0];
    setHidden(elements.balanceHistoryContent, !balanceHistoryExpanded);
    if (elements.balanceHistoryToggle) {
        elements.balanceHistoryToggle.setAttribute('aria-expanded', String(balanceHistoryExpanded));
    }
    if (elements.balanceHistoryIcon) {
        elements.balanceHistoryIcon.className = balanceHistoryExpanded
            ? 'fas fa-chevron-up flex-shrink-0 text-emerald-700 dark:text-emerald-300 transition-transform'
            : 'fas fa-chevron-down flex-shrink-0 text-emerald-700 dark:text-emerald-300 transition-transform';
    }
    if (elements.balanceHistorySummary) {
        if (balanceHistoryExpanded) {
            elements.balanceHistorySummary.textContent = 'Свернуть историю';
        } else if (latest) {
            elements.balanceHistorySummary.textContent = `Последнее: ${formatSignedMoney(latest.difference)} · ${balanceHistoryTime(latest)}`;
        } else if (balanceHistoryInitialLoaded) {
            elements.balanceHistorySummary.textContent = 'Изменений баланса пока нет';
        } else {
            elements.balanceHistorySummary.textContent = 'Нажмите, чтобы показать';
        }
    }
}

function clearBalanceHistoryLoadTimer() {
    if (!balanceHistoryLoadTimer) return;
    clearTimeout(balanceHistoryLoadTimer);
    balanceHistoryLoadTimer = null;
}

function setBalanceHistoryEmptyMessage(message) {
    const text = elements.balanceHistoryEmpty?.querySelector('p');
    if (text) text.textContent = message;
}

function showBalanceHistoryUnavailable(message) {
    clearBalanceHistoryLoadTimer();
    balanceHistoryInitialLoaded = true;
    updateBalanceHistoryControls();
    if (!balanceHistoryExpanded) return;
    setBalanceHistoryEmptyMessage(message);
    setHidden(elements.balanceHistoryLoading, true);
    setHidden(elements.balanceHistoryList, true);
    setHidden(elements.balanceHistoryEmpty, false);
    setHidden(elements.balanceHistoryMore, true);
}

function changeBalanceHistoryPeriod(period) {
    if (!['today', 'week', 'month', 'all'].includes(period) || period === balanceHistoryPeriod) return;
    balanceHistoryPeriod = period;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    if (period === 'week') start.setDate(start.getDate() - 6);
    if (period === 'month') start.setDate(start.getDate() - 29);
    balanceHistoryPeriodStart = period === 'all' ? null : start;
    stopBalanceHistoryWatch(true);
    watchBalanceHistory(currentDriverId);
}

function balanceHistoryQuery(driverId, cursor = null) {
    const constraints = [
        where('driverId', '==', driverId),
        orderBy('changedAt', 'desc'),
        limit(BALANCE_HISTORY_PAGE_SIZE)
    ];
    if (balanceHistoryPeriodStart) constraints.push(where('changedAt', '>=', balanceHistoryPeriodStart));
    if (cursor) constraints.push(startAfter(cursor));
    return query(collection(db, 'balanceHistory'), ...constraints);
}

function mergeBalanceHistoryEntries(entries) {
    const byId = new Map(balanceHistory.map((entry) => [entry.id, entry]));
    entries.forEach((entry) => byId.set(entry.id, entry));
    balanceHistory = [...byId.values()];
}

function updateBalanceHistoryMoreButton(entries) {
    if (!elements.balanceHistoryMore) return;
    const visible = balanceHistoryExpanded && entries.length > 0 && balanceHistoryHasMore;
    setHidden(elements.balanceHistoryMore, !visible);
    if (!visible) return;
    elements.balanceHistoryMore.disabled = balanceHistoryLoadingMore;
    elements.balanceHistoryMore.classList.toggle('opacity-60', balanceHistoryLoadingMore);
    const icon = elements.balanceHistoryMore.querySelector('i');
    const label = elements.balanceHistoryMore.querySelector('span');
    if (icon) icon.className = balanceHistoryLoadingMore ? 'fas fa-circle-notch fa-spin mr-2' : 'fas fa-chevron-down mr-2';
    if (label) label.textContent = balanceHistoryLoadingMore ? 'Загружаем…' : 'Показать ещё';
}

function renderBalanceHistory() {
    if (!elements.balanceHistoryList) return;
    clearBalanceHistoryLoadTimer();
    updateBalanceHistoryControls();
    if (!balanceHistoryExpanded) return;
    setBalanceHistoryEmptyMessage(balanceHistoryPeriod === 'all' ? 'Изменений баланса пока нет' : 'За выбранный период операций нет');
    const entries = [...balanceHistory]
        .sort((a, b) => balanceHistoryMillis(b) - balanceHistoryMillis(a));

    elements.balanceHistoryList.replaceChildren();
    for (const entry of entries) {
        const item = document.createElement('article');
        item.className = 'px-4 py-3 text-xs';
        const header = document.createElement('div');
        header.className = 'flex items-start justify-between gap-3';
        const details = document.createElement('div');
        details.className = 'min-w-0';
        details.append(
            createText('p', 'font-extrabold text-gray-900 dark:text-white', entry.reason || 'Изменение баланса'),
            createText(
                'p',
                'mt-1 text-[11px] text-gray-600 dark:text-gray-300',
                [entry.orderNumber ? `Заказ ${entry.orderNumber}` : '', balanceHistoryTime(entry)].filter(Boolean).join(' · ')
            )
        );
        const difference = createText(
            'p',
            `flex-shrink-0 font-black ${Number(entry.difference) > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'}`,
            formatSignedMoney(entry.difference)
        );
        header.append(details, difference);
        item.append(header);

        if (Number.isFinite(Number(entry.previousBalance)) && Number.isFinite(Number(entry.newBalance))) {
            item.append(createText(
                'p',
                'mt-1 text-[11px] text-gray-500 dark:text-gray-400',
                `Баланс: ${formatMoney(entry.previousBalance)} → ${formatMoney(entry.newBalance)}`
            ));
        }
        if (entry.source === 'online' && Number.isFinite(Number(entry.commissionBaseAmount))) {
            item.append(createText(
                'p',
                'mt-1 text-[11px] text-gray-500 dark:text-gray-400',
                `Расчёт: ${entry.commissionRate ?? 20}% от ${formatMoney(entry.commissionBaseAmount)}`
            ));
        }
        elements.balanceHistoryList.append(item);
    }

    setHidden(elements.balanceHistoryLoading, true);
    setHidden(elements.balanceHistoryList, entries.length === 0);
    setHidden(elements.balanceHistoryEmpty, entries.length !== 0);
    updateBalanceHistoryMoreButton(entries);
}

async function loadMoreBalanceHistory() {
    if (!balanceHistoryExpanded || balanceHistoryLoadingMore || !balanceHistoryHasMore || !balanceHistoryCursor || !watchedHistoryDriverId) return;
    const requestedDriverId = watchedHistoryDriverId;
    const generation = balanceHistoryGeneration;
    balanceHistoryLoadingMore = true;
    renderBalanceHistory();
    try {
        const snapshot = await getDocs(balanceHistoryQuery(requestedDriverId, balanceHistoryCursor));
        if (requestedDriverId !== watchedHistoryDriverId || generation !== balanceHistoryGeneration) return;
        const entries = snapshot.docs.map((snapshotDoc) => ({ id: snapshotDoc.id, ...snapshotDoc.data() }));
        mergeBalanceHistoryEntries(entries);
        balanceHistoryCursor = snapshot.docs.at(-1) || balanceHistoryCursor;
        balanceHistoryHasMore = snapshot.docs.length === BALANCE_HISTORY_PAGE_SIZE;
    } catch (error) {
        console.warn('Следующая страница истории не загрузилась:', error.code || error.message);
    } finally {
        if (requestedDriverId === watchedHistoryDriverId && generation === balanceHistoryGeneration) {
            balanceHistoryLoadingMore = false;
            renderBalanceHistory();
        }
    }
}

function stopBalanceHistoryWatch(clearData = false) {
    balanceHistoryGeneration += 1;
    if (unsubscribeBalanceHistory) unsubscribeBalanceHistory();
    unsubscribeBalanceHistory = null;
    clearBalanceHistoryLoadTimer();
    watchedHistoryDriverId = '';
    balanceHistoryLoadingMore = false;
    if (clearData) {
        balanceHistory = [];
        balanceHistoryCursor = null;
        balanceHistoryHasMore = false;
        balanceHistoryInitialLoaded = false;
    }
    updateBalanceHistoryControls();
}

function toggleBalanceHistory() {
    balanceHistoryExpanded = !balanceHistoryExpanded;
    saveBalanceHistoryExpandedPreference();
    updateBalanceHistoryControls();
    if (balanceHistoryExpanded) {
        watchBalanceHistory(currentDriverId);
    } else {
        stopBalanceHistoryWatch();
    }
}

function watchBalanceHistory(driverId) {
    const normalizedId = String(driverId || '');
    if (!balanceHistoryExpanded) {
        updateBalanceHistoryControls();
        return;
    }
    if (!normalizedId || watchedHistoryDriverId === normalizedId) return;
    stopBalanceHistoryWatch(true);
    watchedHistoryDriverId = normalizedId;
    const generation = balanceHistoryGeneration;
    setBalanceHistoryEmptyMessage(balanceHistoryPeriod === 'all' ? 'Изменений баланса пока нет' : 'За выбранный период операций нет');
    setHidden(elements.balanceHistoryLoading, false);
    setHidden(elements.balanceHistoryEmpty, true);
    setHidden(elements.balanceHistoryList, true);

    unsubscribeBalanceHistory = onSnapshot(
        balanceHistoryQuery(normalizedId),
        (snapshot) => {
            if (generation !== balanceHistoryGeneration) return;
            const entries = snapshot.docs.map((snapshotDoc) => ({ id: snapshotDoc.id, ...snapshotDoc.data() }));
            mergeBalanceHistoryEntries(entries);
            if (!balanceHistoryCursor) balanceHistoryCursor = snapshot.docs.at(-1) || null;
            balanceHistoryHasMore = snapshot.docs.length === BALANCE_HISTORY_PAGE_SIZE;
            balanceHistoryInitialLoaded = true;
            renderBalanceHistory();
        },
        (error) => {
            if (generation !== balanceHistoryGeneration) return;
            console.warn('История баланса не загрузилась:', error.code || error.message);
            balanceHistory = [];
            showBalanceHistoryUnavailable('История пока недоступна. Проверьте интернет и обновите страницу.');
        }
    );
    balanceHistoryLoadTimer = setTimeout(() => {
        showBalanceHistoryUnavailable('История пока не ответила. Проверьте интернет или обновите страницу.');
    }, BALANCE_HISTORY_RESPONSE_TIMEOUT_MS);
}

function carDescription(driver) {
    return [driver.car, driver.color].filter(Boolean).join(', ') || 'Автомобиль не указан';
}

function createdAtMillis(order) {
    return order.createdAt?.toMillis ? order.createdAt.toMillis() : 0;
}

function orderStatusLabel(status) {
    return ({
        bidding: 'Ждёт предложений',
        accepted: 'Заказ принят',
        en_route: 'Еду к клиенту',
        arrived: 'Подъехал к клиенту',
        in_trip: 'Поездка выполняется'
    })[status] || 'Свободный заказ';
}

function canAccessOrders(driver, account) {
    const status = driver.status || 'paused';
    return account.active !== false
        && status === 'active' && hasOrderFunds(driver);
}

function normalizedDriverState(snapshot, driverId) {
    if (!snapshot?.exists()) return { ...OFFLINE_DRIVER_STATE, driverId: String(driverId), exists: false };
    const state = snapshot.data();
    if (String(state.driverId || '') !== String(driverId)) {
        return { ...OFFLINE_DRIVER_STATE, driverId: String(driverId), exists: false };
    }
    if (!['offline', 'available', 'busy'].includes(state.status)) {
        return { ...OFFLINE_DRIVER_STATE, driverId: String(driverId), exists: false };
    }
    return {
        ...state,
        exists: true,
        status: state.status,
        activeOrderId: typeof state.activeOrderId === 'string' ? state.activeOrderId : '',
        driverId: String(driverId)
    };
}

function renderWorkStatus(driver, account, state = currentDriverState) {
    const eligible = canAccessOrders(driver, account);
    const status = state?.status || 'offline';
    let title = 'Подключаем заказы';
    let detail = 'Кабинет автоматически подключается к новым заказам.';
    let icon = 'fas fa-circle-notch fa-spin';
    let containerClass = 'rounded-2xl p-4 mb-4 border bg-slate-50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-700';
    let iconClass = 'flex-shrink-0 w-11 h-11 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center';

    if (status === 'busy') {
        title = 'Занят — выполняется заказ';
        detail = 'Новые заказы временно скрыты. После завершения поездки они появятся автоматически.';
        icon = 'fas fa-route';
        containerClass = 'rounded-2xl p-4 mb-4 border bg-amber-50 dark:bg-amber-900/20 border-amber-300 dark:border-amber-800';
        iconClass = 'flex-shrink-0 w-11 h-11 rounded-xl bg-amber-200 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 flex items-center justify-center';
    } else if (!eligible) {
        title = 'Доступ к заказам ограничен';
        detail = driver.status === 'active' && account.active !== false ? 'Доступные средства на комиссию исчерпаны. Пополните баланс: после учёта оплаты заказы появятся автоматически.' : 'Работу с заказами приостановил диспетчер.';
        icon = 'fas fa-ban';
        containerClass = 'rounded-2xl p-4 mb-4 border bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800';
        iconClass = 'flex-shrink-0 w-11 h-11 rounded-xl bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300 flex items-center justify-center';
    } else if (!assignedOrdersLoaded) {
        title = 'Проверяем текущие заказы';
        detail = 'Подождите несколько секунд: проверяем ранее начатые поездки.';
        icon = 'fas fa-circle-notch fa-spin';
    } else if (status === 'offline'
        && state?.exists === false
        && assignedOrders.some((order) => ACTIVE_ORDER_STATUSES.has(order.status))) {
        title = 'Восстанавливаем текущий заказ';
        detail = 'Ранее начатая поездка останется у вас и не потеряется.';
        icon = 'fas fa-rotate';
    } else if (status === 'available') {
        title = 'Онлайн-заказы доступны';
        detail = 'Пока кабинет открыт, новые заказы и бесплатные сигналы приходят автоматически.';
        icon = 'fas fa-circle-check';
        containerClass = 'rounded-2xl p-4 mb-4 border bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800';
        iconClass = 'flex-shrink-0 w-11 h-11 rounded-xl bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-300 flex items-center justify-center';
    }

    elements.workStatusCard.dataset.brief = String(eligible && status === 'available' && assignedOrdersLoaded);
    elements.workStatusCard.className = containerClass;
    elements.workStatusIcon.className = iconClass;
    elements.workStatusIcon.querySelector('i').className = icon;
    elements.workStatus.textContent = title;
    elements.workStatusDetail.textContent = detail;

    return eligible;
}

function stopHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
}

async function touchDriverHeartbeat() {
    if (heartbeatInProgress || !currentUser || !currentDriverId || document.hidden) return;
    if (!['available', 'busy'].includes(currentDriverState.status)) return;
    heartbeatInProgress = true;
    try {
        await updateDoc(doc(db, 'driverStates', currentUser.uid), {
            lastSeen: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    } catch (error) {
        console.warn('Не удалось обновить связь с кабинетом:', error.code || error.message);
    } finally {
        heartbeatInProgress = false;
    }
}

function syncHeartbeat() {
    const shouldRun = Boolean(currentUser && ['available', 'busy'].includes(currentDriverState.status));
    if (!shouldRun) {
        stopHeartbeat();
        return;
    }
    if (!heartbeatTimer) {
        heartbeatTimer = setInterval(() => void touchDriverHeartbeat(), DRIVER_HEARTBEAT_INTERVAL_MS);
    }
}

async function ensureDriverAvailable() {
    if (driverStateActionInProgress
        || !currentUser
        || !currentDriver
        || !currentAccount
        || !currentBaseEligible
        || !assignedOrdersLoaded) return false;
    if (['available', 'busy'].includes(currentDriverState.status)) return true;
    if (assignedOrders.some((order) => ACTIVE_ORDER_STATUSES.has(order.status))) {
        await repairMissingBusyState();
        return false;
    }

    driverStateActionInProgress = true;
    renderWorkStatus(currentDriver, currentAccount);
    try {
        await runTransaction(db, async (transaction) => {
            const stateRef = doc(db, 'driverStates', currentUser.uid);
            const stateSnapshot = await transaction.get(stateRef);
            const existing = normalizedDriverState(stateSnapshot, currentDriverId);
            if (existing.status === 'busy') return;
            transaction.set(stateRef, {
                driverId: currentDriverId,
                ...AVAILABLE_DRIVER_STATE,
                lastSeen: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
        });
        return true;
    } catch (error) {
        console.warn('Не удалось автоматически подключить заказы:', error.code || error.message);
        if (error.code === 'permission-denied') {
            showOrdersMessage('Онлайн-заказы ещё не включены в правилах Firebase. Обновите правила и опубликуйте их.');
        }
        return false;
    } finally {
        driverStateActionInProgress = false;
        if (currentDriver && currentAccount) renderWorkStatus(currentDriver, currentAccount);
    }
}

async function repairMissingBusyState() {
    if (legacyStateRepairInProgress || !currentUser || currentDriverState.exists !== false) return;
    const activeOrder = assignedOrders.find((order) => ACTIVE_ORDER_STATUSES.has(order.status));
    if (!activeOrder) return;
    legacyStateRepairInProgress = true;
    try {
        await runTransaction(db, async (transaction) => {
            const stateRef = doc(db, 'driverStates', currentUser.uid);
            const orderRef = doc(db, 'orders', activeOrder.id);
            const stateSnapshot = await transaction.get(stateRef);
            const orderSnapshot = await transaction.get(orderRef);
            if (stateSnapshot.exists()) return;
            if (!orderSnapshot.exists()
                || orderSnapshot.data().assignedDriverUid !== currentUser.uid
                || !ACTIVE_ORDER_STATUSES.has(orderSnapshot.data().status)) return;
            transaction.set(stateRef, {
                driverId: currentDriverId,
                status: 'busy',
                activeOrderId: activeOrder.id,
                lastSeen: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
        });
    } catch (error) {
        console.warn('Не удалось восстановить рабочий статус:', error.code || error.message);
    } finally {
        legacyStateRepairInProgress = false;
    }
}

async function logoutDriver() {
    await disableDriverPushSubscription();
    if (currentUser && currentDriverState.status === 'available') {
        try {
            await updateDoc(doc(db, 'driverStates', currentUser.uid), {
                ...OFFLINE_DRIVER_STATE,
                lastSeen: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
        } catch (error) {
            console.warn('Не удалось отметить выход из кабинета:', error.code || error.message);
        }
    }
    await signOut(auth);
}

async function loadOrdersLink(canTakeOrders) {
    setHidden(elements.ordersLink, true);
    setHidden(elements.ordersUnavailable, true);
    if (!canTakeOrders) return;

    try {
        const settingsSnapshot = await getDoc(doc(db, 'settings', 'driverPortal'));
        const url = settingsSnapshot.exists() ? settingsSnapshot.data().ordersChatUrl : '';
        if (typeof url === 'string' && /^https:\/\/chat\.whatsapp\.com\//i.test(url)) {
            elements.ordersLink.href = url;
            setHidden(elements.ordersLink, false);
        } else {
            setHidden(elements.ordersUnavailable, false);
        }
    } catch (error) {
        console.warn('Не удалось загрузить ссылку заказов:', error.code || error.message);
        setHidden(elements.ordersUnavailable, false);
    }
}

function stopOrderWatches() {
    unsubscribeAuctionOrders?.(); unsubscribeAuctionOrders = null; auctionOrders = [];
    unsubscribeOwnOffers?.(); unsubscribeOwnOffers = null; ownAuctionOffers.clear(); auctionDrafts.clear();
    if (unsubscribeOpenOrders) unsubscribeOpenOrders();
    if (unsubscribeAssignedOrders) unsubscribeAssignedOrders();
    unsubscribeOpenOrders = null;
    unsubscribeAssignedOrders = null;
    watchedOrdersUserUid = '';
    openOrders = [];
    assignedOrders = [];
    openOrdersLoaded = false;
    assignedOrdersLoaded = false;
    initialOpenOrdersLoaded = false;
    seenOpenOrderIds = new Set();
    pendingRecoveredOpenOrders.clear();
    signaledRecoveredOpenOrderIds.clear();
    hideNewOrderAlert();
    setHidden(elements.ordersSection, true);
    setHidden(elements.ordersList, true);
    setHidden(elements.ordersEmpty, true);
    setHidden(elements.ordersLoading, false);
    showOrdersMessage('');
    updateOrdersPageTitle();
}

function stopProfileWatches() {
    // Auth changes reset subscriptions; the cabinet DOM is reused on the next sign-in.
    void carpoolWork?.setContext(null);
    void requestAlerts.setContext(null, false);
    driverPushGeneration += 1;
    driverPushDiagnostic = '';
    unsubscribePushForeground?.();
    unsubscribePushForeground = null;
    showPushTestResult('');
    ordersTab = 'new'; previousActiveOrderIds.clear(); orderDisclosureState.clear();
    if (unsubscribeAccount) unsubscribeAccount();
    if (unsubscribeDriver) unsubscribeDriver();
    if (unsubscribeDriverState) unsubscribeDriverState();
    unsubscribeAccount = null;
    unsubscribeDriver = null;
    unsubscribeDriverState = null;
    stopBalanceHistoryWatch(true);
    stopDriverChatWatch(true);
    stopHeartbeat();
    currentDriverId = '';
    currentDriver = null;
    currentAccount = null;
    currentBaseEligible = false;
    currentDriverState = OFFLINE_DRIVER_STATE;
    currentCanTakeOrders = false;
    driverPushVapidKey = '';
    driverPushState = 'not_configured';
    legacyStateRepairInProgress = false;
    stopOrderWatches();
    updateMobilePrimaryAction();
}

function createText(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
}

function orderServiceLabel(order) {
    const labels = {
        taxi: 'Такси',
        auction: 'Аукцион',
        delivery: 'Доставка',
        cargo: 'Грузовой',
        soberDriver: 'Трезвый водитель',
        assistance: 'Помощь'
    };
    return orderCategorySummary(order) || order.serviceLabel || labels[order.serviceType] || 'Такси';
}

function orderServiceDetailsText(order) {
    if (order.auctionRound) return `Клиент предлагает ${formatMoney(order.proposedPrice)}. ${order.status === 'bidding' ? 'Водителя выбирает клиент.' : 'Согласованная цена: ' + formatMoney(order.priceAmount) + '.'}`;
    const details = order.serviceDetails || {};
    if (order.serviceType === 'auction' && Number.isFinite(Number(details.proposedPrice))) {
        return `Аукцион: клиент предлагает ${Number(details.proposedPrice).toLocaleString('ru-RU')} ₸.`;
    }
    if (order.serviceType === 'delivery') {
        return [
            details.store ? `Магазин: ${details.store}` : '',
            details.items ? `Что доставить: ${details.items}` : ''
        ].filter(Boolean).join(' · ');
    }
    if (order.serviceType === 'cargo') {
        return [
            (details.cargoDescription || details.description) ? `Груз: ${details.cargoDescription || details.description}` : '',
            Number(order.cargoFare?.moversCount ?? details.movers) > 0 ? `Грузчики: ${order.cargoFare?.moversCount ?? details.movers}` : 'Грузчики не требуются'
        ].filter(Boolean).join(' · ');
    }
    if (order.serviceType === 'soberDriver') {
        return [details.carModel ? `Автомобиль клиента: ${details.carModel}` : '', details.transmission === 'manual' ? 'МКПП' : details.transmission === 'automatic' ? 'АКПП' : ''].filter(Boolean).join(' · ');
    }
    if (order.serviceType === 'assistance') {
        return [
            details.assistanceType || '',
            details.carModel ? `Автомобиль: ${details.carModel}` : '',
            details.licencePlate ? `Гос. номер: ${details.licencePlate}` : '',
            details.task ? `Детали: ${details.task}` : ''
        ].filter(Boolean).join(' · ');
    }
    return '';
}

function startOwnOffersWatch() {
    if (unsubscribeOwnOffers || !currentUser) return;
    unsubscribeOwnOffers = onSnapshot(query(collection(db, 'auctionOffers'), where('driverUid', '==', currentUser.uid)), snapshot => {
        ownAuctionOffers.clear();
        snapshot.forEach(item => ownAuctionOffers.set(item.data().orderId, { id: item.id, ...item.data() }));
        renderOnlineOrders(); void withdrawUnavailableOffers();
    }, error => { console.warn('Предложения не загрузились:', error.code); showOrdersMessage('Не удалось загрузить ваши предложения аукциона. Проверьте интернет и обновите страницу.'); });
}
async function withdrawUnavailableOffers() {
    if (withdrawingOffers || !currentDriverState.exists || !currentDriver) return;
    const active = [...ownAuctionOffers.values()].filter(offer => offer.status === 'active'
        && (currentDriverState.status !== 'available' || !currentBaseEligible
            || (offer.commissionRate ?? 20) !== financeSettings(currentDriver).commissionRate
            || !fundingFor(currentDriver, offer.priceAmount).allowed));
    if (!active.length) return;
    withdrawingOffers = true;
    try {
        await Promise.all(active.map(offer => updateDoc(doc(db, 'auctionOffers', offer.id), { status: 'withdrawn', updatedAt: serverTimestamp() })));
    } catch (error) { console.warn('Не удалось отозвать предложения:', error.code); }
    finally { withdrawingOffers = false; }
}
function appendAuctionControls(actions, order) {
    const own = ownAuctionOffers.get(order.id);
    const active = own && currentAuctionOffer(own, order);
    const draft = auctionDrafts.get(order.id) || { price: own?.priceAmount || order.proposedPrice, minutes: own?.arrivalMinutes || 5 };
    auctionDrafts.set(order.id, draft);
    const form = document.createElement('form'); form.className = 'auction-driver-form';
    const status = createText('p', 'text-sm font-bold', active ? `Ваше предложение: ${formatMoney(own.priceAmount)}, подача ${own.arrivalMinutes} мин. Ожидайте выбора клиента.` : 'Предложите цену и время подачи. Заказ появится в ваших поездках после выбора клиентом.');
    const priceLabel = createText('label', '', 'Ваша цена, ₸');
    const price = document.createElement('input'); price.dataset.orderControl = 'offer-price'; price.type = 'number'; price.inputMode = 'numeric'; price.min = '500'; price.max = '1000000'; price.step = '1'; price.required = true; price.value = draft.price;
    price.addEventListener('input', () => { draft.price = price.value; }); priceLabel.append(price);
    const minutesLabel = createText('label', '', 'Через сколько минут подъедете');
    const minutes = document.createElement('input'); minutes.dataset.orderControl = 'offer-minutes'; minutes.type = 'number'; minutes.inputMode = 'numeric'; minutes.min = '1'; minutes.max = '120'; minutes.step = '1'; minutes.required = true; minutes.value = draft.minutes;
    minutes.addEventListener('input', () => { draft.minutes = minutes.value; }); minutesLabel.append(minutes);
    const send = createText('button', 'auction-primary', active ? 'Обновить предложение' : 'Предложить свою цену'); send.type = 'submit';
    const same = createText('button', 'auction-secondary', `Поеду за ${formatMoney(order.proposedPrice)}`); same.type = 'button';
    same.addEventListener('click', () => { price.value = order.proposedPrice; draft.price = price.value; form.requestSubmit(); });
    form.addEventListener('submit', event => { event.preventDefault(); void sendAuctionOffer(order, Number(price.value), Number(minutes.value)); });
    const commissionHint = createText('p', 'text-xs font-bold', '');
    const updateFunding = () => {
        if (!validAuctionPrice(Number(price.value))) { commissionHint.textContent = 'Введите корректную цену для расчёта комиссии.'; return; }
        const funding = fundingFor(currentDriver, Number(price.value));
        commissionHint.textContent = funding.allowed ? `Ваша комиссия: ${funding.rate}% · ${formatMoney(funding.amount)}` : funding.reason;
        send.disabled = orderActionInProgress || !currentCanTakeOrders || !funding.allowed || !driverCanServeOrder(currentDriver, order);
    };
    price.addEventListener('input', updateFunding);
    form.append(status, priceLabel, minutesLabel, commissionHint, send, same);
    if (active) {
        const withdraw = createText('button', 'auction-secondary', 'Отозвать предложение'); withdraw.type = 'button';
        withdraw.addEventListener('click', () => withdrawAuctionOffer(own)); form.append(withdraw);
    }
    form.append(createText('p', 'text-xs', 'Предложение действует 2 минуты. После истечения отправьте его заново.'));
    for (const button of form.querySelectorAll('button')) button.disabled = orderActionInProgress || !currentCanTakeOrders;
    updateFunding();
    actions.append(form);
}
async function sendAuctionOffer(order, priceAmount, arrivalMinutes) {
    if (!currentUser || !currentCanTakeOrders || orderActionInProgress) return;
    if (!validAuctionPrice(priceAmount) || !validArrivalMinutes(arrivalMinutes)) { showOrdersMessage('Укажите целую цену от 500 до 1 000 000 ₸ и подачу от 1 до 120 минут.'); return; }
    orderActionInProgress = true; renderOnlineOrders();
    try {
        const freshDriver = (await getDoc(doc(db, 'drivers', currentDriverId))).data();
        if (!freshDriver) throw new Error('Карточка водителя не найдена.');
        if (!driverCanServeOrder(freshDriver, order)) throw new Error('Для этого заказа нужно активное легковое направление.');
        const funding = fundingFor(freshDriver, priceAmount);
        if (!funding.allowed) throw new Error(funding.reason);
        await setDoc(doc(db, 'auctionOffers', auctionOfferId(order.id, currentUser.uid)), {
            ...(hasFinanceSettings(freshDriver) ? { commissionRate: funding.rate } : {}),
            orderId: order.id, driverUid: currentUser.uid, driverId: currentDriverId,
            driverName: currentDriver.name || 'Водитель', driverPhone: currentDriver.phone || '',
            driverCar: currentDriver.car || '', driverColor: currentDriver.color || '',
            priceAmount, arrivalMinutes, round: order.auctionRound, status: 'active',
            expiresAt: Timestamp.fromMillis(Date.now() + OFFER_LIFETIME_MS), updatedAt: serverTimestamp()
        });
        showOrdersMessage('Предложение отправлено. Ожидайте выбора клиента.', true);
    } catch (error) {
        showOrdersMessage(error.code === 'permission-denied' ? 'Предложение не отправлено: заказ уже изменился, вы заняты или аукцион ещё не включён диспетчером.' : error.message || 'Не удалось отправить предложение. Проверьте интернет.');
    } finally { orderActionInProgress = false; renderOnlineOrders(); }
}
async function withdrawAuctionOffer(offer) {
    if (orderActionInProgress) return;
    orderActionInProgress = true; renderOnlineOrders();
    try {
        await updateDoc(doc(db, 'auctionOffers', offer.id), { status: 'withdrawn', updatedAt: serverTimestamp() });
        showOrdersMessage('Предложение отозвано. Если клиент уже выбрал вас, заказ останется в текущих поездках.', true);
    } catch { showOrdersMessage('Не удалось отозвать предложение. Проверьте интернет.'); }
    finally { orderActionInProgress = false; renderOnlineOrders(); }
}

function updateOrderTime(card, order, now = Date.now()) {
    const info = orderTimeInfo(order, now);
    const created = card.querySelector('[data-order-created-time]');
    created.textContent = info.createdText;
    created.title = info.title;
    if (info.dateTime) created.dateTime = info.dateTime;
    else created.removeAttribute('datetime');
    created.classList.toggle('is-waiting', info.waiting);
    const scheduled = card.querySelector('[data-order-scheduled-time]');
    scheduled.textContent = info.scheduledText;
    scheduled.hidden = !info.scheduledText;
}

function updateVisibleOrderTimes(now = Date.now()) {
    if (document.hidden || !currentUser) return;
    for (const card of elements.ordersList?.children || []) {
        const order = orderTimeModels.get(card);
        if (order) updateOrderTime(card, order, now);
    }
}

function createOrderCard(order, assigned, archived = false) {
    const card = document.createElement('article');
    card.id = `driver-order-${order.id}`;
    card.dataset.orderId = order.id;
    card.className = 'cabinet-order-card';
    card.dataset.assigned = String(assigned && !archived);

    const header = document.createElement('div');
    header.className = 'flex items-start justify-between gap-2';
    const title = createText('p', 'font-extrabold text-sm', order.orderNumber || `Заказ ${order.id.slice(0, 6)}`);
    const badge = createText(
        'span',
        assigned
            ? 'flex-shrink-0 rounded-full bg-blue-100 dark:bg-blue-900/50 px-2 py-1 text-[10px] font-extrabold text-blue-800 dark:text-blue-200'
            : 'flex-shrink-0 rounded-full bg-amber-100 dark:bg-amber-900/40 px-2 py-1 text-[10px] font-extrabold text-amber-800 dark:text-amber-200',
        orderStatusLabel(order.status)
    );
    header.append(title, badge);

    const service = createText('p', 'cabinet-service', orderServiceLabel(order));
    const route = createOrderRoute(order);
    const price = createText('p', 'cabinet-price', isMeteredCargo(order) ? `${order.cargoConfirmedAt ? '' : '~ '}${formatMoney(order.priceAmount)}` : order.priceText || 'Цена уточняется');
    const compactHeading = document.createElement('div'); compactHeading.className = 'cabinet-order-heading';
    const serviceCopy = document.createElement('div'); serviceCopy.append(service);
    if (isMeteredCargo(order) && !order.cargoConfirmedAt) serviceCopy.append(createText('span', 'cabinet-order-offer', 'Предварительно'));
    if (order.priceRevision > 0 || order.customerOfferPrice != null) {
        serviceCopy.append(createText('p', 'cabinet-price-note', order.priceRevision > 0 ? 'Цена повышена' : 'Цена клиента'));
    }
    compactHeading.append(serviceCopy, price);
    const timing = document.createElement('div'); timing.className = 'cabinet-order-timing';
    const createdTime = document.createElement('time'); createdTime.className = 'cabinet-order-created'; createdTime.dataset.orderCreatedTime = '';
    const scheduledTime = createText('p', 'cabinet-order-scheduled', ''); scheduledTime.dataset.orderScheduledTime = '';
    timing.append(createdTime, scheduledTime); card.append(compactHeading, timing, route);
    orderTimeModels.set(card, order); updateOrderTime(card, order);
    const metadata = document.createElement('div'); metadata.className = 'cabinet-order-meta';
    if (Number.isFinite(order.routeDistanceMeters) && order.routeDistanceMeters > 0) {
        const distance = (order.routeDistanceMeters / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
        metadata.append(createText('span', 'cabinet-order-distance', `Поездка: ${distance} км`));
    }
    card.append(metadata);
    const primaryActions = document.createElement('div'); primaryActions.className = 'cabinet-primary-actions'; card.append(primaryActions);
    const quickActions = document.createElement('div'); quickActions.className = 'cabinet-quick-actions'; card.append(quickActions);
    const disclosure = document.createElement('details'); disclosure.className = 'cabinet-order-disclosure';
    disclosure.open = orderDisclosureState.get(order.id) ?? (assigned && !archived);
    const summary = createText('summary', '', assigned ? orderStatusLabel(order.status) : 'Подробнее и действия');
    const body = document.createElement('div'); body.append(header);
    if (isMeteredCargo(order)) body.append(createText('p', 'cabinet-price-details', cargoFareDescription(order)));
    if (order.pricingType) body.append(createText('p', 'cabinet-price-details', priceDescription(order)));
    disclosure.append(summary, body); card.append(disclosure);

    const serviceDetails = orderServiceDetailsText(order);
    if (serviceDetails) {
        body.append(createText('p', 'mt-2 rounded-lg bg-slate-100 p-2 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200', serviceDetails));
    }

    const cancellationPending = assigned && order.cancellationRequestStatus === 'pending';
    if (cancellationPending && !archived) {
        primaryActions.append(createText(
            'p',
            'mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-100',
            `Клиент просит отменить заказ: ${CLIENT_CANCELLATION_REASON_LABELS[order.cancellationReason] || 'причина не указана'}. Ожидайте решения диспетчера и не продолжайте маршрут.`
        ));
    }

    if (Array.isArray(order.stops) && order.stops.length) {
        body.append(createText('p', 'mt-2 text-xs font-semibold text-blue-700 dark:text-blue-300', 'Маршрут включает промежуточные остановки.'));
    }
    if (order.wishes) {
        body.append(createText('p', 'mt-1 text-xs text-gray-600 dark:text-gray-300', `Пожелания: ${order.wishes}`));
    }

    if (archived) {
        if (Number.isFinite(order.commissionAmount)) body.append(createText('p', 'mt-2 text-sm', `Списанная комиссия: ${formatMoney(order.commissionAmount)}`));
        if (order.status === 'cancelled') body.append(createText('p', 'mt-2 text-sm', 'Заказ отменён.'));
        return card;
    }
    const actions = document.createElement('div');
    actions.className = 'mt-3 flex flex-wrap gap-2';
    const navigation = document.createElement('a');
    navigation.href = orderNavigationUrl(order);
    navigation.target = '_blank';
    navigation.rel = 'noopener noreferrer';
    navigation.className = 'rounded-lg bg-gray-200 dark:bg-gray-700 px-3 py-2 text-xs font-extrabold';
    navigation.textContent = Array.isArray(order.stops) && order.stops.length ? 'Маршрут с остановками' : 'Маршрут';
    (assigned ? quickActions : actions).append(navigation);

    if (!assigned && order.status === 'bidding') {
        appendAuctionControls(actions, order);
    } else if (!assigned) {
        const acceptButton = document.createElement('button');
        acceptButton.type = 'button';
        acceptButton.className = 'rounded-lg bg-green-600 hover:bg-green-700 text-white px-4 py-2 text-xs font-extrabold';
        acceptButton.textContent = 'Принять заказ';
        acceptButton.classList.add('cabinet-order-primary'); acceptButton.dataset.orderControl = 'accept';
        const funding = fundingFor(currentDriver, Number(order.priceAmount), order);
        metadata.append(createText('span', funding.allowed ? 'cabinet-order-commission' : 'cabinet-order-funding-warning', funding.allowed ? `Комиссия: ${funding.rate}% · ${formatMoney(funding.amount)}` : funding.reason));
        acceptButton.disabled = orderActionInProgress || !currentCanTakeOrders || !funding.allowed || !driverCanServeOrder(currentDriver, order);
        acceptButton.addEventListener('click', () => acceptOrder(order.id));
        primaryActions.append(acceptButton);
    } else {
        const terms = orderCommission(order);
        metadata.append(createText('span', 'cabinet-order-commission', `Комиссия: ${terms.rate}% · В резерве ${formatMoney(terms.amount)}`));
        const contact = createText('p', 'w-full text-xs text-gray-600 dark:text-gray-300', 'Загружаем телефон клиента…');
        actions.append(contact);
        void loadOrderContact(order.id, contact, quickActions);

        const metered = isMeteredCargo(order);
        if (metered && !cancellationPending) primaryActions.append(createCargoWorkControls(order, values => updateCargoWork(db, { doc, runTransaction, serverTimestamp }, { ...values, orderId: order.id, uid: currentUser.uid })));
        const next = cancellationPending || (metered && ['arrived', 'in_trip'].includes(order.status) && !cargoCanComplete(order)) ? null : NEXT_ORDER_STATUS[order.status];
        if (next) {
            const statusButton = document.createElement('button');
            statusButton.type = 'button';
            statusButton.className = 'rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-extrabold';
            statusButton.textContent = next[1];
            statusButton.disabled = orderActionInProgress;
            statusButton.addEventListener('click', () => advanceOrder(order.id, order.status, next[0]));
            statusButton.classList.add('cabinet-order-primary'); statusButton.dataset.orderControl = 'advance';
            primaryActions.append(statusButton);
        }

        if (!cancellationPending && REQUEUEABLE_ORDER_STATUSES.has(order.status)) {
            const requeueReason = document.createElement('select');
            requeueReason.className = 'w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-100';
            for (const [value, label] of REQUEUE_REASONS) {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = label;
                requeueReason.append(option);
            }
            const requeueButton = document.createElement('button');
            requeueButton.type = 'button';
            requeueButton.className = 'rounded-lg border border-amber-500 text-amber-800 hover:bg-amber-100 px-4 py-2 text-xs font-extrabold dark:border-amber-600 dark:text-amber-200 dark:hover:bg-amber-900/30';
            requeueButton.textContent = 'Вернуть в поиск';
            requeueButton.disabled = orderActionInProgress;
            requeueButton.addEventListener('click', () => returnOrderToSearch(order.id, order.status, requeueReason.value));
            requeueReason.setAttribute('aria-label', 'Причина возврата заказа');
            requeueReason.dataset.orderControl = 'requeue-reason';
            requeueButton.dataset.orderControl = 'requeue';
            const cancel = document.createElement('details'); cancel.className = 'cabinet-cancel';
            const cancelBody = document.createElement('div'); cancelBody.append(requeueReason, requeueButton);
            cancel.append(createText('summary', '', 'Проблема с поездкой'), cancelBody); actions.append(cancel);
        }
    }

    body.append(actions);
    return card;
}

async function loadOrderContact(orderId, contactElement, actionsElement) {
    try {
        const snapshot = await getDoc(doc(db, 'orderContacts', orderId));
        if (!snapshot.exists() || !contactElement.isConnected) return;
        const contact = snapshot.data();
        const phone = contact.passengerPhone || contact.customerPhone || '';
        const name = contact.customerName || 'Клиент';
        contactElement.textContent = phone ? `${name}: ${phone}` : name;
        if (phone) {
            const call = document.createElement('a');
            call.href = `tel:${String(phone).replace(/[^\d+]/g, '')}`;
            call.className = 'rounded-lg bg-green-600 hover:bg-green-700 text-white px-4 py-2 text-xs font-extrabold';
            call.textContent = 'Позвонить клиенту';
            actionsElement.append(call);
        }
    } catch (error) {
        if (contactElement.isConnected) contactElement.textContent = 'Телефон не загрузился. Обновите страницу.';
        console.warn('Не удалось загрузить контакт клиента:', error.code || error.message);
    }
}

function renderOnlineOrders() {
    if (!elements.ordersList) return;
    if (currentDriver) cabinet?.updateFinance(currentDriver, reservedCommission(assignedOrders));
    const ready = assignedOrdersLoaded && (!currentCanTakeOrders || openOrdersLoaded);
    if (!ready) {
        setHidden(elements.ordersLoading, false);
        setHidden(elements.ordersList, true);
        setHidden(elements.ordersEmpty, true);
        updateOrdersPageTitle();
        return;
    }
    // Capture open rows, drafts and focus before replacing a realtime snapshot.
    const focusedCard = document.activeElement?.closest('[data-order-id]');
    const focusedKey = document.activeElement?.dataset.orderControl;
    const focusedId = focusedCard?.dataset.orderId;
    const fieldValues = new Map();
    for (const card of elements.ordersList.children) {
        orderDisclosureState.set(card.dataset.orderId, card.querySelector('.cabinet-order-disclosure')?.open ?? false);
        const cancel = card.querySelector('.cabinet-cancel');
        if (cancel) fieldValues.set(card.dataset.orderId, { open:cancel.open, reason:cancel.querySelector('select').value });
    }
    const assignedActive = assignedOrders.filter(order => ACTIVE_ORDER_STATUSES.has(order.status))
        .sort((a,b) => createdAtMillis(b) - createdAtMillis(a));
    const available = canViewOpenOrders()
        ? [...openOrders,...auctionOrders].filter(order => driverCanServeOrder(currentDriver, order)).sort((a,b) => createdAtMillis(a) - createdAtMillis(b)) : [];
    const history = assignedOrders.filter(order => ['completed','cancelled'].includes(order.status))
        .sort((a,b) => createdAtMillis(b) - createdAtMillis(a));
    if (assignedActive.some(order => !previousActiveOrderIds.has(order.id))) {
        ordersTab = 'current'; ordersDirection = 'all'; directionFilter.value = 'all';
        assignedActive.forEach(order => orderDisclosureState.set(order.id,true));
        cabinet?.open('orders');
    } else if (!assignedActive.length && previousActiveOrderIds.size && ordersTab === 'current') ordersTab = 'new';
    previousActiveOrderIds = new Set(assignedActive.map(order => order.id));
    cabinet?.updateFilters({ new:available.length, current:assignedActive.length, history:history.length }, ordersTab);
    const candidates = ordersTab === 'current' ? assignedActive : ordersTab === 'history' ? history : available;
    const visible = candidates.filter(order => ordersDirection === 'all' || serviceDirection(order) === ordersDirection);
    elements.ordersList.replaceChildren(...visible.map(order => createOrderCard(order, ordersTab !== 'new', ordersTab === 'history')));
    for (const card of elements.ordersList.children) {
        const prior = fieldValues.get(card.dataset.orderId), cancel = card.querySelector('.cabinet-cancel');
        if (prior && cancel) { cancel.open = prior.open; cancel.querySelector('select').value = prior.reason; }
        if (focusedId === card.dataset.orderId && focusedKey) {
            const control = [...card.querySelectorAll('[data-order-control]')].find(el => el.dataset.orderControl === focusedKey);
            if (control && !control.disabled) control.focus({ preventScroll:true });
        }
    }
    setHidden(elements.ordersLoading,true);
    setHidden(elements.ordersList,visible.length === 0);
    setHidden(elements.ordersEmpty,visible.length !== 0);
    if (!visible.length && elements.ordersEmpty) {
        const title = elements.ordersEmpty.querySelector('p'), detail = elements.ordersEmpty.querySelector('p + p');
        if (ordersTab === 'history') { title.textContent = 'История поездок пока пуста'; detail.textContent = 'Здесь появятся завершённые и отменённые заказы, закреплённые за вами.'; }
        else if (ordersTab === 'current') { title.textContent = 'Принятых заказов пока нет'; detail.textContent = 'Выберите подходящий заказ во вкладке «Новые».'; }
        else if (currentCanTakeOrders) { title.textContent = 'Свободных заказов пока нет'; detail.textContent = 'Список обновляется автоматически.'; }
        else if (currentDriverState.status === 'busy') { title.textContent = 'Вы заняты текущим заказом'; detail.textContent = 'После завершения поездки новые заказы появятся автоматически.'; }
        else if (currentBaseEligible) { title.textContent = 'Подключаем новые заказы'; detail.textContent = 'Кабинет автоматически подключается. Подождите несколько секунд.'; }
        else { title.textContent = 'Новые заказы сейчас недоступны'; detail.textContent = currentDriver?.status === 'active' ? 'Недостаточно средств на комиссию. После учёта пополнения доступ восстановится автоматически.' : 'Работу с заказами приостановил диспетчер. Уже принятый заказ останется виден.'; }
    }
    updateOrdersPageTitle();
    scrollRequestedOrderIntoView();
}

function handleOrdersError(error) {
    console.warn('Онлайн-заказы не загрузились:', error.code || error.message);
    setHidden(elements.ordersLoading, true);
    showOrdersMessage(
        error.code === 'permission-denied'
            ? 'Онлайн-заказы ещё не включены в правилах Firebase. Пока используйте рабочий чат WhatsApp.'
            : 'Не удалось обновить онлайн-заказы. Проверьте интернет.'
    );
}

function startAuctionOrdersWatch() {
    if (unsubscribeAuctionOrders || !canViewOpenOrders() || !serviceEnabled(currentDriver)) return;
    let loaded = false;
    let hasServerSnapshot = false;
    unsubscribeAuctionOrders = onSnapshot(
        query(collection(db, 'orders'), where('status', '==', 'bidding'), where('serviceType', '==', 'auction')),
        { includeMetadataChanges: true },
        snapshot => {
            auctionOrders = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
            const fromServer = snapshot.metadata?.fromCache === false;
            const newlyAdded = loaded && fromServer
                ? snapshot.docChanges().filter(change => change.type === 'added')
                    .map(change => ({ id: change.doc.id, ...change.doc.data() }))
                : [];
            if (fromServer && !hasServerSnapshot) {
                const lastSyncAt = readDriverOpenOrdersLastSync('bidding');
                const recovered = findRecoverableOpenOrders(auctionOrders, lastSyncAt, 'bidding');
                const newIds = new Set(newlyAdded.map(order => order.id));
                queueRecoveredOpenOrders(recovered.filter(order => !newIds.has(order.id)));
                hasServerSnapshot = true;
            }
            if (fromServer) saveDriverOpenOrdersLastSync('bidding', auctionOrders);
            renderOnlineOrders();
            for (const order of newlyAdded) if (driverCanServeOrder(currentDriver, order)) signalNewOrder(order);
            loaded = true;
        },
        () => { auctionOrders = []; renderOnlineOrders(); }
    );
}

let customerPriceRulesReady = false;
getDoc(doc(db, 'settings', 'customerPricing')).then(() => { customerPriceRulesReady = true; if (currentUser && currentDriver) { startOpenOrdersWatch(); startAuctionOrdersWatch(); renderOnlineOrders(); } }).catch(() => {});
function canViewOpenOrders() { return customerPriceRulesReady ? currentDriver?.status === 'active' && currentAccount?.active === true : currentCanTakeOrders; }

function startOpenOrdersWatch() {
    if (unsubscribeOpenOrders || !canViewOpenOrders()) return;
    const services = allowedOrderServices(currentDriver);
    if (!services.length) { openOrdersLoaded = true; return; }
    openOrders = [];
    openOrdersLoaded = false;
    initialOpenOrdersLoaded = false;
    seenOpenOrderIds = new Set();
    let hasServerSnapshot = false;
    unsubscribeOpenOrders = onSnapshot(
        query(collection(db, 'orders'), where('status', '==', 'searching'), where('serviceType', 'in', services)),
        { includeMetadataChanges: true },
        (snapshot) => {
            showOrdersMessage('');
            const fromServer = snapshot.metadata?.fromCache === false;
            const nextOpenOrders = snapshot.docs.map((snapshotDoc) => ({ id: snapshotDoc.id, ...snapshotDoc.data() }));
            const newlyAddedOrders = initialOpenOrdersLoaded && fromServer
                ? snapshot.docChanges()
                    .filter((change) => change.type === 'added' && !seenOpenOrderIds.has(change.doc.id))
                    .map((change) => ({ id: change.doc.id, ...change.doc.data() }))
                : [];

            const previousPrices = new Map(openOrders.map(order => [order.id, order.priceAmount]));
            const raisedOrders = initialOpenOrdersLoaded && fromServer ? nextOpenOrders.filter(order => previousPrices.has(order.id) && order.priceAmount > previousPrices.get(order.id)) : [];
            for (const order of nextOpenOrders) seenOpenOrderIds.add(order.id);
            initialOpenOrdersLoaded = true;
            openOrders = nextOpenOrders;
            openOrdersLoaded = true;
            if (fromServer && !hasServerSnapshot) {
                const lastSyncAt = readDriverOpenOrdersLastSync('searching');
                const recovered = findRecoverableOpenOrders(openOrders, lastSyncAt, 'searching');
                const newIds = new Set(newlyAddedOrders.map(order => order.id));
                queueRecoveredOpenOrders(recovered.filter(order => !newIds.has(order.id)));
                hasServerSnapshot = true;
            }
            if (fromServer) saveDriverOpenOrdersLastSync('searching', openOrders);
            renderOnlineOrders();
            for (const order of [...newlyAddedOrders, ...raisedOrders]) if (driverCanServeOrder(currentDriver, order)) signalNewOrder(order);
        },
        (error) => {
            unsubscribeOpenOrders = null;
            handleOrdersError(error);
        }
    );
}

function refreshDriverOrderWatchesAfterReconnect() {
    if (!navigator.onLine || !currentUser || !currentDriver || !canViewOpenOrders()) return;
    const now = Date.now();
    if (now - lastOrderWatchRefreshAt < 5000) return;
    lastOrderWatchRefreshAt = now;

    if (unsubscribeOpenOrders) unsubscribeOpenOrders();
    if (unsubscribeAuctionOrders) unsubscribeAuctionOrders();
    unsubscribeOpenOrders = null;
    unsubscribeAuctionOrders = null;
    openOrders = [];
    auctionOrders = [];
    openOrdersLoaded = false;
    initialOpenOrdersLoaded = false;
    seenOpenOrderIds = new Set();

    startOpenOrdersWatch();
    startAuctionOrdersWatch();
    renderOnlineOrders();
}

function stopOpenOrdersWatch() {
    unsubscribeAuctionOrders?.(); unsubscribeAuctionOrders = null; auctionOrders = [];
    if (unsubscribeOpenOrders) unsubscribeOpenOrders();
    unsubscribeOpenOrders = null;
    openOrders = [];
    openOrdersLoaded = false;
    initialOpenOrdersLoaded = false;
    seenOpenOrderIds = new Set();
    hideNewOrderAlert();
}

function syncOrderWatches(user, driverId, driver, canTakeOrders) {
    const identityChanged = watchedOrdersUserUid !== user.uid;
    if (identityChanged) {
        stopOrderWatches();
        watchedOrdersUserUid = user.uid;
    }

    currentUser = user;
    currentDriverId = String(driverId);
    currentDriver = driver;
    currentCanTakeOrders = canTakeOrders;
    if (currentCanTakeOrders) flushPendingRecoveredOpenOrders();
    setHidden(elements.ordersSection, false);

    if (!unsubscribeAssignedOrders) {
        assignedOrdersLoaded = false;
        unsubscribeAssignedOrders = onSnapshot(
            query(collection(db, 'orders'), where('assignedDriverUid', '==', user.uid)),
            (snapshot) => {
                assignedOrders = snapshot.docs.map((snapshotDoc) => ({ id: snapshotDoc.id, ...snapshotDoc.data() }));
                assignedOrdersLoaded = true;
                renderOnlineOrders();
                if (currentDriver && currentAccount) renderWorkStatus(currentDriver, currentAccount);
                void repairMissingBusyState();
                void ensureDriverAvailable();
            },
            (error) => {
                unsubscribeAssignedOrders = null;
                handleOrdersError(error);
            }
        );
    }

    const nextServicesKey = allowedOrderServices(driver).join(',');
    if (openServicesKey !== nextServicesKey) { stopOpenOrdersWatch(); openServicesKey = nextServicesKey; }
    startOwnOffersWatch();
    void withdrawUnavailableOffers();
    if (canViewOpenOrders()) { startOpenOrdersWatch(); startAuctionOrdersWatch(); }
    else stopOpenOrdersWatch();
    renderOnlineOrders();
}

async function acceptOrder(orderId) {
    if (!currentUser || !currentDriver || !currentCanTakeOrders || orderActionInProgress) return;
    orderActionInProgress = true;
    showOrdersMessage('');
    renderOnlineOrders();
    try {
        await retryPriceConflict(() => runTransaction(db, async (transaction) => {
            const orderRef = doc(db, 'orders', orderId);
            const stateRef = doc(db, 'driverStates', currentUser.uid);
            const orderSnapshot = await transaction.get(orderRef);
            const stateSnapshot = await transaction.get(stateRef);
            if (!orderSnapshot.exists() || orderSnapshot.data().status !== 'searching') {
                throw new Error('Этот заказ уже принял другой водитель.');
            }
            const driverSnapshot = await transaction.get(doc(db, 'drivers', currentDriverId));
            if (!driverSnapshot.exists() || !driverCanServeOrder(driverSnapshot.data(), orderSnapshot.data())) throw new Error('Этот заказ требует другой категории автомобиля или большего числа мест.');
            const state = normalizedDriverState(stateSnapshot, currentDriverId);
            if (!stateSnapshot.exists() || state.status !== 'available' || state.activeOrderId) {
                throw new Error('Вы уже заняты или кабинет ещё подключается к заказам.');
            }
            transaction.update(orderRef, {
                ...reserveCommission(driverSnapshot.data(), Number(orderSnapshot.data().priceAmount), orderSnapshot.data()),
                status: 'accepted',
                assignedDriverUid: currentUser.uid,
                assignedDriverId: currentDriverId,
                driverName: driverSnapshot.data().name || 'Водитель',
                driverPhone: driverSnapshot.data().phone || '',
                ...assignmentVehicle(driverSnapshot.data(), orderSnapshot.data()),
                acceptedAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
            transaction.update(stateRef, {
                status: 'busy',
                activeOrderId: orderId,
                lastSeen: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
        }));
        const balance = Number(currentDriver.balance);
        showOrdersMessage(
            Number.isFinite(balance) && balance >= 0
                ? `Заказ принят. Напоминание: пополните баланс. Текущий баланс: ${formatMoney(balance)}.`
                : 'Заказ принят. Теперь вам доступен телефон клиента.',
            true
        );
    } catch (error) {
        console.warn('Заказ не принят:', error.code || error.message);
        showOrdersMessage(
            error.code === 'permission-denied'
                ? 'Заказ недоступен. Проверьте, что кабинет открыт, вы свободны и правила Firebase опубликованы.'
                : error.message || 'Не удалось принять заказ.'
        );
    } finally {
        orderActionInProgress = false;
        renderOnlineOrders();
    }
}

async function advanceOrder(orderId, expectedStatus, nextStatus) {
    if (!currentUser || orderActionInProgress) return;
    orderActionInProgress = true;
    showOrdersMessage('');
    renderOnlineOrders();
    try {
        let completedCommissionAmount = null;
        await runTransaction(db, async (transaction) => {
            const orderRef = doc(db, 'orders', orderId);
            const stateRef = doc(db, 'driverStates', currentUser.uid);
            const orderSnapshot = await transaction.get(orderRef);
            if (!orderSnapshot.exists()) throw new Error('Заказ не найден.');
            const order = orderSnapshot.data();
            if (order.assignedDriverUid !== currentUser.uid || order.status !== expectedStatus) {
                throw new Error('Статус заказа уже изменился.');
            }
            if (nextStatus === 'completed' && !cargoCanComplete(order)) throw new Error('Сначала отправьте пробег и дождитесь подтверждения диспетчера.');
            let stateSnapshot = null;
            let driverSnapshot = null;
            let historySnapshot = null;
            let commissionAmount = null;
            let commissionBaseAmount = null;
            let previousBalance = null;
            let newBalance = null;
            if (nextStatus === 'completed') {
                stateSnapshot = await transaction.get(stateRef);
                const state = normalizedDriverState(stateSnapshot, currentDriverId);
                if (!stateSnapshot.exists() || state.status !== 'busy' || state.activeOrderId !== orderId) {
                    throw new Error('Текущий заказ не совпадает со статусом водителя.');
                }
                const driverRef = doc(db, 'drivers', currentDriverId);
                // Используем ID заказа: так правила Firebase могут надёжно проверить одну запись комиссии.
                const historyRef = doc(db, 'balanceHistory', orderId);
                driverSnapshot = await transaction.get(driverRef);
                historySnapshot = await transaction.get(historyRef);
                if (!driverSnapshot.exists()) throw new Error('Карточка водителя не найдена.');
                if (historySnapshot.exists()) throw new Error('Комиссия по этому заказу уже учтена.');

                commissionBaseAmount = orderCommission(order).baseAmount;
                previousBalance = Number(driverSnapshot.data().balance);
                if (!Number.isFinite(commissionBaseAmount) || commissionBaseAmount <= 0) {
                    throw new Error('В заказе нет корректной цены для комиссии.');
                }
                if (!Number.isFinite(previousBalance)) {
                    throw new Error('В карточке водителя указан некорректный баланс.');
                }
                commissionAmount = orderCommission(order).amount;
                newBalance = previousBalance + commissionAmount;
                completedCommissionAmount = commissionAmount;

                transaction.update(doc(db, 'drivers', currentDriverId), {
                    balance: newBalance,
                    lastCommissionOrderId: orderId,
                    updatedAt: serverTimestamp()
                });
                transaction.set(historyRef, {
                    driverId: currentDriverId,
                    driverNumber: driverSnapshot.data().driverNumber,
                    orderId,
                    orderNumber: order.orderNumber || '',
                    source: 'online',
                    commissionRate: orderCommission(order).rate,
                    commissionBaseAmount,
                    commissionAmount,
                    previousBalance,
                    newBalance,
                    difference: commissionAmount,
                    reason: commissionReason(order),
                    changedAt: serverTimestamp(),
                    changedBy: currentUser.uid
                });
            }
            const orderUpdate = {
                status: nextStatus,
                updatedAt: serverTimestamp()
            };
            if (nextStatus === 'completed') {
                Object.assign(orderUpdate, {
                    commissionRate: orderCommission(order).rate,
                    commissionBaseAmount,
                    commissionAmount,
                    commissionBalanceBefore: previousBalance,
                    commissionBalanceAfter: newBalance,
                    commissionChargedAt: serverTimestamp()
                });
            }
            transaction.update(orderRef, orderUpdate);
            if (nextStatus === 'completed') {
                transaction.update(stateRef, {
                    status: 'available',
                    activeOrderId: '',
                    lastSeen: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });
            }
        });
        showOrdersMessage(
            nextStatus === 'completed'
                ? `Поездка завершена. Комиссия ${formatMoney(completedCommissionAmount)} учтена.`
                : 'Статус заказа обновлён.',
            true
        );
    } catch (error) {
        console.warn('Статус заказа не изменён:', error.code || error.message);
        showOrdersMessage(error.message || 'Не удалось изменить статус заказа.');
    } finally {
        orderActionInProgress = false;
        renderOnlineOrders();
    }
}

async function returnOrderToSearch(orderId, expectedStatus, reason) {
    if (!currentUser || orderActionInProgress || !REQUEUEABLE_ORDER_STATUSES.has(expectedStatus)) return;
    const reasonLabel = REQUEUE_REASONS.find(([value]) => value === reason)?.[1] || 'Другая причина';
    if (!window.confirm(`Вернуть заказ в поиск? Клиент увидит, что подбирается другой водитель. Причина для диспетчера: ${reasonLabel}.`)) return;

    orderActionInProgress = true;
    showOrdersMessage('');
    renderOnlineOrders();
    try {
        await runTransaction(db, async (transaction) => {
            const orderRef = doc(db, 'orders', orderId);
            const stateRef = doc(db, 'driverStates', currentUser.uid);
            const orderSnapshot = await transaction.get(orderRef);
            const stateSnapshot = await transaction.get(stateRef);
            if (!orderSnapshot.exists()) throw new Error('Заказ не найден.');
            const order = orderSnapshot.data();
            const state = normalizedDriverState(stateSnapshot, currentDriverId);
            if (order.assignedDriverUid !== currentUser.uid || order.status !== expectedStatus) {
                throw new Error('Статус заказа уже изменился.');
            }
            if (!stateSnapshot.exists() || state.status !== 'busy' || state.activeOrderId !== orderId) {
                throw new Error('Текущий заказ не совпадает со статусом водителя.');
            }

            transaction.update(orderRef, {
                ...(order.commissionTerms ? { commissionTerms: null } : {}),
                ...(!order.auctionRound && order.serviceType === 'taxi'
                    ? { searchPeriodStartedAt: serverTimestamp() }
                    : {}),
                status: order.auctionRound ? 'bidding' : 'searching',
                ...(order.auctionRound ? { auctionRound: order.auctionRound + 1, selectedOfferId: '', arrivalMinutes: 0, priceAmount: order.proposedPrice, priceText: `${order.proposedPrice} ₸` } : {}),
                assignedDriverUid: '',
                assignedDriverId: '',
                driverName: '',
                driverPhone: '',
                driverCar: '',
                driverColor: '',
                requeueReason: REQUEUE_REASONS.some(([value]) => value === reason) ? reason : 'other',
                requeuedBy: 'driver',
                requeuedByDriverId: currentDriverId,
                requeuedAt: serverTimestamp(),
                requeueCount: Number(order.requeueCount || 0) + 1,
                updatedAt: serverTimestamp()
            });
            transaction.update(stateRef, {
                ...AVAILABLE_DRIVER_STATE,
                lastSeen: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
        });
        showOrdersMessage('Заказ возвращён в поиск. Новые заказы снова доступны автоматически.', true);
    } catch (error) {
        console.warn('Не удалось вернуть заказ в поиск:', error.code || error.message);
        showOrdersMessage(
            error.code === 'permission-denied'
                ? 'Не удалось вернуть заказ. Проверьте, что опубликованы новые правила Firebase.'
                : error.message || 'Не удалось вернуть заказ в поиск.'
        );
    } finally {
        orderActionInProgress = false;
        renderOnlineOrders();
    }
}

function showProfileLoadError(error) {
    console.warn('Не удалось загрузить карточку водителя:', error.code || error.message);
    stopOrderWatches();
    setHidden(elements.profile, true);
    setHidden(elements.pending, false);
    updateMobilePrimaryAction();
    if (error.code === 'permission-denied') {
        showMessage('Вход выполнен, но доступ к базе ещё не настроен. Передайте UID диспетчеру.');
    } else {
        showMessage('Не удалось загрузить кабинет. Проверьте интернет и попробуйте ещё раз.');
    }
}

function watchDriverState(user, account, driver) {
    if (unsubscribeDriverState) unsubscribeDriverState();
    unsubscribeDriverState = null;
    stopHeartbeat();

    currentUser = user;
    currentAccount = account;
    currentDriver = driver;
    currentDriverId = String(account.driverId);
    currentBaseEligible = canAccessOrders(driver, account);
    currentDriverState = { ...OFFLINE_DRIVER_STATE, driverId: currentDriverId, exists: false };
    currentCanTakeOrders = false;
    renderWorkStatus(driver, account, currentDriverState);
    syncOrderWatches(user, currentDriverId, driver, false);

    unsubscribeDriverState = onSnapshot(
        doc(db, 'driverStates', user.uid),
        (stateSnapshot) => {
            currentDriverState = normalizedDriverState(stateSnapshot, currentDriverId);
            currentCanTakeOrders = currentBaseEligible && currentDriverState.status === 'available';
            renderWorkStatus(driver, account, currentDriverState);
            syncHeartbeat();
            syncOrderWatches(user, currentDriverId, driver, currentCanTakeOrders);
            void repairMissingBusyState();
            void ensureDriverAvailable();
        },
        (error) => {
            console.warn('Рабочий статус не загрузился:', error.code || error.message);
            currentDriverState = { ...OFFLINE_DRIVER_STATE, driverId: currentDriverId, exists: false };
            currentCanTakeOrders = false;
            renderWorkStatus(driver, account, currentDriverState);
            syncOrderWatches(user, currentDriverId, driver, false);
            showOrdersMessage(
                error.code === 'permission-denied'
                    ? 'Онлайн-заказы ещё не включены в правилах Firebase. Обновите правила и опубликуйте их.'
                    : 'Не удалось загрузить рабочий статус. Проверьте интернет.'
            );
        }
    );
}

function watchDriverProfile(user) {
    stopProfileWatches();
    currentUser = user;
    setHidden(elements.pending, true);
    setHidden(elements.profile, true);
    showMessage('');

    unsubscribeAccount = onSnapshot(doc(db, 'driverAccounts', user.uid), (accountSnapshot) => {
        if (unsubscribeDriver) unsubscribeDriver();
        if (unsubscribeDriverState) unsubscribeDriverState();
        unsubscribeDriver = null;
        unsubscribeDriverState = null;
        stopHeartbeat();
        stopOrderWatches();
        stopDriverChatWatch(true);
        setHidden(elements.profile, true);
        showMessage('');

        if (!accountSnapshot.exists() || !accountSnapshot.data().driverId) {
            currentDriver = null;
            void requestAlerts.setContext(null, false);
            currentDriverId = '';
            updateMobilePrimaryAction();
            setHidden(elements.pending, false);
            return;
        }

        const account = accountSnapshot.data();
        void requestAlerts.setContext(null, false);
        setHidden(elements.pending, true);
        unsubscribeDriver = onSnapshot(doc(db, 'drivers', String(account.driverId)), (driverSnapshot) => {
            if (!driverSnapshot.exists()) {
                stopOrderWatches();
                setHidden(elements.profile, true);
                setHidden(elements.pending, false);
                currentDriver = null;
                void requestAlerts.setContext(null, false);
                currentDriverId = '';
                updateMobilePrimaryAction();
                showMessage('Карточка водителя не найдена. Сообщите об этом диспетчеру.');
                return;
            }

            const driver = driverSnapshot.data();
            elements.profileName.textContent = `ID ${driver.driverNumber ?? account.driverId} · ${driver.name || 'Водитель'}`;
            elements.profileCar.textContent = [driver.passengerEnabled !== false ? `${carDescription(driver)} · ${driverCategorySummary(driver)}` : '', driver.cargoProfile ? `Грузоперевозки: ${driver.cargoProfile.car || 'заполнит диспетчер'} · ${driver.cargoProfile.plate || ''} · ${driver.cargoProfile.status === 'active' ? 'доступны' : 'приостановлены'}` : ''].filter(Boolean).join(' / ');
            elements.profileBalance.textContent = `${Number(driver.balance) > 0 ? 'Долг' : 'На счёте'}: ${formatMoney(Math.abs(Number(driver.balance)))}`;
            setHidden(elements.pending, true);
            setHidden(elements.profile, false);
            showMessage('');
            currentAccount = account;
            currentDriver = driver;
            void carpoolWork?.setContext(user, driver);
            currentDriverId = String(account.driverId);
            currentBaseEligible = canAccessOrders(driver, account);
            void requestAlerts.setContext(user, orderAlertsEnabled && canReceivePassengerRequests());
            updateMobilePrimaryAction();
            if (new URLSearchParams(window.location.search).has('carpool')) { cabinet?.open('carpool'); const id = new URLSearchParams(window.location.search).get('request'); if (id) carpoolWork?.openRequests?.(id); window.history.replaceState(null, '', window.location.pathname); }
            void loadDriverPushSettings();
            watchBalanceHistory(currentDriverId);
            watchDriverChat(user, currentDriverId);
            renderWorkStatus(driver, account);
            void loadOrdersLink(currentBaseEligible);
            watchDriverState(user, account, driver);
        }, showProfileLoadError);
    }, showProfileLoadError);
}

async function login() {
    if (authActionInProgress) return;
    showMessage('');
    setAuthButtonBusy(true);
    try {
        await signInWithPopup(auth, googleProvider);
    } catch (error) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(error.code)) {
            await signInWithRedirect(auth, googleProvider);
            return;
        }
        if (error.code !== 'auth/popup-closed-by-user' && error.code !== 'auth/cancelled-popup-request') {
            console.error('Ошибка входа:', error);
            showMessage('Войти не получилось. Проверьте интернет и повторите попытку.');
        }
    } finally {
        setAuthButtonBusy(false);
    }
}

async function copyUid() {
    const uid = elements.userUid?.textContent?.trim();
    if (!uid) return;
    try {
        await navigator.clipboard.writeText(uid);
        const icon = elements.copyUid.querySelector('i');
        icon.className = 'fas fa-check';
        setTimeout(() => { icon.className = 'fas fa-copy'; }, 1500);
    } catch {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(elements.userUid);
        selection.removeAllRanges();
        selection.addRange(range);
    }
}

elements.loginButton?.addEventListener('click', login);
elements.logoutButton?.addEventListener('click', () => void logoutDriver());
elements.copyUid?.addEventListener('click', copyUid);
elements.balanceHistoryToggle?.addEventListener('click', toggleBalanceHistory);
elements.balanceHistoryMore?.addEventListener('click', () => void loadMoreBalanceHistory());
elements.dispatcherChatToggle?.addEventListener('click', toggleDispatcherChat);
elements.dispatcherChatForm?.addEventListener('submit', (event) => void sendDriverChatMessage(event));
elements.mobileShare?.addEventListener('click', () => void shareTaxiUspehWorkLink());
elements.mobilePrimaryAction?.addEventListener('click', () => {
    if (elements.mobilePrimaryAction?.dataset.driverMobileAction === 'chat') openDispatcherChatFromMobile();
});
elements.alertsToggle?.addEventListener('click', () => void toggleOrderAlerts());
elements.alertsTest?.addEventListener('click', () => void testOrderAlerts());
elements.alertsRetry?.addEventListener('click', () => void retryDriverPushSubscription());
elements.alertsPushTest?.addEventListener('click', () => void testDriverPush());
elements.newOrderAlertClose?.addEventListener('click', hideNewOrderAlert);
elements.newOrderAlertView?.addEventListener('click', () => {
    const orderId = currentAlertOrderId, requestId = currentAlertRequestId;
    hideNewOrderAlert();
    if (requestId) openPassengerRequest(requestId);
    else scrollToOrder(orderId);
});

window.addEventListener('focus', () => { updateOrderAlertsControls(); updateVisibleOrderTimes(); refreshDriverOrderWatchesAfterReconnect(); void requestAlerts.setContext(currentUser, orderAlertsEnabled && canReceivePassengerRequests()); });
window.addEventListener('online', () => { refreshDriverOrderWatchesAfterReconnect(); void requestAlerts.setContext(currentUser, orderAlertsEnabled && canReceivePassengerRequests()); });
// Refresh text only: no database reads, list rebuilds or changes to order timestamps.
setInterval(() => updateVisibleOrderTimes(), 60000);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
        updateVisibleOrderTimes();
        updateOrderAlertsControls();
        refreshDriverOrderWatchesAfterReconnect();
        void touchDriverHeartbeat();
    }
});
if (orderAlertsEnabled) {
    document.addEventListener('pointerdown', () => void prepareOrderSound(), { once: true });
}
updateOrderAlertsControls();
updateMobilePrimaryAction();

getRedirectResult(auth).catch((error) => {
    console.error('Ошибка возврата из Google:', error);
    showMessage('Google не завершил вход. Попробуйте ещё раз.');
});

onAuthStateChanged(auth, (user) => {
    currentUser = user;
    stopProfileWatches();
    setHidden(elements.loading, true);
    setHidden(elements.signedOut, Boolean(user));
    setHidden(elements.signedIn, !user);
    showMessage('');

    if (!user) return;

    elements.userName.textContent = user.displayName || 'Водитель';
    elements.userEmail.textContent = user.email || '';
    elements.userUid.textContent = user.uid;
    const sendUid = document.getElementById('driver-send-uid');
    if (sendUid) sendUid.href = `https://wa.me/77770649648?text=${encodeURIComponent(`Здравствуйте! Подключите мою карточку водителя. Код: ${user.uid}`)}`;

    if (user.photoURL) {
        elements.userPhoto.src = user.photoURL;
        setHidden(elements.userPhoto, false);
        setHidden(elements.userPlaceholder, true);
    } else {
        setHidden(elements.userPhoto, true);
        setHidden(elements.userPlaceholder, false);
    }

    watchDriverProfile(user);
});
