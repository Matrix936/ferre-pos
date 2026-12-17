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

/**
 * Agrega IVA a un subtotal sin IVA en centavos enteros:
 * T = round2(S * (1 + tasa)), I = T - S, garantizando S + I === T al centavo.
 */
export function addIvaToSubtotal(subtotalSinIva: number, ivaPorcentaje?: number | null) {
  const normalizedIva = normalizeIvaPorcentaje(ivaPorcentaje);
  const safeSub = Number.isFinite(Number(subtotalSinIva)) ? Number(subtotalSinIva) : 0;
  const subCents = toCents(safeSub);
  if (subCents === 0 || normalizedIva <= 0) {
    return {
      subtotal: fromCents(subCents),
      iva: 0,
      total: fromCents(subCents),
      ivaPorcentaje: normalizedIva,
    };
  }
  const factor = 1 + normalizedIva / 100;
  const totalCents = Math.round(subCents * factor);
  const ivaCents = Math.max(totalCents - subCents, 0);
  return {
    subtotal: fromCents(subCents),
    iva: fromCents(ivaCents),
    total: fromCents(totalCents),
    ivaPorcentaje: normalizedIva,
  };
}

/**
 * OT-047 (D-19): precio de venta con IVA convertido a base sin IVA.
 */
export function precioSinIva(precioConIva: number, ivaPorcentaje?: number | null) {
  const rate = ivaRate(ivaPorcentaje);
  if (!Number.isFinite(precioConIva)) return 0;
  return rate > 0 ? precioConIva / (1 + rate) : precioConIva;
}

/**
 * OT-047 (D-19): costo efectivo para comparaciones de margen y bajo costo.
 * La base interna guardada es siempre CON IVA:
 * - acreditaIva = true  => costoConIva / (1 + IVA)
 * - acreditaIva = false => costoConIva
 */
export function costoEfectivo(
  costoConIva: number,
  ivaPorcentaje?: number | null,
  acreditaIva = true,
) {
  const rate = ivaRate(ivaPorcentaje);
  if (!Number.isFinite(costoConIva)) return 0;
  return acreditaIva && rate > 0 ? costoConIva / (1 + rate) : costoConIva;
}

/**
 * OT-047 (D-19): compara precio de venta sin IVA contra el costo efectivo.
 */
export function esPrecioBajoCostoEfectivo(
  precioConIva: number,
  costoConIva: number,
  ivaPorcentaje?: number | null,
  acreditaIva = true,
) {
  if (!Number.isFinite(costoConIva) || costoConIva <= 0) return false;
  const ventaNet = precioSinIva(precioConIva, ivaPorcentaje);
  const effCost = costoEfectivo(costoConIva, ivaPorcentaje, acreditaIva);
  return ventaNet + 0.0005 < effCost;
}
