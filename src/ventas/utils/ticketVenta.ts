import { invoke } from '@tauri-apps/api/core';
import { splitIvaIncluded } from '../../utils/iva';
import { fromCents, toCents } from '../../utils/money';

/** Encabezado de una venta guardada, como lo devuelve `get_historial_ventas_page`. */
export interface VentaGuardada {
  id: string;
  folio: string;
  fecha: string;
  total: number;
  metodoPago: string;
  efectivoRecibido?: number | null;
  cambioEntregado?: number | null;
  estado: string;
  tipoOrigen: string;
  fechaVencimiento?: string | null;
  anticipoTotal: number;
  saldoPendiente: number;
  sucursalNombre: string;
  usuarioNombre: string;
  clienteNombre?: string;
}

/** Renglón de una venta guardada, como lo devuelve `get_detalle_venta`. */
export interface DetalleVentaGuardada {
  descripcion: string;
  marca: string;
  unidad?: string;
  cantidad: number;
  precioVentaPactado: number;
  descuentoAplicado?: number;
}

interface DatosTicketVenta {
  venta: VentaGuardada;
  detalle: DetalleVentaGuardada[];
  sucursal?: { direccion?: string; codigoPostal?: string; telefono?: string };
  empresa?: { razonSocial: string; rfc: string; regimenFiscal: string } | null;
  logoBytes?: number[];
  mostrarSubtotalIva: boolean;
  ivaPorcentaje: number;
}

/** Descuento guardado de la venta, redondeado por renglón igual que el Ahorro del POS. */
export function descuentoVentaGuardada(detalle: DetalleVentaGuardada[]): number {
  return fromCents(detalle.reduce((acc, item) => acc + toCents((item.descuentoAplicado ?? 0) * item.cantidad), 0));
}

/** Lee una venta recién registrada con los mismos comandos que usa Historial. */
export async function leerVentaGuardada(ventaId: string, sucursalId: string, fecha: string) {
  const [pagina, detalle] = await Promise.all([
    invoke<{ rows: VentaGuardada[] }>('get_historial_ventas_page', {
      filtro: { folio: ventaId, sucursalId, fechaInicio: fecha, fechaFin: fecha },
      page: 0,
      pageSize: 10,
    }),
    invoke<DetalleVentaGuardada[]>('get_detalle_venta', { ventaId }),
  ]);
  const venta = pagina.rows.find((item) => item.id === ventaId);
  if (!venta || detalle.length === 0) {
    throw new Error(`No se encontró la venta guardada ${ventaId}.`);
  }
  return { venta, detalle };
}

/** OT-056: arma el ticket de una venta guardada. Lo usan el cobro y la reimpresión, para que salgan iguales. */
export function armarTicketVentaGuardada({
  venta,
  detalle,
  sucursal,
  empresa,
  logoBytes,
  mostrarSubtotalIva,
  ivaPorcentaje,
}: DatosTicketVenta) {
  const esApartado = venta.tipoOrigen === 'APARTADO';
  const esEfectivo = venta.metodoPago === 'EFECTIVO';
  return {
    tituloDocumento: esApartado ? 'APARTADO' : undefined,
    folio: venta.folio || venta.id.slice(0, 8).toUpperCase(),
    fecha: new Date(venta.fecha).toLocaleString(),
    cajero: venta.usuarioNombre,
    sucursal: venta.sucursalNombre,
    direccion: sucursal?.direccion,
    logoBytes,
    empresaNombre: empresa?.razonSocial,
    rfc: empresa?.rfc,
    regimenFiscal: empresa?.regimenFiscal,
    codigoPostal: sucursal?.codigoPostal,
    telefono: sucursal?.telefono,
    metodoPago: venta.metodoPago,
    estado: venta.estado,
    cliente: venta.clienteNombre || undefined,
    productos: detalle.map((item) => ({
      descripcion: item.descripcion,
      marca: item.marca,
      unidad: item.unidad,
      cantidad: item.cantidad,
      precioUnitario: item.precioVentaPactado,
      importe: item.cantidad * item.precioVentaPactado,
    })),
    subtotal: splitIvaIncluded(venta.total, ivaPorcentaje).subtotal,
    descuento: descuentoVentaGuardada(detalle),
    total: venta.total,
    anticipo: esApartado ? venta.anticipoTotal : undefined,
    saldoPendiente: esApartado ? venta.saldoPendiente : undefined,
    fechaVencimiento: esApartado ? venta.fechaVencimiento ?? undefined : undefined,
    recibido: esEfectivo ? (venta.efectivoRecibido ?? venta.total) : undefined,
    cambio: esEfectivo ? (venta.cambioEntregado ?? 0) : undefined,
    mensaje: esApartado ? 'Gracias por su apartado' : '¡Gracias por su compra!',
    mostrarSubtotalIva,
    ivaPorcentaje,
  };
}
