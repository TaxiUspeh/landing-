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
 assert.equal(get('bookingFromValue').textContent,'Гвардейская көшесі','local reverse geocoding is preferred to Photon');
 assert.equal(get('bookingDetails').value,'','local reverse lookup reports the street without guessing a house number');
 assert.equal(window.bookingScreen.orderRoute('taxi').from.lat,50.1301,'GPS coordinate is not replaced with geocoder centroid');
 // Local reverse lookup returns the nearest street while preserving the exact GPS coordinate.
 reverse=async()=>[settlement];get('bookingLocate').click();
 await window.bookingScreen.onLocation({coords:{latitude:50.131,longitude:82.531,accuracy:20}});
 assert.equal(get('bookingFromValue').textContent,'Чапаев көшесі');
 assert.equal(get('bookingCity').textContent,'Белоусовка');
 assert.match(get('bookingLocationStatus').textContent,/дом и подъезд/);
 // A failed GPS reverse lookup still preserves the exact coordinates for the order.
 reverse=async()=>{throw new Error('offline');};get('bookingLocate').click();
 await window.bookingScreen.onLocation({coords:{latitude:50.16,longitude:82.55,accuracy:20}});
 assert.match(get('bookingFromValue').textContent,/Точка на карте:/);
 assert.equal(window.bookingScreen.orderRoute('taxi').from.lat,50.16);
 reverse=async()=>[settlement];
 const center={lat:50.132,lng:82.532};
 const marker={addTo(){return this;},setLatLng(){return this;}};
 window.L={marker:()=>marker,divIcon:()=>({})};
 window.simMap={getCenter:()=>center,invalidateSize(){},setView(...args){mapViews.push(args);},removeLayer(){},fitBounds(){},off(){},on(){}};
 const pick=async()=>{get('bookingTo').click();get('bookingOnMap').click();get('bookingPickConfirm').click();await flush();await flush();};
 await pick();
 assert.equal(get('bookingToValue').textContent,'Центральная көшесі, Белоусовка');
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,center.lat);
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lon,center.lng);
 // Empty directory responses and network failures still leave map ordering available.
 center.lat=50.16;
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
 assert.equal(get('bookingSearchResults').children.length,1,'local result is returned without Photon');
 assert.equal(calls.length,0,'a local street match must not call Photon');
 get('bookingSearchResults').firstElementChild.click();assert.match(get('bookingToValue').textContent,/Жукова/);
 // Broader search can recover from a failed locality query; Kazakh input is preserved.
 search=(query,center,selectedCity)=>selectedCity==='Белоусовка'?Promise.reject(new Error('offline')):Promise.resolve([{...street,address:'Чапаева көшесі',street:'Чапаева көшесі',house:''}]);
 get('bookingTo').click();get('bookingSearchCity').value='Белоусовка';get('bookingSearchInput').value='Неизвестная көшесі';get('bookingSearchButton').click();await flush();await flush();
 assert.equal(get('bookingSearchResults').children.length,1);assert.equal(calls.at(-1),'Неизвестная көшесі, Белоусовка, Казахстан');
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
 assert.equal(calls.includes('Перекрёсток'),false,'a local place match must not call Photon');
 assert.equal(get('bookingSearchResults').children.length,1,'local place appears as a selectable address result');
 get('bookingSearchResults').firstElementChild.click();
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,BELOUSOVKA_LOCAL_GEO.anchors.find(item=>item.name==='Перекрёсток').lat,'selected local place coordinates are used for routing');
 // Local street anchors resolve approximate coordinates for route calculation.
 const industrial = BELOUSOVKA_LOCAL_GEO.anchors.find(item => item.name === 'Промышленная улица');
 assert.ok(industrial,'the source OSM anchor is present');
 get('bookingTo').click();
 get('bookingSearchCity').value='Белоусовка';
 get('bookingSearchInput').value='Промыш';
 get('bookingSearchInput').dispatchEvent(new window.Event('input',{bubbles:true}));
 assert.match(get('bookingCatalogSuggestions').textContent,/Промышленная улица/);
 search=async()=>[];
 get('bookingCatalogSuggestions').firstElementChild.click();
 await flush();await flush();
 assert.equal(calls.includes('Промышленная улица'),false,'a local street match must not call Photon');
 assert.equal(get('bookingSearchResults').children.length,1,'local street appears as a selectable address result');
 get('bookingSearchResults').firstElementChild.click();
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,industrial.lat,'the selected local street coordinate is available to routing');
 assert.deepEqual(mapViews.at(-1),[[industrial.lat,industrial.lon],17],'the map is centered on the selected local reference');

 // A local Belousovka street also resolves when the optional city field is blank.
 // Both debounced search paths must recognize the local street and avoid Photon.
 const callsBeforeLocalPrefix = calls.length;
 get('bookingTo').click();
 get('bookingSearchCity').value='';
 get('bookingSearchInput').value='Юби';
 get('bookingSearchInput').dispatchEvent(new window.Event('input',{bubbles:true}));
 await new Promise(resolve=>setTimeout(resolve,650));
 assert.equal(get('bookingSearchCity').value,'Белоусовка','local street name infers its known settlement when city is omitted');
 assert.equal(calls.length,callsBeforeLocalPrefix,'local street prefix must not trigger Photon address or settlement search');
 assert.equal(get('bookingSearchResults').children.length,1,'local street prefix resolves to a selectable street result');
 const yubileynayaStreet = BELOUSOVKA_LOCAL_GEO.anchors.find(item => item.type === 'street' && item.name === 'Юбилейная улица');
 assert.ok(yubileynayaStreet,'the local street anchor is present');
 const callsBeforeCarCity = calls.length;
 assert.equal(await window.bookingScreen.modeledCarCity({lat:yubileynayaStreet.lat,lon:yubileynayaStreet.lon}), 'Белоусовка',
   'simulated delivery car locality is resolved from the local reverse-geocoding layer');
 assert.equal(calls.length,callsBeforeCarCity,'local simulated-car locality must not call Photon');

 get('bookingSearchResults').firstElementChild.click();
 assert.match(get('bookingToValue').textContent,/Юби/,'the customer-entered address text is preserved');
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,yubileynayaStreet.lat,'the local street coordinate is passed to routing');
 // Duplicate OSM objects at one street + house are one customer-facing address.
 const houseModule = await import('../../data/belousovka-house-search.js');
 const yubileynaya = houseModule.findBelousovkaHouseSuggestions('Юбилейная, 12')[0];
 assert.equal(yubileynaya.candidateCount,6,'all source OSM records remain available internally');
 assert.equal(yubileynaya.primaryCandidate.building,'apartments','routing prefers the building geometry over organization address nodes');
 const callsBeforeHouse = calls.length;
 get('bookingTo').click();
 get('bookingSearchCity').value='Белоусовка';
 get('bookingSearchInput').value='Юбилейная12';
 get('bookingSearchButton').click();
 await flush();await flush();
 assert.equal(calls.length,callsBeforeHouse,'a local house match must not call Photon');
 assert.equal(get('bookingPicker').hidden,true,'an exact local house address is applied directly without a candidate list or map confirmation');
 assert.equal(get('bookingToValue').textContent,'Юбилейная көшесі, 12, Белоусовка');
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lat,yubileynaya.primaryCandidate.lat);
 assert.equal(window.bookingScreen.orderRoute('taxi').to.lon,yubileynaya.primaryCandidate.lon);
 assert.equal(get('bookingCatalogSuggestions').textContent.includes('Вариант'),false,'duplicate OSM records are never exposed as customer choices');
 // Origin street + house is presented and edited as one address line.
 const callsBeforeOriginHouse = calls.length;
 get('bookingFrom').click();
 get('bookingSearchCity').value = 'Белоусовка';
 get('bookingSearchInput').value = 'Юбилейная12';
 get('bookingSearchButton').click();
 await flush(); await flush();
 assert.equal(calls.length, callsBeforeOriginHouse, 'local origin house lookup must not call Photon');
 assert.equal(get('bookingPicker').hidden, true, 'exact origin house is applied directly');
 assert.equal(get('bookingFromValue').textContent, 'Юбилейная көшесі, 12', 'street and house are displayed together');
 assert.equal(get('bookingDetails').value, '12', 'house number remains available to the legacy order fields');
 assert.equal(get('bookingDetails').hidden, true, 'the separate house field is no longer shown');
 get('bookingFrom').click();
 assert.equal(get('bookingSearchInput').value, 'Юбилейная көшесі, 12', 'editing reopens with the complete address');
 get('bookingPickerBack').click();
 // Entrance information can remain in the same address line without losing structured order fields.
 get('bookingFrom').click();
 get('bookingSearchCity').value = 'Белоусовка';
 get('bookingSearchInput').value = 'Юбилейная, 12, подъезд 2';
 get('bookingSearchButton').click();
 await flush(); await flush();
 assert.equal(get('bookingPicker').hidden, true, 'house plus entrance is resolved from the local address catalog');
 assert.equal(get('bookingFromValue').textContent, 'Юбилейная көшесі, 12, подъезд 2');
 assert.equal(get('taxiHouse').value, '12', 'house number remains in the legacy structured field');
 assert.equal(get('taxiApt').value, '2', 'entrance remains in the legacy structured field');
 // Intermediate stops use the same no-punctuation street + house parser.
 const callsBeforeStopHouse = calls.length;
 get('bookingAddStop').click();
 get('bookingSearchCity').value = 'Белоусовка';
 get('bookingSearchInput').value = 'Юбилейная12';
 get('bookingSearchButton').click();
 await flush(); await flush();
 assert.equal(calls.length, callsBeforeStopHouse, 'local intermediate house lookup must not call Photon');
 assert.equal(window.bookingScreen.orderRoute('taxi').stops[0].address, 'Юбилейная көшесі, 12', 'intermediate stop stores the street while retaining house data in the shared address flow');
 assert.equal(window.bookingScreen.orderRoute('taxi').stops[0].lat, yubileynaya.primaryCandidate.lat);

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
