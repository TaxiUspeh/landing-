import test from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_PHONE_SERVICES, syncCustomerPhoneAcrossServices } from '../customer-phone-sync.js';

function fixture() {
  const views = new Map(CUSTOMER_PHONE_SERVICES.map(service => [service, { customerPhone: { value: '' } }]));
  const stored = [];
  return { views, stored, getView: service => views.get(service), storePhone: value => stored.push(value) };
}
const normalize = value => String(value || '').trim().replace(/\s+/g, ' ');
const valid = value => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
};

test('phone entered in each of six services is copied to all other service forms', () => {
  for (const sourceService of CUSTOMER_PHONE_SERVICES) {
    const f = fixture();
    const source = f.getView(sourceService);
    source.customerPhone.value = '+7 777 123 45 67';
    assert.equal(syncCustomerPhoneAcrossServices(source, f.getView, normalize, valid, f.storePhone), true);
    for (const service of CUSTOMER_PHONE_SERVICES) {
      assert.equal(f.getView(service).customerPhone.value, '+7 777 123 45 67', service);
    }
    assert.deepEqual(f.stored, ['+7 777 123 45 67']);
  }
});

test('invalid or incomplete phone is not propagated or stored', () => {
  const f = fixture();
  f.getView('cargo').customerPhone.value = '12345';
  assert.equal(syncCustomerPhoneAcrossServices(f.getView('cargo'), f.getView, normalize, valid, f.storePhone), false);
  assert.deepEqual(CUSTOMER_PHONE_SERVICES.map(service => f.getView(service).customerPhone.value), ['', '', '', '', '12345', '']);
  assert.deepEqual(f.stored, []);
});

test('missing source input is handled without throwing', () => {
  const f = fixture();
  assert.equal(syncCustomerPhoneAcrossServices({}, f.getView, normalize, valid, f.storePhone), false);
  assert.deepEqual(f.stored, []);
});
