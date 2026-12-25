import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
function fixture({ failImportCalls = 0 } = {}) {
    const handlers = {}; const notifications = []; const opened = []; let background; let importCalls = 0;
    const firebaseApps = [];
    const cacheLookups = [];
    const context = vm.createContext({
        URL, console, fetch: async () => { throw new Error('offline'); },
        caches: { match: async (request, options) => {
            cacheLookups.push({ request, options });
            if (options?.ignoreSearch && String(request.url || request).includes('/drivers.html')) return { page: 'drivers' };
            if (request === './drivers.html') return { page: 'drivers' };
            if (request === './index.html') return { page: 'client' };
            return null;
        } },
        importScripts() { importCalls += 1; if (importCalls <= failImportCalls) throw new Error('temporary SDK load failure'); },
        firebase: { apps: firebaseApps, initializeApp() { firebaseApps.push({}); }, messaging: () => ({ onBackgroundMessage: fn => { background = fn; } }) },
        self: {
            registration: { scope:'https://example.test/landing-/', showNotification: async (...args) => notifications.push(args),
                getNotifications: async ({tag}) => notifications.filter(([,options]) => options.tag === tag) },
            addEventListener: (name, fn) => { handlers[name] = fn; },
            clients: { matchAll: async () => [], openWindow: async url => opened.push(url) }
        }
    });
    vm.runInContext(source, context);
    return {
        handlers, notifications, opened, cacheLookups,
        async navigate(url) {
            let response;
            handlers.fetch({ request: { method: 'GET', mode: 'navigate', url }, respondWith: promise => { response = promise; } });
            return response;
        },
        receive: payload => background(payload),
        async messagingStatus() {
            let status;
            handlers.message({ data: { type: 'TAXI_USPEH_GET_MESSAGING_STATUS' }, ports: [{ postMessage: value => { status = value; } }] });
            return status;
        }
    };
}

test('offline navigation with order query keeps the driver cabinet instead of opening the client app', async () => {
    const f = fixture();
    const page = await f.navigate('https://example.test/landing-/drivers.html?order=order-123#driver-online-orders');
    assert.deepEqual(page, { page: 'drivers' });
    assert.ok(f.cacheLookups.some(item => item.options?.ignoreSearch === true));
});

test('background order data produces one visible notification linked to its order', async () => {
    const f = fixture();
    await f.receive({ data: { orderId:'order-7', title:'Новый онлайн-заказ', body:'Откройте кабинет', url:'./drivers.html?order=order-7#driver-online-orders' } });
    assert.equal(f.notifications.length, 1);
    assert.equal(f.notifications[0][1].tag, 'taxi-uspeh-order-order-7');
    let completion; let closed = false; let stopped = false;
    f.handlers.notificationclick({ notification: { data:f.notifications[0][1].data, close:()=>{closed=true;} },
        stopImmediatePropagation:()=>{stopped=true;}, waitUntil:promise=>{completion=promise;} });
    await completion;
    assert.ok(closed && stopped);
    assert.deepEqual(f.opened, ['https://example.test/landing-/drivers.html?order=order-7#driver-online-orders']);
});
test('FCM notification payloads are not displayed twice and keep the SDK click handler', async () => {
    const f = fixture();
    await f.receive({ notification: { title:'Контрольный пуш', body:'Проверка доставки' }, data:{url:'./drivers.html'} });
    assert.equal(f.notifications.length, 0, 'FCM itself displays notification payloads');
    f.handlers.notificationclick({ notification:{data:{FCM_MSG:{notification:{title:'test'}}}},
        stopImmediatePropagation:()=>assert.fail('Do not swallow the Firebase click'), waitUntil:()=>assert.fail('Firebase owns this click') });
});
test('test push uses a separate tag and opens notification settings', async () => {
    const f = fixture();
    await f.receive({ data: { type:'push_test', title:'Тестовый пуш', url:'./drivers.html#driver-order-alerts' } });
    assert.equal(f.notifications[0][1].tag, 'taxi-uspeh-push-test');
    assert.match(f.notifications[0][1].data.url, /driver-order-alerts/);
});
test('passenger request push is fresh, deduplicated and linked to the request', async () => {
    const f = fixture();
    const data = { type:'passenger_request', requestId:'r1', orderId:'passenger_request_r1', createdAt:String(Date.now()),
        url:'./drivers.html?carpool=1&request=r1#driver-online-orders' };
    await f.receive({data});
    await f.receive({data});
    assert.equal(f.notifications.length, 1);
    assert.equal(f.notifications[0][1].renotify, false);
    assert.equal(f.notifications[0][1].tag, 'taxi-uspeh-order-passenger_request_r1');
    let completion;
    f.handlers.notificationclick({notification:{data:f.notifications[0][1].data,close(){}},stopImmediatePropagation(){},waitUntil:p=>{completion=p;}});
    await completion;
    assert.equal(f.opened[0], 'https://example.test/landing-/drivers.html?carpool=1&request=r1#driver-online-orders');
    await f.receive({data:{...data, orderId:'expired',createdAt:String(Date.now()-360000)}});
    await f.receive({data:{...data, orderId:'future',createdAt:String(Date.now()+120000)}});
    assert.equal(f.notifications.length, 1);
});


test('service worker reports successful Firebase background messaging initialization', async () => {
    const f = fixture();
    const status = await f.messagingStatus();
    assert.equal(status.type, 'TAXI_USPEH_MESSAGING_STATUS');
    assert.equal(status.ready, true);
    assert.equal(status.error, '');
});

test('service worker reports a failed Firebase SDK initialization instead of claiming readiness', async () => {
    const f = fixture({ failImportCalls: 10 });
    const status = await f.messagingStatus();
    assert.equal(status.type, 'TAXI_USPEH_MESSAGING_STATUS');
    assert.equal(status.ready, false);
    assert.equal(status.error, 'push/worker-messaging-unavailable');
});

test('service worker retries Firebase initialization after a temporary SDK loading failure', async () => {
    const f = fixture({ failImportCalls: 2 });
    const first = await f.messagingStatus();
    assert.equal(first.ready, false);
    const retry = await f.messagingStatus();
    assert.equal(retry.ready, true);
    assert.equal(retry.error, '');
});
