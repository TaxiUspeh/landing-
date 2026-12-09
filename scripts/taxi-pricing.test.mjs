import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { normalizeCity } from '../booking-core.js';
import { publishedRouteFare, distanceFare, formatTaxiFare } from '../taxi-pricing.js';
import { calculateCategoryFare } from '../vehicle-categories.js';
import { reserveCommission, orderCommission } from '../driver-finance.js';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const slice = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
const source = slice('        const CONFIG =', '        window.initLuckyMode')
  .match(/const CONFIG = ([\s\S]*?);/)[0];
const routeTypeSource = slice('        const TAXI_URBAN_AREA_NAMES = new Set(', '        function buildTaxiGeocodingQuery');
const pricingSource = slice('        let taxiFareSnapshot = null;', '        const debouncedOSRM = debounce(')
  + slice('        window.updateTaxiPrice = function()', '        const deliveryPricing = createDeliveryPricing(');
const statusSource = slice('        const SIM_KEY =', '        function debounce(func, timeout = 1000)');
const timeoutSource = slice('        async function fetchWithTimeout(', '        async function getCoordinates(');
const weatherSource = slice('        let currentWeather = null;', '        function updateWeatherWidgetUI(');
const clientSource = await readFile(new URL('../client-orders.js', import.meta.url), 'utf8');
const submitSource = clientSource.slice(clientSource.indexOf('async function createOnlineOrder()'), clientSource.indexOf('function customerOrderPricing'));

function harness(from = 'Белоусовка', to = 'Белоусовка') {
  const state = { points: [{address:'Кутузова',city:from},{address:'Панфилова, 8',city:to}], distance:1000, category:'sedan', textContent:'', writes:[], messages:[], routes:0, geocodes:0 };
  const nodes = { taxiPriceEstimate:state, taxiHouse:{value:'12'}, taxiTo:{value:'Панфилова, 8'}, taxiFromCitySelect:{value:normalizeCity(from)}, taxiCitySelect:{value:normalizeCity(to)}, taxiDateTime:{value:''}, taxiWishes:{value:''} };
  const window = { bookingScreen:{vehicleRequest:()=>({vehicleCategory:state.category,passengerCount:1}),isPreview:()=>false} };
  const ctx = vm.createContext({window,console,normalizeCity,distanceFare,formatTaxiFare,calculateCategoryFare,
    document:{getElementById:id=>nodes[id]}, getTaxiRatePoints:()=>state.points.map(p=>({...p,city:normalizeCity(p.city)})),
    getTaxiRoutePoints:()=>state.points.map(p=>({...p,city:normalizeCity(p.city)})),
    setTaxiRouteHint:()=>{},debouncedOSRM:()=>{},countFilledAddresses:()=>state.points.length,
    getCoordinates:async()=>{state.geocodes++;return {lat:50,lon:82};},getRouteDistance:async()=>{state.routes++;return state.distance;},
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
  return {state,nodes,update:()=>window.updateTaxiPrice(),route:()=>vm.runInContext('calculateTaxiPriceOSRM()',ctx),
    quote:()=>window.getTaxiFareForOrder(),status:()=>window.getTaxiPriceState(),submit:()=>vm.runInContext('createOnlineOrder()',ctx)};
}

test('map-selected taxi points use their stored coordinates without calling the address geocoder', async()=> {
  const h=harness();
  h.state.points=[
    {address:'Точка на карте: 50.13558, 82.53429',city:'',lat:50.13558,lon:82.53429},
    {address:'Точка на карте: 50.14000, 82.54000',city:'',lat:50.14,lon:82.54}
  ];
  h.update(); await h.route();
  assert.equal(h.state.geocodes,0);
  assert.equal(h.state.routes,1);
  assert.ok(h.quote()?.priceMax>0);
});

test('same-settlement 600m map route is priced from stored coordinates without street geocoding', async()=> {
  const h=harness('Краснопартизанское','Краснопартизанское');
  h.state.distance=600;
  h.state.points=[
    {address:'Точка на карте: 50.13558, 82.53429',city:'Краснопартизанское',lat:50.13558,lon:82.53429},
    {address:'Точка на карте: 50.14000, 82.54000',city:'Краснопартизанское',lat:50.14,lon:82.54}
  ];
  h.update(); await h.route();
  assert.equal(h.state.geocodes,0);
  assert.equal(h.state.routes,1);
  assert.equal(h.quote()?.priceMax,1040); // 800 ₸ local minimum × the test multiplier 1.3
});

test('base taxi and delivery pricing start before the optional weather request resolves', async()=> {
  const state={taxi:0,delivery:0,weatherStarted:false};
  const ctx=vm.createContext({
    window:{
      fetchRealWeather:()=>{state.weatherStarted=true;return new Promise(()=>{});},
      updateTaxiPrice:()=>{state.taxi++;},
      updateDeliveryPrice:()=>{state.delivery++;},
      updateSoberPrice:()=>{}
    },
    console, document:{getElementById:()=>null},
    localStorage:{getItem:()=>null,setItem:()=>{}},
    updateHolidayBanner:()=>null, checkShopStatus:()=>{},
    selectPriceAdjustment:()=>({code:'standard',label:'Без надбавки',multiplier:1}),
    adjustmentText:()=> 'Без надбавки',
    CONFIG:{TAXI:{MULTIPLIERS:{}}},
    pricingAdjustment:null,priceMultiplier:1,pricingCheckRevision:0
  });
  vm.runInContext(statusSource,ctx);
  void ctx.window.checkLineStatus();
  assert.equal(state.taxi,1);
  assert.equal(state.delivery,1);
  assert.equal(state.weatherStarted,true);
});

test('weather lookup has a five-second abort deadline and degrades to no weather factor', async()=> {
  let timeoutMs=null;
  const ctx=vm.createContext({
    window:{},console,AbortController,
    setTimeout:(callback,ms)=>{timeoutMs=ms;callback();return 1;},
    clearTimeout:()=>{},
    fetch:async(_url,{signal})=>{
      if(signal.aborted) throw new Error('aborted');
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted'))));
    }
  });
  vm.runInContext(timeoutSource,ctx);
  vm.runInContext(weatherSource,ctx);
  assert.equal(await ctx.window.fetchRealWeather(),null);
  assert.equal(timeoutMs,5000);
});

test('1040 route quote survives submit sync and is saved verbatim, never as 1040–1300', async()=>{
  const h=harness();h.update();assert.equal(h.status(),'pending');await h.route();
  assert.equal(h.quote().priceMax,1040);const before=h.quote();h.update();
  assert.deepEqual(h.quote(),before);await h.submit();
  assert.equal(h.state.writes[0].priceAmount,1040);assert.equal(h.state.writes[0].priceText,before.priceText);
});
test('reference prices never override the actual road distance in either direction',async()=>{
  for(const cities of [['Belokamenka','Белоусовка'],['Белоусовка','Белокаменка']]){
    const h=harness(...cities);h.state.distance=8000;h.update();await h.route();h.update();await h.submit();
    assert.equal(h.state.routes,1);assert.equal(h.state.writes[0].priceAmount,2392);
  }
});
test('pending and unavailable routes cannot create zero-price orders',async()=>{
  const h=harness('Неизвестный посёлок');h.state.distance=null;h.update();await h.submit();
  assert.equal(h.state.writes.length,0);await h.route();assert.equal(h.status(),'unavailable');await h.submit();
  assert.equal(h.state.writes.length,0);assert.match(h.state.messages.at(-1),/свою цену/);
});
test('230 per road km has an 800 minimum; route failure never invents a local price',async()=>{
  const h=harness('Неизвестный посёлок');h.state.distance=10000;h.update();await h.route();
  assert.equal(h.quote().priceMax,2990);
  const local=harness();local.state.distance=null;local.update();await local.route();
  assert.equal(local.quote(),null); assert.equal(local.status(),'unavailable'); await local.submit(); assert.equal(local.state.writes.length,0);
});
test('changing a house invalidates the old quote; non-price sync does not',async()=>{
  const h=harness();h.update();await h.route();h.nodes.taxiHouse.value='18';assert.equal(h.quote(),null);
  h.update();assert.equal(h.status(),'pending');await h.route();h.nodes.taxiWishes.value='Позвоните';h.update();assert.ok(h.quote());
});
test('tariff legs cannot omit an unknown town or invent a detour via Belousovka',()=>{
  const rates=[{name:'Белокаменка',min:3500,max:3500},{name:'Глубокое',min:2000,max:2500}];
  const points=(...cities)=>cities.map(city=>({city}));
  assert.equal(publishedRouteFare(points('Белокаменка','Глубокое'),rates),null);
  assert.equal(publishedRouteFare(points('Белокаменка','Белоусовка','Неизвестный'),rates),null);
  assert.equal(publishedRouteFare(points('Белокаменка','Белокаменка'),rates),null);
  assert.equal(publishedRouteFare(points('Белокаменка','Белоусовка','Глубокое'),rates).max,6000);
});
test('configured percentages including 0% apply to the stored price and remain frozen',()=>{
  for(const rate of [0,5,15,27,100]){
    const driver={commissionRate:rate,balance:0,debtMode:'unlimited',debtLimit:0};
    const order={priceAmount:1040,...reserveCommission(driver,1040)};driver.commissionRate=42;
    assert.equal(orderCommission(order).rate,rate);assert.equal(orderCommission(order).amount,Math.round(1040*rate)/100);
    assert.throws(()=>reserveCommission(driver,0),/диспетчер/);
  }
});
