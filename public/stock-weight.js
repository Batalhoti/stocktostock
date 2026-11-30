export function weightInMilligrams(value) {
  const match = /^(\d{1,9})(?:[,.](\d{1,3}))?$/.exec(String(value).trim());
  if (!match) return null;
  return Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
}

export function estimateCount(netWeight, referenceQuantity, referenceWeight) {
  if (!Number.isSafeInteger(netWeight) || netWeight < 0 ||
      !Number.isSafeInteger(referenceQuantity) || referenceQuantity < 1 ||
      !Number.isSafeInteger(referenceWeight) || referenceWeight < 1) return null;
  const count = BigInt(netWeight) * BigInt(referenceQuantity);
  const sample = BigInt(referenceWeight);
  const rounded = (count + sample / 2n) / sample;
  return rounded <= 999_999_999n ? Number(rounded) : null;
}
