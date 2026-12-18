import type { VentaRow } from '../components/NuevaVenta';

function valorIgual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

/**
 * Compara todas las llaves de dos VentaRow (primitivos con ===, objetos/arreglos por contenido).
 * Usado en refreshCarritoPromociones para conservar la misma referencia de fila cuando nada cambió
 * y preservar React.memo en CarritoRowPOS sin ocultar cambios de precios ni promociones.
 */
export function ventaRowSinCambios(a: VentaRow, b: VentaRow): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const recA = a as unknown as Record<string, unknown>;
  const recB = b as unknown as Record<string, unknown>;
  for (const key of keys) {
    if (!valorIgual(recA[key], recB[key])) {
      return false;
    }
  }
  return true;
}
