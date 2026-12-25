import { soberFareDescription, soberFareForPrice } from './sober-fare.js?v=74';
import { taxiRoute } from './taxi-api.js?v=1';
import { hasCoordinates, coordinatePoint, addressCoordinates, routeCoordinates } from './booking-route.js?v=78';
import { createPriceControl } from './customer-price-control.js?v=79';
import { DEFAULT_CUSTOMER_PRICING, adjustedDeliveryMinimum, priceLabel } from './customer-pricing.js?v=79';
import { deliveryCityKey, deliveryPickupMode } from './delivery-pricing.js?v=82';
import { createBookingSheet } from './booking-sheet.js?v=54';
import { categoryForService, categoryCaption } from './vehicle-categories.js?v=78';
import { BOOKING_SERVICES, normalizeCity, parseHouseDetails, mergeHouseDetails, addressWithCity, serviceWishes, createGeocoder, resolveManualAddress, selectManualAddress } from './booking-core.js?v=91';
import { findBelousovkaSuggestions } from './data/belousovka-catalog.js?v=3';
import { BELOUSOVKA_LOCAL_GEO, findBelousovkaGeoSuggestions, findGeoAnchorsForCatalogEntry, isBelousovkaGeoCoordinate } from './data/local-geo.js?v=1';

export function initBookingScreen({ preview = false, geocoder = createGeocoder() } = {}) {
  const $ = id => document.getElementById(id);
  const overlay = $('mapModal');
  if (!overlay || window.bookingScreen) return;
  const originalOpen = window.openModal;
  const originalClose = window.closeModal;
  const mapElement = $('simulationMap');
  const mapMessage = $('mapOverlayText');
  const emptyPoint = () => ({ address: '', city: 'Белоусовка', lat: null, lon: null });
  const state = { mode: 'taxi', intercityKind: 'whole', category: 'taxi', from: emptyPoint(), to: emptyPoint(), stops: [], details: '', note: '', passengerCount: 5, service: BOOKING_SERVICES[0], channel: 'online', revision: 0 };
  let opened = false, returnFocus = null, pickerTarget = null, pickerRevision = 0;
  let bookingOrderStarted = false;
  let locating = false, initialLocationRequested = false, locationRevision = 0, searchRevision = 0;
  let selectedLocalGeoAnchor = null;
  let originRevision = 0, locationRequest = 0;
  let routeRevision = 0, routeLayer = null, routeMarkers = [], pickedPoint = null, pickMarker = null;
  let refreshQueued = false, submitting = false;
  const pointCache = new Map(), routeCache = new Map();
  const panels = new Map();
  const contacts = new Map();
  const sourcePointFields = ['taxiFrom', 'taxiTo', 'auctionFrom', 'auctionTo', 'cargoFrom', 'cargoTo', 'soberDriverFrom', 'soberDriverTo', 'assistanceAddress', 'deliveryAddress'];

  overlay.classList.add('booking-screen');
  overlay.setAttribute('aria-label', 'Заказ Такси Успех');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="booking-shell">
      <header class="booking-header">
        <button type="button" class="booking-icon-button" id="bookingClose" aria-label="Вернуться на главную"><i class="fas fa-arrow-left" aria-hidden="true"></i></button>
        <h2>Такси «Успех»</h2>
        <button type="button" class="booking-icon-button" id="bookingHistory" aria-label="История заказов"><i class="fas fa-history" aria-hidden="true"></i></button>
      </header>
      <div class="booking-body" id="bookingBody">
        <div class="booking-map" id="bookingMapHost">
          <button type="button" class="booking-icon-button booking-location" id="bookingLocate" aria-label="Моё местоположение"><i class="fas fa-location-arrow" aria-hidden="true"></i></button>
          <button type="button" class="booking-pick-confirm" id="bookingPickConfirm" hidden>Передвиньте карту и нажмите здесь</button>
          <a class="booking-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap · поиск Photon</a>
        </div>
        <section class="booking-sheet" aria-label="Маршрут и услуга">
          <button type="button" id="bookingGrip" class="booking-grip" aria-controls="bookingScroll" aria-label="Свернуть поля и увеличить карту" aria-expanded="true"><span>Больше карты · потяните вниз</span></button>
          <div class="booking-scroll" id="bookingScroll">
            <div id="bookingIntercitySwitch" class="intercity-switch" role="group" aria-label="Межгород" hidden><button type="button" id="bookingIntercityWhole" aria-pressed="true">Машина целиком</button><button type="button" id="bookingIntercitySeats" aria-pressed="false">Попутки · по местам</button></div>
            <section id="carpoolClient" hidden></section>
            <div id="bookingCommon">
              <button type="button" class="booking-city" id="bookingCity"><i class="fas fa-map-marker-alt" aria-hidden="true"></i><span>Белоусовка</span><i class="fas fa-chevron-down" aria-hidden="true"></i></button>
              <div class="booking-address">
                <button type="button" class="booking-address-button" id="bookingFrom"><span class="booking-marker">А</span><span class="booking-address-copy"><small id="bookingFromLabel">Откуда</small><strong id="bookingFromValue">Укажите место подачи</strong></span></button>
                <button type="button" class="booking-icon-button" id="bookingAddStop" aria-label="Добавить остановку">+</button>
              </div>
              <input id="bookingDetails" type="hidden" value="">
              <div id="bookingStops"></div>
              <div class="booking-address" id="bookingToRow">
                <button type="button" class="booking-address-button" id="bookingTo"><span class="booking-marker booking-marker-destination">Б</span><span class="booking-address-copy"><small>Куда</small><strong id="bookingToValue">Укажите адрес назначения</strong></span></button>
                <button type="button" class="booking-icon-button" id="bookingSwap" aria-label="Поменять адреса местами"><i class="fas fa-exchange-alt" aria-hidden="true"></i></button>
              </div>
              <p id="bookingLocationStatus" class="booking-status" role="status"></p>
              <div id="bookingServices" class="booking-service-groups">
                <div id="bookingServiceTypes" class="booking-types" role="group" aria-label="Услуга">
                  <button type="button" class="booking-service" id="bookingTaxiType" aria-pressed="true">Такси</button>
                  <button type="button" class="booking-service" id="bookingMoreToggle" aria-expanded="false" aria-controls="bookingMoreServices">Ещё</button>
                </div>
                <div id="bookingCarCategories" class="booking-categories" role="group" aria-label="Категория автомобиля"></div>
                <p id="bookingModeLabel" class="booking-mode" hidden></p>
                <div id="bookingMoreServices" class="booking-more-services" role="group" aria-label="Другие услуги" hidden></div>
              </div>
              <p id="bookingServiceHelp" class="booking-help"></p>
              <button type="button" id="bookingAnyStore" class="booking-any-store" aria-pressed="false" hidden>Купить в любом магазине</button>
              <label id="bookingPassengerCountField" class="booking-passenger-count" hidden>Количество пассажиров<input id="bookingPassengerCount" type="number" inputmode="numeric" min="1" max="8" step="1" value="5" required><small>Стоимость указана за автомобиль целиком.</small></label>
            </div>
            <div id="bookingPanels"></div>
            <details id="bookingExtras" class="booking-extras"><summary>Пожелания</summary>
              <label for="bookingNote" class="booking-detail-label">Примечание к заказу</label>
              <textarea id="bookingNote" rows="2" class="booking-detail booking-note" maxlength="400" placeholder="Например: встречайте у второго подъезда"></textarea>
            </details>
            <p id="bookingStatus" class="booking-status" role="alert"></p>
          </div>
        </section>
          <footer class="booking-footer" id="bookingFooter">
            <div class="booking-price-row">
              <div class="booking-price-content"><span class="booking-price-caption" id="bookingPriceCaption">Примерная стоимость</span><div class="booking-price" id="bookingPrice">Укажите маршрут</div></div>
            </div>
            <p id="bookingRouteSummary" class="booking-route-summary" hidden aria-live="polite"></p>
            <details id="bookingDeliveryCalculation" class="booking-price-breakdown" hidden><summary>Как рассчитана стоимость</summary><p></p></details>
            <p id="bookingPriceReason" class="booking-price-reason" hidden></p>
            <div class="booking-actions" role="group" aria-label="Оформить заказ">
              <button type="button" class="booking-submit" id="bookingSubmit">Заказать онлайн</button>
            </div>
            <div id="bookingCustomerPrice" hidden></div><button type="button" id="bookingRetryPrice" class="customer-price-toggle" hidden>Повторить расчёт</button><a id="bookingPriceHelp" class="booking-price-help" hidden>Связаться с диспетчером</a>
          </footer>
      </div>
      <section class="booking-picker" id="bookingPicker" aria-label="Выбор адреса" hidden>
        <div class="booking-picker-heading"><button type="button" id="bookingPickerBack" class="booking-icon-button" aria-label="Назад к заказу">‹</button><h3 id="bookingPickerTitle">Куда</h3><button type="button" id="bookingOnMap" class="booking-city">На карте</button></div>
        <label for="bookingSearchCity">Город или посёлок (если известен)</label><div class="booking-city-autocomplete"><input id="bookingSearchCity" list="bookingCityList" autocomplete="off" maxlength="100"><datalist id="bookingCityList"></datalist></div>
        <label for="bookingSearchInput">Улица и номер дома или населённый пункт</label><div class="booking-settlement-autocomplete"><div class="booking-search-row"><input id="bookingSearchInput" autocomplete="off" maxlength="200" placeholder="Например: Юбилейная, 12" enterkeyhint="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="bookingSuggestionsPanel"><button type="button" id="bookingSearchButton">Найти</button></div>
          <div id="bookingSuggestionsPanel" class="booking-suggestions-panel" hidden>
            <div id="bookingCitySuggestions" class="booking-city-suggestions" role="listbox" hidden></div>
            <div id="bookingCatalogSuggestions" class="booking-catalog-suggestions" aria-label="Местные улицы и магазины" hidden></div>
            <div id="bookingSearchResults" aria-label="Найденные адреса" hidden></div>
          </div>
        </div>
        <p id="bookingSearchStatus" class="booking-status" role="status">Введите адрес или выберите точку на карте.</p>
        <button type="button" class="booking-picker-done" id="bookingPickerAnyStore" hidden>Купить в любом магазине</button>
        <button type="button" class="booking-picker-done" id="bookingManualAddress">Использовать введённый адрес</button>
      </section>
    </div>`;
  $('bookingMapHost').prepend(mapElement, mapMessage);

  function trackBookingOrderStart(event) {
    if (!event.isTrusted || bookingOrderStarted) return;
    if (!event.target?.matches?.('input, select, textarea')) return;
    if (typeof window.gtag !== 'function') return;

    bookingOrderStarted = true;
    window.gtag('event', 'taxi_order_start', {
      service_type: state.service.form || 'taxi'
    });
  }

  overlay.addEventListener('input', trackBookingOrderStart, true);
  overlay.addEventListener('change', trackBookingOrderStart, true);
  const customerPrice = createPriceControl({ host: $('bookingCustomerPrice'), id: 'booking-offer', onChange: () => { refresh(); sheet?.expand(); } });
  window.getCustomerPriceOffer = service => service === state.service.form && customerPrice.valid() ? customerPrice.value() : null;
  window.getCustomerPriceSelection = service => service === state.service.form && customerPrice.valid()
    ? { amount: customerPrice.value(), calculatedPrice: customerPrice.calculated() } : null;
  window.addEventListener('customer-pricing-ready', queueRefresh);
  window.addEventListener('assistance-booking-ready', queueRefresh);
  window.addEventListener('cargo-booking-ready', queueRefresh);
  window.addEventListener('sober-booking-ready', queueRefresh);
  function onlineAvailable(service) { return service.online && (service.form !== 'soberDriver' || window.soberBookingReady === true) && (service.form !== 'cargo' || window.cargoBookingReady === true) && (service.form !== 'assistance' || (window.assistanceBookingReady === true && window.customerPricingReady === true && window.customerPriceSettings?.enabled === true && window.customerPriceSettings.maximumPrice >= 1500)); }
  function soberServiceHelp() { return (onlineAvailable(state.service) ? 'Перегон вашего автомобиля: 230 ₸/км, общий минимум 3 800 ₸. Подача и обратное такси считаются от базовой точки Белоусовки и включены в итог.' : 'Подключаем онлайн-заказ услуги. Пока позвоните диспетчеру.'); }
  function fareStateFor(service) { return service === 'taxi' ? window.getTaxiPriceState?.() : service === 'delivery' ? window.getDeliveryPriceState?.() : service === 'soberDriver' ? window.getSoberPriceState?.() : 'ready'; }
  $('bookingRetryPrice').onclick = () => { window.updateTaxiPrice?.(); window.updateDeliveryPrice?.(); window.updateSoberPrice?.(); };
  $('bookingPriceHelp').href = $('taxi-online-dispatcher-call').href;
  const sheet = createBookingSheet({ overlay, body: $('bookingBody'), map: $('bookingMapHost'), grip: $('bookingGrip'), content: $('bookingScroll'), footer: $('bookingFooter'), onResize: () => window.simMap?.invalidateSize({ pan: false }) });

  // Move the existing nodes, retaining Firebase references, validators and submit handlers.
  for (const key of new Set(BOOKING_SERVICES.map(service => service.form))) {
    const form = $(`${key}Form`);
    const panel = document.createElement('div');
    panel.className = 'booking-panel';
    panel.dataset.form = key;
    panel.hidden = key !== 'taxi';
    panel.append(form);
    const orderCard = $(`${key}-online-order-panel`);
    if (orderCard) panel.append(orderCard);
    $('bookingPanels').append(panel);
    panels.set(key, panel);
    // Hide only common address fields, the old price/buttons, and duplicated controls.
    for (const child of Array.from(form.children)) {
      if (sourcePointFields.some(id => child.contains($(id))) || child.contains($(`${key}-online-order-button`)) || child.querySelector('button[type="submit"]')) child.classList.add('booking-source-hidden');
    }
    form.noValidate = true; // Visible common fields are validated before invoking the legacy form.
    form.addEventListener('submit', event => {
      if (!opened) return;
      // Enter must use the same online flow as the visible order button.
      event.preventDefault();
      event.stopImmediatePropagation();
      void submit();
    }, true);
    for (const input of form.querySelectorAll('[required]')) {
      if (input.closest('.booking-source-hidden')) input.required = false;
    }
    const phone = $(`${key}CustomerPhone`);
    if (phone) {
      const contact = Array.from(form.children).find(child => child.contains(phone));
      contact?.classList.add('booking-contact');
      const fields = phone.closest('label').parentElement;
      fields.prepend(phone.closest('label'));
      const name = $(`${key}CustomerName`);
      if (name) name.closest('label').firstChild.textContent = 'Ваше имя (необязательно)';
      contact.firstElementChild.remove();
      const phoneLabel = phone.closest('label');
      const phoneDetails = document.createElement('details'); phoneDetails.className = 'booking-phone';
      const summary = document.createElement('summary');
      const caption = document.createElement('span'); caption.textContent = 'Телефон для связи';
      const number = document.createElement('strong'); const edit = document.createElement('span'); edit.textContent = 'Изменить'; edit.className = 'booking-contact-edit';
      summary.append(caption, number, edit); phoneDetails.append(summary, phoneLabel); fields.prepend(phoneDetails);
      let previousValue;
      const update = () => {
        const value = phone.value.trim();
        number.textContent = validPhone(value) ? value : 'Укажите номер';
        edit.textContent = validPhone(value) ? 'Изменить' : 'Заполнить';
        if (value !== previousValue && !phoneDetails.contains(document.activeElement)) phoneDetails.open = !validPhone(value);
        if (!validPhone(value)) phoneDetails.open = true;
        previousValue = value;
      };
      phone.addEventListener('input', () => { update(); refresh(); });
      phoneDetails.addEventListener('toggle', () => { if (!phoneDetails.open && !validPhone(phone.value)) phoneDetails.open = true; });
      contacts.set(key, { update, reveal: () => { phoneDetails.open = true; phone.focus(); } });
      update();
      if (name) {
        const nameDetails = document.createElement('details'); nameDetails.className = 'booking-name';
        const nameSummary = document.createElement('summary'); nameSummary.textContent = 'Ваше имя (необязательно)';
        nameDetails.append(nameSummary, name.closest('label')); fields.append(nameDetails);
      }
    }
  }
  $('taxiWishes').closest('section').classList.add('booking-source-hidden');
  Array.from($('deliveryForm').children).find(child => child.contains($('deliveryStore')))?.classList.add('booking-source-hidden');
  const preorderSection = Array.from($('taxiForm').children).find(child => child.contains($('taxiDateTime')));
  preorderSection.querySelector('button').hidden = true;
  $('preorderContent').classList.remove('hidden');
  const passengerSection = Array.from($('taxiForm').children).find(child => child.contains($('passengerPhone')));
  // Keep ordering for somebody else as an optional details section.
  passengerSection.querySelector('button').textContent = 'Заказать другому человеку';
  passengerSection.querySelector('button').classList.add('booking-passenger-toggle');
  $('bookingExtras').append(passengerSection);
  for (const field of passengerSection.querySelectorAll('input, select, textarea')) field.setAttribute('form', 'taxiForm');
  const initialCityOptions = Array.from($('taxiCitySelect').options).map(option => option.value || 'Белоусовка');
  for (const city of new Set(initialCityOptions)) { const option = document.createElement('option'); option.value = city; $('bookingCityList').append(option); }

  for (const service of BOOKING_SERVICES) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'booking-service'; button.dataset.bookingService = service.id;
    button.setAttribute('aria-pressed', String(service.id === state.service.id));
    button.innerHTML = `<i class="fas fa-${service.icon}" aria-hidden="true"></i><span>${service.label}</span>`;
    button.addEventListener('click', () => selectService(service.id));
    const target = ['taxi', 'wagon', 'minivan'].includes(service.id) ? 'bookingCarCategories' : ['delivery', 'auction'].includes(service.id) ? 'bookingServiceTypes' : 'bookingMoreServices';
    if (service.id === 'preorder') button.querySelector('span').textContent = 'Предзаказ';
    if (target === 'bookingServiceTypes') $('bookingServiceTypes').insertBefore(button, $('bookingMoreToggle'));
    else $(target).append(button);
  }

  const pointKey = (address, city) => `${normalizeCity(city || '')}|${address.trim()}`.toLowerCase();
  const currentPoint = target => target === 'from' ? state.from : target === 'to' ? state.to : state.stops[Number(target)];
  const setValue = (id, value) => { if ($(id)) $(id).value = value; };
  function setCity(id, city) {
    const select = $(id); if (!select) return;
    const normalized = normalizeCity(city);
    const value = normalized === 'Белоусовка' ? '' : normalized;
    if (!Array.from(select.options).some(option => option.value === value)) select.add(new Option(normalized, value));
    select.value = value;
  }
  function remember(point, address = point.address) {
    if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) pointCache.set(pointKey(address, point.city), { lat: point.lat, lon: point.lon });
  }
  function syncStops(containerId, taxi) {
    const container = $(containerId); container.replaceChildren();
    state.stops.forEach(point => {
      const row = document.createElement('div'); row.className = 'additional-stop-item';
      const input = document.createElement('input'); input.value = taxi ? point.address : addressWithCity(point); input.dataset.taxiStopAddress = '';
      row.append(input);
      if (taxi) { const select = document.createElement('select'); select.dataset.taxiStopCity = ''; select.add(new Option(point.city, point.city === 'Белоусовка' ? '' : point.city)); row.append(select); }
      container.append(row);
      remember(point);
    });
  }
  function deliveryRoutePoints() {
    if (!opened || state.service.form !== 'delivery') return [];
    const { house } = parseHouseDetails(state.details);
    return [state.from, ...state.stops, state.to].map((point, index) => {
      const extraHouse = index === 0 ? house : '';
      return { address: [point.address, extraHouse].filter(Boolean).join(', '), city: point.city,
        lat: point.lat, lon: point.lon };
    });
  }
  function sync({ calculate = true } = {}) {
    if (state.mode !== 'preorder' || state.service.form !== 'taxi') $('taxiDateTime').value = '';
    const { house, entrance } = parseHouseDetails(state.details);
    setValue('taxiFrom', state.from.address); setValue('taxiTo', state.to.address);
    setValue('taxiHouse', house); setValue('taxiApt', entrance);
    setCity('taxiFromCitySelect', state.from.city); setCity('taxiCitySelect', state.to.city);
    setValue('taxiWishes', serviceWishes(state.note, state.service.form === 'taxi' ? BOOKING_SERVICES.find(item => item.id === state.category) : state.service));
    remember(state.from); remember(state.to);
    syncStops('additionalStops', true); syncStops('additionalStopsAuction', false);
    for (const key of ['auction', 'cargo', 'soberDriver']) {
      setValue(`${key}From`, addressWithCity(state.from)); setValue(`${key}To`, addressWithCity(state.to));
      setValue(`${key}House`, house); setValue(`${key}Apt`, entrance);
    }
    setValue('assistanceAddress', addressWithCity(state.from)); setValue('assistanceHouse', house); setValue('assistanceApt', entrance);
    setValue('deliveryAddress', state.to.address); setCity('deliveryCitySelect', state.to.city);
    setValue('deliveryHouse', ''); setValue('deliveryApt', '');
    const anyStore = state.service.form === 'delivery' && deliveryPickupMode(deliveryRoutePoints()[0]) === 'anyStore';
    setValue('deliveryStore', anyStore ? 'Любой магазин — выбирает водитель' : state.from.address ? addressWithCity(state.from, state.details) : '');
    $('bookingAnyStore').hidden = state.service.form !== 'delivery';
    $('bookingAnyStore').setAttribute('aria-pressed', String(anyStore));
    $('bookingAnyStore').textContent = anyStore ? 'Любой магазин · изменить' : 'Купить в любом магазине';
    $('bookingDetails').hidden = true;
    $('bookingFromValue').textContent = anyStore ? 'Любой магазин — выбирает водитель' : [state.from.address, state.details].filter(Boolean).join(', ') || 'Укажите место подачи';
    $('bookingFromLabel').textContent = state.service.form === 'delivery' ? 'Откуда забрать' : state.service.form === 'assistance' ? 'Где нужна помощь' : 'Откуда';
    $('bookingToValue').textContent = state.to.address ? addressWithCity(state.to) : 'Укажите адрес назначения';
    $('bookingCity').querySelector('span').textContent = state.from.city || 'Выберите населённый пункт';
    $('bookingDetails').value = state.details;
    $('bookingNote').value = state.note;
    const singleAddress = state.service.form === 'assistance';
    $('bookingToRow').hidden = singleAddress;
    $('bookingSwap').hidden = singleAddress || anyStore;
    $('bookingAddStop').hidden = singleAddress;
    $('bookingAddStop').disabled = state.stops.length >= 3;
    $('bookingStops').hidden = singleAddress;
    renderStops();
    if (calculate) { window.updateTaxiPrice?.(); window.updateDeliveryPrice?.(); window.updateSoberPrice?.(); window.updateCargoPrice?.(); }
    refresh();
  }
  function renderStops() {
    $('bookingStops').replaceChildren();
    state.stops.forEach((point, index) => {
      const row = document.createElement('div'); row.className = 'booking-address';
      const button = document.createElement('button'); button.type = 'button'; button.className = 'booking-address-button';
      const mark = document.createElement('span'); mark.className = 'booking-marker'; mark.textContent = String(index + 1);
      const copy = document.createElement('span'); copy.className = 'booking-address-copy';
      const label = document.createElement('small'); label.textContent = `Остановка ${index + 1}`;
      const text = document.createElement('strong'); text.textContent = addressWithCity(point) || 'Укажите промежуточный адрес';
      copy.append(label, text); button.append(mark, copy); button.onclick = () => openPicker(index);
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'booking-icon-button'; remove.textContent = '×'; remove.setAttribute('aria-label', `Удалить остановку ${index + 1}`);
      remove.onclick = () => { state.stops.splice(index, 1); changed(); };
      row.append(button, remove); $('bookingStops').append(row);
    });
  }
  function changed() { state.revision++; $('bookingStatus').textContent = ''; sync(); void drawRoute(); }

  function selectService(id) {
    const selected = BOOKING_SERVICES.find(service => service.id === id) || BOOKING_SERVICES[0];
    if (state.service.form === 'delivery' && selected.form !== 'delivery' && deliveryPickupMode(deliveryRoutePoints()[0]) === 'anyStore') {
      state.from = { ...emptyPoint(), city: state.from.city }; state.details = '';
    }
    if (['taxi', 'wagon', 'minivan'].includes(selected.id)) {
      if (state.service.form !== 'taxi') state.mode = 'taxi';
      state.category = selected.id;
      state.service = BOOKING_SERVICES.find(service => service.id === state.mode) || BOOKING_SERVICES[0];
    } else {
      state.service = selected;
      if (selected.form === 'taxi') state.mode = selected.id;
    }
    const taxi = state.service.form === 'taxi';
    state.channel = 'online';
    for (const [key, panel] of panels) panel.hidden = key !== state.service.form;
    for (const button of $('bookingServices').querySelectorAll('[data-booking-service]')) {
      const key = button.dataset.bookingService;
      const pressed = ['taxi', 'wagon', 'minivan'].includes(key) ? taxi && key === state.category : key === state.service.id;
      button.setAttribute('aria-pressed', String(pressed));
    }
    $('bookingTaxiType').setAttribute('aria-pressed', String(taxi));
    $('bookingCarCategories').hidden = !taxi;
    $('bookingMoreServices').hidden = true;
    $('bookingMoreToggle').setAttribute('aria-expanded', 'false');
    $('bookingMoreToggle').setAttribute('aria-pressed', String(!['taxi','delivery','auction'].includes(state.service.id)));
    $('bookingModeLabel').hidden = !taxi || state.mode === 'taxi';
    $('bookingModeLabel').textContent = state.mode === 'preorder' ? 'Предзаказ · выберите дату и время ниже' : 'Межгород · укажите город назначения';
    const minivan = taxi && state.category === 'minivan';
    $('bookingPassengerCountField').hidden = !minivan;
    $('bookingPassengerCount').disabled = !minivan;
    passengerSection.hidden = !taxi;
    const scheduled = taxi && state.mode === 'preorder';
    preorderSection.hidden = !scheduled;
    $('taxiDateTime').required = scheduled;
    $('taxiDateTime').disabled = !scheduled;
    if (!scheduled) {
      if ($('taxiDateTime').value) $('taxiDateTime').dataset.draft = $('taxiDateTime').value;
      $('taxiDateTime').value = '';
    } else {
      $('taxiDateTime').value = $('taxiDateTime').value || $('taxiDateTime').dataset.draft || '';
      const local = new Date(Date.now() + 60000); local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
      $('taxiDateTime').min = local.toISOString().slice(0, 16);
    }
    const key = state.service.id;
    $('bookingServiceHelp').textContent = taxi && ['wagon','minivan'].includes(state.category) ? categoryCaption(state.category) + ' к стоимости легкового автомобиля.' : key === 'delivery' ? 'Укажите адрес доставки и список товаров. Можно выбрать любой магазин; для посылки нужен адрес получения.' : key === 'assistance' ? 'Укажите место и тип помощи. Предложите цену от 1 500 ₸ — водитель примет заявку на указанную сумму. Можно написать адрес вручную или выбрать точку на карте.' : key === 'cargo' ? 'Первый час — 6 000 ₸: дорога и время погрузки включены. После часа — 250 ₸/км. Итоговую стоимость подтвердит диспетчер.' : key === 'soberDriver' ? soberServiceHelp() : key === 'auction' ? 'Предложите цену и выберите водителя из ответивших.' : !onlineAvailable(state.service) ? 'Онлайн-заказ этой услуги пока недоступен.' : '';
    contacts.get(state.service.form)?.update();
    changed();
  }
  function validPhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15;
  }
  function missingRoute() {
    return !state.from.address || (state.service.form !== 'assistance' && (!state.to.address || state.stops.some(point => !point.address)));
  }
  function renderMapStatus() {
    // Public driver availability is not exposed by Firestore. Animation is not availability.
    const status = $(`${state.service.form}-online-order-status`)?.textContent.trim();
    const message = `${activeCard() ? status || 'Ваш заказ' : 'Подбор водителя после заказа'} · Онлайн-машины · движение смоделировано`;
    if (mapMessage.textContent !== message) mapMessage.textContent = message;
  }
  function activeCard() {
    const card = $(`${state.service.form}-online-order-panel`);
    return card && !card.classList.contains('hidden');
  }
  function refresh() {
    const service = state.service;
    if (service.form === 'soberDriver') $('bookingServiceHelp').textContent = soberServiceHelp();
    const hasCard = activeCard();
    const shared = state.mode === 'intercity' && state.service.form === 'taxi' && state.intercityKind === 'seats';
    $('bookingIntercitySwitch').hidden = state.mode !== 'intercity' || state.service.form !== 'taxi';
    $('bookingIntercityWhole').setAttribute('aria-pressed', String(!shared));
    $('bookingIntercitySeats').setAttribute('aria-pressed', String(shared));
    $('carpoolClient').hidden = !shared;
    overlay.classList.toggle('carpool-mode', shared);
    $('bookingPanels').hidden = shared;
    $('bookingCommon').hidden = hasCard || shared;
    if (shared) { $('bookingFooter').hidden = true; $('bookingExtras').hidden = true; $('bookingStatus').hidden = true; sheet.setEnabled(false); return; }
    $('bookingStatus').hidden = false;
    $('bookingFooter').hidden = hasCard;
    $('bookingExtras').hidden = hasCard;
    contacts.get(service.form)?.update();
    const contact = panels.get(service.form).querySelector('.booking-contact');
    if (contact) contact.hidden = !onlineAvailable(service);
    $('bookingSubmit').hidden = false;
    sheet.setEnabled(!hasCard && !overlay.classList.contains('booking-picking'));
    const onlineButton = $(`${service.form}-online-order-button`);
    const fareState = fareStateFor(service.form);
    const awaitingFare = fareState === 'pending';
    const unknownFare = fareState === 'unavailable' || (fareState === 'incomplete' && !missingRoute());
    const calculated = service.form === 'taxi' ? window.getTaxiFareForOrder?.()?.priceMax ?? null : service.form === 'delivery' ? window.getDeliveryFareForOrder?.()?.priceAmount ?? null : service.form === 'soberDriver' ? window.getSoberFareForOrder?.()?.priceAmount ?? null : null;
    const offerAvailable = window.customerPricingReady && window.customerPriceSettings?.enabled && ['taxi', 'delivery', 'soberDriver', 'assistance'].includes(service.form) && !missingRoute();
    const baseCustomerPriceSettings = window.customerPriceSettings || DEFAULT_CUSTOMER_PRICING;
    const fallbackDeliveryMultiplier = service.form === 'delivery' && calculated === null
      ? Math.max(1, window.getCurrentPriceAdjustment?.()?.multiplier || 1) : 1;
    const adjustedMinimum = adjustedDeliveryMinimum(baseCustomerPriceSettings, fallbackDeliveryMultiplier);
    const customerPriceConfig = adjustedMinimum !== null && service.form === 'delivery' && calculated === null
      ? { ...baseCustomerPriceSettings, deliveryMinimum: adjustedMinimum } : baseCustomerPriceSettings;
    customerPrice.update({ visible: offerAvailable, service: service.form, calculated, config: customerPriceConfig, key: JSON.stringify([state.from, state.to, state.stops, service.form, state.category, state.passengerCount, state.details, service.form === 'assistance' ? $('assistanceType').value : null]) });
    const hasOffer = offerAvailable && customerPrice.valid();
    const offerInvalid = offerAvailable && customerPrice.active() && !hasOffer;
    const selectedPrice = hasOffer ? customerPrice.value() : calculated;
    const busy = submitting || (state.channel === 'online' && onlineButton?.disabled);
    $('bookingExtras').inert = Boolean(busy && !hasCard);
    renderMapStatus();
    $('bookingCommon').inert = Boolean(busy);
    $('bookingPanels').inert = Boolean(busy && !hasCard);
    $('bookingCustomerPrice').inert = Boolean(busy);
    $('bookingRetryPrice').disabled = Boolean(busy);
    $('bookingSubmit').hidden = (awaitingFare || unknownFare) && !hasOffer;
    $('bookingSubmit').disabled = !onlineAvailable(service) || busy || (!offerAvailable && (awaitingFare || unknownFare)) || !onlineButton || onlineButton.classList.contains('hidden') || overlay.classList.contains('booking-picking');
    $('bookingSubmit').textContent = !onlineAvailable(service) ? 'Онлайн-заказ пока недоступен' : submitting ? 'Оформляем…' : missingRoute() ? (service.form === 'delivery' && !state.from.address && state.to.address ? 'Указать место получения' : 'Указать маршрут') : awaitingFare && !hasOffer ? 'Рассчитываем стоимость…' : unknownFare && !hasOffer ? 'Предложите свою цену' : offerInvalid ? 'Укажите вашу цену' : !validPhone($(`${service.form}CustomerPhone`)?.value) ? 'Указать телефон' : service.form === 'assistance' && !hasOffer ? 'Указать цену от 1 500 ₸' : service.form === 'auction' ? 'Найти водителя' : selectedPrice ? `Заказать за ${priceLabel(selectedPrice)}` : 'Заказать онлайн';
    $('bookingPriceHelp').hidden = true;
    $('bookingRetryPrice').hidden = !unknownFare || awaitingFare;
    const deliveryFare = service.form === 'delivery' ? (window.getDeliveryEstimate?.() || window.getDeliveryFareForOrder?.()) : null;
    const full = service.form === 'delivery' ? state.to.address : state.from.address && (service.form === 'assistance' || state.to.address);
    const auctionAmount = Number($('auctionPrice').value);
    const auctionPriceText = Number.isSafeInteger(auctionAmount) && auctionAmount >= 500 && auctionAmount <= 1000000 ? priceLabel(auctionAmount) : 'Ваша цена';
    let price = service.form === 'taxi' ? $('taxiPriceEstimate').textContent : service.form === 'delivery' ? $('deliveryPriceEstimate').textContent : service.form === 'cargo' ? $('cargoTotalPrice').textContent : service.form === 'auction' ? auctionPriceText : service.form === 'assistance' ? 'от 1 500 ₸' : $('soberDriverPriceEstimate').textContent;
    if (deliveryFare) price = deliveryFare.amountText;
    if (hasOffer) price = priceLabel(selectedPrice);
    else if (awaitingFare) price = 'Рассчитываем стоимость…';
    else if (unknownFare) price = 'Не удалось рассчитать стоимость';
    $('bookingPrice').textContent = full ? price : 'Укажите адрес';
    $('bookingPrice').classList.toggle(
      'is-calculating',
      full && awaitingFare && !hasOffer && ['taxi', 'delivery', 'soberDriver'].includes(service.form)
    );
    $('bookingDeliveryCalculation').hidden = !full || !deliveryFare?.calculation;
    $('bookingDeliveryCalculation').querySelector('p').textContent = deliveryFare?.calculation || '';
    if (service.form === 'soberDriver' && full) {
      const description = soberFareDescription({ serviceType: 'soberDriver', priceAmount: selectedPrice, soberFare: soberFareForPrice(window.getSoberExpenses?.(), selectedPrice) });
      $('bookingDeliveryCalculation').hidden = !selectedPrice;
      $('bookingDeliveryCalculation').querySelector('p').textContent = description;
    }
    if (service.form === 'cargo' && full) {
      $('bookingDeliveryCalculation').hidden = false;
      $('bookingDeliveryCalculation').querySelector('p').textContent = $('cargoPriceNote').textContent;
    }
    $('bookingPriceReason').hidden = !full || !deliveryFare;
    $('bookingPriceReason').textContent = deliveryFare
      ? `${deliveryFare.reason}. ${deliveryFare.preview ? 'От случайной машины на карте (модель). Укажите место получения или выберите любой магазин.' : deliveryFare.anyStore ? 'Любой магазин. Расчёт от случайной машины на карте (модель). Товары оплачиваются отдельно.' : 'Один наибольший коэффициент. Товары оплачиваются отдельно.'}` : '';
    $('bookingPriceCaption').textContent = hasOffer ? 'Ваша цена' : service.form === 'assistance' ? 'Минимальная стоимость' : service.form === 'cargo' ? 'Предварительная стоимость' : service.form === 'auction' ? 'Предложение водителю' : service.form === 'taxi' ? 'Стоимость поездки' : service.form === 'delivery' ? (!state.from.address || deliveryFare?.preview ? 'Предварительная стоимость доставки' : 'Стоимость доставки') : 'Примерная стоимость';
  }
  function queueRefresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => { refreshQueued = false; refresh(); });
  }
  $('assistanceType').addEventListener('change', () => {
    const car = ['Подкачать колесо', 'Прикурить автомобиль'].includes($('assistanceType').value);
    $('carDetails').classList.toggle('hidden', !car);
    $('assistanceTask').required = $('assistanceType').value === 'Прочее поручение/помощь';
    queueRefresh();
  });
  const observer = new MutationObserver(queueRefresh);
  for (const id of ['taxiPriceEstimate', 'deliveryPriceEstimate', 'cargoTotalPrice', 'soberDriverPriceEstimate']) observer.observe($(id), { childList: true, subtree: true, characterData: true });
  for (const key of ['taxi', 'delivery', 'auction', 'soberDriver', 'cargo', 'assistance']) {
    observer.observe($(`${key}-online-order-panel`), { attributes: true, attributeFilter: ['class'] });
    observer.observe($(`${key}-online-order-status`), { childList: true, subtree: true, characterData: true });
    observer.observe($(`${key}-online-order-button`), { attributes: true, attributeFilter: ['disabled', 'class'] });
  }

  function revealField(field) {
    for (let node = field?.parentElement; node && node !== overlay; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
  }
  function showError(message, focus) { sheet.expand(); $('bookingStatus').textContent = message; revealField(focus); focus?.focus(); return false; }
  function validate() {
    $('bookingStatus').textContent = '';
    if (!state.from.address) { openPicker('from'); return showError('Укажите адрес отправления или точку на карте.'); }
    if (state.service.form !== 'assistance' && !state.to.address) { openPicker('to'); return showError('Укажите адрес назначения или точку на карте.'); }
    const missing = state.stops.findIndex(point => !point.address);
    if (state.service.form !== 'assistance' && missing >= 0) { openPicker(missing); return showError('Заполните остановку или удалите её.'); }
    if (state.service.form === 'taxi' && state.mode === 'preorder' && (!Number.isFinite(new Date($('taxiDateTime').value).getTime()) || new Date($('taxiDateTime').value) <= new Date())) return showError('Выберите будущую дату и время поездки.', $('taxiDateTime'));
    if (state.service.form === 'taxi' && state.category === 'minivan' && (!Number.isInteger(state.passengerCount) || state.passengerCount < 1 || state.passengerCount > 8)) return showError('Укажите от 1 до 8 пассажиров.', $('bookingPassengerCount'));
    const form = $(`${state.service.form}Form`);
    if (state.channel === 'online') {
      if (addressWithCity(state.from, state.details).length > 230 || (state.service.form !== 'assistance' && addressWithCity(state.to).length > 230)) return showError('Сократите адрес до 230 символов. Дополнительные указания можно написать в примечании.');
      if (state.service.form === 'delivery' && $('deliveryStore').value.length > 160) return showError('Сократите место получения до 160 символов.');
      if (state.service.form === 'delivery' && $('deliveryItems').value.length > 700) return showError('Сократите список товаров до 700 символов.', $('deliveryItems'));
    }
    const phone = $(`${state.service.form}CustomerPhone`);
    if (onlineAvailable(state.service) && !validPhone(phone?.value)) {
      contacts.get(state.service.form)?.reveal();
      return showError('Укажите корректный номер телефона.', phone);
    }
    const invalid = Array.from(form.elements).find(input => !input.disabled && !input.closest('.booking-source-hidden') && !input.closest('[hidden]') && typeof input.checkValidity === 'function' && !input.checkValidity());
    if (invalid) { sheet.expand(); revealField(invalid); invalid.reportValidity(); return false; }
    return true;
  }
  async function submit() {
    if (submitting || !onlineAvailable(state.service)) return;
    const onlineButton = $(`${state.service.form}-online-order-button`);
    if (!onlineButton || onlineButton.disabled || onlineButton.classList.contains('hidden')) return;
    state.channel = 'online';
    sheet.expand();
    if (!validate()) return;
    if (preview) { showError('Режим просмотра: адреса и услуга выбраны. Заказ не отправляется.'); return; }
    // Address edits already start calculation. Submitting must not restart it or erase an offer.
    sync({ calculate: false });
    if (['taxi', 'delivery', 'soberDriver', 'assistance'].includes(state.service.form)) {
      const fareState = fareStateFor(state.service.form);
      if ((state.service.form === 'assistance' || customerPrice.active() || ['pending', 'unavailable', 'incomplete'].includes(fareState)) && !customerPrice.valid()) {
        customerPrice.request();
        return showError(state.service.form === 'assistance' ? 'Укажите цену помощи от 1 500 ₸.' : 'Укажите желаемую стоимость поездки.', $('booking-offer-amount'));
      }
    }
    submitting = true; refresh();
    onlineButton.click();
    // Online handlers disable the button synchronously and emit a completion
    // event when their network transaction finishes. If the handler declined
    // the request before starting, release the local lock immediately.
    if (!onlineButton.disabled) {
      submitting = false;
      refresh();
    }
  }

  function openPicker(target) {
    selectedLocalGeoAnchor = null;
    sheet.expand();
    pickerTarget = target; pickerRevision++; searchRevision++;
    const point = currentPoint(target); if (!point) return;
    $('bookingPickerTitle').textContent = target === 'from' ? 'Откуда' : target === 'to' ? 'Куда' : 'Остановка';
    $('bookingSearchCity').value = point.city;
    $('bookingSearchInput').value = target === 'from'
      ? [point.address, state.details].filter(Boolean).join(', ')
      : point.address;
    $('bookingSearchResults').replaceChildren();
    $('bookingSearchResults').hidden = true;
    updateSuggestionPanel();
    $('bookingPickerAnyStore').hidden = state.service.form !== 'delivery' || target !== 'from';
    $('bookingSearchStatus').textContent = 'Введите адрес и нажмите «Найти» или укажите его вручную.';
    $('bookingPicker').hidden = false;
    $('bookingSearchInput').focus();
  }
  function closePicker() {
    hideCitySuggestions();
    $('bookingPicker').hidden = true; searchRevision++; pickerRevision++;
    overlay.classList.remove('booking-picking');
    $('bookingPickConfirm').hidden = true;
    if (pickMarker && window.simMap) window.simMap.removeLayer(pickMarker);
    pickMarker = null; pickedPoint = null;
    const button = pickerTarget === 'to' ? $('bookingTo') : $('bookingFrom');
    sheet.expand(); refresh(); button.focus(); window.simMap?.invalidateSize();
  }
  function isSameOriginStreet(point) {
    const currentStreet = String(state.from.street || state.from.address || '').trim();
    const nextStreet = String(point.street || point.address || '').trim();
    const currentCity = normalizeCity(state.from.city || '');
    const nextCity = normalizeCity(point.city || '');
    const clean = value => value.toLocaleLowerCase('ru').replace(/[.,]/gu, ' ').replace(/\s+/gu, ' ').trim();
    return Boolean(currentStreet && nextStreet && currentCity && nextCity &&
      clean(currentStreet) === clean(nextStreet) && currentCity === nextCity);
  }

  function applyPoint(point) {
    if (!point.address) return;
    if (pickerTarget === 'from') {
      originRevision++; locating = false;
      const sameStreet = isSameOriginStreet(point);
      state.details = mergeHouseDetails(state.details, point.house, sameStreet);
      $('bookingLocationStatus').textContent = state.details ? '' : 'Уточните дом и подъезд, если нужно.';
      state.from = point;
      if (point.house && point.street) state.from = { ...point, address: point.street };
      if (!state.to.address) state.to.city = point.city;
    } else if (pickerTarget === 'to') state.to = point;
    else state.stops[Number(pickerTarget)] = point;
    changed(); closePicker();
  }
  async function search({ allowCityChange = false } = {}) {
    let query = $('bookingSearchInput').value.trim();
    let city = normalizeCity($('bookingSearchCity').value);
    if (query.length < 2) { $('bookingSearchStatus').textContent = 'Введите хотя бы две буквы.'; return; }

    // Resolve a settlement typed into the address field before geocoding.
    // This path also runs for the automatic search, not only the manual-address button.
    const knownCities = Array.from($('bookingCityList').options).map(option => option.value).filter(Boolean);
    const resolved = resolveManualAddress(query, city, knownCities);
    if (resolved.status === 'ambiguous') {
      $('bookingSearchStatus').textContent = 'В адресе указано несколько населённых пунктов: ' + resolved.cities.join(', ') + '. Укажите один населённый пункт отдельно, а в адресе оставьте улицу или объект.';
      $('bookingSearchResults').replaceChildren();
      $('bookingSearchResults').hidden = true;
      updateSuggestionPanel();
      return;
    }
    if (resolved.requiresConfirmation && !allowCityChange) {
      $('bookingSearchStatus').textContent = 'В адресе найден населённый пункт «' + resolved.city + '». Нажмите «Найти», чтобы подтвердить смену города.';
      $('bookingSearchResults').replaceChildren();
      $('bookingSearchResults').hidden = true;
      updateSuggestionPanel();
      return;
    }
    const accepted = !resolved.requiresConfirmation || window.confirm('В адресе найден населённый пункт «' + resolved.city + '», но выбран «' + (city || 'не указан') + '». Использовать «' + resolved.city + '»?');
    const selection = selectManualAddress(resolved, accepted);
    if (!selection) {
      $('bookingSearchStatus').textContent = resolved.status === 'ambiguous'
        ? 'В адресе указано несколько населённых пунктов: ' + resolved.cities.join(', ') + '. Укажите один населённый пункт отдельно, а в адресе оставьте улицу или объект.'
        : 'Населённый пункт не изменён. Уточните адрес или подтвердите предложенный город.';
      $('bookingSearchResults').replaceChildren();
      $('bookingSearchResults').hidden = true;
      updateSuggestionPanel();
      return;
    }
    city = selection.city || city;
    query = selection.address;
    // A local Belousovka street is an unambiguous locality signal when the
    // customer leaves the optional city field empty. Resolve it locally before
    // either address lookup or settlement autocomplete can call Photon.
    if (!city) {
      const localStreetQuery = query
        .replace(/\s*,?\s*(?:подъезд|подъез|под\.|п-д)\s*[0-9a-zа-яё/-]+$/iu, '')
        .replace(/[,\s]+\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?$/iu, '')
        .trim();
      const compactQuery = compactLocalStreet(query);
      const hasLocalStreet = findBelousovkaGeoSuggestions(localStreetQuery, 8).some(anchor => anchor.type === 'street')
        || BELOUSOVKA_LOCAL_GEO.anchors.some(anchor => anchor.type === 'street'
          && compactQuery.startsWith(compactLocalStreet(anchor.name)));
      if (hasLocalStreet) city = 'Белоусовка';
    }
    $('bookingSearchCity').value = city;
    $('bookingSearchInput').value = query;

    const revision = ++searchRevision;
    $('bookingSearchStatus').textContent = 'Ищем адрес…';
    $('bookingSearchResults').replaceChildren();
    $('bookingSearchResults').hidden = true;
    updateSuggestionPanel();
    const localAnchor = selectedLocalGeoAnchor
      && cityKey(city) === cityKey('Белоусовка')
      && cityKey(query) === cityKey(selectedLocalGeoAnchor.name)
      ? selectedLocalGeoAnchor : null;
    // OSM coordinates only bias the address lookup and map view; they are never
    // applied as a house entrance, pickup point, or route endpoint.
    const center = localAnchor
      ? { lat: localAnchor.lat, lon: localAnchor.lon }
      : Number.isFinite(state.from.lat) ? state.from : undefined;
    const broadQuery = city ? `${query}, ${city}, Казахстан` : `${query}, Казахстан`;
    let results = [];
    const current = () => revision === searchRevision && !$('bookingPicker').hidden;
    const mergeResults = (...groups) => {
      const seen = new Set();
      return groups.flat().filter(point => {
        if (!point) return false;
        const key = Number.isFinite(point.lat) && Number.isFinite(point.lon)
          ? `${point.lat.toFixed(6)},${point.lon.toFixed(6)}`
          : `${point.address || ''}|${point.city || ''}`.toLocaleLowerCase('ru');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    function renderResults(pending = false, failed = false) {
      if (!current()) return;
      // If Photon found an exact street-name match, hide unrelated POIs.
      const searchTerms = (query.split(',')[0]
        .normalize('NFKC')
        .toLocaleLowerCase('ru')
        .replace(/ё/g, 'е')
        .match(/[a-zа-яәіңғүұқөһ]+/giu) || [])
        .filter(term => term.length >= 3 && !['улица', 'проспект', 'переулок', 'микрорайон'].includes(term));

      let candidates = results;
      if (searchTerms.length) {
        const matching = candidates.filter(point => {
          const address = `${point.address || ''} ${point.street || ''}`
            .normalize('NFKC')
            .toLocaleLowerCase('ru')
            .replace(/ё/g, 'е');
          return searchTerms.every(term => address.includes(term));
        });
        if (matching.length) candidates = matching;
      }

      const visibleResults = candidates
        .filter(p => !p.country || p.country.toUpperCase() === 'KZ')
        // When a city is selected, never show addresses from another city.
        // normalizeCity treats Өскемен and Усть-Каменогорск as the same city.
        .filter(p => !city
          || (p.city && cityKey(normalizeCity(p.city)) === cityKey(city))
          // Photon sometimes omits locality metadata for nearby features. Accept
          // only those inside the supplied Belousovka extract bounds; explicit
          // results from another named settlement remain excluded.
          || (cityKey(city) === cityKey('Белоусовка') && !p.city && isBelousovkaGeoCoordinate(p.lat, p.lon)))
        .slice(0, 10);
      $('bookingSearchStatus').textContent = visibleResults.length ? 'Выберите адрес или улицу. Проверьте населённый пункт.'
        : !$('bookingCitySuggestions').hidden ? 'Выберите населённый пункт или продолжайте ввод улицы и адреса.'
        : !$('bookingCatalogSuggestions').hidden ? 'Выберите местную улицу или объект либо продолжайте поиск адреса.'
        : pending ? 'Ищем адрес… Можно использовать введённый адрес без ожидания.'
        : failed ? 'Поиск временно недоступен. Можно ввести адрес вручную или выбрать точку на карте.'
        : 'Адрес не найден в справочнике. Можно использовать введённый адрес или выбрать точку на карте.';
      $('bookingSearchResults').replaceChildren();
      for (const point of visibleResults) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'booking-result';
        const icon = document.createElement('i'); icon.className = 'fas fa-map-marker-alt'; icon.setAttribute('aria-hidden', 'true');
        const copy = document.createElement('span'); const title = document.createElement('strong'); title.textContent = point.address;
        const context = document.createElement('small'); context.textContent = [point.street ? 'Улица' : 'Адрес или объект', point.city || 'Уточните населённый пункт', point.context].filter(Boolean).join(' · ');
        copy.append(title, context); button.append(icon, copy);
        button.onclick = () => applyPoint(point);
        $('bookingSearchResults').append(button);
      }
      $('bookingSearchResults').hidden = visibleResults.length === 0;
      updateSuggestionPanel();
    }

    // Белоусовка: сначала используем загруженные локальные адреса и улицы.
    // При локальном совпадении Photon не вызывается.
    if (cityKey(city) === cityKey('Белоусовка')) {
      const entranceMatch = query.match(/\s*,?\s*(?:подъезд|подъез|под\.|п-д)\s*([0-9a-zа-яё/-]+)$/iu);
      const houseQuery = entranceMatch ? query.slice(0, entranceMatch.index).trim() : query;
      let localHouseGroups = [];
      let parsedHouse = null;
      if (/\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?$/iu.test(houseQuery)) {
        const houseSearch = await import('./data/belousovka-house-search.js?v=3').catch(() => null);
        if (!current()) return;
        parsedHouse = houseSearch?.parseBelousovkaHouseQuery(houseQuery) || null;
        if (parsedHouse) localHouseGroups = houseSearch.findBelousovkaHouseSuggestions(parsedHouse.query, undefined, 8);
      }
      if (localHouseGroups.length) {
        const typedHouse = parsedHouse.houseNumber.trim().toLocaleLowerCase('ru');
        const exactGroups = localHouseGroups.filter(group =>
          String(group.houseNumber).trim().toLocaleLowerCase('ru') === typedHouse
        );
        if (exactGroups.length === 1 && exactGroups[0].primaryCandidate) {
          const exactGroup = exactGroups[0];
          const candidate = exactGroup.primaryCandidate;
          applyPoint({
            address: `${exactGroup.street}, ${exactGroup.houseNumber}`,
            street: exactGroup.street,
            house: [exactGroup.houseNumber, entranceMatch ? `подъезд ${entranceMatch[1]}` : ''].filter(Boolean).join(', '),
            city: 'Белоусовка',
            lat: candidate.lat,
            lon: candidate.lon,
            localGeocoding: true
          });
          $('bookingSearchStatus').textContent = 'Адрес найден в местном справочнике.';
          return;
        }
        // Partial house numbers may match several different addresses. Show
        // one row per distinct street + number, never one row per OSM object.
        await renderCatalogSuggestions();
        if (!current()) return;
        $('bookingSearchStatus').textContent = 'Уточните номер дома в списке адресов.';
        return;
      }
      const streetQuery = parsedHouse?.streetQuery || houseQuery.replace(/[ ,\s]+\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?$/iu, '').trim();
      const localStreet = findBelousovkaGeoSuggestions(streetQuery, 8).find(anchor => anchor.type === 'street' || cityKey(streetQuery) === cityKey(anchor.name));
      if (localStreet) {
        results = [{ address: query, street: localStreet.name, city: 'Белоусовка',
          lat: localStreet.lat, lon: localStreet.lon, localGeoAnchor: true }];
        renderResults(false, false);
        $('bookingSearchStatus').textContent = 'Улица найдена в местном справочнике.';
        return;
      }
    }

    // Для остальных населённых пунктов и адресов вне локального каталога — Photon.
    const localResults = await geocoder.search(query, center, city).catch(() => null);
    if (!current()) return;
    results = mergeResults(localResults || []);
    lastAddressSearchQuery = cityKey(query);
    lastAddressSearchResults = results;
    renderResults(Boolean(city), localResults === null && !city);
    if (results.length) {
      suggestCities();
      return;
    }

    if (!city) {
      suggestCities();
      return;
    }
    // The broad free-text fallback is only needed when structured/local lookup
    // returned no candidates. This avoids a second Photon request for a match.
    const broadResults = await geocoder.search(broadQuery, center).catch(() => null);
    if (!current()) return;
    results = mergeResults(results, broadResults || []);
    lastAddressSearchResults = results;
    renderResults(false, localResults === null && broadResults === null);
    suggestCities();
  }


  const compactLocalStreet = value => String(value || '').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g, 'е')
    .replace(/\s*(?:улица|ул\.?|көшесі|көше)(?=\s*\d*$)\s*/iu, '').replace(/[^a-zа-яәіңғүұқөһ0-9]+/giu, '');
  const cityKey = value => String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-яәіңғүұқөһö0-9]+/giu, '');

  let searchSuggestTimer = null;
  let citySuggestTimer = null;
  let citySuggestRevision = 0;

  let activeCitySuggestion = -1;

  const citySuggestionPoints = new Map();
  let lastAddressSearchQuery = '';
  let lastAddressSearchResults = [];

  function updateSuggestionPanel() {
    const panel = $('bookingSuggestionsPanel');
    const city = $('bookingCitySuggestions');
    const catalog = $('bookingCatalogSuggestions');
    const addresses = $('bookingSearchResults');
    const hasItems = Boolean((city && !city.hidden) || (catalog && !catalog.hidden) || (addresses && !addresses.hidden && addresses.children.length));
    panel.hidden = !hasItems;
    $('bookingSearchInput').setAttribute('aria-expanded', String(hasItems));
  }

  function hideCitySuggestions() {
    const box = $('bookingCitySuggestions');
    if (box) { box.replaceChildren(); box.hidden = true; }
    const input = $('bookingSearchInput');
    if (input) input.removeAttribute('aria-activedescendant');
    activeCitySuggestion = -1;
    updateSuggestionPanel();
  }

  function chooseCitySuggestion(name) {
    selectedLocalGeoAnchor = null;
    const city = normalizeCity(name);
    const point = citySuggestionPoints.get(cityKey(city));
    citySuggestRevision++;
    hideCitySuggestions();
    $('bookingSearchCity').value = city;
    $('bookingSearchInput').value = city;
    applyPoint(point
      ? { ...point, address: city, city }
      : { address: city, city, lat: null, lon: null });
  }

  function showCitySuggestions(items) {
    const input = $('bookingSearchInput');
    const box = $('bookingCitySuggestions');
    const unique = new Map();
    for (const item of items) {
      const name = normalizeCity(item?.name || '');
      const key = cityKey(name);
      if (!name) continue;
      const existing = unique.get(key);
      if (!existing || (!existing.point && item.point)) {
        unique.set(key, { name, point: item.point || null });
      }
    }

    box.replaceChildren();
    activeCitySuggestion = -1;
    citySuggestionPoints.clear();

    for (const item of [...unique.values()].slice(0, 8)) {
      if (item.point) citySuggestionPoints.set(cityKey(item.name), item.point);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'booking-city-suggestion';
      button.setAttribute('role', 'option');
      button.setAttribute('aria-label', item.name + ', населённый пункт');
      const name = document.createElement('strong');
      name.textContent = item.name;
      const type = document.createElement('small');
      type.textContent = 'Населённый пункт';
      button.append(name, type);
      button.addEventListener('click', () => chooseCitySuggestion(item.name));
      box.append(button);
    }

    box.hidden = unique.size === 0;
    updateSuggestionPanel();
  }

  function suggestCities() {
    const raw = $('bookingSearchInput').value.trim();
    if (raw.length < 3) {
      hideCitySuggestions();
      return;
    }

    const rawKey = cityKey(raw);
    const list = $('bookingCityList');
    const items = Array.from(list.options)
      .map(option => normalizeCity(option.value))
      .filter(name => name && cityKey(name).startsWith(rawKey))
      .map(name => ({ name, point: null }));

    // Reuse settlements returned by the address lookup. City autocomplete
    // must not start a second independent Photon request for the same input.
    if (lastAddressSearchQuery === rawKey) {
      for (const point of lastAddressSearchResults) {
        if (!point?.isSettlement) continue;
        const name = normalizeCity(point.city || point.address || '');
        if (name && name.length >= 2) items.push({ name, point });
      }
    }
    showCitySuggestions(items);
  }

  async function renderCatalogSuggestions() {
    const box = $('bookingCatalogSuggestions');
    const rawQuery = $('bookingSearchInput').value.trim();
    const entrance = rawQuery.match(/\s*,?\s*(?:подъезд|подъез|под\.|п-д)\s*([0-9a-zа-яё/-]+)$/iu)?.[1] || '';
    const query = rawQuery.replace(/\s*,?\s*(?:подъезд|подъез|под\.|п-д)\s*[0-9a-zа-яё/-]+$/iu, '').trim();
    const city = normalizeCity($('bookingSearchCity').value || state.from.city || state.to.city || '');
    let houseGroups = [];
    if (city === 'Белоусовка' && /\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?$/iu.test(query)) {
      // Load the source catalog only when a Belousovka house number is entered.
      const houseSearch = await import('./data/belousovka-house-search.js?v=3').catch(() => null);
      if (rawQuery !== $('bookingSearchInput').value.trim() || city !== normalizeCity($('bookingSearchCity').value || state.from.city || state.to.city || '')) return;
      const parsedHouse = houseSearch?.parseBelousovkaHouseQuery(query);
      houseGroups = parsedHouse ? houseSearch.findBelousovkaHouseSuggestions(parsedHouse.query, undefined, 8) : [];
    }
    const localAnchors = city === 'Белоусовка' ? findBelousovkaGeoSuggestions(query, 8) : [];
    // Keep the older text catalog for names that are not represented by an exact
    // OSM anchor. This avoids duplicate suggestions and preserves existing aliases.
    const catalogItems = city === 'Белоусовка'
      ? findBelousovkaSuggestions(query, 8).filter(item => !findGeoAnchorsForCatalogEntry(item).length)
      : [];
    const suggestions = [
      ...houseGroups.map(houseGroup => ({ houseGroup })),
      ...localAnchors.map(anchor => ({ anchor, query: anchor.name, displayName: anchor.name })),
      ...catalogItems
    ].slice(0, 8);
    box.replaceChildren();
    for (const item of suggestions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'booking-result booking-catalog-suggestion';
      const icon = document.createElement('i');
      icon.className = item.houseGroup
        ? 'fas fa-house'
        : item.anchor
          ? item.anchor.type === 'street' ? 'fas fa-road' : item.anchor.type === 'stop' ? 'fas fa-bus' : item.anchor.category?.startsWith('shop:') ? 'fas fa-store' : 'fas fa-landmark'
          : item.kind === 'shop' ? 'fas fa-store' : item.kind === 'place' ? 'fas fa-landmark' : 'fas fa-road';
      icon.setAttribute('aria-hidden', 'true');
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = item.houseGroup
        ? `${item.houseGroup.street}, дом ${item.houseGroup.houseNumber}`
        : item.anchor ? item.anchor.name : item.displayName;
      const meta = document.createElement('small');
      if (item.houseGroup) {
        meta.textContent = 'Белоусовка · адрес найден в местном справочнике';
      } else if (item.anchor) {
        const type = item.anchor.type === 'street'
          ? item.anchor.roadKind === 'lane' ? 'Переулок' : 'Улица'
          : item.anchor.type === 'stop' ? 'Остановка' : 'Место / организация';
        meta.textContent = `${type} · Белоусовка · ориентир OSM; точку подачи уточните по адресу или на карте`;
      } else {
        meta.textContent = item.kind === 'shop'
          ? 'Магазин · Белоусовка · адресную точку уточним поиском'
          : item.kind === 'place'
            ? 'Учреждение или объект · Белоусовка · адресную точку уточним поиском'
            : 'Улица · Белоусовка · дом можно уточнить отдельно';
      }
      copy.append(title, meta);
      button.append(icon, copy);
      button.addEventListener('click', () => {
        if (item.houseGroup) {
          const candidate = item.houseGroup.primaryCandidate;
          if (!candidate) return;
          selectedLocalGeoAnchor = null;
          $('bookingSearchCity').value = 'Белоусовка';
          $('bookingSearchInput').value = [`${item.houseGroup.street}, ${item.houseGroup.houseNumber}`, entrance ? `подъезд ${entrance}` : ''].filter(Boolean).join(', ');
          applyPoint({
            address: `${item.houseGroup.street}, ${item.houseGroup.houseNumber}`,
            street: item.houseGroup.street,
            house: [item.houseGroup.houseNumber, entrance ? `подъезд ${entrance}` : ''].filter(Boolean).join(', '),
            city: 'Белоусовка',
            lat: candidate.lat,
            lon: candidate.lon,
            localGeocoding: true
          });
          $('bookingSearchStatus').textContent = 'Адрес найден в местном справочнике.';
          return;
        }
        if (item.anchor) {
          selectedLocalGeoAnchor = item.anchor;
          $('bookingSearchCity').value = 'Белоусовка';
          $('bookingSearchInput').value = item.anchor.name;
          box.replaceChildren();
          box.hidden = true;
          $('bookingSearchStatus').textContent = 'Ориентир OSM выбран. Ищем адресную точку рядом; координата ориентира не является входом или точкой подачи.';
          window.simMap?.setView([item.anchor.lat, item.anchor.lon], 17);
          clearTimeout(searchSuggestTimer);
          void search();
          return;
        }
        selectedLocalGeoAnchor = null;
        $('bookingSearchInput').value = item.query;
        box.replaceChildren();
        box.hidden = true;
        scheduleAddressSearch();
      });
      box.append(button);
    }
    box.hidden = suggestions.length === 0;
    updateSuggestionPanel();
  }

  function scheduleAddressSearch() {
    clearTimeout(searchSuggestTimer);
    searchSuggestTimer = setTimeout(() => {
      if (!$('bookingPicker').hidden && $('bookingSearchInput').value.trim().length >= 2) {
        void search();
      }
    }, 550);
  }

  function scheduleCitySuggestions() {
    clearTimeout(citySuggestTimer);
    citySuggestTimer = setTimeout(() => {
      if (!$('bookingPicker').hidden) void suggestCities();
    }, 550);
  }

  function manualAddress() {
    const address = $('bookingSearchInput').value.trim();
    const city = normalizeCity($('bookingSearchCity').value);
    if (!address) { $('bookingSearchStatus').textContent = 'Укажите адрес или выберите точку на карте.'; return; }
    const knownCities = Array.from($('bookingCityList').options).map(option => option.value).filter(Boolean);
    const resolved = resolveManualAddress(address, city, knownCities);
    const accepted = !resolved.requiresConfirmation || window.confirm('В адресе найден населённый пункт «' + resolved.city + '», но выбран «' + (city || 'не указан') + '». Использовать «' + resolved.city + '»?');
    const selection = selectManualAddress(resolved, accepted);
    if (!selection) {
      $('bookingSearchStatus').textContent = resolved.status === 'ambiguous'
        ? 'В адресе указано несколько населённых пунктов: ' + resolved.cities.join(', ') + '. Укажите один населённый пункт отдельно, а в адресе оставьте улицу или объект.'
        : 'Населённый пункт не изменён. Уточните адрес или подтвердите предложенный город.';
      return;
    }
    applyPoint({ ...selection, lat: null, lon: null });
    $('bookingLocationStatus').textContent = 'Проверьте адрес и точку подачи. При необходимости уточните ориентир.';
  }
  function chooseAnyStore() {
    pickerTarget = 'from';
    applyPoint({ address: 'Любой магазин', city: state.from.city || state.to.city || 'Белоусовка', lat: null, lon: null });
    $('bookingLocationStatus').textContent = 'Магазин выбирает водитель. Стоимость товаров оплачивается отдельно.';
  }
  function pickOnMap() {
    if (!window.simMap) { $('bookingSearchStatus').textContent = 'Карта загружается. Пока можно ввести адрес вручную.'; return; }
    document.activeElement?.blur();
    sheet.collapse();
    $('bookingPicker').hidden = true; overlay.classList.add('booking-picking');
    refresh();
    $('bookingPickConfirm').hidden = false;
    $('bookingPickConfirm').textContent = 'Выбрать эту точку';
    window.simMap.invalidateSize();
    const point = currentPoint(pickerTarget);
    if (Number.isFinite(point?.lat)) window.simMap.setView([point.lat, point.lon], 17);
    movePickMarker(); $('bookingPickConfirm').focus();
  }
  function movePickMarker() {
    if (!overlay.classList.contains('booking-picking') || !window.simMap || !window.L) return;
    const center = window.simMap.getCenter(); pickedPoint = { lat: center.lat, lon: center.lng };
    if (pickMarker) pickMarker.setLatLng(center);
    else pickMarker = window.L.marker(center, { icon: window.L.divIcon({ className: 'booking-pin', html: '+', iconSize: [36, 36] }), interactive: false }).addTo(window.simMap);
  }
  async function localReverseGeocode(lat, lon) {
    if (!isBelousovkaGeoCoordinate(lat, lon)) return null;
    const houseSearch = await import('./data/belousovka-house-search.js?v=3').catch(() => null);
    const nearestHouse = houseSearch?.findNearestBelousovkaHouse(lat, lon, 650);
    if (nearestHouse?.street) {
      return { address: nearestHouse.street, street: nearestHouse.street, city: 'Белоусовка',
        lat, lon, localGeocoding: true };
    }
    const rad = Math.PI / 180;
    let nearest = null, nearestDistance = Infinity;
    for (const anchor of BELOUSOVKA_LOCAL_GEO.anchors) {
      if (anchor.type !== 'street') continue;
      const dLat = (anchor.lat - lat) * rad;
      const dLon = (anchor.lon - lon) * rad;
      const distance = 6371000 * Math.hypot(dLat, dLon * Math.cos((anchor.lat + lat) * rad / 2));
      if (distance < nearestDistance) { nearest = anchor; nearestDistance = distance; }
    }
    return nearest && nearestDistance <= 900
      ? { address: nearest.name, street: nearest.name, city: 'Белоусовка', lat, lon, localGeocoding: true }
      : null;
  }

  async function confirmMapPoint() {
    if (!pickedPoint || $('bookingPickConfirm').disabled) return;
    const revision = pickerRevision, target = pickerTarget, coordinates = { ...pickedPoint };
    $('bookingPickConfirm').disabled = true;
    $('bookingPickConfirm').textContent = 'Определяем адрес…';
    try {
      const localPoint = await localReverseGeocode(coordinates.lat, coordinates.lon);
      const results = localPoint ? [localPoint] : await geocoder.reverse(coordinates.lat, coordinates.lon).catch(() => []);
      if (revision !== pickerRevision || target !== pickerTarget || !opened) return;
      const point = results[0];
      const found = Boolean(point?.address);
      applyPoint(found ? { ...point, ...coordinates } : coordinatePoint(coordinates));
      $('bookingLocationStatus').textContent = found
        ? (point.isSettlement ? 'Точка сохранена. При необходимости укажите улицу или ориентир.' : (point.house ? '' : 'Проверьте точку и уточните дом, если нужно.'))
        : 'Точка сохранена. Водитель получит координаты. Укажите ориентир и место подъезда в пожеланиях.';
    } finally { $('bookingPickConfirm').disabled = false; $('bookingPickConfirm').textContent = 'Выбрать эту точку'; }
  }

  async function onLocation(position, request = locationRequest) {
    if (!opened || !locating || request !== locationRequest || originRevision !== locationRevision) return;
    const revision = originRevision;
    const { latitude: lat, longitude: lon, accuracy } = position.coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { locationError(request); return; }
    if (accuracy > 200) {
      locating = false;
      $('bookingLocationStatus').textContent = 'Местоположение приблизительное. Уточните место подачи.';
      return;
    }
    $('bookingLocationStatus').textContent = 'Определяем улицу и дом…';
    try {
      const localPoint = await localReverseGeocode(lat, lon);
      const results = localPoint ? [localPoint] : await geocoder.reverse(lat, lon).catch(() => []);
      if (!opened || request !== locationRequest || revision !== originRevision) return;
      locating = false;
      const point = results[0];
      if (!point?.address) {
        state.from = coordinatePoint({ lat, lon }); state.details = '';
        if (!state.to.address) state.to.city = '';
        $('bookingLocationStatus').textContent = 'Место подачи сохранено по координатам. Уточните точку или добавьте ориентир в пожеланиях.';
        changed(); window.simMap?.setView([lat, lon], 16); return;
      }
      const sameStreet = isSameOriginStreet(point);
      state.details = mergeHouseDetails(state.details, point.house, sameStreet);
      state.from = { ...point, lat, lon, address: point.street || point.address };
      if (!state.to.address) state.to.city = point.city;
      $('bookingLocationStatus').textContent = point.isSettlement
        ? 'Точка сохранена. При необходимости укажите улицу или ориентир.'
        : (point.house || state.details ? '' : 'Адрес определён. Уточните дом и подъезд, если нужно.');
      changed(); window.simMap?.setView([lat, lon], 16);
    } catch {
      if (opened && request === locationRequest && revision === originRevision) {
        locating = false;
        $('bookingLocationStatus').textContent = 'Точка найдена. Укажите улицу и дом вручную.';
      }
    }
  }
  function locationError(request = locationRequest) {
    if (!opened || !locating || request !== locationRequest || originRevision !== locationRevision) return;
    locating = false;
    $('bookingLocationStatus').textContent = state.from.address ? 'Сохранён выбранный адрес подачи. Проверьте его.' : 'Геолокация недоступна. Укажите адрес или точку на карте.';
  }
  function locate() {
    locating = true; locationRevision = originRevision;
    const request = ++locationRequest;
    if (!navigator.geolocation) { locationError(request); return; }
    $('bookingLocationStatus').textContent = 'Определяем местоположение…';
    navigator.geolocation.getCurrentPosition(position => void onLocation(position, request), () => locationError(request), { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 });
  }
  async function coordinates(address, city) {
    const key = pointKey(address, city); if (pointCache.has(key)) return pointCache.get(key);
    const selected = addressCoordinates(address); if (selected) return selected;
    if (cityKey(city) === cityKey('Белоусовка')) {
      const streetQuery = String(address).replace(/[,\s]+\d+[a-zа-яё]?(?:[/-]\d+[a-zа-яё]?)?$/iu, '').trim();
      const localStreet = findBelousovkaGeoSuggestions(streetQuery, 8).find(anchor => anchor.type === 'street' || cityKey(streetQuery) === cityKey(anchor.name));
      if (localStreet) {
        const value = { lat: localStreet.lat, lon: localStreet.lon };
        pointCache.set(key, value);
        return value;
      }
    }
    if (!city) return null; // Free text without locality must not be routed to an arbitrary matching town.
    const result = await geocoder.search(`${address}, ${city}, Казахстан`).catch(() => []);
    // Do not silently route to a similarly named street in another settlement.
    const point = result.find(p => (!p.country || p.country.toLowerCase() === 'kz')
      && deliveryCityKey(p.city) === deliveryCityKey(city));
    if (!point) return null;
    const value = { lat: point.lat, lon: point.lon }; pointCache.set(key, value); return value;
  }
  async function getRoute(points) {
    const key = points.map(p => `${p.lon},${p.lat}`).join(';');
    if (routeCache.has(key)) return routeCache.get(key);
    const promise = (async () => {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 9000);
      try {
        const coordinates = points.map(point => [point.lon, point.lat]);
        const data = await taxiRoute(coordinates, {
          overview: 'full',
          geometries: 'geojson',
          signal: controller.signal
        });
        return data.code === 'Ok' ? data.routes?.[0] || null : null;
      } catch { return null; } finally { clearTimeout(timer); }
    })();
    routeCache.set(key, promise);
    const route = await promise; if (!route) routeCache.delete(key);
    if (routeCache.size > 30) routeCache.delete(routeCache.keys().next().value);
    return route;
  }
  function clearRoute() {
    if (routeLayer && window.simMap) window.simMap.removeLayer(routeLayer);
    routeLayer = null;
    routeMarkers.forEach(marker => window.simMap?.removeLayer(marker)); routeMarkers = [];
  }
  async function drawRoute() {
    const revision = ++routeRevision;
    clearRoute();
    const routeSummary = $('bookingRouteSummary');
    routeSummary.hidden = true;
    routeSummary.textContent = '';
    if (!opened || !window.simMap || !window.L || state.service.form === 'assistance') return;
    let points = state.service.form === 'delivery' ? deliveryRoutePoints() : [state.from, ...state.stops, state.to];
    const estimate = state.service.form === 'delivery' ? window.getDeliveryEstimate?.() : null;
    if (state.service.form === 'delivery' && deliveryPickupMode(points[0]) !== 'address' && !estimate?.origin) return;
    if (estimate?.origin) points = [{...estimate.origin},...points.slice(1)];
    if (points.length < 2 || points.some(point => !point.address)) return;
    const coords = await Promise.all(points.map(point => hasCoordinates(point)
      ? { lat: point.lat, lon: point.lon } : coordinates(point.address, point.city)));
    if (revision !== routeRevision || !opened || coords.some(point => !point)) return;
    const route = await getRoute(coords);
    if (revision !== routeRevision || !opened) return;
    if (route && Number.isFinite(route.distance) && Number.isFinite(route.duration)) {
      const distanceKm = (route.distance / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
      const durationMinutes = Math.ceil(route.duration / 60);
      routeSummary.textContent = `Расстояние: ${distanceKm} км · В пути: около ${durationMinutes} мин`;
      routeSummary.hidden = false;
    }
    const L = window.L;
    coords.forEach((point, i) => {
      const label = i === 0 ? 'А' : i === coords.length - 1 ? 'Б' : String(i);
      routeMarkers.push(L.marker([point.lat, point.lon], { icon: L.divIcon({ className: 'booking-pin', html: label, iconSize: [32, 32] }) }).addTo(window.simMap));
    });
    if (route?.geometry) {
      routeLayer = L.geoJSON(route.geometry, { style: { color: '#1d4ed8', weight: 6, opacity: .85 } }).addTo(window.simMap);
      if (!overlay.classList.contains('booking-picking')) window.simMap.fitBounds(routeLayer.getBounds(), { padding: [40, 40], maxZoom: 16 });
    }
  }
  function open(id = state.service.id, preferCurrentOrder = true) {
    const currentOrder = ['taxi', 'delivery', 'auction', 'soberDriver', 'cargo', 'assistance'].find(key => !$(`${key}-online-order-panel`).classList.contains('hidden'));
    if (currentOrder && preferCurrentOrder) { id = currentOrder; state.mode = 'taxi'; state.intercityKind = 'whole'; }
    if (!opened) {
      bookingOrderStarted = false;
      returnFocus = document.activeElement; opened = true;
      overlay.classList.add('active'); overlay.setAttribute('aria-hidden', 'false'); document.body.classList.add('booking-open');
      selectService(id);
      if (!initialLocationRequested && !state.from.address) { initialLocationRequested = true; locate(); }
      $('bookingScroll').scrollTop = 0;
      renderMapStatus();
      setTimeout(() => {
        if (!opened) return;
        void window.initSimulationMap().then(() => {
          if (!opened) return;
          window.simMap?.off('move', movePickMarker); window.simMap?.on('move', movePickMarker);
          window.simMap?.invalidateSize();
          // Delivery's any-store quote needs the simulated car positions created by initSimulationMap.
          // The first sync runs before map initialization, so retry the quote once the cars are ready.
          if (state.service.form === 'delivery') void window.updateDeliveryPrice?.();
          void drawRoute();
        }).catch(() => { mapMessage.textContent = 'Карта временно недоступна. Адрес можно ввести вручную.'; });
      }, 150);
    } else selectService(id);
    $('bookingClose').focus();
  }
  function close() {
    if (preview) return;
    opened = false; locating = false; locationRequest++; state.revision++; searchRevision++; pickerRevision++; routeRevision++;
    clearRoute(); closePicker();
    originalClose('mapModal'); document.body.classList.remove('booking-open');
    returnFocus?.focus();
  }
  window.openModal = id => {
    const service = BOOKING_SERVICES.find(item => `${item.form}Modal` === id);
    if (service) { open(service.id); return; }
    if (id === 'mapModal') { open(); return; }
    originalOpen(id);
  };
  window.closeModal = id => {
    if (id === 'mapModal' || (opened && BOOKING_SERVICES.some(item => `${item.form}Modal` === id))) { close(); return; }
    originalClose(id);
  };
  window.openMapModal = () => open();
  window.bookingScreen = {
    openService(id) {
      if (['taxi', 'wagon', 'minivan'].includes(id)) { state.mode = 'taxi'; state.intercityKind = 'whole'; }
      open(id);
    },
    openCarpool(bookingId = '', requestId = '', allTrips = false) {
      state.intercityKind = 'seats'; open('intercity', false);
      window.dispatchEvent(new window.CustomEvent('carpool-open', { detail: { bookingId, requestId, allTrips } }));
    },
    onLocation, locationError, coordinates, renderMapStatus, deliveryRoutePoints,
    soberRoutePoints: () => opened && state.service.form === 'soberDriver' ? [state.from, ...state.stops, state.to].map((point, index) => ({ ...point, address: [point.address, index === 0 ? parseHouseDetails(state.details).house : ''].filter(Boolean).join(', ') })) : null,
    soberData: () => opened && state.service.form === 'soberDriver' ? { wishes: state.note } : null,
    taxiRoutePoints: () => opened && state.service.form === 'taxi' ? [state.from, ...state.stops, state.to].map(point => ({ ...point })) : null,
    orderRoute: service => opened && state.service.form === service ? {
      from: { ...state.from }, to: { ...state.to }, stops: state.stops.map(point => ({ ...point })), wishes: state.note,
      coordinates: routeCoordinates([state.from, ...state.stops, state.to])
    } : null,
    modeledCarCity: async point => {
      const localPoint = await localReverseGeocode(point.lat, point.lon);
      if (localPoint?.city) return localPoint.city;
      return (await geocoder.reverse(point.lat, point.lon).catch(() => []))[0]?.city || null;
    },
    renderDeliveryRoute: () => { if (opened && state.service.form === 'delivery') void drawRoute(); },
    getRouteDistance: async points => (await getRoute(points))?.distance ?? null,
    isCarpool: () => opened && state.mode === 'intercity' && state.intercityKind === 'seats', isOpen: () => opened, isPreview: () => preview,
    vehicleRequest: () => ({ vehicleCategory: categoryForService(state.service.form === 'taxi' ? state.category : 'taxi'), passengerCount: state.service.form === 'taxi' && state.category === 'minivan' ? state.passengerCount : 1 }),
    auctionData: () => ({ stops: state.stops.map(p => addressWithCity(p)), wishes: state.note }),
    deliveryData: () => opened && state.service.form === 'delivery' ? { stops: state.stops.map(p => addressWithCity(p)), wishes: state.note } : null
  };
  window.repeatOrder = (from, to, serviceType = 'taxi') => {
    const readPoint = value => {
      const match = value.match(/\s*\(([^()]+)\)\s*$/u);
      return { ...emptyPoint(), address: match ? value.slice(0, match.index) : value, city: match ? normalizeCity(match[1]) : 'Белоусовка' };
    };
    const supportedServices = ['taxi', 'delivery', 'auction', 'soberDriver', 'cargo', 'assistance'];
    const targetService = supportedServices.includes(serviceType) ? serviceType : 'taxi';
    originRevision++; locating = false; state.mode = 'taxi';
    state.from = readPoint(String(from || ''));
    state.to = targetService === 'assistance' ? emptyPoint() : readPoint(String(to || ''));
    state.details = ''; state.stops = [];
    originalClose('historyModal'); open(targetService, false); changed();
  };

  $('bookingIntercityWhole').onclick = () => { state.intercityKind = 'whole'; refresh(); window.simMap?.invalidateSize(); };
  $('bookingIntercitySeats').onclick = () => { state.intercityKind = 'seats'; refresh(); window.dispatchEvent(new window.Event('carpool-open')); };
  $('bookingClose').onclick = close;
  $('bookingHistory').onclick = () => { close(); originalOpen('historyModal'); window.renderOrderHistory?.(); };
  $('bookingLocate').onclick = locate;
  $('bookingFrom').onclick = () => openPicker('from'); $('bookingCity').onclick = () => { openPicker('from'); $('bookingSearchCity').focus(); };
  $('bookingTo').onclick = () => openPicker('to');
  $('bookingDetails').oninput = event => { state.details = event.target.value; originRevision++; locating = false; state.revision++; sync(); if (state.service.form === 'delivery') void drawRoute(); };
  $('bookingPassengerCount').oninput = event => { state.passengerCount = Number(event.target.value); changed(); };
  $('bookingNote').oninput = event => { state.note = event.target.value; state.revision++; sync(); };
  $('bookingAddStop').onclick = () => { if (state.stops.length >= 3) return; state.stops.push({ ...emptyPoint(), city: state.from.city }); changed(); openPicker(state.stops.length - 1); };
  $('bookingSwap').onclick = () => { originRevision++; locating = false; const formerFrom = { ...state.from, address: [state.from.address, state.details].filter(Boolean).join(', ') }; state.from = state.to; state.to = formerFrom; state.details = ''; changed(); };
  $('bookingSubmit').onclick = () => submit();
  window.addEventListener('taxi-order-submission-finished', () => {
    if (!submitting) return;
    submitting = false;
    refresh();
  });
  $('auctionPrice').addEventListener('input', refresh);
  $('bookingPickerBack').onclick = closePicker;
  $('bookingSearchButton').onclick = () => void search({ allowCityChange: true });
  $('bookingSearchInput').addEventListener('keydown', event => {
    const panel = $('bookingSuggestionsPanel');
    const options = Array.from(panel.querySelectorAll('button')).filter(button => !button.disabled);
    if (!panel.hidden && options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      activeCitySuggestion += event.key === 'ArrowDown' ? 1 : -1;
      activeCitySuggestion = Math.max(0, Math.min(activeCitySuggestion, options.length - 1));
      options.forEach((option, index) => option.setAttribute('aria-selected', String(index === activeCitySuggestion)));
    } else if (!panel.hidden && event.key === 'Enter' && activeCitySuggestion >= 0 && options[activeCitySuggestion]) {
      event.preventDefault();
      const option = options[activeCitySuggestion];
      if (option.classList.contains('booking-city-suggestion')) {
        chooseCitySuggestion(option.querySelector('strong')?.textContent || option.textContent);
      } else {
        option.click();
      }
    } else if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      hideCitySuggestions();
      $('bookingCatalogSuggestions').replaceChildren();
      $('bookingCatalogSuggestions').hidden = true;
      $('bookingSearchResults').replaceChildren();
      $('bookingSearchResults').hidden = true;
      updateSuggestionPanel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void search({ allowCityChange: true });
    }
  });
  $('bookingSearchInput').addEventListener('input', () => {
    selectedLocalGeoAnchor = null;
    clearTimeout(searchSuggestTimer);
    clearTimeout(citySuggestTimer);
    searchRevision++;
    citySuggestRevision++;
    hideCitySuggestions();
    $('bookingSearchResults').replaceChildren();
    $('bookingSearchResults').hidden = true;
    renderCatalogSuggestions();
    const length = $('bookingSearchInput').value.trim().length;
    // Address lookup and settlement autocomplete run independently for the same query.
    if (length >= 2) scheduleAddressSearch();
    if (length >= 3) scheduleCitySuggestions();
    updateSuggestionPanel();
  });
  $('bookingSearchCity').addEventListener('input', () => {
    selectedLocalGeoAnchor = null;
    clearTimeout(citySuggestTimer);
    clearTimeout(searchSuggestTimer);
    searchRevision++;
    citySuggestRevision++;
    hideCitySuggestions();
    $('bookingSearchResults').replaceChildren();
    $('bookingSearchResults').hidden = true;
    renderCatalogSuggestions();
    if ($('bookingSearchInput').value.trim().length >= 2) scheduleAddressSearch();
    updateSuggestionPanel();
  });
  $('bookingManualAddress').onclick = manualAddress;
  $('bookingAnyStore').onclick = () => deliveryPickupMode(deliveryRoutePoints()[0]) === 'anyStore' ? openPicker('from') : chooseAnyStore();
  $('bookingPickerAnyStore').onclick = chooseAnyStore;
  $('bookingOnMap').onclick = pickOnMap;
  $('bookingPickConfirm').onclick = confirmMapPoint;
  $('bookingTaxiType').onclick = () => { state.mode = 'taxi'; selectService(state.category); };
  $('bookingMoreToggle').onclick = () => {
    const open = $('bookingMoreServices').hidden;
    $('bookingMoreServices').hidden = !open;
    $('bookingMoreToggle').setAttribute('aria-expanded', String(open));
  };
  document.addEventListener('keydown', event => {
    if (!opened || $('alertModal')) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); if (!$('bookingPicker').hidden || overlay.classList.contains('booking-picking')) closePicker(); else close(); }
    if (event.key === 'Tab') {
      const scope = $('bookingPicker').hidden ? overlay : $('bookingPicker');
      const focusable = Array.from(scope.querySelectorAll('button, input, textarea, select, a[href]')).filter(el => !el.disabled && !el.closest('[inert]') && el.offsetParent !== null);
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }, true);
  window.addEventListener('resize', () => { if (opened) window.simMap?.invalidateSize(); });
  window.dispatchEvent(new window.Event('booking-screen-ready'));
  // Do not auto-open: the home page remains available until the customer chooses to order.
  selectService('taxi');
  if (preview) {
    $('bookingClose').hidden = true;
    $('bookingHistory').hidden = true;
    $('bookingLocationStatus').textContent = 'Режим просмотра — без отправки заказов.';
    $('bookingPriceCaption').textContent = 'Режим просмотра';
    const label = document.createElement('p'); label.className = 'booking-help'; label.textContent = 'Режим просмотра — заказы не отправляются.';
    $('bookingFooter').prepend(label);
    open('taxi');
  }
}
