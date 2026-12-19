import type { VentaRow } from '../components/NuevaVenta';
import { fromCents, toCents } from '../../utils/money';

/** Precio del nivel aplicado al renglón (público, medio, mayoreo o distribuidor), antes de la promoción. */
export function getPrecioNivelSinPromocion(row: VentaRow): number {
  const nivel = (row.tipoPrecioVendido ?? '').trim().toUpperCase().split('+')[0];
  switch (nivel) {
    case 'MEDIO_MAYOREO':
      return Number(row.precioMedioMayoreoConIva || row.precioMedioMayoreo || 0);
    case 'MAYOREO':
      return Number(row.precioMayoreoConIva || row.precioMayoreo || 0);
    case 'DISTRIBUIDOR':
      return Number(row.precioDistribuidorConIva || row.precioDistribuidor || 0);
    default:
      return Number(row.precioMostrador || 0);
  }
}

/**
 * OT-056: el único "ahorro" es el descuento por promociones, por unidad.
 * Replica lo que guarda `registrar_venta` en `descuento_aplicado` (src-tauri/src/sales.rs):
 * - precio manual o artículo diverso: 0;
 * - en otro caso: precio del nivel aplicado (sin promoción) menos precio final, mínimo 0, en centavos.
 * Sin promoción el precio final es el del nivel, así que el descuento también es 0.
 * Si esa regla cambia en Rust, hay que cambiarla aquí.
 */
export function getAhorroPromocionUnitario(row: VentaRow): number {
  if (row.origenPrecioBase === 'MANUAL' || row.origenPrecioBase === 'DIVERSO') return 0;
  if (!row.tipoPrecioVendido?.toUpperCase().includes('+PROMO')) return 0;
  return fromCents(Math.max(0, toCents(getPrecioNivelSinPromocion(row)) - toCents(Number(row.precioVenta || 0))));
}
