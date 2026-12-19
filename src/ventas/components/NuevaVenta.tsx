import { ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { alpha, useMediaQuery, useTheme } from '@mui/material';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Autocomplete,
  Badge,
  Box,
  Button,
  Chip,
  Checkbox,
  Divider,
  DialogContentText,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Menu,
  MenuItem,
  Paper,
  Select,
  Stack,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  AddCircleOutlined as AddCircleOutlineIcon,
  AccountBalance as AccountBalanceIcon,
  BookmarkBorder as BookmarkBorderIcon,
  CreditCard as CreditCardIcon,
  Delete as DeleteIcon,
  DescriptionOutlined as DescriptionOutlinedIcon,
  HourglassEmpty as HourglassEmptyIcon,
  InfoOutlined as InfoOutlinedIcon,
  Keyboard as KeyboardIcon,
  Money as MoneyIcon,
  PauseCircleOutlined as PauseCircleOutlineIcon,
  Payments as PaymentsIcon,
  Search as SearchIcon,
  SearchOff as SearchOffIcon,
  ShoppingCartOutlined as ShoppingCartOutlinedIcon,
  Undo as UndoIcon,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { Cliente, ProductoInventario, RegistrarVentaPayload, UnidadMedida } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { StatusChip } from '../../shared/components/StatusChip';
import { PasswordField } from '../../shared/components/PasswordField';
import { PresentacionSelector, calcularCantidadBase, type Presentacion } from '../../shared/components/PresentacionSelector';
import { RegistrarProductoRapidoDialog } from './RegistrarProductoRapidoDialog';
import { StockAgotadoModal } from './StockAgotadoModal';
import { BuscadorProductosPOS, type BuscadorProductosPOSHandle, type ProductoBuscadoPOS } from './BuscadorProductosPOS';
import { useBarcodeScanner } from '../../shared/hooks/useBarcodeScanner';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import type { Usuario as UsuarioSistema } from '../../usuarios/types';

import { buildEscposLogoRaster } from '../utils/escposLogo';
import { getAhorroPromocionUnitario, getPrecioNivelSinPromocion } from '../utils/ahorroPromocion';
import { armarTicketVentaGuardada, leerVentaGuardada } from '../utils/ticketVenta';
import { ventaRowSinCambios } from '../utils/ventaRow';
import { useVentaActiva } from '../context/VentaActivaContext';
import { formatMoney, toCents, fromCents } from '../../utils/money';
import { splitIvaIncluded } from '../../utils/iva';
import { etiquetaNivelPrecio } from '../../shared/utils/etiquetas';

export interface VentaRow {
  lineId: string;
  productoId: string;
  codigoProveedor?: string;
  descripcion: string;
  marca: string;
  marcaId: string;
  categoria: string;
  categoriaId: string;
  unidad: string;
  unidadId: string;
  cantidad: string;
  precioVenta: string;
  precioOriginal?: number | null;
  precioDescontado?: number | null;
  nombrePromo?: string | null;
  promocionId?: string | null;
  promoTipoDescuento?: string | null;
  promoValor?: number | null;
  promocionesActivas?: string[];
  promocionesAplicadas?: { id: string; nombre: string; tipoDescuento: string; valor: number; permitePerdida?: boolean }[];
  promoDescartada?: Array<{ nombre: string; motivo: 'COSTO' | 'PRECIO_MINIMO' }>;
  costoPromedio?: number;
  precioMostrador?: number;
  precioMedioMayoreoConIva?: number;
  precioMayoreoConIva?: number;
  precioDistribuidorConIva?: number;
  precioDistribuidor?: number;
  precioMayoreo?: number;
  precioMedioMayoreo?: number;
  precioMinimoVenta?: number;
  permitePerdida?: boolean;
  mayoreoApartir?: number;
  aGranel?: boolean;
  noEnCatalogo?: boolean;
  ventasNegativas?: boolean;
  tipoPrecioVendido?: string;
  origenPrecioBase?: 'MOSTRADOR' | 'CLIENTE' | 'CANTIDAD' | 'DIVERSO' | 'MANUAL';
  cajaInner: number;
  cajaMaster: number;
  presentacion: Presentacion;
  unidadCompra?: string;
  unidadVenta?: string;
  factorConversion?: number;
  modoCaptura?: ModoCapturaDimensional;
  tipoPrecioSeleccionado?: CotizacionTipoPrecio;
  precioYaResuelto?: boolean;
  stockDisponible?: number;
}

type ModoCapturaDimensional = 'venta' | 'base';

interface TicketEnEspera {
  id: number;
  referencia: string;
  productos: VentaRow[];
  total: number;
  creadoEn: string;
}

interface CajaActualResumen {
  sesion: {
    id: string;
    estado: string;
  };
}

interface VentaConfigGeneral {
  mayoreoGlobal: number;
  ivaPorcentaje: number;
  articuloDiversoTopeLinea: number;
  articuloDiversoTopeVenta: number;
  promocionesAcumulables: boolean;
  permitirPrecioManualTodos: boolean;
  permitirVentaBajoCostoGeneral: boolean;
  precioBajoMinimoModo: 'AUTORIZACION' | 'BLOQUEAR' | 'PERMITIR';
  apartadoDiasVencimiento: number;
}

interface PerifericosConfig {
  impresoraTickets: string;
  impresoraEtiquetas: string;
  ticketPaperWidth: number;
  ticketDensity: number;
  ticketLogoWidthDots: number;
  mostrarSubtotalIva: boolean;
  updatedAt: string;
}

interface EmpresaConfigFiscal {
  rfc: string;
  razonSocial: string;
  regimenFiscal: string;
  registroPatronal?: string | null;
  actualizadoAt: string;
}



interface ApartadoPreview extends CotizacionVentaPreview {}

type CotizacionTipoPrecio =
  | 'MOSTRADOR'
  | 'MEDIO_MAYOREO'
  | 'MAYOREO'
  | 'DISTRIBUIDOR';

interface CotizacionVentaPreview {
  productoId: string;
  descripcion: string;
  marca: string;
  unidad: string;
  cantidad: number;
  precioUnitario: number;
  precioOriginal: number;
  descuentoUnitario: number;
  importe: number;
  tipoPrecio: string;
}

interface CotizacionVentaResult {
  id: string;
  fecha: string;
  folio?: string;
}

const COTIZACION_TIPO_PRECIO_OPTIONS: { value: CotizacionTipoPrecio; label: string }[] = [
  { value: 'MOSTRADOR', label: 'Precio público' },
  { value: 'MEDIO_MAYOREO', label: 'Medio mayoreo' },
  { value: 'MAYOREO', label: 'Mayoreo' },
  { value: 'DISTRIBUIDOR', label: 'Distribuidor' },
];

interface CotizacionPrecargaDetalle {
  id?: string;
  productoId: string;
  productoCodigo: string;
  productoDescripcion: string;
  productoMarca?: string;
  productoUnidad?: string;
  cantidad: number;
  precioUnitario: number;
  precioOriginal?: number;
  descuentoUnitario?: number;
  tipoPrecio: string;
  promocionId?: string;
  promocionNombre?: string;
  promocionTipoDescuento?: string;
  promocionValor?: string;
}

interface CotizacionPrecarga {
  id: string;
  clienteId: string;
  clienteNombre: string;
  sucursalId: string;
  detalles: CotizacionPrecargaDetalle[];
}

const CAJA_STATUS_TIMEOUT_MS = 8_000;

const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        window.clearTimeout(timeoutId);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timeoutId);
        reject(error);
      },
    );
  });

const getPrecioOriginal = (row: VentaRow) => Number(row.precioOriginal || row.precioVenta || 0);
const getPrecioFinal = (row: VentaRow) => Number(row.precioVenta || 0);
const getDescuentoUnitario = (row: VentaRow) => Math.max(0, getPrecioOriginal(row) - getPrecioFinal(row));
const precioConPromo = (precio: number, tipo?: string | null, valor?: number | null) => {
  if (!tipo || !valor || valor <= 0) return precio;
  if (tipo === 'PORCENTAJE') return fromCents(toCents(precio * (1 - valor / 100)));
  if (tipo === 'MONTO_FIJO') return fromCents(toCents(Math.max(0, precio - valor)));
  return precio;
};
const normalizeTipoCliente = (tipo?: string | null) => tipo?.trim().toUpperCase() || 'CONSUMIDOR';
const normalizeTipoPrecio = (tipo?: string | null): CotizacionTipoPrecio => {
  const norm = tipo?.trim().toUpperCase() || '';
  if (norm === 'MEDIO_MAYOREO' || norm === 'MAYOREO' || norm === 'DISTRIBUIDOR') return norm;
  return 'MOSTRADOR';
};
const formatCantidadCompacta = (cantidad: number) => {
  if (!Number.isFinite(cantidad)) return '0';
  if (Number.isInteger(cantidad)) return cantidad.toString();
  return cantidad.toFixed(3).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '');
};
const cleanUnitLabel = (value?: string | null, fallback = 'unidad') => {
  const normalized = value?.trim();
  return normalized && normalized.length > 0 ? normalized : fallback;
};
const getFactorConversion = (factor?: number | null) => {
  const parsed = Number(factor || 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
};
const isDimensionalProduct = (item: Pick<VentaRow, 'unidadCompra' | 'unidadVenta' | 'factorConversion'>) => {
  const factor = getFactorConversion(item.factorConversion);
  const unidadCompra = cleanUnitLabel(item.unidadCompra, '');
  const unidadVenta = cleanUnitLabel(item.unidadVenta, '');
  return factor > 1.0001 && unidadCompra.length > 0 && unidadVenta.length > 0 && unidadCompra.toLowerCase() !== unidadVenta.toLowerCase();
};
const resolveVentaUnits = (
  producto: Pick<ProductoInventario, 'unidad' | 'unidadCompra' | 'unidadVenta' | 'factorConversion'>,
) => {
  const unidadInventario = cleanUnitLabel(producto.unidad, 'Pieza');
  const unidadVenta = cleanUnitLabel(producto.unidadVenta, unidadInventario);
  const unidadCompra = cleanUnitLabel(producto.unidadCompra, unidadInventario);
  const factor = getFactorConversion(producto.factorConversion);
  const isDimensional =
    factor > 1.0001 && unidadCompra.length > 0 && unidadVenta.length > 0 && unidadCompra.toLowerCase() !== unidadVenta.toLowerCase();

  return {
    unidad: isDimensional ? unidadVenta : unidadInventario,
    unidadCompra: isDimensional ? unidadCompra : unidadInventario,
    unidadVenta: isDimensional ? unidadVenta : unidadInventario,
    factorConversion: isDimensional ? factor : 1,
  };
};
const canCaptureBaseUnit = (
  item: Pick<VentaRow, 'aGranel' | 'unidadCompra' | 'unidadVenta' | 'factorConversion'>,
) => Boolean(item.aGranel) && isDimensionalProduct(item as Pick<VentaRow, 'unidadCompra' | 'unidadVenta' | 'factorConversion'>);
const getRowMode = (row: VentaRow): ModoCapturaDimensional =>
  canCaptureBaseUnit(row) && row.modoCaptura === 'base' ? 'base' : 'venta';
const getDisplayUnit = (row: VentaRow) =>
  getRowMode(row) === 'base'
    ? cleanUnitLabel(row.unidadCompra, row.unidad || 'unidad')
    : cleanUnitLabel(row.unidadVenta, row.unidad || 'unidad');
const toInternalSaleQuantity = (capturedQuantity: number, factorConversion?: number, mode: ModoCapturaDimensional = 'venta') => {
  if (!Number.isFinite(capturedQuantity) || capturedQuantity <= 0) return 0;
  const factor = getFactorConversion(factorConversion);
  if (mode === 'base') {
    return Number((capturedQuantity / factor).toFixed(3));
  }
  return Number(capturedQuantity.toFixed(3));
};
const toDisplayedSaleQuantity = (internalQuantity: number, factorConversion?: number, mode: ModoCapturaDimensional = 'venta') => {
  if (!Number.isFinite(internalQuantity) || internalQuantity <= 0) return 0;
  const factor = getFactorConversion(factorConversion);
  if (mode === 'base') {
    return Number((internalQuantity * factor).toFixed(3));
  }
  return Number(internalQuantity.toFixed(3));
};
const getRowDisplayedQuantity = (row: VentaRow) =>
  toDisplayedSaleQuantity(Number(row.cantidad || 0), row.factorConversion, getRowMode(row));
const getRowQuantityFieldValue = (row: VentaRow) => {
  if (!isDimensionalProduct(row)) return row.cantidad;
  const quantity = getRowDisplayedQuantity(row);
  if (!Number.isFinite(quantity) || quantity <= 0) return row.cantidad;
  return formatCantidadCompacta(quantity);
};
const getRowStockBaseQuantity = (row: VentaRow) => {
  const cantidadComercial = calcularCantidadBase(
    Number(row.cantidad || 0),
    row.presentacion,
    row.cajaInner,
    row.cajaMaster,
  );
  return Number((cantidadComercial * getFactorConversion(row.factorConversion)).toFixed(3));
};
const getModoVentaLabel = (row: VentaRow, mode: ModoCapturaDimensional) => {
  const unidad = mode === 'base'
    ? cleanUnitLabel(row.unidadCompra, row.unidad || 'unidad')
    : cleanUnitLabel(row.unidadVenta, row.unidad || 'unidad');
  return `Por ${unidad.toLowerCase()}`;
};
const getDimensionalSummary = (
  item: Pick<VentaRow, 'unidadCompra' | 'unidadVenta' | 'factorConversion'>,
  quantityInternal: number,
) => {
  const unidadVenta = cleanUnitLabel(item.unidadVenta, 'unidad');
  const unidadCompra = cleanUnitLabel(item.unidadCompra, unidadVenta);
  const factor = getFactorConversion(item.factorConversion);
  const quantityBase = Number((quantityInternal * factor).toFixed(3));
  return {
    unidadVenta,
    unidadCompra,
    factor,
    quantityBase,
  };
};

const getCurrentTier = (row: VentaRow): CotizacionTipoPrecio => {
  if (row.tipoPrecioSeleccionado) return row.tipoPrecioSeleccionado;
  return getBaseTipoPrecio(row.tipoPrecioVendido);
};
const formatTipoPrecioLabel = (tipo?: string | null) => etiquetaNivelPrecio(normalizeTipoPrecio(tipo));
const getBaseTipoPrecio = (tipo?: string | null): CotizacionTipoPrecio => {
  const base = (tipo?.trim().toUpperCase() || '').split('+')[0];
  return normalizeTipoPrecio(base);
};
const inferOrigenPrecioBase = (tipo?: string | null): VentaRow['origenPrecioBase'] => {
  const base = getBaseTipoPrecio(tipo);
  if ((tipo?.trim().toUpperCase() || '') === 'DIVERSO') return 'DIVERSO';
  // OT-057: la cotización guarda el precio manual como tipo_precio = 'MANUAL'; se cobra por esa ruta.
  if ((tipo?.trim().toUpperCase() || '') === 'MANUAL') return 'MANUAL';
  return base === 'MOSTRADOR' ? 'MOSTRADOR' : 'CLIENTE';
};
const precioPorTipoCliente = (row: VentaRow, tipoCliente?: string | null) => {
  switch (normalizeTipoCliente(tipoCliente)) {
    case 'MEDIO_MAYOREO': {
      const p = Number(row.precioMedioMayoreo || row.precioMedioMayoreoConIva || 0);
      if (p > 0) return { precio: p, tipo: 'MEDIO_MAYOREO' };
      break;
    }
    case 'MAYOREO': {
      const p = Number(row.precioMayoreo || row.precioMayoreoConIva || 0);
      if (p > 0) return { precio: p, tipo: 'MAYOREO' };
      break;
    }
    case 'DISTRIBUIDOR': {
      const p = Number(row.precioDistribuidor || row.precioDistribuidorConIva || 0);
      if (p > 0) return { precio: p, tipo: 'DISTRIBUIDOR' };
      break;
    }
    default: {}
  }
  return { precio: Number(row.precioMostrador || row.precioOriginal || row.precioVenta || 0), tipo: 'MOSTRADOR' };
};
const isRowUnderCostBlocked = (row: VentaRow, permitirVentaBajoCostoGeneral: boolean): boolean => {
  if (row.productoId === 'VENTA-DIVERSA') return false;
  const precio = Number(row.precioVenta || 0);
  const costo = Number(row.costoPromedio || 0);
  if (precio <= 0 || costo <= 0) return false;
  if (precio + 0.001 >= costo) return false;
  if (permitirVentaBajoCostoGeneral) return false;
  if (row.origenPrecioBase !== 'MANUAL' && Boolean(row.promocionId) && Boolean(row.permitePerdida)) {
    return false;
  }
  return true;
};

const isRowManualBelowMin = (row: VentaRow): boolean => {
  if (row.productoId === 'VENTA-DIVERSA' || row.origenPrecioBase !== 'MANUAL') return false;
  const precio = Number(row.precioVenta || 0);
  const precioMinimo = Number(row.precioMinimoVenta || 0);
  return precio > 0 && precioMinimo > 0 && precio + 0.0001 < precioMinimo;
};

// OT-055: texto de la segunda línea de Importe y su detalle. Solo lee lo que el renglón ya trae calculado.
const formatValorPromo = (tipo?: string | null, valor?: number | null) => {
  if (!valor) return '';
  return tipo === 'PORCENTAJE' ? ` (${formatCantidadCompacta(valor)}%)` : ` (${formatMoney(valor)})`;
};
const NIVEL_PRECIO_TEXTO: Record<Exclude<CotizacionTipoPrecio, 'MOSTRADOR'>, { corto: string; largo: string }> = {
  MEDIO_MAYOREO: { corto: 'Medio', largo: 'medio mayoreo' },
  MAYOREO: { corto: 'Mayoreo', largo: 'mayoreo' },
  DISTRIBUIDOR: { corto: 'Distribuidor', largo: 'distribuidor' },
};
// OT-056: en verde solo va el descuento por promoción, con la misma función que ahorroTotal: la suma de los
// renglones es el "Ahorro" del pie. El nivel de precio y el precio manual son informativos y van en gris.
const getAhorroRenglon = (row: VentaRow, cantidadBase: number) => {
  const precioPublico = Number(row.precioMostrador || 0);
  if (row.origenPrecioBase === 'MANUAL') {
    const precioLista = precioPublico || Number(row.precioOriginal || 0);
    return {
      texto: precioLista > 0 ? `Precio manual · lista ${formatMoney(precioLista)}` : 'Precio manual',
      detalle: `Precio capturado manualmente.${precioLista > 0 ? ` Precio de lista: ${formatMoney(precioLista)}.` : ''} No cuenta como descuento.`,
      precioOriginal: null,
      esDescuento: false,
    };
  }

  const descuentoUnitario = getAhorroPromocionUnitario(row);
  const tipoBase = getBaseTipoPrecio(row.tipoPrecioVendido);
  const nivel = tipoBase === 'MOSTRADOR' ? null : NIVEL_PRECIO_TEXTO[tipoBase];
  const porCantidad = row.origenPrecioBase === 'CANTIDAD' ? ' por cantidad' : '';
  const descartadas = (row.promoDescartada ?? []).map(
    (promo) => `No se aplicó ${promo.nombre}: el precio quedaría por debajo del ${promo.motivo === 'COSTO' ? 'costo del producto' : 'precio mínimo permitido'}.`,
  );

  if (descuentoUnitario <= 0) {
    if (!nivel) return { texto: '', detalle: descartadas.join('\n'), precioOriginal: null, esDescuento: false };
    return {
      texto: precioPublico > 0 ? `${nivel.corto} · público ${formatMoney(precioPublico)}` : nivel.corto,
      detalle: [`Precio de ${nivel.largo}${porCantidad}. No cuenta como descuento.`, ...descartadas].join('\n'),
      precioOriginal: null,
      esDescuento: false,
    };
  }

  const precioNivel = getPrecioNivelSinPromocion(row);
  const nombresDescartados = new Set(row.promoDescartada?.map((promo) => promo.nombre) ?? []);
  const promociones = Array.from(new Set([row.nombrePromo, ...(row.promocionesActivas ?? [])]))
    .filter((nombre): nombre is string => Boolean(nombre) && !nombresDescartados.has(nombre as string));
  const detalle = [
    `${nivel ? `Precio de ${nivel.largo}${porCantidad}` : 'Precio original'}: ${formatMoney(precioNivel)}`,
    `Ahorro: ${formatMoney(descuentoUnitario)} c/u`,
  ];
  promociones.forEach((nombre) => {
    const aplicada = row.promocionesAplicadas?.find((promo) => promo.nombre === nombre);
    const valor = aplicada
      ? formatValorPromo(aplicada.tipoDescuento, aplicada.valor)
      : nombre === row.nombrePromo ? formatValorPromo(row.promoTipoDescuento, row.promoValor) : '';
    detalle.push(`Promoción: ${nombre}${valor}`);
  });
  const concepto = promociones.length > 1 ? `${promociones.length} promociones` : promociones[0] ?? 'Promoción';
  const monto = fromCents(toCents(descuentoUnitario * cantidadBase));
  return {
    texto: monto > 0 ? `\u2212${formatMoney(monto)} · ${concepto}` : '',
    detalle: [...detalle, ...descartadas].join('\n'),
    precioOriginal: precioNivel,
    esDescuento: true,
  };
};
const aplicarPromoPreview = (
  row: VentaRow,
  precioBase: number,
  tipoBase: string,
  origenPrecioBase: VentaRow['origenPrecioBase'],
  promocionesAcumulables: boolean,
  permitirVentaBajoCostoGeneral = false,
) => {
  const promosRaw =
    row.promocionesAplicadas?.length
      ? row.promocionesAplicadas
      : (row.promocionId && row.nombrePromo && row.promoTipoDescuento && typeof row.promoValor === 'number'
          ? [{ id: row.promocionId, nombre: row.nombrePromo, tipoDescuento: row.promoTipoDescuento, valor: row.promoValor, permitePerdida: row.permitePerdida }]
          : []);
  if (promosRaw.length === 0) {
    return {
      precioVenta: precioBase,
      precioOriginal: tipoBase === 'MOSTRADOR' ? row.precioOriginal ?? null : row.precioMostrador ?? precioBase,
      tipoPrecioVendido: tipoBase,
      origenPrecioBase,
    };
  }

  const original = Math.round(precioBase * 100) / 100;
  const costo = Number(row.costoPromedio || 0);
  const precioMinimo = Number(row.precioMinimoVenta || 0);

  // Phase 0: Filter EACH promo individually against ORIGINAL price
  const promosDescartadas: Array<{ nombre: string; motivo: 'COSTO' | 'PRECIO_MINIMO' }> = [];
  const validPromos = promosRaw.filter(p => {
    const d = precioConPromo(original, p.tipoDescuento, p.valor);
    if (d >= original) return false;
    if (!p.permitePerdida && !permitirVentaBajoCostoGeneral && d + 0.0001 < costo) {
      promosDescartadas.push({ nombre: p.nombre, motivo: 'COSTO' });
      return false;
    }
    if (!p.permitePerdida && precioMinimo > 0 && d + 0.0001 < precioMinimo) {
      promosDescartadas.push({ nombre: p.nombre, motivo: 'PRECIO_MINIMO' });
      return false;
    }
    return true;
  });
  if (validPromos.length === 0) {
    return {
      precioVenta: precioBase,
      precioOriginal: tipoBase === 'MOSTRADOR' ? row.precioOriginal ?? null : row.precioMostrador ?? precioBase,
      tipoPrecioVendido: tipoBase,
      origenPrecioBase,
      promoDescartada: promosDescartadas,
    };
  }

  if (promocionesAcumulables) {
    // Phase 1a: apply sequentially, re-validating each step
    let current = original;
    const aplicadas: typeof promosRaw = [];
    for (const p of validPromos) {
      const d = precioConPromo(current, p.tipoDescuento, p.valor);
      if (d >= current) continue;
      if (!p.permitePerdida && !permitirVentaBajoCostoGeneral && d + 0.0001 < costo) continue;
      if (!p.permitePerdida && precioMinimo > 0 && d + 0.0001 < precioMinimo) continue;
      current = d;
      aplicadas.push(p);
    }
    if (aplicadas.length === 0) {
      return {
        precioVenta: precioBase,
        precioOriginal: tipoBase === 'MOSTRADOR' ? row.precioOriginal ?? null : row.precioMostrador ?? precioBase,
        tipoPrecioVendido: tipoBase,
        origenPrecioBase,
        promoDescartada: promosDescartadas,
      };
    }
    return {
      precioVenta: current,
      precioOriginal: original,
      tipoPrecioVendido: `${tipoBase}+PROMO`,
      origenPrecioBase,
      promoDescartada: promosDescartadas,
    };
  }

  // Phase 1b: pick the best single promo from validPromos
  let bestP = validPromos[0];
  let bestD = precioConPromo(original, bestP.tipoDescuento, bestP.valor);
  for (let i = 1; i < validPromos.length; i++) {
    const d = precioConPromo(original, validPromos[i].tipoDescuento, validPromos[i].valor);
    if (d + 0.0001 < bestD) { bestD = d; bestP = validPromos[i]; }
  }
  // Safety guard (mirrors products.rs:349-352)
  if (bestD < original && (bestP.permitePerdida || permitirVentaBajoCostoGeneral
      || (bestD + 0.0001 >= costo && (precioMinimo <= 0 || bestD + 0.0001 >= precioMinimo)))) {
    return {
      precioVenta: bestD,
      precioOriginal: original,
      tipoPrecioVendido: `${tipoBase}+PROMO`,
      origenPrecioBase,
      promoDescartada: promosDescartadas,
    };
  }
  return {
    precioVenta: precioBase,
    precioOriginal: tipoBase === 'MOSTRADOR' ? row.precioOriginal ?? null : row.precioMostrador ?? precioBase,
    tipoPrecioVendido: tipoBase,
    origenPrecioBase,
    promoDescartada: promosDescartadas,
  };
};
const resolvePrecioVentaRow = (row: VentaRow, cantidad: number, tipoCliente?: string | null, mayoreoGlobal = 0, promocionesAcumulables = false, permitirVentaBajoCostoGeneral = false) => {
  if (row.origenPrecioBase === 'MANUAL') {
    return {
      precioVenta: Number(row.precioVenta || 0),
      precioOriginal: row.precioOriginal ?? null,
      tipoPrecioVendido: row.tipoPrecioVendido,
      origenPrecioBase: 'MANUAL' as const,
      promoDescartada: [],
    };
  }
  // OT-037 (QA-28): conservar el nivel explícito elegido distinto de Púb (MOSTRADOR)
  // al cambiar la cantidad o recalcular, evitando desincronizar etiqueta y precio.
  if (row.tipoPrecioSeleccionado && row.tipoPrecioSeleccionado !== 'MOSTRADOR') {
    const tier = row.tipoPrecioSeleccionado;
    const tierPrice =
      tier === 'MEDIO_MAYOREO'
        ? (row.precioMedioMayoreoConIva ?? Number(row.precioMedioMayoreo ?? 0))
        : tier === 'MAYOREO'
          ? (row.precioMayoreoConIva ?? Number(row.precioMayoreo ?? 0))
          : (row.precioDistribuidorConIva ?? Number(row.precioDistribuidor ?? 0));
    if (tierPrice > 0) {
      return aplicarPromoPreview(row, tierPrice, tier, 'CLIENTE', promocionesAcumulables, permitirVentaBajoCostoGeneral);
    }
  }
  const precioMostrador = row.precioMostrador ?? row.precioOriginal ?? Number(row.precioVenta || 0);
  const precioCliente = precioPorTipoCliente(row, tipoCliente);
  if (normalizeTipoCliente(tipoCliente) !== 'CONSUMIDOR' && precioCliente.tipo !== 'MOSTRADOR') {
    return aplicarPromoPreview(row, precioCliente.precio, precioCliente.tipo, 'CLIENTE', promocionesAcumulables, permitirVentaBajoCostoGeneral);
  }
  const mayoreo = Number(row.mayoreoApartir || 0) || mayoreoGlobal;
  if (mayoreo > 0 && cantidad >= mayoreo) {
    const precioMedioMayoreo = Number(row.precioMedioMayoreoConIva || 0);
    if (precioMedioMayoreo > 0 && precioMedioMayoreo < precioMostrador) {
      return aplicarPromoPreview(row, precioMedioMayoreo, 'MEDIO_MAYOREO', 'CANTIDAD', promocionesAcumulables, permitirVentaBajoCostoGeneral);
    }
  }
  return aplicarPromoPreview(row, precioMostrador, 'MOSTRADOR', 'MOSTRADOR', promocionesAcumulables, permitirVentaBajoCostoGeneral);
};
const resolvePrecioCotizacionRow = (row: VentaRow, tipoPrecio: CotizacionTipoPrecio, promocionesAcumulables = false, permitirVentaBajoCostoGeneral = false) => {
  if (row.origenPrecioBase === 'MANUAL') {
    return {
      precioVenta: Number(row.precioVenta || 0),
      precioOriginal: Number(row.precioOriginal ?? row.precioVenta) || 0,
      tipoPrecioVendido: row.tipoPrecioVendido || 'MANUAL',
      origenPrecioBase: 'MANUAL' as const,
      promoDescartada: [],
    };
  }

  if (row.precioYaResuelto) {
    return {
      precioVenta: Number(row.precioVenta || 0),
      precioOriginal: Number(row.precioOriginal ?? row.precioVenta) || 0,
      tipoPrecioVendido: row.tipoPrecioVendido || 'MOSTRADOR',
      origenPrecioBase: row.origenPrecioBase || 'MOSTRADOR',
      promoDescartada: [],
    };
  }

  const rowTier = getCurrentTier(row);
  const tipoEfectivo = normalizeTipoPrecio(rowTier) || tipoPrecio;

  const precioMostrador = row.precioMostrador ?? row.precioOriginal ?? Number(row.precioVenta || 0);
  let precioBase = precioMostrador;
  let tipoBase: CotizacionTipoPrecio = 'MOSTRADOR';

  switch (tipoEfectivo) {
    case 'MEDIO_MAYOREO':
      if (Number(row.precioMedioMayoreoConIva || 0) > 0) {
        precioBase = Number(row.precioMedioMayoreoConIva || 0);
        tipoBase = 'MEDIO_MAYOREO';
      }
      break;
    case 'MAYOREO':
      if (Number(row.precioMayoreoConIva || 0) > 0) {
        precioBase = Number(row.precioMayoreoConIva || 0);
        tipoBase = 'MAYOREO';
      }
      break;
    case 'DISTRIBUIDOR':
      if (Number(row.precioDistribuidorConIva || 0) > 0) {
        precioBase = Number(row.precioDistribuidorConIva || 0);
        tipoBase = 'DISTRIBUIDOR';
      }
      break;
default:
      return aplicarPromoPreview(row, precioMostrador, 'MOSTRADOR', 'MOSTRADOR', promocionesAcumulables, permitirVentaBajoCostoGeneral);
  }

  return aplicarPromoPreview(row, precioBase, tipoBase, 'CLIENTE', promocionesAcumulables, permitirVentaBajoCostoGeneral);
};
const ventaRowFromProducto = (
  producto: ProductoInventario,
  cantidad: number,
  tipoCliente?: string | null,
  mayoreoGlobal = 0,
  overrides?: Partial<Pick<VentaRow, 'lineId' | 'presentacion' | 'modoCaptura'>>,
  promocionesAcumulables = false,
  permitirVentaBajoCostoGeneral = false,
): VentaRow => {
  const unidades = resolveVentaUnits(producto);
  const baseRow: VentaRow = {
    lineId: overrides?.lineId ?? crypto.randomUUID(),
    productoId: producto.id,
    codigoProveedor: producto.codigoProveedor,
    descripcion: producto.descripcion,
    marca: producto.marca,
    marcaId: producto.marcaId,
    categoria: producto.categoria,
    categoriaId: producto.categoriaId,
    unidad: unidades.unidad,
    unidadId: producto.unidadId,
    cantidad: String(cantidad),
    precioVenta: String(producto.precioVenta ?? 0),
    precioOriginal: producto.precioOriginal ?? null,
    precioDescontado: producto.precioDescontado ?? null,
    nombrePromo: producto.nombrePromo ?? null,
    promocionId: producto.promocionId ?? null,
    promoTipoDescuento: producto.promoTipoDescuento ?? null,
    promoValor: producto.promoValor ?? null,
    promocionesActivas: producto.promocionesActivas ?? [],
    promocionesAplicadas: producto.promocionesAplicadas ?? [],
    costoPromedio: producto.costoPromedio ?? 0,
    precioMostrador: producto.precioOriginal ?? producto.precioVenta ?? 0,
    precioMedioMayoreoConIva: producto.precioMedioMayoreoConIva ?? 0,
    precioMayoreoConIva: producto.precioMayoreoConIva ?? 0,
    precioDistribuidorConIva: producto.precioDistribuidorConIva ?? 0,
    precioDistribuidor: producto.precioDistribuidor ?? 0,
    precioMayoreo: producto.precioMayoreo ?? 0,
    precioMedioMayoreo: producto.precioMedioMayoreo ?? 0,
    precioMinimoVenta: producto.precioMinimoVenta ?? 0,
    permitePerdida: producto.permitePerdida ?? false,
    mayoreoApartir: producto.mayoreoApartir ?? 0,
    aGranel: producto.aGranel ?? false,
    noEnCatalogo: producto.noEnCatalogo ?? false,
    ventasNegativas: producto.ventasNegativas ?? false,
    tipoPrecioVendido: producto.nombrePromo ? 'MOSTRADOR+PROMO' : 'MOSTRADOR',
    origenPrecioBase: 'MOSTRADOR',
    cajaInner: producto.cajaInner ?? 0,
    cajaMaster: producto.cajaMaster ?? 0,
    presentacion: overrides?.presentacion ?? 'unidad',
    unidadCompra: unidades.unidadCompra,
    unidadVenta: unidades.unidadVenta,
    factorConversion: unidades.factorConversion,
    modoCaptura: overrides?.modoCaptura ?? 'venta',
    stockDisponible: producto.stock,
  };
   const resolved = resolvePrecioVentaRow(baseRow, cantidad, tipoCliente, mayoreoGlobal, promocionesAcumulables, permitirVentaBajoCostoGeneral);
  return {
    ...baseRow,
    precioVenta: String(resolved.precioVenta),
    precioOriginal: resolved.precioOriginal,
    tipoPrecioVendido: resolved.tipoPrecioVendido,
    origenPrecioBase: resolved.origenPrecioBase,
    promoDescartada: resolved.promoDescartada ?? [],
  };
};
const normalizeQuantityInput = (value: string, allowDecimal: boolean) => {
  const normalized = value.replace(',', '.');
  if (allowDecimal || normalized.trim() === '') return normalized;
  return normalized;
};

const isValidQuantity = (value: string, allowDecimal = true) => {
  const trimmed = value.trim();
  const pattern = allowDecimal ? /^\d+(\.\d{0,3})?$/ : /^\d+$/;
  if (!pattern.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0;
};
const isValidMoney = (value: string) => {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{0,2})?$/.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0;
};

function ButtonContentWithShortcut({ children, shortcut }: { children: ReactNode; shortcut: string }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
      {children}
      <Box
        component="kbd"
        sx={{
          px: 0.65,
          py: 0.1,
          borderRadius: 0.75,
          border: '1px solid',
          borderColor: 'currentColor',
          fontFamily: 'inherit',
          fontSize: '0.68rem',
          fontWeight: 700,
          lineHeight: 1.35,
          opacity: 0.65,
        }}
      >
        {shortcut}
      </Box>
    </Box>
  );
}

interface CarritoRowAcciones {
  seleccionar: (index: number) => void;
  updateRow: (lineId: string, field: 'cantidad' | 'precioVenta', value: string) => void;
  updatePresentacion: (lineId: string, presentacion: Presentacion) => void;
  updateModoCaptura: (lineId: string, modoCaptura: ModoCapturaDimensional) => void;
  handleTierSelect: (lineId: string, tier: CotizacionTipoPrecio) => void;
  handleVerInfo: (row: VentaRow) => void;
  removeRow: (lineId: string) => void;
}

interface CarritoRowPOSProps {
  row: VentaRow;
  index: number;
  pageIndex: number;
  selected: boolean;
  recienAgregada: boolean;
  isSmallScreen: boolean;
  isCompactDesktop: boolean;
  precioEditable: boolean;
  permitirVentaBajoCostoGeneral: boolean;
  precioBajoMinimoModo: 'AUTORIZACION' | 'BLOQUEAR' | 'PERMITIR';
  stockSolicitadoProducto: number;
  acciones: CarritoRowAcciones;
}

// OT-055: anchos fijos del carrito; los usan el encabezado y los controles de cada renglón.
// `altoFila` cubre descripción de dos líneas y "Mayoreo desde N", para que los renglones sin avisos midan lo mismo.
const ANCHOS_CARRITO = {
  compacto: {
    foto: 46, cantidad: 302, precio: 160, importe: 172, acciones: 76, minTabla: 980, altoFila: 56,
    campoCantidad: 68, unidad: 64, presentacion: 150, campoPrecio: 76, nivel: 68, altoControl: 28,
  },
  amplio: {
    foto: 52, cantidad: 366, precio: 222, importe: 196, acciones: 98, minTabla: 1180, altoFila: 64,
    campoCantidad: 88, unidad: 80, presentacion: 150, campoPrecio: 94, nivel: 84, altoControl: 34,
  },
} as const;

// Fila del carrito memorizada (OT-032): solo se redibuja cuando cambian su renglón o su estado
// de selección/resaltado; las acciones llegan en un objeto estable.
const CarritoRowPOS = memo(function CarritoRowPOS({
  row,
  index,
  pageIndex,
  selected,
  recienAgregada,
  isSmallScreen: _isSmallScreen,
  isCompactDesktop,
  precioEditable,
  permitirVentaBajoCostoGeneral,
  precioBajoMinimoModo,
  stockSolicitadoProducto,
  acciones,
}: CarritoRowPOSProps) {
  const theme = useTheme();
  const anchos = isCompactDesktop ? ANCHOS_CARRITO.compacto : ANCHOS_CARRITO.amplio;
  const cantidadBase = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
  const ahorro = getAhorroRenglon(row, cantidadBase);
  const bajoCostoBloqueado = isRowUnderCostBlocked(row, permitirVentaBajoCostoGeneral);
  const manualBajoMinimo = !bajoCostoBloqueado && isRowManualBelowMin(row);
  const manualBajoMinimoBloqueado = manualBajoMinimo && precioBajoMinimoModo === 'BLOQUEAR';
  const stockExcedido =
    row.productoId !== 'VENTA-DIVERSA' &&
    !row.ventasNegativas &&
    typeof row.stockDisponible === 'number' &&
    stockSolicitadoProducto > row.stockDisponible + 0.0001;
  const subtituloProducto = [row.codigoProveedor, row.marca].filter(Boolean).join(' · ');
  return (
    <TableRow
      hover
      selected={selected}
      onClick={() => acciones.seleccionar(index)}
      sx={{
        contain: 'layout style',
        height: anchos.altoFila,
        '& > td': { verticalAlign: 'middle' },
        ...(recienAgregada
          ? { transition: 'background-color 300ms ease-out', bgcolor: alpha(theme.palette.success.main, 0.14) }
          : { bgcolor: 'transparent' }),
      }}
    >
      <RowNumberCell index={pageIndex} />
      <TableCell sx={{ p: isCompactDesktop ? 0.5 : 0.75 }}>
        <AvatarProductoTruper
          codigo={row.codigoProveedor || row.productoId}
          descripcion={row.descripcion}
          sx={{ width: 32, height: 32 }}
          hoverZoom
        />
      </TableCell>
      <TableCell align="left" sx={{ textAlign: 'left !important' }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.35, minWidth: 0 }}>
          <Typography
            variant="body2"
            title={row.descripcion}
            sx={{
              fontWeight: 700,
              fontSize: isCompactDesktop ? '0.82rem' : '0.88rem',
              whiteSpace: 'normal',
              wordBreak: 'break-word',
              lineHeight: 1.22,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              textAlign: 'left',
            }}
          >
            {row.descripcion}
          </Typography>
          {subtituloProducto ? (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontSize: '0.72rem', lineHeight: 1.15, textAlign: 'left' }}
            >
              {subtituloProducto}
            </Typography>
          ) : null}
          {(bajoCostoBloqueado || manualBajoMinimoBloqueado || manualBajoMinimo || stockExcedido) ? (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.15 }}>
              {bajoCostoBloqueado ? (
                <Tooltip title={`El precio (${formatMoney(Number(row.precioVenta || 0))}) es menor al costo (${formatMoney(Number(row.costoPromedio || 0))}).`}>
                  <span>
                    <StatusChip label="Bajo el costo" color="error" sx={{ height: 21, fontSize: '0.7rem' }} />
                  </span>
                </Tooltip>
              ) : manualBajoMinimoBloqueado ? (
                <Tooltip title={`Precio menor al mínimo configurado (${formatMoney(Number(row.precioMinimoVenta || 0))}). La sucursal bloquea ventas bajo el mínimo.`}>
                  <span>
                    <StatusChip label="Bajo el mínimo" color="error" sx={{ height: 21, fontSize: '0.7rem' }} />
                  </span>
                </Tooltip>
              ) : manualBajoMinimo ? (
                <Tooltip
                  title={
                    precioBajoMinimoModo === 'PERMITIR'
                      ? `Precio menor al mínimo configurado (${formatMoney(Number(row.precioMinimoVenta || 0))}). Permitido por configuración; se registrará en bitácora.`
                      : `Precio menor al mínimo configurado (${formatMoney(Number(row.precioMinimoVenta || 0))}).`
                  }
                >
                  <span>
                    <StatusChip
                      label={precioBajoMinimoModo === 'PERMITIR' ? 'Bajo el mínimo' : 'Requiere autorización'}
                      color="warning"
                      sx={{ height: 21, fontSize: '0.7rem' }}
                    />
                  </span>
                </Tooltip>
              ) : null}
              {stockExcedido && typeof row.stockDisponible === 'number' ? (
                <Tooltip
                  title={`Solicitado en ticket: ${formatCantidadCompacta(stockSolicitadoProducto)} ${cleanUnitLabel(row.unidadCompra, row.unidad || 'unidad')} · Disponible: ${formatCantidadCompacta(row.stockDisponible)}`}
                >
                  <span>
                    <StatusChip
                      label={`Disponible: ${formatCantidadCompacta(row.stockDisponible)}`}
                      color="error"
                      sx={{ height: 21, fontSize: '0.7rem' }}
                    />
                  </span>
                </Tooltip>
              ) : null}
            </Box>
          ) : null}
        </Box>
      </TableCell>
      <TableCell>
        <Stack spacing={isCompactDesktop ? 0.25 : 0.45} sx={{ alignItems: 'center' }}>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: isCompactDesktop ? 0.4 : 0.6,
              flexWrap: 'nowrap',
            }}
          >
            <TextField
              type="number"
              size="small"
              value={getRowQuantityFieldValue(row)}
              onChange={(e) => acciones.updateRow(row.lineId, 'cantidad', e.target.value)}
              error={Boolean(row.cantidad) && !isValidQuantity(row.cantidad, Boolean(row.aGranel))}
              helperText={
                selected && Boolean(row.cantidad) && !isValidQuantity(row.cantidad, Boolean(row.aGranel))
                  ? 'Cantidad inválida'
                  : undefined
              }
              sx={{
                width: anchos.campoCantidad,
                flexShrink: 0,
                '& .MuiInputBase-root': { height: anchos.altoControl },
                '& .MuiInputBase-input': isCompactDesktop ? { py: 0.5, px: 0.75, fontSize: '0.82rem' } : undefined,
                '& .MuiFormHelperText-root': {
                  position: 'absolute',
                  mt: 5,
                  mx: 0,
                  whiteSpace: 'nowrap',
                },
              }}
              slotProps={{
                htmlInput: {
                  min: 0,
                  step: row.aGranel ? '0.001' : '1',
                  inputMode: row.aGranel ? 'decimal' : 'numeric',
                },
              }}
            />
            <Chip
              label={getDisplayUnit(row)}
              title={getDisplayUnit(row)}
              size="small"
              variant="outlined"
              sx={{
                height: anchos.altoControl,
                width: anchos.unidad,
                flexShrink: 0,
                fontSize: isCompactDesktop ? '0.72rem' : undefined,
                '& .MuiChip-label': { px: isCompactDesktop ? 0.75 : 1, overflow: 'hidden', textOverflow: 'ellipsis' },
              }}
            />
            <Box sx={{ width: anchos.presentacion, flexShrink: 0 }}>
              <PresentacionSelector
                cajaInner={row.cajaInner}
                cajaMaster={row.cajaMaster}
                value={row.presentacion}
                onChange={(v) => acciones.updatePresentacion(row.lineId, v)}
                size="small"
                sx={{ width: '100%', '& .MuiInputBase-root': { height: anchos.altoControl } }}
              />
            </Box>
          </Box>

          {Number(row.mayoreoApartir || 0) > 0 && row.productoId !== 'VENTA-DIVERSA' ? (
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem', lineHeight: 1.1 }}>
              Mayoreo desde {formatCantidadCompacta(Number(row.mayoreoApartir))}
            </Typography>
          ) : null}

          {isDimensionalProduct(row) ? (
            <Stack
              spacing={0.5}
              sx={{
                alignItems: 'center',
                px: 1,
                py: 0.65,
                borderRadius: 2,
                bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.12 : 0.06),
                border: '1px solid',
                borderColor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.24 : 0.12),
              }}
            >
              {canCaptureBaseUnit(row) ? (
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={getRowMode(row)}
                  onChange={(_event, value: ModoCapturaDimensional | null) => {
                    if (value) acciones.updateModoCaptura(row.lineId, value);
                  }}
                  sx={{
                    '& .MuiToggleButton-root': {
                      px: 1.1,
                      py: 0.35,
                      fontSize: '0.72rem',
                      textTransform: 'none',
                    },
                  }}
                >
                  <ToggleButton value="venta">{getModoVentaLabel(row, 'venta')}</ToggleButton>
                  <ToggleButton value="base">{getModoVentaLabel(row, 'base')}</ToggleButton>
                </ToggleButtonGroup>
              ) : null}
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.2 }}>
                Equivalencia: 1 {getDimensionalSummary(row, Number(row.cantidad || 0)).unidadVenta.toLowerCase()} ={' '}
                {formatCantidadCompacta(getDimensionalSummary(row, Number(row.cantidad || 0)).factor)}{' '}
                {getDimensionalSummary(row, Number(row.cantidad || 0)).unidadCompra.toLowerCase()}
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.primary', fontWeight: 600, lineHeight: 1.2 }}>
                Descuenta {formatCantidadCompacta(getRowStockBaseQuantity(row))}{' '}
                {cleanUnitLabel(row.unidadCompra, row.unidad || 'unidad')} de stock base
              </Typography>
            </Stack>
          ) : null}
        </Stack>
      </TableCell>
      <TableCell>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
          <TextField
            type="number"
            size="small"
            value={row.precioVenta}
            onChange={(e) => { if (precioEditable) acciones.updateRow(row.lineId, 'precioVenta', e.target.value); }}
            error={Boolean(row.precioVenta) && !isValidMoney(row.precioVenta)}
            sx={{
              width: anchos.campoPrecio,
              flexShrink: 0,
              '& .MuiInputBase-root': { height: anchos.altoControl },
              '& .MuiInputBase-input': isCompactDesktop ? { py: 0.5, px: 0.75, fontSize: '0.82rem' } : undefined,
            }}
            slotProps={{
              htmlInput: { min: 0.01, step: '0.01', inputMode: 'decimal', readOnly: !precioEditable },
            }}
          />
          <Select
            size="small"
            variant="outlined"
            value={getCurrentTier(row)}
            onChange={(e) => acciones.handleTierSelect(row.lineId, e.target.value as CotizacionTipoPrecio)}
            sx={{
              height: anchos.altoControl,
              width: anchos.nivel,
              flexShrink: 0,
              borderRadius: 999,
              fontSize: isCompactDesktop ? '0.78rem' : undefined,
              '& .MuiSelect-select': { py: 0, px: isCompactDesktop ? 0.9 : 1.1, display: 'flex', alignItems: 'center', height: '100%' },
            }}
          >
            <MenuItem value="MOSTRADOR">Púb</MenuItem>
            <MenuItem value="MEDIO_MAYOREO">Med</MenuItem>
            <MenuItem value="MAYOREO">May</MenuItem>
            <MenuItem value="DISTRIBUIDOR">Dis</MenuItem>
          </Select>
        </Box>
        {ahorro.precioOriginal !== null ? (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{
              display: 'block',
              width: anchos.campoPrecio + 4 + anchos.nivel,
              mx: 'auto',
              mt: 0.25,
              pl: 1,
              fontSize: '0.7rem',
              lineHeight: 1.15,
              textAlign: 'left',
              textDecoration: 'line-through',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {formatMoney(ahorro.precioOriginal)}
          </Typography>
        ) : null}
      </TableCell>
      <TableCell align="right" title={ahorro.detalle || undefined} sx={{ textAlign: 'right !important' }}>
        <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
          {formatMoney(cantidadBase * Number(row.precioVenta || 0))}
        </Typography>
        {ahorro.texto ? (
          <Typography
            variant="caption"
            noWrap
            sx={{
              display: 'block',
              color: !ahorro.esDescuento ? 'text.secondary' : theme.palette.mode === 'dark' ? 'success.main' : 'success.dark',
              fontSize: !ahorro.esDescuento && isCompactDesktop ? '0.68rem' : '0.72rem',
              fontWeight: 600,
              lineHeight: 1.2,
              fontVariantNumeric: 'tabular-nums',
              textAlign: 'right',
            }}
          >
            {ahorro.texto}
          </Typography>
        ) : null}
      </TableCell>
      <TableCell>
        <Stack direction="row" spacing={0.25} sx={{ justifyContent: 'center' }}>
          <IconButton size="small" title="Ver detalle del producto" sx={{ color: 'text.secondary' }} onClick={() => acciones.handleVerInfo(row)}>
            <InfoOutlinedIcon fontSize="small" />
          </IconButton>
          <IconButton size="small" title="Quitar renglón" color="error" onClick={() => acciones.removeRow(row.lineId)}>
            <DeleteIcon fontSize="small" />
          </IconButton>
        </Stack>
      </TableCell>
    </TableRow>
  );
});

export function NuevaVenta() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { logo } = useConfig();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const {
    carrito,
    setCarrito,
    metodoPago,
    setMetodoPago,
    clienteId,
    setClienteId,
    clienteSeleccionado,
    setClienteSeleccionado,
    clienteRapidoNombre,
    clienteRapidoTelefono,
    clienteRapidoDomicilio,
    clienteRapidoNombres,
    setClienteRapidoNombres,
    clienteRapidoApellidoPaterno,
    setClienteRapidoApellidoPaterno,
    clienteRapidoApellidoMaterno,
    setClienteRapidoApellidoMaterno,
    clienteRapidoActivo,
    setClienteRapidoActivo,
    efectivoRecibido,
    setEfectivoRecibido,
    vueltoExacto,
    setVueltoExacto,
    cotizacionACobrarId,
    setCotizacionACobrarId,
    clearVentaActiva,
    consumirAvisoRecuperacion,
  } = useVentaActiva();
  const [resolviendoBusqueda, setResolviendoBusqueda] = useState(false);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteBusqueda, setClienteBusqueda] = useState('');
  const [clientesCotizacion, setClientesCotizacion] = useState<Cliente[]>([]);
  const [clienteCotizacionBusqueda, setClienteCotizacionBusqueda] = useState('');
  const [clienteCotizacionSeleccionado, setClienteCotizacionSeleccionado] = useState<Cliente | null>(null);
  const [resolviendoClientesCotizacion, setResolviendoClientesCotizacion] = useState(false);
  const [openCotizacion, setOpenCotizacion] = useState(false);
  const [cotizacionDialogoVisible, setCotizacionDialogoVisible] = useState(false);
  const [cotizacionTipoPrecio, setCotizacionTipoPrecio] = useState<CotizacionTipoPrecio>('MOSTRADOR');
  const [cotizacionVigencia, setCotizacionVigencia] = useState('15');
  const [cotizacionObservaciones, setCotizacionObservaciones] = useState('');
  const [cotizacionNombreReferencia, setCotizacionNombreReferencia] = useState('');
  const [cotizacionTelefonoReferencia, setCotizacionTelefonoReferencia] = useState('');
  const [guardandoCotizacion, setGuardandoCotizacion] = useState(false);
  const [openApartar, setOpenApartar] = useState(false);
  const [apartarDialogoVisible, setApartarDialogoVisible] = useState(false);
  const [apartarClienteId, setApartarClienteId] = useState('');
  const [apartarClienteNombre, setApartarClienteNombre] = useState('Publico general');
  const [apartarNombreReferencia, setApartarNombreReferencia] = useState('');
  const [apartarTelefonoReferencia, setApartarTelefonoReferencia] = useState('');
  const [apartarObservaciones, setApartarObservaciones] = useState('');
  const [apartarTipoPrecio, setApartarTipoPrecio] = useState<CotizacionTipoPrecio>('MOSTRADOR');
  const [apartarAnticipo, setApartarAnticipo] = useState('');
  const [apartarVencimiento, setApartarVencimiento] = useState('');
  const [guardandoApartado, setGuardandoApartado] = useState(false);
  const [apartarClientes, setApartarClientes] = useState<Cliente[]>([]);
  const [apartarClienteBusqueda, setApartarClienteBusqueda] = useState('');
  const [apartarClienteSeleccionado, setApartarClienteSeleccionado] = useState<Cliente | null>(null);
  const [apartarResolviendoClientes, setApartarResolviendoClientes] = useState(false);
  const [openCobrar, setOpenCobrar] = useState(false);
  const [preciosCambiadosCount, setPreciosCambiadosCount] = useState(0);
  const [openConfirmNuevaVenta, setOpenConfirmNuevaVenta] = useState(false);
  const [openAtajos, setOpenAtajos] = useState(false);
  const [lineaRecienAgregada, setLineaRecienAgregada] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ticketsEnEspera, setTicketsEnEspera] = useState<TicketEnEspera[]>([]);
  const [openEspera, setOpenEspera] = useState(false);
  const [referenciaEspera, setReferenciaEspera] = useState('');
  const [esperaMenuAnchor, setEsperaMenuAnchor] = useState<HTMLElement | null>(null);
  const esperaButtonRef = useRef<HTMLButtonElement>(null);
  const [cajaAbierta, setCajaAbierta] = useState(false);
  const [checkingCaja, setCheckingCaja] = useState(true);
  const [cajaCheckError, setCajaCheckError] = useState('');
  const [openVentaRapida, setOpenVentaRapida] = useState(false);
  const [openConsultaPrecio, setOpenConsultaPrecio] = useState(false);
  const [consultaPrecioBusqueda, setConsultaPrecioBusqueda] = useState('');
  const [consultaPrecioOpciones, setConsultaPrecioOpciones] = useState<ProductoInventario[]>([]);
  const [consultaPrecioProducto, setConsultaPrecioProducto] = useState<ProductoInventario | null>(null);
  const [consultaPrecioLoading, setConsultaPrecioLoading] = useState(false);
const [ventaRapidaDescripcion, setVentaRapidaDescripcion] = useState('');
  const [ventaRapidaCantidad, setVentaRapidaCantidad] = useState('1');
  const [ventaRapidaPrecio, setVentaRapidaPrecio] = useState('');
  const [unidadesVentaRapida, setUnidadesVentaRapida] = useState<UnidadMedida[]>([]);
  const [ventaRapidaUnidad, setVentaRapidaUnidad] = useState<UnidadMedida | null>(null);
  const [openAutorizacionDiverso, setOpenAutorizacionDiverso] = useState(false);
  const [autorizacionError, setAutorizacionError] = useState('');
  const [efectivoTocado, setEfectivoTocado] = useState(false);
  const [intentoCobro, setIntentoCobro] = useState(false);
  const [autorizadoresVenta, setAutorizadoresVenta] = useState<UsuarioSistema[]>([]);
  const [cargandoAutorizadoresVenta, setCargandoAutorizadoresVenta] = useState(false);
  const [autorizadorDiversoBusqueda, setAutorizadorDiversoBusqueda] = useState('');
  const [autorizadorDiversoSeleccionado, setAutorizadorDiversoSeleccionado] = useState<UsuarioSistema | null>(null);
  const [autorizadorDiversoClave, setAutorizadorDiversoClave] = useState('');
  const [motivoAutorizacionDiverso, setMotivoAutorizacionDiverso] = useState('');
  const [openRegistroRapido, setOpenRegistroRapido] = useState(false);
  const [scannedCodeRegistro, setScannedCodeRegistro] = useState('');
  const [productoGlobalRegistro, setProductoGlobalRegistro] = useState<ProductoInventario | null>(null);
  const [productoGranel, setProductoGranel] = useState<ProductoInventario | null>(null);
  const [caducidadWarningProducto, setCaducidadWarningProducto] = useState<ProductoInventario | null>(null);
  const [cantidadGranel, setCantidadGranel] = useState('');
  const [importeGranel, setImporteGranel] = useState('');
  const [modoCapturaGranel, setModoCapturaGranel] = useState<ModoCapturaDimensional>('venta');
  const [mayoreoGlobal, setMayoreoGlobal] = useState(0);
  const [ventaConfig, setVentaConfig] = useState<VentaConfigGeneral>({
    mayoreoGlobal: 0,
    ivaPorcentaje: 16,
    articuloDiversoTopeLinea: 0,
    articuloDiversoTopeVenta: 0,
    promocionesAcumulables: false,
    permitirPrecioManualTodos: true,
    permitirVentaBajoCostoGeneral: false,
    precioBajoMinimoModo: 'AUTORIZACION',
    apartadoDiasVencimiento: 30,
  });
  const [openStockAgotado, setOpenStockAgotado] = useState(false);
  const [productoAgotado, setProductoAgotado] = useState<ProductoInventario | null>(null);
  const [alternativas, setAlternativas] = useState<{ id: string; descripcion: string; marca: string; stock: number; precioVenta: number; codigoProveedor: string; cajaInner?: number; cajaMaster?: number; unidad?: string }[]>([]);
  const [productoInfo, setProductoInfo] = useState<ProductoInventario | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const buscadorRef = useRef<BuscadorProductosPOSHandle>(null);
  const consultaPrecioInputRef = useRef<HTMLInputElement>(null);
  const referenciaInputRef = useRef<HTMLInputElement>(null);
  const cotizacionNombreInputRef = useRef<HTMLInputElement>(null);
  const apartadoNombreInputRef = useRef<HTMLInputElement>(null);
  const efectivoInputRef = useRef<HTMLInputElement>(null);
  const lastProductoAddedRef = useRef<{ id: string; at: number } | null>(null);
  const focusTimeoutRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const cajaRequestIdRef = useRef(0);
  const prepararCobroLockRef = useRef(false);
  const confirmarCobroLockRef = useRef(false);
  const cobroOperacionIdRef = useRef('');
  const apartarLockRef = useRef(false);
  const apartarOperacionIdRef = useRef('');
  const shortcutHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  const cotizacionPrecargadaIdRef = useRef<string | null>(null);
  const consultaPrecioClearedRef = useRef(false);

  const sucursalId = user?.sucursalId ?? '';
  const canUseCredito = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  const precioEditable = ventaConfig.permitirPrecioManualTodos || user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';
  const canUseVentaRapida = Boolean(user?.id && sucursalId);
  const clienteRapidoNombreCompleto = [clienteRapidoNombres, clienteRapidoApellidoPaterno, clienteRapidoApellidoMaterno]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
  const consultaPrecioBusquedaDebounced = useDebouncedValue(consultaPrecioBusqueda, 300);
  const location = useLocation();
  const navigate = useNavigate();
  const theme = useTheme();
  const isSmallScreen = useMediaQuery(theme.breakpoints.down('md'));
  const compactFooterActions = useMediaQuery(theme.breakpoints.down('lg'));
  // OT-045: en pantallas 1366x768 (o <=820 px de alto) compacta márgenes/renglones para mostrar >=6 filas.
  const isCompactDesktop = useMediaQuery('(max-height: 820px), (max-width: 1440px)');
  const anchosCarrito = isCompactDesktop ? ANCHOS_CARRITO.compacto : ANCHOS_CARRITO.amplio;

  useEffect(() => {
    const cargarTickets = async () => {
      try {
        const rows = await invoke<TicketEnEspera[]>('listar_tickets_espera');
        if (mountedRef.current) {
          setTicketsEnEspera(rows);
        }
      } catch (error) {
        showToast(`Error al cargar tickets en espera: ${error}`, 'error');
      }
    };
    cargarTickets();
  }, []);

  useEffect(() => {
    const state = location.state as { cotizacionPrecargada?: CotizacionPrecarga } | null;
    if (!state?.cotizacionPrecargada || !sucursalId || carrito.length > 0) return;
    const cotData = state.cotizacionPrecargada;
    if (cotizacionPrecargadaIdRef.current === cotData.id) {
      return;
    }
    cotizacionPrecargadaIdRef.current = cotData.id;
    if (cotData.sucursalId !== sucursalId) {
      showToast('La cotización pertenece a otra sucursal.', 'warning');
      return;
    }
    const cargar = async () => {
      setLoading(true);
      if (!mountedRef.current) return;
      const rowsToLoad: VentaRow[] = [];
      let productoDiverso: ProductoInventario | null = null;
      const buildDiverseRow = (det: CotizacionPrecargaDetalle, producto: ProductoInventario): VentaRow => ({
        lineId: crypto.randomUUID(),
        productoId: producto.id,
        codigoProveedor: producto.codigoProveedor,
        descripcion: det.productoDescripcion || producto.descripcion,
        marca: det.productoMarca || producto.marca || 'Sin marca',
        marcaId: producto.marcaId,
        categoria: producto.categoria,
        categoriaId: producto.categoriaId,
        unidad: det.productoUnidad || producto.unidad || 'Pieza',
        unidadId: producto.unidadId,
        cantidad: String(det.cantidad),
        precioVenta: String(Number(det.precioUnitario || 0)),
        precioOriginal: Number(det.precioOriginal || det.precioUnitario || 0),
        precioDescontado: null,
        nombrePromo: null,
        promocionId: null,
        promoTipoDescuento: null,
        promoValor: null,
        promocionesActivas: [],
        promocionesAplicadas: [],
        costoPromedio: producto.costoPromedio ?? 0,
        precioMostrador: Number(det.precioOriginal || det.precioUnitario || 0),
        precioMedioMayoreoConIva: producto.precioMedioMayoreoConIva ?? 0,
        precioMayoreoConIva: producto.precioMayoreoConIva ?? 0,
        precioDistribuidorConIva: producto.precioDistribuidorConIva ?? 0,
        precioDistribuidor: producto.precioDistribuidor ?? 0,
        precioMayoreo: producto.precioMayoreo ?? 0,
        precioMedioMayoreo: producto.precioMedioMayoreo ?? 0,
        precioMinimoVenta: producto.precioMinimoVenta ?? 0,
        mayoreoApartir: producto.mayoreoApartir ?? 0,
        aGranel: producto.aGranel ?? false,
        noEnCatalogo: producto.noEnCatalogo ?? false,
        ventasNegativas: producto.ventasNegativas ?? false,
        tipoPrecioVendido: det.tipoPrecio || 'DIVERSO',
        origenPrecioBase: 'DIVERSO',
        cajaInner: producto.cajaInner ?? 0,
        cajaMaster: producto.cajaMaster ?? 0,
        presentacion: 'unidad',
        unidadCompra: producto.unidadCompra || producto.unidad || 'Pieza',
        unidadVenta: producto.unidadVenta || producto.unidad || 'Pieza',
        factorConversion: producto.factorConversion ?? 1,
        modoCaptura: 'venta',
        precioYaResuelto: true,
      });
      for (const det of cotData.detalles) {
        try {
          if (det.productoId === 'VENTA-DIVERSA') {
            if (!productoDiverso) {
              productoDiverso = await invoke<ProductoInventario>('asegurar_producto_venta_diversa', { sucursalId });
            }
            rowsToLoad.push(buildDiverseRow(det, productoDiverso));
            continue;
          }
          const data = await invoke<ProductoInventario[]>('buscar_productos_por_sucursal', {
            sucursalId,
            query: det.productoCodigo || det.productoId,
          });
          const producto = data.find((p) => p.id === det.productoId) ?? data[0];
          if (!producto) {
            showToast(`Producto ${det.productoDescripcion || det.productoId} no encontrado en esta sucursal.`, 'warning');
            continue;
          }
          const baseRow = ventaRowFromProducto(producto, det.cantidad, tipoClienteActivo, mayoreoGlobal, {
            lineId: crypto.randomUUID(),
            presentacion: 'unidad',
          }, ventaConfig.promocionesAcumulables);
          const promoIds = (det.promocionId || '').split('|').filter(Boolean);
          const promoTipos = (det.promocionTipoDescuento || '').split('|').filter(Boolean);
          const promoValores = (det.promocionValor || '0').split('|').filter(Boolean);
          const promoCount = Math.max(promoIds.length, promoTipos.length, promoValores.length);
          if (promoCount > 0 && (promoIds.length !== promoCount || promoTipos.length !== promoCount || promoValores.length !== promoCount)) {
            console.warn(
              `[cotizacion] promocionId(${promoIds.length})/tipoDescuento(${promoTipos.length})/valor(${promoValores.length}) ` +
              `desalineados para detalle ${det.productoId}. Usando máximo común: ${promoCount}.`,
            );
          }
          const promosPrevias = promoCount > 0
            ? Array.from({ length: promoCount }, (_, i) => ({
                id: promoIds[i] || '',
                nombre: det.promocionNombre || '',
                tipoDescuento: promoTipos[i] || '',
                valor: Number(promoValores[i] || 0),
                permitePerdida: false,
              }))
            : baseRow.promocionesAplicadas;
          const nivelCotizado = getBaseTipoPrecio(det.tipoPrecio || baseRow.tipoPrecioVendido);
          rowsToLoad.push({
            ...baseRow,
            descripcion: det.productoDescripcion || baseRow.descripcion,
            marca: det.productoMarca || baseRow.marca,
            unidad: det.productoUnidad || baseRow.unidad,
            precioVenta: String(Number(det.precioUnitario || 0)),
            precioOriginal: Number(det.precioOriginal || det.precioUnitario || baseRow.precioOriginal || 0),
            tipoPrecioVendido: det.tipoPrecio || baseRow.tipoPrecioVendido,
            origenPrecioBase: inferOrigenPrecioBase(det.tipoPrecio || baseRow.tipoPrecioVendido),
            nombrePromo: det.promocionNombre || baseRow.nombrePromo,
            promocionId: det.promocionId || baseRow.promocionId,
            promocionesAplicadas: promosPrevias,
            // OT-057: conserva el nivel cotizado si cambia la cantidad, el cliente o el precio vigente.
            tipoPrecioSeleccionado: nivelCotizado === 'MOSTRADOR' ? undefined : nivelCotizado,
            precioYaResuelto: true,
          });
        } catch {
          showToast(`Producto ${det.productoDescripcion || det.productoId} no encontrado en esta sucursal.`, 'warning');
        }
      }
      // OT-057: el backend cobra con el tipo de precio y el crédito reales del cliente; se leen aquí para
      // que el total mostrado sea el mismo.
      const clienteCotizacion = cotData.clienteId
        ? await invoke<Cliente[]>('get_clientes', { filtro: cotData.clienteId })
            .then((lista) => lista.find((cliente) => cliente.id === cotData.clienteId) ?? null)
            .catch((error) => {
              console.error('Error al leer el cliente de la cotización:', error);
              return null;
            })
        : null;
      if (mountedRef.current) {
        setCarrito(rowsToLoad);
        setSelectedRowIndex(rowsToLoad.length > 0 ? 0 : null);
      }
      if (cotData.clienteId) {
        setClienteId(cotData.clienteId);
        setClienteSeleccionado(clienteCotizacion ?? {
          id: cotData.clienteId,
          nombre: cotData.clienteNombre,
          nombres: '',
          apellidoPaterno: '',
          apellidoMaterno: '',
          telefono: '',
          direccion: '',
          tipoCliente: 'CONSUMIDOR',
          diasCredito: 0,
          limiteCredito: 0,
          saldoDeudor: 0,
        } as any);
      }
      setLoading(false);
      // OT-034: el cobro viaja con la cotización; si ya no es cobrable (ventana vieja), registrar_venta
      // la rechaza y el cajero ve ese error.
      setCotizacionACobrarId(cotData.id);
      showToast('Cotización precargada. Confirma método de pago y cobra.', 'info');
    };
void cargar();
  }, [carrito.length, location.state, sucursalId]);

  useEffect(() => {
    if (!openVentaRapida) return;
    let isMounted = true;
    setVentaRapidaUnidad(null);
    invoke<UnidadMedida[]>('get_unidades')
      .then((unidades) => {
        if (!isMounted) return;
        setUnidadesVentaRapida(unidades);
        const pieza =
          unidades.find((u) => u.id === 'UNIDAD-VENTA-DIVERSA') ??
          unidades.find(
            (u) => u.nombre.trim().toLowerCase() === 'pieza' ||
              u.claveSat.trim().toUpperCase() === 'H87',
          ) ??
          unidades[0] ??
          null;
        setVentaRapidaUnidad(pieza);
      })
      .catch((error) => {
        console.error('Error al cargar unidades para artículo diverso:', error);
        setUnidadesVentaRapida([]);
      });
    return () => {
      isMounted = false;
    };
  }, [openVentaRapida]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cajaRequestIdRef.current += 1;
      if (focusTimeoutRef.current !== null) {
        window.clearTimeout(focusTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!sucursalId) return;
    invoke<VentaConfigGeneral>('get_configuracion_general', { sucursalId })
      .then((config) => {
        setMayoreoGlobal(config.mayoreoGlobal || 0);
        const modoMinimoRaw = String(config.precioBajoMinimoModo ?? 'AUTORIZACION').toUpperCase();
        const precioBajoMinimoModo: 'AUTORIZACION' | 'BLOQUEAR' | 'PERMITIR' =
          modoMinimoRaw === 'BLOQUEAR' || modoMinimoRaw === 'PERMITIR' ? modoMinimoRaw : 'AUTORIZACION';
        const diasApartadoNum = Math.trunc(Number(config.apartadoDiasVencimiento ?? 30));
        const apartadoDiasVencimiento =
          Number.isFinite(diasApartadoNum) && diasApartadoNum >= 1 && diasApartadoNum <= 365
            ? diasApartadoNum
            : 30;
        setVentaConfig({
          mayoreoGlobal: Number(config.mayoreoGlobal || 0),
          ivaPorcentaje: Math.min(30, Math.max(0, Number((config as VentaConfigGeneral).ivaPorcentaje ?? 16))),
          articuloDiversoTopeLinea: Number(config.articuloDiversoTopeLinea || 0),
          articuloDiversoTopeVenta: Number(config.articuloDiversoTopeVenta || 0),
          promocionesAcumulables: Boolean(config.promocionesAcumulables),
          permitirPrecioManualTodos: config.permitirPrecioManualTodos !== false,
          permitirVentaBajoCostoGeneral: Boolean(config.permitirVentaBajoCostoGeneral),
          precioBajoMinimoModo,
          apartadoDiasVencimiento,
        });
      })
      .catch(() => {});
  }, [sucursalId]);

  useEffect(() => {
    let active = true;
    const filtro = autorizadorDiversoBusqueda.trim();
    if (!openAutorizacionDiverso || !sucursalId || !user?.id || filtro.length < 2) {
      setAutorizadoresVenta([]);
      setCargandoAutorizadoresVenta(false);
      return () => { active = false; };
    }
    setCargandoAutorizadoresVenta(true);
    invoke<UsuarioSistema[]>('get_autorizadores_venta', { filtro })
      .then((rows) => {
        if (active) setAutorizadoresVenta(rows);
      })
      .catch(() => {
        if (active) setAutorizadoresVenta([]);
      })
      .finally(() => {
        if (active) setCargandoAutorizadoresVenta(false);
      });
    return () => { active = false; };
  }, [autorizadorDiversoBusqueda, openAutorizacionDiverso, sucursalId, user?.id]);

  const fetchCajaActual = useCallback(async () => {
    const requestId = cajaRequestIdRef.current + 1;
    cajaRequestIdRef.current = requestId;
    const isCurrentRequest = () =>
      mountedRef.current && cajaRequestIdRef.current === requestId;

    if (isCurrentRequest()) {
      setCheckingCaja(true);
      setCajaCheckError('');
    }
    if (!user?.id || !sucursalId) {
      if (isCurrentRequest()) {
        setCajaAbierta(false);
        setCheckingCaja(false);
      }
      return;
    }
    try {
      const data = await withTimeout(
        invoke<CajaActualResumen | null>('get_caja_actual', {
          usuarioId: user.id,
          sucursalId,
        }),
        CAJA_STATUS_TIMEOUT_MS,
        'La consulta de caja tardó demasiado. Intenta nuevamente.',
      );
      if (isCurrentRequest()) {
        setCajaAbierta(Boolean(data && data.sesion.estado === 'ABIERTA'));
      }
    } catch (error) {
      console.error('Error caja actual:', error);
      if (isCurrentRequest()) {
        setCajaAbierta(false);
        setCajaCheckError(
          error instanceof Error
            ? error.message
            : 'No se pudo verificar el estado de caja.',
        );
      }
    } finally {
      if (isCurrentRequest()) {
        setCheckingCaja(false);
      }
    }
  }, [sucursalId, user?.id]);

  useEffect(() => {
    void fetchCajaActual();
  }, [fetchCajaActual]);

  useEffect(() => {
    let active = true;
    const filtro = clienteBusqueda.trim();
    if (filtro.length < 2) {
      setClientes([]);
      setResolviendoBusqueda(false);
      return () => {
        active = false;
      };
    }
    setResolviendoBusqueda(true);
    invoke<Cliente[]>('get_clientes', { filtro })
      .then((data) => {
        if (active) setClientes(data);
      })
      .catch((error) => console.error('Error clientes:', error))
      .finally(() => {
        if (active) setResolviendoBusqueda(false);
      });
    return () => {
      active = false;
    };
  }, [clienteBusqueda]);

  useEffect(() => {
    let active = true;
    const filtro = clienteCotizacionBusqueda.trim();
    if (!openCotizacion || filtro.length < 2) {
      setClientesCotizacion([]);
      setResolviendoClientesCotizacion(false);
      return () => {
        active = false;
      };
    }
    setResolviendoClientesCotizacion(true);
    invoke<Cliente[]>('get_clientes', { filtro })
      .then((data) => {
        if (active) setClientesCotizacion(data);
      })
      .catch((error) => console.error('Error clientes cotización:', error))
      .finally(() => {
        if (active) setResolviendoClientesCotizacion(false);
      });
    return () => {
      active = false;
    };
  }, [clienteCotizacionBusqueda, openCotizacion]);

  useEffect(() => {
    let active = true;
    const filtro = apartarClienteBusqueda.trim();
    if (!openApartar || filtro.length < 2) {
      setApartarClientes([]);
      setApartarResolviendoClientes(false);
      return () => { active = false; };
    }
    setApartarResolviendoClientes(true);
    invoke<Cliente[]>('get_clientes', { filtro })
      .then((data) => { if (active) setApartarClientes(data); })
      .catch(() => {})
      .finally(() => { if (active) setApartarResolviendoClientes(false); });
    return () => { active = false; };
  }, [apartarClienteBusqueda, openApartar]);

  const total = useMemo(
    () =>
      fromCents(carrito.reduce((acc, row) => {
        const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
        const precio = Number(row.precioVenta || 0);
        return acc + toCents(cantidad * precio);
      }, 0)),
    [carrito],
  );
  const resumenArticulosDiversos = useMemo(() => {
    const rows = carrito.filter((row) => row.productoId === 'VENTA-DIVERSA');
    const lineaMaxima = rows.reduce((max, row) => {
      const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
      const totalLinea = fromCents(toCents(cantidad * Number(row.precioVenta || 0)));
      return Math.max(max, totalLinea);
    }, 0);
    const totalDiverso = rows.reduce((acc, row) => {
      const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
      return acc + toCents(cantidad * Number(row.precioVenta || 0));
    }, 0);
    return {
      cantidad: rows.length,
      lineaMaxima,
      total: fromCents(totalDiverso),
    };
  }, [carrito]);
  const renglonesBajoMinimo = useMemo(
    () =>
      carrito.filter(
        (row) =>
          isRowManualBelowMin(row) &&
          !isRowUnderCostBlocked(row, ventaConfig.permitirVentaBajoCostoGeneral),
      ),
    [carrito, ventaConfig.permitirVentaBajoCostoGeneral],
  );
  const normalizedUserRole = user?.role?.trim().toUpperCase() ?? '';
  const requiereAutorizacionDiverso = useMemo(() => {
    if (normalizedUserRole !== 'USUARIO' || resumenArticulosDiversos.cantidad === 0) return false;
    const excedeLinea =
      ventaConfig.articuloDiversoTopeLinea > 0 &&
      resumenArticulosDiversos.lineaMaxima > ventaConfig.articuloDiversoTopeLinea;
    const excedeVenta =
      ventaConfig.articuloDiversoTopeVenta > 0 &&
      resumenArticulosDiversos.total > ventaConfig.articuloDiversoTopeVenta;
    return excedeLinea || excedeVenta;
  }, [resumenArticulosDiversos, normalizedUserRole, ventaConfig.articuloDiversoTopeLinea, ventaConfig.articuloDiversoTopeVenta]);
  const tieneManualBajoMinimoBloqueado =
    ventaConfig.precioBajoMinimoModo === 'BLOQUEAR' && renglonesBajoMinimo.length > 0;
  const requiereAutorizacionMinimo =
    ventaConfig.precioBajoMinimoModo === 'AUTORIZACION' && renglonesBajoMinimo.length > 0;
  const requiereAutorizacionVenta = requiereAutorizacionDiverso || requiereAutorizacionMinimo;
  const vendedorPuedeAutoautorizarMinimo =
    normalizedUserRole === 'SUPERADMIN' ||
    (normalizedUserRole === 'ADMIN' && Boolean(user?.sucursalId) && user?.sucursalId === sucursalId);
  const requiereAutorizadorExterno =
    requiereAutorizacionDiverso ||
    (requiereAutorizacionMinimo && !vendedorPuedeAutoautorizarMinimo);
  const autorizacionDiversoCompleta = requiereAutorizadorExterno
    ? Boolean(
        autorizadorDiversoSeleccionado?.id?.trim() &&
          autorizadorDiversoClave.trim() &&
          motivoAutorizacionDiverso.trim().length >= 5,
      )
    : motivoAutorizacionDiverso.trim().length >= 5;
  useEffect(() => {
    if (requiereAutorizacionVenta) return;
    setOpenAutorizacionDiverso(false);
    setAutorizadorDiversoBusqueda('');
    setAutorizadorDiversoSeleccionado(null);
    setAutorizadorDiversoClave('');
    setMotivoAutorizacionDiverso('');
  }, [requiereAutorizacionVenta]);
  const selectedCliente = clienteSeleccionado;
  const tipoClienteActivo = useMemo(() => normalizeTipoCliente(selectedCliente?.tipoCliente), [selectedCliente]);
  const creditoDisponible = selectedCliente
    ? fromCents(toCents(selectedCliente.limiteCredito) - toCents(selectedCliente.saldoDeudor))
    : 0;
  const creditoInsuficiente =
    metodoPago === 'CREDITO' &&
    Boolean(selectedCliente) &&
    toCents(total) > toCents(Math.max(creditoDisponible, 0));

  // OT-032: las vistas previas de cotización y apartado solo se calculan mientras su diálogo está
  // abierto (o terminando de cerrarse); antes se recalculaban y se pintaban en cada render del POS.
  const calcularPreviewCotizacion = openCotizacion || cotizacionDialogoVisible;
  const calcularPreviewApartado = openApartar || apartarDialogoVisible;

  const cotizacionDetallesPreview = useMemo<CotizacionVentaPreview[]>(() =>
    !calcularPreviewCotizacion ? [] : carrito.map((row) => {
      const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
      const resolved = resolvePrecioCotizacionRow(row, cotizacionTipoPrecio, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
      const precioUnitario = Number(resolved.precioVenta || 0);
      const descuentoUnitario = getAhorroPromocionUnitario({
        ...row,
        precioVenta: String(precioUnitario),
        tipoPrecioVendido: resolved.tipoPrecioVendido,
        origenPrecioBase: resolved.origenPrecioBase,
      });
      const precioOriginal = fromCents(toCents(precioUnitario) + toCents(descuentoUnitario));
      const importe = fromCents(toCents(cantidad * precioUnitario));
      return {
        productoId: row.productoId,
        descripcion: row.descripcion,
        marca: row.marca,
        unidad: row.unidad || 'Pieza',
        cantidad,
        precioUnitario,
        precioOriginal,
        descuentoUnitario,
        importe,
        tipoPrecio: resolved.tipoPrecioVendido,
      };
    }),
  [calcularPreviewCotizacion, carrito, cotizacionTipoPrecio, ventaConfig.permitirVentaBajoCostoGeneral]);

  const apartadoDetallesPreview = useMemo<ApartadoPreview[]>(() =>
    !calcularPreviewApartado ? [] : carrito.map((row) => {
      const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
      const resolved = resolvePrecioCotizacionRow(row, apartarTipoPrecio, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
      const precioUnitario = Number(resolved.precioVenta || 0);
      const descuentoUnitario = getAhorroPromocionUnitario({
        ...row,
        precioVenta: String(precioUnitario),
        tipoPrecioVendido: resolved.tipoPrecioVendido,
        origenPrecioBase: resolved.origenPrecioBase,
      });
      const precioOriginal = fromCents(toCents(precioUnitario) + toCents(descuentoUnitario));
      const importe = fromCents(toCents(cantidad * precioUnitario));
      return {
        productoId: row.productoId,
        descripcion: row.descripcion,
        marca: row.marca,
        unidad: row.unidad || 'Pieza',
        cantidad,
        precioUnitario,
        precioOriginal,
        descuentoUnitario,
        importe,
        tipoPrecio: resolved.tipoPrecioVendido,
      };
    }),
  [apartarTipoPrecio, calcularPreviewApartado, carrito, ventaConfig.permitirVentaBajoCostoGeneral]);

  const totalCotizacion = useMemo(() =>
    fromCents(cotizacionDetallesPreview.reduce((acc, item) => acc + toCents(item.importe), 0)),
  [cotizacionDetallesPreview]);

  const subtotalCotizacionSinDescuento = useMemo(() =>
    fromCents(cotizacionDetallesPreview.reduce((acc, item) => acc + toCents(item.cantidad * item.precioOriginal), 0)),
  [cotizacionDetallesPreview]);

  const ahorroCotizacionTotal = useMemo(() =>
    fromCents(cotizacionDetallesPreview.reduce((acc, item) => acc + toCents(item.descuentoUnitario * item.cantidad), 0)),
  [cotizacionDetallesPreview]);

  const totalApartadoPreview = useMemo(() =>
    fromCents(apartadoDetallesPreview.reduce((acc, item) => acc + toCents(item.importe), 0)),
  [apartadoDetallesPreview]);

  const subtotalApartadoSinDescuento = useMemo(() =>
    fromCents(apartadoDetallesPreview.reduce((acc, item) => acc + toCents(item.cantidad * item.precioOriginal), 0)),
  [apartadoDetallesPreview]);

  const ahorroApartadoTotal = useMemo(() =>
    fromCents(apartadoDetallesPreview.reduce((acc, item) => acc + toCents(item.descuentoUnitario * item.cantidad), 0)),
  [apartadoDetallesPreview]);

  useEffect(() => {
    setCarrito((prev) =>
      prev.map((row) => {
        if (row.productoId === 'VENTA-DIVERSA') return row;
        if (row.origenPrecioBase === 'MANUAL') return row;
        const cantidad = Number(row.cantidad || 0);
        if (!Number.isFinite(cantidad) || cantidad <= 0) return row;
        const resolved = resolvePrecioVentaRow(row, cantidad, tipoClienteActivo, mayoreoGlobal, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
        return {
          ...row,
          precioVenta: String(resolved.precioVenta),
          precioOriginal: resolved.precioOriginal,
          tipoPrecioVendido: resolved.tipoPrecioVendido,
          origenPrecioBase: resolved.origenPrecioBase,
        };
      }),
    );
  }, [mayoreoGlobal, tipoClienteActivo, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral]);

  const ahorroTotal = useMemo(
    () =>
      fromCents(carrito.reduce((acc, row) => {
        const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
        return acc + toCents(getAhorroPromocionUnitario(row) * cantidad);
      }, 0)),
    [carrito],
  );

  const subtotalSinDescuento = fromCents(toCents(total) + toCents(ahorroTotal));

  const productosConDescuento = useMemo(
    () => carrito.filter((row) => getAhorroPromocionUnitario(row) > 0).length,
    [carrito],
  );
  const totalPiezasCarrito = useMemo(
    () => fromCents(carrito.reduce((acc, row) => acc + toCents(calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster)), 0)),
    [carrito],
  );

  const cambio = useMemo(() => fromCents(toCents(Number(efectivoRecibido || 0)) - toCents(total)), [efectivoRecibido, total]);
  const carritoInvalido = useMemo(
    () => carrito.some((row) => !isValidQuantity(row.cantidad, Boolean(row.aGranel)) || !isValidMoney(row.precioVenta)),
    [carrito],
  );
  const stockSolicitadoPorProducto = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of carrito) {
      if (row.productoId === 'VENTA-DIVERSA') continue;
      const qtyBase = getRowStockBaseQuantity(row);
      totals.set(row.productoId, Number(((totals.get(row.productoId) ?? 0) + qtyBase).toFixed(3)));
    }
    return totals;
  }, [carrito]);
  const tienePrecioBajoCostoBloqueado = useMemo(
    () => carrito.some((row) => isRowUnderCostBlocked(row, ventaConfig.permitirVentaBajoCostoGeneral)),
    [carrito, ventaConfig.permitirVentaBajoCostoGeneral],
  );
  const tieneAdvertenciaMinimo = useMemo(
    () => carrito.some(row => {
      if (row.productoId === 'VENTA-DIVERSA' || row.origenPrecioBase === 'MANUAL') return false;
      const precioVenta = Number(row.precioVenta || 0);
      if (precioVenta <= 0) return false;
      const precioMinimo = Number(row.precioMinimoVenta || 0);
      if (precioMinimo <= 0) return false;
      if (precioVenta + 0.0001 >= precioMinimo) return false;
      const tienePromo = !!row.promocionId;
      const permitePerdida = row.permitePerdida ?? false;
      return !(tienePromo && permitePerdida);
    }),
    [carrito],
  );
  const efectivoFormatoInvalido = metodoPago === 'EFECTIVO' && !/^\d+(\.\d{0,2})?$/.test(efectivoRecibido.trim() || '0');
  const cobroBloqueado =
    loading ||
    checkingCaja ||
    carrito.length === 0 ||
    !cajaAbierta ||
    carritoInvalido ||
    tienePrecioBajoCostoBloqueado ||
    tieneManualBajoMinimoBloqueado ||
    tieneAdvertenciaMinimo ||
    efectivoFormatoInvalido ||
    (metodoPago === 'EFECTIVO' && cambio < 0) ||
    (metodoPago === 'CREDITO' && (!clienteId || creditoInsuficiente));

  const focusSearch = () => {
    if (focusTimeoutRef.current !== null) {
      window.clearTimeout(focusTimeoutRef.current);
    }
    focusTimeoutRef.current = window.setTimeout(() => {
      searchInputRef.current?.focus();
      focusTimeoutRef.current = null;
    }, 0);
  };

  const showToast = useCallback(
    (message: string, severity: 'success' | 'info' | 'warning' | 'error' = 'success') => {
      showFeedback(message, severity);
    },
    [showFeedback],
  );

  // OT-038: avisa una sola vez al volver a Ventas si había un carrito sin cobrar conservado.
  useEffect(() => {
    if (carrito.length > 0 && consumirAvisoRecuperacion()) {
      showToast(
        `Se recuperó tu carrito sin cobrar (${carrito.length} ${carrito.length === 1 ? 'artículo' : 'artículos'})`,
        'info',
      );
    }
  }, [carrito.length, consumirAvisoRecuperacion, showToast]);

  useEffect(() => {
    let active = true;
    let loadingTimer: ReturnType<typeof setTimeout>;
    const filtro = consultaPrecioBusquedaDebounced.trim();
    if (!openConsultaPrecio || filtro.length < 2) {
      if (!consultaPrecioClearedRef.current) {
        consultaPrecioClearedRef.current = true;
        setConsultaPrecioOpciones([]);
        setConsultaPrecioLoading(false);
      }
      return () => {
        active = false;
        consultaPrecioClearedRef.current = false;
      };
    }
    consultaPrecioClearedRef.current = false;
    loadingTimer = setTimeout(() => {
      if (active) setConsultaPrecioLoading(true);
    }, 150);
    invoke<ProductoInventario[]>('buscar_catalogo_precios_pos', { query: filtro })
      .then((data) => {
        if (active) {
          setConsultaPrecioOpciones(data);
          const q = consultaPrecioBusquedaDebounced.trim().toLowerCase();
          if (data.length === 1) {
            const p = data[0];
            if (
              p.codigoBarras.toLowerCase() === q ||
              p.codigoProveedor.toLowerCase() === q ||
              p.claveProducto.toLowerCase() === q
            ) {
              setConsultaPrecioProducto(p);
            }
          }
        }
      })
      .catch((error) => {
        console.error('Error consultando catálogo de precios:', error);
        if (active) {
          setConsultaPrecioOpciones([]);
          showToast('No se pudo consultar el catálogo de precios.', 'error');
        }
      })
      .finally(() => {
        clearTimeout(loadingTimer);
        if (active) setConsultaPrecioLoading(false);
      });
    return () => {
      active = false;
      clearTimeout(loadingTimer);
    };
  }, [consultaPrecioBusquedaDebounced, openConsultaPrecio, showToast]);

  const commitProducto = (
    producto: ProductoBuscadoPOS,
    cantidadAgregada: number,
    options?: Partial<Pick<VentaRow, 'modoCaptura'>>,
  ) => {
    let lineaAfectadaId: string | null = null;
    // OT-036: un DUN-14 escaneado agrega una caja (inner o master) en su propia línea.
    const presentacionEscaneada = producto.presentacionEscaneada;
    setCarrito((prev) => {
      const idx = prev.findIndex(
        (item) =>
          item.productoId === producto.id &&
          (!presentacionEscaneada || item.presentacion === presentacionEscaneada),
      );
      if (idx >= 0) {
        setSelectedRowIndex(idx);
        lineaAfectadaId = prev[idx].lineId;
        return prev.map((item, index) => {
          if (index !== idx) return item;
          const cantidad = Number(item.cantidad || 0) + cantidadAgregada;
          if (item.origenPrecioBase === 'MANUAL') {
            return { ...item, cantidad: String(cantidad) };
          }
          return ventaRowFromProducto(
            {
              ...producto,
              precioVenta: producto.precioVenta ?? Number(item.precioVenta || 0),
              precioOriginal: producto.precioOriginal ?? item.precioOriginal,
            },
            cantidad,
            tipoClienteActivo,
            mayoreoGlobal,
            {
              lineId: item.lineId,
              presentacion: item.presentacion,
              modoCaptura: options?.modoCaptura ?? item.modoCaptura,
            },
            ventaConfig.promocionesAcumulables,
            ventaConfig.permitirVentaBajoCostoGeneral,
          );
        });
      }
      setSelectedRowIndex(prev.length);
      const nuevaLineId = crypto.randomUUID();
      lineaAfectadaId = nuevaLineId;
      return [
        ...prev,
        ventaRowFromProducto(producto, cantidadAgregada, tipoClienteActivo, mayoreoGlobal, {
          lineId: nuevaLineId,
          modoCaptura: options?.modoCaptura ?? 'venta',
          ...(presentacionEscaneada ? { presentacion: presentacionEscaneada } : {}),
        }, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral),
      ];
    });
    if (lineaAfectadaId) {
      setLineaRecienAgregada(lineaAfectadaId);
      window.setTimeout(() => {
        setLineaRecienAgregada((current) => (current === lineaAfectadaId ? null : current));
      }, 500);
    }
  };

  const closeCapturaGranel = () => {
    setProductoGranel(null);
    setCantidadGranel('');
    setImporteGranel('');
    setModoCapturaGranel('venta');
    focusSearch();
  };

  const handleCantidadGranelChange = (value: string) => {
    setCantidadGranel(value);
    const cantidadCapturada = Number(value);
    const precio = Number(productoGranel?.precioVenta || 0);
    if (!value || !Number.isFinite(cantidadCapturada) || cantidadCapturada <= 0 || precio <= 0) {
      setImporteGranel('');
      return;
    }
    const cantidadInterna = toInternalSaleQuantity(cantidadCapturada, productoGranel?.factorConversion, modoCapturaGranel);
    if (!Number.isFinite(cantidadInterna) || cantidadInterna <= 0) {
      setImporteGranel('');
      return;
    }
    setImporteGranel((cantidadInterna * precio).toFixed(2));
  };

  const handleImporteGranelChange = (value: string) => {
    setImporteGranel(value);
    const importe = Number(value);
    const precio = Number(productoGranel?.precioVenta || 0);
    if (!value || !Number.isFinite(importe) || importe <= 0 || precio <= 0) {
      setCantidadGranel('');
      return;
    }
    const cantidadInterna = Number((importe / precio).toFixed(3));
    const cantidadCapturada = toDisplayedSaleQuantity(cantidadInterna, productoGranel?.factorConversion, modoCapturaGranel);
    setCantidadGranel(cantidadCapturada > 0 ? cantidadCapturada.toFixed(3) : '');
  };

  const handleModoCapturaGranelChange = (nextMode: ModoCapturaDimensional) => {
    if (!productoGranel) return;
    const cantidadActual = Number(cantidadGranel || 0);
    const cantidadInterna = toInternalSaleQuantity(cantidadActual, productoGranel.factorConversion, modoCapturaGranel);
    setModoCapturaGranel(nextMode);
    if (Number.isFinite(cantidadInterna) && cantidadInterna > 0) {
      const cantidadRecapturada = toDisplayedSaleQuantity(cantidadInterna, productoGranel.factorConversion, nextMode);
      setCantidadGranel(cantidadRecapturada > 0 ? cantidadRecapturada.toFixed(3) : '');
      setImporteGranel((cantidadInterna * Number(productoGranel.precioVenta || 0)).toFixed(2));
    }
  };

  const handleConfirmarGranel = () => {
    if (!productoGranel) return;
    const cantidadCapturada = Number(cantidadGranel);
    const cantidadInterna = toInternalSaleQuantity(cantidadCapturada, productoGranel.factorConversion, modoCapturaGranel);
    if (!Number.isFinite(cantidadInterna) || cantidadInterna <= 0) {
      showToast('Captura una cantidad o importe válido.', 'warning');
      return;
    }
    commitProducto(productoGranel, cantidadInterna, { modoCaptura: modoCapturaGranel });
    closeCapturaGranel();
  };

  const isProductoCaducado = (producto: ProductoInventario): boolean => {
    if (!producto.tieneCaducidad || !producto.fechaCaducidad) return false;
    const fechaCad = new Date(producto.fechaCaducidad + 'T00:00:00');
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    return fechaCad < hoy;
  };

  const addProducto = (producto: ProductoBuscadoPOS) => {
    if (Boolean(producto.aGranel)) {
      setProductoGranel(producto);
      setCantidadGranel('');
      setImporteGranel('');
      setModoCapturaGranel('venta');
      return;
    }
    commitProducto(producto, 1);
  };

  const refreshCarritoPromociones = async () => {
    if (!sucursalId || carrito.length === 0) {
      setPreciosCambiadosCount(0);
      return;
    }
    const productoIds = Array.from(
      new Set(
        carrito
          .filter((row) => row.productoId !== 'VENTA-DIVERSA')
          .map((row) => row.productoId),
      ),
    );
    if (productoIds.length === 0) {
      setPreciosCambiadosCount(0);
      return;
    }
    const productosActualizados = await invoke<ProductoInventario[]>(
      'get_productos_vigentes_carrito',
      { sucursalId, productoIds },
    );
    const index = new Map(productosActualizados.map((producto) => [producto.id, producto]));
    const changedProductIds = new Set<string>();
    let anyRowChanged = false;
    const nextCarrito = carrito.map((row) => {
      if (row.productoId === 'VENTA-DIVERSA') return row;
      const producto = index.get(row.productoId);
      if (!producto) return row;
      if (row.origenPrecioBase === 'MANUAL') {
        if (row.stockDisponible === producto.stock) return row;
        anyRowChanged = true;
        return { ...row, stockDisponible: producto.stock };
      }
      let nextRow: VentaRow;
      if (row.tipoPrecioSeleccionado) {
        const baseRow = ventaRowFromProducto(producto, Number(row.cantidad || 0), tipoClienteActivo, mayoreoGlobal, {
          lineId: row.lineId,
          presentacion: row.presentacion,
          modoCaptura: row.modoCaptura,
        }, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
        const tier = row.tipoPrecioSeleccionado;
        let price = 0;
        switch (tier) {
          case 'MOSTRADOR': price = producto.precioOriginal ?? producto.precioVenta ?? 0; break;
          case 'MEDIO_MAYOREO': price = producto.precioMedioMayoreoConIva ?? 0; break;
          case 'MAYOREO': price = producto.precioMayoreoConIva ?? 0; break;
          case 'DISTRIBUIDOR': price = producto.precioDistribuidorConIva ?? 0; break;
        }
        const resolved = aplicarPromoPreview(baseRow, price, tier,
          tier === 'MOSTRADOR' ? 'MOSTRADOR' : 'CLIENTE',
          ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
        nextRow = {
          ...baseRow,
          precioVenta: String(resolved.precioVenta || 0),
          precioOriginal: resolved.precioOriginal,
          precioDescontado: null,
          tipoPrecioSeleccionado: tier,
          tipoPrecioVendido: resolved.tipoPrecioVendido,
          origenPrecioBase: resolved.origenPrecioBase,
          promoDescartada: resolved.promoDescartada ?? [],
        };
      } else {
        nextRow = ventaRowFromProducto(producto, Number(row.cantidad || 0), tipoClienteActivo, mayoreoGlobal, {
          lineId: row.lineId,
          presentacion: row.presentacion,
          modoCaptura: row.modoCaptura,
        }, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
      }
      if (toCents(Number(nextRow.precioVenta || 0)) !== toCents(Number(row.precioVenta || 0))) {
        changedProductIds.add(row.productoId);
      } else if (row.precioYaResuelto) {
        // OT-057: el precio cotizado sigue vigente; el renglón se queda como se precargó. Si cambió, se
        // reemplaza por el vigente (D-9), que es el que cobra el backend, y el diálogo lo avisa.
        return row;
      }
      if (ventaRowSinCambios(row, nextRow)) return row;
      anyRowChanged = true;
      return nextRow;
    });
    setPreciosCambiadosCount(changedProductIds.size);
    if (anyRowChanged) {
      setCarrito(nextCarrito);
    }
  };

  const prepararCobro = async () => {
    if (prepararCobroLockRef.current) return;
    if (loading || checkingCaja || carrito.length === 0 || !cajaAbierta) return;
    if (tienePrecioBajoCostoBloqueado) {
      showToast('Hay productos con precio por debajo del costo. Corrige o elimina esas líneas para cobrar.', 'warning');
      return;
    }
    if (tieneManualBajoMinimoBloqueado || tieneAdvertenciaMinimo) {
      showToast('Hay productos con precio por debajo del mínimo permitido. Corrige o elimina esas líneas para cobrar.', 'warning');
      return;
    }
    if (carritoInvalido) {
      showToast('Revisa cantidades y precios antes de cobrar.', 'warning');
      return;
    }
    prepararCobroLockRef.current = true;
    try {
      await refreshCarritoPromociones();
    } catch (error) {
      console.error('Error refrescando promociones antes de cobrar:', error);
    } finally {
      prepararCobroLockRef.current = false;
    }
    setEfectivoTocado(false);
    setIntentoCobro(false);
    cobroOperacionIdRef.current = crypto.randomUUID();
    setOpenCobrar(true);
  };

  const addProductoFromSearch = (producto: ProductoBuscadoPOS) => {
    const now = Date.now();
    const last = lastProductoAddedRef.current;
    if (last?.id === producto.id && now - last.at < 180) {
      return;
    }
    if (isProductoCaducado(producto)) {
      lastProductoAddedRef.current = { id: producto.id, at: now };
      setCaducidadWarningProducto(producto);
      return;
    }
    if (producto.stock != null && producto.stock <= 0) {
      lastProductoAddedRef.current = { id: producto.id, at: now };
      invoke<{ id: string; descripcion: string; marca: string; stock: number; precioVenta: number; codigoProveedor: string }[]>(
        'sugerir_alternativos',
        { sucursalId, productoId: producto.id, categoriaId: producto.categoriaId, limite: 6 },
      ).then((sugerencias) => {
        setProductoAgotado(producto);
        setAlternativas(sugerencias);
        setOpenStockAgotado(true);
      }).catch((error) => {
        console.error('Error al sugerir alternativas:', error);
        showToast('No se pudieron cargar alternativas.', 'warning');
      });
      return;
    }
    lastProductoAddedRef.current = { id: producto.id, at: now };
    addProducto(producto);
  };

  const handleAgregarAlternativa = (productoId: string) => {
    setOpenStockAgotado(false);
    const alt = alternativas.find((a) => a.id === productoId);
    if (!alt) return;
    const producto: ProductoInventario = {
      id: alt.id,
      descripcion: alt.descripcion,
      marca: alt.marca || '',
      unidad: alt.unidad || 'Pieza',
      codigoProveedor: alt.codigoProveedor,
      precioVenta: alt.precioVenta,
      stock: alt.stock,
      costoPromedio: 0,
      precioMostrador: alt.precioVenta,
      precioMedioMayoreoConIva: 0,
      precioMayoreoConIva: 0,
      precioDistribuidorConIva: 0,
      mayoreoApartir: 0,
      aGranel: false,
      noEnCatalogo: false,
      ventasNegativas: false,
      cajaInner: alt.cajaInner ?? 0,
      cajaMaster: alt.cajaMaster ?? 0,
    } as unknown as ProductoInventario;
    addProducto(producto);
  };

  const handleRegistrarStockAgotado = useCallback(() => {
    if (!productoAgotado) return;
    setOpenStockAgotado(false);
    setProductoGlobalRegistro(productoAgotado);
    setScannedCodeRegistro(
      productoAgotado.codigoBarras ||
      productoAgotado.codigoProveedor ||
      productoAgotado.claveProducto ||
      productoAgotado.id,
    );
    setOpenRegistroRapido(true);
  }, [productoAgotado]);

  const handleProductoCreado = useCallback(
    (producto: ProductoInventario) => {
      addProductoFromSearch(producto);
      buscadorRef.current?.limpiar();
    },
    [addProductoFromSearch],
  );

  const handleBarcodeScan = useCallback(
    async (code: string) => {
      if (!sucursalId) {
        return;
      }
      if (!cajaAbierta) {
        showToast('Abre caja antes de escanear productos.', 'warning');
        return;
      }

      try {
        const data = await invoke<ProductoBuscadoPOS[]>('buscar_productos_por_sucursal', {
          sucursalId,
          query: code,
        });
        const normalizedCode = code.trim().toLowerCase();
        const producto =
          data.find(
            (item) =>
              item.codigoBarras.toLowerCase() === normalizedCode ||
              item.codigoProveedor.toLowerCase() === normalizedCode ||
              item.claveProducto.toLowerCase() === normalizedCode,
          ) ??
          data.find((item) => item.presentacionEscaneada) ??
          data[0];

        if (producto) {
          addProductoFromSearch(producto);
          buscadorRef.current?.limpiar();
          return;
        }

        // Product not found in this sucursal — search global catalog
        const globalResult = await invoke<ProductoInventario | null>('buscar_producto_global', {
          codigo: code,
        });

        setScannedCodeRegistro(code);
        setProductoGlobalRegistro(globalResult);
        setOpenRegistroRapido(true);
      } catch (error) {
        console.error('Error al leer código de barras:', error);
        showToast(`Error al leer código de barras: ${error}`, 'error');
      }
    },
    [sucursalId, cajaAbierta, addProductoFromSearch],
  );

  useBarcodeScanner(handleBarcodeScan, {
    enabled: Boolean(sucursalId),
    maxDelayMs: 50,
    minLength: 3,
  });

  // Callbacks estables para el buscador (OT-032): leen siempre la versión más reciente de los
  // manejadores, así el buscador memorizado no se redibuja cuando cambia el carrito.
  const buscadorAccionesRef = useRef({ addProductoFromSearch, handleBarcodeScan, showToast });
  useEffect(() => {
    buscadorAccionesRef.current = { addProductoFromSearch, handleBarcodeScan, showToast };
  });
  const handleBuscadorProducto = useCallback((producto: ProductoBuscadoPOS) => {
    buscadorAccionesRef.current.addProductoFromSearch(producto);
  }, []);
  const handleBuscadorSinCoincidencia = useCallback(
    (codigo: string) => buscadorAccionesRef.current.handleBarcodeScan(codigo),
    [],
  );
  const handleBuscadorError = useCallback((mensaje: string) => {
    buscadorAccionesRef.current.showToast(mensaje, 'error');
  }, []);

  const updateRow = (lineId: string, field: 'cantidad' | 'precioVenta', value: string) => {
    if (field === 'cantidad') {
      const targetRow = carrito.find((row) => row.lineId === lineId);
      if (targetRow && !targetRow.aGranel && value.replace(',', '.').includes('.')) {
        showToast('Este producto no admite fracciones', 'warning');
        return;
      }
    }
    setCarrito((prev) =>
      prev.map((row) => {
        if (row.lineId !== lineId) return row;
        if (field === 'precioVenta') {
          if (!precioEditable) return row;
          return {
            ...row,
            precioVenta: value,
            origenPrecioBase: 'MANUAL' as VentaRow['origenPrecioBase'],
            tipoPrecioVendido: 'MANUAL',
            tipoPrecioSeleccionado: undefined,
          };
        }
        const allowDecimal = Boolean(row.aGranel);
        const normalizedValue = normalizeQuantityInput(value, allowDecimal);
        if (!allowDecimal && normalizedValue.includes('.')) {
          return row;
        }
        const cantidadCapturada = Number(normalizedValue || 0);
        const cantidadInterna = isDimensionalProduct(row)
          ? toInternalSaleQuantity(cantidadCapturada, row.factorConversion, getRowMode(row))
          : cantidadCapturada;
        const updated = { ...row, [field]: normalizedValue };
        const cantidad = Number(cantidadInterna || 0);
        if (!Number.isFinite(cantidad) || cantidad <= 0) return updated;
        const resolved = resolvePrecioVentaRow(updated, cantidad, tipoClienteActivo, mayoreoGlobal, ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
        return {
          ...updated,
          cantidad: String(cantidad),
          precioVenta: String(resolved.precioVenta),
          precioOriginal: resolved.precioOriginal,
          tipoPrecioVendido: resolved.tipoPrecioVendido,
          origenPrecioBase: resolved.origenPrecioBase,
        };
      }),
    );
  };

  const updateModoCaptura = (lineId: string, modoCaptura: ModoCapturaDimensional) => {
    setCarrito((prev) => prev.map((row) => (
      row.lineId === lineId
        ? { ...row, modoCaptura: modoCaptura === 'base' && canCaptureBaseUnit(row) ? 'base' : 'venta' }
        : row
    )));
  };

  const removeRow = (lineId: string) => {
    setCarrito((prev) => prev.filter((row) => row.lineId !== lineId));
  };

  const updatePresentacion = (lineId: string, presentacion: Presentacion) => {
    setCarrito((prev) => prev.map((row) => (row.lineId === lineId ? { ...row, presentacion } : row)));
  };

  const handleTierSelect = (lineId: string, tier: CotizacionTipoPrecio) => {
    setCarrito((prev) =>
      prev.map((row) => {
        if (row.lineId !== lineId) return row;
        let price = 0;
        switch (tier) {
          case 'MOSTRADOR':
            price = row.precioMostrador ?? Number(row.precioVenta || 0);
            break;
          case 'MEDIO_MAYOREO':
            price = row.precioMedioMayoreoConIva ?? Number(row.precioMedioMayoreo ?? 0);
            break;
          case 'MAYOREO':
            price = row.precioMayoreoConIva ?? Number(row.precioMayoreo ?? 0);
            break;
          case 'DISTRIBUIDOR':
            price = row.precioDistribuidorConIva ?? Number(row.precioDistribuidor ?? 0);
            break;
        }
        const resolved = aplicarPromoPreview(row, price, tier,
          tier === 'MOSTRADOR' ? 'MOSTRADOR' : 'CLIENTE',
          ventaConfig.promocionesAcumulables, ventaConfig.permitirVentaBajoCostoGeneral);
        return {
          ...row,
          precioVenta: String(resolved.precioVenta || 0),
          precioOriginal: resolved.precioOriginal,
          tipoPrecioSeleccionado: tier === 'MOSTRADOR' ? undefined : tier,
          tipoPrecioVendido: resolved.tipoPrecioVendido,
          origenPrecioBase: resolved.origenPrecioBase,
          promoDescartada: resolved.promoDescartada ?? [],
          precioYaResuelto: undefined,
        };
      }),
    );
  };

  const clearVenta = () => {
    clearVentaActiva();
    buscadorRef.current?.limpiarTexto();
    setClienteBusqueda('');
    setClientes([]);
    setClienteCotizacionBusqueda('');
    setClienteCotizacionSeleccionado(null);
    setClientesCotizacion([]);
    setCotizacionTipoPrecio('MOSTRADOR');
    setCotizacionVigencia('15');
    setCotizacionObservaciones('');
    setCotizacionNombreReferencia('');
    setCotizacionTelefonoReferencia('');
    setOpenCotizacion(false);
    setPreciosCambiadosCount(0);
    setSelectedRowIndex(null);
  };

  const handleAgregarVentaRapida = async () => {
    if (!canUseVentaRapida || !sucursalId) return;
    const cantidad = Number(ventaRapidaCantidad || 0);
    const precio = Number(ventaRapidaPrecio || 0);
    if (!ventaRapidaDescripcion.trim()) {
      showToast('Describe el artículo diverso.', 'warning');
      return;
    }
    if (cantidad <= 0 || precio <= 0) {
      showToast('Cantidad y precio deben ser mayores a cero.', 'warning');
      return;
    }
    try {
      const producto = await invoke<ProductoInventario>('asegurar_producto_venta_diversa', { sucursalId });
      const precioNormalizado = fromCents(toCents(precio));
      setCarrito((prev) => {
        setSelectedRowIndex(prev.length);
        return [
          ...prev,
          {
            lineId: crypto.randomUUID(),
            productoId: producto.id,
            descripcion: ventaRapidaDescripcion.trim(),
            marca: producto.marca || 'Sin marca',
            marcaId: producto.marcaId,
            categoria: producto.categoria,
            categoriaId: producto.categoriaId,
unidad: ventaRapidaUnidad?.nombre || producto.unidad || 'Pieza',
            unidadId: ventaRapidaUnidad?.id || producto.unidadId,
            cantidad: String(cantidad),
            precioVenta: String(precioNormalizado),
            precioOriginal: precioNormalizado,
            tipoPrecioVendido: 'DIVERSO',
            origenPrecioBase: 'DIVERSO',
            cajaInner: 0,
            cajaMaster: 0,
            presentacion: 'unidad' as Presentacion,
            unidadCompra: ventaRapidaUnidad?.nombre || producto.unidadCompra || producto.unidad || 'Pieza',
            unidadVenta: ventaRapidaUnidad?.nombre || producto.unidadVenta || producto.unidad || 'Pieza',
            factorConversion: producto.factorConversion ?? 1,
            modoCaptura: 'venta',
          },
        ];
      });
      setVentaRapidaDescripcion('');
      setVentaRapidaCantidad('1');
      setVentaRapidaPrecio('');
      setVentaRapidaUnidad(null);
      setOpenVentaRapida(false);
      showToast('Artículo diverso agregado.', 'success');
    } catch (error) {
      showToast(`Error al agregar artículo diverso: ${error}`, 'error');
    }
  };

  const handleVerInfo = async (row: VentaRow) => {
    if (loadingInfo) return;
    setLoadingInfo(true);
    try {
      const query = row.codigoProveedor || row.descripcion || row.productoId;
      const data = await invoke<ProductoInventario[]>('buscar_productos_por_sucursal', {
        sucursalId,
        query,
      });
      const producto = data.length > 0 ? data[0] : null;
      setProductoInfo(producto ?? null);
    } catch {
      showToast('Error al cargar información del producto.', 'error');
    } finally {
      setLoadingInfo(false);
    }
  };

  // Acciones de las filas del carrito con identidad estable (OT-032): delegan en la versión más
  // reciente de cada manejador para que las filas memorizadas no se redibujen en cada render.
  const carritoRowManejadoresRef = useRef({ updateRow, updatePresentacion, updateModoCaptura, handleTierSelect, handleVerInfo, removeRow });
  useEffect(() => {
    carritoRowManejadoresRef.current = { updateRow, updatePresentacion, updateModoCaptura, handleTierSelect, handleVerInfo, removeRow };
  });
  const carritoRowAcciones = useMemo<CarritoRowAcciones>(() => ({
    seleccionar: (index) => setSelectedRowIndex(index),
    updateRow: (lineId, field, value) => carritoRowManejadoresRef.current.updateRow(lineId, field, value),
    updatePresentacion: (lineId, presentacion) => carritoRowManejadoresRef.current.updatePresentacion(lineId, presentacion),
    updateModoCaptura: (lineId, modoCaptura) => carritoRowManejadoresRef.current.updateModoCaptura(lineId, modoCaptura),
    handleTierSelect: (lineId, tier) => carritoRowManejadoresRef.current.handleTierSelect(lineId, tier),
    handleVerInfo: (row) => { void carritoRowManejadoresRef.current.handleVerInfo(row); },
    removeRow: (lineId) => carritoRowManejadoresRef.current.removeRow(lineId),
  }), []);

  const prepararCotizacion = () => {
    if (loading || guardandoCotizacion || carrito.length === 0) return;
    if (carritoInvalido) {
      showToast('Revisa cantidades y precios antes de cotizar.', 'warning');
      return;
    }
    const tipoCliente = normalizeTipoCliente(selectedCliente?.tipoCliente);
    const tipoSugerido: CotizacionTipoPrecio = normalizeTipoPrecio(tipoCliente);
    let tierUniforme: CotizacionTipoPrecio | null = null;
    for (const row of carrito) {
      if (row.origenPrecioBase === 'MANUAL' || row.productoId === 'VENTA-DIVERSA') continue;
      const tier = getCurrentTier(row);
      if (!tierUniforme) { tierUniforme = tier; continue; }
      if (tierUniforme !== tier) { tierUniforme = null; break; }
    }
    const initialTier = normalizeTipoPrecio(tierUniforme) || tipoSugerido;
    setClienteCotizacionSeleccionado(selectedCliente);
    setClienteCotizacionBusqueda(selectedCliente?.nombre ?? '');
    setClientesCotizacion(selectedCliente ? [selectedCliente] : []);
    setCotizacionNombreReferencia(clienteRapidoNombreCompleto);
    setCotizacionTelefonoReferencia(clienteRapidoTelefono);
    setCotizacionVigencia('15');
    setCotizacionObservaciones('');
    setCotizacionTipoPrecio(initialTier);
    setOpenCotizacion(true);
  };

  const handleNuevaVenta = () => {
    if (carrito.length > 0) {
      setOpenConfirmNuevaVenta(true);
      return;
    }
    if (!buscadorRef.current?.tieneTexto() && !clienteId && !efectivoRecibido) {
      focusSearch();
      return;
    }
    clearVenta();
    focusSearch();
  };

  const handleDescartarCarritoConfirmado = () => {
    setOpenConfirmNuevaVenta(false);
    clearVenta();
    focusSearch();
  };

  const handlePonerEnEsperaDesdeConfirmacion = () => {
    setOpenConfirmNuevaVenta(false);
    setOpenEspera(true);
  };

  const handleGuardarEnEspera = async () => {
    if (carrito.length === 0) {
      showToast('No hay productos para poner en espera.', 'warning');
      return;
    }
    if (!referenciaEspera.trim()) {
      showToast('Ingresa una referencia para el ticket en espera.', 'warning');
      return;
    }

    try {
      const id = await invoke<number>('guardar_ticket_espera', {
        referencia: referenciaEspera.trim(),
        productos: carrito,
        total,
      });
      const ticket: TicketEnEspera = {
        id,
        referencia: referenciaEspera.trim(),
        productos: carrito,
        total,
        creadoEn: new Date().toISOString(),
      };

      setTicketsEnEspera((prev) => [ticket, ...prev]);
      clearVenta();
      setOpenEspera(false);
      setReferenciaEspera('');
      showToast('Ticket puesto en espera.', 'success');
    } catch (error) {
      showToast(`Error al guardar el ticket en espera: ${error}`, 'error');
    }
  };

  const imprimirTicketVenta = async (venta: RegistrarVentaPayload) => {
    const [config, empresaConfig] = await Promise.all([
      invoke<PerifericosConfig>('get_perifericos_config'),
      invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
    ]);
    const printerName = config.impresoraTickets?.trim();
    if (!printerName) {
      throw new Error('No hay impresora de tickets configurada.');
    }
    const sucursal = sucursales.find((item) => item.id === venta.sucursalId);
    const paperWidth = config.ticketPaperWidth || 42;
    const logoBytes = await buildEscposLogoRaster(logo, paperWidth, config.ticketLogoWidthDots || 384).catch(() => undefined);
    const mostrarSubtotalIva = config.mostrarSubtotalIva ?? true;
    // OT-056: el ticket sale de la venta guardada, igual que la reimpresión. El carrito solo es el respaldo.
    const guardada = await leerVentaGuardada(venta.id, venta.sucursalId, venta.fecha).catch((error) => {
      console.error('No se pudo leer la venta guardada; el ticket se imprime con el carrito:', error);
      return null;
    });
    await invoke('imprimir_ticket_y_abrir_caja', {
      printerName,
      paperWidth,
      ticketDensity: config.ticketDensity ?? 2,
      abrirCajon: metodoPago === 'EFECTIVO',
      ticket: guardada ? armarTicketVentaGuardada({
        ...guardada,
        sucursal,
        empresa: empresaConfig,
        logoBytes,
        mostrarSubtotalIva,
        ivaPorcentaje: ventaConfig.ivaPorcentaje,
      }) : {
        folio: venta.id.slice(0, 8).toUpperCase(),
        fecha: new Date(venta.fecha).toLocaleString(),
        cajero: user?.nombre ?? '',
        sucursal: sucursal?.nombre ?? sucursalId,
        direccion: sucursal?.direccion,
        logoBytes,
        empresaNombre: empresaConfig?.razonSocial,
        rfc: empresaConfig?.rfc,
        regimenFiscal: empresaConfig?.regimenFiscal,
        codigoPostal: sucursal?.codigoPostal,
        telefono: sucursal?.telefono,
        metodoPago,
        estado: 'COMPLETADA',
        cliente: clienteSeleccionado?.nombre ?? (clienteRapidoNombreCompleto || undefined),
        productos: carrito.map((row) => {
          const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
          const precio = Number(row.precioVenta || 0);
          return {
            descripcion: row.descripcion,
            marca: row.marca,
            marcaId: row.marcaId,
            categoria: row.categoria,
            categoriaId: row.categoriaId,
            unidad: row.unidad,
            unidadId: row.unidadId,
            cantidad,
            precioUnitario: precio,
            importe: fromCents(toCents(cantidad * precio)),
          };
        }),
        subtotal: subtotalSinDescuento,
        descuento: ahorroTotal,
        total,
        recibido: metodoPago === 'EFECTIVO' ? fromCents(toCents(Number(efectivoRecibido || 0))) : undefined,
        cambio: metodoPago === 'EFECTIVO' ? fromCents(toCents(Math.max(cambio, 0))) : undefined,
        mensaje: 'Gracias por su compra',
        mostrarSubtotalIva,
        ivaPorcentaje: ventaConfig.ivaPorcentaje,
      },
    });
    return { printerName, desdeVentaGuardada: guardada !== null };
  };

  const handleRecuperarTicket = async (ticket: TicketEnEspera) => {
    setEsperaMenuAnchor(null);
    if (carrito.length > 0) {
      const confirmed = await confirmAction({
        title: 'Reemplazar carrito actual',
        message: `Tu carrito tiene ${carrito.length} producto(s). Al recuperar "${ticket.referencia}" se reemplazará el carrito actual.`,
        confirmText: 'Reemplazar carrito',
        confirmColor: 'warning',
      });
      if (!confirmed) return;
    }
    try {
      await invoke('eliminar_ticket_espera', { id: ticket.id });
      setCotizacionACobrarId(null);
      setCarrito(ticket.productos);
      setTicketsEnEspera((prev) => prev.filter((item) => item.id !== ticket.id));
      showToast('Ticket recuperado correctamente.', 'success');
    } catch (error) {
      showToast(`Error al recuperar el ticket: ${error}`, 'error');
    }
  };

  const handleDescartarTicket = async (ticket: TicketEnEspera) => {
    const confirmed = await confirmAction({
      title: 'Descartar ticket en espera',
      message: `¿Descartar el ticket "${ticket.referencia}" por ${formatMoney(ticket.total)}? Esta acción no se puede deshacer.`,
      confirmText: 'Descartar',
      confirmColor: 'error',
    });
    if (!confirmed) return;
    try {
      await invoke('eliminar_ticket_espera', { id: ticket.id });
      setTicketsEnEspera((prev) => prev.filter((item) => item.id !== ticket.id));
      if (ticketsEnEspera.length === 1) setEsperaMenuAnchor(null);
      showToast('Ticket descartado.', 'success');
    } catch (error) {
      showToast(`Error al descartar el ticket: ${error}`, 'error');
    }
  };

  const cerrarCotizacion = () => {
    setOpenCotizacion(false);
    setClienteCotizacionBusqueda('');
    setClienteCotizacionSeleccionado(null);
    setClientesCotizacion([]);
    setCotizacionObservaciones('');
    setCotizacionNombreReferencia('');
    setCotizacionTelefonoReferencia('');
    setCotizacionVigencia('15');
    setCotizacionTipoPrecio('MOSTRADOR');
    focusSearch();
  };

  const imprimirTicketApartado = async (
    apartadoId: string,
    folio: string,
    anticipo: number,
    detallesPreview: ApartadoPreview[],
  ) => {
    const [config, empresaConfig] = await Promise.all([
      invoke<PerifericosConfig>('get_perifericos_config'),
      invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
    ]);
    const printerName = config.impresoraTickets?.trim();
    if (!printerName) {
      throw new Error('No hay impresora de tickets configurada.');
    }
    const sucursal = sucursales.find((item) => item.id === sucursalId);
    const paperWidth = config.ticketPaperWidth || 42;
    const logoBytes = await buildEscposLogoRaster(logo, paperWidth, config.ticketLogoWidthDots || 384).catch(() => undefined);
    const totalBase = fromCents(detallesPreview.reduce((acc, item) => acc + toCents(item.importe), 0));
    const estadoApartado = anticipo >= totalBase ? 'LIQUIDADO' : 'ABIERTO';
    await invoke('imprimir_ticket_y_abrir_caja', {
      printerName,
      paperWidth,
      ticketDensity: config.ticketDensity ?? 2,
      abrirCajon: false,
      ticket: {
        tituloDocumento: 'APARTADO',
        folio: folio || apartadoId.slice(0, 8).toUpperCase(),
        fecha: new Date().toLocaleString(),
        cajero: user?.nombre ?? '',
        sucursal: sucursal?.nombre ?? sucursalId,
        direccion: sucursal?.direccion,
        logoBytes,
        empresaNombre: empresaConfig?.razonSocial,
        rfc: empresaConfig?.rfc,
        regimenFiscal: empresaConfig?.regimenFiscal,
        codigoPostal: sucursal?.codigoPostal,
        telefono: sucursal?.telefono,
        metodoPago: 'APARTADO',
        estado: estadoApartado,
        cliente: apartarClienteSeleccionado?.nombre ?? (apartarNombreReferencia.trim() || undefined),
        productos: detallesPreview.map((row) => {
          const cantidad = row.cantidad;
          const precio = Number(row.precioUnitario || 0);
          return {
            descripcion: row.descripcion,
            marca: row.marca,
            unidad: row.unidad || 'Pieza',
            cantidad,
            precioUnitario: precio,
            importe: fromCents(toCents(cantidad * precio)),
          };
        }),
        subtotal: totalBase,
        descuento: 0,
        total: totalBase,
        anticipo,
        saldoPendiente: Math.max(0, totalBase - anticipo),
        fechaVencimiento: apartarVencimiento || undefined,
        mensaje: 'Gracias por su apartado',
        mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
        ivaPorcentaje: ventaConfig.ivaPorcentaje,
      },
    });
    return printerName;
  };

  const imprimirCotizacionVenta = async (cotizacion: CotizacionVentaResult, detalles: CotizacionVentaPreview[]) => {
    const [config, empresaConfig] = await Promise.all([
      invoke<PerifericosConfig>('get_perifericos_config'),
      invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
    ]);
    const printerName = config.impresoraTickets?.trim();
    if (!printerName) {
      throw new Error('No hay impresora de tickets configurada.');
    }
    const sucursal = sucursales.find((item) => item.id === sucursalId);
    const paperWidth = config.ticketPaperWidth || 42;
    const logoBytes = await buildEscposLogoRaster(logo, paperWidth, config.ticketLogoWidthDots || 384).catch(() => undefined);
    await invoke('imprimir_ticket_y_abrir_caja', {
      printerName,
      paperWidth,
      ticketDensity: config.ticketDensity ?? 2,
      abrirCajon: false,
      ticket: {
        tituloDocumento: 'COTIZACION',
        folio: cotizacion.folio || cotizacion.id.slice(0, 8).toUpperCase(),
        fecha: new Date(cotizacion.fecha).toLocaleString(),
        cajero: user?.nombre ?? '',
        sucursal: sucursal?.nombre ?? sucursalId,
        direccion: sucursal?.direccion,
        logoBytes,
        empresaNombre: empresaConfig?.razonSocial,
        rfc: empresaConfig?.rfc,
        regimenFiscal: empresaConfig?.regimenFiscal,
        codigoPostal: sucursal?.codigoPostal,
        telefono: sucursal?.telefono,
        metodoPago: 'COTIZACION',
        estado: 'PENDIENTE',
        cliente: clienteCotizacionSeleccionado?.nombre ?? (cotizacionNombreReferencia.trim() || undefined),
        productos: detalles.map((item) => ({
          descripcion: item.descripcion,
          marca: item.marca || undefined,
          unidad: item.unidad || 'Pieza',
          cantidad: item.cantidad,
          precioUnitario: item.precioUnitario,
          importe: item.importe,
        })),
        subtotal: subtotalCotizacionSinDescuento,
        descuento: ahorroCotizacionTotal,
        total: totalCotizacion,
        mensaje: 'Gracias por su preferencia',
        mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
        ivaPorcentaje: ventaConfig.ivaPorcentaje,
      },
    });
    return printerName;
  };

  const guardarCotizacionVenta = async () => {
    if (!user?.id || !sucursalId || carrito.length === 0) return;
    if (carritoInvalido) {
      showToast('Revisa cantidades y precios antes de cotizar.', 'warning');
      return;
    }
    const confirmed = await confirmAction({
      title: 'Guardar cotización',
      message: `¿Confirmas guardar esta cotización por ${formatMoney(totalCotizacion)}?`,
      confirmText: 'Guardar cotización',
    });
    if (!confirmed) return;

    setGuardandoCotizacion(true);
    try {
      const response = await invoke<CotizacionVentaResult>('registrar_cotizacion_venta', {
        input: {
          clienteId: clienteCotizacionSeleccionado?.id || null,
          sucursalId,
          fecha: new Date().toISOString(),
          vigenciaDias: Math.max(1, Number.parseInt(cotizacionVigencia, 10) || 15),
          observaciones: cotizacionObservaciones.trim() || undefined,
          nombreReferencia: cotizacionNombreReferencia.trim() || undefined,
          telefonoReferencia: cotizacionTelefonoReferencia.trim() || undefined,
          detalles: cotizacionDetallesPreview.map((item, idx) => ({
            productoId: item.productoId,
            productoDescripcion: item.descripcion,
            cantidad: item.cantidad,
            precioUnitario: item.precioUnitario,
            tipoPrecio: item.tipoPrecio || cotizacionTipoPrecio,
            origenPrecioBase: carrito[idx]?.precioYaResuelto ? 'PRECARGADO' : (carrito[idx]?.origenPrecioBase || 'MOSTRADOR'),
          })),
        },
      });

      try {
        const printerName = await imprimirCotizacionVenta(response, cotizacionDetallesPreview);
        showToast(`Cotización guardada. Ticket enviado a ${printerName}.`, 'success');
      } catch (printError) {
        showToast(`Cotización guardada, pero no se pudo imprimir: ${String(printError)}`, 'warning');
      }

      setOpenCotizacion(false);
      clearVenta();
      focusSearch();
    } catch (error) {
      console.error('Error al registrar cotización de venta:', error);
      showToast(`Error al guardar cotización: ${error}`, 'error');
    } finally {
      setGuardandoCotizacion(false);
    }
  };

  const fechaLocalOffsetDias = (dias: number) => {
    const fecha = new Date();
    fecha.setDate(fecha.getDate() + dias);
    const y = fecha.getFullYear();
    const m = String(fecha.getMonth() + 1).padStart(2, '0');
    const d = String(fecha.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  const esPublicoGeneralNombre = (value: string) => {
    const normalized = value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
    return !normalized || normalized === 'publico general' || normalized === 'cliente mostrador' || normalized === 'mostrador';
  };

  const prepararApartar = () => {
    if (carrito.length === 0) return;
    const tipoSugerido = normalizeTipoPrecio(clienteSeleccionado?.tipoCliente);
    let tierUniforme: CotizacionTipoPrecio | null = null;
    for (const row of carrito) {
      if (row.origenPrecioBase === 'MANUAL' || row.productoId === 'VENTA-DIVERSA') continue;
      const tier = getCurrentTier(row);
      if (!tierUniforme) { tierUniforme = tier; continue; }
      if (tierUniforme !== tier) { tierUniforme = null; break; }
    }
    const initialTier = normalizeTipoPrecio(tierUniforme) || tipoSugerido;
    const clienteValido = clienteSeleccionado && !esPublicoGeneralNombre(clienteSeleccionado.nombre)
      ? clienteSeleccionado
      : null;
    setApartarClienteId(clienteValido?.id || '');
    setApartarClienteNombre(clienteValido?.nombre || '');
    setApartarNombreReferencia('');
    setApartarTelefonoReferencia(clienteValido?.telefono || '');
    setApartarObservaciones('');
    setApartarTipoPrecio(initialTier);
    setApartarClienteBusqueda(clienteValido?.nombre || '');
    setApartarClienteSeleccionado(clienteValido);
    setApartarAnticipo('0');
    setApartarVencimiento(fechaLocalOffsetDias(ventaConfig.apartadoDiasVencimiento));
    apartarOperacionIdRef.current = crypto.randomUUID();
    setOpenApartar(true);
  };

  const handleGuardarApartado = async () => {
    if (apartarLockRef.current || guardandoApartado || apartadoDisabled) return;
    apartarLockRef.current = true;
    setGuardandoApartado(true);
    try {
      const anticipo = Math.max(0, Number(apartarAnticipo || 0));
      const totalApartado = totalApartadoPreview;
      const apartadoId = apartarOperacionIdRef.current || crypto.randomUUID();
      apartarOperacionIdRef.current = apartadoId;
      const result = await invoke<{ folio: string }>('crear_apartado', {
        apartado: {
          id: apartadoId,
          operacionId: apartadoId,
          clienteId: apartarClienteId || null,
          clienteNombreRapido: apartarClienteId
            ? apartarClienteNombre.trim()
            : apartarNombreReferencia.trim(),
          nombreReferencia: apartarNombreReferencia.trim() || undefined,
          telefonoReferencia: apartarTelefonoReferencia.trim() || undefined,
          observaciones: apartarObservaciones.trim() || undefined,
          tipoPrecio: apartarTipoPrecio,
          sucursalId,
          usuarioId: user!.id,
          fecha: new Date().toISOString(),
          fechaVencimiento: apartarVencimiento || null,
          anticipo,
          detalles: apartadoDetallesPreview.map((row, idx) => ({
            id: crypto.randomUUID(),
            productoId: row.productoId,
            productoDescripcion: row.descripcion,
            cantidad: row.cantidad,
            precioVentaPactado: row.precioUnitario,
            tipoPrecioVendido: row.tipoPrecio,
            origenPrecioBase: carrito[idx]?.precioYaResuelto ? 'PRECARGADO' : (carrito[idx]?.origenPrecioBase || 'MOSTRADOR'),
          })),
        },
      });
      apartarOperacionIdRef.current = '';
      setOpenApartar(false);
      try {
        const printerName = await imprimirTicketApartado(
          apartadoId,
          result.folio,
          anticipo,
          apartadoDetallesPreview,
        );
        showToast(
          anticipo > 0 && anticipo >= totalApartado
            ? `Apartado liquidado al momento. Ticket enviado a ${printerName}.`
            : `Apartado creado${anticipo > 0 ? ` con anticipo de ${formatMoney(anticipo)}` : ''}. Ticket enviado a ${printerName}.`,
          'success',
        );
      } catch (printError) {
        showToast(
          anticipo > 0 && anticipo >= totalApartado
            ? `Apartado liquidado al momento, pero no se pudo imprimir: ${String(printError)}`
            : `Apartado creado${anticipo > 0 ? ` con anticipo de ${formatMoney(anticipo)}` : ''}, pero la impresora no está disponible. ${String(printError)}`,
          'warning',
        );
      }
      clearVenta();
    } catch (error) {
      showToast(`Error al crear apartado: ${error}`, 'error');
    } finally {
      apartarLockRef.current = false;
      setGuardandoApartado(false);
    }
  };

  const confirmarCobro = async (confirmacionForzada = false) => {
    if (confirmarCobroLockRef.current) return;
    if (loading) return;
    if (!user?.id || !sucursalId || carrito.length === 0) return;
    if (!cajaAbierta) {
      showToast('No puedes cobrar porque la caja está cerrada.', 'warning');
      return;
    }
    if (carritoInvalido) {
      showToast('Revisa cantidades y precios antes de cobrar.', 'warning');
      return;
    }
    if (efectivoFormatoInvalido) {
      showToast('El efectivo recibido debe tener máximo 2 decimales.', 'warning');
      return;
    }
    if (metodoPago === 'EFECTIVO' && cambio < 0) {
      setIntentoCobro(true);
      showToast('El efectivo recibido es insuficiente.', 'warning');
      return;
    }
    if (metodoPago === 'CREDITO' && !clienteId) {
      showToast('Selecciona un cliente para venta a crédito.', 'warning');
      return;
    }
    if (creditoInsuficiente) {
      showToast('El crédito disponible del cliente no alcanza para esta venta.', 'warning');
      return;
    }
    if (requiereAutorizacionVenta && !confirmacionForzada) {
      setAutorizacionError('');
      setOpenAutorizacionDiverso(true);
      return;
    }
    if (requiereAutorizacionVenta && !autorizacionDiversoCompleta) {
      setAutorizacionError('');
      setOpenAutorizacionDiverso(true);
      return;
    }

    confirmarCobroLockRef.current = true;
    setLoading(true);
    setAutorizacionError('');
    try {
      const cobroOperacionId = cobroOperacionIdRef.current || crypto.randomUUID();
      cobroOperacionIdRef.current = cobroOperacionId;
      const payload: RegistrarVentaPayload = {
        id: cobroOperacionId,
        operacionId: cobroOperacionId,
        usuarioId: user.id,
        sucursalId,
        fecha: new Date().toISOString(),
        metodoPago,
        clienteId: clienteId || undefined,
        efectivoRecibido: metodoPago === 'EFECTIVO' ? fromCents(toCents(Number(efectivoRecibido || 0))) : undefined,
        cambioEntregado: metodoPago === 'EFECTIVO' ? fromCents(toCents(Math.max(cambio, 0))) : undefined,
        totalEsperado: total,
        clienteRapidoNombre: clienteRapidoNombreCompleto || clienteRapidoNombre.trim() || undefined,
        clienteRapidoTelefono: clienteRapidoTelefono.trim() || undefined,
        clienteRapidoDomicilio: clienteRapidoDomicilio.trim() || undefined,
        diverseAuthorizedUserId: requiereAutorizacionVenta && requiereAutorizadorExterno ? autorizadorDiversoSeleccionado?.id?.trim() || undefined : undefined,
        diverseAuthorizationSecret: requiereAutorizacionVenta && requiereAutorizadorExterno ? autorizadorDiversoClave.trim() || undefined : undefined,
        diverseAuthorizationReason: requiereAutorizacionVenta ? motivoAutorizacionDiverso.trim() || undefined : undefined,
        detalles: carrito.map((row) => ({
          id: crypto.randomUUID(),
          productoId: row.productoId,
          descripcion: row.descripcion,
          cantidad: calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster),
          precioVentaPactado: Number(row.precioVenta || 0),
          tipoPrecioVendido: row.tipoPrecioVendido ?? (row.nombrePromo ? 'MOSTRADOR+PROMO' : 'MOSTRADOR'),
          precioOriginal: getPrecioOriginal(row),
          descuentoAplicado: getDescuentoUnitario(row),
          origenPrecioBase: row.origenPrecioBase,
          unidad: row.tipoPrecioVendido === 'DIVERSO' ? row.unidad : undefined,
        })),
      };

      // OT-034: el vínculo con la cotización viaja en el mismo cobro (una sola transacción);
      // ya no se llama a vincular_cotizacion_con_venta después.
      await invoke('registrar_venta', {
        venta: { ...payload, cotizacionId: cotizacionACobrarId ?? undefined },
      });
      try {
        const { printerName, desdeVentaGuardada } = await imprimirTicketVenta(payload);
        if (desdeVentaGuardada) {
          showToast(`Venta registrada. Ticket enviado a ${printerName}.`, 'success');
        } else {
          showToast(`Venta registrada. Ticket enviado a ${printerName} con los datos del carrito, porque no se pudo leer la venta guardada.`, 'warning');
        }
      } catch (printError) {
        showToast(`Venta registrada, pero la impresora de tickets no está disponible. ${String(printError)}`, 'warning');
      }
      cobroOperacionIdRef.current = '';
      setOpenCobrar(false);
      setOpenAutorizacionDiverso(false);
      setAutorizacionError('');
      setAutorizadorDiversoBusqueda('');
      setAutorizadorDiversoSeleccionado(null);
      setAutorizadorDiversoClave('');
      setMotivoAutorizacionDiverso('');
      clearVenta();
      void fetchCajaActual();
      focusSearch();
    } catch (error) {
      console.error('Error al registrar venta:', error);
      const mensajeError = String(error);
      if (openAutorizacionDiverso || requiereAutorizacionVenta) {
        setAutorizacionError(mensajeError);
        setAutorizadorDiversoClave('');
        setOpenAutorizacionDiverso(true);
      }
      showToast(`Error al registrar venta: ${mensajeError}`, 'error');
    } finally {
      confirmarCobroLockRef.current = false;
      setLoading(false);
    }
  };

  const esperaDisabled = !referenciaEspera.trim();
  const ventaRapidaDisabled =
    !ventaRapidaDescripcion.trim() || Number(ventaRapidaCantidad || 0) <= 0 || Number(ventaRapidaPrecio || 0) <= 0;
  const capturaGranelDisabled =
    !productoGranel ||
    !Number.isFinite(Number(cantidadGranel)) ||
    Number(cantidadGranel) <= 0 ||
    Number(productoGranel.precioVenta || 0) <= 0;
  const cotizacionDisabled =
    guardandoCotizacion ||
    carrito.length === 0 ||
    carritoInvalido ||
    cotizacionDetallesPreview.some((item) => item.cantidad <= 0 || item.precioUnitario <= 0);
  const hoyLocalApartado = fechaLocalOffsetDias(0);
  const apartadoClienteIdentificado = Boolean(
    (apartarClienteId && !esPublicoGeneralNombre(apartarClienteSeleccionado?.nombre || apartarClienteNombre))
    || (!esPublicoGeneralNombre(apartarNombreReferencia) && apartarTelefonoReferencia.trim().length > 0),
  );
  const apartadoVencimientoValido = Boolean(apartarVencimiento) && apartarVencimiento >= hoyLocalApartado;
  const apartadoDisabled =
    guardandoApartado ||
    carrito.length === 0 ||
    carritoInvalido ||
    !apartadoClienteIdentificado ||
    !apartadoVencimientoValido ||
    apartadoDetallesPreview.some((item) => item.cantidad <= 0 || item.precioUnitario <= 0);
  const consultaPrecioAddDisabled =
    !consultaPrecioProducto || Number(consultaPrecioProducto.stock || 0) <= 0;
  useDialogHotkeys({
    open: openEspera,
    disabled: esperaDisabled,
    onConfirm: handleGuardarEnEspera,
    onCancel: () => setOpenEspera(false),
  });
  useDialogHotkeys({
    open: openVentaRapida,
    disabled: ventaRapidaDisabled,
    onConfirm: handleAgregarVentaRapida,
    onCancel: () => setOpenVentaRapida(false),
  });
  useDialogHotkeys({
    open: openAutorizacionDiverso,
    disabled: !autorizacionDiversoCompleta || loading,
    cancelDisabled: loading,
    onConfirm: () => {
      void confirmarCobro(true);
    },
    onCancel: () => {
      setAutorizacionError('');
      setOpenAutorizacionDiverso(false);
    },
  });
  useDialogHotkeys({
    open: Boolean(productoGranel),
    disabled: capturaGranelDisabled,
    onConfirm: handleConfirmarGranel,
    onCancel: closeCapturaGranel,
  });
  useDialogHotkeys({
    open: openCotizacion,
    disabled: cotizacionDisabled,
    cancelDisabled: guardandoCotizacion,
    onConfirm: () => void guardarCotizacionVenta(),
    onCancel: cerrarCotizacion,
  });
  useDialogHotkeys({
    open: openApartar,
    disabled: apartadoDisabled,
    cancelDisabled: guardandoApartado,
    onConfirm: () => void handleGuardarApartado(),
    onCancel: () => setOpenApartar(false),
  });
  useDialogHotkeys({
    open: openConsultaPrecio,
    disabled: consultaPrecioAddDisabled,
    onConfirm: () => {
      if (consultaPrecioProducto && Number(consultaPrecioProducto.stock || 0) > 0) {
        addProductoFromSearch(consultaPrecioProducto);
        setOpenConsultaPrecio(false);
        setConsultaPrecioBusqueda('');
        setConsultaPrecioOpciones([]);
        setConsultaPrecioProducto(null);
      }
    },
    onCancel: () => {
      setOpenConsultaPrecio(false);
      setConsultaPrecioBusqueda('');
      setConsultaPrecioOpciones([]);
      setConsultaPrecioProducto(null);
    },
  });
  useDialogHotkeys({
    open: openCobrar,
    disabled: cobroBloqueado || openAutorizacionDiverso,
    cancelDisabled: loading,
    onConfirm: () => void confirmarCobro(),
    onCancel: () => setOpenCobrar(false),
  });

  useEffect(() => {
    if (openEspera) {
      const timeoutId = window.setTimeout(() => referenciaInputRef.current?.focus(), 0);
      return () => window.clearTimeout(timeoutId);
    }
    return undefined;
  }, [openEspera]);

  useEffect(() => {
    if (openCotizacion) {
      const timeoutId = window.setTimeout(() => cotizacionNombreInputRef.current?.focus(), 0);
      return () => window.clearTimeout(timeoutId);
    }
    return undefined;
  }, [openCotizacion]);

  useEffect(() => {
    if (openApartar) {
      const timeoutId = window.setTimeout(() => apartadoNombreInputRef.current?.focus(), 0);
      return () => window.clearTimeout(timeoutId);
    }
    return undefined;
  }, [openApartar]);

  useEffect(() => {
    if (openConsultaPrecio) {
      const timeoutId = window.setTimeout(() => consultaPrecioInputRef.current?.focus(), 0);
      return () => window.clearTimeout(timeoutId);
    }
    return undefined;
  }, [openConsultaPrecio]);

  useEffect(() => {
    if (openCobrar && metodoPago === 'EFECTIVO') {
      const timeoutId = window.setTimeout(() => efectivoInputRef.current?.focus(), 0);
      return () => window.clearTimeout(timeoutId);
    }
    return undefined;
  }, [openCobrar, metodoPago]);

  useEffect(() => {
    shortcutHandlerRef.current = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.getAttribute('role') === 'combobox';
      const key = (event.key?.toUpperCase() ?? '');
      if (!isTyping && key === 'ARROWDOWN') {
        event.preventDefault();
        setSelectedRowIndex((prev) => {
          if (carrito.length === 0) return null;
          return prev === null ? 0 : Math.min(prev + 1, carrito.length - 1);
        });
        return;
      }

      if (!isTyping && key === 'ARROWUP') {
        event.preventDefault();
        setSelectedRowIndex((prev) => {
          if (carrito.length === 0) return null;
          return prev === null ? 0 : Math.max(prev - 1, 0);
        });
        return;
      }

      if (!isTyping && key === 'DELETE' && selectedRowIndex !== null && carrito[selectedRowIndex]) {
        event.preventDefault();
        removeRow(carrito[selectedRowIndex].lineId);
        return;
      }

      if (!key.startsWith('F')) return;

      if (productoGranel && key !== 'F2') {
        return;
      }

      if (key === 'F1') {
        event.preventDefault();
        if (canUseVentaRapida) setOpenVentaRapida(true);
        return;
      }

      if (key === 'F2') {
        event.preventDefault();
        cobroOperacionIdRef.current = '';
      setOpenCobrar(false);
        setOpenConfirmNuevaVenta(false);
        setOpenEspera(false);
        setEsperaMenuAnchor(null);
        setOpenVentaRapida(false);
        setOpenConsultaPrecio(false);
        setOpenCotizacion(false);
        setProductoGranel(null);
        setCantidadGranel('');
        setImporteGranel('');
        focusSearch();
        return;
      }

      if (key === 'F3') {
        event.preventDefault();
        setOpenConsultaPrecio(true);
        setConsultaPrecioBusqueda('');
        setConsultaPrecioOpciones([]);
        setConsultaPrecioProducto(null);
        return;
      }

      if (key === 'F4') {
        event.preventDefault();
        if (!loading && !checkingCaja && carrito.length > 0 && cajaAbierta) void prepararCobro();
        return;
      }

      if (key === 'F12') {
        event.preventDefault();
        if (!loading && !checkingCaja && carrito.length > 0 && cajaAbierta) void prepararCobro();
        return;
      }

      if (key === 'F6') {
        event.preventDefault();
        if (carrito.length > 0) setOpenEspera(true);
        return;
      }

      if (key === 'F7') {
        event.preventDefault();
        if (ticketsEnEspera.length > 0 && esperaButtonRef.current) setEsperaMenuAnchor(esperaButtonRef.current);
        return;
      }

      if (key === 'F8') {
        event.preventDefault();
        handleNuevaVenta();
        return;
      }

      if (key === 'F10') {
        event.preventDefault();
        if (loading) return;
        if (openCobrar) {
          void confirmarCobro();
          return;
        }
        if (openEspera) {
          handleGuardarEnEspera();
          return;
        }
        if (openVentaRapida) {
          handleAgregarVentaRapida();
        }
      }
    };
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => shortcutHandlerRef.current(event);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <Box
      sx={{
        width: '100%',
        mt: isCompactDesktop ? 0.5 : 2,
        height: isCompactDesktop ? 'calc(100vh - 82px)' : 'calc(100vh - 112px)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 1.5,
          mb: isCompactDesktop ? 1 : 1.75,
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Typography variant={isCompactDesktop ? 'h6' : 'h5'} sx={{ fontWeight: 700, lineHeight: 1.15 }}>
            Punto de venta
          </Typography>
          {checkingCaja ? (
            <StatusChip color="info" label="Verificando caja..." />
          ) : cajaCheckError ? (
            <StatusChip color="error" label="Error de caja" />
          ) : null}
          {!checkingCaja && cajaCheckError && (
            <Button color="inherit" size="small" onClick={() => void fetchCajaActual()}>
              Reintentar
            </Button>
          )}
        </Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          {!isSmallScreen && (
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500, whiteSpace: 'nowrap' }}>
              F2 buscar · F4 cobrar · F8 vaciar
            </Typography>
          )}
          <Tooltip title="Atajos de teclado">
            <IconButton onClick={() => setOpenAtajos(true)} size="small">
              <KeyboardIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <ModuleHelpButton moduleId="ventas" />
        </Stack>
      </Box>

      {!checkingCaja && !cajaCheckError && !cajaAbierta ? (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={() => navigate('/caja')}>
              Abrir caja
            </Button>
          }
          sx={{ mb: isCompactDesktop ? 1 : 1.75, py: 0.25, flexShrink: 0, '& .MuiAlert-action': { alignItems: 'center', pt: 0 } }}
        >
          Caja cerrada: abre la caja para poder cobrar
        </Alert>
      ) : null}

      <Box sx={{ mb: isCompactDesktop ? 1 : 1.75, flexShrink: 0 }}>
        <BuscadorProductosPOS
          ref={buscadorRef}
          sucursalId={sucursalId}
          inputRef={searchInputRef}
          bloqueadoExterno={resolviendoBusqueda}
          onProductoSeleccionado={handleBuscadorProducto}
          onSinCoincidencia={handleBuscadorSinCoincidencia}
          onError={handleBuscadorError}
        />
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', scrollbarGutter: 'stable', display: 'flex', flexDirection: 'column' }}>
        <BusinessTable
          density="compact"
          noShadow
          showRowNumber
          rowNumberPage={0}
          rowNumberPageSize={Math.max(carrito.length, 1)}
          layout="fixed"
          minWidth={anchosCarrito.minTabla}
          headers={[
            { label: '', width: anchosCarrito.foto, sx: { p: isCompactDesktop ? 0.5 : 0.75 } },
            { label: 'Producto', align: 'left', sx: { textAlign: 'left !important' } },
            { label: 'Cantidad', width: anchosCarrito.cantidad },
            { label: 'Precio', width: anchosCarrito.precio },
            { label: 'Importe', align: 'right', width: anchosCarrito.importe, sx: { textAlign: 'right !important' } },
            { label: '', width: anchosCarrito.acciones },
          ]}
          sx={{
            '& th, & td': {
              ...(isCompactDesktop ? { px: 0.65 } : {}),
            },
            // En 1366 px la columna "#" cede espacio a Importe.
            ...(isCompactDesktop ? { '& thead th:first-of-type': { width: 40 } } : {}),
            '& .MuiTableHead-root .MuiTableCell-root': {
              position: 'sticky',
              top: 0,
              zIndex: 2,
              bgcolor: 'background.paper',
              py: isCompactDesktop ? 0.65 : undefined,
            },
            ...(isCompactDesktop
              ? {
                  '& .MuiTableBody-root .MuiTableRow-root': {
                    minHeight: 42,
                  },
                  '& .MuiTableBody-root .MuiTableCell-root': {
                    py: 0.4,
                  },
                }
              : {}),
          }}
        >
          <TableBody>
              {carrito.map((row, index) => (
                <CarritoRowPOS
                  key={row.lineId}
                  row={row}
                  index={index}
                  pageIndex={index}
                  selected={selectedRowIndex === index}
                  recienAgregada={lineaRecienAgregada === row.lineId}
                  isSmallScreen={isSmallScreen}
                  isCompactDesktop={isCompactDesktop}
                  precioEditable={precioEditable}
                  permitirVentaBajoCostoGeneral={ventaConfig.permitirVentaBajoCostoGeneral}
                  precioBajoMinimoModo={ventaConfig.precioBajoMinimoModo}
                  stockSolicitadoProducto={stockSolicitadoPorProducto.get(row.productoId) ?? 0}
                  acciones={carritoRowAcciones}
                />
              ))}
              {carrito.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} align="center" sx={{ py: isCompactDesktop ? 3 : 6, color: 'text.secondary' }}>
                    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                      <ShoppingCartOutlinedIcon sx={{ fontSize: isCompactDesktop ? 48 : 72, opacity: 0.2 }} />
                      <Typography variant="body1" sx={{ fontWeight: 600 }}>Carrito vacío</Typography>
                      <Typography variant="caption">Busca productos con el campo de arriba o escanea códigos de barras</Typography>
                    </Box>
                  </TableCell>
                </TableRow>
              )}
          </TableBody>
        </BusinessTable>
      </Box>

      <Paper
        elevation={0}
        sx={{
          p: isSmallScreen ? 1.5 : isCompactDesktop ? 1.25 : 2.25,
          borderRadius: '20px',
          border: '1px solid',
          borderColor: 'divider',
          mt: isCompactDesktop ? 0.75 : 1.25,
          flexShrink: 0,
          position: 'sticky',
          bottom: 0,
          zIndex: 2,
          bgcolor: 'background.paper',
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: isSmallScreen ? 1.5 : isCompactDesktop ? 1 : 2, flexWrap: 'wrap' }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
              {`${carrito.length} ${carrito.length === 1 ? 'artículo' : 'artículos'} (${totalPiezasCarrito.toFixed(3).replace(/\.?0+$/, '')} piezas en total)`}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, flexWrap: 'wrap', mt: 0.25 }}>
              <Typography
                variant={isSmallScreen ? 'h5' : isCompactDesktop ? 'h4' : 'h3'}
                sx={{
                  fontWeight: 700,
                  color: 'primary.main',
                  lineHeight: 1.1,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatMoney(total)}
              </Typography>
              {ahorroTotal > 0 && !isSmallScreen && (
                <Typography variant="caption" sx={{ color: 'success.main', fontWeight: 700 }}>
                  Ahorro {formatMoney(ahorroTotal)} ({productosConDescuento} {productosConDescuento === 1 ? 'desc.' : 'descs.'})
                </Typography>
              )}
            </Box>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: { xs: 'stretch', md: 'flex-end' }, flex: 1, minWidth: { xs: '100%', md: 0 } }}>
            <Box
              sx={{
                display: 'flex',
                gap: isSmallScreen ? 0.5 : 0.75,
                flexWrap: 'wrap',
                justifyContent: { xs: 'stretch', md: 'flex-end' },
                alignItems: 'center',
              }}
            >
              {!isSmallScreen && canUseVentaRapida && (
                <Tooltip title="Artículo diverso (F1)" disableHoverListener={!compactFooterActions}>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={compactFooterActions ? undefined : <AddCircleOutlineIcon fontSize="small" />}
                    onClick={() => setOpenVentaRapida(true)}
                    sx={{ minHeight: 36, px: compactFooterActions ? 0 : 1.75, minWidth: compactFooterActions ? 40 : undefined, borderRadius: 999 }}
                  >
                    {compactFooterActions ? <AddCircleOutlineIcon fontSize="small" /> : <ButtonContentWithShortcut shortcut="F1">Artículo diverso</ButtonContentWithShortcut>}
                  </Button>
                </Tooltip>
              )}
              <Tooltip title="Consultar precio (F3)" disableHoverListener={!compactFooterActions}>
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={compactFooterActions ? undefined : <InfoOutlinedIcon fontSize="small" />}
                  onClick={() => {
                    setOpenConsultaPrecio(true);
                    setConsultaPrecioBusqueda('');
                    setConsultaPrecioOpciones([]);
                    setConsultaPrecioProducto(null);
                  }}
                  sx={{ minHeight: 36, px: compactFooterActions ? 0 : 1.75, minWidth: compactFooterActions ? 40 : undefined, borderRadius: 999 }}
                >
                  {compactFooterActions ? <InfoOutlinedIcon fontSize="small" /> : <ButtonContentWithShortcut shortcut="F3">Consultar precio</ButtonContentWithShortcut>}
                </Button>
              </Tooltip>
              <Tooltip title="Poner en espera (F6)" disableHoverListener={!compactFooterActions}>
                <span>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={compactFooterActions ? undefined : <PauseCircleOutlineIcon fontSize="small" />}
                    onClick={() => setOpenEspera(true)}
                    disabled={carrito.length === 0}
                    sx={{ minHeight: 36, px: compactFooterActions ? 0 : 1.75, minWidth: compactFooterActions ? 40 : undefined, borderRadius: 999 }}
                  >
                    {compactFooterActions ? <PauseCircleOutlineIcon fontSize="small" /> : (isSmallScreen ? 'Espera' : <ButtonContentWithShortcut shortcut="F6">Poner en espera</ButtonContentWithShortcut>)}
                  </Button>
                </span>
              </Tooltip>
              <Tooltip title="Recuperar ticket en espera (F7)" disableHoverListener={!compactFooterActions}>
                <span>
                  <Button
                    ref={esperaButtonRef}
                    variant="outlined"
                    size="small"
                    onClick={() => setEsperaMenuAnchor(esperaButtonRef.current)}
                    disabled={ticketsEnEspera.length === 0}
                    sx={{ minHeight: 36, minWidth: 40, px: 0, borderRadius: 999 }}
                  >
                    <Badge color="primary" badgeContent={ticketsEnEspera.length} max={99}>
                      <UndoIcon fontSize="small" />
                    </Badge>
                  </Button>
                </span>
              </Tooltip>
              {!isSmallScreen && (
                <Tooltip title="Nueva venta (F8)" disableHoverListener={!compactFooterActions}>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={compactFooterActions ? undefined : <SearchIcon fontSize="small" />}
                    onClick={handleNuevaVenta}
                    sx={{ minHeight: 36, px: compactFooterActions ? 0 : 1.75, minWidth: compactFooterActions ? 40 : undefined, borderRadius: 999 }}
                  >
                    {compactFooterActions ? <SearchIcon fontSize="small" /> : <ButtonContentWithShortcut shortcut="F8">Nueva venta</ButtonContentWithShortcut>}
                  </Button>
                </Tooltip>
              )}
              <Tooltip title="Cotizar" disableHoverListener={!compactFooterActions}>
                <span>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={compactFooterActions ? undefined : <DescriptionOutlinedIcon fontSize="small" />}
                    onClick={prepararCotizacion}
                    disabled={loading || guardandoCotizacion || carrito.length === 0 || carritoInvalido}
                    sx={{ minHeight: 36, px: compactFooterActions ? 0 : 1.75, minWidth: compactFooterActions ? 40 : undefined, borderRadius: 999 }}
                  >
                    {compactFooterActions ? <DescriptionOutlinedIcon fontSize="small" /> : 'Cotizar'}
                  </Button>
                </span>
              </Tooltip>
              <Tooltip title="Apartar" disableHoverListener={!compactFooterActions}>
                <span>
                  <Button
                    variant="outlined"
                    size="small"
                    startIcon={compactFooterActions ? undefined : <BookmarkBorderIcon fontSize="small" />}
                    onClick={prepararApartar}
                    disabled={loading || carrito.length === 0 || carritoInvalido}
                    sx={{ minHeight: 36, px: compactFooterActions ? 0 : 1.75, minWidth: compactFooterActions ? 40 : undefined, borderRadius: 999 }}
                  >
                    {compactFooterActions ? <BookmarkBorderIcon fontSize="small" /> : 'Apartar'}
                  </Button>
                </span>
              </Tooltip>
              <Tooltip title={tienePrecioBajoCostoBloqueado ? 'Hay productos con precio por debajo del costo. Corrige o elimina esas líneas para cobrar.' : (tieneManualBajoMinimoBloqueado || tieneAdvertenciaMinimo) ? 'Hay productos con precio por debajo del mínimo. Corrige o elimina esas líneas para cobrar.' : 'Cobrar venta (F4)'} disableHoverListener={!compactFooterActions}>
                <span style={{ width: isSmallScreen ? '100%' : undefined }}>
                  <Button
                    variant="contained"
                    size="medium"
                    fullWidth={isSmallScreen}
                    startIcon={compactFooterActions ? undefined : <PaymentsIcon />}
                    onClick={() => void prepararCobro()}
                    disabled={loading || checkingCaja || carrito.length === 0 || !cajaAbierta || carritoInvalido || tienePrecioBajoCostoBloqueado || tieneManualBajoMinimoBloqueado || tieneAdvertenciaMinimo}
                    sx={{
                      minHeight: isCompactDesktop ? 42 : 48,
                      px: compactFooterActions ? 0 : 3,
                      minWidth: compactFooterActions ? 64 : 180,
                      borderRadius: 999,
                      fontWeight: 700,
                      fontSize: '0.96rem',
                    }}
                  >
                    {compactFooterActions ? <PaymentsIcon /> : (isSmallScreen ? 'Cobrar' : <ButtonContentWithShortcut shortcut="F4">Cobrar</ButtonContentWithShortcut>)}
                  </Button>
                </span>
              </Tooltip>
            </Box>
          </Box>
        </Box>
      </Paper>

      <Dialog
        open={openConfirmNuevaVenta}
        onClose={() => setOpenConfirmNuevaVenta(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Descartar carrito</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {`¿Descartar el carrito de ${carrito.length} ${carrito.length === 1 ? 'artículo' : 'artículos'}? También puedes ponerlo en espera.`}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenConfirmNuevaVenta(false)} color="inherit">
            Cancelar
          </Button>
          <Button variant="outlined" onClick={handlePonerEnEsperaDesdeConfirmacion}>
            Poner en espera
          </Button>
          <Button variant="contained" color="error" onClick={handleDescartarCarritoConfirmado}>
            Descartar
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openEspera} onClose={loading ? undefined : () => setOpenEspera(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Poner ticket en espera</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <DialogContentText>
            Agrega una referencia rápida para identificar este ticket.
          </DialogContentText>
          <TextField
            label="Referencia"
            value={referenciaEspera}
            onChange={(e) => setReferenciaEspera(e.target.value)}
            placeholder="Ej: Cliente de las mangueras"
            inputRef={referenciaInputRef}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!esperaDisabled) void handleGuardarEnEspera();
              }
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenEspera(false)} color="inherit">Cancelar</Button>
          <Button variant="contained" onClick={handleGuardarEnEspera} disabled={esperaDisabled}>
            <ButtonContentWithShortcut shortcut="F10">Confirmar</ButtonContentWithShortcut>
          </Button>
        </DialogActions>
      </Dialog>

      <Menu
        anchorEl={esperaMenuAnchor}
        open={Boolean(esperaMenuAnchor)}
        onClose={() => setEsperaMenuAnchor(null)}
        disableAutoFocusItem
        slotProps={{
          paper: {
            sx: { maxHeight: 320, overflow: 'auto', minWidth: 320, width: { xs: 'calc(100vw - 32px)', sm: 380 } },
          },
        }}
      >
        {ticketsEnEspera.length === 0 ? (
          <MenuItem disabled sx={{ justifyContent: 'center', opacity: '1 !important' }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, py: 1 }}>
              <HourglassEmptyIcon sx={{ fontSize: 32, opacity: 0.35 }} />
              <Typography variant="body2" sx={{ fontWeight: 600 }}>No hay tickets en espera</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>
                Usa "Poner en espera" para guardar un ticket y volver a él después.
              </Typography>
            </Box>
          </MenuItem>
        ) : (
          ticketsEnEspera.map((ticket) => (
            <MenuItem
              key={ticket.id}
              onClick={() => handleRecuperarTicket(ticket)}
              sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 1 }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{ticket.referencia}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {new Date(ticket.creadoEn).toLocaleTimeString()} · {formatMoney(ticket.total)}
                </Typography>
              </Box>
              <IconButton
                size="small"
                color="error"
                aria-label={`Descartar ticket ${ticket.referencia}`}
                onClick={(e) => { e.stopPropagation(); void handleDescartarTicket(ticket); }}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </MenuItem>
          ))
        )}
      </Menu>

      <Dialog
        open={Boolean(productoGranel)}
        onClose={loading ? undefined : closeCapturaGranel}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Captura a granel</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Box
            sx={{
              p: 1.5,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 1.5,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {productoGranel?.descripcion}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {formatMoney(Number(productoGranel?.precioVenta || 0))} por{' '}
              {cleanUnitLabel(productoGranel?.unidadVenta || productoGranel?.unidad, 'unidad')}
            </Typography>
          </Box>

          {productoGranel && isDimensionalProduct({
            unidadCompra: productoGranel.unidadCompra,
            unidadVenta: productoGranel.unidadVenta || productoGranel.unidad,
            factorConversion: productoGranel.factorConversion,
          } as Pick<VentaRow, 'unidadCompra' | 'unidadVenta' | 'factorConversion'>) ? (
            <Stack spacing={1}>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={modoCapturaGranel}
                onChange={(_event, value: ModoCapturaDimensional | null) => {
                  if (!value) return;
                  if (value === 'base' && !canCaptureBaseUnit({
                    aGranel: productoGranel.aGranel,
                    unidadCompra: productoGranel.unidadCompra,
                    unidadVenta: productoGranel.unidadVenta || productoGranel.unidad,
                    factorConversion: productoGranel.factorConversion,
                  } as Pick<VentaRow, 'aGranel' | 'unidadCompra' | 'unidadVenta' | 'factorConversion'>)) {
                    return;
                  }
                  handleModoCapturaGranelChange(value);
                }}
              >
                <ToggleButton value="venta">
                  {`Vender por ${cleanUnitLabel(productoGranel.unidadVenta || productoGranel.unidad, 'unidad').toLowerCase()}`}
                </ToggleButton>
                {canCaptureBaseUnit({
                  aGranel: productoGranel.aGranel,
                  unidadCompra: productoGranel.unidadCompra,
                  unidadVenta: productoGranel.unidadVenta || productoGranel.unidad,
                  factorConversion: productoGranel.factorConversion,
                } as Pick<VentaRow, 'aGranel' | 'unidadCompra' | 'unidadVenta' | 'factorConversion'>) ? (
                  <ToggleButton value="base">
                    {`Vender por ${cleanUnitLabel(productoGranel.unidadCompra, productoGranel.unidad || 'unidad').toLowerCase()}`}
                  </ToggleButton>
                ) : null}
              </ToggleButtonGroup>
              <Typography variant="caption" color="text.secondary">
                Equivalencia: 1 {getDimensionalSummary({
                  unidadCompra: productoGranel.unidadCompra,
                  unidadVenta: productoGranel.unidadVenta || productoGranel.unidad,
                  factorConversion: productoGranel.factorConversion,
                }, 1).unidadVenta.toLowerCase()} ={' '}
                {formatCantidadCompacta(getDimensionalSummary({
                  unidadCompra: productoGranel.unidadCompra,
                  unidadVenta: productoGranel.unidadVenta || productoGranel.unidad,
                  factorConversion: productoGranel.factorConversion,
                }, 1).factor)}{' '}
                {getDimensionalSummary({
                  unidadCompra: productoGranel.unidadCompra,
                  unidadVenta: productoGranel.unidadVenta || productoGranel.unidad,
                  factorConversion: productoGranel.factorConversion,
                }, 1).unidadCompra.toLowerCase()} de stock base
              </Typography>
            </Stack>
          ) : null}

          <TextField
            label={`Venta por Cantidad / Peso (${modoCapturaGranel === 'base'
              ? cleanUnitLabel(productoGranel?.unidadCompra, productoGranel?.unidad || 'unidad')
              : cleanUnitLabel(productoGranel?.unidadVenta || productoGranel?.unidad, 'unidad')})`}
            type="number"
            value={cantidadGranel}
            onChange={(event) => handleCantidadGranelChange(event.target.value)}
            autoFocus
            fullWidth
            error={Boolean(cantidadGranel) && Number(cantidadGranel) <= 0}
            helperText="Admite hasta tres decimales."
            slotProps={{
              htmlInput: {
                min: 0.001,
                step: '0.001',
                inputMode: 'decimal',
              },
            }}
          />

          {productoGranel && cantidadGranel && Number(cantidadGranel) > 0 ? (
            <Alert severity="info" sx={{ py: 0.5 }}>
              Descontar&aacute; {formatCantidadCompacta(
                Number(
                  (
                    toInternalSaleQuantity(Number(cantidadGranel || 0), productoGranel.factorConversion, modoCapturaGranel)
                    * getFactorConversion(productoGranel.factorConversion)
                  ).toFixed(3),
                ),
              )}{' '}
              {cleanUnitLabel(productoGranel.unidadCompra, productoGranel.unidad || 'unidad')} del inventario base.
            </Alert>
          ) : null}

          <TextField
            label="Venta por Importe / Dinero"
            type="number"
            value={importeGranel}
            onChange={(event) => handleImporteGranelChange(event.target.value)}
            fullWidth
            slotProps={{
              input: {
                startAdornment: <InputAdornment position="start">$</InputAdornment>,
              },
              htmlInput: {
                min: 0.01,
                step: '0.01',
                inputMode: 'decimal',
              },
            }}
          />

          <Typography variant="caption" color="text.secondary">
            Tab alterna los campos, Enter agrega y Esc cancela.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button tabIndex={-1} onClick={closeCapturaGranel} color="inherit">
            Cancelar
          </Button>
          <Button
            tabIndex={-1}
            variant="contained"
            onClick={handleConfirmarGranel}
            disabled={capturaGranelDisabled}
          >
            Agregar al carrito
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(caducidadWarningProducto)}
        onClose={loading ? undefined : () => setCaducidadWarningProducto(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Producto caducado</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Alert severity="warning">
            Este producto est&aacute; caducado desde {caducidadWarningProducto?.fechaCaducidad}. &iquest;Desea agregarlo de todas formas?
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCaducidadWarningProducto(null)} color="inherit">Cancelar</Button>
          <Button
            variant="contained"
            onClick={() => {
              const producto = caducidadWarningProducto;
              setCaducidadWarningProducto(null);
              if (producto) {
                addProducto(producto);
              }
            }}
          >
            Agregar de todas formas
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openAtajos} onClose={() => setOpenAtajos(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Atajos de teclado</DialogTitle>
        <DialogContent>
          <Stack spacing={1.25} sx={{ py: 0.5 }}>
            {[
              { keys: 'F1', label: 'Artículo diverso' },
              { keys: 'F2', label: 'Enfocar buscador de productos' },
              { keys: 'F3', label: 'Consultar precio' },
              { keys: 'F4', label: 'Cobrar venta' },
              { keys: 'F6', label: 'Poner ticket en espera' },
              { keys: 'F7', label: 'Recuperar ticket en espera' },
              { keys: 'F8', label: 'Nueva venta' },
              { keys: 'F10', label: 'Confirmar el diálogo abierto (Cobrar o Espera)' },
              { keys: 'F12', label: 'Cobro rápido' },
            ].map((atajo) => (
              <Box key={atajo.keys} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <Box
                  component="kbd"
                  sx={{
                    px: 1,
                    py: 0.3,
                    borderRadius: 0.75,
                    border: '1px solid',
                    borderColor: 'divider',
                    bgcolor: 'background.default',
                    fontFamily: 'inherit',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    minWidth: 34,
                    textAlign: 'center',
                  }}
                >
                  {atajo.keys}
                </Box>
                <Typography variant="body2">{atajo.label}</Typography>
              </Box>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenAtajos(false)} color="inherit">Cerrar</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openVentaRapida} onClose={loading ? undefined : () => setOpenVentaRapida(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Artículo diverso</DialogTitle>
        <DialogContent sx={{ gap: 2, px: 3, pb: 2 }}>
          <Alert severity="info" sx={{ mb: 1 }}>
            Uso controlado para artículos sin código. Si el monto rebasa el tope configurado para mostrador, el sistema pedirá autorización.
          </Alert>
          {user?.role === 'USUARIO' && (
            <Typography variant="caption" color="text.secondary">
              Tope por línea: {ventaConfig.articuloDiversoTopeLinea > 0 ? formatMoney(ventaConfig.articuloDiversoTopeLinea) : 'Sin tope'} ·
              Tope por venta: {ventaConfig.articuloDiversoTopeVenta > 0 ? ` ${formatMoney(ventaConfig.articuloDiversoTopeVenta)}` : ' Sin tope'}
            </Typography>
          )}
          <TextField
            size="small"
            label="Descripción"
            value={ventaRapidaDescripcion}
            onChange={(e) => setVentaRapidaDescripcion(e.target.value)}
            placeholder="Ej: Cable por metro, tornillería surtida"
            autoFocus
          />
          <Box sx={{ display: 'flex', gap: 2 }}>
            <TextField
              size="small"
              label="Cantidad"
              type="number"
              value={ventaRapidaCantidad}
              onChange={(e) => setVentaRapidaCantidad(e.target.value)}
              slotProps={{ htmlInput: { min: 0.01, step: '0.01' } }}
              sx={{ flex: 1 }}
            />
            <Autocomplete
              size="small"
              options={unidadesVentaRapida}
              value={ventaRapidaUnidad}
              onChange={(_, value) => setVentaRapidaUnidad(value)}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              sx={{ flex: 1 }}
              renderInput={(params) => (
                <TextField {...params} label="Unidad" placeholder="Selecciona la unidad de venta" />
              )}
            />
          </Box>
          <TextField
            size="small"
            label="Precio neto"
            type="number"
            value={ventaRapidaPrecio}
            onChange={(e) => setVentaRapidaPrecio(e.target.value)}
            slotProps={{ htmlInput: { min: 0.01, step: '0.01' } }}
          />
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setOpenVentaRapida(false)} color="inherit">Cancelar</Button>
          <Button
            size="small"
            variant="contained"
            onClick={handleAgregarVentaRapida}
            disabled={ventaRapidaDisabled}
          >
            Agregar
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openAutorizacionDiverso} onClose={loading ? undefined : () => setOpenAutorizacionDiverso(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {requiereAutorizacionDiverso && renglonesBajoMinimo.length > 0
            ? 'Autorizar excepciones de venta'
            : renglonesBajoMinimo.length > 0
              ? 'Autorizar precio bajo el mínimo'
              : 'Autorizar artículo diverso'}
        </DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Alert severity="warning">
            {requiereAutorizadorExterno
              ? 'Esta venta requiere autorización de un ADMIN de la sucursal o SUPERADMIN.'
              : 'Captura el motivo para registrar esta excepción a tu nombre.'}
          </Alert>
          {requiereAutorizacionDiverso && (
            <Typography variant="caption" color="text.secondary">
              Artículo diverso fuera de tope — Línea mayor: {formatMoney(resumenArticulosDiversos.lineaMaxima)} · Total diverso: {formatMoney(resumenArticulosDiversos.total)}
            </Typography>
          )}
          {renglonesBajoMinimo.length > 0 && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.primary' }}>
                Renglones con precio manual bajo el mínimo ({renglonesBajoMinimo.length}):
              </Typography>
              {renglonesBajoMinimo.map((row) => (
                <Typography key={row.lineId} variant="caption" color="text.secondary">
                  • {row.descripcion}: {formatMoney(Number(row.precioVenta || 0))} (mínimo {formatMoney(Number(row.precioMinimoVenta || 0))})
                </Typography>
              ))}
            </Box>
          )}
          {requiereAutorizadorExterno && (
            <>
              <Autocomplete
                options={autorizadoresVenta}
                value={autorizadorDiversoSeleccionado}
                inputValue={autorizadorDiversoBusqueda}
                onInputChange={(_, value) => setAutorizadorDiversoBusqueda(value)}
                onChange={(_, value) => setAutorizadorDiversoSeleccionado(value)}
                loading={cargandoAutorizadoresVenta}
                getOptionLabel={(option) => `${option.nombre} (${option.role})`}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                noOptionsText={
                  autorizadorDiversoBusqueda.trim().length < 2 ? (
                    'Escribe al menos 2 letras para buscar autorizador'
                  ) : (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, justifyContent: 'center' }}>
                      <SearchOffIcon sx={{ fontSize: 18, opacity: 0.35 }} />
                      <Typography variant="body2">No se encontraron autorizadores</Typography>
                    </Box>
                  )
                }
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Autorizador"
                    placeholder="Busca por nombre o correo"
                    autoFocus
                    helperText="Selecciona un ADMIN o SUPERADMIN activo de la sucursal."
                  />
                )}
              />
              <PasswordField
                label="Contraseña o PIN"
                value={autorizadorDiversoClave}
                onChange={(event) => {
                  setAutorizadorDiversoClave(event.target.value);
                  if (autorizacionError) setAutorizacionError('');
                }}
                error={Boolean(autorizacionError)}
              />
            </>
          )}
          <TextField
            label="Motivo de autorización"
            value={motivoAutorizacionDiverso}
            onChange={(event) => {
              setMotivoAutorizacionDiverso(event.target.value);
              if (autorizacionError) setAutorizacionError('');
            }}
            autoFocus={!requiereAutorizadorExterno}
            helperText="Mínimo 5 caracteres. Ej. Descuento autorizado por volumen o cliente frecuente."
            multiline
            minRows={2}
          />
          {autorizacionError && <Alert severity="error">{autorizacionError}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setAutorizacionError('');
              setOpenAutorizacionDiverso(false);
            }}
            disabled={loading}
            color="inherit"
          >
            Cancelar
          </Button>
          <AsyncButton
            variant="contained"
            onClick={() => {
              void confirmarCobro(true);
            }}
            loading={loading}
            loadingText="Autorizando..."
            disabled={!autorizacionDiversoCompleta}
          >
            Autorizar y cobrar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog
        open={openCotizacion}
        onClose={guardandoCotizacion ? undefined : cerrarCotizacion}
        maxWidth="md"
        fullWidth
        slotProps={{ transition: { onEnter: () => setCotizacionDialogoVisible(true), onExited: () => setCotizacionDialogoVisible(false) } }}
      >
        <DialogTitle>Guardar cotización</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <DialogContentText>
            Puedes cotizar para cliente registrado o dejar una referencia rápida de mostrador.
          </DialogContentText>
          <Autocomplete
            options={clientesCotizacion}
            value={clienteCotizacionSeleccionado}
            inputValue={clienteCotizacionBusqueda}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') return;
              setClienteCotizacionBusqueda(value);
              if (!value.trim()) {
                setClienteCotizacionSeleccionado(null);
                setClientesCotizacion([]);
              }
            }}
            onChange={(_, newValue) => {
              setClienteCotizacionSeleccionado(newValue);
              setClienteCotizacionBusqueda(newValue ? newValue.nombre : '');
            }}
            getOptionLabel={(option) => {
              if (typeof option === 'string') return option;
              return option.tipoCliente && option.tipoCliente !== 'CONSUMIDOR' ? option.nombre + ' · ' + option.tipoCliente : option.nombre;
            }}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options, state) => {
              const query = state.inputValue.trim().toLowerCase();
              if (query.length < 2) return [];
              return options.filter((cliente) => {
                const nombre = cliente.nombre.toLowerCase();
                const tipo = (cliente.tipoCliente || '').toLowerCase();
                const id = cliente.id.toLowerCase();
                return nombre.includes(query) || tipo.includes(query) || id.includes(query);
              });
            }}
            loading={resolviendoClientesCotizacion}
            noOptionsText="Escribe al menos 2 letras para buscar clientes"
            renderInput={(params) => (
              <TextField
                {...params}
                label="Cliente registrado (opcional)"
                helperText="Si no eliges cliente, se guardará como público general."
              />
            )}
          />
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <TextField
              label="Nombre de referencia"
              value={cotizacionNombreReferencia}
              onChange={(event) => setCotizacionNombreReferencia(event.target.value)}
              inputRef={cotizacionNombreInputRef}
              placeholder="Ej: Albañil de la obra"
            />
            <TextField
              label="Teléfono de referencia"
              value={cotizacionTelefonoReferencia}
              onChange={(event) => setCotizacionTelefonoReferencia(event.target.value)}
              placeholder="Opcional"
            />
          </Box>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 180px' } }}>
            <TextField
              select
              label="Precio por defecto (prod. nuevos)"
              value={cotizacionTipoPrecio}
              onChange={(event) => setCotizacionTipoPrecio(event.target.value as CotizacionTipoPrecio)}
            >
              {COTIZACION_TIPO_PRECIO_OPTIONS.map((option) => (
                <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>
              ))}
            </TextField>
            <TextField
              label="Vigencia (días)"
              type="number"
              value={cotizacionVigencia}
              onChange={(event) => setCotizacionVigencia(event.target.value)}
              slotProps={{ htmlInput: { min: 1, step: 1, inputMode: 'numeric' } }}
            />
          </Box>
          <TextField
            label="Observaciones"
            value={cotizacionObservaciones}
            onChange={(event) => setCotizacionObservaciones(event.target.value)}
            multiline
            minRows={2}
            placeholder="Notas comerciales, tiempos de entrega, comentarios, etc."
          />
          <Paper
            elevation={0}
            sx={{
              p: 1.5,
              borderRadius: 1.5,
              border: '1px solid',
              borderColor: 'divider',
            }}
          >
            <Stack direction="row" spacing={1} sx={{ mb: 1.5, flexWrap: 'wrap' }}>
              <Chip label={`${cotizacionDetallesPreview.length} producto(s)`} size="small" />
              <Chip label={formatTipoPrecioLabel(cotizacionTipoPrecio)} size="small" color="primary" variant="outlined" />
            </Stack>
            <Stack divider={<Divider flexItem />} spacing={1}>
              {cotizacionDetallesPreview.map((item) => (
                <Box key={`${item.productoId}-${item.tipoPrecio}`} sx={{ display: 'flex', flexDirection: 'column', gap: 0.35 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'center' }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                        {item.descripcion}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {(item.marca || 'Sin marca') + ' · ' + formatTipoPrecioLabel(item.tipoPrecio)}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ fontWeight: 800 }}>
                      {formatMoney(item.importe)}
                    </Typography>
                  </Box>
                  <Typography variant="caption" color="text.secondary">
                    {formatCantidadCompacta(item.cantidad)} {item.unidad} x {formatMoney(item.precioUnitario)}
                  </Typography>
                </Box>
              ))}
            </Stack>
          </Paper>
          <Paper
            elevation={0}
            sx={{
              p: 1.5,
              borderRadius: 1.5,
              border: '1px solid',
              borderColor: ahorroCotizacionTotal > 0 ? 'success.main' : 'divider',
              bgcolor: ahorroCotizacionTotal > 0
                ? (theme) => theme.palette.mode === 'dark' ? 'rgba(46, 125, 50, 0.12)' : 'rgba(46, 125, 50, 0.08)'
                : 'background.paper',
            }}
          >
            {ahorroCotizacionTotal > 0 && (
              <Stack spacing={0.75} sx={{ mb: 1 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                  <Typography variant="body2" color="text.secondary">Subtotal sin descuento</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, textDecoration: 'line-through', color: 'text.secondary' }}>
                    {formatMoney(subtotalCotizacionSinDescuento)}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                  <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 700 }}>Descuento estimado</Typography>
                  <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 800 }}>
                    -{formatMoney(ahorroCotizacionTotal)}
                  </Typography>
                </Box>
              </Stack>
            )}
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'center' }}>
              <Typography variant="body1" sx={{ fontWeight: 700 }}>Total cotización</Typography>
              <Typography variant="h5" sx={{ fontWeight: 800, color: 'primary.main' }}>
                {formatMoney(totalCotizacion)}
              </Typography>
            </Box>
          </Paper>
        </DialogContent>
        <DialogActions>
          <Button onClick={cerrarCotizacion} disabled={guardandoCotizacion} color="inherit">Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={() => void guardarCotizacionVenta()}
            disabled={cotizacionDisabled}
            loading={guardandoCotizacion}
            loadingText="Guardando cotización..."
          >
            Guardar cotización
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog
        open={openApartar}
        onClose={guardandoApartado ? undefined : () => setOpenApartar(false)}
        maxWidth="md"
        fullWidth
        slotProps={{ transition: { onEnter: () => setApartarDialogoVisible(true), onExited: () => setApartarDialogoVisible(false) } }}
      >
        <DialogTitle>Crear apartado</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Autocomplete
              options={apartarClientes}
              value={apartarClienteSeleccionado}
              inputValue={apartarClienteBusqueda}
              onInputChange={(_, value, reason) => {
                if (reason === 'reset') return;
                setApartarClienteBusqueda(value);
                if (!value.trim()) {
                  setApartarClienteSeleccionado(null);
                  setApartarClienteId('');
                  setApartarClienteNombre('');
                }
              }}
              onChange={(_, newValue) => {
                setApartarClienteSeleccionado(newValue);
                setApartarClienteId(newValue?.id ?? '');
                setApartarClienteNombre(newValue?.nombre ?? '');
                setApartarTelefonoReferencia(newValue?.telefono ?? '');
                setApartarClienteBusqueda(newValue ? newValue.nombre : '');
                setApartarTipoPrecio(normalizeTipoPrecio(newValue?.tipoCliente));
              }}
              getOptionLabel={(option) => (
                option.tipoCliente && option.tipoCliente !== 'CONSUMIDOR'
                  ? `${option.nombre} · ${option.tipoCliente}`
                  : option.nombre
              )}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options, state) => {
                const query = state.inputValue.trim().toLowerCase();
                if (query.length < 2) return [];
                return options.filter((cliente) => {
                  const nombre = cliente.nombre.toLowerCase();
                  const tipo = (cliente.tipoCliente || '').toLowerCase();
                  const id = cliente.id.toLowerCase();
                  return nombre.includes(query) || tipo.includes(query) || id.includes(query);
                });
              }}
              loading={apartarResolviendoClientes}
              noOptionsText="Escribe al menos 2 letras para buscar cliente"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Cliente registrado"
                  placeholder="Buscar cliente registrado..."
                  helperText="Elige un cliente del catálogo o captura nombre y teléfono abajo. No se permite Público general."
                />
              )}
              fullWidth
            />
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField
                label={apartarClienteId ? 'Nombre de referencia (opcional)' : 'Nombre del cliente *'}
                value={apartarNombreReferencia}
                onChange={(event) => setApartarNombreReferencia(event.target.value)}
                inputRef={apartadoNombreInputRef}
                placeholder="Ej: Juan Pérez"
                error={!apartarClienteId && esPublicoGeneralNombre(apartarNombreReferencia)}
                helperText={!apartarClienteId && esPublicoGeneralNombre(apartarNombreReferencia) ? 'Obligatorio si no seleccionas cliente del catálogo.' : undefined}
              />
              <TextField
                label={apartarClienteId ? 'Teléfono de referencia (opcional)' : 'Teléfono del cliente *'}
                value={apartarTelefonoReferencia}
                onChange={(event) => setApartarTelefonoReferencia(event.target.value)}
                placeholder="Ej: 9511234567"
                error={!apartarClienteId && !apartarTelefonoReferencia.trim()}
                helperText={!apartarClienteId && !apartarTelefonoReferencia.trim() ? 'Obligatorio si no seleccionas cliente del catálogo.' : undefined}
              />
            </Box>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 180px' } }}>
              <TextField
                select
                label="Precio por defecto (prod. nuevos)"
                value={apartarTipoPrecio}
                onChange={(event) => setApartarTipoPrecio(event.target.value as CotizacionTipoPrecio)}
              >
                {COTIZACION_TIPO_PRECIO_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>
                ))}
              </TextField>
              <TextField
                label="Vencimiento *"
                type="date"
                value={apartarVencimiento}
                onChange={(e) => setApartarVencimiento(e.target.value)}
                error={!apartadoVencimientoValido}
                helperText={!apartadoVencimientoValido ? 'Obligatorio y no puede ser pasado.' : undefined}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: hoyLocalApartado } }}
              />
            </Box>
            <TextField
              label="Anticipo"
              type="number"
              value={apartarAnticipo}
              onChange={(e) => setApartarAnticipo(e.target.value)}
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
              helperText={`Total del apartado: ${formatMoney(totalApartadoPreview)}`}
              fullWidth
            />
            <TextField
              label="Observaciones"
              value={apartarObservaciones}
              onChange={(event) => setApartarObservaciones(event.target.value)}
              multiline
              minRows={2}
              placeholder="Notas internas, condiciones, comentarios, etc."
            />
            <Paper
              elevation={0}
              sx={{
                p: 1.5,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: ahorroApartadoTotal > 0 ? 'success.main' : 'divider',
              }}
            >
              <Stack direction="row" spacing={1} sx={{ mb: 1.25, flexWrap: 'wrap' }}>
                <Chip label={`${apartadoDetallesPreview.length} producto(s)`} size="small" />
                <Chip label={formatTipoPrecioLabel(apartarTipoPrecio)} size="small" color="primary" variant="outlined" />
                <Chip label={`Cliente: ${apartarClienteSeleccionado?.nombre || 'Público general'}`} size="small" variant="outlined" />
              </Stack>
              <Stack divider={<Divider flexItem />} spacing={1}>
                {apartadoDetallesPreview.map((item) => (
                  <Box key={`${item.productoId}-${item.tipoPrecio}`} sx={{ display: 'flex', flexDirection: 'column', gap: 0.35 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'center' }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                          {item.descripcion}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {(item.marca || 'Sin marca') + ' · ' + formatTipoPrecioLabel(item.tipoPrecio)}
                        </Typography>
                      </Box>
                      <Typography variant="body2" sx={{ fontWeight: 800 }}>
                        {formatMoney(item.importe)}
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      {formatCantidadCompacta(item.cantidad)} {item.unidad} x {formatMoney(item.precioUnitario)}
                    </Typography>
                  </Box>
                ))}
              </Stack>
              <Box sx={{ mt: 1.5, pt: 1.25, borderTop: '1px dashed', borderColor: 'divider' }}>
                {ahorroApartadoTotal > 0 && (
                  <Stack spacing={0.75} sx={{ mb: 1 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                      <Typography variant="body2" color="text.secondary">Subtotal sin descuento</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 700, textDecoration: 'line-through', color: 'text.secondary' }}>
                        {formatMoney(subtotalApartadoSinDescuento)}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                      <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 700 }}>Descuento estimado</Typography>
                      <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 800 }}>
                        -{formatMoney(ahorroApartadoTotal)}
                      </Typography>
                    </Box>
                  </Stack>
                )}
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                  <Typography variant="body1" sx={{ fontWeight: 700 }}>Total apartado</Typography>
                  <Typography variant="h5" sx={{ fontWeight: 800, color: 'primary.main' }}>
                    {formatMoney(totalApartadoPreview)}
                  </Typography>
                </Box>
              </Box>
            </Paper>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenApartar(false)} disabled={guardandoApartado} color="inherit">Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={() => void handleGuardarApartado()}
            disabled={apartadoDisabled}
            loading={guardandoApartado}
            loadingText="Guardando apartado..."
          >
            Guardar apartado
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog
        open={openConsultaPrecio}
        onClose={() => {
          setOpenConsultaPrecio(false);
          setConsultaPrecioBusqueda('');
          setConsultaPrecioOpciones([]);
          setConsultaPrecioProducto(null);
        }}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>Consultar precio</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
          <Autocomplete
            options={consultaPrecioOpciones}
            value={consultaPrecioProducto}
            inputValue={consultaPrecioBusqueda}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') return;
              setConsultaPrecioBusqueda(value);
              if (!value.trim()) {
                setConsultaPrecioOpciones([]);
                setConsultaPrecioProducto(null);
              }
            }}
            onChange={(_, value) => setConsultaPrecioProducto(value)}
            getOptionLabel={(option) => option.descripcion}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options) => options}
            loading={consultaPrecioLoading}
            slotProps={{ listbox: { style: { maxHeight: 360 } } }}
            noOptionsText={
              consultaPrecioBusqueda.trim().length < 2 ? (
                'Escribe al menos 2 letras para buscar'
              ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, py: 1 }}>
                  <SearchOffIcon sx={{ fontSize: 24, opacity: 0.35 }} />
                  <Typography variant="body2">No se encontraron productos</Typography>
                </Box>
              )
            }
            renderOption={(props, option) => {
              const { key, ...boxProps } = props;
              return (
                <Box component="li" key={key} {...boxProps} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <AvatarProductoTruper
                    codigo={option.codigoProveedor || option.id}
                    descripcion={option.descripcion}
                    sx={{ width: 42, height: 42 }}
                    hoverZoom
                  />
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 2, alignItems: 'center' }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {option.descripcion}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {[option.marca || 'Sin marca', option.codigoProveedor || option.claveProducto || option.id]
                          .filter(Boolean)
                          .join(' · ')}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ fontWeight: 800 }}>
                      {formatMoney(option.precioVenta || option.precioOriginal || 0)}
                    </Typography>
                  </Box>
                </Box>
              );
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Buscar en catálogo"
                placeholder="Descripción, código, marca o clave"
                inputRef={consultaPrecioInputRef}
                autoFocus
                helperText="Consulta productos del catálogo general aunque no existan en inventario local."
              />
            )}
          />

          {consultaPrecioProducto ? (
            <Paper
              elevation={0}
              sx={{
                p: 2,
                borderRadius: 2,
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: (theme) => alpha(theme.palette.background.default, theme.palette.mode === 'dark' ? 0.24 : 0.55),
              }}
            >
              <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <AvatarProductoTruper
                  codigo={consultaPrecioProducto.codigoProveedor || consultaPrecioProducto.id}
                  descripcion={consultaPrecioProducto.descripcion}
                  sx={{ width: 72, height: 72 }}
                  hoverZoom
                />
                <Box sx={{ flex: 1, minWidth: 240, display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <Box>
                    <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
                      {consultaPrecioProducto.descripcion}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {[consultaPrecioProducto.marca || 'Sin marca', consultaPrecioProducto.codigoProveedor || consultaPrecioProducto.claveProducto || consultaPrecioProducto.id]
                        .filter(Boolean)
                        .join(' · ')}
                    </Typography>
                  </Box>

                  <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Chip
                      size="small"
                      color={Number(consultaPrecioProducto.stock || 0) > 0 ? 'success' : 'warning'}
                      variant="outlined"
                      label={
                        Number(consultaPrecioProducto.stock || 0) > 0
                          ? `Stock local: ${formatCantidadCompacta(Number(consultaPrecioProducto.stock || 0))} ${cleanUnitLabel(consultaPrecioProducto.unidad || '')}`.trim()
                          : 'Sin existencia local / sobre pedido'
                      }
                      sx={{ fontWeight: 700 }}
                    />
                    {(consultaPrecioProducto.promocionesActivas ?? []).slice(0, 3).map((promo) => (
                      <Chip
                        key={`${consultaPrecioProducto.id}-${promo}`}
                        size="small"
                        color="success"
                        label={promo}
                        sx={{ fontWeight: 700 }}
                      />
                    ))}
                    {Number(consultaPrecioProducto.mayoreoApartir || 0) > 0 ? (
                      <Chip
                        size="small"
                        variant="outlined"
                        label={`Medio mayoreo desde ${formatCantidadCompacta(Number(consultaPrecioProducto.mayoreoApartir || 0))}`}
                        sx={{ fontWeight: 700 }}
                      />
                    ) : null}
                  </Stack>
                </Box>
              </Box>

              <Divider sx={{ my: 2 }} />

              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' },
                  gap: 1.25,
                }}
              >
                {[
                  { label: 'Público general', value: consultaPrecioProducto.precioOriginal ?? consultaPrecioProducto.precioVenta ?? 0, emphasize: true },
                  { label: 'Medio mayoreo', value: consultaPrecioProducto.precioMedioMayoreoConIva ?? 0 },
                  { label: 'Mayoreo', value: consultaPrecioProducto.precioMayoreoConIva ?? 0 },
                  { label: 'Distribuidor', value: consultaPrecioProducto.precioDistribuidorConIva ?? 0 },
                ].map((precio) => (
                  <Box
                    key={precio.label}
                    sx={{
                      p: 1.25,
                      borderRadius: 1.5,
                      border: '1px solid',
                      borderColor: 'divider',
                      bgcolor: 'background.paper',
                    }}
                  >
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                      {precio.label}
                    </Typography>
                    <Typography variant="body1" sx={{ fontWeight: precio.emphasize ? 800 : 700, color: precio.emphasize ? 'primary.main' : 'text.primary' }}>
                      {precio.value > 0 ? formatMoney(precio.value) : '-'}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Paper>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setOpenConsultaPrecio(false);
              setConsultaPrecioBusqueda('');
              setConsultaPrecioOpciones([]);
              setConsultaPrecioProducto(null);
            }}
            color="inherit"
          >
            Cerrar
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              if (!consultaPrecioProducto) return;
              addProductoFromSearch(consultaPrecioProducto);
              setOpenConsultaPrecio(false);
              setConsultaPrecioBusqueda('');
              setConsultaPrecioOpciones([]);
              setConsultaPrecioProducto(null);
            }}
            disabled={consultaPrecioAddDisabled}
          >
            Agregar al carrito
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(productoInfo)} onClose={() => setProductoInfo(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Detalle del producto</DialogTitle>
        <DialogContent>
          {loadingInfo ? (
            <Typography color="text.secondary">Cargando...</Typography>
          ) : !productoInfo ? null : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', alignItems: 'baseline' }}>
                <Typography variant="caption" color="text.secondary">Código:</Typography>
                <Typography variant="body2">{productoInfo.codigoProveedor || productoInfo.claveProducto || '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Descripción:</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{productoInfo.descripcion}</Typography>
                <Typography variant="caption" color="text.secondary">Marca:</Typography>
                <Typography variant="body2">{productoInfo.marca || '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Categoría:</Typography>
                <Typography variant="body2">{productoInfo.categoria || '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Unidad:</Typography>
                <Typography variant="body2">{productoInfo.unidad || '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Stock:</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{productoInfo.stock ?? '-'}</Typography>
              </Box>

              <Divider />
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>Precios</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', alignItems: 'baseline' }}>
                <Typography variant="caption" color="text.secondary">Público general:</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatMoney(productoInfo.precioOriginal ?? productoInfo.precioVenta ?? 0)}</Typography>
                <Typography variant="caption" color="text.secondary">Medio mayoreo:</Typography>
                <Typography variant="body2">{productoInfo.precioMedioMayoreoConIva ? formatMoney(productoInfo.precioMedioMayoreoConIva) : '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Mayoreo:</Typography>
                <Typography variant="body2">{productoInfo.precioMayoreoConIva ? formatMoney(productoInfo.precioMayoreoConIva) : '-'}</Typography>
                <Typography variant="caption" color="text.secondary">Distribuidor:</Typography>
                <Typography variant="body2">{productoInfo.precioDistribuidorConIva ? formatMoney(productoInfo.precioDistribuidorConIva) : '-'}</Typography>
                {productoInfo.nombrePromo ? <Typography variant="caption" color="text.secondary">Precio vigente:</Typography> : null}
                {productoInfo.nombrePromo ? (
                  <Typography variant="body2" sx={{ fontWeight: 800, color: 'success.main' }}>
                    {formatMoney(productoInfo.precioVenta ?? 0)}
                  </Typography>
                ) : null}
              </Box>

              {(productoInfo.pesoKg || productoInfo.volumenCm3 || productoInfo.esAltaRotacion) && (
                <>
                  <Divider />
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>Ficha técnica</Typography>
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', alignItems: 'baseline' }}>
                    {productoInfo.pesoKg ? <Typography variant="caption" color="text.secondary">Peso:</Typography> : null}
                    {productoInfo.pesoKg ? <Typography variant="body2">{productoInfo.pesoKg.toFixed(3)} kg</Typography> : null}
                    {productoInfo.volumenCm3 ? <Typography variant="caption" color="text.secondary">Volumen:</Typography> : null}
                    {productoInfo.volumenCm3 ? <Typography variant="body2">{productoInfo.volumenCm3.toFixed(2)} cm³</Typography> : null}
                    {productoInfo.esAltaRotacion ? <Typography variant="caption" color="text.secondary">Alta rotación:</Typography> : null}
                    {productoInfo.esAltaRotacion ? <Chip size="small" label="Sí" color="warning" variant="outlined" sx={{ height: 20 }} /> : null}
                  </Box>
                </>
              )}

              {(productoInfo.mayoreoApartir || productoInfo.aGranel || productoInfo.requiereTrazabilidad) && (
                <>
                  <Divider />
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>Comercial</Typography>
                  <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', alignItems: 'baseline' }}>
                    {productoInfo.mayoreoApartir ? <Typography variant="caption" color="text.secondary">Mayoreo desde:</Typography> : null}
                    {productoInfo.mayoreoApartir ? <Typography variant="body2">{productoInfo.mayoreoApartir} pzas</Typography> : null}
                    <Typography variant="caption" color="text.secondary">Granel:</Typography>
                    <Typography variant="body2">{productoInfo.aGranel ? 'Sí' : 'No'}</Typography>
                  </Box>
                </>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setProductoInfo(null)} color="inherit">Cerrar</Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={openCobrar}
        onClose={loading ? undefined : () => { setOpenCobrar(false); setPreciosCambiadosCount(0); }}
        maxWidth="sm"
        fullWidth
        slotProps={{ paper: { sx: { maxWidth: 520 } } }}
      >
        <DialogTitle sx={{ py: isCompactDesktop ? 1.25 : 2, pb: isCompactDesktop ? 0.5 : 1 }}>Cobrar venta</DialogTitle>
        <DialogContent sx={{ gap: isCompactDesktop ? 1 : 1.75, py: isCompactDesktop ? 0.75 : undefined, overflowX: 'hidden' }}>
          {preciosCambiadosCount > 0 && (
            <Box
              sx={(theme) => ({
                px: 1.75,
                py: isCompactDesktop ? 0.75 : 1,
                borderRadius: '14px',
                border: '1px solid',
                borderColor: alpha(theme.palette.warning.main, 0.35),
                bgcolor: alpha(theme.palette.warning.main, theme.palette.mode === 'dark' ? 0.18 : 0.1),
                color: theme.palette.mode === 'dark' ? theme.palette.warning.main : theme.palette.warning.dark,
                fontSize: '0.84rem',
                fontWeight: 600,
              })}
            >
              {`El precio de ${preciosCambiadosCount} ${preciosCambiadosCount === 1 ? 'producto cambió desde que se agregó' : 'productos cambió desde que se agregaron'}`}
            </Box>
          )}
          {(() => {
            const { subtotal, iva } = splitIvaIncluded(total, ventaConfig.ivaPorcentaje);
            return (
              <Box
                sx={(theme) => ({
                  p: isCompactDesktop ? 1.15 : 1.75,
                  borderRadius: '18px',
                  border: '1px solid',
                  borderColor: 'divider',
                  bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.08 : 0.04),
                  textAlign: 'center',
                })}
              >
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}
                >
                  Total a cobrar
                </Typography>
                <Typography
                  variant={isCompactDesktop ? 'h4' : 'h3'}
                  sx={{ fontWeight: 700, color: 'primary.main', lineHeight: 1.15, fontVariantNumeric: 'tabular-nums', my: 0.25 }}
                >
                  {formatMoney(total)}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {`Subtotal (sin IVA) ${formatMoney(subtotal)} + IVA (${ventaConfig.ivaPorcentaje}%) ${formatMoney(iva)} = ${formatMoney(total)}`}
                </Typography>
              </Box>
            );
          })()}

          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            Forma de pago
          </Typography>
          <Box
            sx={{
              display: 'grid',
              gap: 0.75,
              gridTemplateColumns: canUseCredito ? 'repeat(4, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))',
            }}
          >
            {(
              [
                { value: 'EFECTIVO' as const, label: 'Efectivo', icon: <MoneyIcon fontSize="small" /> },
                { value: 'TARJETA' as const, label: 'Tarjeta', icon: <CreditCardIcon fontSize="small" /> },
                { value: 'TRANSFERENCIA' as const, label: 'Transf.', icon: <AccountBalanceIcon fontSize="small" /> },
                ...(canUseCredito ? [{ value: 'CREDITO' as const, label: 'Crédito', icon: <PaymentsIcon fontSize="small" /> }] : []),
              ]
            ).map((opt) => {
              const active = metodoPago === opt.value;
              return (
                <Button
                  key={opt.value}
                  size="small"
                  variant="outlined"
                  onClick={() => {
                    setMetodoPago(opt.value);
                    if (opt.value !== 'EFECTIVO') setVueltoExacto(false);
                  }}
                  startIcon={opt.icon}
                  sx={(theme) => ({
                    borderRadius: 999,
                    minHeight: isCompactDesktop ? 34 : 38,
                    px: 1.25,
                    fontWeight: 600,
                    borderColor: active ? 'primary.main' : 'divider',
                    color: active ? 'primary.main' : 'text.primary',
                    bgcolor: active
                      ? alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.2 : 0.12)
                      : 'transparent',
                    '&:hover': {
                      borderColor: 'primary.main',
                      bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.24 : 0.16),
                    },
                  })}
                >
                  {opt.label}
                </Button>
              );
            })}
          </Box>

          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>Cliente</Typography>
          <Autocomplete
            options={clientes}
            value={selectedCliente}
            inputValue={clienteBusqueda}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') return;
              setClienteBusqueda(value);
              if (!value.trim()) {
                setClienteId('');
                setClienteSeleccionado(null);
                setClientes([]);
              }
            }}
            onChange={(_, newValue) => {
              setClienteSeleccionado(newValue);
              setClienteId(newValue?.id ?? '');
              setClienteBusqueda(newValue ? newValue.nombre : '');
              setClienteRapidoActivo(false);
              setClienteRapidoNombres('');
              setClienteRapidoApellidoPaterno('');
              setClienteRapidoApellidoMaterno('');
            }}
            getOptionLabel={(option) => {
              if (typeof option === 'string') return option;
              return option.tipoCliente && option.tipoCliente !== 'CONSUMIDOR' ? option.nombre + ' · ' + option.tipoCliente : option.nombre;
            }}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options, state) => {
              const query = state.inputValue.trim().toLowerCase();
              if (query.length < 2) return [];
              return options.filter((cliente) => {
                const nombre = cliente.nombre.toLowerCase();
                const tipo = (cliente.tipoCliente || '').toLowerCase();
                const id = cliente.id.toLowerCase();
                return nombre.includes(query) || tipo.includes(query) || id.includes(query);
              });
            }}
            loading={resolviendoBusqueda}
            noOptionsText="Escribe al menos 2 letras para buscar clientes"
            renderOption={(props, option) => {
              const { key, ...liProps } = props;
              const disponible = fromCents(toCents(option.limiteCredito) - toCents(option.saldoDeudor));
              const sinCredito = option.limiteCredito <= 0 || disponible <= 0;
              return (
                <li key={key} {...liProps}>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, width: '100%' }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {option.nombre}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {option.tipoCliente && option.tipoCliente !== 'CONSUMIDOR' ? etiquetaNivelPrecio(option.tipoCliente) + ' · ' : ''}
                      {sinCredito ? 'Sin crédito' : 'Disponible: ' + formatMoney(Math.max(disponible, 0))}
                    </Typography>
                  </Box>
                </li>
              );
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                size="small"
                label="Cliente / precio de venta"
                error={metodoPago === 'CREDITO' && creditoInsuficiente}
                helperText={
                  metodoPago === 'CREDITO'
                    ? selectedCliente
                      ? creditoInsuficiente
                        ? 'Crédito insuficiente: ' + formatMoney(Math.max(creditoDisponible, 0))
                        : 'Disponible: ' + formatMoney(Math.max(creditoDisponible, 0))
                      : 'Selecciona un cliente con crédito.'
                    : selectedCliente
                      ? 'Precio: ' + formatTipoPrecioLabel(selectedCliente.tipoCliente)
                      : 'Precio público por defecto.'
                }
              />
            )}
            sx={{ width: '100%' }}
          />

          {!clienteSeleccionado && (
            <>
              <FormControlLabel
                control={
                  <Checkbox
                    size={isCompactDesktop ? 'small' : 'medium'}
                    checked={clienteRapidoActivo}
                    onChange={(e) => setClienteRapidoActivo(e.target.checked)}
                  />
                }
                label="Cliente rápido (opcional)"
                sx={{ mx: 0, width: '100%' }}
              />
              {clienteRapidoActivo && (
                <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                  <TextField
                    size="small"
                    label="Nombre(s)"
                    value={clienteRapidoNombres}
                    onChange={(e) => setClienteRapidoNombres(e.target.value)}
                  />
                  <TextField
                    size="small"
                    label="Apellido paterno"
                    value={clienteRapidoApellidoPaterno}
                    onChange={(e) => setClienteRapidoApellidoPaterno(e.target.value)}
                  />
                  <TextField
                    size="small"
                    label="Apellido materno (opcional)"
                    value={clienteRapidoApellidoMaterno}
                    onChange={(e) => setClienteRapidoApellidoMaterno(e.target.value)}
                  />
                </Box>
              )}
            </>
          )}

          {ahorroTotal > 0 && (
            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'success.main', bgcolor: (theme) => theme.palette.mode === 'dark' ? 'rgba(46, 125, 50, 0.12)' : 'rgba(46, 125, 50, 0.08)' }}>
              <Stack spacing={0.75}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                  <Typography variant="body2" color="text.secondary">Subtotal sin descuento</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, textDecoration: 'line-through', color: 'text.secondary' }}>
                    {formatMoney(subtotalSinDescuento)}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                  <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 700 }}>Descuentos aplicados</Typography>
                  <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 800 }}>
                    -{formatMoney(ahorroTotal)}
                  </Typography>
                </Box>
              </Stack>
            </Paper>
          )}

          {metodoPago === 'EFECTIVO' && (
            <>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Cobro</Typography>
              <TextField
                size={isCompactDesktop ? 'small' : 'medium'}
                label="Efectivo recibido"
                type="number"
                value={vueltoExacto ? String(total) : efectivoRecibido}
                onChange={(e) => {
                  setEfectivoTocado(true);
                  setEfectivoRecibido(e.target.value);
                }}
                disabled={vueltoExacto}
                inputRef={efectivoInputRef}
                error={!vueltoExacto && (efectivoFormatoInvalido || ((efectivoTocado || intentoCobro) && cambio < 0))}
                helperText={
                  !vueltoExacto && efectivoFormatoInvalido
                    ? 'Usa máximo 2 decimales.'
                    : !vueltoExacto && (efectivoTocado || intentoCobro) && cambio < 0
                      ? 'Efectivo insuficiente.'
                      : undefined
                }
                slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
                sx={{
                  '& .MuiInputBase-input': {
                    textAlign: 'right',
                    fontSize: isCompactDesktop ? '1.1rem' : '1.25rem',
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    pr: 1.5,
                  },
                }}
              />
              <Box
                sx={(theme) => ({
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1.5,
                  px: 2,
                  py: isCompactDesktop ? 0.75 : 1.15,
                  borderRadius: '16px',
                  border: '1px solid',
                  borderColor: alpha(theme.palette.success.main, 0.3),
                  bgcolor: alpha(theme.palette.success.main, theme.palette.mode === 'dark' ? 0.16 : 0.1),
                })}
              >
                <Box>
                  <Typography
                    variant="caption"
                    sx={(theme) => ({
                      display: 'block',
                      fontWeight: 700,
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      color: theme.palette.mode === 'dark' ? theme.palette.success.main : theme.palette.success.dark,
                    })}
                  >
                    Cambio
                  </Typography>
                  <Typography
                    variant={isCompactDesktop ? 'h6' : 'h5'}
                    sx={(theme) => ({
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.1,
                      color: theme.palette.mode === 'dark' ? theme.palette.success.main : theme.palette.success.dark,
                    })}
                  >
                    {formatMoney(vueltoExacto ? 0 : Math.max(cambio, 0))}
                  </Typography>
                </Box>
                <FormControlLabel
                  control={
                    <Checkbox
                      size={isCompactDesktop ? 'small' : 'medium'}
                      checked={vueltoExacto}
                      onChange={(e) => {
                        setVueltoExacto(e.target.checked);
                        if (e.target.checked) setEfectivoRecibido(String(total));
                      }}
                    />
                  }
                  label="Cambio exacto"
                  sx={{ mx: 0, whiteSpace: 'nowrap' }}
                />
              </Box>
            </>
          )}
        </DialogContent>
        <DialogActions sx={isCompactDesktop ? { py: 1 } : undefined}>
          <Button onClick={() => setOpenCobrar(false)} disabled={loading} color="inherit">Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={() => void confirmarCobro()}
            disabled={cobroBloqueado}
            loading={loading}
            loadingText="Cobrando..."
          >
            <ButtonContentWithShortcut shortcut="F10">Confirmar cobro</ButtonContentWithShortcut>
          </AsyncButton>
        </DialogActions>
      </Dialog>


      {productoAgotado && (
        <StockAgotadoModal
          open={openStockAgotado}
          onClose={() => setOpenStockAgotado(false)}
          productoDescripcion={productoAgotado.descripcion}
          productoCodigo={productoAgotado.codigoProveedor}
          productoId={productoAgotado.id}
          sucursalId={sucursalId}
          alternativas={alternativas}
          onAgregar={handleAgregarAlternativa}
          onRegistrarStock={handleRegistrarStockAgotado}
        />
      )}

      <RegistrarProductoRapidoDialog
        open={openRegistroRapido}
        onClose={() => setOpenRegistroRapido(false)}
        onProductoCreado={handleProductoCreado}
        sucursalId={sucursalId}
        scannedCode={scannedCodeRegistro}
        productoGlobal={productoGlobalRegistro}
      />

    </Box>
  );
}






