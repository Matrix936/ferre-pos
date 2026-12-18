import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  Checkbox,
  Divider,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { AddShoppingCartOutlined, Delete as DeleteIcon, DescriptionOutlined as DescriptionOutlinedIcon, HelpOutlineOutlined as HelpOutlineIcon, InfoOutlined as InfoOutlinedIcon, Save as SaveIcon, UploadFile as UploadFileIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { ProductoInventario, RegistrarCompraPayload } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { PresentacionSelector, calcularCantidadBase, type Presentacion } from '../../shared/components/PresentacionSelector';
import { CuentasPorPagarModal } from './CuentasPorPagarModal';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { TablePager } from '../../shared/components/TablePager';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { buildEscposLogoRaster } from '../../ventas/utils/escposLogo';
import { addIvaToSubtotal, precioSinIva, splitIvaIncluded } from '../../utils/iva';
import { formatMoney, parseMoneyInput } from '../../utils/money';

interface CompraRow {
  productoId: string;
  codigoProveedor?: string;
  codigoBarras?: string;
  descripcion: string;
  marca: string;
  marcaId: string;
  categoria: string;
  categoriaId: string;
  unidad: string;
  unidadId: string;
  unidadBase?: string;
  unidadVenta?: string;
  factorConversion?: number;
  cantidad: string;
  precioCostoPactado: string;
  subtotalCsv?: number;
  caducidadChecked: boolean;
  ultimaFechaIngreso: string;
  fechaCaducidad: string;
  cajaInner: number;
  cajaMaster: number;
  presentacion: Presentacion;
}

const QUANTITY_PATTERN = /^\d+(\.\d{0,3})?$/;
const MONEY_PATTERN = /^\d+(\.\d{0,2})?$/;

const cleanUnitLabel = (value?: string, fallback = 'Unidad') => {
  const normalized = (value || '').trim();
  return normalized.length > 0 ? normalized : fallback;
};

const isDimensionalCompra = (row: Pick<CompraRow, 'unidadBase' | 'unidadVenta' | 'factorConversion'>) => {
  const factor = Number(row.factorConversion || 1);
  const unidadBase = cleanUnitLabel(row.unidadBase, '');
  const unidadVenta = cleanUnitLabel(row.unidadVenta, '');
  return factor > 1.0001 && unidadBase.length > 0 && unidadVenta.length > 0 && unidadBase.toLowerCase() !== unidadVenta.toLowerCase();
};

const resolveCompraUnits = (producto: Pick<ProductoInventario, 'unidad' | 'unidadCompra' | 'unidadVenta' | 'factorConversion'>) => {
  const unidadInventario = cleanUnitLabel(producto.unidad, 'Unidad');
  const unidadVenta = cleanUnitLabel(producto.unidadVenta, unidadInventario);
  const unidadCompra = cleanUnitLabel(producto.unidadCompra, unidadInventario);
  const factor = Number(producto.factorConversion || 1);
  const isDimensional =
    factor > 1.0001 && unidadCompra.length > 0 && unidadVenta.length > 0 && unidadCompra.toLowerCase() !== unidadVenta.toLowerCase();

  return {
    unidadBase: isDimensional ? unidadCompra : unidadInventario,
    unidadVenta: isDimensional ? unidadVenta : unidadInventario,
    factorConversion: isDimensional ? factor : 1,
  };
};

const formatQuantityInput = (value: number) => {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(3).replace(/\.?0+$/, '');
};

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
  capturaCostoBase?: 'CON_IVA' | 'SIN_IVA';
  acreditaIva?: boolean;
  actualizadoAt: string;
}

interface OrdenCompraRecepcionOption {
  id: string;
  sucursalId: string;
  sucursalNombre: string;
  proveedorId: string;
  proveedorNombre: string;
  fecha: string;
  estado: string;
  totalItems: number;
  totalEstimado: number;
  comprasGeneradas: number;
}

interface OrdenCompraRecepcionDetalle {
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  marca: string;
  marcaId: string;
  categoria: string;
  categoriaId: string;
  unidad: string;
  unidadId: string;
  cantidadConfirmada: number;
  cantidadRecibida: number;
  cantidadPendiente: number;
  precioCostoSugerido: number;
  costoPromedioSugerido: number;
  cajaInner: number;
  cajaMaster: number;
}

interface OrdenCompraRecepcionPayload {
  id: string;
  sucursalId: string;
  sucursalNombre: string;
  proveedorId: string;
  proveedorNombre: string;
  fecha: string;
  estado: string;
  observaciones: string;
  totalEstimado: number;
  detalles: OrdenCompraRecepcionDetalle[];
}

interface ArchivoPedidoSeleccionado {
  filePath: string;
  fileName: string;
}

interface CsvCompraTruperPreview {
  pedidoNumero: string;
  fecha: string;
  ordenNumero: string;
  productoId: string | null;
  codigoProveedor: string;
  descripcionCsv: string;
  descripcionBd: string | null;
  marca: string | null;
  marcaId: string | null;
  categoria: string | null;
  categoriaId: string | null;
  unidad: string | null;
  unidadId: string | null;
  unidadCompra: string | null;
  unidadVenta: string | null;
  factorConversion: number | null;
  cajaInner: number | null;
  cajaMaster: number | null;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  precioUnitarioConIva?: number | null;
  subtotalConIva?: number | null;
  encontrado: boolean;
}

interface TruperXmlImportResult {
  items: CsvCompraTruperPreview[];
  subtotalSinIva: number;
  totalConIva: number;
}

interface CompraConfigGeneral {
  ivaPorcentaje?: number;
}

export function NuevaCompra() {
  const { user } = useAuth();
  const { proveedores, sucursales } = useCatalogos();
  const { logo } = useConfig();
  const [searchParams, setSearchParams] = useSearchParams();
  const [productosBusqueda, setProductosBusqueda] = useState<ProductoInventario[]>([]);
  const [detalle, setDetalle] = useState<CompraRow[]>([]);
  const [search, setSearch] = useState('');
  const [proveedorId, setProveedorId] = useState('');
  const [proveedorBusqueda, setProveedorBusqueda] = useState('');
  const [condicionPago, setCondicionPago] = useState('CONTADO');
  const [selectedSucursalId, setSelectedSucursalId] = useState(user?.sucursalId ?? '');
  const [fechaVencimientoPersonalizada, setFechaVencimientoPersonalizada] = useState('');
  const [openCuentasPorPagar, setOpenCuentasPorPagar] = useState(false);
  const [loadingAction, setLoadingAction] = useState<'compra' | 'cotizacion' | null>(null);
  const [ordenesPendientes, setOrdenesPendientes] = useState<OrdenCompraRecepcionOption[]>([]);
  const [loadingOrdenesPendientes, setLoadingOrdenesPendientes] = useState(false);
  const [ordenReabastoCargada, setOrdenReabastoCargada] = useState<OrdenCompraRecepcionPayload | null>(null);
  const [loadingOrdenReabasto, setLoadingOrdenReabasto] = useState(false);
  const [csvTruperPreview, setCsvTruperPreview] = useState<CsvCompraTruperPreview[]>([]);
  const [csvTruperFileName, setCsvTruperFileName] = useState('');
  const [csvTruperFilePath, setCsvTruperFilePath] = useState('');
  const [csvTruperIsXml, setCsvTruperIsXml] = useState(false);
  const [csvPreciosConIva, setCsvPreciosConIva] = useState(false);
  const [capturaCostoBaseEmpresa, setCapturaCostoBaseEmpresa] = useState<'CON_IVA' | 'SIN_IVA'>('CON_IVA');
  const [compraCostoBaseOverride, setCompraCostoBaseOverride] = useState<'CON_IVA' | 'SIN_IVA' | null>(null);
  const [csvTruperSubtotalSinIva, setCsvTruperSubtotalSinIva] = useState(0);
  const [csvTruperTotalConIva, setCsvTruperTotalConIva] = useState(0);
  const [ivaPorcentajeCompra, setIvaPorcentajeCompra] = useState(16);
  const [detalleSearch, setDetalleSearch] = useState('');
  const [openCsvTruperPreview, setOpenCsvTruperPreview] = useState(false);
  const [loadingCsvTruper, setLoadingCsvTruper] = useState(false);
  const [productoInfo, setProductoInfo] = useState<ProductoInventario | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const loading = loadingAction !== null;
  const registrarLockRef = useRef(false);
  const compraOperacionIdRef = useRef(crypto.randomUUID());
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const sucursalCompraId = isSuperAdmin ? selectedSucursalId : user?.sucursalId ?? '';
  const searchDebounced = useDebouncedValue(search, 300);
  const proveedoresFiltrados = useMemo(() => {
    const query = proveedorBusqueda.trim().toLowerCase();
    if (query.length < 2) return [];
    return proveedores
      .filter((proveedor) => proveedor.nombre.toLowerCase().includes(query))
      .slice(0, 20);
  }, [proveedorBusqueda, proveedores]);
  const proveedorSeleccionado = useMemo(
    () => proveedores.find((proveedor) => proveedor.id === proveedorId) ?? null,
    [proveedorId, proveedores],
  );

  useEffect(() => {
    if (!selectedSucursalId && sucursales.length > 0) {
      setSelectedSucursalId(user?.sucursalId || sucursales[0].id);
    }
  }, [selectedSucursalId, sucursales, user?.sucursalId]);

  const compraCostoBase = compraCostoBaseOverride ?? capturaCostoBaseEmpresa;

  useEffect(() => {
    let active = true;
    invoke<EmpresaConfigFiscal | null>('get_empresa_config')
      .then((config) => {
        if (!active || !config) return;
        setCapturaCostoBaseEmpresa(config.capturaCostoBase === 'SIN_IVA' ? 'SIN_IVA' : 'CON_IVA');
      })
      .catch(() => {
        if (active) setCapturaCostoBaseEmpresa('CON_IVA');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!sucursalCompraId) {
      setOrdenesPendientes([]);
      return;
    }
    let active = true;
    setLoadingOrdenesPendientes(true);
    invoke<OrdenCompraRecepcionOption[]>('get_ordenes_compra_pendientes_recepcion', {
      sucursalId: sucursalCompraId,
    })
      .then((data) => {
        if (!active) return;
        setOrdenesPendientes(data ?? []);
      })
      .catch((error) => {
        if (!active) return;
        console.error('Error cargando órdenes pendientes:', error);
        setOrdenesPendientes([]);
      })
      .finally(() => {
        if (active) setLoadingOrdenesPendientes(false);
      });
    return () => {
      active = false;
    };
  }, [sucursalCompraId]);

  useEffect(() => {
    const query = searchDebounced.trim();
    if (!sucursalCompraId || ordenReabastoCargada || query.length <= 2) {
      setProductosBusqueda([]);
      return;
    }
    let active = true;
    invoke<ProductoInventario[]>('buscar_productos_para_compra', { sucursalId: sucursalCompraId, query, proveedorId: proveedorId || undefined })
      .then((data) => {
        if (active) setProductosBusqueda(data);
      })
      .catch((error) => {
        console.error('Error buscando productos para compra:', error);
        if (active) setProductosBusqueda([]);
      });
    return () => {
      active = false;
    };
  }, [searchDebounced, sucursalCompraId, proveedorId, ordenReabastoCargada]);

  useEffect(() => {
    if (!sucursalCompraId) {
      setIvaPorcentajeCompra(16);
      return;
    }
    let active = true;
    invoke<CompraConfigGeneral>('get_configuracion_general', { sucursalId: sucursalCompraId })
      .then((config) => {
        if (!active) return;
        const next = Number(config.ivaPorcentaje ?? 16);
        setIvaPorcentajeCompra(Number.isFinite(next) ? Math.min(30, Math.max(0, next)) : 16);
      })
      .catch(() => {
        if (active) setIvaPorcentajeCompra(16);
      });
    return () => {
      active = false;
    };
  }, [sucursalCompraId]);

  const total = useMemo(
    () =>
      detalle.reduce((acc, row) => {
        const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
        const costo = Number(row.precioCostoPactado || 0);
        return acc + (row.subtotalCsv ?? (cantidad * costo));
      }, 0),
    [detalle],
  );
  const { subtotalSinIvaCompra, ivaTotalCompra, totalConIvaCompra } = useMemo(() => {
    if (csvTruperTotalConIva > 0) {
      const sub = csvTruperSubtotalSinIva;
      const tot = csvTruperTotalConIva;
      return {
        subtotalSinIvaCompra: sub,
        ivaTotalCompra: Math.max(Math.round((tot - sub) * 100) / 100, 0),
        totalConIvaCompra: tot,
      };
    }
    if (compraCostoBase === 'SIN_IVA') {
      const calc = addIvaToSubtotal(total, ivaPorcentajeCompra);
      return {
        subtotalSinIvaCompra: calc.subtotal,
        ivaTotalCompra: calc.iva,
        totalConIvaCompra: calc.total,
      };
    }
    const calc = splitIvaIncluded(total, ivaPorcentajeCompra);
    return {
      subtotalSinIvaCompra: calc.subtotal,
      ivaTotalCompra: calc.iva,
      totalConIvaCompra: Math.round(total * 100) / 100,
    };
  }, [compraCostoBase, csvTruperSubtotalSinIva, csvTruperTotalConIva, ivaPorcentajeCompra, total]);
  const filteredDetalle = useMemo(() => {
    const q = detalleSearch.trim().toLowerCase();
    if (q.length < 2) return detalle;
    return detalle.filter(
      (row) =>
        row.descripcion.toLowerCase().includes(q) ||
        (row.codigoProveedor ?? '').toLowerCase().includes(q) ||
        (row.codigoBarras ?? '').toLowerCase().includes(q) ||
        row.marca.toLowerCase().includes(q) ||
        row.categoria.toLowerCase().includes(q),
    );
  }, [detalle, detalleSearch]);
  const detallePager = useLocalPagination(filteredDetalle);
  const csvTruperPager = useLocalPagination(csvTruperPreview);
  const detalleValido = detalle.every((row) => {
    const cantidad = row.cantidad.trim();
    const costo = row.precioCostoPactado.trim();
    return (
      QUANTITY_PATTERN.test(cantidad) &&
      MONEY_PATTERN.test(costo) &&
      Number(cantidad) > 0 &&
      Number(costo) > 0
    );
  });
  const [modalCaducidad, setModalCaducidad] = useState<{
    row: CompraRow;
    ingreso: string;
    caducidad: string;
    index: number;
  } | null>(null);
  const skippedAutoLoadOrderIdRef = useRef<string | null>(null);
  const csvTruperEncontrados = useMemo(
    () => csvTruperPreview.filter((row) => row.encontrado && row.productoId).length,
    [csvTruperPreview],
  );
  const csvTruperNoEncontrados = csvTruperPreview.length - csvTruperEncontrados;

  const loadOrdenReabasto = async (ordenId: string) => {
    const cleanId = ordenId.trim();
    if (!cleanId) return;
    setLoadingOrdenReabasto(true);
    try {
      const payload = await invoke<OrdenCompraRecepcionPayload>('get_orden_compra_para_compra', {
        ordenId: cleanId,
      });
      setOrdenReabastoCargada(payload);
      setProveedorId(payload.proveedorId);
      setProveedorBusqueda(payload.proveedorNombre);
      if (payload.sucursalId) {
        setSelectedSucursalId(payload.sucursalId);
      }
      setDetalle(
        payload.detalles.map((row) => ({
          productoId: row.productoId,
          codigoProveedor: row.codigoProveedor,
          descripcion: row.descripcion,
          marca: row.marca,
          marcaId: row.marcaId,
          categoria: row.categoria,
          categoriaId: row.categoriaId,
          unidad: row.unidad,
          unidadId: row.unidadId,
          unidadBase: row.unidad,
          unidadVenta: row.unidad,
          factorConversion: 1,
          cantidad: row.cantidadPendiente.toFixed(3).replace(/\.000$/, ''),
          precioCostoPactado: (() => {
            const costoConIva = Number(row.precioCostoSugerido || row.costoPromedioSugerido || 0);
            if (capturaCostoBaseEmpresa === 'SIN_IVA') {
              return precioSinIva(costoConIva, ivaPorcentajeCompra).toFixed(2);
            }
            return String(costoConIva);
          })(),
          caducidadChecked: false,
          ultimaFechaIngreso: '',
          fechaCaducidad: '',
          cajaInner: row.cajaInner ?? 0,
          cajaMaster: row.cajaMaster ?? 0,
          presentacion: 'unidad',
        })),
      );
      setSearch('');
      setProductosBusqueda([]);
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.set('ordenId', cleanId);
        return next;
      }, { replace: true });
      showFeedback('Orden de reabasto cargada en compras. Ajusta cantidades y costos reales antes de recibir.');
    } catch (error) {
      const errorMessage = String(error);
      if (
        skippedAutoLoadOrderIdRef.current === cleanId &&
        errorMessage.includes('La orden ya no tiene cantidades pendientes por recibir.')
      ) {
        setSearchParams((current) => {
          const next = new URLSearchParams(current);
          next.delete('ordenId');
          return next;
        }, { replace: true });
        return;
      }
      showFeedback(`No se pudo cargar la orden: ${errorMessage}`, 'error');
    } finally {
      setLoadingOrdenReabasto(false);
    }
  };

  const clearOrdenReabasto = () => {
    const currentOrderId = ordenReabastoCargada?.id || searchParams.get('ordenId')?.trim() || '';
    skippedAutoLoadOrderIdRef.current = currentOrderId || null;
    setOrdenReabastoCargada(null);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('ordenId');
      return next;
    }, { replace: true });
  };

  useEffect(() => {
    const ordenId = searchParams.get('ordenId')?.trim() ?? '';
    if (!ordenId) {
      skippedAutoLoadOrderIdRef.current = null;
      return;
    }
    if (skippedAutoLoadOrderIdRef.current === ordenId) return;
    if (ordenReabastoCargada?.id === ordenId || loadingOrdenReabasto) return;
    void loadOrdenReabasto(ordenId);
  }, [loadingOrdenReabasto, ordenReabastoCargada?.id, searchParams]);

  const parseCsvPreviewWithMode = async (filePath: string, preciosConIva: boolean) => {
    const preview = await invoke<CsvCompraTruperPreview[]>('parse_csv_compra_truper', {
      path: filePath,
      sucursalId: sucursalCompraId,
      preciosConIva,
    });
    if (!preview.length) {
      showFeedback('El archivo no contiene renglones útiles para importar.', 'warning');
      return false;
    }
    setCsvTruperPreview(preview);
    const subtotalSinIva = Math.round(preview.reduce((s, r) => s + r.subtotal, 0) * 100) / 100;
    const totalConIva = Math.round(
      preview.reduce((s, r) => s + (r.subtotalConIva ?? r.subtotal), 0) * 100,
    ) / 100;
    setCsvTruperSubtotalSinIva(subtotalSinIva);
    setCsvTruperTotalConIva(totalConIva);
    return true;
  };

  const handleImportarCsvTruper = async () => {
    if (loadingCsvTruper || loading || ordenReabastoCargada) return;
    setLoadingCsvTruper(true);
    try {
      const selected = await invoke<ArchivoPedidoSeleccionado | null>('seleccionar_archivo_pedido_truper');
      if (!selected) return;
      const isXml = selected.fileName.toLowerCase().endsWith('.xml');
      setCsvTruperFilePath(selected.filePath);
      setCsvTruperIsXml(isXml);
      if (isXml) {
        const result = await invoke<TruperXmlImportResult>('parse_xml_compra_truper', {
          path: selected.filePath,
        });
        if (!result.items.length) {
          showFeedback('El archivo no contiene renglones útiles para importar.', 'warning');
          return;
        }
        setCsvTruperFileName(selected.fileName);
        setCsvTruperPreview(result.items);
        setCsvPreciosConIva(false);
        setCsvTruperSubtotalSinIva(result.subtotalSinIva);
        setCsvTruperTotalConIva(result.totalConIva);
        csvTruperPager.resetPage();
        setOpenCsvTruperPreview(true);
      } else {
        const proveedorActivo =
          proveedores.find((p) => p.id === proveedorId) ??
          proveedores.find((p) => p.nombre.toLowerCase().includes('truper'));
        const defaultConIva = Boolean(proveedorActivo?.preciosCsvConIva ?? false);
        setCsvPreciosConIva(defaultConIva);
        setCsvTruperFileName(selected.fileName);
        const ok = await parseCsvPreviewWithMode(selected.filePath, defaultConIva);
        if (!ok) return;
        csvTruperPager.resetPage();
        setOpenCsvTruperPreview(true);
      }
    } catch (error) {
      showFeedback(`No se pudo analizar el pedido Truper: ${error}`, 'error');
    } finally {
      setLoadingCsvTruper(false);
    }
  };

  const handleChangeCsvPreciosConIva = async (nextConIva: boolean) => {
    setCsvPreciosConIva(nextConIva);
    if (!csvTruperFilePath || csvTruperIsXml) return;
    setLoadingCsvTruper(true);
    try {
      await parseCsvPreviewWithMode(csvTruperFilePath, nextConIva);
    } catch (error) {
      showFeedback(`No se pudo recalcular el pedido CSV: ${error}`, 'error');
    } finally {
      setLoadingCsvTruper(false);
    }
  };

  const closeCsvTruperPreview = () => {
    if (loadingCsvTruper) return;
    setOpenCsvTruperPreview(false);
    setCsvTruperPreview([]);
    setCsvTruperFileName('');
    setCsvTruperFilePath('');
    setCsvTruperIsXml(false);
  };

  const buildCompraRowFromCsv = (row: CsvCompraTruperPreview, useConIva: boolean): CompraRow | null => {
    if (!row.productoId) return null;
    const unidadInventario = cleanUnitLabel(row.unidad ?? undefined, 'Unidad');
    const unidadVenta = cleanUnitLabel(row.unidadVenta ?? undefined, unidadInventario);
    const unidadCompra = cleanUnitLabel(row.unidadCompra ?? undefined, unidadInventario);
    const factor = Number(row.factorConversion || 1);
    const isDimensional =
      factor > 1.0001 &&
      unidadCompra.length > 0 &&
      unidadVenta.length > 0 &&
      unidadCompra.toLowerCase() !== unidadVenta.toLowerCase();
    const precioUnit = useConIva ? (row.precioUnitarioConIva ?? row.precioUnitario) : row.precioUnitario;
    const subtotalRow = useConIva ? (row.subtotalConIva ?? row.subtotal) : row.subtotal;

    return {
      productoId: row.productoId,
      codigoProveedor: row.codigoProveedor,
      descripcion: row.descripcionBd || row.descripcionCsv,
      marca: row.marca || '',
      marcaId: row.marcaId || '',
      categoria: row.categoria || '',
      categoriaId: row.categoriaId || '',
      unidad: unidadInventario,
      unidadId: row.unidadId || '',
      unidadBase: isDimensional ? unidadCompra : unidadInventario,
      unidadVenta: isDimensional ? unidadVenta : unidadInventario,
      factorConversion: isDimensional ? factor : 1,
      cantidad: formatQuantityInput(row.cantidad),
      precioCostoPactado: precioUnit.toFixed(2),
      subtotalCsv: subtotalRow,
      caducidadChecked: false,
      ultimaFechaIngreso: '',
      fechaCaducidad: '',
      cajaInner: Number(row.cajaInner ?? 0),
      cajaMaster: Number(row.cajaMaster ?? 0),
      presentacion: 'unidad',
    };
  };

  const invalidateImportedTaxTotals = () => {
    setCsvTruperSubtotalSinIva(0);
    setCsvTruperTotalConIva(0);
    setCompraCostoBaseOverride(null);
  };

  const confirmarImportacionCsvTruper = async () => {
    const matchedRows = csvTruperPreview.filter((row) => row.encontrado && row.productoId);
    if (matchedRows.length === 0) {
      showFeedback('No hay productos encontrados para importar a la compra.', 'warning');
      return;
    }

    const confirmed = await confirmAction({
      title: 'Importar pedido Truper',
      message: `Se agregarán ${matchedRows.length} renglón(es) al detalle de compra.${csvTruperNoEncontrados > 0 ? ` ${csvTruperNoEncontrados} no coincidieron con tu catálogo y se omitirán.` : ''}`,
      confirmText: 'Importar',
    });
    if (!confirmed) return;

    const useConIva = !csvTruperIsXml && csvPreciosConIva;
    setCompraCostoBaseOverride(useConIva ? 'CON_IVA' : 'SIN_IVA');

    const truper = proveedores.find((p) => p.nombre.toLowerCase().includes('truper'));
    const proveedorDestino = proveedores.find((p) => p.id === proveedorId) ?? truper;
    if (!csvTruperIsXml && proveedorDestino && Boolean(proveedorDestino.preciosCsvConIva ?? false) !== csvPreciosConIva) {
      await invoke('actualizar_proveedor_precios_csv_con_iva', {
        proveedorId: proveedorDestino.id,
        preciosCsvConIva: csvPreciosConIva,
      }).catch(() => {});
    }

    setDetalle((prev) => {
      const next = [...prev];
      for (const previewRow of matchedRows) {
        const compraRow = buildCompraRowFromCsv(previewRow, useConIva);
        if (!compraRow) continue;
        const existingIndex = next.findIndex((item) => item.productoId === compraRow.productoId);
        if (existingIndex >= 0) {
          const current = next[existingIndex];
          const currentBaseQty = calcularCantidadBase(
            Number(current.cantidad || 0),
            current.presentacion,
            current.cajaInner,
            current.cajaMaster,
          );
          next[existingIndex] = {
            ...current,
            cantidad: formatQuantityInput(currentBaseQty + previewRow.cantidad),
            precioCostoPactado: compraRow.precioCostoPactado,
            subtotalCsv:
              (current.subtotalCsv ??
                (
                  calcularCantidadBase(
                    Number(current.cantidad || 0),
                    current.presentacion,
                    current.cajaInner,
                    current.cajaMaster,
                  ) * Number(current.precioCostoPactado || 0)
                )) + (compraRow.subtotalCsv ?? previewRow.subtotal),
            presentacion: 'unidad',
            unidad: compraRow.unidad,
            unidadId: compraRow.unidadId,
            unidadBase: compraRow.unidadBase,
            unidadVenta: compraRow.unidadVenta,
            factorConversion: compraRow.factorConversion,
            cajaInner: compraRow.cajaInner,
            cajaMaster: compraRow.cajaMaster,
          };
        } else {
          next.push(compraRow);
        }
      }
      return next;
    });

    setOpenCsvTruperPreview(false);
    setCsvTruperPreview([]);
    setCsvTruperFileName('');
    setSearch('');
    setProductosBusqueda([]);

    if (csvTruperNoEncontrados > 0) {
      showFeedback(
        `Pedido Truper importado. ${matchedRows.length} renglón(es) agregados y ${csvTruperNoEncontrados} omitidos por no existir en catálogo.`,
        'warning',
      );
    } else {
      showFeedback(`Pedido Truper importado correctamente. ${matchedRows.length} renglón(es) agregados.`);
    }

    if (truper) {
      setProveedorId(truper.id);
      setProveedorBusqueda(truper.nombre);
    }
  };

  const addProducto = (producto: ProductoInventario) => {
    if (ordenReabastoCargada) return;
    const exists = detalle.some((row) => row.productoId === producto.id);
    if (exists) return;
    const unidades = resolveCompraUnits(producto);
    invalidateImportedTaxTotals();
    setDetalle((prev) => [
      ...prev,
      {
        productoId: producto.id,
        codigoProveedor: producto.codigoProveedor,
        codigoBarras: producto.codigoBarras,
        descripcion: producto.descripcion,
        marca: producto.marca,
        marcaId: producto.marcaId,
        categoria: producto.categoria,
        categoriaId: producto.categoriaId,
        unidad: producto.unidad,
        unidadId: producto.unidadId,
        unidadBase: unidades.unidadBase,
        unidadVenta: unidades.unidadVenta,
        factorConversion: unidades.factorConversion,
        cantidad: '1',
        precioCostoPactado: (() => {
          const costoConIva = Number(producto.precioCosto ?? 0);
          if (compraCostoBase === 'SIN_IVA') {
            return precioSinIva(costoConIva, ivaPorcentajeCompra).toFixed(2);
          }
          return String(costoConIva);
        })(),
        subtotalCsv: undefined,
        caducidadChecked: false,
        ultimaFechaIngreso: '',
        fechaCaducidad: '',
        cajaInner: producto.cajaInner ?? 0,
        cajaMaster: producto.cajaMaster ?? 0,
        presentacion: 'unidad',
      },
    ]);
  };

  const updateRow = (productoId: string, field: 'cantidad' | 'precioCostoPactado', value: string) => {
    invalidateImportedTaxTotals();
    setDetalle((prev) =>
      prev.map((row) =>
        row.productoId === productoId
          ? { ...row, [field]: value, subtotalCsv: undefined }
          : row,
      ),
    );
  };

  const updatePresentacion = (productoId: string, presentacion: Presentacion) => {
    invalidateImportedTaxTotals();
    setDetalle((prev) => prev.map((row) => (row.productoId === productoId ? { ...row, presentacion } : row)));
  };

  const openCaducidadModal = (row: CompraRow, index: number) => {
    const todayStr = new Date().toISOString().split('T')[0];
    setModalCaducidad({
      row,
      index,
      ingreso: row.ultimaFechaIngreso || todayStr,
      caducidad: row.fechaCaducidad || '',
    });
  };

  const saveCaducidadModal = () => {
    if (!modalCaducidad) return;
    const { index, ingreso, caducidad } = modalCaducidad;
    setDetalle((prev) =>
      prev.map((r, i) =>
        i === index
          ? { ...r, caducidadChecked: true, ultimaFechaIngreso: ingreso, fechaCaducidad: caducidad }
          : r,
      ),
    );
    setModalCaducidad(null);
  };

  const toggleCaducidadCheck = (row: CompraRow) => {
    if (row.caducidadChecked) {
      setDetalle((prev) =>
        prev.map((r) => (r.productoId === row.productoId ? { ...r, caducidadChecked: false } : r)),
      );
    } else {
      const index = detalle.findIndex((r) => r.productoId === row.productoId);
      if (index >= 0) openCaducidadModal(row, index);
    }
  };

  const removeRow = (productoId: string) => {
    invalidateImportedTaxTotals();
    setDetalle((prev) => prev.filter((row) => row.productoId !== productoId));
  };

  const handleVerInfo = async (row: CompraRow) => {
    if (!sucursalCompraId) {
      showFeedback('Selecciona una sucursal para consultar el detalle del producto.', 'warning');
      return;
    }
    setLoadingInfo(true);
    try {
      const query = row.codigoProveedor?.trim() || row.descripcion;
      const resultados = await invoke<ProductoInventario[]>('buscar_productos_para_compra', {
        sucursalId: sucursalCompraId,
        query,
      });
      const producto =
        resultados.find((item) => item.id === row.productoId) ??
        resultados.find((item) => item.codigoProveedor === row.codigoProveedor) ??
        null;
      if (!producto) {
        showFeedback('No se encontró el producto en el inventario de la sucursal seleccionada.', 'warning');
        return;
      }
      setProductoInfo(producto);
    } catch (error) {
      console.error('Error cargando detalle del producto en compras:', error);
      showFeedback(`No se pudo consultar el producto: ${error}`, 'error');
    } finally {
      setLoadingInfo(false);
    }
  };

  const clearForm = () => {
    setSearch('');
    setDetalleSearch('');
    setDetalle([]);
    setProveedorId('');
    setProveedorBusqueda('');
    setCondicionPago('CONTADO');
    setFechaVencimientoPersonalizada('');
    setSelectedSucursalId(user?.sucursalId ?? '');
    setCsvTruperSubtotalSinIva(0);
    setCsvTruperTotalConIva(0);
    setCompraCostoBaseOverride(null);
    clearOrdenReabasto();
    compraOperacionIdRef.current = crypto.randomUUID();
  };

  const buildCompraPayload = (): RegistrarCompraPayload => {
    const opId = compraOperacionIdRef.current || crypto.randomUUID();
    compraOperacionIdRef.current = opId;
    return {
    id: opId,
    operacionId: opId,
    proveedorId,
    sucursalId: sucursalCompraId,
    fecha: new Date().toISOString(),
    condicionPago,
    ordenCompraId: ordenReabastoCargada?.id,
    fechaVencimientoPersonalizada: fechaVencimientoPersonalizada || undefined,
    subtotalSinIva: subtotalSinIvaCompra,
    ivaTotal: ivaTotalCompra,
    totalConIva: totalConIvaCompra,
    ivaPorcentaje: ivaPorcentajeCompra,
    costoBase: compraCostoBase,
      detalles: detalle.map((row) => ({
      id: crypto.randomUUID(),
      productoId: row.productoId,
      cantidad: calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster),
      precioCostoPactado: parseMoneyInput(row.precioCostoPactado),
      subtotalPactado: row.subtotalCsv,
      tieneCaducidad: row.caducidadChecked,
      ultimaFechaIngreso: row.caducidadChecked ? row.ultimaFechaIngreso : undefined,
      fechaCaducidad: row.caducidadChecked ? row.fechaCaducidad : undefined,
    })),
    };
  };

  const imprimirCotizacionCompra = async (payload: RegistrarCompraPayload) => {
    const [config, empresaConfig] = await Promise.all([
      invoke<PerifericosConfig>('get_perifericos_config'),
      invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
    ]);
    const printerName = config.impresoraTickets?.trim();
    if (!printerName) {
      throw new Error('No hay impresora de tickets configurada.');
    }
    const sucursal = sucursales.find((item) => item.id === payload.sucursalId);
    const paperWidth = config.ticketPaperWidth || 42;
    const logoBytes = await buildEscposLogoRaster(logo, paperWidth, config.ticketLogoWidthDots || 384).catch(() => undefined);
    await invoke('imprimir_ticket_y_abrir_caja', {
      printerName,
      paperWidth,
      ticketDensity: config.ticketDensity ?? 2,
      abrirCajon: false,
      ticket: {
        tituloDocumento: 'COTIZACION',
        folio: payload.id.slice(0, 8).toUpperCase(),
        fecha: new Date(payload.fecha).toLocaleString(),
        cajero: user?.nombre ?? '',
        sucursal: sucursal?.nombre ?? payload.sucursalId,
        direccion: sucursal?.direccion,
        logoBytes,
        empresaNombre: empresaConfig?.razonSocial,
        rfc: empresaConfig?.rfc,
        regimenFiscal: empresaConfig?.regimenFiscal,
        codigoPostal: sucursal?.codigoPostal,
        telefono: sucursal?.telefono,
        metodoPago: payload.condicionPago ?? 'CONTADO',
        estado: 'COTIZACION',
        productos: detalle.map((row) => {
          const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
          const precioUnitario = Number(row.precioCostoPactado || 0);
          const subtotal = row.subtotalCsv ?? (cantidad * precioUnitario);
          return {
            descripcion: row.descripcion,
            marca: row.marca || undefined,
            unidad: row.unidad || 'Pieza',
            cantidad,
            precioUnitario,
            importe: subtotal,
          };
        }),
        subtotal: Math.round(total),
        descuento: 0,
        total,
        mensaje: 'Documento informativo. No afecta inventario.',
        mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
        ivaPorcentaje: ivaPorcentajeCompra,
      },
    });
  };

  const handleRegistrar = async () => {
    if (registrarLockRef.current || loading) return;
    if (!proveedorId || !sucursalCompraId || detalle.length === 0) return;
    if (!detalleValido) {
      showFeedback('Revisa cantidades y costos. Cantidad máximo 3 decimales y costo máximo 2 decimales.', 'warning');
      return;
    }
    registrarLockRef.current = true;
    try {
    const confirmed = await confirmAction({
      title: ordenReabastoCargada ? 'Registrar recepción' : 'Registrar compra',
      message: ordenReabastoCargada
        ? `¿Confirmas recibir ${detalle.length} producto(s) de la orden ${ordenReabastoCargada.id}? Se actualizará inventario y la orden pasará a parcial o recibida según lo capturado.`
        : `¿Confirmas registrar esta entrada con ${detalle.length} producto(s)? El stock se actualizará en la sucursal seleccionada.`,
      confirmText: ordenReabastoCargada ? 'Registrar recepción' : 'Registrar',
    });
    if (!confirmed) return;
    setLoadingAction('compra');
      const payload = buildCompraPayload();
      await invoke('registrar_compra', { compra: payload });
      clearForm();
      showFeedback(
        ordenReabastoCargada
          ? 'Recepción registrada correctamente. La orden de reabasto quedó actualizada.'
          : 'Entrada registrada correctamente.',
      );
      setProductosBusqueda([]);
    } catch (error) {
      console.error('Error al registrar compra:', error);
      showFeedback(`Error al registrar compra: ${error}`, 'error');
    } finally {
      registrarLockRef.current = false;
      setLoadingAction(null);
    }
  };

  const handleGuardarCotizacion = async () => {
    if (loading) return;
    if (!proveedorId || !sucursalCompraId || detalle.length === 0) return;
    if (ordenReabastoCargada) {
      showFeedback('Las órdenes de reabasto no pueden guardarse como cotización. Registra la recepción o libera la orden cargada.', 'warning');
      return;
    }
    if (!detalleValido) {
      showFeedback('Revisa cantidades y costos. Cantidad máximo 3 decimales y costo máximo 2 decimales.', 'warning');
      return;
    }
    const confirmed = await confirmAction({
      title: 'Guardar cotización',
      message: `¿Confirmas guardar esta cotización con ${detalle.length} producto(s)? No afectará inventario y se intentará imprimir el comprobante.`,
      confirmText: 'Guardar cotización',
    });
    if (!confirmed) return;
    setLoadingAction('cotizacion');
    try {
      const payload = buildCompraPayload();
      const savedId = await invoke<string>('registrar_cotizacion_compra', { compra: payload });
      const payloadImpresion = { ...payload, id: savedId || payload.id };
      clearForm();
      setProductosBusqueda([]);
      try {
        await imprimirCotizacionCompra(payloadImpresion);
        showFeedback('Cotización guardada e impresa correctamente.');
      } catch (printError) {
        console.error('Error al imprimir cotización de compra:', printError);
        showFeedback(`Cotización guardada, pero no se pudo imprimir: ${printError}`, 'warning');
      }
    } catch (error) {
      console.error('Error al guardar cotización de compra:', error);
      showFeedback(`Error al guardar cotización: ${error}`, 'error');
    } finally {
      setLoadingAction(null);
    }
  };

  const registrarDisabled = loading || !proveedorId || !sucursalCompraId || detalle.length === 0 || !detalleValido;

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Compras (Entradas de Almacén)
        </Typography>
        <ModuleHelpButton moduleId="compras" />
      </Box>

      <Paper elevation={0} sx={{ p: 2.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 2 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            Captura de entrada
          </Typography>
          {loading && (
            <Typography variant="body2" color="text.secondary" sx={{ alignSelf: 'center' }}>
              {loadingAction === 'cotizacion' ? 'Guardando cotización...' : 'Guardando compra...'}
            </Typography>
          )}
        </Box>

        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: ordenReabastoCargada
              ? { xs: '1fr', lg: 'minmax(0, 1fr) 240px 220px' }
              : { xs: '1fr', lg: 'minmax(0, 1fr) 240px' },
            mb: 2,
            alignItems: 'start',
          }}
        >
          <Autocomplete
            options={ordenesPendientes}
            value={ordenReabastoCargada ? ordenesPendientes.find((item) => item.id === ordenReabastoCargada.id) ?? null : null}
            loading={loadingOrdenesPendientes}
            onChange={(_, value) => {
              if (!value) return;
              void loadOrdenReabasto(value.id);
            }}
            getOptionLabel={(option) => `${option.id} · ${option.proveedorNombre} · ${option.estado}`}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options, state) => {
              const q = state.inputValue.trim().toLowerCase();
              if (q.length < 2) return [];
              return options.filter((item) =>
                `${item.id} ${item.proveedorNombre} ${item.sucursalNombre}`.toLowerCase().includes(q),
              );
            }}
            noOptionsText="Escribe al menos 2 letras para buscar órdenes pendientes"
            renderInput={(params) => (
              <TextField
                {...params}
                label="Cargar orden de reabasto pendiente"
                placeholder="Busca por folio o proveedor"
                fullWidth
              />
            )}
            renderOption={(props, option) => {
              const { key, ...boxProps } = props;
              return (
                <Box component="li" key={key} {...boxProps} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'center' }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {option.id}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {option.proveedorNombre} · {option.sucursalNombre}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Chip size="small" label={option.estado} variant="outlined" />
                  <Typography variant="caption" color="text.secondary">
                    {option.totalItems} item(s)
                  </Typography>
                </Box>
              </Box>
            );
          }}
          />
          <AsyncButton
            variant="outlined"
            color="inherit"
            startIcon={<UploadFileIcon />}
            onClick={handleImportarCsvTruper}
            disabled={Boolean(ordenReabastoCargada)}
            loading={loadingCsvTruper}
            loadingText="Analizando archivo..."
            fullWidth
            sx={{
              minHeight: 40,
              height: 40,
              alignSelf: 'center',
              borderRadius: 2,
              fontWeight: 600,
              px: 2,
              whiteSpace: 'nowrap',
            }}
          >
            Importar pedido Truper
          </AsyncButton>
            {ordenReabastoCargada ? (
              <Button
                variant="outlined"
                color="inherit"
                onClick={clearForm}
                disabled={loading}
                fullWidth
                sx={{
                  minHeight: 40,
                  height: 40,
                  alignSelf: 'center',
                  borderRadius: 2,
                  fontWeight: 600,
                }}
              >
                Liberar orden
              </Button>
            ) : null}
        </Box>

        {ordenReabastoCargada ? (
          <Alert severity="success" variant="outlined" sx={{ mb: 2, borderRadius: 2 }}>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.25, alignItems: 'center' }}>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                Recepción desde {ordenReabastoCargada.id}
              </Typography>
              <Chip size="small" label={`Proveedor: ${ordenReabastoCargada.proveedorNombre}`} variant="outlined" />
              <Chip size="small" label={`Estado: ${ordenReabastoCargada.estado}`} variant="outlined" />
              <Chip size="small" label={`Sucursal: ${ordenReabastoCargada.sucursalNombre}`} variant="outlined" />
            </Box>
          </Alert>
        ) : null}

        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: {
              xs: '1fr',
              sm: 'repeat(2, minmax(0, 1fr))',
              xl: 'repeat(4, minmax(0, 1fr))',
            },
            mb: 2,
            alignItems: 'start',
          }}
        >
          <Autocomplete
            options={proveedoresFiltrados}
            value={proveedorSeleccionado}
            inputValue={proveedorBusqueda}
            disabled={Boolean(ordenReabastoCargada)}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') return;
              setProveedorBusqueda(value);
              if (!value.trim()) setProveedorId('');
            }}
            onChange={(_, value) => {
              setProveedorId(value?.id ?? '');
              setProveedorBusqueda(value?.nombre ?? '');
            }}
            getOptionLabel={(option) => option.nombre}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options) => options}
            noOptionsText="Escribe al menos 2 letras para buscar proveedor"
            renderInput={(params) => (
              <TextField
                {...params}
                label="Proveedor"
                placeholder="Busca por nombre"
                fullWidth
                required
              />
            )}
          />
          {isSuperAdmin ? (
            <TextField
              select
              label="Sucursal"
              value={selectedSucursalId}
              onChange={(e) => setSelectedSucursalId(e.target.value)}
              fullWidth
              disabled={Boolean(ordenReabastoCargada)}
            >
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>
                  {sucursal.nombre}
                </MenuItem>
              ))}
            </TextField>
          ) : (
            <TextField
              label="Sucursal"
              value={sucursales.find((s) => s.id === sucursalCompraId)?.nombre || ''}
              disabled
              fullWidth
            />
          )}
          <TextField
            select
            label="Condición de pago"
            value={condicionPago}
            onChange={(e) => setCondicionPago(e.target.value)}
            fullWidth
          >
            <MenuItem value="CONTADO">Contado</MenuItem>
            <MenuItem value="CREDITO_15">Crédito 15 días</MenuItem>
            <MenuItem value="CREDITO_30">Crédito 30 días</MenuItem>
            <MenuItem value="CREDITO_60">Crédito 60 días</MenuItem>
            <MenuItem value="CREDITO_90">Crédito 90 días</MenuItem>
            <MenuItem value="CREDITO_PERSONALIZADO">Crédito personalizado</MenuItem>
          </TextField>
          <TextField
            label="Fecha de vencimiento"
            type="date"
            value={fechaVencimientoPersonalizada}
            onChange={(e) => setFechaVencimientoPersonalizada(e.target.value)}
            slotProps={{
              inputLabel: { shrink: true },
            }}
            disabled={condicionPago !== 'CREDITO_PERSONALIZADO'}
            fullWidth
          />
        </Box>

        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: 'minmax(0, 1fr)',
            alignItems: 'start',
            mb: 2,
          }}
        >
          <Autocomplete
            options={productosBusqueda}
            disabled={Boolean(ordenReabastoCargada)}
            value={null}
            getOptionLabel={(option) => option.descripcion}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options) => options}
            slotProps={{ listbox: { style: { maxHeight: 360 } } }}
            noOptionsText="Escribe al menos 3 caracteres para buscar coincidencias"
            inputValue={search}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') {
                setSearch('');
                setProductosBusqueda([]);
                return;
              }
              setSearch(value);
              if (reason !== 'input' || !value.trim()) {
                setProductosBusqueda([]);
              }
            }}
            onChange={(_, value) => {
              if (!value) return;
              addProducto(value);
              setSearch('');
              setProductosBusqueda([]);
            }}
            renderOption={(props, option) => {
              const { key, ...boxProps } = props;
              return (
                <Box component="li" key={key} {...boxProps} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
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
                    {formatMoney(option.precioVenta)}
                  </Typography>
                </Box>
              </Box>
            );
          }}
          renderInput={(params) => (
              <TextField
                {...params}
                label="Buscar producto por descripción, código o clave"
                fullWidth
              />
            )}
          />
        </Box>
      </Paper>

      {detalle.length > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          En compras y recepciones captura siempre la cantidad en la unidad base del inventario. Las conversiones comerciales se usan al vender, no al ingresar mercancía.
        </Alert>
      )}

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
        <TextField
          size="small"
          placeholder="Buscar en detalle..."
          value={detalleSearch}
          onChange={(e) => setDetalleSearch(e.target.value)}
          sx={{ minWidth: 260 }}
        />
      </Box>

      <BusinessTable
        headers={[
          { label: '', width: 64, sx: { p: 1 } },
          { label: 'Descripción' },
          { label: 'Marca' },
          { label: 'Cantidad' },
          { label: compraCostoBase === 'SIN_IVA' ? 'Costo pactado (sin IVA)' : 'Costo pactado (con IVA)' },
          { label: 'Caducidad' },
          { label: 'Subtotal' },
          { label: 'Acciones' },
        ]}
        showRowNumber
        rowNumberPage={detallePager.page}
        rowNumberPageSize={detallePager.pageSize}
      >
        <TableBody>
              {detallePager.paginatedRows.map((row, index) => {
                const baseCant = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
                const subtotal = baseCant * Number(row.precioCostoPactado || 0);
                const subtotalLinea = row.subtotalCsv ?? subtotal;
                const productoDimensional = isDimensionalCompra(row);
                const cantidadInvalida =
                  Boolean(row.cantidad) &&
                  (!QUANTITY_PATTERN.test(row.cantidad.trim()) || Number(row.cantidad) <= 0);
                const costoInvalido =
                  Boolean(row.precioCostoPactado) &&
                  (!MONEY_PATTERN.test(row.precioCostoPactado.trim()) || Number(row.precioCostoPactado) <= 0);
                return (
                  <TableRow key={row.productoId} hover>
                    <RowNumberCell index={index} />
                    <TableCell sx={{ p: 1 }}>
                      <AvatarProductoTruper 
                        codigo={row.codigoProveedor || row.productoId} 
                        descripcion={row.descripcion} 
                        hoverZoom
                      />
                    </TableCell>
                    <TableCell>{row.descripcion}</TableCell>
                    <TableCell>{row.marca || '-'}</TableCell>
                    <TableCell sx={{ width: 280 }}>
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'nowrap' }}>
                          <TextField
                            type="number"
                            value={row.cantidad}
                            onChange={(e) => updateRow(row.productoId, 'cantidad', e.target.value)}
                            error={cantidadInvalida}
                            helperText={cantidadInvalida ? 'Mayor a 0, máximo 3 decimales.' : undefined}
                            slotProps={{ htmlInput: { min: 0, step: '1', inputMode: 'decimal' } }}
                            sx={{ width: 110 }}
                          />
                          <Chip
                            label={cleanUnitLabel(row.unidadBase, row.unidad || 'Unidad')}
                            size="small"
                            variant="outlined"
                            sx={{ height: 30 }}
                          />
                          <PresentacionSelector
                            cajaInner={row.cajaInner}
                            cajaMaster={row.cajaMaster}
                            value={row.presentacion}
                            onChange={(v) => updatePresentacion(row.productoId, v)}
                            size="small"
                          />
                        </Box>
                        {productoDimensional ? (
                          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                            <Chip
                              size="small"
                              variant="filled"
                              color="primary"
                              label={`Base: ${cleanUnitLabel(row.unidadBase)}`}
                              sx={{ height: 24 }}
                            />
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Comercial: ${cleanUnitLabel(row.unidadVenta)}`}
                              sx={{ height: 24 }}
                            />
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Factor: ${Number(row.factorConversion || 1).toFixed(3).replace(/\.000$/, '')}`}
                              sx={{ height: 24 }}
                            />
                          </Box>
                        ) : null}
                      </Box>
                    </TableCell>
                    <TableCell sx={{ width: 180 }}>
                      <TextField
                        type="number"
                        value={row.precioCostoPactado}
                        onChange={(e) => updateRow(row.productoId, 'precioCostoPactado', e.target.value)}
                        error={costoInvalido}
                        helperText={costoInvalido ? 'Mayor a 0, máximo 2 decimales.' : undefined}
                        slotProps={{ htmlInput: { min: 0.01, step: '0.01', inputMode: 'decimal' } }}
                      />
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        checked={row.caducidadChecked}
                        onChange={() => toggleCaducidadCheck(row)}
                      />
                    </TableCell>
                    <TableCell>{formatMoney(subtotalLinea)}</TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                        <IconButton
                          size="small"
                          color="primary"
                          aria-label={`Ver detalle de ${row.descripcion}`}
                          onClick={() => void handleVerInfo(row)}
                        >
                          <InfoOutlinedIcon fontSize="small" />
                        </IconButton>
                        <Button color="error" size="small" startIcon={<DeleteIcon />} onClick={() => removeRow(row.productoId)}>
                          Quitar
                        </Button>
                      </Box>
                    </TableCell>
                  </TableRow>
                );
              })}
              {detalle.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} align="center">
                    <EmptyState icon={<AddShoppingCartOutlined />} title="Agrega productos para registrar la entrada." />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
          page={detallePager.page}
          pageSize={detallePager.pageSize}
          totalPages={detallePager.totalPages}
          totalRows={detallePager.totalRows}
          fromRow={detallePager.fromRow}
          toRow={detallePager.toRow}
          canPreviousPage={detallePager.canPreviousPage}
          canNextPage={detallePager.canNextPage}
          onPreviousPage={detallePager.previousPage}
          onNextPage={detallePager.nextPage}
          onPageSizeChange={detallePager.setPageSize}
          rowLabel="productos"
        />

      <Dialog
        open={openCsvTruperPreview}
        onClose={loadingCsvTruper ? undefined : closeCsvTruperPreview}
        maxWidth="lg"
        fullWidth
      >
        <DialogTitle>Importar pedido Truper</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', mb: 2 }}>
            <Typography variant="body2" color="text.secondary">
              Archivo:
            </Typography>
            <Chip size="small" label={csvTruperFileName || 'pedido.csv'} variant="outlined" />
            <Chip size="small" label={`${csvTruperEncontrados} encontrado(s)`} color="success" variant="outlined" />
            {csvTruperNoEncontrados > 0 ? (
              <Chip size="small" label={`${csvTruperNoEncontrados} no encontrado(s)`} color="error" variant="outlined" />
            ) : null}
          </Box>
          <Alert severity="info" sx={{ mb: 2 }}>
            Revisa las coincidencias antes de importar. Solo se agregarán al detalle los productos encontrados en tu catálogo por código proveedor.
          </Alert>
          {!csvTruperIsXml && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2, flexWrap: 'wrap' }}>
              <TextField
                select
                size="small"
                label="Los precios del archivo vienen"
                value={csvPreciosConIva ? 'CON_IVA' : 'SIN_IVA'}
                onChange={(e) => {
                  void handleChangeCsvPreciosConIva(e.target.value === 'CON_IVA');
                }}
                disabled={loadingCsvTruper}
                sx={{ minWidth: 280 }}
                helperText="Se recuerda por proveedor al confirmar la importación."
              >
                <MenuItem value="SIN_IVA">Sin IVA (se suma IVA al total)</MenuItem>
                <MenuItem value="CON_IVA">Con IVA incluido</MenuItem>
              </TextField>
            </Box>
          )}
          {csvTruperPreview.length > 0 && csvTruperTotalConIva > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 3, mb: 1 }}>
              <Typography variant="body2" color="text.secondary">
                Subtotal sin IVA:
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {formatMoney(csvTruperSubtotalSinIva)}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                IVA ({ivaPorcentajeCompra}%):
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {formatMoney(Math.max(csvTruperTotalConIva - csvTruperSubtotalSinIva, 0))}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Total con IVA:
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {formatMoney(csvTruperTotalConIva)}
              </Typography>
            </Box>
          )}
          <BusinessTable
            headers={[
              { label: 'Código', width: 120 },
              { label: 'Descripción CSV', width: 220, align: 'left' },
              { label: 'Descripción BD', width: 220, align: 'left' },
              { label: 'Cantidad', width: 110 },
              { label: 'P/U con IVA', width: 130 },
              { label: 'Subtotal con IVA', width: 150 },
              { label: 'Total CSV c/IVA', width: 150 },
              { label: 'Estado', width: 130 },
            ]}
            showRowNumber
            rowNumberPage={csvTruperPager.page}
            rowNumberPageSize={csvTruperPager.pageSize}
            density="compact"
            minWidth={1130}
          >
            <TableBody>
              {csvTruperPager.paginatedRows.map((row, index) => (
                <TableRow key={`${row.codigoProveedor}-${row.pedidoNumero}-${row.ordenNumero}-${index}`} hover>
                  <RowNumberCell index={index} />
                  <TableCell>{row.codigoProveedor}</TableCell>
                  <TableCell align="left">{row.descripcionCsv}</TableCell>
                  <TableCell align="left">{row.descripcionBd || '-'}</TableCell>
                  <TableCell>{formatQuantityInput(row.cantidad)}</TableCell>
                  <TableCell>{formatMoney(row.precioUnitario)}</TableCell>
                  <TableCell>{formatMoney(row.subtotal)}</TableCell>
                  <TableCell>{row.subtotalConIva != null ? formatMoney(row.subtotalConIva) : '-'}</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      label={row.encontrado ? 'Encontrado' : 'No encontrado'}
                      color={row.encontrado ? 'success' : 'error'}
                      variant={row.encontrado ? 'filled' : 'outlined'}
                    />
                  </TableCell>
                </TableRow>
              ))}
              {csvTruperPreview.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} align="center">
                    <EmptyState icon={<AddShoppingCartOutlined />} title="No hay renglones para importar." />
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </BusinessTable>
          <TablePager
            page={csvTruperPager.page}
            pageSize={csvTruperPager.pageSize}
            totalPages={csvTruperPager.totalPages}
            totalRows={csvTruperPager.totalRows}
            fromRow={csvTruperPager.fromRow}
            toRow={csvTruperPager.toRow}
            canPreviousPage={csvTruperPager.canPreviousPage}
            canNextPage={csvTruperPager.canNextPage}
            onPreviousPage={csvTruperPager.previousPage}
            onNextPage={csvTruperPager.nextPage}
            onPageSizeChange={csvTruperPager.setPageSize}
            rowLabel="renglones"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={closeCsvTruperPreview} disabled={loadingCsvTruper} color="inherit">
            Cancelar
          </Button>
          <AsyncButton
            variant="contained"
            startIcon={<UploadFileIcon />}
            onClick={confirmarImportacionCsvTruper}
            disabled={csvTruperEncontrados === 0 || loadingCsvTruper}
            loading={loadingCsvTruper}
            loadingText="Importando..."
          >
            Confirmar importación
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
                <Typography variant="caption" color="text.secondary">Stock actual:</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {productoInfo.stock ?? '-'} {productoInfo.unidad || ''}
                </Typography>
              </Box>

              <Divider />
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>Costos y precios</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', alignItems: 'baseline' }}>
                <Typography variant="caption" color="text.secondary">Costo base:</Typography>
                <Typography variant="body2">{formatMoney(productoInfo.precioCosto ?? 0)}</Typography>
                <Typography variant="caption" color="text.secondary">Costo promedio:</Typography>
                <Typography variant="body2">{formatMoney(productoInfo.costoPromedio ?? 0)}</Typography>
                <Typography variant="caption" color="text.secondary">Precio venta:</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatMoney(productoInfo.precioVenta ?? 0)}</Typography>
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
                    <Typography variant="caption" color="text.secondary">Trazabilidad:</Typography>
                    <Typography variant="body2">{productoInfo.requiereTrazabilidad ? 'Sí' : 'No'}</Typography>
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

      <Dialog open={!!modalCaducidad} onClose={loading ? undefined : () => setModalCaducidad(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          Caducidad - {modalCaducidad?.row.descripcion}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
          <TextField
            label="Fecha de ingreso"
            type="date"
            fullWidth
            value={modalCaducidad?.ingreso ?? ''}
            onChange={(e) =>
              setModalCaducidad((prev) => (prev ? { ...prev, ingreso: e.target.value } : null))
            }
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            label="Fecha de caducidad"
            type="date"
            fullWidth
            value={modalCaducidad?.caducidad ?? ''}
            onChange={(e) =>
              setModalCaducidad((prev) => (prev ? { ...prev, caducidad: e.target.value } : null))
            }
            slotProps={{ inputLabel: { shrink: true } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setModalCaducidad(null)}>Cancelar</Button>
          <Button variant="contained" onClick={saveCaducidadModal}>
            Guardar
          </Button>
        </DialogActions>
      </Dialog>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 2, gap: 2, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="body2" color="text.secondary">Subtotal sin IVA:</Typography>
          <Typography variant="h6" sx={{ fontWeight: 700, mr: 1 }}>{formatMoney(subtotalSinIvaCompra)}</Typography>
          <Typography variant="body2" color="text.secondary">IVA ({ivaPorcentajeCompra}%):</Typography>
          <Typography variant="h6" sx={{ fontWeight: 700, mr: 1 }}>{formatMoney(ivaTotalCompra)}</Typography>
          <Typography variant="body2" color="text.secondary">Total con IVA:</Typography>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>{formatMoney(totalConIvaCompra)}</Typography>
          {!csvTruperTotalConIva && (
            <Tooltip title={`Total estimado al ${ivaPorcentajeCompra}% de IVA. El total real puede variar según la factura del proveedor.`}>
              <HelpOutlineIcon fontSize="small" color="action" sx={{ cursor: 'help' }} />
            </Tooltip>
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="outlined" onClick={() => setOpenCuentasPorPagar(true)} disabled={!sucursalCompraId || loading}>
            Cuentas
          </Button>
          {false && (
            <AsyncButton
              variant="outlined"
              color="inherit"
              startIcon={<DescriptionOutlinedIcon />}
              onClick={handleGuardarCotizacion}
              disabled={registrarDisabled}
              loading={loadingAction === 'cotizacion'}
              loadingText="Guardando cotización..."
            >
              Guardar cotización
            </AsyncButton>
          )}
          <AsyncButton
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={handleRegistrar}
            disabled={registrarDisabled}
            loading={loadingAction === 'compra'}
            loadingText={ordenReabastoCargada ? 'Registrando recepción...' : 'Registrando compra...'}
          >
            {ordenReabastoCargada ? 'Registrar recepción' : 'Registrar entrada'}
          </AsyncButton>
        </Box>
      </Box>

      <CuentasPorPagarModal
        open={openCuentasPorPagar}
        onClose={() => setOpenCuentasPorPagar(false)}
        sucursalId={sucursalCompraId}
      />

    </Box>
  );
}
