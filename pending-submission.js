export async function inspectPendingSubmissionRecord(record, currentUid, readOrder) {
    if (!record || typeof record.id !== 'string' || !record.id
        || typeof record.uid !== 'string' || !record.uid) {
        throw new Error('Некорректная сохранённая заявка.');
    }
    if (!currentUid || currentUid !== record.uid) {
        throw new Error('Войдите в аккаунт, с которого отправляли заказ.');
    }
    if (typeof readOrder !== 'function') throw new Error('Не задана проверка заказа.');
    const snapshot = await readOrder(record.id);
    if (!snapshot || typeof snapshot.exists !== 'function') {
        throw new Error('Не удалось получить достоверный ответ сервера.');
    }
    if (!snapshot.exists()) return { status: 'missing' };
    const order = snapshot.data();
    if (order?.clientUid !== record.uid) {
        throw new Error('Заказ с таким номером не принадлежит текущему клиенту.');
    }
    return { status: 'exists', order };
}


export function hasUnresolvedPendingSubmission(record) {
    return Boolean(record && Array.isArray(record.writes) && record.writes.length > 0);
}

export function createPendingSubmissionRecord({ current, id, uid, writes }) {
    if (hasUnresolvedPendingSubmission(current)) {
        throw new Error('Сначала завершите проверку предыдущей неподтверждённой заявки.');
    }
    if (typeof id !== 'string' || !id || typeof uid !== 'string' || !uid
        || !Array.isArray(writes) || writes.length === 0) {
        throw new Error('Не удалось подготовить данные новой заявки.');
    }
    return { id, uid, writes };
}
