import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPendingSubmissionRecord, hasUnresolvedPendingSubmission, createPendingSubmissionRecord } from '../pending-submission.js';

const record = { id: 'TU-test', uid: 'client-1', writes: [] };

test('reports missing only after a successful server read', async () => {
    const result = await inspectPendingSubmissionRecord(record, 'client-1', async id => {
        assert.equal(id, record.id);
        return { exists: () => false };
    });
    assert.deepEqual(result, { status: 'missing' });
});

test('restores an existing order owned by the same client', async () => {
    const order = { clientUid: 'client-1', status: 'searching' };
    const result = await inspectPendingSubmissionRecord(record, 'client-1', async () => ({
        exists: () => true,
        data: () => order
    }));
    assert.equal(result.status, 'exists');
    assert.equal(result.order, order);
});

test('does not expose or clear an order owned by another client', async () => {
    await assert.rejects(
        inspectPendingSubmissionRecord(record, 'client-1', async () => ({
            exists: () => true,
            data: () => ({ clientUid: 'another-client' })
        })),
        /не принадлежит/
    );
});

test('requires the original authenticated client', async () => {
    await assert.rejects(inspectPendingSubmissionRecord(record, 'client-2', async () => {
        throw new Error('must not read');
    }), /Войдите в аккаунт/);
});

test('keeps network and permission errors as unknown, not missing', async () => {
    await assert.rejects(inspectPendingSubmissionRecord(record, 'client-1', async () => {
        throw new Error('unavailable');
    }), /unavailable/);
});


const pendingWithWrites = { ...record, writes: [{ body: { serviceType: 'taxi', fromAddress: 'Старая улица', toAddress: 'Старый адрес' } }] };

test('blocks a new order while any saved submission with writes is unresolved', () => {
    assert.equal(hasUnresolvedPendingSubmission(pendingWithWrites), true);
    assert.equal(hasUnresolvedPendingSubmission({ id: 'placeholder', uid: 'client-1' }), false);
    assert.equal(hasUnresolvedPendingSubmission({ id: 'empty', uid: 'client-1', writes: [] }), false);
});

test('does not replace an unresolved submission with another service or account order', () => {
    assert.throws(() => createPendingSubmissionRecord({
        current: pendingWithWrites,
        id: 'new-order',
        uid: 'client-1',
        writes: [{ body: { serviceType: 'delivery' } }]
    }), /предыдущей неподтверждённой заявки/);
    assert.throws(() => createPendingSubmissionRecord({
        current: pendingWithWrites,
        id: 'new-order',
        uid: 'client-2',
        writes: [{ body: { serviceType: 'taxi' } }]
    }), /предыдущей неподтверждённой заявки/);
});

test('new submission stores its own writes when only an empty placeholder exists', () => {
    const writes = [{ body: { serviceType: 'delivery', fromAddress: 'Магазин', toAddress: 'Дом' } }];
    const next = createPendingSubmissionRecord({
        current: { id: 'placeholder', uid: 'client-1' },
        id: 'placeholder',
        uid: 'client-1',
        writes
    });
    assert.equal(next.id, 'placeholder');
    assert.equal(next.writes, writes);
    assert.equal(next.writes[0].body.serviceType, 'delivery');
});
