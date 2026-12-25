import { carpoolAvailability } from './carpool-availability.js?v=85';
import { taxiSearchPauseRetryDelay } from './taxi-search-retry.js?v=1';
import { inspectPendingSubmissionRecord, hasUnresolvedPendingSubmission, createPendingSubmissionRecord } from './pending-submission.js?v=1';
import { describeSubmissionFailure, submissionFailureLabel, submissionFailureMessage } from './order-submission-diagnostics.js?v=1';
import { initCarpoolClient } from './carpool-ui.js?v=85';
import { createCarpoolApi } from './carpool-api.js?v=85';
import { assistanceDetails } from './assistance-booking.js?v=78';
import { initialCargoFare, cargoAmount, isMeteredCargo, cargoFareDescription } from './cargo-fare.js?v=77';
import { soberFareForPrice } from './sober-fare.js?v=74';
import { addressWithCity } from './booking-core.js?v=91';
import { priceSettings, offerFields, priceDescription, increaseOrderPrice, priceLabel } from './customer-pricing.js?v=79';
import { createPriceControl } from './customer-price-control.js?v=78';
import { orderCategorySummary } from './vehicle-categories.js?v=78';
import { selectAuctionOffer, currentAuctionOffer, validAuctionPrice } from './auction-core.js?v=79';
import { cargoServiceDetails, auctionServiceDetails } from './order-service-schema.js?v=1';
import { auth, db, ensureFirebaseUser } from './firebase-config.js';
import {
    getDocFromServer,
    collection,
    doc,
    onSnapshot,
    query, where, runTransaction,
    serverTimestamp,
    updateDoc,
    writeBatch
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const ONLINE_ORDERS_ENABLED = true;
const ACTIVE_ORDER_STORAGE_KEY = 'taxi_uspeh_active_online_order_v1';
const CUSTOMER_NAME_STORAGE_KEY = 'taxi_uspeh_customer_name_v1';
const CUSTOMER_PHONE_STORAGE_KEY = 'taxi_uspeh_customer_phone_v1';
const ACTIVE_STATUSES = new Set(['searching', 'bidding', 'search_paused', 'accepted', 'en_route', 'arrived', 'in_trip']);
const TAXI_SEARCH_WINDOW_MS = 5 * 60 * 1000;
const CANCELLATION_REQUEST_STATUSES = new Set(['accepted', 'en_route', 'arrived']);
const CANCELLATION_REASONS = new Set(['plans_changed', 'no_longer_needed', 'called_other_taxi', 'other']);

const elements = {
    form: document.getElementById('taxiForm'),
    onlineButton: document.getElementById('taxi-online-order-button'),
    whatsappButton: document.getElementById('taxi-whatsapp-order-button'),
    customerName: document.getElementById('taxiCustomerName'),
    customerPhone: document.getElementById('taxiCustomerPhone'),
    status: document.getElementById('taxiStatus'),
    panel: document.getElementById('taxi-online-order-panel'),
    orderNumber: document.getElementById('taxi-online-order-number'),
    orderStatus: document.getElementById('taxi-online-order-status'),
    panelMessage: document.getElementById('taxi-online-order-message'),
    orderRoute: document.getElementById('taxi-online-order-route'),
    orderPrice: document.getElementById('taxi-online-order-price'),
    driverBlock: document.getElementById('taxi-online-driver'),
    driverName: document.getElementById('taxi-online-driver-name'),
    driverCar: document.getElementById('taxi-online-driver-car'),
    driverCall: document.getElementById('taxi-online-driver-call'),
    cancelButton: document.getElementById('taxi-online-cancel-button'),
    cancelReason: document.getElementById('taxi-online-cancel-reason'),
    cancellationNotice: document.getElementById('taxi-online-cancellation-notice'),
    newOrderButton: document.getElementById('taxi-online-new-order-button'),
    dispatcherCall: document.getElementById('taxi-online-dispatcher-call'),
    deliveryForm: document.getElementById('deliveryForm'),
    deliveryOnlineButton: document.getElementById('delivery-online-order-button'),
    deliveryWhatsappButton: document.getElementById('delivery-whatsapp-order-button'),
    deliveryCustomerName: document.getElementById('deliveryCustomerName'),
    deliveryCustomerPhone: document.getElementById('deliveryCustomerPhone'),
    deliveryStatus: document.getElementById('deliveryStatus'),
    deliveryPanel: document.getElementById('delivery-online-order-panel'),
    deliveryOrderNumber: document.getElementById('delivery-online-order-number'),
    deliveryOrderStatus: document.getElementById('delivery-online-order-status'),
    deliveryPanelMessage: document.getElementById('delivery-online-order-message'),
    deliveryOrderRoute: document.getElementById('delivery-online-order-route'),
    deliveryOrderPrice: document.getElementById('delivery-online-order-price'),
    deliveryDriverBlock: document.getElementById('delivery-online-driver'),
    deliveryDriverName: document.getElementById('delivery-online-driver-name'),
    deliveryDriverCar: document.getElementById('delivery-online-driver-car'),
    deliveryDriverCall: document.getElementById('delivery-online-driver-call'),
    deliveryCancelButton: document.getElementById('delivery-online-cancel-button'),
    deliveryCancelReason: document.getElementById('delivery-online-cancel-reason'),
    deliveryCancellationNotice: document.getElementById('delivery-online-cancellation-notice'),
    deliveryNewOrderButton: document.getElementById('delivery-online-new-order-button'),
    deliveryDispatcherCall: document.getElementById('delivery-online-dispatcher-call')
};

let activeOrderId = '';
let activeOrder = null;
let unsubscribeOrder = null;
let actionInProgress = false;
let clientOrderSoundContext = null;
let clientOrderWatchInitialLoaded = false;
let lastObservedOrderStatus = '';
let activeOrderView = 'taxi';
let taxiSearchTimer = null;
let taxiSearchTimerOrderId = '';
let taxiSearchPausePendingOrderId = '';
let taxiSearchPauseRetryTimer = null;
let taxiSearchPauseRetryOrderId = '';
let taxiSearchPauseRetryAttempts = 0;

function trackTaxiEvent(eventName, params = {}) {
    if (typeof window.gtag === 'function') {
        window.gtag('event', eventName, params);
    }
}

let taxiOrderStarted = false;

function trackTaxiOrderStart(event) {
    if (!event.isTrusted || taxiOrderStarted) return;
    if (!event.target?.matches?.('input, select, textarea')) return;

    taxiOrderStarted = true;
    trackTaxiEvent('taxi_order_start', { service_type: 'taxi' });
}


function normalizedOrderService(serviceType) {
    return ['delivery', 'auction', 'soberDriver', 'cargo', 'assistance'].includes(serviceType) ? serviceType : 'taxi';
}

function orderView(serviceType = activeOrderView) {
    if (['auction', 'soberDriver', 'cargo', 'assistance'].includes(serviceType)) {
        const el = suffix => document.getElementById(`${serviceType}-${suffix}`);
        return {
            serviceType, form: document.getElementById(`${serviceType}Form`),
            onlineButton: el('online-order-button'), customerName: document.getElementById(`${serviceType}CustomerName`),
            customerPhone: document.getElementById(`${serviceType}CustomerPhone`), status: document.getElementById(`${serviceType}Status`),
            panel: el('online-order-panel'), orderNumber: el('online-order-number'), orderStatus: el('online-order-status'),
            panelMessage: el('online-order-message'), orderRoute: el('online-order-route'), orderPrice: el('online-order-price'),
            driverBlock: el('online-driver'), driverName: el('online-driver-name'), driverCar: el('online-driver-car'),
            driverCall: el('online-driver-call'), cancelButton: el('online-cancel-button'), cancelReason: el('online-cancel-reason'),
            cancellationNotice: el('online-cancellation-notice'), newOrderButton: el('online-new-order-button'), dispatcherCall: el('online-dispatcher-call')
        };
    }

    if (normalizedOrderService(serviceType) === 'delivery') {
        return {
            serviceType: 'delivery',
            form: elements.deliveryForm,
            onlineButton: elements.deliveryOnlineButton,
            customerName: elements.deliveryCustomerName,
            customerPhone: elements.deliveryCustomerPhone,
            status: elements.deliveryStatus,
            panel: elements.deliveryPanel,
            orderNumber: elements.deliveryOrderNumber,
            orderStatus: elements.deliveryOrderStatus,
            panelMessage: elements.deliveryPanelMessage,
            orderRoute: elements.deliveryOrderRoute,
            orderPrice: elements.deliveryOrderPrice,
            driverBlock: elements.deliveryDriverBlock,
            driverName: elements.deliveryDriverName,
            driverCar: elements.deliveryDriverCar,
            driverCall: elements.deliveryDriverCall,
            cancelButton: elements.deliveryCancelButton,
            cancelReason: elements.deliveryCancelReason,
            cancellationNotice: elements.deliveryCancellationNotice,
            newOrderButton: elements.deliveryNewOrderButton,
            dispatcherCall: elements.deliveryDispatcherCall
        };
    }
    return {
        serviceType: 'taxi',
        form: elements.form,
        onlineButton: elements.onlineButton,
        customerName: elements.customerName,
        customerPhone: elements.customerPhone,
        status: elements.status,
        panel: elements.panel,
        orderNumber: elements.orderNumber,
        orderStatus: elements.orderStatus,
        panelMessage: elements.panelMessage,
        orderRoute: elements.orderRoute,
        orderPrice: elements.orderPrice,
        driverBlock: elements.driverBlock,
        driverName: elements.driverName,
        driverCar: elements.driverCar,
        driverCall: elements.driverCall,
        cancelButton: elements.cancelButton,
        cancelReason: elements.cancelReason,
        cancellationNotice: elements.cancellationNotice,
        newOrderButton: elements.newOrderButton,
        dispatcherCall: elements.dispatcherCall
    };
}

function setHidden(element, hidden) {
    if (element) element.classList.toggle('hidden', hidden);
}

function getClientOrderSoundContext() {
    if (clientOrderSoundContext) return clientOrderSoundContext;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    clientOrderSoundContext = new AudioContextClass();
    return clientOrderSoundContext;
}

async function prepareClientOrderSound() {
    const context = getClientOrderSoundContext();
    if (context?.state === 'suspended') await context.resume();
    return context;
}

async function playClientOrderStatusSound(status) {
    const tones = status === 'arrived'
        ? [[0, 784], [0.2, 988], [0.4, 1175]]
        : [[0, 659], [0.18, 784]];
    try {
        const context = await prepareClientOrderSound();
        if (!context || context.state !== 'running') return;
        const startAt = context.currentTime;
        for (const [offset, frequency] of tones) {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.type = 'sine';
            oscillator.frequency.value = frequency;
            gain.gain.setValueAtTime(0.0001, startAt + offset);
            gain.gain.exponentialRampToValueAtTime(0.13, startAt + offset + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, startAt + offset + 0.15);
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start(startAt + offset);
            oscillator.stop(startAt + offset + 0.16);
        }
    } catch (error) {
        console.warn('Звук статуса заказа недоступен:', error.message);
    }
}

function signalClientOrderStatusChange(previousStatus, order) {
    const nextStatus = order?.status || '';
    if (previousStatus === nextStatus || !['accepted', 'arrived'].includes(nextStatus)) return;
    void playClientOrderStatusSound(nextStatus);
}

function setStatus(message, success = false, serviceType = activeOrderView) {
    const view = orderView(serviceType);
    const panelVisible = view.panel && !view.panel.classList.contains('hidden');
    const target = panelVisible ? view.panelMessage : view.status;
    const other = panelVisible ? view.status : view.panelMessage;
    if (other) {
        other.textContent = '';
        other.classList.add('hidden');
    }
    if (!target) return;
    target.textContent = message;
    target.classList.toggle('hidden', !message);
    target.classList.toggle('active', Boolean(message));
    target.classList.remove(
        'bg-red-100', 'border-red-400', 'text-red-700',
        'bg-green-100', 'border-green-400', 'text-green-700'
    );
    if (message) {
        target.classList.add(
            success ? 'bg-green-100' : 'bg-red-100',
            success ? 'border-green-400' : 'border-red-400',
            success ? 'text-green-700' : 'text-red-700'
        );
    }
}

function setActionBusy(busy, serviceType = activeOrderView) {
    actionInProgress = busy;
    const view = orderView(serviceType);
    if (view.onlineButton) {
        view.onlineButton.disabled = busy;
        const label = view.onlineButton.querySelector('[data-online-label], [data-delivery-online-label]');
        if (label) label.textContent = busy ? 'Отправляем…' : serviceType === 'auction' ? 'Найти водителя' : 'Заказать онлайн';
    }
    if (view.cancelButton) view.cancelButton.disabled = busy;
    if (view.cancelReason) view.cancelReason.disabled = busy;
    if (!busy) window.dispatchEvent(new Event('taxi-order-submission-finished'));
}

function normalizePhone(value) {
    return String(value || '').trim().replace(/\s+/g, ' ');
}

function validPhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15;
}

function telHref(value) {
    const normalized = String(value || '').replace(/[^\d+]/g, '');
    return normalized ? `tel:${normalized}` : '#';
}

function combineAddress(baseId, houseId, aptId) {
    const base = document.getElementById(baseId)?.value.trim() || '';
    const house = document.getElementById(houseId)?.value.trim() || '';
    const apt = document.getElementById(aptId)?.value.trim() || '';
    let result = base;
    if (house) result += `, д. ${house}`;
    if (apt) result += `, подъезд ${apt}`;
    return result;
}

function collectStops() {
    return Array.from(document.querySelectorAll('#additionalStops .additional-stop-item'))
        .map((stop) => {
            const address = stop.querySelector('[data-taxi-stop-address], input')?.value.trim() || '';
            const city = stop.querySelector('[data-taxi-stop-city]')?.value || 'Белоусовка';
            return address ? `${address} (${city})` : '';
        })
        .filter(Boolean)
        .slice(0, 5);
}

function createOrderNumber() {
    const now = new Date();
    const date = [
        String(now.getFullYear()).slice(-2),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0')
    ].join('');
    const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `TU-${date}-${suffix}`;
}

function readStoredValue(key) {
    try {
        return localStorage.getItem(key) || '';
    } catch {
        return '';
    }
}

function storeValue(key, value) {
    try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
    } catch {
        // Блокировка localStorage не должна мешать оформлению заказа.
    }
}

async function ensureSignedIn() {
    return ensureFirebaseUser();
}

function statusPresentation(order) {
    const status = typeof order === 'string' ? order : order.status;
    if (order?.cancellationRequestStatus === 'pending') {
        return ['Запрос отмены отправлен диспетчеру', 'bg-amber-100 text-amber-900 border-amber-300'];
    }
    if (status === 'cancelled' && order?.cancellationDecision === 'false_call_fee') {
        return ['Заказ отменён · компенсация 500 ₸', 'bg-red-100 text-red-900 border-red-300'];
    }
    if (status === 'searching' && order?.requeuedAt) {
        return ['Подбираем другого водителя', 'bg-amber-100 text-amber-900 border-amber-300'];
    }
    if (isMeteredCargo(order) && status === 'in_trip') return [order.cargoConfirmedAt ? 'Стоимость подтверждена' : order.cargoFinishedAt ? 'Диспетчер проверяет пробег' : 'Грузовая работа началась', 'bg-indigo-100 text-indigo-900 border-indigo-300'];
    if (order?.serviceType === 'assistance' && status === 'completed') return ['Помощь выполнена', 'bg-green-100 text-green-900 border-green-300'];
    const statuses = {
        bidding: ['Ждём предложения водителей', 'bg-amber-100 text-amber-900 border-amber-300'],
        searching: ['Ищем свободного водителя', 'bg-amber-100 text-amber-900 border-amber-300'],
        search_paused: ['Поиск приостановлен', 'bg-amber-100 text-amber-900 border-amber-300'],
        accepted: ['Водитель выехал', 'bg-blue-100 text-blue-900 border-blue-300'],
        en_route: ['Водитель едет к вам', 'bg-blue-100 text-blue-900 border-blue-300'],
        arrived: ['Водитель подъехал', 'bg-green-100 text-green-900 border-green-300'],
        in_trip: ['Поездка началась', 'bg-indigo-100 text-indigo-900 border-indigo-300'],
        completed: ['Поездка завершена', 'bg-green-100 text-green-900 border-green-300'],
        cancelled: ['Заказ отменён', 'bg-red-100 text-red-900 border-red-300']
    };
    return statuses[status] || ['Статус обновляется', 'bg-gray-100 text-gray-900 border-gray-300'];
}


function clearTaxiSearchTimer() {
    if (taxiSearchTimer) clearInterval(taxiSearchTimer);
    if (taxiSearchPauseRetryTimer) clearTimeout(taxiSearchPauseRetryTimer);
    taxiSearchTimer = null;
    taxiSearchTimerOrderId = '';
    taxiSearchPauseRetryTimer = null;
    taxiSearchPauseRetryOrderId = '';
    taxiSearchPauseRetryAttempts = 0;
}

function scheduleTaxiSearchPauseRetry(orderId, error) {
    const delay = taxiSearchPauseRetryDelay(error, taxiSearchPauseRetryAttempts);
    if (delay === null
        || activeOrderId !== orderId
        || activeOrder?.status !== 'searching'
        || taxiSearchPauseRetryOrderId === orderId) return;
    taxiSearchPauseRetryAttempts++;
    taxiSearchPauseRetryOrderId = orderId;
    taxiSearchPauseRetryTimer = setTimeout(() => {
        taxiSearchPauseRetryTimer = null;
        taxiSearchPauseRetryOrderId = '';
        if (activeOrderId === orderId && activeOrder?.status === 'searching') {
            void pauseTaxiSearch(orderId);
        }
    }, delay);
}

function timestampMillis(value) {
    if (typeof value?.toMillis === 'function') return value.toMillis();
    if (value instanceof Date) return value.getTime();
    return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function formatSearchCountdown(milliseconds) {
    const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

async function pauseTaxiSearch(orderId) {
    if (!orderId || taxiSearchPausePendingOrderId === orderId) return;
    taxiSearchPausePendingOrderId = orderId;
    try {
        await runTransaction(db, async transaction => {
            const ref = doc(db, 'orders', orderId);
            const snapshot = await transaction.get(ref);
            if (!snapshot.exists()) return;
            const order = snapshot.data();
            if (order.clientUid !== auth.currentUser?.uid
                || order.serviceType !== 'taxi'
                || order.status !== 'searching'
                || order.assignedDriverUid) return;
            transaction.update(ref, { status: 'search_paused', updatedAt: serverTimestamp() });
        });
    } catch (error) {
        console.warn('Не удалось приостановить поиск такси:', error.code || error.message);
        scheduleTaxiSearchPauseRetry(orderId, error);
        if (activeOrderId === orderId) {
            setStatus(
                taxiSearchPauseRetryOrderId === orderId
                    ? 'Пробуем завершить поиск после восстановления соединения.'
                    : 'Не удалось приостановить поиск. Проверьте подключение к интернету и обновите экран.',
                false,
                'taxi'
            );
        }
    } finally {
        if (taxiSearchPausePendingOrderId === orderId) taxiSearchPausePendingOrderId = '';
    }
}

async function continueTaxiSearch(button) {
    if (!activeOrderId || !activeOrder || actionInProgress) return;
    button.disabled = true;
    try {
        const user = await ensureSignedIn();
        let resumed = false;
        await runTransaction(db, async transaction => {
            const ref = doc(db, 'orders', activeOrderId);
            const snapshot = await transaction.get(ref);
            if (!snapshot.exists()) throw new Error('Заказ не найден.');
            const order = snapshot.data();
            if (order.clientUid !== user.uid || order.serviceType !== 'taxi'
                || order.status !== 'search_paused' || order.assignedDriverUid) return;
            transaction.update(ref, {
                status: 'searching',
                searchPeriodStartedAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
            resumed = true;
        });
        if (!resumed) throw new Error('Статус заказа уже изменился. Обновите экран.');
    } catch (error) {
        console.warn('Не удалось продолжить поиск такси:', error.code || error.message);
        button.disabled = false;
        setStatus(error.message || 'Не удалось продолжить поиск. Проверьте подключение.', false, 'taxi');
    }
}

function renderTaxiSearchState(order, view) {
    if (!view.orderStatus) return;
    if (order.status === 'search_paused') {
        clearTaxiSearchTimer();
        view.orderStatus.replaceChildren();
        const title = document.createElement('p');
        title.className = 'text-center font-extrabold';
        title.textContent = 'Продолжить поиск?';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mt-3 w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-extrabold text-white hover:bg-blue-700 disabled:opacity-60';
        button.textContent = 'Продолжить поиск';
        button.addEventListener('click', () => void continueTaxiSearch(button));
        view.orderStatus.append(title, button);
        return;
    }

    if (taxiSearchPausePendingOrderId === activeOrderId) return;
    if (taxiSearchTimerOrderId === activeOrderId
        && view.orderStatus.querySelector('[data-taxi-search-state]')) return;

    clearTaxiSearchTimer();
    const state = document.createElement('div');
    state.dataset.taxiSearchState = 'true';
    const title = document.createElement('p');
    title.className = 'text-center text-xs font-extrabold leading-tight';
    title.textContent = 'Ищем водителя';
    const timer = document.createElement('p');
    timer.className = 'mt-0.5 text-center text-lg font-black tabular-nums leading-tight';
    timer.setAttribute('aria-label', 'Оставшееся время поиска');
    const hint = document.createElement('p');
    hint.className = 'mt-0.5 text-center text-[11px] font-medium leading-tight';
    hint.textContent = 'Осталось времени на поиск';
    state.append(title, timer, hint);
    view.orderStatus.replaceChildren(state);
    taxiSearchTimerOrderId = activeOrderId;

    const startedAt = timestampMillis(order.searchPeriodStartedAt || order.createdAt) || Date.now();
    const orderId = activeOrderId;
    const tick = () => {
        const remaining = Math.max(0, TAXI_SEARCH_WINDOW_MS - (Date.now() - startedAt));
        timer.textContent = formatSearchCountdown(remaining);
        if (remaining <= 0) {
            if (taxiSearchTimer) clearInterval(taxiSearchTimer);
            taxiSearchTimer = null;
            void pauseTaxiSearch(orderId);
        }
    };
    tick();
    if (timestampMillis(order.searchPeriodStartedAt || order.createdAt) === 0
        || Date.now() - startedAt < TAXI_SEARCH_WINDOW_MS) {
        taxiSearchTimer = setInterval(tick, 1000);
    }
}

function showOrderPanel(order) {
    activeOrderView = normalizedOrderService(order.serviceType);
    const view = orderView(activeOrderView);
    view.panel?.querySelectorAll('[data-pending-submission-action]').forEach(button => button.remove());
    setHidden(view.dispatcherCall, true);
    const [statusText, statusClasses] = statusPresentation(order);
    if (view.orderNumber) view.orderNumber.textContent = order.orderNumber || activeOrderId;
    const deliveryItems = order.serviceType === 'delivery' ? String(order.serviceDetails?.items || '').trim() : '';
    if (view.orderRoute) {
        view.orderRoute.textContent = [
            orderCategorySummary(order),
            order.serviceType === 'assistance' ? `${order.fromAddress || '—'} · ${order.serviceDetails?.assistanceType || 'Помощь на дороге'}` : `${order.fromAddress || '—'} → ${order.toAddress || '—'}`,
            deliveryItems ? `Что доставить: ${deliveryItems}` : ''
        ].filter(Boolean).join(' · ');
    }
    if (view.orderPrice) view.orderPrice.textContent = order.priceText || 'Цена уточняется';
    updatePriceControls(order, view);
    if (order.serviceType === 'cargo' && view.orderPrice) {
        let summary = view.panel.querySelector('[data-cargo-summary]');
        if (!summary) { summary = document.createElement('p'); summary.dataset.cargoSummary = ''; summary.className = 'customer-price-summary'; view.orderPrice.after(summary); }
        summary.textContent = cargoFareDescription(order);
    }
    if (view.orderStatus) {
        view.orderStatus.className = `rounded-xl border p-3 text-sm font-extrabold ${statusClasses}`;
        if (order.serviceType === 'taxi' && ['searching', 'search_paused'].includes(order.status)) {
            renderTaxiSearchState(order, view);
        } else {
            clearTaxiSearchTimer();
            view.orderStatus.textContent = statusText;
        }
    }

    const hasDriver = Boolean(order.assignedDriverUid && order.driverName);
    setHidden(view.driverBlock, !hasDriver);
    if (hasDriver) {
        if (view.driverName) view.driverName.textContent = order.driverName || 'Водитель';
        if (view.driverCar) view.driverCar.textContent = (order.serviceType === 'soberDriver' ? `Ваш автомобиль: ${order.serviceDetails?.carModel || 'уточняется'} · ${order.serviceDetails?.transmission === 'manual' ? 'МКПП' : 'АКПП'}` : ([order.driverCar, order.driverColor].filter(Boolean).join(', ') || 'Автомобиль уточняется')) + (order.serviceType === 'auction' && order.arrivalMinutes ? ` · Подача: ${order.arrivalMinutes} мин` : '');
        if (view.driverCall) view.driverCall.href = telHref(order.driverPhone);
        setHidden(view.driverCall, !order.driverPhone);
    }

    const pendingCancellation = order.cancellationRequestStatus === 'pending';
    const canRequestCancellation = CANCELLATION_REQUEST_STATUSES.has(order.status) && !pendingCancellation;
    const canCancelImmediately = ['searching', 'bidding', 'search_paused'].includes(order.status);
    setHidden(view.cancelButton, !canCancelImmediately && !canRequestCancellation);
    if (view.cancelButton) {
        view.cancelButton.textContent = canRequestCancellation ? 'Запросить отмену' : 'Отменить заказ';
    }
    setHidden(view.cancelReason, !canRequestCancellation);
    if (view.cancellationNotice) {
        let notice = '';
        if (pendingCancellation) {
            notice = 'Водитель уже назначен. Диспетчер рассматривает запрос на отмену. Не оформляйте новый заказ, пока не получите решение.';
        } else if (order.cancellationDecision === 'false_call_fee') {
            notice = 'Диспетчер отметил компенсацию за ложный вызов: 500 ₸. Для уточнения позвоните диспетчеру.';
        } else if (order.cancellationDecision === 'free') {
            notice = 'Диспетчер подтвердил отмену без компенсации.';
        }
        view.cancellationNotice.textContent = notice;
        setHidden(view.cancellationNotice, !notice);
    }
    setHidden(view.newOrderButton, ACTIVE_STATUSES.has(order.status));
    setHidden(view.form, true);
    setHidden(view.panel, false);
}

function clearOrderWatch() {
    clearTaxiSearchTimer();
    stopOffersWatch();
    if (unsubscribeOrder) unsubscribeOrder();
    unsubscribeOrder = null;
}

function startOrderWatch(orderId) {
    clearOrderWatch();
    activeOrderId = orderId;
    clientOrderWatchInitialLoaded = false;
    lastObservedOrderStatus = '';
    storeValue(ACTIVE_ORDER_STORAGE_KEY, orderId);

    unsubscribeOrder = onSnapshot(doc(db, 'orders', orderId), (snapshot) => {
        if (!snapshot.exists()) {
            resetToForm();
            setStatus('Заказ не найден. Можно оформить новый заказ.');
            return;
        }
        const nextOrder = snapshot.data();
        const previousStatus = lastObservedOrderStatus;
        activeOrder = nextOrder;
        showOrderPanel(activeOrder);
        syncOffersWatch();
        if (clientOrderWatchInitialLoaded) signalClientOrderStatusChange(previousStatus, activeOrder);
        lastObservedOrderStatus = activeOrder.status || '';
        clientOrderWatchInitialLoaded = true;
    }, (error) => {
        console.warn('Не удалось обновить статус заказа:', error.code || error.message);
        setStatus('Не удалось обновить статус. Проверьте интернет или позвоните диспетчеру.');
    });
}

function resetToForm() {
    const view = orderView(activeOrderView);
    clearOrderWatch();
    activeOrderId = '';
    activeOrder = null;
    clientOrderWatchInitialLoaded = false;
    lastObservedOrderStatus = '';
    storeValue(ACTIVE_ORDER_STORAGE_KEY, '');
    setHidden(view.panel, true);
    setHidden(view.form, false);
    setStatus('', false, activeOrderView);
}

async function createOnlineOrder() {
    if (window.bookingScreen?.isPreview()) return;
    if (!ONLINE_ORDERS_ENABLED || actionInProgress) return;
    if (resumeExistingOrder()) return;
    activeOrderView = 'taxi';
    setStatus('', false, 'taxi');

    const rawFromAddress = combineAddress('taxiFrom', 'taxiHouse', 'taxiApt');
    const rawToAddress = document.getElementById('taxiTo')?.value.trim() || '';
    const customerName = elements.customerName?.value.trim() || '';
    const customerPhone = normalizePhone(elements.customerPhone?.value);
    const passengerPhone = normalizePhone(document.getElementById('passengerPhone')?.value);

    if (!rawFromAddress || !rawToAddress) {
        setStatus('Заполните адрес отправления и адрес назначения.', false, 'taxi');
        elements.form?.reportValidity();
        return;
    }
    if (!validPhone(customerPhone)) {
        setStatus('Для онлайн-заказа укажите корректный номер телефона.', false, 'taxi');
        elements.customerPhone?.focus();
        return;
    }
    if (passengerPhone && !validPhone(passengerPhone)) {
        setStatus('Проверьте номер телефона пассажира.', false, 'taxi');
        document.getElementById('passengerPhone')?.focus();
        return;
    }

    const vehicleRequest = window.bookingScreen?.vehicleRequest() || { vehicleCategory: 'sedan', passengerCount: 1 };
    const selection = window.getCustomerPriceSelection?.('taxi');
    const quotedFare = selection?.calculatedPrice === null ? null : window.getTaxiFareForOrder?.();
    const offered = selection?.amount ?? window.getCustomerPriceOffer?.('taxi') ?? null;
    const route = window.bookingScreen?.orderRoute?.('taxi');
    const stops = route ? route.stops.map(point => addressWithCity(point)) : collectStops();
    const scheduledFor = document.getElementById('taxiDateTime')?.value || '';
    const wishes = document.getElementById('taxiWishes')?.value.trim() || '';
    let pricing;
    try { pricing = customerOrderPricing('taxi', quotedFare?.priceMax ?? null, offered, quotedFare?.calculationType || 'tariff'); }
    catch (e) { setStatus(e.message, false, 'taxi'); return; }
    if (!pricing && (!quotedFare || !Number.isFinite(quotedFare.priceMax) || quotedFare.priceMax <= 0)) {
        setStatus('Дождитесь расчёта стоимости или предложите свою цену.', false, 'taxi'); return;
    }
    const priceText = pricing?.priceText || quotedFare.priceText;
    if (!Number.isInteger(vehicleRequest.passengerCount) || vehicleRequest.passengerCount < 1 || vehicleRequest.passengerCount > 8) {
        setStatus('Укажите от 1 до 8 пассажиров.', false, 'taxi'); return;
    }
    const categoryFields = vehicleRequest.vehicleCategory === 'sedan' ? {}
        : { ...vehicleRequest, basePriceMin: quotedFare?.basePriceMin ?? 0, basePriceMax: quotedFare?.basePriceMax ?? 0 };

    // Вызывается прямо из нажатия «Заказать онлайн»: браузер разрешает звук
    // для последующих смен статуса без дополнительной кнопки для клиента.
    void prepareClientOrderSound();
    setActionBusy(true, 'taxi');
    try {
        const fromCity = route ? route.from.city : document.getElementById('taxiFromCitySelect')?.value || 'Белоусовка';
        const toCity = route ? route.to.city : document.getElementById('taxiCitySelect')?.value || 'Белоусовка';
        const fromAddress = fromCity ? `${rawFromAddress} (${fromCity})` : rawFromAddress;
        const toAddress = toCity ? `${rawToAddress} (${toCity})` : rawToAddress;
        const user = await ensureSignedIn();
        const orderRef = customerOrderReference(user);
        const contactRef = doc(db, 'orderContacts', orderRef.id);
        const direction = toCity === 'Белоусовка' ? '' : toCity;
        const batch = customerOrderBatch(orderRef, user);

        batch.set(orderRef, {
            orderNumber: createOrderNumber(),
            serviceType: 'taxi',
            ...categoryFields,
            source: 'online',
            clientUid: user.uid,
            fromAddress,
            toAddress,
            stops,
            ...coordinateFields(route),
            wishes,
            scheduledFor,
            direction,
            priceText,
            // Для диапазона «800–1000 ₸» расчётной суммой является 1000 ₸.
            priceAmount: pricing?.priceAmount ?? quotedFare.priceMax,
            ...(pricing || {}),
            ...(pricing ? { priceUpdatedAt: serverTimestamp(), routeDistanceMeters: quotedFare?.distanceMeters ?? null } : {}),
            status: 'searching',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
        batch.set(contactRef, {
            clientUid: user.uid,
            customerName: customerName || 'Клиент',
            customerPhone,
            passengerPhone,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });

        await batch.commit();
        trackTaxiEvent('taxi_order_success', { service_type: 'taxi' });
        storeValue(CUSTOMER_NAME_STORAGE_KEY, customerName);
        storeValue(CUSTOMER_PHONE_STORAGE_KEY, customerPhone);
        if (typeof window.saveOrderToFullHistory === 'function') {
            window.saveOrderToFullHistory(fromAddress, toAddress, priceText, 'taxi', orderRef.id);
        }
        startOrderWatch(orderRef.id);
    } catch (error) {
        console.error('Онлайн-заказ не создан:', error);
        const message = error.code === 'permission-denied'
            ? 'Не удалось сохранить заказ. Повторите отправку или свяжитесь с диспетчером.'
            : 'Не удалось отправить заказ. Проверьте интернет и повторите отправку.';
        setStatus(message, false, 'taxi');
        const pending = pendingSubmission(); if (pending?.writes) showPendingSubmission(pending);
    } finally {
        setActionBusy(false, 'taxi');
    }
}

function customerOrderPricing(service, calculated, offered, type) {
    if (!window.customerPricingReady) return null;
    if (calculated === null && offered === null) return null;
    return offerFields(calculated, offered, service, window.customerPriceSettings, type);
}
const PENDING_SUBMISSION_KEY = 'taxi_uspeh_pending_submission_v67';
function pendingSubmission() { try { return JSON.parse(readStoredValue(PENDING_SUBMISSION_KEY) || 'null'); } catch { return null; } }
function customerOrderReference(user) {
    const pending = pendingSubmission();
    if (hasUnresolvedPendingSubmission(pending)) {
        throw new Error('Сначала проверьте предыдущую неподтверждённую заявку: повторите отправку или удалите её.');
    }
    if (!window.customerPricingReady) return doc(collection(db, 'orders'));
    const id = pending?.uid === user.uid && pending.id ? pending.id : `${user.uid}_${crypto.randomUUID()}`;
    storeValue(PENDING_SUBMISSION_KEY, JSON.stringify({ id, uid: user.uid }));
    return doc(db, 'orders', id);
}
function customerOrderBatch(orderRef, user) {
    if (!window.customerPricingReady) return writeBatch(db);
    const writes = [];
    return { set(ref, data) { const { createdAt, updatedAt, priceUpdatedAt, ...body } = data; writes.push({ contact: ref.path?.startsWith('orderContacts/'), body }); },
      async commit() {
        const record = createPendingSubmissionRecord({
            current: pendingSubmission(),
            id: orderRef.id,
            uid: user.uid,
            writes
        });
        storeValue(PENDING_SUBMISSION_KEY, JSON.stringify(record));
        await commitPendingSubmission(record);
      } };
}
async function inspectPendingSubmission(record) {
    const user = await ensureSignedIn();
    return inspectPendingSubmissionRecord(record, user.uid, async id =>
        getDocFromServer(doc(db, 'orders', id))
    );
}

function clearPendingSubmission(record) {
    const current = pendingSubmission();
    if (!current || current.id !== record.id || current.uid !== record.uid) return false;
    storeValue(PENDING_SUBMISSION_KEY, '');
    return true;
}

function restorePendingOrder(record) {
    clearPendingSubmission(record);
    storeValue(ACTIVE_ORDER_STORAGE_KEY, record.id);
    startOrderWatch(record.id);
}

function showPendingSubmission(record) {
    const data = record.writes?.find(entry => !entry.contact)?.body;
    if (!data) return;
    activeOrderView = normalizedOrderService(data.serviceType);
    const view = orderView(activeOrderView);
    setHidden(view.form, true);
    setHidden(view.panel, false);
    setHidden(view.driverBlock, true);
    if (view.orderNumber) view.orderNumber.textContent = data.orderNumber || record.id;
    if (view.orderStatus) view.orderStatus.textContent = 'Отправка не подтверждена';
    if (view.orderRoute) view.orderRoute.textContent = `${data.fromAddress || '—'} → ${data.toAddress || '—'}`;
    if (view.orderPrice) view.orderPrice.textContent = data.priceText || 'Цена уточняется';
    setHidden(view.cancelButton, true);
    setHidden(view.newOrderButton, true);
    // Это локальный черновик, а не подтверждённый заказ: оставляем доступ к диспетчеру.
    setHidden(view.dispatcherCall, false);

    view.panel.querySelectorAll('[data-pending-submission-action]').forEach(button => button.remove());

    const makeButton = (action, label) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.pendingSubmissionAction = action;
        button.className = 'customer-price-confirm';
        button.textContent = label;
        view.panel.append(button);
        return button;
    };
    if (record.lastFailure) {
        const diagnostic = document.createElement('p');
        diagnostic.className = 'text-sm text-red-700';
        diagnostic.dataset.pendingSubmissionDiagnostic = 'true';
        diagnostic.textContent = submissionFailureLabel(record.lastFailure);
        view.panel.append(diagnostic);
    }

    const checkButton = makeButton('check', 'Проверить статус заказа');
    const retryButton = makeButton('retry', 'Повторить отправку');
    const removeButton = makeButton('remove', 'Удалить неподтверждённую заявку');

    const showError = (error, stage = 'status-check') => {
        const failure = persistPendingSubmissionFailure(record, error, stage);
        console.warn('Не удалось выполнить действие с неподтверждённой заявкой:', {
            code: failure.code,
            stage: failure.stage
        });
        setStatus(`${submissionFailureMessage(failure)} Код: ${failure.code}. Заявка сохранена на этом устройстве.`, false, activeOrderView);
        const diagnostic = view.panel.querySelector('[data-pending-submission-diagnostic]');
        if (diagnostic) diagnostic.textContent = submissionFailureLabel(failure);
        else {
            const note = document.createElement('p');
            note.className = 'text-sm text-red-700';
            note.dataset.pendingSubmissionDiagnostic = 'true';
            note.textContent = submissionFailureLabel(failure);
            view.panel.insertBefore(note, checkButton);
        }
    };
    const checkServer = async () => {
        const result = await inspectPendingSubmission(record);
        if (result.status === 'exists') {
            restorePendingOrder(record);
            return 'exists';
        }
        if (result.status === 'missing') return 'missing';
        throw new Error('Не удалось определить состояние заказа.');
    };

    checkButton.onclick = async () => {
        for (const button of [checkButton, retryButton, removeButton]) button.disabled = true;
        try {
            const status = await checkServer();
            if (status === 'missing') {
                setStatus('В Firebase этого заказа нет. Можно повторить отправку или удалить сохранённую заявку.', false, activeOrderView);
            }
        } catch (error) {
            showError(error);
        } finally {
            if (pendingSubmission()?.id === record.id) {
                for (const button of [checkButton, retryButton, removeButton]) button.disabled = false;
            }
        }
    };

    retryButton.onclick = async () => {
        for (const button of [checkButton, retryButton, removeButton]) button.disabled = true;
        let stage = 'status-check';
        try {
            const status = await checkServer();
            if (status === 'missing') {
                stage = 'firestore-transaction';
                await commitPendingSubmission(record);
                startOrderWatch(record.id);
            }
        } catch (error) {
            showError(error, stage);
        } finally {
            if (pendingSubmission()?.id === record.id) {
                for (const button of [checkButton, retryButton, removeButton]) button.disabled = false;
            }
        }
    };

    removeButton.onclick = async () => {
        for (const button of [checkButton, retryButton, removeButton]) button.disabled = true;
        try {
            const status = await checkServer();
            if (status === 'missing') {
                if (window.confirm('Заказ не найден на сервере. Удалить сохранённую неподтверждённую заявку на этом устройстве?')) {
                    clearPendingSubmission(record);
                    resetToForm();
                    setStatus('Неподтверждённая заявка удалена. Теперь можно оформить новый заказ.', true, activeOrderView);
                }
            }
        } catch (error) {
            showError(error);
        } finally {
            if (pendingSubmission()?.id === record.id) {
                for (const button of [checkButton, retryButton, removeButton]) button.disabled = false;
            }
        }
    };
}
function persistPendingSubmissionFailure(record, error, stage = 'firestore-transaction') {
    const current = pendingSubmission();
    const failure = describeSubmissionFailure(error, stage);
    if (current?.id === record.id && current?.uid === record.uid) {
        storeValue(PENDING_SUBMISSION_KEY, JSON.stringify({ ...current, lastFailure: failure }));
    }
    return failure;
}

async function commitPendingSubmission(record) {
    if (auth.currentUser?.uid !== record.uid) throw new Error('Войдите в аккаунт, с которого отправляли заказ.');
    try {
        await runTransaction(db, async transaction => {
            const orderRef = doc(db, 'orders', record.id);
            const existing = await transaction.get(orderRef);
            if (existing.exists()) {
                if (existing.data().clientUid !== record.uid) throw new Error('Заказ принадлежит другому клиенту.');
                return;
            }
            for (const entry of record.writes) transaction.set(entry.contact ? doc(db, 'orderContacts', record.id) : orderRef,
              { ...entry.body, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...(entry.body.pricingType ? { priceUpdatedAt: serverTimestamp() } : {}) });
        });
    } catch (error) {
        persistPendingSubmissionFailure(record, error, 'firestore-transaction');
        throw error;
    }
    storeValue(ACTIVE_ORDER_STORAGE_KEY, record.id);
    storeValue(PENDING_SUBMISSION_KEY, '');
}
const priceControls = new Map();
function updatePriceControls(order, view) {
    if (!['taxi', 'delivery', 'soberDriver', 'assistance'].includes(order.serviceType) || !view.orderPrice) return;
    let entry = priceControls.get(order.serviceType);
    if (!entry) {
        const summary = document.createElement('p'); summary.className = 'customer-price-summary';
        const host = document.createElement('div'); view.orderPrice.after(summary, host);
        let operation = null;
        const control = createPriceControl({ host, id: `${order.serviceType}-raise`, onConfirm: async amount => {
            if (!operation || operation.amount !== amount || operation.orderId !== activeOrderId) operation = { amount, orderId: activeOrderId, operationId: crypto.randomUUID() };
            const uid = auth.currentUser?.uid;
            if (!uid) throw Object.assign(new Error('Войдите в аккаунт клиента, чтобы повысить цену.'), { code: 'unauthenticated' });
            await increaseOrderPrice(db, { doc, runTransaction, serverTimestamp }, { ...operation, uid });
            operation = null;
        } });
        entry = { summary, control }; priceControls.set(order.serviceType, entry);
    }
    entry.summary.textContent = priceDescription(order);
    entry.control.update({ visible: window.customerPricingReady && window.customerPriceSettings.enabled && order.status === 'searching' && !order.assignedDriverUid,
      service: order.serviceType, current: order.priceAmount, calculated: order.calculatedPrice ?? null,
      config: window.customerPriceSettings || priceSettings(), key: activeOrderId });
}
function coordinateFields(route) {
    return window.bookingCoordinatesReady && route?.coordinates.some(Boolean) ? { routeCoordinates: route.coordinates } : {};
}
async function loadBookingCoordinates() {
    try {
        await getDocFromServer(doc(db, 'settings', 'bookingCoordinates'));
        window.bookingCoordinatesReady = true;
    } catch { window.bookingCoordinatesReady = false; }
}
void loadBookingCoordinates();
window.addEventListener('online', () => { void loadBookingCoordinates(); });
async function loadCustomerPricing() {
    try {
        const snapshot = await getDocFromServer(doc(db, 'settings', 'customerPricing'));
        window.customerPriceSettings = priceSettings(snapshot.exists() ? snapshot.data() : {});
        window.customerPricingReady = true;
        window.dispatchEvent(new Event('customer-pricing-ready'));
        if (activeOrder) showOrderPanel(activeOrder);
    } catch (e) { console.warn('Настройки предложения цены недоступны:', e.code || e.message); }
}
void loadCustomerPricing();
window.addEventListener('online', () => { void loadCustomerPricing(); });

function containsRestrictedDeliveryItems(value) {
    return /(алкогол|пиво|вино|водк|сигар|табак|никотин|вейп)/i.test(String(value || ''));
}

async function createOnlineSoberOrder() {
    if (window.bookingScreen?.isPreview() || !ONLINE_ORDERS_ENABLED || actionInProgress || resumeExistingOrder()) return;
    activeOrderView = 'soberDriver';
    const view = orderView('soberDriver'); setStatus('');
    if (!window.soberBookingReady || !window.customerPricingReady) { setStatus('Онлайн-заказ услуги ещё подключается. Позвоните диспетчеру.'); return; }
    const fromAddress = combineAddress('soberDriverFrom', 'soberDriverHouse', 'soberDriverApt');
    const toAddress = document.getElementById('soberDriverTo').value.trim();
    const carModel = document.getElementById('soberDriverCarModel').value.trim();
    const transmission = document.getElementById('soberDriverTransmission').value;
    const customerPhone = normalizePhone(view.customerPhone.value), customerName = view.customerName.value.trim();
    if (!fromAddress || !toAddress) { setStatus('Укажите, где находится автомобиль и куда его перегнать.'); return; }
    if (!carModel || !['manual', 'automatic'].includes(transmission)) { setStatus('Укажите марку автомобиля и коробку передач.'); view.form.reportValidity(); return; }
    if (!validPhone(customerPhone)) { setStatus('Укажите корректный номер телефона.'); view.customerPhone.focus(); return; }
    if (fromAddress.length > 240 || toAddress.length > 240 || carModel.length > 120 || customerName.length > 80) { setStatus('Сократите адрес, имя или марку автомобиля.'); return; }
    const selection = window.getCustomerPriceSelection?.('soberDriver');
    const quote = selection?.calculatedPrice === null ? null : window.getSoberFareForOrder?.();
    const offered = selection?.amount ?? window.getCustomerPriceOffer?.('soberDriver') ?? null;
    const route = window.bookingScreen?.orderRoute?.('soberDriver');
    const wishes = window.bookingScreen?.soberData?.()?.wishes || '';
    let pricing;
    try { pricing = customerOrderPricing('soberDriver', quote?.priceAmount ?? null, offered, 'sober_route'); }
    catch (error) { setStatus(error.message); return; }
    if (!pricing) { setStatus('Дождитесь расчёта или предложите свою цену от 3 800 ₸.'); return; }
    const soberFare = soberFareForPrice(window.getSoberExpenses?.(), pricing.priceAmount);
    void prepareClientOrderSound(); setActionBusy(true, 'soberDriver');
    try {
        const user = await ensureSignedIn(), orderRef = customerOrderReference(user);
        const batch = customerOrderBatch(orderRef, user);
        batch.set(orderRef, {
            orderNumber: createOrderNumber(), serviceType: 'soberDriver', source: 'online', clientUid: user.uid,
            fromAddress, toAddress, stops: route?.stops.map(point => addressWithCity(point)) || [], ...coordinateFields(route),
            wishes, scheduledFor: '', direction: route?.to.city || '', serviceDetails: { carModel, transmission },
            ...pricing, soberFare, routeDistanceMeters: quote?.distanceMeters ?? null,
            priceUpdatedAt: serverTimestamp(), status: 'searching', createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        batch.set(doc(db, 'orderContacts', orderRef.id), {
            clientUid: user.uid, customerName: customerName || 'Клиент', customerPhone, passengerPhone: '',
            createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        await batch.commit();
        storeValue(CUSTOMER_NAME_STORAGE_KEY, customerName); storeValue(CUSTOMER_PHONE_STORAGE_KEY, customerPhone);
        window.saveOrderToFullHistory?.(fromAddress, toAddress, pricing.priceText, 'soberDriver', orderRef.id);
        startOrderWatch(orderRef.id);
    } catch (error) {
        console.error('Заказ трезвого водителя не создан:', error);
        setStatus('Не удалось отправить заказ. Проверьте интернет и повторите отправку.', false, 'soberDriver');
        const pending = pendingSubmission(); if (pending?.writes) showPendingSubmission(pending);
    } finally { setActionBusy(false, 'soberDriver'); }
}
async function loadSoberBooking() {
    try {
        const snapshot = await getDocFromServer(doc(db, 'settings', 'soberDriverBooking'));
        window.soberBookingReady = snapshot.exists() && snapshot.data().schemaVersion === 1;
    } catch { window.soberBookingReady = false; }
    window.dispatchEvent(new Event('sober-booking-ready'));
}

async function createOnlineCargoOrder() {
    if (window.bookingScreen?.isPreview() || !ONLINE_ORDERS_ENABLED || actionInProgress || resumeExistingOrder()) return;
    activeOrderView = 'cargo';
    const view = orderView('cargo'); setStatus('');
    if (!window.cargoBookingReady) { setStatus('Онлайн-заказ грузоперевозок ещё подключается. Позвоните диспетчеру.'); return; }
    const fromAddress = combineAddress('cargoFrom', 'cargoHouse', 'cargoApt');
    const toAddress = document.getElementById('cargoTo').value.trim();
    const description = document.getElementById('cargoDescription').value.trim();
    const scheduledFor = document.getElementById('cargoDateTime').value;
    const customerPhone = normalizePhone(view.customerPhone.value), customerName = view.customerName.value.trim();
    if (!fromAddress || !toAddress || !description) { setStatus('Укажите адрес погрузки, выгрузки и описание груза.'); view.form.reportValidity(); return; }
    if (!validPhone(customerPhone)) { setStatus('Укажите корректный номер телефона.'); view.customerPhone.focus(); return; }
    if (fromAddress.length > 240 || toAddress.length > 240 || description.length > 700 || customerName.length > 80) { setStatus('Сократите адрес, описание груза или имя.'); return; }
    const route = window.bookingScreen?.orderRoute?.('cargo');
    let cargoFare;
    try { cargoFare = initialCargoFare(Number(document.getElementById('cargoMovers').value)); }
    catch (error) { setStatus(error.message); return; }
    const priceAmount = cargoAmount(cargoFare), priceText = `Предварительно: ${priceAmount} ₸`;
    void prepareClientOrderSound(); setActionBusy(true, 'cargo');
    try {
        const user = await ensureSignedIn(), orderRef = customerOrderReference(user);
        const batch = customerOrderBatch(orderRef, user);
        batch.set(orderRef, {
            orderNumber: createOrderNumber(), serviceType: 'cargo', source: 'online', clientUid: user.uid,
            fromAddress, toAddress, stops: route?.stops.map(point => addressWithCity(point)) || [], ...coordinateFields(route),
            wishes: route?.wishes || '', scheduledFor, direction: route?.to.city || '', serviceDetails: cargoServiceDetails({ description, movers: Number(document.getElementById('cargoMovers').value) || 0, cargoFare }),
            cargoFare, priceAmount, priceText, status: 'searching', createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        batch.set(doc(db, 'orderContacts', orderRef.id), {
            clientUid: user.uid, customerName: customerName || 'Клиент', customerPhone, passengerPhone: '',
            createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        await batch.commit();
        storeValue(CUSTOMER_NAME_STORAGE_KEY, customerName); storeValue(CUSTOMER_PHONE_STORAGE_KEY, customerPhone);
        window.saveOrderToFullHistory?.(fromAddress, toAddress, priceText, 'cargo', orderRef.id);
        startOrderWatch(orderRef.id);
    } catch (error) {
        console.error('Грузовой заказ не создан:', error);
        setStatus('Не удалось отправить заказ. Проверьте интернет и повторите отправку.', false, 'cargo');
        const pending = pendingSubmission(); if (pending?.writes) showPendingSubmission(pending);
    } finally { setActionBusy(false, 'cargo'); }
}
async function loadCargoBooking() {
    try {
        const snapshot = await getDocFromServer(doc(db, 'settings', 'cargoBooking'));
        window.cargoBookingReady = snapshot.exists() && snapshot.data().schemaVersion === 1;
    } catch { window.cargoBookingReady = false; }
    window.dispatchEvent(new Event('cargo-booking-ready'));
}

async function createOnlineAssistanceOrder() {
    if (window.bookingScreen?.isPreview() || !ONLINE_ORDERS_ENABLED || actionInProgress || resumeExistingOrder()) return;
    activeOrderView = 'assistance';
    const view = orderView('assistance'); setStatus('');
    if (!window.assistanceBookingReady || !window.customerPricingReady || !window.customerPriceSettings?.enabled) {
        setStatus('Онлайн-заказ помощи пока недоступен. Позвоните диспетчеру.'); return;
    }
    const fromAddress = combineAddress('assistanceAddress', 'assistanceHouse', 'assistanceApt');
    const customerPhone = normalizePhone(view.customerPhone.value), customerName = view.customerName.value.trim();
    if (!fromAddress) { setStatus('Укажите, где нужна помощь: адрес или точку на карте.'); return; }
    if (!validPhone(customerPhone)) { setStatus('Укажите корректный номер телефона.'); view.customerPhone.focus(); return; }
    if (fromAddress.length > 240 || customerName.length > 80) { setStatus('Сократите адрес или имя. Ориентир можно написать в деталях.'); return; }
    const route = window.bookingScreen?.orderRoute?.('assistance');
    const offered = window.getCustomerPriceSelection?.('assistance')?.amount ?? window.getCustomerPriceOffer?.('assistance') ?? null;
    let serviceDetails, pricing;
    try {
        serviceDetails = assistanceDetails({ assistanceType: document.getElementById('assistanceType').value,
            carModel: document.getElementById('carModel').value, licencePlate: document.getElementById('licencePlate').value,
            task: document.getElementById('assistanceTask').value });
        pricing = customerOrderPricing('assistance', null, offered, 'unavailable');
    } catch (error) { setStatus(error.message); return; }
    if (!pricing) { setStatus('Предложите цену помощи от 1 500 ₸.'); return; }
    void prepareClientOrderSound(); setActionBusy(true, 'assistance');
    try {
        const user = await ensureSignedIn(), orderRef = customerOrderReference(user), batch = customerOrderBatch(orderRef, user);
        batch.set(orderRef, {
            orderNumber: createOrderNumber(), serviceType: 'assistance', source: 'online', clientUid: user.uid,
            fromAddress, toAddress: `Помощь: ${serviceDetails.assistanceType}`, stops: [],
            ...coordinateFields({ coordinates: [route?.coordinates?.[0] || null, null] }),
            wishes: route?.wishes || '', scheduledFor: '', direction: route?.from.city || '', serviceDetails,
            ...pricing, priceUpdatedAt: serverTimestamp(), status: 'searching', createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        batch.set(doc(db, 'orderContacts', orderRef.id), {
            clientUid: user.uid, customerName: customerName || 'Клиент', customerPhone, passengerPhone: '',
            createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        await batch.commit();
        storeValue(CUSTOMER_NAME_STORAGE_KEY, customerName); storeValue(CUSTOMER_PHONE_STORAGE_KEY, customerPhone);
        window.saveOrderToFullHistory?.(fromAddress, `Помощь: ${serviceDetails.assistanceType}`, pricing.priceText, 'assistance', orderRef.id);
        startOrderWatch(orderRef.id);
    } catch (error) {
        console.error('Заявка на помощь не создана:', error);
        setStatus('Не удалось отправить заявку. Проверьте интернет и повторите отправку.', false, 'assistance');
        const pending = pendingSubmission(); if (pending?.writes) showPendingSubmission(pending);
    } finally { setActionBusy(false, 'assistance'); }
}
async function loadAssistanceBooking() {
    try {
        const snapshot = await getDocFromServer(doc(db, 'settings', 'assistanceBooking'));
        window.assistanceBookingReady = snapshot.exists() && snapshot.data().schemaVersion === 1;
    } catch { window.assistanceBookingReady = false; }
    window.dispatchEvent(new Event('assistance-booking-ready'));
}

async function createOnlineDeliveryOrder() {
    if (window.bookingScreen?.isPreview()) return;
    if (!ONLINE_ORDERS_ENABLED || actionInProgress) return;
    if (resumeExistingOrder()) return;
    activeOrderView = 'delivery';
    setStatus('', false, 'delivery');

    const items = document.getElementById('deliveryItems')?.value.trim() || '';
    const store = document.getElementById('deliveryStore')?.value.trim() || '';
    const rawDeliveryAddress = combineAddress('deliveryAddress', 'deliveryHouse', 'deliveryApt');
    const bookingDelivery = window.bookingScreen?.deliveryData();
    const customerName = elements.deliveryCustomerName?.value.trim() || '';
    const customerPhone = normalizePhone(elements.deliveryCustomerPhone?.value);

    if (!items || !rawDeliveryAddress) {
        setStatus('Заполните список товаров и адрес доставки.', false, 'delivery');
        elements.deliveryForm?.reportValidity();
        return;
    }
    if (containsRestrictedDeliveryItems(items)) {
        setStatus('Онлайн-заказ доступен только для товаров без возрастных ограничений.', false, 'delivery');
        return;
    }
    if (!validPhone(customerPhone)) {
        setStatus('Для онлайн-заказа укажите корректный номер телефона.', false, 'delivery');
        elements.deliveryCustomerPhone?.focus();
        return;
    }

    // Capture the displayed quote before authentication/network work can refresh the model.
    const selection = window.getCustomerPriceSelection?.('delivery');
    const quote = selection?.calculatedPrice === null ? null : window.getDeliveryFareForOrder?.();
    const offered = selection?.amount ?? window.getCustomerPriceOffer?.('delivery') ?? null;
    const route = window.bookingScreen?.orderRoute?.('delivery');
    let pricing;
    try { pricing = customerOrderPricing('delivery', quote?.priceAmount ?? null, offered, quote?.local ? 'delivery_local' : 'delivery_distance'); }
    catch (e) { setStatus(e.message, false, 'delivery'); return; }
    if (!pricing && (!quote || !Number.isSafeInteger(quote.priceAmount) || quote.priceAmount <= 0)) {
        setStatus('Дождитесь расчёта стоимости доставки или предложите свою цену.', false, 'delivery');
        return;
    }
    const { priceText, priceAmount } = pricing || quote;

    void prepareClientOrderSound();
    setActionBusy(true, 'delivery');
    try {
        const deliveryCity = route ? route.to.city : document.getElementById('deliveryCitySelect')?.value || 'Белоусовка';
        const toAddress = deliveryCity ? `${rawDeliveryAddress} (${deliveryCity})` : rawDeliveryAddress;
        const fromAddress = store ? `Магазин: ${store}` : 'Доставка';
        const user = await ensureSignedIn();
        const orderRef = customerOrderReference(user);
        const contactRef = doc(db, 'orderContacts', orderRef.id);
        const batch = customerOrderBatch(orderRef, user);

        batch.set(orderRef, {
            orderNumber: createOrderNumber(),
            serviceType: 'delivery',
            source: 'online',
            clientUid: user.uid,
            fromAddress,
            toAddress,
            stops: bookingDelivery?.stops || [],
            ...coordinateFields(route),
            wishes: bookingDelivery?.wishes || '',
            scheduledFor: '',
            direction: deliveryCity === 'Белоусовка' ? '' : deliveryCity,
            priceText,
            priceAmount,
            ...(pricing || {}),
            ...(pricing ? { priceUpdatedAt: serverTimestamp(), routeDistanceMeters: quote?.distanceMeters ?? null } : {}),
            serviceDetails: { store, items },
            status: 'searching',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
        batch.set(contactRef, {
            clientUid: user.uid,
            customerName: customerName || 'Клиент',
            customerPhone,
            passengerPhone: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });

        await batch.commit();
        storeValue(CUSTOMER_NAME_STORAGE_KEY, customerName);
        storeValue(CUSTOMER_PHONE_STORAGE_KEY, customerPhone);
        if (typeof window.saveOrderToFullHistory === 'function') {
            window.saveOrderToFullHistory(fromAddress, toAddress, priceText, 'delivery', orderRef.id);
        }
        startOrderWatch(orderRef.id);
    } catch (error) {
        console.error('Онлайн-доставка не создана:', error);
        const message = error.code === 'permission-denied'
            ? 'Не удалось сохранить доставку. Повторите отправку или свяжитесь с диспетчером.'
            : 'Не удалось отправить доставку. Проверьте интернет и повторите отправку.';
        setStatus(message, false, 'delivery');
        const pending = pendingSubmission(); if (pending?.writes) showPendingSubmission(pending);
    } finally {
        setActionBusy(false, 'delivery');
    }
}

async function cancelOnlineOrder() {
    if (!activeOrderId || !activeOrder || actionInProgress) return;
    const view = orderView(activeOrderView);
    const status = activeOrder.status;
    if (status === 'searching' || status === 'bidding' || status === 'search_paused') {
        if (!window.confirm('Отменить заказ? Водитель ещё не назначен.')) return;
    } else if (CANCELLATION_REQUEST_STATUSES.has(status)) {
        const reason = view.cancelReason?.value || '';
        if (!CANCELLATION_REASONS.has(reason)) {
            setStatus('Выберите причину отмены.', false, activeOrderView);
            return;
        }
        if (!window.confirm('Водитель уже назначен. При ложном вызове диспетчер может отметить компенсацию 500 ₸. Отправить запрос на отмену?')) return;
        setActionBusy(true, activeOrderView);
        try {
            await updateDoc(doc(db, 'orders', activeOrderId), {
                cancellationRequestStatus: 'pending',
                cancellationReason: reason,
                cancellationRequestedBy: 'client',
                cancellationRequestedAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
            setStatus('Запрос на отмену отправлен диспетчеру.', true, activeOrderView);
        } catch (error) {
            console.warn('Запрос на отмену не отправлен:', error.code || error.message);
            setStatus('Не удалось отправить запрос. Позвоните диспетчеру.', false, activeOrderView);
        } finally {
            setActionBusy(false, activeOrderView);
        }
        return;
    } else {
        setStatus('Этот заказ уже нельзя отменить через сайт. Позвоните диспетчеру.', false, activeOrderView);
        return;
    }
    setActionBusy(true, activeOrderView);
    try {
        await updateDoc(doc(db, 'orders', activeOrderId), {
            status: 'cancelled',
            cancelledBy: 'client',
            cancelledAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    } catch (error) {
        console.warn('Заказ не отменён:', error.code || error.message);
        setStatus('Не удалось отменить заказ. Позвоните диспетчеру.', false, activeOrderView);
    } finally {
        setActionBusy(false, activeOrderView);
    }
}

function restoreSavedContact() {
    for (const view of [orderView('taxi'), orderView('delivery'), orderView('auction'), orderView('soberDriver'), orderView('cargo'), orderView('assistance')]) {
        if (view.customerName && !view.customerName.value) {
            view.customerName.value = readStoredValue(CUSTOMER_NAME_STORAGE_KEY);
        }
        if (view.customerPhone && !view.customerPhone.value) {
            view.customerPhone.value = readStoredValue(CUSTOMER_PHONE_STORAGE_KEY);
        }
    }
}

async function restoreActiveOrder() {
    const pending = pendingSubmission();
    if (pending?.writes) {
        try {
            const result = await inspectPendingSubmission(pending);
            if (result.status === 'exists') {
                restorePendingOrder(pending);
                return;
            }
            showPendingSubmission(pending);
            setStatus('Заказ пока не найден в Firebase. Проверьте статус, повторите отправку или удалите неподтверждённую заявку.', false, normalizedOrderService(pending.writes.find(entry => !entry.contact)?.body?.serviceType));
            return;
        } catch (e) {
            showPendingSubmission(pending);
            setStatus('Не удалось проверить отправку. Номер заявки сохранён. Проверьте интернет или свяжитесь с диспетчером.', false, normalizedOrderService(pending.writes.find(entry => !entry.contact)?.body?.serviceType));
            return;
        }
    }
    const savedOrderId = readStoredValue(ACTIVE_ORDER_STORAGE_KEY);
    if (!savedOrderId) return;
    try {
        await ensureSignedIn();
        startOrderWatch(savedOrderId);
    } catch (error) {
        console.warn('Не удалось восстановить заказ:', error.code || error.message);
    }
}


let unsubscribeOffers = null;
let watchedOffersOrderId = '';
let auctionOffers = [];
let offersTimer = null;
function resumeExistingOrder() {
    if (!activeOrder || !ACTIVE_STATUSES.has(activeOrder.status)) return false;
    showOrderPanel(activeOrder);
    window.openModal?.(`${normalizedOrderService(activeOrder.serviceType)}Modal`);
    return true;
}
function stopOffersWatch() {
    unsubscribeOffers?.(); unsubscribeOffers = null;
    clearInterval(offersTimer); offersTimer = null;
    watchedOffersOrderId = ''; auctionOffers = [];
}
function syncOffersWatch() {
    const container = document.getElementById('auction-offers');
    const bidding = activeOrder?.serviceType === 'auction' && activeOrder.status === 'bidding';
    setHidden(container, !bidding);
    if (!bidding) { stopOffersWatch(); return; }
    if (watchedOffersOrderId !== activeOrderId) {
        stopOffersWatch(); watchedOffersOrderId = activeOrderId;
        container.textContent = 'Загружаем предложения…';
        unsubscribeOffers = onSnapshot(query(collection(db, 'auctionOffers'), where('orderId', '==', activeOrderId)), snapshot => {
            auctionOffers = snapshot.docs.map(item => ({ id: item.id, ...item.data() })); renderAuctionOffers();
        }, () => { container.textContent = 'Не удалось загрузить предложения. Проверьте интернет и обновите страницу.'; });
        offersTimer = setInterval(renderAuctionOffers, 5000);
    }
    renderAuctionOffers();
}
function renderAuctionOffers() {
    const container = document.getElementById('auction-offers');
    if (!container || activeOrder?.status !== 'bidding') return;
    container.replaceChildren();
    const offers = auctionOffers.filter(offer => currentAuctionOffer(offer, activeOrder))
        .sort((a, b) => a.priceAmount - b.priceAmount || a.arrivalMinutes - b.arrivalMinutes);
    const intro = document.createElement('p'); intro.className = 'text-sm font-bold';
    intro.textContent = offers.length ? 'Выберите водителя. Цена зафиксируется после выбора.' : 'Пока предложений нет. Свободные водители видят ваш маршрут и цену. Можно подождать или отменить заказ.';
    container.append(intro);
    for (const offer of offers) {
        const card = document.createElement('article'); card.className = 'auction-offer';
        const name = document.createElement('strong'); name.textContent = offer.driverName;
        const car = document.createElement('p'); car.textContent = [offer.driverCar, offer.driverColor].filter(Boolean).join(', ');
        const arrival = document.createElement('p'); arrival.textContent = `Подача: ${offer.arrivalMinutes} мин · предложение ещё ${Math.max(1, Math.ceil((offer.expiresAt.toMillis() - Date.now()) / 1000))} сек`;
        const button = document.createElement('button'); button.type = 'button'; button.className = 'auction-primary';
        button.textContent = `Выбрать за ${offer.priceAmount.toLocaleString('ru-RU')} ₸`; button.disabled = actionInProgress;
        button.addEventListener('click', () => chooseAuctionOffer(offer));
        card.append(name, car, arrival, button); container.append(card);
    }
}
async function chooseAuctionOffer(offer) {
    if (actionInProgress || !auth.currentUser) return;
    setActionBusy(true, 'auction'); renderAuctionOffers();
    setStatus('', false, 'auction');
    try {
        await selectAuctionOffer(db, { doc, runTransaction, serverTimestamp }, activeOrderId, offer, auth.currentUser.uid);
    } catch (error) {
        setStatus(error.code === 'permission-denied'
            ? 'Водитель уже занят или предложение недоступно. Выберите другое. Если это повторяется со всеми водителями, позвоните диспетчеру.'
            : error.message || 'Не удалось выбрать водителя. Проверьте интернет.', false, 'auction');
    } finally { setActionBusy(false, 'auction'); renderAuctionOffers(); }
}
async function createOnlineAuctionOrder() {
    if (window.bookingScreen?.isPreview() || actionInProgress || resumeExistingOrder()) return;
    activeOrderView = 'auction'; const view = orderView('auction'); setStatus('', false, 'auction');
    const fromAddress = combineAddress('auctionFrom', 'auctionHouse', 'auctionApt');
    const toAddress = document.getElementById('auctionTo').value.trim();
    const proposedPrice = Number(document.getElementById('auctionPrice').value);
    const customerPhone = normalizePhone(view.customerPhone.value);
    const customerName = view.customerName.value.trim();
    if (!fromAddress || !toAddress) { setStatus('Укажите адрес отправления и назначения.', false, 'auction'); return; }
    if (!validAuctionPrice(proposedPrice)) { setStatus('Укажите целую сумму от 500 до 1 000 000 ₸.', false, 'auction'); document.getElementById('auctionPrice').focus(); return; }
    if (!validPhone(customerPhone)) { setStatus('Укажите корректный номер телефона.', false, 'auction'); view.customerPhone.focus(); return; }
    if (customerName.length > 80 || fromAddress.length > 240 || toAddress.length > 240) { setStatus('Сократите имя или адрес.', false, 'auction'); return; }
    void prepareClientOrderSound(); setActionBusy(true, 'auction');
    try {
        const user = await ensureSignedIn();
        const orderRef = customerOrderReference(user);
        const route = window.bookingScreen?.orderRoute?.('auction');
        const auctionData = window.bookingScreen?.auctionData();
        const batch = customerOrderBatch(orderRef, user);
        batch.set(orderRef, {
            orderNumber: createOrderNumber(), serviceType: 'auction', source: 'online', clientUid: user.uid,
            fromAddress, toAddress, stops: auctionData?.stops || [], ...coordinateFields(route),
            wishes: auctionData?.wishes || '', scheduledFor: '', direction: '',
            proposedPrice, priceAmount: proposedPrice, priceText: priceLabel(proposedPrice),
            serviceDetails: auctionServiceDetails(proposedPrice), auctionRound: 1,
            status: 'bidding', createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        batch.set(doc(db, 'orderContacts', orderRef.id), {
            clientUid: user.uid, customerName: customerName || 'Клиент', customerPhone, passengerPhone: '',
            createdAt: serverTimestamp(), updatedAt: serverTimestamp()
        });
        await batch.commit();
        storeValue(CUSTOMER_NAME_STORAGE_KEY, customerName); storeValue(CUSTOMER_PHONE_STORAGE_KEY, customerPhone);
        window.saveOrderToFullHistory?.(fromAddress, toAddress, priceLabel(proposedPrice) + ' — предложение клиента', 'auction', orderRef.id);
        startOrderWatch(orderRef.id);
    } catch (error) {
        const pending = pendingSubmission();
        if (pending?.writes) showPendingSubmission(pending);
        setStatus(error.code === 'permission-denied'
            ? 'Онлайн-аукцион пока недоступен. Позвоните диспетчеру.'
            : error.message || 'Не удалось отправить заказ. Проверьте интернет и попробуйте ещё раз.', false, 'auction');
    } finally { setActionBusy(false, 'auction'); renderAuctionOffers(); }
}
void loadAssistanceBooking();
window.addEventListener('online', () => { void loadAssistanceBooking(); });
const assistanceView = orderView('assistance');
assistanceView.onlineButton?.addEventListener('click', createOnlineAssistanceOrder);
assistanceView.form?.addEventListener('submit', event => { event.preventDefault(); void createOnlineAssistanceOrder(); });
assistanceView.cancelButton?.addEventListener('click', cancelOnlineOrder);
assistanceView.newOrderButton?.addEventListener('click', resetToForm);
void loadCargoBooking();
window.addEventListener('online', () => { void loadCargoBooking(); });
const cargoView = orderView('cargo');
cargoView.onlineButton?.addEventListener('click', createOnlineCargoOrder);
cargoView.form?.addEventListener('submit', event => { event.preventDefault(); void createOnlineCargoOrder(); });
cargoView.cancelButton?.addEventListener('click', cancelOnlineOrder);
cargoView.newOrderButton?.addEventListener('click', resetToForm);
void loadSoberBooking();
window.addEventListener('online', () => { void loadSoberBooking(); });
const soberView = orderView('soberDriver');
soberView.onlineButton?.addEventListener('click', createOnlineSoberOrder);
soberView.form?.addEventListener('submit', event => { event.preventDefault(); void createOnlineSoberOrder(); });
soberView.cancelButton?.addEventListener('click', cancelOnlineOrder);
soberView.newOrderButton?.addEventListener('click', resetToForm);
const auctionView = orderView('auction');
auctionView.onlineButton?.addEventListener('click', createOnlineAuctionOrder);
auctionView.form?.addEventListener('submit', event => { event.preventDefault(); void createOnlineAuctionOrder(); });
auctionView.cancelButton?.addEventListener('click', cancelOnlineOrder);
auctionView.newOrderButton?.addEventListener('click', resetToForm);
if (!ONLINE_ORDERS_ENABLED) {
    setHidden(elements.onlineButton, true);
    setHidden(elements.deliveryOnlineButton, true);
}
restoreSavedContact();
elements.form?.addEventListener('input', trackTaxiOrderStart, true);
elements.form?.addEventListener('change', trackTaxiOrderStart, true);

elements.onlineButton?.addEventListener('click', event => {
    if (event.isTrusted) {
        trackTaxiEvent('taxi_order_click', { service_type: 'taxi' });
    }
    void createOnlineOrder();
});
elements.deliveryOnlineButton?.addEventListener('click', createOnlineDeliveryOrder);
elements.cancelButton?.addEventListener('click', cancelOnlineOrder);
elements.deliveryCancelButton?.addEventListener('click', cancelOnlineOrder);
elements.newOrderButton?.addEventListener('click', resetToForm);
elements.deliveryNewOrderButton?.addEventListener('click', resetToForm);
elements.dispatcherCall?.setAttribute('href', 'tel:+77770649648');
elements.deliveryDispatcherCall?.setAttribute('href', 'tel:+77770649648');

void restoreActiveOrder();

let carpoolClientMounted = false;
function mountCarpoolClient() {
    if (carpoolClientMounted) return;
    const host = document.getElementById('carpoolClient');
    if (!host) return;
    carpoolClientMounted = true;
    const api = createCarpoolApi();
    initCarpoolClient(host, api);
    void carpoolAvailability.start(api);
}
window.addEventListener('booking-screen-ready', mountCarpoolClient);
mountCarpoolClient();
