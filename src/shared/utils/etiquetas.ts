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
