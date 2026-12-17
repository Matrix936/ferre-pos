export function etiquetaTipoAjuste(tipo?: string | null): string {
  const norm = String(tipo ?? '').trim().toUpperCase();
  switch (norm) {
    case 'MERMA':
      return 'Merma';
    case 'AJUSTE_ENTRADA':
      return 'Ajuste de entrada';
    case 'AJUSTE_SALIDA':
      return 'Ajuste de salida';
    default:
      return String(tipo ?? '').trim() || '-';
  }
}

export function etiquetaCondicionPago(condicion?: string | null): string {
  const norm = String(condicion ?? '').trim().toUpperCase();
  switch (norm) {
    case 'CONTADO':
      return 'Contado';
    case 'CREDITO_15':
      return 'Crédito 15 días';
    case 'CREDITO_30':
      return 'Crédito 30 días';
    case 'CREDITO_45':
      return 'Crédito 45 días';
    case 'CREDITO_60':
      return 'Crédito 60 días';
    case 'CREDITO_90':
      return 'Crédito 90 días';
    case 'CREDITO_PERSONALIZADO':
      return 'Crédito personalizado';
    default:
      return String(condicion ?? '').trim() || '-';
  }
}

export function etiquetaNivelPrecio(nivel?: string | null): string {
  const raw = String(nivel ?? '').trim().toUpperCase();
  if (!raw) return 'Público';
  const hasPromo = raw.includes('+PROMO');
  const base = raw.replace(/\+PROMO/g, '').trim();
  let baseLabel: string;
  switch (base) {
    case 'MOSTRADOR':
    case 'CONSUMIDOR':
      baseLabel = 'Público';
      break;
    case 'MEDIO_MAYOREO':
      baseLabel = 'Medio mayoreo';
      break;
    case 'MAYOREO':
      baseLabel = 'Mayoreo';
      break;
    case 'DISTRIBUIDOR':
      baseLabel = 'Distribuidor';
      break;
    case 'MANUAL':
      baseLabel = 'Manual';
      break;
    case 'DIVERSO':
      baseLabel = 'Artículo diverso';
      break;
    default:
      baseLabel = String(nivel ?? '').trim() || 'Público';
      break;
  }
  return hasPromo ? `${baseLabel} + Promoción` : baseLabel;
}

export function etiquetaMetodoPago(metodo?: string | null): string {
  const norm = String(metodo ?? '').trim().toUpperCase();
  switch (norm) {
    case 'EFECTIVO':
      return 'Efectivo';
    case 'TARJETA':
      return 'Tarjeta';
    case 'TRANSFERENCIA':
      return 'Transferencia';
    case 'CREDITO':
      return 'Crédito';
    case 'APARTADO':
      return 'Apartado';
    case 'COTIZACION':
      return 'Cotización';
    default:
      return String(metodo ?? '').trim() || '-';
  }
}

export function etiquetaClienteMostrador(nombre?: string | null): string {
  const raw = String(nombre ?? '').trim();
  if (!raw) return 'Público general';
  const norm = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (norm === 'PUBLICO GENERAL') {
    return 'Público general';
  }
  return raw;
}

function humanizarCodigo(raw: string): string {
  const limpio = raw.trim().replace(/_/g, ' ').toLowerCase();
  if (!limpio) return '-';
  return limpio.charAt(0).toUpperCase() + limpio.slice(1);
}

export function etiquetaEntidadAuditoria(entidad?: string | null): string {
  const norm = String(entidad ?? '').trim().toUpperCase();
  switch (norm) {
    case 'VENTA':
      return 'Venta';
    case 'DEVOLUCION':
      return 'Devolución';
    case 'GARANTIA':
      return 'Garantía';
    case 'ORDEN_COMPRA':
      return 'Orden de compra';
    case 'COMPRA':
      return 'Compra';
    case 'COMPRA_COTIZACION':
      return 'Cotización de compra';
    case 'PAGO_COMPRA':
      return 'Pago a proveedor';
    case 'TRAZABILIDAD':
      return 'Trazabilidad';
    case 'APARTADO':
      return 'Apartado';
    case 'CAJA':
      return 'Caja';
    case 'TRASPASO':
      return 'Traspaso';
    case 'MERMA_AJUSTE':
      return 'Merma y ajuste';
    case 'INVENTARIO_COSTO':
      return 'Costo de inventario';
    case 'CATALOGO_TRUPER':
      return 'Catálogo Truper';
    case 'USUARIO_ACCESO_SUCURSAL':
      return 'Acceso a sucursal';
    default:
      return humanizarCodigo(String(entidad ?? ''));
  }
}

export function etiquetaAccionAuditoria(accion?: string | null): string {
  const norm = String(accion ?? '').trim().toUpperCase();
  switch (norm) {
    case 'CREAR':
      return 'Crear';
    case 'REGISTRAR':
      return 'Registrar';
    case 'ACTUALIZAR_ESTADO':
      return 'Actualizar estado';
    case 'CAMBIAR_ESTADO':
      return 'Cambiar estado';
    case 'AUTORIZACION_VENTA':
      return 'Autorización de venta';
    case 'PRECIO_BAJO_MINIMO_PERMITIDO':
      return 'Precio bajo el mínimo permitido';
    case 'CANCELACION_AUTO_AUTORIZADA':
      return 'Cancelación autoautorizada';
    case 'CANCELAR':
      return 'Cancelar';
    case 'CANCELAR_VENTA':
      return 'Cancelar venta';
    case 'REGISTRAR_PAGO_PROVEEDOR':
      return 'Registrar pago a proveedor';
    case 'REGISTRAR_PAGO':
      return 'Registrar pago';
    case 'CREAR_APARTADO':
      return 'Crear apartado';
    case 'LIQUIDAR':
      return 'Liquidar';
    case 'REGISTRAR_DEVOLUCION':
      return 'Registrar devolución';
    case 'DEVOLUCION_AUTO_AUTORIZADA':
      return 'Devolución autoautorizada';
    case 'REGISTRAR_GARANTIA':
      return 'Registrar garantía';
    case 'RESOLVER':
      return 'Resolver';
    case 'ABRIR':
      return 'Abrir caja';
    case 'CERRAR':
      return 'Cerrar caja';
    case 'MOVIMIENTO_INGRESO':
      return 'Ingreso de caja';
    case 'MOVIMIENTO_EGRESO':
      return 'Egreso de caja';
    case 'MIGRACION_OT010':
      return 'Migración de caja (OT-010)';
    case 'RECIBIR':
      return 'Recibir';
    case 'RECIBIR_EN_COMPRAS':
      return 'Recibir en compras';
    case 'MERMA':
      return 'Merma';
    case 'AJUSTE_ENTRADA':
      return 'Ajuste de entrada';
    case 'AJUSTE_SALIDA':
      return 'Ajuste de salida';
    case 'OTORGAR_ACCESO_SUCURSAL':
      return 'Otorgar acceso a sucursal';
    case 'REVOCAR_ACCESO_SUCURSAL':
      return 'Revocar acceso a sucursal';
    case 'ACTUALIZAR_CATALOGO_TRUPER_GENERAL':
      return 'Actualizar catálogo Truper';
    case 'ACTUALIZAR_CATALOGO_TRUPER_SUCURSAL':
      return 'Actualizar catálogo Truper en sucursal';
    case 'ALINEAR_COSTO_CATALOGO_TRUPER':
      return 'Alinear costo con catálogo Truper';
    default:
      return humanizarCodigo(String(accion ?? ''));
  }
}
