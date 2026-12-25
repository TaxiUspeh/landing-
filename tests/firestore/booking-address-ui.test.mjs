import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { initBookingScreen } from '../../booking-screen.js';
import { photonPoint } from '../../booking-core.js';
import { BELOUSOVKA_LOCAL_GEO } from '../../data/local-geo.js';

const dom = new JSDOM(await readFile('../../index.html', 'utf8'), { url:'https://example.test/', pretendToBeVisual:true });
for (const key of ['window','document','MutationObserver','Option','HTMLElement']) globalThis[key] = key === 'window' ? dom.window : dom.window[key];
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition(){}},configurable:true});
window.openModal=()=>{};window.closeModal=()=>{};window.initSimulationMap=async()=>{};
for(const service of ['Taxi','Delivery','Cargo','Sober']) window[`update${service}Price`]=()=>{};
globalThis.fetch=async()=>({ok:true,json:async()=>({code:'NoRoute'})});
const get=id=>document.getElementById(id), flush=()=>new Promise(resolve=>setTimeout(resolve,0));
const street=photonPoint({geometry:{coordinates:[82.53,50.13]},properties:{city:'Белоусовка',street:'Жукова',housenumber:'20',countrycode:'KZ'}});
const settlement=photonPoint({geometry:{coordinates:[82.5,50.1]},properties:{osm_key:'place',osm_value:'village',name:'Белоусовка',countrycode:'KZ'}});
let reverse=async()=>[street], search=async()=>[];
const calls=[];
const searchArguments=[];
const mapViews=[];
initBookingScreen({geocoder:{reverse:(...args)=>reverse(...args),search:(...args)=>{calls.push(args[0]);searchArguments.push(args);return search(...args);}}});
window.openModal('taxiModal');
try {
 // A queued reverse lookup can finish after the old 8.5 second UI deadline.
 reverse=()=>new Promise(resolve=>setTimeout(()=>resolve([street]),8600));
 get('bookingLocate').click();
 await window.bookingScreen.onLocation({coords:{latitude:50.1301,longitude:82.5301,accuracy:20}});
 assert.equal(get('bookingFromValue').textContent,'Жукова');
 assert.equal(get('bookingDetails').value,'20');
 assert.equal(window.bookingScreen.orderRoute('taxi').from.lat,50.1301,'GPS coordinate is not replaced with geocoder centroid');
 // A known village without a street remains a named place with an exact location.
 reverse=async()=>[settlement];get('bookingLocate').click();
 await window.bookingScreen.onLocation({coords:{latitude:50.131,longitude:82.531,accuracy:20}});
 assert.equal(get('bookingFromValue').textContent,'Белоусовка');
 assert.equal(get('bookingCity').textContent,'Белоусовка');
 assert.match(get('bookingLocationStatus').textContent,/улицу или ориентир/);
 // A failed GPS reverse lookup still preserves the exact coordinates for the order.
 reverse=async()=>{throw new Error('offline');};get('bookingLocate').click();
 await window.bookingScreen.onLocation({coords:{latitude:50.1315,longitude:82.5315,accuracy:20}});
 assert.match(get('bookingFromValue').textContent,/Точка на карте:/);
 assert.equal(window.bookingScreen.orderRoute('taxi').from.lat,50.1315);
 reverse=async()=>[settlement];
 const center={lat:50.132,lng:82.532};
 const marker={addTo(){return this;},setLatLng(){return this;}};
 window.L={marker:()=>marker,divIcon:()=>({})};
 window.simMap={getCenter:()=>center,invalidateSize(){},setView(...args){mapViews.push(args);},removeLayer(){},fitBounds(){},off(){},on(){}};
 const pick=async()=>{get('bookingTo').click();get('bookingOnMap').click();get('bookingPickConfirm').click();await flush();await flush();};
 await pick();
 assert.equal(get('bookingToValue').textContent,'Белоусовка');
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,center.lat);
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lon,center.lng);
 // Empty directory responses and network failures still leave map ordering available.
 for (const response of [async()=>[],async()=>{throw new Error('offline');}]) {
   reverse=response;center.lat+=0.001;await pick();
   assert.match(get('bookingToValue').textContent,/Точка на карте:/);
   assert.equal(get('bookingPicker').hidden,true);assert.equal(get('bookingPickConfirm').disabled,false);
   assert.equal(window.bookingScreen.orderRoute('taxi').to.city,'');
   assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,center.lat);
 }
 // Optional wider search neither delays nor destroys the successful local result.
 let rejectBroad;
 search=(query,center,selectedCity)=>selectedCity==='Белоусовка'?Promise.resolve([street]):new Promise((_,reject)=>{rejectBroad=reject;});
 get('bookingTo').click();get('bookingSearchCity').value='Белоусовка';get('bookingSearchInput').value='Жукова';get('bookingSearchButton').click();await flush();
 assert.equal(get('bookingSearchResults').children.length,1,'local result is visible before broader search finishes');
 rejectBroad(new Error('offline'));await flush();
 assert.equal(get('bookingSearchResults').children.length,1);assert.match(get('bookingSearchStatus').textContent,/Выберите адрес/);
 get('bookingSearchResults').firstElementChild.click();assert.match(get('bookingToValue').textContent,/Жукова/);
 // Broader search can recover from a failed locality query; Kazakh input is preserved.
 search=(query,center,selectedCity)=>selectedCity==='Белоусовка'?Promise.reject(new Error('offline')):Promise.resolve([{...street,address:'Чапаева көшесі',street:'Чапаева көшесі',house:''}]);
 get('bookingTo').click();get('bookingSearchCity').value='Белоусовка';get('bookingSearchInput').value='Чапаева көшесі';get('bookingSearchButton').click();await flush();await flush();
 assert.equal(get('bookingSearchResults').children.length,1);assert.equal(calls.at(-1),'Чапаева көшесі, Белоусовка, Казахстан');
 // Finishing an old search cannot change a manually confirmed address or repopulate its picker.
 let resolveSearch;search=()=>new Promise(resolve=>{resolveSearch=resolve;});
 get('bookingSearchInput').value='У поворота';get('bookingSearchButton').click();await flush();get('bookingManualAddress').click();resolveSearch([street]);await flush();
 assert.equal(get('bookingToValue').textContent,'У поворота, Белоусовка');assert.equal(get('bookingPicker').hidden,true);
 // Local Belousovka names appear immediately without geocoder coordinates.
 get('bookingTo').click();
 get('bookingSearchCity').value='Белоусовка';
 get('bookingSearchInput').value='перекрест';
 get('bookingSearchInput').dispatchEvent(new window.Event('input',{bubbles:true}));
 assert.equal(get('bookingCatalogSuggestions').children.length,1);
 assert.match(get('bookingCatalogSuggestions').textContent,/Перекрёсток/);
 get('bookingCatalogSuggestions').firstElementChild.click();
 assert.equal(get('bookingSearchInput').value,'Перекрёсток');
 assert.equal(get('bookingCatalogSuggestions').hidden,true);
 search=async()=>[];
 get('bookingSearchButton').click();await flush();await flush();
 assert.ok(searchArguments.some(args=>args[0]==='Перекрёсток' && args[2]==='Белоусовка'),'selected local name is resolved by structured Photon search');
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,null,'catalog names alone do not create route coordinates');
 // OSM anchors are searchable and only guide Photon/map centering; they never become route endpoints.
 const industrial = BELOUSOVKA_LOCAL_GEO.anchors.find(item => item.name === 'Промышленная улица');
 assert.ok(industrial,'the source OSM anchor is present');
 get('bookingTo').click();
 get('bookingSearchCity').value='Белоусовка';
 get('bookingSearchInput').value='Промыш';
 get('bookingSearchInput').dispatchEvent(new window.Event('input',{bubbles:true}));
 assert.match(get('bookingCatalogSuggestions').textContent,/Промышленная улица/);
 let localSearchCenter;
 search=async(query,center,selectedCity)=>{localSearchCenter=center;return [];};
 get('bookingCatalogSuggestions').firstElementChild.click();
 await flush();await flush();
 const industrialSearch = searchArguments.find(args=>args[0]==='Промышленная улица' && args[2]==='Белоусовка');
 assert.ok(industrialSearch,'the selected street is sent as a structured Photon query with locality separated');
 assert.deepEqual(industrialSearch[1],{lat:industrial.lat,lon:industrial.lon});
 assert.deepEqual(localSearchCenter,{lat:industrial.lat,lon:industrial.lon},'the OSM anchor biases address lookup');
 assert.deepEqual(mapViews.at(-1),[[industrial.lat,industrial.lon],17],'the map is centered on the selected local reference');
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,null,'an OSM anchor never becomes a pickup or destination coordinate');
 // Settlement autocomplete is attached to the active address field and shared by origin/destination.
 const glubokoe = photonPoint({geometry:{coordinates:[82.3,50.1]},properties:{osm_key:'place',osm_value:'village',name:'Глубокое',countrycode:'KZ'}});
 const glubokoeStreet = photonPoint({geometry:{coordinates:[82.31,50.11]},properties:{city:'Белоусовка',street:'Глухая',housenumber:'5',countrycode:'KZ'}});
 const oskemen = photonPoint({geometry:{coordinates:[82.0,49.9]},properties:{osm_key:'place',osm_value:'city',name:'Өскемен',countrycode:'KZ'}});
 search=async query=>query.startsWith('Глу')?[glubokoe,glubokoeStreet]
   :query.startsWith('Өск')?[oskemen]
   :[];
 get('bookingFrom').click();
 get('bookingSearchCity').value='Белоусовка';
 get('bookingSearchInput').value='Глу';
 get('bookingSearchInput').dispatchEvent(new window.Event('input',{bubbles:true}));
 await new Promise(resolve=>setTimeout(resolve,900));
 assert.ok(searchArguments.some(args=>args[0]==='Глу' && args[2]==='Белоусовка'),'address search must run independently; queries: '+JSON.stringify(searchArguments));
 assert.equal(get('bookingCitySuggestions').hidden,false,'settlement hints appear under the active Откуда field');
 assert.equal(get('bookingCitySuggestions').querySelector('.booking-city-suggestion strong').textContent,'Глубокое');
 assert.equal(get('bookingCitySuggestions').querySelector('.booking-city-suggestion small').textContent,'Населённый пункт');
 assert.equal(get('bookingSearchResults').hidden,false,'street search runs at the same time as settlement suggestions');
 assert.match(get('bookingSearchResults').textContent,/Глухая/,'the matching street result remains visible alongside the settlement hint');
 assert.equal(get('bookingSuggestionsPanel').hidden,false,'both result types share one dropdown panel');
 assert.ok(searchArguments.some(args=>args[0]==='Глу' && args[2]==='Белоусовка'),'address lookup is not suppressed by settlement matches');
 get('bookingCitySuggestions').firstElementChild.dispatchEvent(new window.Event('pointerdown',{bubbles:true,cancelable:true}));
 assert.equal(get('bookingPicker').hidden,true);
 assert.equal(window.bookingScreen.orderRoute('taxi').from.city,'Глубокое');
 assert.equal(window.bookingScreen.orderRoute('taxi').from.lat,50.1);
 get('bookingTo').click();
 get('bookingSearchInput').value='Өск';
 get('bookingSearchInput').dispatchEvent(new window.Event('input',{bubbles:true}));
 await new Promise(resolve=>setTimeout(resolve,650));
 assert.equal(get('bookingCitySuggestions').hidden,false,'the same hints appear under the active Куда field');
 assert.equal(get('bookingCitySuggestions').querySelector('.booking-city-suggestion strong').textContent,'Усть-Каменогорск','Kazakh alias resolves to the canonical settlement');
 get('bookingCitySuggestions').firstElementChild.dispatchEvent(new window.Event('pointerdown',{bubbles:true,cancelable:true}));
 assert.equal(window.bookingScreen.orderRoute('taxi').to.city,'Усть-Каменогорск');
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,49.9);
 get('bookingPickerBack').click();
 await new Promise(resolve=>setTimeout(resolve,600)); // Let the debounced search observe the closed picker before jsdom teardown.
 console.log('PASS: slow geocoder, concurrent settlement/street autocomplete, shared dropdown, exact GPS/map points, no-address fallback, partial search results, Kazakh search and manual input races');
} finally {dom.window.close();}
