import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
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
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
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
  InfoOutlined as InfoOutlinedIcon,
  Money as MoneyIcon,
  PauseCircleOutlined as PauseCircleOutlineIcon,
  Payments as PaymentsIcon,
  ReceiptLong as ReceiptLongIcon,
  Search as SearchIcon,
  Undo as UndoIcon,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { Cliente, ProductoInventario, RegistrarVentaPayload } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { PresentacionSelector, calcularCantidadBase, type Presentacion } from '../../shared/components/PresentacionSelector';
import { StockAgotadoModal } from './StockAgotadoModal';
import { TablePager } from '../../shared/components/TablePager';
import { useBarcodeScanner } from '../../shared/hooks/useBarcodeScanner';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import type { Usuario as UsuarioSistema } from '../../usuarios/types';

import { findProductoBySearchText } from '../../inventario/utils/productSearch';
import { buildEscposLogoRaster } from '../utils/escposLogo';

interface VentaRow {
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
  promocionesAplicadas?: { id: string; nombre: string; tipoDescuento: string; valor: number }[];
  costoPromedio?: number;
  precioMostrador?: number;
  precioMedioMayoreoConIva?: number;
  precioMayoreoConIva?: number;
  precioDistribuidorConIva?: number;
  precioDistribuidor?: number;
  precioMayoreo?: number;
  precioMedioMayoreo?: number;
  precioMinimoVenta?: number;
  mayoreoApartir?: number;
  aGranel?: boolean;
  noEnCatalogo?: boolean;
  ventasNegativas?: boolean;
  tipoPrecioVendido?: string;
  origenPrecioBase?: 'MOSTRADOR' | 'CLIENTE' | 'CANTIDAD' | 'DIVERSO';
  cajaInner: number;
  cajaMaster: number;
  presentacion: Presentacion;
  unidadCompra?: string;
  unidadVenta?: string;
  factorConversion?: number;
  modoCaptura?: ModoCapturaDimensional;
}

type ModoCapturaDimensional = 'venta' | 'base';

interface TicketEnEspera {
  id: number;
  referencia: string;
  productos: VentaRow[];
  total: number;
}

interface CajaActualResumen {
  sesion: {
    id: string;
    estado: string;
  };
}

interface VentaConfigGeneral {
  mayoreoGlobal: number;
  articuloDiversoTopeLinea: number;
  articuloDiversoTopeVenta: number;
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
}

interface CotizacionPrecarga {
  id: string;
  clienteId: string;
  clienteNombre: string;
  sucursalId: string;
  detalles: CotizacionPrecargaDetalle[];
}

const toCents = (value: number) => Math.round((Number.isFinite(value) ? value : 0) * 100);
const fromCents = (value: number) => value / 100;
const formatMoney = (value: number) => `$${fromCents(toCents(value)).toFixed(2)}`;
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
const precioConPromosAplicadas = (
  precioBase: number,
  promociones?: Array<{ tipoDescuento: string; valor: number }>,
) => {
  if (!promociones?.length) return precioBase;
  return promociones.reduce(
    (actual, promo) => precioConPromo(actual, promo.tipoDescuento, promo.valor),
    precioBase,
  );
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

const formatTipoPrecioLabel = (tipo?: string | null) => {
  switch (normalizeTipoPrecio(tipo)) {
    case 'MEDIO_MAYOREO':
      return 'Medio mayoreo';
    case 'MAYOREO':
      return 'Mayoreo';
    case 'DISTRIBUIDOR':
      return 'Distribuidor';
    default:
      return 'Mostrador';
  }
};
const getBaseTipoPrecio = (tipo?: string | null): CotizacionTipoPrecio => {
  const base = (tipo?.trim().toUpperCase() || '').split('+')[0];
  return normalizeTipoPrecio(base);
};
const inferOrigenPrecioBase = (tipo?: string | null): VentaRow['origenPrecioBase'] => {
  const base = getBaseTipoPrecio(tipo);
  if ((tipo?.trim().toUpperCase() || '') === 'DIVERSO') return 'DIVERSO';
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
const getMotivosPrecio = (row: VentaRow) => {
  const chips: Array<{ label: string; color: 'success' | 'primary' }> = [];
  const tipoBase = getBaseTipoPrecio(row.tipoPrecioVendido);
  if (row.nombrePromo) {
    chips.push({ label: row.nombrePromo, color: 'success' });
  }
  const promosAdicionales = (row.promocionesActivas ?? [])
    .filter((nombre) => nombre && nombre !== row.nombrePromo);
  promosAdicionales.forEach((nombre) => {
    chips.push({ label: nombre, color: 'success' });
  });
  if (tipoBase !== 'MOSTRADOR') {
    const suffix = row.origenPrecioBase === 'CANTIDAD' && tipoBase === 'MAYOREO' ? ' por cantidad' : '';
    chips.push({
      label: `${formatTipoPrecioLabel(tipoBase)}${suffix}`,
      color: 'primary',
    });
  }
  return chips;
};
const aplicarPromoPreview = (
  row: VentaRow,
  precioBase: number,
  tipoBase: string,
  origenPrecioBase: VentaRow['origenPrecioBase'],
) => {
  const promocionesAplicadas =
    row.promocionesAplicadas?.length
      ? row.promocionesAplicadas
      : (row.promocionId && row.nombrePromo && row.promoTipoDescuento && typeof row.promoValor === 'number'
          ? [{ id: row.promocionId, nombre: row.nombrePromo, tipoDescuento: row.promoTipoDescuento, valor: row.promoValor }]
          : []);
  const precioPromo = precioConPromosAplicadas(precioBase, promocionesAplicadas);
  const costo = Number(row.costoPromedio || 0);
  const precioMinimo = Number(row.precioMinimoVenta || 0);
  const promoValida =
    promocionesAplicadas.length > 0
    && precioPromo < precioBase
    && precioPromo + 0.0001 >= costo
    && (precioMinimo <= 0 || precioPromo + 0.0001 >= precioMinimo);
  if (!promoValida) {
    return {
      precioVenta: precioBase,
      precioOriginal: tipoBase === 'MOSTRADOR' ? row.precioOriginal ?? null : row.precioMostrador ?? precioBase,
      tipoPrecioVendido: tipoBase,
      origenPrecioBase,
    };
  }
  return {
    precioVenta: precioPromo,
    precioOriginal: precioBase,
    tipoPrecioVendido: `${tipoBase}+PROMO`,
    origenPrecioBase,
  };
};
const resolvePrecioVentaRow = (row: VentaRow, cantidad: number, tipoCliente?: string | null, mayoreoGlobal = 0) => {
  const precioMostrador = row.precioMostrador ?? row.precioOriginal ?? Number(row.precioVenta || 0);
  const precioCliente = precioPorTipoCliente(row, tipoCliente);
  if (normalizeTipoCliente(tipoCliente) !== 'CONSUMIDOR' && precioCliente.tipo !== 'MOSTRADOR') {
    return aplicarPromoPreview(row, precioCliente.precio, precioCliente.tipo, 'CLIENTE');
  }
  const mayoreo = Number(row.mayoreoApartir || 0) || mayoreoGlobal;
  if (mayoreo > 0 && cantidad >= mayoreo) {
    const precioMedioMayoreo = Number(row.precioMedioMayoreoConIva || 0);
    if (precioMedioMayoreo > 0 && precioMedioMayoreo < precioMostrador) {
      return aplicarPromoPreview(row, precioMedioMayoreo, 'MEDIO_MAYOREO', 'CANTIDAD');
    }
  }
  return aplicarPromoPreview(row, precioMostrador, 'MOSTRADOR', 'MOSTRADOR');
};
const resolvePrecioCotizacionRow = (row: VentaRow, tipoPrecio: CotizacionTipoPrecio) => {
  const precioMostrador = row.precioMostrador ?? row.precioOriginal ?? Number(row.precioVenta || 0);
  let precioBase = precioMostrador;
  let tipoBase: CotizacionTipoPrecio = 'MOSTRADOR';

  switch (normalizeTipoPrecio(tipoPrecio)) {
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
      return aplicarPromoPreview(row, precioMostrador, 'MOSTRADOR', 'MOSTRADOR');
  }

  return aplicarPromoPreview(row, precioBase, tipoBase, 'CLIENTE');
};
const ventaRowFromProducto = (
  producto: ProductoInventario,
  cantidad: number,
  tipoCliente?: string | null,
  mayoreoGlobal = 0,
  overrides?: Partial<Pick<VentaRow, 'lineId' | 'presentacion' | 'modoCaptura'>>,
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
  };
   const resolved = resolvePrecioVentaRow(baseRow, cantidad, tipoCliente, mayoreoGlobal);
  return {
    ...baseRow,
    precioVenta: String(resolved.precioVenta),
    precioOriginal: resolved.precioOriginal,
    tipoPrecioVendido: resolved.tipoPrecioVendido,
    origenPrecioBase: resolved.origenPrecioBase,
  };
};
const normalizeQuantityInput = (value: string, allowDecimal: boolean) => {
  const normalized = value.replace(',', '.');
  if (allowDecimal || normalized.trim() === '') return normalized;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return normalized;
  return String(Math.max(0, Math.round(parsed)));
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

function ShortcutHint({ keys, label }: { keys: string; label: string }) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        color: 'text.secondary',
        fontSize: '0.78rem',
        whiteSpace: 'nowrap',
      }}
    >
      <Box
        component="kbd"
        sx={{
          px: 0.75,
          py: 0.2,
          borderRadius: 0.75,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: 'background.paper',
          color: 'text.primary',
          fontFamily: 'inherit',
          fontSize: '0.72rem',
          fontWeight: 700,
          lineHeight: 1.4,
        }}
      >
        {keys}
      </Box>
      {label}
    </Box>
  );
}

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

export function NuevaVenta() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { logo } = useConfig();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [carrito, setCarrito] = useState<VentaRow[]>([]);
  const [busqueda, setBusqueda] = useState('');
  const [opcionesBusqueda, setOpcionesBusqueda] = useState<ProductoInventario[]>([]);
  const [resolviendoBusqueda, setResolviendoBusqueda] = useState(false);
  const [metodoPago, setMetodoPago] = useState('EFECTIVO');
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteBusqueda, setClienteBusqueda] = useState('');
  const [clienteSeleccionado, setClienteSeleccionado] = useState<Cliente | null>(null);
  const [clienteId, setClienteId] = useState('');
  const [clienteRapidoNombre, setClienteRapidoNombre] = useState('');
  const [clienteRapidoTelefono, setClienteRapidoTelefono] = useState('');
  const [clienteRapidoDomicilio, setClienteRapidoDomicilio] = useState('');
  const [clientesCotizacion, setClientesCotizacion] = useState<Cliente[]>([]);
  const [clienteCotizacionBusqueda, setClienteCotizacionBusqueda] = useState('');
  const [clienteCotizacionSeleccionado, setClienteCotizacionSeleccionado] = useState<Cliente | null>(null);
  const [resolviendoClientesCotizacion, setResolviendoClientesCotizacion] = useState(false);
  const [openCotizacion, setOpenCotizacion] = useState(false);
  const [cotizacionTipoPrecio, setCotizacionTipoPrecio] = useState<CotizacionTipoPrecio>('MOSTRADOR');
  const [cotizacionVigencia, setCotizacionVigencia] = useState('15');
  const [cotizacionObservaciones, setCotizacionObservaciones] = useState('');
  const [cotizacionNombreReferencia, setCotizacionNombreReferencia] = useState('');
  const [cotizacionTelefonoReferencia, setCotizacionTelefonoReferencia] = useState('');
  const [guardandoCotizacion, setGuardandoCotizacion] = useState(false);
  const [openApartar, setOpenApartar] = useState(false);
  const [apartarClienteId, setApartarClienteId] = useState('');
  const [apartarClienteNombre, setApartarClienteNombre] = useState('');
  const [apartarAnticipo, setApartarAnticipo] = useState('');
  const [apartarVencimiento, setApartarVencimiento] = useState('');
  const [guardandoApartado, setGuardandoApartado] = useState(false);
  const [apartarClientes, setApartarClientes] = useState<Cliente[]>([]);
  const [apartarClienteBusqueda, setApartarClienteBusqueda] = useState('');
  const [apartarClienteSeleccionado, setApartarClienteSeleccionado] = useState<Cliente | null>(null);
  const [apartarResolviendoClientes, setApartarResolviendoClientes] = useState(false);
  const [openCobrar, setOpenCobrar] = useState(false);
  const [efectivoRecibido, setEfectivoRecibido] = useState('');
  const [vueltoExacto, setVueltoExacto] = useState(false);
  const [loading, setLoading] = useState(false);
  const [openConfirmarVenta, setOpenConfirmarVenta] = useState(false);
  const [recordarConfirmacionVenta, setRecordarConfirmacionVenta] = useState(false);
  const [ticketsEnEspera, setTicketsEnEspera] = useState<TicketEnEspera[]>([]);
  const [openEspera, setOpenEspera] = useState(false);
  const [referenciaEspera, setReferenciaEspera] = useState('');
  const [openRecuperar, setOpenRecuperar] = useState(false);
  const [cajaAbierta, setCajaAbierta] = useState(false);
  const [checkingCaja, setCheckingCaja] = useState(true);
  const [cajaCheckError, setCajaCheckError] = useState('');
  const [openVentaRapida, setOpenVentaRapida] = useState(false);
  const [ventaRapidaDescripcion, setVentaRapidaDescripcion] = useState('');
  const [ventaRapidaCantidad, setVentaRapidaCantidad] = useState('1');
  const [ventaRapidaPrecio, setVentaRapidaPrecio] = useState('');
  const [openAutorizacionDiverso, setOpenAutorizacionDiverso] = useState(false);
  const [autorizadoresVenta, setAutorizadoresVenta] = useState<UsuarioSistema[]>([]);
  const [cargandoAutorizadoresVenta, setCargandoAutorizadoresVenta] = useState(false);
  const [autorizadorDiversoBusqueda, setAutorizadorDiversoBusqueda] = useState('');
  const [autorizadorDiversoSeleccionado, setAutorizadorDiversoSeleccionado] = useState<UsuarioSistema | null>(null);
  const [autorizadorDiversoClave, setAutorizadorDiversoClave] = useState('');
  const [motivoAutorizacionDiverso, setMotivoAutorizacionDiverso] = useState('');
  const [productoGranel, setProductoGranel] = useState<ProductoInventario | null>(null);
  const [caducidadWarningProducto, setCaducidadWarningProducto] = useState<ProductoInventario | null>(null);
  const [cantidadGranel, setCantidadGranel] = useState('');
  const [importeGranel, setImporteGranel] = useState('');
  const [modoCapturaGranel, setModoCapturaGranel] = useState<ModoCapturaDimensional>('venta');
  const [mayoreoGlobal, setMayoreoGlobal] = useState(0);
  const [ventaConfig, setVentaConfig] = useState<VentaConfigGeneral>({
    mayoreoGlobal: 0,
    articuloDiversoTopeLinea: 0,
    articuloDiversoTopeVenta: 0,
  });
  const [openStockAgotado, setOpenStockAgotado] = useState(false);
  const [productoAgotado, setProductoAgotado] = useState<{ descripcion: string; codigoProveedor: string } | null>(null);
  const [alternativas, setAlternativas] = useState<{ id: string; descripcion: string; marca: string; stock: number; precioVenta: number; codigoProveedor: string; cajaInner?: number; cajaMaster?: number; unidad?: string }[]>([]);
  const [productoInfo, setProductoInfo] = useState<ProductoInventario | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const referenciaInputRef = useRef<HTMLInputElement>(null);
  const cotizacionNombreInputRef = useRef<HTMLInputElement>(null);
  const efectivoInputRef = useRef<HTMLInputElement>(null);
  const lastProductoAddedRef = useRef<{ id: string; at: number } | null>(null);
  const focusTimeoutRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const cajaRequestIdRef = useRef(0);
  const prepararCobroLockRef = useRef(false);
  const resolviendoBusquedaLockRef = useRef(false);
  const confirmarCobroLockRef = useRef(false);
  const shortcutHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  const cotizacionPrecargadaIdRef = useRef<string | null>(null);

  const sucursalId = user?.sucursalId ?? '';
  const canUseCredito = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  const canUseVentaRapida = Boolean(user?.id && sucursalId);
  const busquedaDebounced = useDebouncedValue(busqueda, 300);
  const location = useLocation();
  const theme = useTheme();
  const isSmallScreen = useMediaQuery(theme.breakpoints.down('md'));
  const compactFooterActions = useMediaQuery(theme.breakpoints.down('lg'));

  useEffect(() => {
    const state = location.state as { cotizacionPrecargada?: CotizacionPrecarga } | null;
    if (!state?.cotizacionPrecargada || !sucursalId || carrito.length > 0) return;
    const cotData = state.cotizacionPrecargada;
    cotizacionPrecargadaIdRef.current = cotData.id;
    if (cotData.sucursalId !== sucursalId) {
      showToast('La cotización pertenece a otra sucursal.', 'warning');
      window.history.replaceState(null, '');
      return;
    }
    const cargar = async () => {
      setLoading(true);
      if (!mountedRef.current) return;
      const rowsToLoad: VentaRow[] = [];
      for (const det of cotData.detalles) {
        try {
          const data = await invoke<ProductoInventario[]>('buscar_productos_por_sucursal', {
            sucursalId,
            query: det.productoCodigo || det.productoId,
          });
          const producto = data.find((p) => p.id === det.productoId) ?? data[0];
          if (!producto) {
            showToast(`Producto ${det.productoDescripcion || det.productoId} no encontrado en esta sucursal.`, 'warning');
            continue;
          }
          if (det.productoId === 'VENTA-DIVERSA') {
            rowsToLoad.push({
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
            });
          } else {
            const baseRow = ventaRowFromProducto(producto, det.cantidad, tipoClienteActivo, mayoreoGlobal, {
              lineId: crypto.randomUUID(),
              presentacion: 'unidad',
            });
            rowsToLoad.push({
              ...baseRow,
              descripcion: det.productoDescripcion || baseRow.descripcion,
              marca: det.productoMarca || baseRow.marca,
              unidad: det.productoUnidad || baseRow.unidad,
              precioVenta: String(Number(det.precioUnitario || 0)),
              precioOriginal: Number(det.precioOriginal || det.precioUnitario || baseRow.precioOriginal || 0),
              tipoPrecioVendido: det.tipoPrecio || baseRow.tipoPrecioVendido,
              origenPrecioBase: inferOrigenPrecioBase(det.tipoPrecio || baseRow.tipoPrecioVendido),
            });
          }
        } catch {
          showToast(`Producto ${det.productoDescripcion || det.productoId} no encontrado en esta sucursal.`, 'warning');
        }
      }
      if (mountedRef.current) {
        setCarrito(rowsToLoad);
        setSelectedRowIndex(rowsToLoad.length > 0 ? 0 : null);
      }
      if (cotData.clienteId) {
        setClienteId(cotData.clienteId);
        setClienteSeleccionado({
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
      window.history.replaceState(null, '');
      showToast('Cotización precargada. Confirma método de pago y cobra.', 'info');
    };
    void cargar();
  }, [sucursalId]);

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
        setVentaConfig({
          mayoreoGlobal: Number(config.mayoreoGlobal || 0),
          articuloDiversoTopeLinea: Number(config.articuloDiversoTopeLinea || 0),
          articuloDiversoTopeVenta: Number(config.articuloDiversoTopeVenta || 0),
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
  const requiereAutorizacionDiverso = useMemo(() => {
    if (user?.role !== 'USUARIO' || resumenArticulosDiversos.cantidad === 0) return false;
    const excedeLinea =
      ventaConfig.articuloDiversoTopeLinea > 0 &&
      resumenArticulosDiversos.lineaMaxima > ventaConfig.articuloDiversoTopeLinea;
    const excedeVenta =
      ventaConfig.articuloDiversoTopeVenta > 0 &&
      resumenArticulosDiversos.total > ventaConfig.articuloDiversoTopeVenta;
    return excedeLinea || excedeVenta;
  }, [resumenArticulosDiversos, user?.role, ventaConfig.articuloDiversoTopeLinea, ventaConfig.articuloDiversoTopeVenta]);
  const autorizacionDiversoCompleta = Boolean(
    autorizadorDiversoSeleccionado?.id?.trim() && autorizadorDiversoClave.trim() && motivoAutorizacionDiverso.trim().length >= 5,
  );
  useEffect(() => {
    if (requiereAutorizacionDiverso) return;
    setOpenAutorizacionDiverso(false);
    setAutorizadorDiversoBusqueda('');
    setAutorizadorDiversoSeleccionado(null);
    setAutorizadorDiversoClave('');
    setMotivoAutorizacionDiverso('');
  }, [requiereAutorizacionDiverso]);
  const selectedCliente = clienteSeleccionado;
  const tipoClienteActivo = useMemo(() => normalizeTipoCliente(selectedCliente?.tipoCliente), [selectedCliente]);
  const creditoDisponible = selectedCliente
    ? fromCents(toCents(selectedCliente.limiteCredito) - toCents(selectedCliente.saldoDeudor))
    : 0;
  const creditoInsuficiente =
    metodoPago === 'CREDITO' &&
    Boolean(selectedCliente) &&
    toCents(total) > toCents(Math.max(creditoDisponible, 0));

  const cotizacionDetallesPreview = useMemo<CotizacionVentaPreview[]>(() =>
    carrito.map((row) => {
      const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
      const resolved = resolvePrecioCotizacionRow(row, cotizacionTipoPrecio);
      const precioUnitario = Number(resolved.precioVenta || 0);
      const precioOriginal = Number(resolved.precioOriginal ?? precioUnitario);
      const descuentoUnitario = Math.max(0, precioOriginal - precioUnitario);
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
  [carrito, cotizacionTipoPrecio]);

  const totalCotizacion = useMemo(() =>
    fromCents(cotizacionDetallesPreview.reduce((acc, item) => acc + toCents(item.importe), 0)),
  [cotizacionDetallesPreview]);

  const subtotalCotizacionSinDescuento = useMemo(() =>
    fromCents(cotizacionDetallesPreview.reduce((acc, item) => acc + toCents(item.cantidad * item.precioOriginal), 0)),
  [cotizacionDetallesPreview]);

  const ahorroCotizacionTotal = useMemo(() =>
    fromCents(cotizacionDetallesPreview.reduce((acc, item) => acc + toCents(item.descuentoUnitario * item.cantidad), 0)),
  [cotizacionDetallesPreview]);

  useEffect(() => {
    setCarrito((prev) =>
      prev.map((row) => {
        if (row.productoId === 'VENTA-DIVERSA') return row;
        const cantidad = Number(row.cantidad || 0);
        if (!Number.isFinite(cantidad) || cantidad <= 0) return row;
        const resolved = resolvePrecioVentaRow(row, cantidad, tipoClienteActivo, mayoreoGlobal);
        return {
          ...row,
          precioVenta: String(resolved.precioVenta),
          precioOriginal: resolved.precioOriginal,
          tipoPrecioVendido: resolved.tipoPrecioVendido,
          origenPrecioBase: resolved.origenPrecioBase,
        };
      }),
    );
  }, [mayoreoGlobal, tipoClienteActivo]);

  const subtotalSinDescuento = useMemo(
    () =>
      fromCents(carrito.reduce((acc, row) => {
        const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
        return acc + toCents(cantidad * getPrecioOriginal(row));
      }, 0)),
    [carrito],
  );

  const ahorroTotal = useMemo(
    () =>
      fromCents(carrito.reduce((acc, row) => {
        const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
        if (getDescuentoUnitario(row) <= 0) return acc;
        return acc + toCents(getDescuentoUnitario(row) * cantidad);
      }, 0)),
    [carrito],
  );

  const productosConDescuento = useMemo(
    () => carrito.filter((row) => getDescuentoUnitario(row) > 0).length,
    [carrito],
  );
  const carritoPager = useLocalPagination(carrito);
  const totalPiezasCarrito = useMemo(
    () => fromCents(carrito.reduce((acc, row) => acc + toCents(calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster)), 0)),
    [carrito],
  );

  const cambio = useMemo(() => fromCents(toCents(Number(efectivoRecibido || 0)) - toCents(total)), [efectivoRecibido, total]);
  const carritoInvalido = useMemo(
    () => carrito.some((row) => !isValidQuantity(row.cantidad, Boolean(row.aGranel)) || !isValidMoney(row.precioVenta)),
    [carrito],
  );
  const efectivoFormatoInvalido = metodoPago === 'EFECTIVO' && !/^\d+(\.\d{0,2})?$/.test(efectivoRecibido.trim() || '0');
  const cobroBloqueado =
    loading ||
    checkingCaja ||
    carrito.length === 0 ||
    !cajaAbierta ||
    carritoInvalido ||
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

  const showToast = (message: string, severity: 'success' | 'info' | 'warning' | 'error' = 'success') => {
    showFeedback(message, severity);
  };

  const commitProducto = (
    producto: ProductoInventario,
    cantidadAgregada: number,
    options?: Partial<Pick<VentaRow, 'modoCaptura'>>,
  ) => {
    setCarrito((prev) => {
      const idx = prev.findIndex((item) => item.productoId === producto.id);
      if (idx >= 0) {
        setSelectedRowIndex(idx);
        return prev.map((item, index) => {
          if (index !== idx) return item;
          const cantidad = Number(item.cantidad || 0) + cantidadAgregada;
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
          );
        });
      }
      setSelectedRowIndex(prev.length);
      return [
        ...prev,
        ventaRowFromProducto(producto, cantidadAgregada, tipoClienteActivo, mayoreoGlobal, {
          modoCaptura: options?.modoCaptura ?? 'venta',
        }),
      ];
    });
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

  const addProducto = (producto: ProductoInventario) => {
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
    if (!sucursalId || carrito.length === 0) return;
    const productosActualizados = await Promise.all(
      carrito
        .filter((row) => row.productoId !== 'VENTA-DIVERSA')
        .map(async (row) => {
          const results = await invoke<ProductoInventario[]>('buscar_productos_por_sucursal', {
            sucursalId,
            query: row.productoId,
          });
          return results.find((producto) => producto.id === row.productoId) ?? null;
        }),
    );
    const index = new Map(productosActualizados.filter(Boolean).map((producto) => [producto!.id, producto!]));
    setCarrito((prev) =>
      prev.map((row) => {
        if (row.productoId === 'VENTA-DIVERSA') return row;
        const producto = index.get(row.productoId);
        if (!producto) return row;
        return ventaRowFromProducto(producto, Number(row.cantidad || 0), tipoClienteActivo, mayoreoGlobal, {
          lineId: row.lineId,
          presentacion: row.presentacion,
          modoCaptura: row.modoCaptura,
        });
      }),
    );
  };

  const prepararCobro = async () => {
    if (prepararCobroLockRef.current) return;
    if (loading || checkingCaja || carrito.length === 0 || !cajaAbierta) return;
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
    setOpenCobrar(true);
  };

  const addProductoFromSearch = (producto: ProductoInventario) => {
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
        setProductoAgotado({ descripcion: producto.descripcion, codigoProveedor: producto.codigoProveedor || producto.id });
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

  const handleBarcodeScan = useCallback(
    async (code: string) => {
      if (!sucursalId) return;
      if (!cajaAbierta) {
        showToast('Abre caja antes de escanear productos.', 'warning');
        return;
      }

      try {
        const data = await invoke<ProductoInventario[]>('buscar_productos_por_sucursal', {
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
          ) ?? data[0];

        if (!producto) {
          showToast(`No se encontró el código ${code}.`, 'warning');
          return;
        }

        addProductoFromSearch(producto);
        setBusqueda('');
        setOpcionesBusqueda([]);
      } catch (error) {
        console.error('Error al leer código de barras:', error);
        showToast(`Error al leer código de barras: ${error}`, 'error');
      }
    },
    [sucursalId, cajaAbierta],
  );

  useBarcodeScanner(handleBarcodeScan, {
    enabled: Boolean(sucursalId),
    maxDelayMs: 50,
    minLength: 3,
  });

  useEffect(() => {
    const q = busquedaDebounced.trim();
    if (!sucursalId || q.length <= 2) {
      setOpcionesBusqueda([]);
      return;
    }
    let active = true;
    invoke<ProductoInventario[]>('buscar_productos_por_sucursal', { sucursalId, query: q })
      .then((data) => {
        if (active) setOpcionesBusqueda(data);
      })
      .catch((error) => {
        console.error('Error buscando sugerencias:', error);
        if (active) setOpcionesBusqueda([]);
      });
    return () => {
      active = false;
    };
  }, [sucursalId, busquedaDebounced]);

  const resolveProductoBusqueda = async (rawValue: string) => {
    const query = rawValue.trim();
    if (!query || !sucursalId) return null;

    const normalizedQuery = query.toLowerCase();
    const exactLocalMatch = opcionesBusqueda.find(
      (item) =>
        item.codigoBarras.toLowerCase() === normalizedQuery ||
        item.codigoProveedor.toLowerCase() === normalizedQuery ||
        item.claveProducto.toLowerCase() === normalizedQuery ||
        item.id.toLowerCase() === normalizedQuery,
    );
    if (exactLocalMatch) return exactLocalMatch;

    if (query === busquedaDebounced.trim()) {
      const localMatch = findProductoBySearchText(opcionesBusqueda, query);
      if (localMatch) return localMatch;
    }

    const data = await invoke<ProductoInventario[]>('buscar_productos_por_sucursal', {
      sucursalId,
      query,
    });
    return (
      data.find(
        (item) =>
          item.codigoBarras.toLowerCase() === normalizedQuery ||
          item.codigoProveedor.toLowerCase() === normalizedQuery ||
          item.claveProducto.toLowerCase() === normalizedQuery ||
          item.id.toLowerCase() === normalizedQuery,
      ) ??
      findProductoBySearchText(data, query) ??
      null
    );
  };

  const handleAgregarDesdeBusqueda = async (rawValue: string) => {
    if (resolviendoBusquedaLockRef.current) return;
    if (resolviendoBusqueda) return;
    resolviendoBusquedaLockRef.current = true;
    setResolviendoBusqueda(true);
    try {
      const producto = await resolveProductoBusqueda(rawValue);
      if (!producto) {
        showToast('No se encontró un producto válido para agregar.', 'warning');
        return;
      }
      addProductoFromSearch(producto);
      setBusqueda('');
      setOpcionesBusqueda([]);
    } catch (error) {
      console.error('Error resolviendo producto:', error);
      showToast(`Error al buscar producto: ${error}`, 'error');
    } finally {
      resolviendoBusquedaLockRef.current = false;
      setResolviendoBusqueda(false);
    }
  };

  const updateRow = (lineId: string, field: 'cantidad', value: string) => {
    setCarrito((prev) =>
      prev.map((row) => {
        if (row.lineId !== lineId) return row;
        const allowDecimal = Boolean(row.aGranel);
        const normalizedValue = normalizeQuantityInput(value, allowDecimal);
        const cantidadCapturada = Number(normalizedValue || 0);
        const cantidadInterna = isDimensionalProduct(row)
          ? toInternalSaleQuantity(cantidadCapturada, row.factorConversion, getRowMode(row))
          : cantidadCapturada;
        const updated = { ...row, [field]: normalizedValue };
        const cantidad = Number(cantidadInterna || 0);
        if (!Number.isFinite(cantidad) || cantidad <= 0) return updated;
        const resolved = resolvePrecioVentaRow(updated, cantidad, tipoClienteActivo, mayoreoGlobal);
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

  const clearVenta = () => {
    setCarrito([]);
    setBusqueda('');
    setMetodoPago('EFECTIVO');
    setEfectivoRecibido('');
    setClienteId('');
    setClienteBusqueda('');
    setClienteSeleccionado(null);
    setClientes([]);
    setClienteRapidoNombre('');
    setClienteRapidoTelefono('');
    setClienteRapidoDomicilio('');
    setClienteCotizacionBusqueda('');
    setClienteCotizacionSeleccionado(null);
    setClientesCotizacion([]);
    setCotizacionTipoPrecio('MOSTRADOR');
    setCotizacionVigencia('15');
    setCotizacionObservaciones('');
    setCotizacionNombreReferencia('');
    setCotizacionTelefonoReferencia('');
    setOpenCotizacion(false);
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
            unidad: producto.unidad || 'Pieza',
            unidadId: producto.unidadId,
            cantidad: String(cantidad),
            precioVenta: String(precioNormalizado),
            precioOriginal: precioNormalizado,
            tipoPrecioVendido: 'DIVERSO',
            origenPrecioBase: 'DIVERSO',
            cajaInner: 0,
            cajaMaster: 0,
            presentacion: 'unidad' as Presentacion,
            unidadCompra: producto.unidadCompra || producto.unidad || 'Pieza',
            unidadVenta: producto.unidadVenta || producto.unidad || 'Pieza',
            factorConversion: producto.factorConversion ?? 1,
            modoCaptura: 'venta',
          },
        ];
      });
      setVentaRapidaDescripcion('');
      setVentaRapidaCantidad('1');
      setVentaRapidaPrecio('');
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

  const prepararCotizacion = () => {
    if (loading || guardandoCotizacion || carrito.length === 0) return;
    if (carritoInvalido) {
      showToast('Revisa cantidades y precios antes de cotizar.', 'warning');
      return;
    }
    const tipoCliente = normalizeTipoCliente(selectedCliente?.tipoCliente);
    const tipoSugerido: CotizacionTipoPrecio = normalizeTipoPrecio(tipoCliente);
    setClienteCotizacionSeleccionado(selectedCliente);
    setClienteCotizacionBusqueda(selectedCliente?.nombre ?? '');
    setClientesCotizacion(selectedCliente ? [selectedCliente] : []);
    setCotizacionNombreReferencia(clienteRapidoNombre);
    setCotizacionTelefonoReferencia(clienteRapidoTelefono);
    setCotizacionVigencia('15');
    setCotizacionObservaciones('');
    setCotizacionTipoPrecio(tipoSugerido);
    setOpenCotizacion(true);
  };

  const handleNuevaVenta = () => {
    if (carrito.length === 0 && !busqueda && !clienteId && !efectivoRecibido) {
      focusSearch();
      return;
    }
    clearVenta();
    showToast('Venta limpia. Lista para capturar.', 'info');
    focusSearch();
  };

  const handleGuardarEnEspera = () => {
    if (carrito.length === 0) {
      showToast('No hay productos para poner en espera.', 'warning');
      return;
    }
    if (!referenciaEspera.trim()) {
      showToast('Ingresa una referencia para el ticket en espera.', 'warning');
      return;
    }

    const ticket: TicketEnEspera = {
      id: Date.now(),
      referencia: referenciaEspera.trim(),
      productos: carrito,
      total,
    };

    setTicketsEnEspera((prev) => [ticket, ...prev]);
    clearVenta();
    setOpenEspera(false);
    setReferenciaEspera('');
    showToast('Ticket puesto en espera.', 'success');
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
    await invoke('imprimir_ticket_y_abrir_caja', {
      printerName,
      paperWidth,
      ticketDensity: config.ticketDensity ?? 2,
      abrirCajon: metodoPago === 'EFECTIVO',
      ticket: {
        folio: venta.id.slice(0, 8).toUpperCase(),
        fecha: new Date(venta.fecha).toLocaleString(),
        cajero: user?.nombre ?? '',
        sucursal: sucursal?.nombre ?? sucursalId,
        logoBytes,
        empresaNombre: empresaConfig?.razonSocial,
        rfc: empresaConfig?.rfc,
        regimenFiscal: empresaConfig?.regimenFiscal,
        codigoPostal: sucursal?.codigoPostal,
        metodoPago,
        estado: 'COMPLETADA',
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
        mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
      },
    });
    return printerName;
  };

  const handleRecuperarTicket = (ticket: TicketEnEspera) => {
    setCarrito(ticket.productos);
    setTicketsEnEspera((prev) => prev.filter((item) => item.id !== ticket.id));
    setOpenRecuperar(false);
    showToast('Ticket recuperado correctamente.', 'success');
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
        folio: cotizacion.id.slice(0, 8).toUpperCase(),
        fecha: new Date(cotizacion.fecha).toLocaleString(),
        cajero: user?.nombre ?? '',
        sucursal: sucursal?.nombre ?? sucursalId,
        logoBytes,
        empresaNombre: empresaConfig?.razonSocial,
        rfc: empresaConfig?.rfc,
        regimenFiscal: empresaConfig?.regimenFiscal,
        codigoPostal: sucursal?.codigoPostal,
        metodoPago: 'COTIZACION',
        estado: 'PENDIENTE',
        productos: detalles.map((item) => ({
          descripcion: item.descripcion,
          marca: item.marca || undefined,
          cantidad: item.cantidad,
          precioUnitario: item.precioUnitario,
          importe: item.importe,
        })),
        subtotal: subtotalCotizacionSinDescuento,
        descuento: ahorroCotizacionTotal,
        total: totalCotizacion,
        mensaje: 'Gracias por su preferencia',
        mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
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
          observaciones:
            [
              cotizacionObservaciones.trim(),
              `Lista: ${formatTipoPrecioLabel(cotizacionTipoPrecio)}`,
            ]
              .filter(Boolean)
              .join(' | ') || undefined,
          nombreReferencia: cotizacionNombreReferencia.trim() || undefined,
          telefonoReferencia: cotizacionTelefonoReferencia.trim() || undefined,
          detalles: cotizacionDetallesPreview.map((item) => ({
            productoId: item.productoId,
            productoDescripcion: item.descripcion,
            cantidad: item.cantidad,
            precioUnitario: item.precioUnitario,
            tipoPrecio: item.tipoPrecio || cotizacionTipoPrecio,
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

  const prepararApartar = () => {
    if (carrito.length === 0) return;
    setApartarClienteId(clienteId || '');
    setApartarClienteNombre('');
    setApartarClienteBusqueda(clienteSeleccionado?.nombre || '');
    setApartarClienteSeleccionado(clienteSeleccionado || null);
    setApartarAnticipo('0');
    setApartarVencimiento('');
    setOpenApartar(true);
  };

  const handleGuardarApartado = async () => {
    if (guardandoApartado) return;
    setGuardandoApartado(true);
    try {
      const anticipo = Math.max(0, Number(apartarAnticipo || 0));
      await invoke('crear_apartado', {
        apartado: {
          id: crypto.randomUUID(),
          clienteId: apartarClienteId || null,
          clienteNombreRapido: apartarClienteNombre.trim() || undefined,
          sucursalId,
          usuarioId: user!.id,
          fecha: new Date().toISOString(),
          fechaVencimiento: apartarVencimiento || null,
          anticipo,
          detalles: carrito.map((row) => ({
            id: crypto.randomUUID(),
            productoId: row.productoId,
            cantidad: calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster),
          })),
        },
      });
      setOpenApartar(false);
      clearVenta();
      showToast(`Apartado creado${anticipo > 0 ? ` con anticipo de ${formatMoney(anticipo)}` : ''}.`, 'success');
    } catch (error) {
      showToast(`Error al crear apartado: ${error}`, 'error');
    } finally {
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
    if (requiereAutorizacionDiverso && !confirmacionForzada) {
      setOpenAutorizacionDiverso(true);
      return;
    }
    if (requiereAutorizacionDiverso && !autorizacionDiversoCompleta) {
      setOpenAutorizacionDiverso(true);
      return;
    }
    if (!confirmacionForzada && !recordarConfirmacionVenta) {
      setOpenConfirmarVenta(true);
      return;
    }

    confirmarCobroLockRef.current = true;
    setLoading(true);
    try {
      const payload: RegistrarVentaPayload = {
        id: crypto.randomUUID(),
        usuarioId: user.id,
        sucursalId,
        fecha: new Date().toISOString(),
        metodoPago,
        clienteId: clienteId || undefined,
        efectivoRecibido: metodoPago === 'EFECTIVO' ? fromCents(toCents(Number(efectivoRecibido || 0))) : undefined,
        cambioEntregado: metodoPago === 'EFECTIVO' ? fromCents(toCents(Math.max(cambio, 0))) : undefined,
        clienteRapidoNombre: clienteRapidoNombre.trim() || undefined,
        clienteRapidoTelefono: clienteRapidoTelefono.trim() || undefined,
        clienteRapidoDomicilio: clienteRapidoDomicilio.trim() || undefined,
        diverseAuthorizedUserId: requiereAutorizacionDiverso ? autorizadorDiversoSeleccionado?.id?.trim() || undefined : undefined,
        diverseAuthorizationSecret: requiereAutorizacionDiverso ? autorizadorDiversoClave.trim() || undefined : undefined,
        diverseAuthorizationReason: requiereAutorizacionDiverso ? motivoAutorizacionDiverso.trim() || undefined : undefined,
        detalles: carrito.map((row) => ({
          id: crypto.randomUUID(),
          productoId: row.productoId,
          descripcion: row.descripcion,
          cantidad: calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster),
          precioVentaPactado: Number(row.precioVenta || 0),
          tipoPrecioVendido: row.tipoPrecioVendido ?? (row.nombrePromo ? 'MOSTRADOR+PROMO' : 'MOSTRADOR'),
          precioOriginal: getPrecioOriginal(row),
          descuentoAplicado: getDescuentoUnitario(row),
        })),
      };

      await invoke('registrar_venta', { venta: payload });
      if (cotizacionPrecargadaIdRef.current) {
        invoke('vincular_cotizacion_con_venta', {
          cotizacionId: cotizacionPrecargadaIdRef.current,
          ventaId: payload.id,
        }).catch((error) => { console.error('Error vinculando cotización:', error); });
        cotizacionPrecargadaIdRef.current = null;
      }
      try {
        const printerName = await imprimirTicketVenta(payload);
        showToast(`Venta registrada. Ticket enviado a ${printerName}.`, 'success');
      } catch (printError) {
        showToast(`Venta registrada, pero la impresora de tickets no está disponible. ${String(printError)}`, 'error');
      }
      setOpenCobrar(false);
      setOpenConfirmarVenta(false);
      setOpenAutorizacionDiverso(false);
      setAutorizadorDiversoBusqueda('');
      setAutorizadorDiversoSeleccionado(null);
      setAutorizadorDiversoClave('');
      setMotivoAutorizacionDiverso('');
      clearVenta();
      void fetchCajaActual();
      focusSearch();
    } catch (error) {
      console.error('Error al registrar venta:', error);
      showToast(`Error al registrar venta: ${error}`, 'error');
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
      setOpenAutorizacionDiverso(false);
      void confirmarCobro(true);
    },
    onCancel: () => setOpenAutorizacionDiverso(false),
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
    open: openCobrar,
    disabled: cobroBloqueado || openConfirmarVenta || openAutorizacionDiverso,
    cancelDisabled: loading,
    onConfirm: () => void confirmarCobro(),
    onCancel: () => setOpenCobrar(false),
  });
  useDialogHotkeys({
    open: openConfirmarVenta,
    disabled: loading,
    cancelDisabled: loading,
    onConfirm: () => {
      setOpenConfirmarVenta(false);
      void confirmarCobro(true);
    },
    onCancel: () => setOpenConfirmarVenta(false),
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
        setOpenCobrar(false);
        setOpenEspera(false);
        setOpenRecuperar(false);
        setOpenVentaRapida(false);
        setOpenCotizacion(false);
        setProductoGranel(null);
        setCantidadGranel('');
        setImporteGranel('');
        focusSearch();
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
        setOpenRecuperar(true);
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
        if (openConfirmarVenta) {
          setOpenConfirmarVenta(false);
          void confirmarCobro(true);
          return;
        }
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
    <Box sx={{ width: '100%', mt: 2, height: 'calc(100vh - 112px)', display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, mb: 3, flexWrap: 'wrap', flexShrink: 0 }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Punto de Venta
          </Typography>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ mt: 1, flexWrap: 'wrap' }}>
            {canUseVentaRapida && <ShortcutHint keys="F1" label="Artículo diverso" />}
            <ShortcutHint keys="F2" label="Buscar" />
            <ShortcutHint keys="F4" label="Cobrar" />
            <ShortcutHint keys="F6" label="Espera" />
            <ShortcutHint keys="F7" label="Recuperar" />
            <ShortcutHint keys="F8" label="Nueva venta" />
            <ShortcutHint keys="F10" label="Confirmar" />
            <ShortcutHint keys="F12" label="Cobro rápido" />
          </Stack>
        </Box>
        <ModuleHelpButton moduleId="ventas" />
      </Box>

      <Paper elevation={1} sx={{ p: 2, borderRadius: 2, mb: 2, flexShrink: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.25, flexWrap: 'wrap', mb: 1.5 }}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            {checkingCaja ? (
              <Chip size="small" color="info" variant="outlined" label="Verificando caja..." sx={{ borderRadius: 1.5, fontWeight: 700 }} />
            ) : cajaCheckError ? (
              <Chip size="small" color="error" variant="outlined" label="Error de caja" sx={{ borderRadius: 1.5, fontWeight: 700 }} />
            ) : cajaAbierta ? (
              <Chip size="small" color="success" variant="outlined" label="Caja abierta" sx={{ borderRadius: 1.5, fontWeight: 700 }} />
            ) : (
              <Chip size="small" color="warning" variant="outlined" label="Caja cerrada" sx={{ borderRadius: 1.5, fontWeight: 700 }} />
            )}
            <Typography variant="body2" color="text.secondary">
              {checkingCaja
                ? 'Validando estado operativo de la caja.'
                : cajaCheckError
                  ? cajaCheckError
                  : cajaAbierta
                    ? 'Lista para cobrar y registrar movimientos.'
                    : 'Puedes preparar el carrito, pero necesitas abrir caja para cobrar.'}
            </Typography>
          </Stack>
          {!checkingCaja && cajaCheckError && (
            <Button color="inherit" size="small" onClick={() => void fetchCajaActual()}>
              Reintentar
            </Button>
          )}
        </Box>
        <Box
          sx={{
            p: 1.25,
            borderRadius: 2,
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: (theme) => alpha(theme.palette.background.default, theme.palette.mode === 'dark' ? 0.2 : 0.55),
          }}
        >
          <Autocomplete
            freeSolo
            options={opcionesBusqueda}
            getOptionLabel={(option) => (typeof option === 'string' ? option : option.descripcion)}
            filterOptions={(options) => options}
            loading={resolviendoBusqueda}
            slotProps={{ listbox: { style: { maxHeight: 360 } } }}
            noOptionsText="Escribe al menos 3 caracteres para buscar coincidencias"
            inputValue={busqueda}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') {
                setBusqueda('');
                setOpcionesBusqueda([]);
                return;
              }
              setBusqueda(value);
              if (reason !== 'input' || !value.trim()) {
                setOpcionesBusqueda([]);
              }
            }}
            onChange={(_, value) => {
              if (!value) return;
              if (typeof value === 'string') {
                void handleAgregarDesdeBusqueda(value);
                return;
              }
              addProductoFromSearch(value);
              setBusqueda('');
              setOpcionesBusqueda([]);
            }}
            renderOption={(props, option) => (
              <Box component="li" {...props} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <AvatarProductoTruper 
                  codigo={option.codigoProveedor || option.id} 
                  descripcion={option.descripcion} 
                  sx={{ width: 40, height: 40 }} 
                  hoverZoom
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 2, alignItems: 'center' }}>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {option.descripcion}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {option.marca || 'Sin marca'}
                    </Typography>
                  </Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {option.nombrePromo && option.precioOriginal ? (
                      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <Chip
                          label={option.nombrePromo}
                          color="success"
                          size="small"
                          sx={{ height: 20, borderRadius: '6px', fontWeight: 700 }}
                        />
                        {(option.promocionesActivas ?? [])
                          .filter((nombre) => nombre && nombre !== option.nombrePromo)
                          .slice(0, 2)
                          .map((nombre) => (
                            <Chip
                              key={`${option.id}-${nombre}`}
                              label={nombre}
                              color="success"
                              variant="outlined"
                              size="small"
                              sx={{ height: 20, borderRadius: '6px', fontWeight: 700 }}
                            />
                          ))}
                        <Box component="span" sx={{ color: 'text.secondary', textDecoration: 'line-through', fontWeight: 500 }}>
                          ${option.precioOriginal.toFixed(2)}
                        </Box>
                        <Box component="span">${option.precioVenta.toFixed(2)}</Box>
                      </Box>
                    ) : (
                      <>${option.precioVenta.toFixed(2)}</>
                    )}
                  </Typography>
                </Box>
              </Box>
            )}
            renderInput={(params) => (
              <TextField
                {...params}
                fullWidth
                size="medium"
                label="Buscar producto"
                placeholder="Descripción, código de barras, código proveedor o clave"
                autoFocus
                inputRef={searchInputRef}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && busqueda.trim()) {
                    const highlightedOption = (event.target as HTMLInputElement).getAttribute('aria-activedescendant');
                    if (highlightedOption) {
                      return;
                    }
                    event.preventDefault();
                    void handleAgregarDesdeBusqueda(busqueda);
                  }
                }}
                helperText="F2 enfoca este campo. Enter agrega solo productos válidos."
              />
            )}
          />
        </Box>
      </Paper>

      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <BusinessTable
          density="compact"
          headers={[
            { label: '', width: 64, sx: { p: 1 } },
            { label: 'Producto', width: 360 },
            { label: 'Marca', width: 96 },
            { label: 'Cantidad' },
            { label: 'Precio', width: 118 },
            { label: 'Descuento', width: 118 },
            { label: 'Motivo', width: 150 },
            { label: 'Importe', width: 120 },
            { label: 'Acciones', width: 92 },
          ]}
          sx={{
            '& th, & td': {
              textAlign: 'center',
            },
            '& .MuiTableHead-root .MuiTableCell-root': {
              fontSize: '0.78rem',
              color: 'text.secondary',
              textTransform: 'uppercase',
              letterSpacing: 0.2,
            },
          }}
        >
          <TableBody>
              {carritoPager.paginatedRows.map((row, pageIndex) => {
                const index = carritoPager.startIndex + pageIndex;
                const motivosPrecio = getMotivosPrecio(row);
                return (
                <TableRow
                  key={row.lineId}
                  hover
                  selected={selectedRowIndex === index}
                  onClick={() => setSelectedRowIndex(index)}
                  sx={{ '& > td': { verticalAlign: 'middle' } }}
                >
                  <TableCell sx={{ p: 1 }}>
                    <AvatarProductoTruper 
                      codigo={row.codigoProveedor || row.productoId} 
                      descripcion={row.descripcion} 
                      hoverZoom
                    />
                  </TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.35 }}>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          maxWidth: 340,
                          whiteSpace: 'normal',
                          wordBreak: 'break-word',
                          lineHeight: 1.25,
                        }}
                      >
                        {row.descripcion}
                      </Typography>
                      {!isSmallScreen && row.codigoProveedor ? (
                        <Typography variant="caption" color="text.secondary">
                          {row.codigoProveedor}
                        </Typography>
                      ) : null}
                    </Box>
                  </TableCell>
                  <TableCell>
                    {row.marca ? (
                      <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', mx: 'auto' }}
                      >
                        {row.marca}
                      </Typography>
                    ) : (
                      <Typography variant="body2" color="text.secondary">-</Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ width: 380 }}>
                    <Stack spacing={0.75} sx={{ alignItems: 'center' }}>
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 0.6,
                          flexWrap: 'nowrap',
                        }}
                      >
                        <TextField
                          type="number"
                          value={getRowQuantityFieldValue(row)}
                          onChange={(e) => updateRow(row.lineId, 'cantidad', e.target.value)}
                          error={Boolean(row.cantidad) && !isValidQuantity(row.cantidad, Boolean(row.aGranel))}
                          helperText={
                            selectedRowIndex === index && Boolean(row.cantidad) && !isValidQuantity(row.cantidad, Boolean(row.aGranel))
                              ? 'Cantidad inválida'
                              : undefined
                          }
                          sx={{
                            width: 92,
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
                          size="small"
                          variant="outlined"
                          sx={{
                            height: 30,
                            maxWidth: 118,
                            '& .MuiChip-label': { px: 1, overflow: 'hidden', textOverflow: 'ellipsis' },
                          }}
                        />
                        <PresentacionSelector
                          cajaInner={row.cajaInner}
                          cajaMaster={row.cajaMaster}
                          value={row.presentacion}
                          onChange={(v) => updatePresentacion(row.lineId, v)}
                          size="small"
                        />
                      </Box>

                      {isDimensionalProduct(row) ? (
                        <Stack
                          spacing={0.6}
                          sx={{
                            alignItems: 'center',
                            px: 1,
                            py: 0.8,
                            borderRadius: 1.5,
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
                                if (value) updateModoCaptura(row.lineId, value);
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
                  <TableCell sx={{ width: 180 }}>
                    {getDescuentoUnitario(row) > 0 ? (
                      <Box
                        sx={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 0.25,
                        }}
                      >
                        <Typography variant="caption" sx={{ color: 'text.secondary', textDecoration: 'line-through' }}>
                          {formatMoney(getPrecioOriginal(row))}
                        </Typography>
                        <Typography variant="body2" sx={{ fontWeight: 800 }}>
                          {formatMoney(Number(row.precioVenta || 0))}
                        </Typography>
                      </Box>
                    ) : (
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {formatMoney(Number(row.precioVenta || 0))}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ width: 150 }}>
                    {getDescuentoUnitario(row) > 0 ? (
                      <Stack spacing={0.25} sx={{ alignItems: 'center' }}>
                        <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 800 }}>
                          -{formatMoney(getDescuentoUnitario(row) * calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster))}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {formatMoney(getDescuentoUnitario(row))} c/u
                        </Typography>
                      </Stack>
                    ) : (
                      <Typography variant="body2" color="text.secondary">-</Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ width: 180 }}>
                    {motivosPrecio.length > 0 && getDescuentoUnitario(row) > 0 ? (
                      <Stack spacing={0.5} sx={{ alignItems: 'center' }}>
                        {motivosPrecio.map((motivo) => (
                          <Chip
                            key={`${row.lineId}-${motivo.label}`}
                            label={motivo.label}
                            size="small"
                            color={motivo.color}
                            variant="outlined"
                            sx={{
                              maxWidth: 168,
                              height: 24,
                              borderRadius: '6px',
                              fontWeight: 700,
                              '& .MuiChip-label': {
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              },
                            }}
                          />
                        ))}
                      </Stack>
                    ) : (
                      <Typography variant="body2" color="text.secondary">-</Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 800 }}>
                      {formatMoney(calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster) * Number(row.precioVenta || 0))}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'center' }}>
                      <IconButton size="small" onClick={() => handleVerInfo(row)}><InfoOutlinedIcon fontSize="small" /></IconButton>
                      <IconButton size="small" color="error" onClick={() => removeRow(row.lineId)}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  </TableCell>
                </TableRow>
                );
              })}
              {carrito.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    Carrito vacío.
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
        page={carritoPager.page}
          pageSize={carritoPager.pageSize}
          totalPages={carritoPager.totalPages}
          totalRows={carritoPager.totalRows}
          fromRow={carritoPager.fromRow}
          toRow={carritoPager.toRow}
          canPreviousPage={carritoPager.canPreviousPage}
          canNextPage={carritoPager.canNextPage}
          onPreviousPage={carritoPager.previousPage}
          onNextPage={carritoPager.nextPage}
          onPageSizeChange={carritoPager.setPageSize}
          summary={`${carrito.length} ${carrito.length === 1 ? 'artículo' : 'artículos'} (${totalPiezasCarrito.toFixed(3).replace(/\.?0+$/, '')} piezas en total)`}
        />
    </Box>

    <Paper
        elevation={1}
        sx={{
          p: isSmallScreen ? 1.5 : 3,
          borderRadius: 2,
          mt: 2,
          flexShrink: 0,
          position: 'sticky',
          bottom: 0,
          zIndex: 2,
          bgcolor: 'background.paper',
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'stretch', gap: isSmallScreen ? 1.5 : 2, flexWrap: 'wrap' }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            {ahorroTotal > 0 && !isSmallScreen && (
              <Stack direction="row" spacing={1} sx={{ mb: 0.5, alignItems: 'center' }}>
                <Typography variant="body2" color="text.secondary">Subtotal:</Typography>
                <Typography variant="body2" sx={{ textDecoration: 'line-through', color: 'text.secondary', fontWeight: 700 }}>
                  {formatMoney(subtotalSinDescuento)}
                </Typography>
                <Chip
                  label={`${productosConDescuento} ${productosConDescuento === 1 ? 'descuento' : 'descuentos'}`}
                  color="success" size="small"
                  sx={{ height: 22, borderRadius: '6px', fontWeight: 800 }}
                />
              </Stack>
            )}
            <Box
              sx={{
                bgcolor: (t) => alpha(t.palette.primary.main, 0.06),
                borderRadius: 2,
                px: 2.5,
                py: 1,
                border: '1px solid',
                borderColor: (t) => alpha(t.palette.primary.main, 0.18),
              }}
            >
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mb: 0.25, textTransform: 'uppercase', fontWeight: 700 }}
              >
                Total a cobrar
              </Typography>
              <Typography variant={isSmallScreen ? 'h5' : 'h3'} sx={{ fontWeight: 900, color: 'primary.main', lineHeight: 1.2 }}>
                {formatMoney(total)}
              </Typography>
            </Box>
            {ahorroTotal > 0 && !isSmallScreen && (
              <Typography variant="body2" sx={{ color: 'success.main', fontWeight: 700 }}>
                Ahorro total: {formatMoney(ahorroTotal)}
              </Typography>
            )}
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: { xs: 'stretch', md: 'flex-end' }, flex: 1, minWidth: { xs: '100%', md: 0 } }}>
            <Box sx={{ display: 'flex', gap: isSmallScreen ? 0.75 : 1, flexWrap: 'wrap', justifyContent: { xs: 'stretch', md: 'flex-end' } }}>
              {!isSmallScreen && canUseVentaRapida && (
                <Tooltip title="Artículo diverso (F1)" disableHoverListener={!compactFooterActions}>
                  <Button
                    variant="outlined"
                    size="medium"
                    startIcon={compactFooterActions ? undefined : <AddCircleOutlineIcon />}
                    onClick={() => setOpenVentaRapida(true)}
                    sx={{
                      minHeight: 46,
                      minWidth: compactFooterActions ? 52 : 162,
                      px: compactFooterActions ? 0 : 1.8,
                      borderRadius: 2,
                      fontWeight: 700,
                    }}
                  >
                    {compactFooterActions ? <AddCircleOutlineIcon /> : <ButtonContentWithShortcut shortcut="F1">Artículo diverso</ButtonContentWithShortcut>}
                  </Button>
                </Tooltip>
              )}
              <Tooltip title="Poner en espera (F6)" disableHoverListener={!compactFooterActions}>
                <Button
                  variant="outlined"
                  size="medium"
                  startIcon={compactFooterActions ? undefined : <PauseCircleOutlineIcon />}
                  onClick={() => setOpenEspera(true)}
                  disabled={carrito.length === 0}
                  sx={{
                    minHeight: 46,
                    minWidth: compactFooterActions ? 52 : 168,
                    px: compactFooterActions ? 0 : 1.8,
                    borderRadius: 2,
                    fontWeight: 700,
                  }}
                >
                  {compactFooterActions ? <PauseCircleOutlineIcon /> : (isSmallScreen ? 'Espera' : <ButtonContentWithShortcut shortcut="F6">Poner en espera</ButtonContentWithShortcut>)}
                </Button>
              </Tooltip>
              {!isSmallScreen && (
                <Tooltip title="Recuperar ticket en espera (F7)" disableHoverListener={!compactFooterActions}>
                  <Button
                    variant="outlined"
                    size="medium"
                    startIcon={compactFooterActions ? undefined : <UndoIcon />}
                    onClick={() => setOpenRecuperar(true)}
                    sx={{
                      minHeight: 46,
                      minWidth: compactFooterActions ? 52 : 152,
                      px: compactFooterActions ? 0 : 1.8,
                      borderRadius: 2,
                      fontWeight: 700,
                    }}
                  >
                    {compactFooterActions ? (
                      <Badge color="primary" badgeContent={ticketsEnEspera.length} max={99}>
                        <UndoIcon />
                      </Badge>
                    ) : (
                      <Badge color="primary" badgeContent={ticketsEnEspera.length} max={99}>
                        <Box component="span" sx={{ px: 1 }}>
                          <ButtonContentWithShortcut shortcut="F7">Recuperar</ButtonContentWithShortcut>
                        </Box>
                      </Badge>
                    )}
                  </Button>
                </Tooltip>
              )}
              {!isSmallScreen && (
                <Tooltip title="Nueva venta (F8)" disableHoverListener={!compactFooterActions}>
                  <Button
                    variant="outlined"
                    size="medium"
                    startIcon={compactFooterActions ? undefined : <SearchIcon />}
                    onClick={handleNuevaVenta}
                    sx={{
                      minHeight: 46,
                      minWidth: compactFooterActions ? 52 : 150,
                      px: compactFooterActions ? 0 : 1.8,
                      borderRadius: 2,
                      fontWeight: 700,
                    }}
                  >
                    {compactFooterActions ? <SearchIcon /> : <ButtonContentWithShortcut shortcut="F8">Nueva venta</ButtonContentWithShortcut>}
                  </Button>
                </Tooltip>
              )}
            </Box>
            <Box sx={{ display: 'flex', gap: isSmallScreen ? 0.75 : 1, flexWrap: 'wrap', justifyContent: { xs: 'stretch', md: 'flex-end' } }}>
              <Tooltip title="Cotizar" disableHoverListener={!compactFooterActions}>
                <Button
                  variant="outlined"
                  size="medium"
                  startIcon={compactFooterActions ? undefined : <DescriptionOutlinedIcon />}
                  onClick={prepararCotizacion}
                  disabled={loading || guardandoCotizacion || carrito.length === 0 || carritoInvalido}
                  sx={{
                    minHeight: 46,
                    minWidth: compactFooterActions ? 52 : 132,
                    px: compactFooterActions ? 0 : 1.8,
                    borderRadius: 2,
                    fontWeight: 700,
                  }}
                >
                  {compactFooterActions ? <DescriptionOutlinedIcon /> : 'Cotizar'}
                </Button>
              </Tooltip>
              <Tooltip title="Apartar" disableHoverListener={!compactFooterActions}>
                <Button
                  variant="outlined"
                  size="medium"
                  startIcon={compactFooterActions ? undefined : <BookmarkBorderIcon />}
                  onClick={prepararApartar}
                  disabled={loading || carrito.length === 0 || carritoInvalido}
                  sx={{
                    minHeight: 46,
                    minWidth: compactFooterActions ? 52 : 132,
                    px: compactFooterActions ? 0 : 1.8,
                    borderRadius: 2,
                    fontWeight: 700,
                  }}
                >
                  {compactFooterActions ? <BookmarkBorderIcon /> : 'Apartar'}
                </Button>
              </Tooltip>
              <Tooltip title="Cobrar venta (F4)" disableHoverListener={!compactFooterActions}>
                <Button
                  variant="contained"
                  size="medium"
                  startIcon={compactFooterActions ? undefined : <PaymentsIcon />}
                  onClick={() => void prepararCobro()}
                  disabled={loading || checkingCaja || carrito.length === 0 || !cajaAbierta || carritoInvalido}
                  sx={{
                    minHeight: 48,
                    minWidth: compactFooterActions ? 56 : 196,
                    px: compactFooterActions ? 0 : 2.2,
                    borderRadius: 2,
                    fontWeight: 800,
                  }}
                >
                  {compactFooterActions ? <PaymentsIcon /> : (isSmallScreen ? 'Cobrar' : <ButtonContentWithShortcut shortcut="F4">Cobrar venta</ButtonContentWithShortcut>)}
                </Button>
              </Tooltip>
            </Box>
          </Box>
        </Box>
      </Paper>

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
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenEspera(false)} color="inherit">Cancelar</Button>
          <Button variant="contained" onClick={handleGuardarEnEspera} disabled={esperaDisabled}>
            <ButtonContentWithShortcut shortcut="F10">Confirmar</ButtonContentWithShortcut>
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openRecuperar} onClose={loading ? undefined : () => setOpenRecuperar(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Tickets en espera</DialogTitle>
        <DialogContent sx={{ gap: 2, pt: 1 }}>
          {ticketsEnEspera.length === 0 ? (
            <Typography color="text.secondary">No hay tickets en espera.</Typography>
          ) : (
            <List>
              {ticketsEnEspera.map((ticket) => (
                <ListItemButton key={ticket.id} onClick={() => handleRecuperarTicket(ticket)}>
                  <ListItemText
                    primary={ticket.referencia}
                    secondary={`${new Date(ticket.id).toLocaleTimeString()} · Total: ${formatMoney(ticket.total)}`}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setOpenRecuperar(false)}>Cerrar</Button>
        </DialogActions>
      </Dialog>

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
          <TextField
            size="small"
            label="Cantidad"
            type="number"
            value={ventaRapidaCantidad}
            onChange={(e) => setVentaRapidaCantidad(e.target.value)}
            slotProps={{ htmlInput: { min: 0.01, step: '0.01' } }}
          />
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
        <DialogTitle>Autorizar artículo diverso</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Alert severity="warning">
            El ticket rebasa el tope permitido para artículo diverso en mostrador. Se requiere autorización de ADMIN o SUPERADMIN.
          </Alert>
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
              autorizadorDiversoBusqueda.trim().length < 2
                ? 'Escribe al menos 2 letras para buscar autorizador'
                : 'No se encontraron autorizadores'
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
          <TextField
            label="Contraseña o PIN"
            type="password"
            value={autorizadorDiversoClave}
            onChange={(event) => setAutorizadorDiversoClave(event.target.value)}
          />
          <TextField
            label="Motivo de autorización"
            value={motivoAutorizacionDiverso}
            onChange={(event) => setMotivoAutorizacionDiverso(event.target.value)}
            helperText="Ej. Venta rápida de material suelto no catalogado."
            multiline
            minRows={2}
          />
          <Typography variant="caption" color="text.secondary">
            Línea mayor de diverso: {formatMoney(resumenArticulosDiversos.lineaMaxima)} · Total diverso en ticket: {formatMoney(resumenArticulosDiversos.total)}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenAutorizacionDiverso(false)} color="inherit">
            Cancelar
          </Button>
          <AsyncButton
            variant="contained"
            onClick={() => {
              setOpenAutorizacionDiverso(false);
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

      <Dialog open={openCotizacion} onClose={guardandoCotizacion ? undefined : cerrarCotizacion} maxWidth="md" fullWidth>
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
              label="Precio para cotizar"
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

      <Dialog open={openApartar} onClose={guardandoApartado ? undefined : () => setOpenApartar(false)} maxWidth="sm" fullWidth>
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
                setApartarClienteBusqueda(newValue ? newValue.nombre : '');
              }}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options) => options}
              loading={apartarResolviendoClientes}
              noOptionsText="Escribe al menos 2 letras para buscar cliente"
              renderInput={(params) => (
                <TextField {...params} label="Cliente (opcional)" placeholder="Buscar cliente registrado..." />
              )}
              fullWidth
            />
            <TextField
              label="Anticipo"
              type="number"
              value={apartarAnticipo}
              onChange={(e) => setApartarAnticipo(e.target.value)}
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
              helperText={`Total del carrito: ${formatMoney(
                carrito.reduce(
                  (s, r) =>
                    s +
                    calcularCantidadBase(Number(r.cantidad || 0), r.presentacion, r.cajaInner, r.cajaMaster) *
                      Number(r.precioVenta || 0),
                  0,
                ),
              )}`}
              fullWidth
            />
            <TextField
              label="Vencimiento (opcional)"
              type="date"
              value={apartarVencimiento}
              onChange={(e) => setApartarVencimiento(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              fullWidth
            />
            <Typography variant="body2" color="text.secondary">
              {carrito.length} producto(s) en el apartado
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenApartar(false)} disabled={guardandoApartado} color="inherit">Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={() => void handleGuardarApartado()}
            disabled={guardandoApartado}
            loading={guardandoApartado}
            loadingText="Guardando apartado..."
          >
            Guardar apartado
          </AsyncButton>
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
                <Typography variant="caption" color="text.secondary">Precio venta:</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>${(productoInfo.precioVenta ?? 0).toFixed(2)}</Typography>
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

      <Dialog open={openCobrar} onClose={loading ? undefined : () => setOpenCobrar(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ pb: 1 }}>Cobrar venta</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'primary.main', bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(25,118,210,0.08)' : 'rgba(25,118,210,0.04)', textAlign: 'center' }}>
            <Typography variant="caption" color="text.secondary">Total a cobrar</Typography>
            <Typography variant="h4" sx={{ fontWeight: 900, color: 'primary.main' }}>{formatMoney(total)}</Typography>
          </Paper>

          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>Forma de pago</Typography>
          <ToggleButtonGroup
            value={metodoPago}
            exclusive
            onChange={(_, value) => { if (value) { setMetodoPago(value); if (value !== 'EFECTIVO') setVueltoExacto(false); } }}
            fullWidth
            size="small"
          >
            <ToggleButton value="EFECTIVO"><Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><MoneyIcon fontSize="small" />Efectivo</Box></ToggleButton>
            <ToggleButton value="TARJETA"><Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><CreditCardIcon fontSize="small" />Tarjeta</Box></ToggleButton>
            <ToggleButton value="TRANSFERENCIA"><Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><AccountBalanceIcon fontSize="small" />Transf.</Box></ToggleButton>
            {canUseCredito && <ToggleButton value="CREDITO"><Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><PaymentsIcon fontSize="small" />Crédito</Box></ToggleButton>}
          </ToggleButtonGroup>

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
              const disponible = fromCents(toCents(option.limiteCredito) - toCents(option.saldoDeudor));
              const sinCredito = option.limiteCredito <= 0 || disponible <= 0;
              return (
                <li {...props} key={option.id}>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, width: '100%' }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {option.nombre}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {option.tipoCliente && option.tipoCliente !== 'CONSUMIDOR' ? option.tipoCliente + ' · ' : ''}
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
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>Cobro</Typography>
              <TextField
                size="small"
                label="Efectivo recibido"
                type="number"
                value={vueltoExacto ? String(total) : efectivoRecibido}
                onChange={(e) => setEfectivoRecibido(e.target.value)}
                disabled={vueltoExacto}
                inputRef={efectivoInputRef}
                error={!vueltoExacto && (efectivoFormatoInvalido || cambio < 0)}
                helperText={
                  !vueltoExacto && efectivoFormatoInvalido
                    ? 'Usa máximo 2 decimales.'
                    : !vueltoExacto && cambio < 0
                      ? 'Efectivo insuficiente.'
                      : ' '
                }
                slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
              />
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <TextField size="small" label="Cambio" value={formatMoney(vueltoExacto ? 0 : Math.max(cambio, 0))} disabled sx={{ flex: 1 }} />
                <FormControlLabel control={<Checkbox checked={vueltoExacto} onChange={(e) => { setVueltoExacto(e.target.checked); if (e.target.checked) setEfectivoRecibido(String(total)); }} />} label="Cambio exacto" sx={{ whiteSpace: 'nowrap' }} />
              </Box>
            </>
          )}
        </DialogContent>
        <DialogActions>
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

      <Dialog open={openConfirmarVenta} onClose={loading ? undefined : () => setOpenConfirmarVenta(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
          <ReceiptLongIcon color="primary" />
          Confirmar venta
        </DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <DialogContentText>
            Antes de registrar la venta, confirma que el método de pago y el total sean correctos.
          </DialogContentText>
          <Paper
            elevation={0}
            sx={{
              p: 1.5,
              borderRadius: 1.5,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.default',
            }}
          >
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, mb: 0.75 }}>
              <Typography variant="body2" color="text.secondary">Método</Typography>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>{metodoPago}</Typography>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
              <Typography variant="body2" color="text.secondary">Total</Typography>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>{formatMoney(total)}</Typography>
            </Box>
          </Paper>
          <FormControlLabel
            control={
              <Checkbox
                checked={recordarConfirmacionVenta}
                onChange={(event) => setRecordarConfirmacionVenta(event.target.checked)}
              />
            }
            label="Recordar mi elección durante esta sesión"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenConfirmarVenta(false)} disabled={loading}>Revisar</Button>
          <AsyncButton
            variant="contained"
            onClick={() => {
              setOpenConfirmarVenta(false);
              void confirmarCobro(true);
            }}
            loading={loading}
            loadingText="Registrando..."
          >
            <ButtonContentWithShortcut shortcut="F10">Proceder con la venta</ButtonContentWithShortcut>
          </AsyncButton>
        </DialogActions>
      </Dialog>

      {productoAgotado && (
        <StockAgotadoModal
          open={openStockAgotado}
          onClose={() => setOpenStockAgotado(false)}
          productoDescripcion={productoAgotado.descripcion}
          productoCodigo={productoAgotado.codigoProveedor}
          alternativas={alternativas}
          onAgregar={handleAgregarAlternativa}
        />
      )}

    </Box>
  );
}






