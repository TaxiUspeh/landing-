import test from 'node:test';
import assert from 'node:assert/strict';
import {
    describeSubmissionFailure,
    normalizeSubmissionErrorCode,
    submissionFailureLabel,
    submissionFailureMessage
} from '../order-submission-diagnostics.js';

test('normalizes Firebase-prefixed error codes', () => {
    assert.equal(normalizeSubmissionErrorCode({ code: 'firestore/permission-denied' }), 'permission-denied');
    assert.equal(normalizeSubmissionErrorCode({ code: 'auth/unauthenticated' }), 'unauthenticated');
});

test('maps permission and network errors to distinct customer guidance', () => {
    assert.match(submissionFailureMessage({ code: 'permission-denied' }), /отклонил запись/);
    assert.match(submissionFailureMessage({ code: 'unavailable' }), /временно недоступен/);
    assert.notEqual(
        submissionFailureMessage({ code: 'permission-denied' }),
        submissionFailureMessage({ code: 'unavailable' })
    );
});

test('records only a safe diagnostic code, stage and timestamp', () => {
    const failure = describeSubmissionFailure({ code: 'firestore/permission-denied', message: 'private details' });
    assert.equal(failure.code, 'permission-denied');
    assert.equal(failure.stage, 'firestore-transaction');
    assert.ok(Number.isFinite(Date.parse(failure.at)));
    assert.equal(Object.hasOwn(failure, 'message'), false);
});

test('labels persisted failures for the pending order card', () => {
    const label = submissionFailureLabel({ code: 'deadline-exceeded', stage: 'firestore-transaction' });
    assert.match(label, /deadline-exceeded/);
    assert.match(label, /сохранение в Firebase/);
});

test('unknown errors are not misreported as missing orders', () => {
    assert.equal(normalizeSubmissionErrorCode(new Error('unexpected')), 'unknown');
    assert.match(submissionFailureMessage({ code: 'unknown' }), /Неизвестная ошибка/);
});
