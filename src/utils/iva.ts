export const DEFAULT_IVA_PORCENTAJE = 16;

export function normalizeIvaPorcentaje(value?: number | null) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_IVA_PORCENTAJE;
  return Math.min(30, Math.max(0, numeric));
}

export function ivaRate(value?: number | null) {
  return normalizeIvaPorcentaje(value) / 100;
}

export function splitIvaIncluded(total: number, ivaPorcentaje?: number | null) {
  const safeTotal = Number.isFinite(Number(total)) ? Number(total) : 0;
  const factor = 1 + ivaRate(ivaPorcentaje);
  const subtotal = Number((safeTotal / factor).toFixed(2));
  const iva = Number((safeTotal - subtotal).toFixed(2));
  return { subtotal, iva, ivaPorcentaje: normalizeIvaPorcentaje(ivaPorcentaje) };
}

export function ivaLabel(value?: number | null) {
  const normalized = normalizeIvaPorcentaje(value);
  return `IVA ${Number.isInteger(normalized) ? normalized.toFixed(0) : normalized.toFixed(2)}%`;
}
