const normalizeMoney = (value: number): number => {
  const safe = Number.isFinite(value) ? value : 0;
  return Number(safe.toFixed(2));
};

const normalizeMoneyText = (value: string): string => {
  const raw = String(value ?? '').trim().replace(/\s+/g, '').replace(/\$/g, '');
  if (!raw) return '0';

  const lastComma = raw.lastIndexOf(',');
  const lastDot = raw.lastIndexOf('.');

  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) {
      return raw.replace(/\./g, '').replace(',', '.');
    }
    return raw.replace(/,/g, '');
  }

  if (lastComma >= 0) {
    const decimals = raw.length - lastComma - 1;
    if (decimals === 1 || decimals === 2) {
      return raw.replace(',', '.');
    }
    return raw.replace(/,/g, '');
  }

  if (lastDot >= 0) {
    const decimals = raw.length - lastDot - 1;
    if (decimals === 3 && /^\d+\.\d{3}$/.test(raw)) {
      return raw.replace(/\./g, '');
    }
  }

  return raw;
};

export const formatMoney = (value: number, showSymbol = true): string => {
  const normalized = normalizeMoney(value);
  return new Intl.NumberFormat('es-MX', {
    style: showSymbol ? 'currency' : 'decimal',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(normalized);
};

export const displayMoney = (value: number): number => normalizeMoney(value);

export const toCents = (value: number): number => {
  return Math.round(normalizeMoney(value) * 100);
};

export const fromCents = (cents: number): number => {
  const safe = Number.isFinite(cents) ? cents : 0;
  return Number((safe / 100).toFixed(2));
};

export const parseMoneyInput = (value: string): number => {
  const normalized = normalizeMoneyText(value);
  const parsed = Number.parseFloat(normalized);
  return normalizeMoney(parsed);
};

export const moneyToNumber = (value: number): number => normalizeMoney(value);
