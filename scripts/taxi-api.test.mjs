import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTaxiApiBaseUrl } from '../taxi-api.js';

const productionApi = 'https://taxi-api-prod-310166868868.asia-south1.run.app';
const predeployApi = 'https://taxi-api-predeploy-310166868868.asia-south1.run.app';

test('LIVE Firebase Hosting uses production Taxi API', () => {
  assert.equal(resolveTaxiApiBaseUrl('taxiuspeh-76d55.web.app'), productionApi);
});

test('GitHub Pages uses production Taxi API', () => {
  assert.equal(resolveTaxiApiBaseUrl('taxiuspeh.github.io'), productionApi);
});

test('Firebase Preview uses predeploy Taxi API', () => {
  assert.equal(resolveTaxiApiBaseUrl('taxiuspeh-76d55--route-pricing-preview-7vydfnpn.web.app'), predeployApi);
});

test('local development defaults to predeploy Taxi API', () => {
  assert.equal(resolveTaxiApiBaseUrl('localhost'), predeployApi);
});
