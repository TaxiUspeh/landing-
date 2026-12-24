const ERROR_MESSAGES = {
    'permission-denied': 'Firebase отклонил запись. Проверьте авторизацию и правила доступа к заказу.',
    unauthenticated: 'Сессия клиента не подтверждена. Войдите в аккаунт и повторите отправку.',
    unavailable: 'Firebase временно недоступен или соединение прервано. Сохранённую заявку можно отправить повторно.',
    'deadline-exceeded': 'Сервер не ответил вовремя. Сначала проверьте статус заказа, затем повторяйте отправку.',
    'resource-exhausted': 'Превышен временный лимит запросов Firebase. Повторите позже.',
    'invalid-argument': 'Firebase отклонил данные заказа. Нужна техническая проверка состава заявки.',
    'failed-precondition': 'Firebase не выполнил операцию из-за текущего состояния данных или настроек.',
    'already-exists': 'Документ с таким идентификатором уже существует. Проверьте статус заказа.',
    'not-found': 'Не найдены необходимые данные или настройки Firebase.',
    'network-request-failed': 'Не удалось связаться с Firebase. Проверьте интернет.',
    unknown: 'Неизвестная ошибка сохранения. Сохранённая заявка не удалена.'
};

export function normalizeSubmissionErrorCode(error) {
    const raw = String(error?.code || '').trim().toLowerCase();
    if (!raw) return 'unknown';
    const code = raw.replace(/^firestore\//, '').replace(/^auth\//, '');
    return Object.hasOwn(ERROR_MESSAGES, code) ? code : 'unknown';
}

export function describeSubmissionFailure(error, stage = 'firestore-transaction') {
    return {
        code: normalizeSubmissionErrorCode(error),
        stage,
        at: new Date().toISOString()
    };
}

export function submissionFailureMessage(failure) {
    const code = Object.hasOwn(ERROR_MESSAGES, failure?.code) ? failure.code : 'unknown';
    return ERROR_MESSAGES[code];
}

export function submissionFailureLabel(failure) {
    if (!failure || typeof failure !== 'object') return '';
    const code = normalizeSubmissionErrorCode({ code: failure.code });
    const stage = failure.stage === 'status-check' ? 'проверка статуса'
        : failure.stage === 'firestore-transaction' ? 'сохранение в Firebase'
        : 'отправка заказа';
    return `Последняя ошибка: ${submissionFailureMessage({ code })} Код: ${code}. Этап: ${stage}.`;
}
