export const CUSTOMER_PHONE_SERVICES = Object.freeze([
  'taxi', 'delivery', 'auction', 'soberDriver', 'cargo', 'assistance'
]);

export function syncCustomerPhoneAcrossServices(sourceView, getView, normalizePhone, isValidPhone, storePhone) {
  const sourceInput = sourceView?.customerPhone;
  const phone = normalizePhone(sourceInput?.value || '');
  if (!isValidPhone(phone)) return false;
  storePhone(phone);
  for (const service of CUSTOMER_PHONE_SERVICES) {
    const target = getView(service)?.customerPhone;
    if (target && target !== sourceInput) target.value = phone;
  }
  return true;
}
