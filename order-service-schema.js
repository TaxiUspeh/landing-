export function cargoServiceDetails({ description = '', cargoDescription = '', movers = 0, cargoFare = null } = {}) {
  const text = String(description || cargoDescription || '').trim();
  const moverCount = Number(movers);
  const details = {
    description: text,
    cargoDescription: text,
    movers: Number.isSafeInteger(moverCount) && moverCount >= 0 ? moverCount : 0
  };
  if (cargoFare && typeof cargoFare === 'object' && !Array.isArray(cargoFare)) {
    details.cargoFare = cargoFare;
  }
  return details;
}

export function auctionServiceDetails(proposedPrice) {
  const amount = Number(proposedPrice);
  if (!Number.isSafeInteger(amount) || amount < 500 || amount > 1000000) {
    throw new RangeError('Auction price must be an integer from 500 to 1,000,000.');
  }
  return { proposedPrice: amount, priceSource: 'customer_offer' };
}
