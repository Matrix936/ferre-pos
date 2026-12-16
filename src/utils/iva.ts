import { fromCents, toCents } from './money';

export const DEFAULT_IVA_PORCENTAJE = 16;

export function normalizeIvaPorcentaje(value?: number | null) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_IVA_PORCENTAJE;
  return Math.min(30, Math.max(0, numeric));
}

export function ivaRate(value?: number | null) {
  return normalizeIvaPorcentaje(value) / 100;
}

/**
 * Desglosa un total con IVA incluido en centavos enteros (D-13):
 * S = round2(T / (1 + tasa)), I = T - S, garantizando S + I === T al centavo.
 */
export function splitIvaIncluded(total: number, ivaPorcentaje?: number | null) {
  const normalizedIva = normalizeIvaPorcentaje(ivaPorcentaje);
  const safeTotal = Number.isFinite(Number(total)) ? Number(total) : 0;
  const totalCents = toCents(safeTotal);
  if (totalCents === 0 || normalizedIva <= 0) {
    return {
      subtotal: fromCents(totalCents),
      iva: 0,
      ivaPorcentaje: normalizedIva,
    };
  }
  const factor = 1 + normalizedIva / 100;
  const subtotalCents = Math.round(totalCents / factor);
  const ivaCents = totalCents - subtotalCents;
  return {
    subtotal: fromCents(subtotalCents),
    iva: fromCents(ivaCents),
    ivaPorcentaje: normalizedIva,
  };
}

export function ivaLabel(value?: number | null) {
  const normalized = normalizeIvaPorcentaje(value);
  return `IVA ${Number.isInteger(normalized) ? normalized.toFixed(0) : normalized.toFixed(2)}%`;
}
