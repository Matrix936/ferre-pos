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
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Delete as DeleteIcon, DescriptionOutlined as DescriptionOutlinedIcon, Save as SaveIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { ProductoInventario, RegistrarCompraPayload } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { PresentacionSelector, calcularCantidadBase, type Presentacion } from '../../shared/components/PresentacionSelector';
import { CuentasPorPagarModal } from './CuentasPorPagarModal';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { TablePager } from '../../shared/components/TablePager';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { buildEscposLogoRaster } from '../../ventas/utils/escposLogo';

interface CompraRow {
  productoId: string;
  codigoProveedor?: string;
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
  const loading = loadingAction !== null;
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

  const total = useMemo(
    () =>
      detalle.reduce((acc, row) => {
        const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
        const costo = Number(row.precioCostoPactado || 0);
        return acc + cantidad * costo;
      }, 0),
    [detalle],
  );
  const detallePager = useLocalPagination(detalle);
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
          precioCostoPactado: String(row.precioCostoSugerido || row.costoPromedioSugerido || 0),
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

  const addProducto = (producto: ProductoInventario) => {
    if (ordenReabastoCargada) return;
    const exists = detalle.some((row) => row.productoId === producto.id);
    if (exists) return;
    const unidades = resolveCompraUnits(producto);
    setDetalle((prev) => [
      ...prev,
      {
        productoId: producto.id,
        codigoProveedor: producto.codigoProveedor,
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
        precioCostoPactado: String(producto.precioCosto ?? 0),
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
    setDetalle((prev) => prev.map((row) => (row.productoId === productoId ? { ...row, [field]: value } : row)));
  };

  const updatePresentacion = (productoId: string, presentacion: Presentacion) => {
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
    setDetalle((prev) => prev.filter((row) => row.productoId !== productoId));
  };

  const clearForm = () => {
    setSearch('');
    setDetalle([]);
    setProveedorId('');
    setProveedorBusqueda('');
    clearOrdenReabasto();
  };

  const buildCompraPayload = (): RegistrarCompraPayload => ({
    id: ordenReabastoCargada
      ? `COMPRA-OC-${ordenReabastoCargada.id}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
      : crypto.randomUUID(),
    proveedorId,
    sucursalId: sucursalCompraId,
    fecha: new Date().toISOString(),
    condicionPago,
    ordenCompraId: ordenReabastoCargada?.id,
    fechaVencimientoPersonalizada: fechaVencimientoPersonalizada || undefined,
    detalles: detalle.map((row) => ({
      id: crypto.randomUUID(),
      productoId: row.productoId,
      cantidad: calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster),
      precioCostoPactado: Number(row.precioCostoPactado || 0),
      tieneCaducidad: row.caducidadChecked,
      ultimaFechaIngreso: row.caducidadChecked ? row.ultimaFechaIngreso : undefined,
      fechaCaducidad: row.caducidadChecked ? row.fechaCaducidad : undefined,
    })),
  });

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
        logoBytes,
        empresaNombre: empresaConfig?.razonSocial,
        rfc: empresaConfig?.rfc,
        regimenFiscal: empresaConfig?.regimenFiscal,
        codigoPostal: sucursal?.codigoPostal,
        metodoPago: payload.condicionPago ?? 'CONTADO',
        estado: 'COTIZACION',
        productos: detalle.map((row) => {
          const cantidad = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
          const precioUnitario = Number(row.precioCostoPactado || 0);
          return {
            descripcion: row.descripcion,
            marca: row.marca || undefined,
            cantidad,
            precioUnitario,
            total: Number((cantidad * precioUnitario).toFixed(2)),
          };
        }),
        subtotal: Number((total / 1.16).toFixed(2)),
        descuento: 0,
        total: Number(total.toFixed(2)),
        mensaje: 'Documento informativo. No afecta inventario.',
        mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
      },
    });
  };

  const handleRegistrar = async () => {
    if (loading) return;
    if (!proveedorId || !sucursalCompraId || detalle.length === 0) return;
    if (!detalleValido) {
      showFeedback('Revisa cantidades y costos. Cantidad máximo 3 decimales y costo máximo 2 decimales.', 'warning');
      return;
    }
    const confirmed = await confirmAction({
      title: ordenReabastoCargada ? 'Registrar recepción' : 'Registrar compra',
      message: ordenReabastoCargada
        ? `¿Confirmas recibir ${detalle.length} producto(s) de la orden ${ordenReabastoCargada.id}? Se actualizará inventario y la orden pasará a parcial o recibida según lo capturado.`
        : `¿Confirmas registrar esta entrada con ${detalle.length} producto(s)? El stock se actualizará en la sucursal seleccionada.`,
      confirmText: ordenReabastoCargada ? 'Registrar recepción' : 'Registrar',
    });
    if (!confirmed) return;
    setLoadingAction('compra');
    try {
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
              ? { xs: '1fr', lg: 'minmax(0, 1fr) 220px' }
              : 'minmax(0, 1fr)',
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
            renderOption={(props, option) => (
              <Box component="li" {...props} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'center' }}>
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
            )}
          />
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
                    $
                    {option.precioVenta.toFixed(2)}
                  </Typography>
                </Box>
              </Box>
            )}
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

      <Alert severity="info" sx={{ mb: 2 }}>
        En compras y recepciones captura siempre la cantidad en la unidad base del inventario. Las conversiones comerciales se usan al vender, no al ingresar mercancía.
      </Alert>

      <BusinessTable
        headers={[
          { label: '', width: 64, sx: { p: 1 } },
          { label: 'Descripción' },
          { label: 'Marca' },
          { label: 'Cantidad' },
          { label: 'Costo pactado' },
          { label: 'Caducidad' },
          { label: 'Subtotal' },
          { label: 'Acciones' },
        ]}
      >
        <TableBody>
              {detallePager.paginatedRows.map((row) => {
                const baseCant = calcularCantidadBase(Number(row.cantidad || 0), row.presentacion, row.cajaInner, row.cajaMaster);
                const subtotal = baseCant * Number(row.precioCostoPactado || 0);
                const productoDimensional = isDimensionalCompra(row);
                const cantidadInvalida =
                  Boolean(row.cantidad) &&
                  (!QUANTITY_PATTERN.test(row.cantidad.trim()) || Number(row.cantidad) <= 0);
                const costoInvalido =
                  Boolean(row.precioCostoPactado) &&
                  (!MONEY_PATTERN.test(row.precioCostoPactado.trim()) || Number(row.precioCostoPactado) <= 0);
                return (
                  <TableRow key={row.productoId} hover>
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
                    <TableCell>${subtotal.toFixed(2)}</TableCell>
                    <TableCell>
                      <Button color="error" size="small" startIcon={<DeleteIcon />} onClick={() => removeRow(row.productoId)}>
                        Quitar
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {detalle.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    Agrega productos para registrar la entrada.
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
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          Total: ${total.toFixed(2)}
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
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
