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
