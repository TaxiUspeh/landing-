import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { normalizeCity } from '../booking-core.js';
import { publishedRouteFare, distanceFare, taxiDistanceFare, formatTaxiFare } from '../taxi-pricing.js';
import { calculateCategoryFare } from '../vehicle-categories.js';
import { reserveCommission, orderCommission } from '../driver-finance.js';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const slice = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
const source = slice('        const CONFIG =', '        window.initLuckyMode')
  .match(/const CONFIG = ([\s\S]*?);/)[0];
const ratesSource = html.match(/const INTERCITY_RATES = (\[[\s\S]*?\]);/)?.[1];
assert.ok(ratesSource, 'INTERCITY_RATES must be available');
const intercityRates = vm.runInNewContext(ratesSource);
const routeTypeSource = slice('        const TAXI_URBAN_AREA_NAMES = new Set(', '        function buildTaxiGeocodingQuery');
const pricingSource = slice('        let taxiFareSnapshot = null;', '        const debouncedOSRM = debounce(')
  + slice('        window.updateTaxiPrice = function()', '        const deliveryPricing = createDeliveryPricing(');
const clientSource = await readFile(new URL('../client-orders.js', import.meta.url), 'utf8');
const submitSource = clientSource.slice(clientSource.indexOf('async function createOnlineOrder()'), clientSource.indexOf('function customerOrderPricing'));

function harness(from = 'Белоусовка', to = 'Белоусовка') {
  const state = { points: [{address:'Кутузова',city:from},{address:'Панфилова, 8',city:to}], distance:1000, category:'sedan', textContent:'', writes:[], messages:[], routes:0 };
  const nodes = { taxiPriceEstimate:state, taxiHouse:{value:'12'}, taxiTo:{value:'Панфилова, 8'}, taxiFromCitySelect:{value:normalizeCity(from)}, taxiCitySelect:{value:normalizeCity(to)}, taxiDateTime:{value:''}, taxiWishes:{value:''} };
  const window = { bookingScreen:{vehicleRequest:()=>({vehicleCategory:state.category,passengerCount:1}),isPreview:()=>false} };
  const timers = new Map(); let timerId = 0;
  const ctx = vm.createContext({window,console,normalizeCity,distanceFare,taxiDistanceFare,formatTaxiFare,publishedRouteFare,INTERCITY_RATES:intercityRates,calculateCategoryFare,
    setTimeout:(callback,ms)=>{const id=++timerId;timers.set(id,{callback,ms});return id;},clearTimeout:id=>timers.delete(id),
    document:{getElementById:id=>nodes[id]}, getTaxiRatePoints:()=>state.points.map(p=>({...p,city:normalizeCity(p.city)})),
    getTaxiRoutePoints:()=>state.points.map(p=>({...p,city:normalizeCity(p.city)})),
    setTaxiRouteHint:()=>{},debouncedOSRM:()=>{},countFilledAddresses:()=>state.points.length,
    getCoordinates:async()=>({lat:50,lon:82}),getRouteDistance:async()=>{state.routes++;return state.distance;},
    ONLINE_ORDERS_ENABLED:true,actionInProgress:false,activeOrderView:'',resumeExistingOrder:()=>false,
    setStatus:message=>state.messages.push(message),combineAddress:()=>state.points[0].address,
    elements:{customerName:{value:''},customerPhone:{value:'+77000000000'}}, normalizePhone:x=>x||'',validPhone:()=>true,
    prepareClientOrderSound:()=>{},setActionBusy:()=>{},ensureSignedIn:async()=>({uid:'customer'}),db:{},
    doc:(...args)=>({id:args.at(-1)}),collection:()=> 'orders',createOrderNumber:()=> 'TU-TEST',collectStops:()=>[],
    coordinateFields:()=>({}),customerOrderPricing:()=>null,customerOrderReference:()=>({id:'order-1'}),customerOrderBatch:()=>({set:(ref,data)=>state.writes.push(data),commit:async()=>{}}),
    writeBatch:()=>({set:(ref,data)=>state.writes.push(data),commit:async()=>{}}),serverTimestamp:()=> 'now',
    storeValue:()=>{},startOrderWatch:()=>{},pendingSubmission:()=>null,trackTaxiEvent:()=>{},CUSTOMER_NAME_STORAGE_KEY:'name',CUSTOMER_PHONE_STORAGE_KEY:'phone'
  });
  vm.runInContext(source + routeTypeSource + `
    let taxiRouteCalculationId = 0, priceMultiplier = 1.3, isLuckyDiscount = false;
  ` + pricingSource + submitSource, ctx);
  return {state,nodes,update:()=>window.updateTaxiPrice(),expire:()=>{const entry=[...timers.entries()].find(([,timer])=>timer.ms===10000);assert.ok(entry,'10-second timeout scheduled');timers.delete(entry[0]);entry[1].callback();},route:()=>vm.runInContext('calculateTaxiPriceOSRM()',ctx),
    quote:()=>window.getTaxiFareForOrder(),status:()=>window.getTaxiPriceState(),submit:()=>vm.runInContext('createOnlineOrder()',ctx)};
}

test('new taxi tariff is 800 for the first km plus 250 for every following km',()=>{
  assert.deepEqual([1,2,3,4,5,10,20].map(km=>taxiDistanceFare(km*1000)),[800,1050,1300,1550,1800,3050,5550]);
  assert.equal(taxiDistanceFare(1500),925);
  assert.equal(taxiDistanceFare(1000,1.3),1040);
});
test('delivery keeps its existing separate local/intercity tariff function',()=>{
  const tariff={BASE_PRICE:800,BASE_DISTANCE_KM:2,PRICE_PER_KM:120,INTERCITY_PRICE_PER_KM:230};
  assert.equal(distanceFare(10000,tariff,1,false),1760);
  assert.equal(distanceFare(10000,tariff,1,true),2300);
});
test('rounded taxi quote survives submit sync and is saved verbatim', async()=>{
  const h=harness();h.update();assert.equal(h.status(),'pending');await h.route();
  assert.equal(h.quote().priceMax,1050);const before=h.quote();h.update();
  assert.deepEqual(h.quote(),before);await h.submit();
  assert.equal(h.state.writes[0].priceAmount,1050);assert.equal(h.state.writes[0].priceText,before.priceText);
});
test('reference prices never override the actual road distance in either direction',async()=>{
  for(const cities of [['Belokamenka','Белоусовка'],['Белоусовка','Белокаменка']]){
    const h=harness(...cities);h.state.distance=8000;h.update();await h.route();h.update();await h.submit();
    assert.equal(h.state.routes,1);assert.equal(h.state.writes[0].priceAmount,3350);
  }
});
test('a taxi route that exceeds 10 seconds becomes unavailable and ignores a late OSRM result',async()=>{
  const h=harness();let release;h.state.distance=new Promise(resolve=>{release=resolve;});
  h.update();const pending=h.route();
  await new Promise(resolve=>setImmediate(resolve));h.expire();
  assert.equal(h.status(),'unavailable');assert.equal(h.quote(),null);
  release(9000);await pending;
  assert.equal(h.status(),'unavailable');assert.equal(h.quote(),null);
});
test('pending and unavailable routes cannot create zero-price orders',async()=>{
  const h=harness('Неизвестный посёлок');h.state.distance=null;h.update();await h.submit();
  assert.equal(h.state.writes.length,0);await h.route();assert.equal(h.status(),'unavailable');await h.submit();
  assert.equal(h.state.writes.length,0);assert.match(h.state.messages.at(-1),/свою цену/);
});
test('known intercity settlement falls back to its published range when road routing fails',async()=>{
  const h=harness('Белоусовка','Белокаменка');h.state.distance=null;h.update();await h.route();
  assert.equal(h.status(),'ready');
  assert.equal(h.quote().priceMin,4550);
  assert.equal(h.quote().priceMax,4550);
  assert.equal(h.quote().calculationType,'published');
  await h.submit();
  assert.equal(h.state.writes[0].priceAmount,4550);
  assert.match(h.state.writes[0].priceText,/4550/);
});
test('known intercity route preserves both published bounds and vehicle surcharge',async()=>{
  const h=harness('Белоусовка','Усть-Каменогорск');
  h.state.category='wagon';h.state.distance=null;h.update();await h.route();
  assert.equal(h.status(),'ready');
  assert.equal(h.quote().priceMin,7500);
  assert.equal(h.quote().priceMax,9750);
  assert.equal(h.quote().vehicleCategory,'wagon');
});
test('a road route always wins over a published settlement range',async()=>{
  const h=harness('Белоусовка','Усть-Каменогорск');h.state.distance=10000;h.update();await h.route();
  assert.equal(h.quote().calculationType,'distance');
  assert.equal(h.quote().priceMin,4000);
});
test('published fare fallback also works in the reverse direction',async()=>{
  const h=harness('Белокаменка','Белоусовка');h.state.distance=null;h.update();await h.route();
  assert.equal(h.status(),'ready');
  assert.equal(h.quote().priceMin,4550);
  assert.equal(h.quote().priceMax,4550);
  assert.equal(h.quote().calculationType,'published');
});
test('the 10-second route timeout uses a known published intercity range',()=>{
  const h=harness('Белоусовка','Усть-Каменогорск');h.update();h.expire();
  assert.equal(h.status(),'ready');
  assert.equal(h.quote().priceMin,6250);
  assert.equal(h.quote().priceMax,8100);
  assert.equal(h.quote().calculationType,'published');
});
test('unknown intercity settlement still has no invented automatic price',async()=>{
  const h=harness('Белоусовка','Неизвестный посёлок');h.state.distance=null;h.update();await h.route();
  assert.equal(h.status(),'unavailable');assert.equal(h.quote(),null);
});
test('unified taxi route fare applies to every settlement; route failure never invents a local price',async()=>{
  const h=harness('Неизвестный посёлок');h.state.distance=10000;h.update();await h.route();
  assert.equal(h.quote().priceMax,4000);
  const local=harness();local.state.distance=null;local.update();await local.route();
  assert.equal(local.quote(),null); assert.equal(local.status(),'unavailable'); await local.submit(); assert.equal(local.state.writes.length,0);
});
test('changing a house invalidates the old quote; non-price sync does not',async()=>{
  const h=harness();h.update();await h.route();h.nodes.taxiHouse.value='18';assert.equal(h.quote(),null);
  h.update();assert.equal(h.status(),'pending');await h.route();h.nodes.taxiWishes.value='Позвоните';h.update();assert.ok(h.quote());
});
test('published fallback adds known settlement components in either direction',()=>{
  const rates=[{name:'Белокаменка',min:3500,max:3500},{name:'Глубокое',min:2000,max:2500}];
  const points=(...cities)=>cities.map(city=>({city}));
  const direct=publishedRouteFare(points('Белокаменка','Глубокое'),rates);
  assert.deepEqual({min:direct.min,max:direct.max},{min:5500,max:6000});
  const reverse=publishedRouteFare(points('Глубокое','Белокаменка'),rates);
  assert.deepEqual({min:reverse.min,max:reverse.max},{min:5500,max:6000});
  assert.equal(publishedRouteFare(points('Белокаменка','Неизвестный'),rates),null);
  assert.equal(publishedRouteFare(points('Белокаменка','Белоусовка','Неизвестный'),rates),null);
  assert.equal(publishedRouteFare(points('Белокаменка','Белокаменка'),rates).max,3500);
  assert.equal(publishedRouteFare(points('Белокаменка','Белоусовка','Глубокое'),rates).max,6000);
});
test('multi-stop fallback sums every known non-hub settlement range and preserves both bounds',()=>{
  const rates=[
    {name:'Усть-Каменогорск',keys:['ука'],min:4800,max:6210},
    {name:'Прапорщиково',min:3800,max:5100},
    {name:'Прогресс',min:2990,max:3500},
    {name:'Черногорка',min:2100,max:3000}
  ];
  const points=(...cities)=>cities.map(city=>({city}));
  const fare=publishedRouteFare(points('Усть-Каменогорск','Прапорщиково','Белоусовка'),rates);
  assert.deepEqual({min:fare.min,max:fare.max},{min:8600,max:11310});
  const withMoreStops=publishedRouteFare(points('Усть-Каменогорск','Прапорщиково','Прогресс','Черногорка','Белоусовка'),rates);
  assert.deepEqual({min:withMoreStops.min,max:withMoreStops.max},{min:13690,max:17810});
  assert.equal(publishedRouteFare(points('Усть-Каменогорск','Прапорщиково','Неизвестный','Белоусовка'),rates),null);
  assert.equal(publishedRouteFare(points('Усть-Каменогорск','Усть-Каменогорск','Белоусовка'),rates).min,4800);
});
test('configured percentages including 0% apply to the stored price and remain frozen',()=>{
  for(const rate of [0,5,15,27,100]){
    const driver={commissionRate:rate,balance:0,debtMode:'unlimited',debtLimit:0};
    const order={priceAmount:1040,...reserveCommission(driver,1040)};driver.commissionRate=42;
    assert.equal(orderCommission(order).rate,rate);assert.equal(orderCommission(order).amount,Math.round(1040*rate)/100);
    assert.throws(()=>reserveCommission(driver,0),/диспетчер/);
  }
});
