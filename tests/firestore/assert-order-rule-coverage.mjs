import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const temp = process.env.RUNNER_TEMP;
assert.ok(temp, 'RUNNER_TEMP must be set by CI');

function readReport(name) {
  const file = path.join(temp, `firestore-rule-coverage-${name}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function findSourceLine(content, fragment) {
  const index = content.split('\\n').findIndex(line => line.includes(fragment));
  assert.notEqual(index, -1, `Rules source fragment not found: ${fragment}`);
  return index + 1;
}

function inspectLine(report, line) {
  const result = { evaluated: false, strings: new Set() };
  function visit(node) {
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!node || typeof node !== 'object') return;

    if (node.sourcePosition?.line === line && Array.isArray(node.values)) {
      for (const item of node.values) {
        if (Number(item.count) > 0) result.evaluated = true;
        const collect = value => {
          if (Array.isArray(value)) return value.forEach(collect);
          if (!value || typeof value !== 'object') return;
          if (typeof value.stringValue === 'string') result.strings.add(value.stringValue);
          for (const child of Object.values(value)) collect(child);
        };
        collect(item.value);
      }
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(report);
  return result;
}

function assertEvaluated(snapshot, content, fragment, label) {
  const line = findSourceLine(content, fragment);
  const result = inspectLine(snapshot.report, line);
  assert.ok(result.evaluated, `${label} was not recorded in rule coverage (line ${line})`);
  return result;
}

const create = readReport('create');
const update = readReport('update');
const auction = readReport('auction');
const completion = readReport('completion');
const finance = readReport('finance');

const source = create.rules.files[0].content;
const createFragment = 'allow create: if (';
const updateFragment = 'allow update: if exists(orderDocument(orderId))';
const serviceTypeFragment = "request.resource.data.get('serviceType', '') == 'cargo'";
const sourceFragment = "request.resource.data.get('source', '') == 'online'";

const createRule = assertEvaluated(create, source, createFragment, 'orders CREATE rule');
const serviceTypes = assertEvaluated(create, source, serviceTypeFragment, 'orders service-type dispatcher');
for (const type of ['taxi', 'delivery', 'auction', 'soberDriver', 'cargo', 'assistance']) {
  assert.ok(serviceTypes.strings.has(type), `CREATE coverage is missing serviceType=${type}`);
}

assertEvaluated(update, source, updateFragment, 'orders UPDATE denial probes');
assertEvaluated(auction, source, updateFragment, 'auction order UPDATE paths');
assertEvaluated(completion, source, updateFragment, 'completion order UPDATE paths');

const financeCreate = assertEvaluated(finance, source, createFragment, 'dispatcher/finance orders CREATE path');
const financeSource = assertEvaluated(finance, source, sourceFragment, 'dispatcher/online source routing');
assert.ok(financeSource.strings.has('dispatcher'), 'Finance coverage is missing dispatcher-created orders');
assert.ok(financeSource.strings.has('online'), 'Finance coverage is missing online-created orders');

console.log('PASS order rule coverage: CREATE service types, UPDATE denial, auction, completion, dispatcher/finance');
