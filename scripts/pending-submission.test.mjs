import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPendingSubmissionRecord } from '../pending-submission.js';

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
