import test from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createDeliveryPricing, deliveryRouteQuote, randomMapCar, deliveryPickupMode } from '../delivery-pricing.js';
import { publishedRouteFare } from '../taxi-pricing.js';

const taxiTariff={FIRST_KM_PRICE:800,PRICE_PER_ADDITIONAL_KM:250,BASE_PRICE:800,BASE_DISTANCE_KM:2,PRICE_PER_KM:120,INTERCITY_PRICE_PER_KM:230};
const standard={code:'standard',label:'Без надбавки',multiplier:1};
const scarcity={code:'modeled_scarcity',label:'Мало машин (модель)',multiplier:1.3};
const rates=[
  {name:'Усть-Каменогорск',min:4800,max:6210},
  {name:'Прогресс',keys:['прогрес'],min:2990,max:3500},
  {name:'Глубокое',min:4200,max:4200},
  {name:'Белокаменка',min:3500,max:3500},
  {name:'Секисовка',min:6440,max:6440}
];
const points=(...cities)=>cities.map((city,index)=>({address:`Улица ${index+1}`,city}));
const intercity=items=>new Set(items.map(item=>item.city)).size>1;
const published=items=>publishedRouteFare(items,rates);
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function harness(cities=['Белоусовка','Прогресс'], timeoutMs=10000) {
  const state={points:points(...cities),adjustment:standard,cars:[{lat:50.1,lon:82.5}],city:'Белоусовка',meters:10000,locates:[],routes:[],changes:[],randomCalls:0};
  const pricing=createDeliveryPricing({taxiTariff,readInput:()=>state,readCars:()=>state.cars,locateCarCity:async()=>state.city,
    random:()=>{state.randomCalls++;return 0;},isIntercityRoute:intercity,publishedFare:published,
    locate:async(address,city)=>{state.locates.push({address,city});return {lat:50.14,lon:82.53};},
    routeDistance:async coordinates=>{state.routes.push(coordinates);return typeof state.meters==='function'?state.meters():state.meters;},
    onChange:change=>state.changes.push(change),wait:async()=>{},timeoutMs});
  return {state,...pricing};
}

test('local delivery uses the existing local taxi distance fare plus exactly 1200 ₸',()=>{
  const quote=deliveryRouteQuote(points('Белоусовка','Белоусовка'),10000,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published});
  assert.equal(quote.local,true);
  assert.equal(quote.routeAmount,3050);
  assert.equal(quote.deliveryFee,1200);
  assert.equal(quote.priceAmount,4250);
});
test('the same road distance has the same delivery fare inside Belousovka and to Belokamenka',()=>{
  const localQuote=deliveryRouteQuote(points('Белоусовка','Белоусовка'),10000,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published});
  const settlementQuote=deliveryRouteQuote(points('Белоусовка','Белокаменка'),10000,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published});
  assert.equal(localQuote.local,true);
  assert.equal(settlementQuote.local,false);
  assert.equal(localQuote.routeAmount,3050);
  assert.equal(settlementQuote.routeAmount,3050);
  assert.equal(localQuote.priceAmount,4250);
  assert.equal(settlementQuote.priceAmount,4250);
});

test('a long route across Belousovka increases delivery fare by the local per-kilometre tariff',()=>{
  const shortRoute=deliveryRouteQuote(points('Белоусовка','Белоусовка'),1000,taxiTariff,standard,{isIntercityRoute:intercity});
  const longRoute=deliveryRouteQuote(points('Белоусовка','Белоусовка'),30000,taxiTariff,standard,{isIntercityRoute:intercity});
  assert.equal(shortRoute.local,true);
  assert.equal(shortRoute.routeAmount,800);
  assert.equal(shortRoute.priceAmount,2000);
  assert.equal(longRoute.local,true);
  assert.equal(longRoute.routeAmount,8050);
  assert.equal(longRoute.priceAmount,9250);
  assert.ok(longRoute.priceAmount>shortRoute.priceAmount);
});
test('Belousovka any-store delivery preview uses the simulated car route distance plus one fixed fee',async()=>{
  const h=harness(['Белоусовка','Белоусовка']);
  h.state.points[0].address='Любой магазин';
  h.state.city='Белоусовка';
  h.state.meters=30000;
  h.state.cars=[{lat:50.13,lon:82.52}];
  await h.update();
  assert.equal(h.getState(),'ready');
  assert.equal(h.getQuote().local,true);
  assert.equal(h.getQuote().routeAmount,8050);
  assert.equal(h.getQuote().deliveryFee,1200);
  assert.equal(h.getQuote().priceAmount,9250);
  assert.equal(h.getQuote().anyStore,true);
});
test('intercity delivery uses the existing intercity road fare plus exactly 1200 ₸',()=>{
  const quote=deliveryRouteQuote(points('Белоусовка','Прогресс'),10000,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published});
  assert.equal(quote.local,false);
  assert.equal(quote.routeAmount,3050);
  assert.equal(quote.priceAmount,4250);
  assert.equal(quote.priceAmount,4250);
});
test('the route coefficient applies to the route and the fixed driver service fee',()=>{
  const quote=deliveryRouteQuote(points('Белоусовка','Прогресс'),10000,taxiTariff,scarcity,{isIntercityRoute:intercity,publishedFare:published});
  assert.equal(quote.routeAmount,3965);
  assert.equal(quote.deliveryFee,1200);
  assert.equal(quote.priceAmount,5550);
});
test('when road routing fails, the same published settlement table is used and 1200 is added once to both bounds',()=>{
  const quote=deliveryRouteQuote(points('Белоусовка','Прогресс'),null,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published});
  assert.equal(quote.calculationType,'published');
  assert.equal(quote.priceMin,4200);
  assert.equal(quote.priceMax,4700);
  assert.equal(quote.priceAmount,4700);
  assert.equal(quote.priceMin-1200,3000);
  assert.equal(quote.priceMax-1200,3500);
});
test('multi-stop published route uses existing settlement sums and adds one delivery fee to the final route',()=>{
  const quote=deliveryRouteQuote(points('Белоусовка','Прогресс','Глубокое'),null,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published});
  assert.equal(quote.priceMin,8400);
  assert.equal(quote.priceMax,8900);
  assert.equal(quote.priceAmount,8900);
});
test('unknown settlements and failed local routing never produce an invented fare',()=>{
  assert.equal(deliveryRouteQuote(points('Белоусовка','Неизвестное село'),null,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published}),null);
  assert.equal(deliveryRouteQuote(points('Белоусовка','Белоусовка'),null,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published}),null);
  for(const meters of [null,0,-1,NaN,Infinity]) assert.equal(deliveryRouteQuote(points('Белоусовка','Прогресс'),meters,taxiTariff,standard,{isIntercityRoute:intercity,publishedFare:published})?.calculationType,'published');
});
test('all delivery stops are routed together and map coordinates are preserved',async()=>{
  const h=harness(['Белоусовка','Белокаменка','Прогресс']);
  h.state.points.forEach((point,i)=>Object.assign(point,{lat:50+i/100,lon:82+i/100}));
  await h.update();
  assert.equal(h.state.locates.length,0);
  assert.equal(h.state.routes[0].length,3);
  assert.deepEqual(h.state.routes[0][1],{lat:50.01,lon:82.01});
  assert.equal(h.getQuote().priceAmount,4250);
});
test('late routing results cannot overwrite a newer destination or tariff',async()=>{
  const h=harness();const slow=deferred();h.state.meters=()=>slow.promise;
  const old=h.update();await tick();h.state.points[1].address='Новый адрес';h.state.meters=12000;
  await h.update();assert.equal(h.getQuote().priceAmount,4750);
  slow.resolve(40000);await old;assert.equal(h.getQuote().priceAmount,4750);
  h.state.adjustment=scarcity;assert.equal(h.getQuote(),null);await h.update();
  assert.equal(h.getQuote().priceAmount,6200);
});
test('any-store delivery retries one transient road-routing failure without inventing a fare',async()=>{
  const h=harness(['Белоусовка','Белоусовка']);
  h.state.points[0].address='Любой магазин';
  let attempts=0;
  h.state.meters=()=>{attempts++;return attempts===1?null:10000;};
  await h.update();
  assert.equal(attempts,2);
  assert.equal(h.getState(),'ready');
  assert.equal(h.getQuote().anyStore,true);
  assert.equal(h.getQuote().priceAmount,4250);
});
test('any-store intercity delivery falls back to the published route fare when road routing is unavailable',async()=>{
  const h=harness(['Секисовка','Секисовка']);
  h.state.points[0].address='Любой магазин';
  h.state.city='Усть-Каменогорск';
  h.state.meters=null;
  h.state.cars=[{lat:49.95,lon:82.62}];
  await h.update();
  assert.equal(h.getState(),'ready');
  assert.equal(h.getQuote().anyStore,true);
  assert.equal(h.getQuote().calculationType,'published');
  assert.equal(h.getQuote().routeAmount,12650);
  assert.equal(h.getQuote().priceMin,12450);
  assert.equal(h.getQuote().priceMax,13850);
  assert.equal(h.getQuote().deliveryFee,1200);
  assert.equal(h.getQuote().priceAmount,13850);
  assert.equal(h.getQuote().distanceMeters,null);
  assert.match(h.getQuote().calculation,/справочник межгородских тарифов/);
});
test('any-store delivery from Belousovka to Belokamenka uses the published fare plus one 1200 ₸ fee when routing fails',async()=>{
  const h=harness(['Белокаменка','Белокаменка']);
  h.state.points[0].address='Любой магазин';
  h.state.city='Белоусовка';
  h.state.meters=null;
  h.state.cars=[{lat:50.13,lon:82.52}];
  await h.update();
  assert.equal(h.getState(),'ready');
  assert.equal(h.getQuote().calculationType,'published');
  assert.equal(h.getQuote().routeAmount,3500);
  assert.equal(h.getQuote().priceAmount,4700);
});
test('route timeout remains unavailable and an explicit retry can recover',async()=>{
  const h=harness(['Белоусовка','Прогресс'],5),slow=deferred();h.state.meters=()=>slow.promise;
  const pending=h.update();await new Promise(resolve=>setTimeout(resolve,15));
  assert.equal(h.getState(),'unavailable');assert.equal(h.getQuote(),null);
  slow.resolve(12000);await pending;assert.equal(h.getState(),'unavailable');
  h.state.meters=12000;await h.update();assert.equal(h.getState(),'ready');
  assert.equal(h.getQuote().priceAmount,4750);
});
test('car-based previews preserve the selected map point and add the same delivery fee once',async()=>{
  const h=harness(['Белоусовка','Прогресс']);h.state.points[0].address='';
  h.state.cars=[{lat:50.4,lon:82.7},{lat:50.14,lon:82.529}];
  await h.update();assert.equal(h.getState(),'preview');
  assert.equal(h.getEstimate().priceAmount,4250);
  assert.equal(h.getEstimate().origin.lon,82.7);
  assert.match(h.getEstimate().calculation,/движение смоделировано/);
  h.state.adjustment=scarcity;await h.update();assert.equal(h.getEstimate().priceAmount,5550);
  h.state.points[0].address='Магазин';await h.update();
  assert.equal(h.getState(),'ready');assert.equal(h.getQuote().anyStore,true);
  assert.equal(h.getQuote().priceAmount,5550);assert.equal(h.state.randomCalls,1);
});
test('only generic shop names use random origin; real addresses and map points keep their location',()=>{
  for(const address of ['магазин','Любой магазин','из любого магазина','в любом магазине']) assert.equal(deliveryPickupMode({address}),'anyStore');
  for(const address of ['Магазин Центральный','магазин, 8','Панфилова, 32']) assert.equal(deliveryPickupMode({address}),'address');
  assert.equal(deliveryPickupMode({address:'магазин',lat:50,lon:82}),'address');
  assert.equal(deliveryPickupMode({address:''}),'missing');
  assert.deepEqual(randomMapCar([{lat:NaN,lon:82},{lat:50,lon:82}],()=>0),{lat:50,lon:82});
  assert.equal(randomMapCar([],()=>0),null);
});


test('any-store delivery recalculates when map initialization makes simulated cars available',async()=>{
  const h=harness(['Белоусовка','Прогресс']);
  h.state.points[0].address='Любой магазин';
  h.state.cars=[];
  await h.update();
  assert.equal(h.getState(),'unavailable');
  assert.equal(h.getQuote(),null);
  h.state.cars=[{lat:50.1368,lon:82.5350}];
  await h.update();
  assert.equal(h.getState(),'ready');
  assert.equal(h.getQuote().anyStore,true);
  assert.equal(h.getQuote().priceAmount,4250);
});

test('booking screen retries delivery pricing after the map has initialized',async()=>{
  const source=await readFile(new URL('../booking-screen.js',import.meta.url),'utf8');
  const initialization=source.indexOf('window.initSimulationMap().then');
  const retry=source.indexOf('window.updateDeliveryPrice?.()',initialization);
  const draw=source.indexOf('void drawRoute()',initialization);
  assert.ok(initialization>=0,'booking screen initializes the simulation map');
  assert.ok(retry>initialization,'delivery pricing is retried after simulated cars are available');
  assert.ok(draw>retry,'route rendering follows the pricing retry');
});
