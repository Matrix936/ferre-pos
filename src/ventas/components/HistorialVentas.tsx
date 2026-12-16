import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  Switch,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Delete as DeleteIcon, Print as PrintIcon, ReceiptLongOutlined } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { etiquetaMetodoPago } from '../../shared/utils/etiquetas';
import { rangoDiaLocalIso } from '../../shared/utils/fechas';
import { useConfig } from '../../config/context/ConfigContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { PasswordField } from '../../shared/components/PasswordField';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';

import { TicketPreview } from './TicketPreview';
import { buildEscposLogoRaster } from '../utils/escposLogo';
import { HistorialDevolucionesModal } from './HistorialDevolucionesModal';
import { HistorialCotizacionesModal } from './HistorialCotizacionesModal';
import { HistorialApartadosModal } from './HistorialApartadosModal';
import { formatMoney } from '../../utils/money';
import { splitIvaIncluded } from '../../utils/iva';

interface HistorialVenta {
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
  sucursalId: string;
  sucursalNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  clienteId?: string;
  clienteNombre?: string;
}

interface HistorialVentaDetalle {
  id: string;
  ventaId: string;
  productoId: string;
  descripcion: string;
  marca: string;
  unidad?: string;
  cantidad: number;
  precioVentaPactado: number;
  descuentoAplicado?: number;
  cantidadDevuelta?: number;
}

interface DevolucionFormRow {
  detalleVentaId: string;
  productoId: string;
  descripcion: string;
  marca: string;
  unidad?: string;
  cantidadVendida: number;
  cantidadDevuelta: number;
  precioVentaPactado: number;
  cantidad: string;
  agregado: boolean;
  reintegrarStock: boolean;
  motivo: string;
}

interface ComprobanteDevolucionData {
  folio: string;
  fecha: string;
  sucursalId: string;
  sucursal: string;
  usuario: string;
  metodoReembolso: string;
  total: number;
  motivo: string;
  productos: Array<{
    descripcion: string;
    marca: string;
    unidad?: string;
    cantidad: number;
    precioUnitario: number;
    importe: number;
  }>;
}

interface EmpresaConfigFiscal {
  rfc: string;
  razonSocial: string;
  regimenFiscal: string;
  registroPatronal?: string | null;
  actualizadoAt: string;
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

interface HistorialConfigGeneral {
  ivaPorcentaje?: number;
  permitirCancelacionUsuario?: boolean;
  permitirDevolucionUsuario?: boolean;
}

interface HistorialVentasPage {
  rows: HistorialVenta[];
  total: number;
}

export function HistorialVentasView() {
  const { user } = useAuth();
  const { sucursales, usuarios } = useCatalogos();
  const { logo } = useConfig();
  const { showFeedback } = useFeedback();
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const canFilterByUsuario = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  const canManageSale = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  const [permitirCancelacionUsuario, setPermitirCancelacionUsuario] = useState(false);
  const [permitirDevolucionUsuario, setPermitirDevolucionUsuario] = useState(false);
  const [ventas, setVentas] = useState<HistorialVenta[]>([]);
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [folioSearch, setFolioSearch] = useState('');
  const [sucursalId, setSucursalId] = useState('');
  const [usuarioId, setUsuarioId] = useState('');
  const [estado, setEstado] = useState('');
  const [selectedVenta, setSelectedVenta] = useState<HistorialVenta | null>(null);
  const [detalle, setDetalle] = useState<HistorialVentaDetalle[]>([]);
  const [loadingCancel, setLoadingCancel] = useState(false);
  const [openCancelDialog, setOpenCancelDialog] = useState(false);
  const [motivoCancelacion, setMotivoCancelacion] = useState('');
  const [usuarioAutorizoClave, setUsuarioAutorizoClave] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [cancelStep, setCancelStep] = useState(0);
  const [reintegrarStock, setReintegrarStock] = useState(true);
  const [devolverDinero, setDevolverDinero] = useState(true);
  const [metodoDevolucion, setMetodoDevolucion] = useState('');
  const [loadingValidate, setLoadingValidate] = useState(false);
  const [devolverAnticipo, setDevolverAnticipo] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [openDevolucionDialog, setOpenDevolucionDialog] = useState(false);
  const [devolucionRows, setDevolucionRows] = useState<DevolucionFormRow[]>([]);
  const [claveDevolucion, setClaveDevolucion] = useState('');
  const [loadingDevolucion, setLoadingDevolucion] = useState(false);
  const [openHistorialDevoluciones, setOpenHistorialDevoluciones] = useState(false);
  const [openCotizaciones, setOpenCotizaciones] = useState(false);
  const [openApartados, setOpenApartados] = useState(false);
  const [openConfirmarDevolucion, setOpenConfirmarDevolucion] = useState(false);
  const [comprobanteDevolucion, setComprobanteDevolucion] = useState<ComprobanteDevolucionData | null>(null);
  const [printingComprobante, setPrintingComprobante] = useState(false);
  const [busquedaDevolucion, setBusquedaDevolucion] = useState('');
  const [empresaConfig, setEmpresaConfig] = useState<EmpresaConfigFiscal | null>(null);
  const [mostrarSubtotalIva, setMostrarSubtotalIva] = useState(true);
  const [ivaPorcentaje, setIvaPorcentaje] = useState(16);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSizeState] = useState(10);
  const [totalRows, setTotalRows] = useState(0);
  const debouncedFolioSearch = useDebouncedValue(folioSearch, 250);
  const detalleRequestRef = useRef(0);
  const cancelLockRef = useRef(false);
  const cancelOperacionIdRef = useRef('');
  const devolucionLockRef = useRef(false);
  const devolucionOperacionIdRef = useRef('');

  const fetchVentas = useCallback(async (active: () => boolean = () => true) => {
    const rango = rangoDiaLocalIso(fechaInicio, fechaFin);
    const filtro = {
      fechaInicio: rango.fechaInicio,
      fechaFin: rango.fechaFin,
      sucursalId: isSuperAdmin ? sucursalId || undefined : user?.sucursalId,
      usuarioId: canFilterByUsuario ? usuarioId || undefined : user?.id,
      folio: debouncedFolioSearch.trim() || undefined,
      estado: estado || undefined,
    };
    const data = await invoke<HistorialVentasPage>('get_historial_ventas_page', { filtro, page, pageSize });
    if (active()) {
      setVentas(data.rows);
      setTotalRows(data.total);
    }
  }, [fechaInicio, fechaFin, sucursalId, usuarioId, estado, page, pageSize, showFeedback, canFilterByUsuario, isSuperAdmin, user?.id, user?.sucursalId, debouncedFolioSearch]);

  useEffect(() => {
    let active = true;
    fetchVentas(() => active).catch((error) => console.error('Error historial ventas:', error));
    return () => {
      active = false;
    };
  }, [fechaInicio, fechaFin, sucursalId, usuarioId, estado, user?.sucursalId, isSuperAdmin, debouncedFolioSearch, page, pageSize]);

  useEffect(() => {
    let active = true;
    invoke<EmpresaConfigFiscal | null>('get_empresa_config')
      .then((data) => {
        if (active) setEmpresaConfig(data);
      })
      .catch((error) => console.error('Error configuración fiscal:', error));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user?.sucursalId) return;
    let active = true;
    invoke<HistorialConfigGeneral>('get_configuracion_general', { sucursalId: user.sucursalId })
      .then((config) => {
        if (active) {
          setPermitirCancelacionUsuario(Boolean(config.permitirCancelacionUsuario));
          setPermitirDevolucionUsuario(Boolean(config.permitirDevolucionUsuario));
          setIvaPorcentaje(Math.min(30, Math.max(0, Number(config.ivaPorcentaje ?? 16))));
        }
      })
      .catch(() => {
        if (active) setIvaPorcentaje(16);
      });
    return () => {
      active = false;
    };
  }, [user?.sucursalId]);

  useEffect(() => {
    let active = true;
    invoke<PerifericosConfig>('get_perifericos_config')
      .then((config) => {
        if (active) setMostrarSubtotalIva(config.mostrarSubtotalIva ?? true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const openDetalle = async (venta: HistorialVenta) => {
    const requestId = detalleRequestRef.current + 1;
    detalleRequestRef.current = requestId;
    setSelectedVenta(venta);
    setDetalle([]);
    setDetailError('');
    invoke<HistorialConfigGeneral>('get_configuracion_general', { sucursalId: venta.sucursalId })
      .then((config) => {
        if (detalleRequestRef.current === requestId) {
          setIvaPorcentaje(Math.min(30, Math.max(0, Number(config.ivaPorcentaje ?? 16))));
        }
      })
      .catch(() => {
        if (detalleRequestRef.current === requestId) setIvaPorcentaje(16);
      });
    try {
      const data = await invoke<HistorialVentaDetalle[]>('get_detalle_venta', { ventaId: venta.id });
      if (detalleRequestRef.current === requestId) setDetalle(data);
    } catch (error) {
      if (detalleRequestRef.current === requestId) setDetailError(`Error al cargar detalle: ${error}`);
    }
  };

  const handleCloseDetalle = () => {
    if (printing || loadingCancel || loadingDevolucion) return;
    detalleRequestRef.current += 1;
    setSelectedVenta(null);
    setDetalle([]);
    setDetailError('');
  };

  const handleReimprimirTicket = async () => {
    if (!selectedVenta || detalle.length === 0) return;

    setPrinting(true);
    setDetailError('');
    try {
      const config = await invoke<PerifericosConfig>('get_perifericos_config');
      const printerName = config.impresoraTickets?.trim();
      if (!printerName) {
        throw new Error('No hay impresora de tickets configurada.');
      }
      const sucursal = sucursales.find((item) => item.id === selectedVenta.sucursalId);
      const paperWidth = config.ticketPaperWidth || 42;
      const logoBytes = await buildEscposLogoRaster(logo, paperWidth, config.ticketLogoWidthDots || 384).catch(() => undefined);
      const { subtotal } = splitIvaIncluded(selectedVenta.total, ivaPorcentaje);
      await invoke('imprimir_ticket_y_abrir_caja', {
        printerName,
        paperWidth,
        ticketDensity: config.ticketDensity ?? 2,
        abrirCajon: false,
        ticket: {
          tituloDocumento: selectedVenta.tipoOrigen === 'APARTADO' ? 'APARTADO' : undefined,
          folio: selectedVenta.folio || selectedVenta.id.slice(0, 8).toUpperCase(),
          fecha: new Date(selectedVenta.fecha).toLocaleString(),
          cajero: selectedVenta.usuarioNombre,
          sucursal: selectedVenta.sucursalNombre,
          direccion: sucursal?.direccion,
          logoBytes,
          empresaNombre: empresaConfig?.razonSocial,
          rfc: empresaConfig?.rfc,
          regimenFiscal: empresaConfig?.regimenFiscal,
          codigoPostal: sucursal?.codigoPostal,
          telefono: sucursal?.telefono,
          metodoPago: selectedVenta.metodoPago,
          estado: selectedVenta.estado,
          cliente: selectedVenta.clienteNombre || undefined,
          productos: detalle.map((item) => ({
            descripcion: item.descripcion,
            marca: item.marca,
            unidad: item.unidad,
            cantidad: item.cantidad,
            precioUnitario: item.precioVentaPactado,
            importe: item.cantidad * item.precioVentaPactado,
          })),
          subtotal,
          descuento: descuentoDetalleTotal,
          total: selectedVenta.total,
          anticipo: selectedVenta.tipoOrigen === 'APARTADO' ? selectedVenta.anticipoTotal : undefined,
          saldoPendiente: selectedVenta.tipoOrigen === 'APARTADO' ? selectedVenta.saldoPendiente : undefined,
          fechaVencimiento: selectedVenta.tipoOrigen === 'APARTADO' ? selectedVenta.fechaVencimiento ?? undefined : undefined,
          recibido: selectedVenta.metodoPago === 'EFECTIVO' ? (selectedVenta.efectivoRecibido ?? selectedVenta.total) : undefined,
          cambio: selectedVenta.metodoPago === 'EFECTIVO' ? (selectedVenta.cambioEntregado ?? 0) : undefined,
          mensaje:
            selectedVenta.tipoOrigen === 'APARTADO'
              ? 'Gracias por su apartado'
              : '¡Gracias por su compra!',
          mostrarSubtotalIva,
          ivaPorcentaje,
        },
      });
      showFeedback('Ticket reimpreso correctamente.');
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setPrinting(false);
    }
  };

  const handleCancelarVenta = async () => {
    if (cancelLockRef.current || loadingCancel) return;
    if (!selectedVenta || !user) return;
    cancelLockRef.current = true;
    setLoadingCancel(true);
    setCancelError('');
    try {
      const operacionId = cancelOperacionIdRef.current || crypto.randomUUID();
      cancelOperacionIdRef.current = operacionId;
      if (selectedVenta.tipoOrigen === 'APARTADO') {
        await invoke('cancelar_apartado', {
          input: {
            apartadoId: selectedVenta.id,
            usuarioId: user.id,
            fecha: new Date().toISOString(),
            motivo: motivoCancelacion.trim(),
            devolverAnticipo,
            authorizedUserId: user.id,
            authorizationSecret: usuarioAutorizoClave.trim(),
            operacionId,
          },
        });
      } else {
        await invoke('cancelar_venta', {
          ventaId: selectedVenta.id,
          usuarioAutorizoId: user.id,
          usuarioAutorizoClave: usuarioAutorizoClave.trim(),
          motivoCancelacion: motivoCancelacion.trim(),
          fechaCancelacion: new Date().toISOString(),
          reintegrarStock,
          devolverDinero,
          metodoDevolucion: devolverDinero ? metodoDevolucion : null,
          operacionId,
        });
      }
      cancelOperacionIdRef.current = '';
      const ventaActualizada = { ...selectedVenta, estado: selectedVenta.tipoOrigen === 'APARTADO' ? 'CANCELADO' : 'CANCELADA' };
      setSelectedVenta(ventaActualizada);
      setVentas((prev) => prev.map((v) => (v.id === ventaActualizada.id ? ventaActualizada : v)));
      setOpenCancelDialog(false);
      setMotivoCancelacion('');
      setUsuarioAutorizoClave('');
      setCancelStep(0);
    } catch (error) {
      const msg = String(error);
      setCancelError(`Error al cancelar venta: ${msg}`);
      if (msg.includes('Contraseña') || msg.includes('contraseña') || msg.includes('autoriz')) {
        setCancelStep(1);
      }
    } finally {
      cancelLockRef.current = false;
      setLoadingCancel(false);
    }
  };
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const fromRow = totalRows === 0 ? 0 : page * pageSize + 1;
  const toRow = Math.min((page + 1) * pageSize, totalRows);
  const descuentoDetalleTotal = useMemo(
    () => detalle.reduce((acc, item) => acc + ((item.descuentoAplicado ?? 0) * item.cantidad), 0),
    [detalle],
  );
  const setPageSize = (value: number) => {
    setPageSizeState(value);
    setPage(0);
  };
  const resetPage = () => setPage(0);

  const openCancelacion = () => {
    cancelOperacionIdRef.current = crypto.randomUUID();
    setMotivoCancelacion('');
    setUsuarioAutorizoClave('');
    setCancelError('');
    setCancelStep(0);
    setReintegrarStock(true);
    setDevolverDinero(true);
    setMetodoDevolucion(selectedVenta?.metodoPago ?? 'EFECTIVO');
    setOpenCancelDialog(true);
  };
  const openDevolucion = () => {
    if (!selectedVenta || detalle.length === 0) return;
    devolucionOperacionIdRef.current = crypto.randomUUID();
    setDevolucionRows(
      detalle.map((item) => ({
        detalleVentaId: item.id,
        productoId: item.productoId,
        descripcion: item.descripcion,
        marca: item.marca,
        unidad: item.unidad,
        cantidadVendida: item.cantidad,
        cantidadDevuelta: item.cantidadDevuelta ?? 0,
        precioVentaPactado: item.precioVentaPactado,
        cantidad: '0',
        agregado: false,
        reintegrarStock: true,
        motivo: '',
      })),
    );
    setBusquedaDevolucion('');
    setClaveDevolucion('');
    setOpenDevolucionDialog(true);
  };

  const updateDevolucionRow = (detalleVentaId: string, patch: Partial<DevolucionFormRow>) => {
    setDevolucionRows((prev) => prev.map((row) => (row.detalleVentaId === detalleVentaId ? { ...row, ...patch } : row)));
  };

  const devolucionSeleccionada = devolucionRows
    .filter((row) => row.agregado)
    .map((row) => ({ ...row, cantidadNumber: Number(row.cantidad || 0), disponible: row.cantidadVendida - row.cantidadDevuelta }))
    .filter((row) => Number.isFinite(row.cantidadNumber) && row.cantidadNumber > 0);
  const totalDevolucionPreview = devolucionSeleccionada.reduce(
    (sum, row) => sum + (row.cantidadNumber * row.precioVentaPactado),
    0,
  );
  const motivoCombinadoDevolucion = devolucionSeleccionada
    .map((r) => r.motivo.trim())
    .filter(Boolean)
    .join('; ');
  const devolucionDisabled =
    loadingDevolucion ||
    devolucionSeleccionada.length === 0 ||
    devolucionSeleccionada.some((row) => row.cantidadNumber > row.disponible) ||
    devolucionSeleccionada.some((row) => row.motivo.trim().length < 5) ||
    motivoCombinadoDevolucion.trim().length < 5;

  const addedDetalleIds = useMemo(() => new Set(devolucionRows.filter((r) => r.agregado).map((r) => r.detalleVentaId)), [devolucionRows]);

  const busquedaExcede = devolucionSeleccionada.some((row) => row.cantidadNumber > row.disponible);

  const addDevolucionRow = (detalleVentaId: string) => {
    setDevolucionRows((prev) => prev.map((row) =>
      row.detalleVentaId === detalleVentaId ? { ...row, agregado: true, cantidad: '0' } : row
    ));
  };

  const removeDevolucionRow = (detalleVentaId: string) => {
    setDevolucionRows((prev) => prev.map((row) =>
      row.detalleVentaId === detalleVentaId ? { ...row, agregado: false, cantidad: '0', motivo: '' } : row
    ));
  };

  const handleOpenConfirmarDevolucion = () => {
    setClaveDevolucion('');
    setOpenConfirmarDevolucion(true);
  };

  const handleImprimirComprobanteDevolucion = async (comprobante: ComprobanteDevolucionData) => {
    setPrintingComprobante(true);
    try {
      const config = await invoke<PerifericosConfig>('get_perifericos_config');
      const printerName = config.impresoraTickets?.trim();
      if (!printerName) {
        throw new Error('No hay impresora de tickets configurada.');
      }
      const sucursal = sucursales.find((item) => item.id === comprobante.sucursalId);
      const paperWidth = config.ticketPaperWidth || 42;
      const logoBytes = await buildEscposLogoRaster(logo, paperWidth, config.ticketLogoWidthDots || 384).catch(() => undefined);
      await invoke('imprimir_ticket_y_abrir_caja', {
        printerName,
        paperWidth,
        ticketDensity: config.ticketDensity ?? 2,
        abrirCajon: false,
        ticket: {
          tituloDocumento: 'COMPROBANTE DE DEVOLUCION',
          folio: comprobante.folio,
          fecha: comprobante.fecha,
          cajero: comprobante.usuario,
          sucursal: comprobante.sucursal,
          direccion: sucursal?.direccion,
          logoBytes,
          empresaNombre: empresaConfig?.razonSocial,
          rfc: empresaConfig?.rfc,
          codigoPostal: sucursal?.codigoPostal,
          telefono: sucursal?.telefono,
          metodoPago: etiquetaMetodoPago(comprobante.metodoReembolso),
          productos: comprobante.productos,
          subtotal: comprobante.total,
          descuento: 0,
          total: comprobante.total,
          mensaje: 'Comprobante de devolucion (no fiscal)',
          mostrarSubtotalIva: false,
          ivaPorcentaje,
        },
      });
      showFeedback(`Comprobante enviado a ${printerName}.`);
    } catch (error) {
      showFeedback(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setPrintingComprobante(false);
    }
  };

  const handleRegistrarDevolucion = async () => {
    if (devolucionLockRef.current || loadingDevolucion) return;
    if (!selectedVenta || !user || devolucionDisabled) return;
    devolucionLockRef.current = true;
    setLoadingDevolucion(true);
    setDetailError('');
    try {
      const fechaIso = new Date().toISOString();
      const operacionId = devolucionOperacionIdRef.current || crypto.randomUUID();
      devolucionOperacionIdRef.current = operacionId;
      const comprobante: ComprobanteDevolucionData = {
        folio: selectedVenta.folio || selectedVenta.id.slice(0, 8).toUpperCase(),
        fecha: new Date(fechaIso).toLocaleString(),
        sucursalId: selectedVenta.sucursalId,
        sucursal: selectedVenta.sucursalNombre,
        usuario: user.nombre,
        metodoReembolso: selectedVenta.metodoPago,
        total: totalDevolucionPreview,
        motivo: motivoCombinadoDevolucion,
        productos: devolucionSeleccionada.map((row) => ({
          descripcion: row.descripcion,
          marca: row.marca,
          unidad: row.unidad,
          cantidad: row.cantidadNumber,
          precioUnitario: row.precioVentaPactado,
          importe: row.cantidadNumber * row.precioVentaPactado,
        })),
      };
      await invoke('registrar_devolucion', {
        devolucion: {
          id: operacionId,
          operacionId,
          ventaId: selectedVenta.id,
          usuarioSolicitoId: user.id,
          usuarioAutorizoId: user.id,
          usuarioAutorizoClave: claveDevolucion.trim(),
          motivo: motivoCombinadoDevolucion,
          fecha: fechaIso,
          detalles: devolucionSeleccionada.map((row) => ({
            id: crypto.randomUUID(),
            detalleVentaId: row.detalleVentaId,
            productoId: row.productoId,
            cantidad: row.cantidadNumber,
            reintegrarStock: row.reintegrarStock,
            motivo: row.motivo.trim(),
          })),
        },
      });
      devolucionOperacionIdRef.current = '';
      setOpenDevolucionDialog(false);
      setOpenConfirmarDevolucion(false);
      setComprobanteDevolucion(comprobante);
      if (selectedVenta) openDetalle(selectedVenta);
      showFeedback('Devolución registrada correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar devolución: ${error}`, 'error');
    } finally {
      devolucionLockRef.current = false;
      setLoadingDevolucion(false);
    }
  };

  useDialogHotkeys({
    open: openCancelDialog,
    disabled: loadingCancel || cancelStep !== 2,
    cancelDisabled: loadingCancel,
    onConfirm: handleCancelarVenta,
    onCancel: () => setOpenCancelDialog(false),
  });
  useDialogHotkeys({
    open: openConfirmarDevolucion,
    disabled: loadingDevolucion || devolucionDisabled || !claveDevolucion.trim(),
    cancelDisabled: loadingDevolucion,
    onConfirm: handleRegistrarDevolucion,
    onCancel: () => setOpenConfirmarDevolucion(false),
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Historial de Ventas
        </Typography>
        <ModuleHelpButton moduleId="historial_ventas" />
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <TextField label="Fecha inicio" type="date" value={fechaInicio} onChange={(e) => { setFechaInicio(e.target.value); resetPage(); }} slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: '1 1 180px', minWidth: { xs: '100%', sm: 200, md: 180 } }} />
          <TextField label="Fecha fin" type="date" value={fechaFin} onChange={(e) => { setFechaFin(e.target.value); resetPage(); }} slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: '1 1 180px', minWidth: { xs: '100%', sm: 200, md: 180 } }} />
          <TextField
            label="Buscar por folio"
            value={folioSearch}
            onChange={(e) => { setFolioSearch(e.target.value); resetPage(); }}
            placeholder="Ej: A1B2C3D4"
            sx={{ flex: '1 1 180px', minWidth: { xs: '100%', sm: 200, md: 180 } }}
          />
          {isSuperAdmin && (
            <TextField select label="Sucursal" value={sucursalId} onChange={(e) => { setSucursalId(e.target.value); resetPage(); }} sx={{ flex: '1 1 180px', minWidth: { xs: '100%', sm: 200, md: 180 } }}>
              <MenuItem value="">Todas</MenuItem>
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
              ))}
            </TextField>
          )}
          {canFilterByUsuario && (
            <TextField select label="Usuario" value={usuarioId} onChange={(e) => { setUsuarioId(e.target.value); resetPage(); }} sx={{ flex: '1 1 180px', minWidth: { xs: '100%', sm: 200, md: 180 } }}>
              <MenuItem value="">Todos</MenuItem>
              {usuarios.map((usuario) => (
                <MenuItem key={usuario.id} value={usuario.id}>{usuario.nombre}</MenuItem>
              ))}
            </TextField>
          )}
          <TextField select label="Estado" value={estado} onChange={(e) => { setEstado(e.target.value); resetPage(); }} sx={{ flex: '1 1 180px', minWidth: { xs: '100%', sm: 200, md: 180 } }}>
            <MenuItem value="">Todos</MenuItem>
            <MenuItem value="COMPLETADA">Completada</MenuItem>
            <MenuItem value="CANCELADA">Cancelada</MenuItem>
            <MenuItem value="ABIERTO">Abierto</MenuItem>
            <MenuItem value="LIQUIDADO">Liquidado</MenuItem>
          </TextField>
        </Box>
      </Paper>

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 2, gap: 1 }}>
        <Button
          variant="outlined" onClick={() => setOpenApartados(true)}
        >
          Apartados
        </Button>
        <Button variant="outlined" onClick={() => setOpenCotizaciones(true)}>
          Cotizaciones
        </Button>
        <Button variant="outlined" onClick={() => setOpenHistorialDevoluciones(true)}>
          Devoluciones
        </Button>
      </Box>

      <BusinessTable
        showRowNumber
        rowNumberPage={page}
        rowNumberPageSize={pageSize}
        headers={[
          { label: 'Folio' },
          { label: 'Fecha' },
          ...(isSuperAdmin ? [{ label: 'Sucursal' }] : []),
          { label: 'Usuario' },
          { label: 'Método' },
          { label: 'Estado' },
          { label: 'Total' },
          { label: 'Detalle' },
        ]}
      >
        <TableBody>
              {ventas.map((venta, index) => (
                <TableRow key={venta.id} hover>
                  <RowNumberCell index={index} />
                  <TableCell>{venta.folio || venta.id.slice(0, 8)}</TableCell>
                  <TableCell>{new Date(venta.fecha).toLocaleString()}</TableCell>
                  {isSuperAdmin && <TableCell>{venta.sucursalNombre}</TableCell>}
                  <TableCell>{venta.usuarioNombre}</TableCell>
                  <TableCell>{etiquetaMetodoPago(venta.metodoPago)}</TableCell>
                  <TableCell>{venta.estado}</TableCell>
                  <TableCell>{formatMoney(venta.total)}</TableCell>
                  <TableCell>
                    <Button size="small" onClick={() => openDetalle(venta)}>Ver ticket</Button>
                  </TableCell>
                </TableRow>
              ))}
              {ventas.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isSuperAdmin ? 9 : 8} align="center">
                    <EmptyState icon={<ReceiptLongOutlined />} title="No hay ventas para los filtros seleccionados." />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
        page={page}
          pageSize={pageSize}
          totalPages={totalPages}
          totalRows={totalRows}
          fromRow={fromRow}
          toRow={toRow}
          canPreviousPage={page > 0}
          canNextPage={page + 1 < totalPages}
          onPreviousPage={() => setPage((prev) => Math.max(0, prev - 1))}
          onNextPage={() => setPage((prev) => Math.min(totalPages - 1, prev + 1))}
          onPageSizeChange={setPageSize}
          rowLabel="ventas"
        />

      <Dialog open={Boolean(selectedVenta)} onClose={handleCloseDetalle} maxWidth="md" fullWidth>
        <DialogTitle>Detalle de Venta</DialogTitle>
        <DialogContent>
          {detailError && <Alert severity="error" sx={{ mb: 2 }}>{detailError}</Alert>}
          {detalle.some((d) => (d.cantidadDevuelta ?? 0) > 0) && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Esta venta tiene devoluciones registradas. Los productos con cantidad devuelta están marcados.
            </Alert>
          )}
          {selectedVenta && (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(320px, 380px) 1fr' }, gap: 3, alignItems: 'start' }}>
<TicketPreview
                venta={selectedVenta}
                detalles={detalle}
                cliente={selectedVenta.clienteNombre || undefined}
                descuento={descuentoDetalleTotal}
                empresaNombre={empresaConfig?.razonSocial}
                rfc={empresaConfig?.rfc}
                regimenFiscal={empresaConfig?.regimenFiscal}
                codigoPostal={sucursales.find((sucursal) => sucursal.id === selectedVenta.sucursalId)?.codigoPostal}
                telefono={sucursales.find((sucursal) => sucursal.id === selectedVenta.sucursalId)?.telefono}
                direccion={sucursales.find((sucursal) => sucursal.id === selectedVenta.sucursalId)?.direccion}
                logoSrc={logo || undefined}
                mostrarSubtotalIva={mostrarSubtotalIva}
                ivaPorcentaje={ivaPorcentaje}
                anticipoTotal={selectedVenta.anticipoTotal}
                saldoPendiente={selectedVenta.saldoPendiente}
                fechaVencimiento={selectedVenta.fechaVencimiento}
              />
              <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1 }}>
                  Resumen de venta
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Folio completo
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, mb: 2, wordBreak: 'break-all' }}>
                  {selectedVenta.id}
                </Typography>
                <Typography variant="body2">Estado: <strong>{selectedVenta.estado}</strong></Typography>
                <Typography variant="body2">Sucursal: <strong>{selectedVenta.sucursalNombre}</strong></Typography>
                <Typography variant="body2">Cajero: <strong>{selectedVenta.usuarioNombre}</strong></Typography>
                <Typography variant="body2">Productos: <strong>{detalle.length}</strong></Typography>
                <Typography variant="h5" sx={{ fontWeight: 900, mt: 2 }}>
                  {formatMoney(selectedVenta.total)}
                </Typography>
              </Paper>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          {(canManageSale || (user?.role === 'USUARIO' && permitirDevolucionUsuario)) && (
            <AsyncButton
              variant="outlined"
              onClick={openDevolucion}
              disabled={!selectedVenta || selectedVenta.tipoOrigen === 'APARTADO' || selectedVenta.estado === 'CANCELADA' || detalle.length === 0 || loadingDevolucion}
              loading={loadingDevolucion}
              loadingText="Registrando..."
            >
              Devolver
            </AsyncButton>
          )}

{(canManageSale || (user?.role === 'USUARIO' && permitirCancelacionUsuario)) && selectedVenta && (
            selectedVenta.tipoOrigen === 'APARTADO'
              ? selectedVenta.estado === 'ABIERTO' && (
                  <AsyncButton
                    color="error"
                    variant="contained"
                    onClick={openCancelacion}
                    disabled={loadingCancel}
                    loading={loadingCancel}
                    loadingText="Cancelando..."
                  >
                    Cancelar Apartado
                  </AsyncButton>
                )
              : selectedVenta.estado !== 'CANCELADA' && (
                  <AsyncButton
                    color="error"
                    variant="contained"
                    onClick={openCancelacion}
                    disabled={loadingCancel}
                    loading={loadingCancel}
                    loadingText="Cancelando..."
                  >
                    Cancelar Venta
                  </AsyncButton>
                )
          )}
          <AsyncButton
            variant="outlined"
            startIcon={<PrintIcon />}
            onClick={handleReimprimirTicket}
            loading={printing}
            loadingText="Reimprimiendo..."
            disabled={printing || loadingCancel || detalle.length === 0}
          >
            Reimprimir Ticket
          </AsyncButton>
          <Button onClick={handleCloseDetalle} disabled={loadingCancel || printing}>Cerrar</Button>
        </DialogActions>
      </Dialog>

      <HistorialApartadosModal open={openApartados} onClose={() => setOpenApartados(false)} onVentaChange={fetchVentas} />

      <Dialog open={openCancelDialog} onClose={loadingCancel ? undefined : () => { setOpenCancelDialog(false); setCancelStep(0); }} maxWidth="sm" fullWidth>
        <DialogTitle>
          {cancelStep === 0 ? 'Motivo de cancelación'
            : cancelStep === 1 ? 'Autorizar cancelación'
            : 'Opciones de cancelación'}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>

          {cancelStep === 0 && (
            <>
              <Alert severity="warning">
                {selectedVenta?.tipoOrigen === 'APARTADO'
                  ? 'El apartado se cancelará, el stock regresará a la sucursal.'
                  : 'La venta se cancelará.'}
              </Alert>
              <TextField
                label="Motivo de cancelación"
                value={motivoCancelacion}
                onChange={(e) => setMotivoCancelacion(e.target.value)}
                multiline
                minRows={3}
                autoFocus
              />
              {cancelError && <Alert severity="error">{cancelError}</Alert>}
              <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
                <Button onClick={() => { setOpenCancelDialog(false); setCancelStep(0); }} color="inherit">Cancelar</Button>
                <Button variant="contained" onClick={() => {
                  if (!motivoCancelacion.trim()) {
                    setCancelError('El motivo de cancelación es obligatorio.');
                    return;
                  }
                  setCancelError('');
                  setCancelStep(1);
                }}>Continuar</Button>
              </Box>
            </>
          )}

          {cancelStep === 1 && (
            <>
              <Typography variant="body2" color="text.secondary">
                Motivo: <strong>{motivoCancelacion}</strong>
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {user?.role === 'USUARIO'
                  ? 'Ingresa tu contraseña para auto-autorizar la cancelación.'
                  : 'Ingresa la contraseña del autorizador (ADMIN/SUPERADMIN).'}
              </Typography>
              <PasswordField
                label={user?.role === 'USUARIO' ? 'Tu contraseña' : 'Contraseña/PIN autorizador'}
                value={usuarioAutorizoClave}
                onChange={(e) => setUsuarioAutorizoClave(e.target.value)}
                autoFocus
              />
              {cancelError && <Alert severity="error">{cancelError}</Alert>}
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Button onClick={() => { setCancelStep(0); setCancelError(''); }} color="inherit">Atrás</Button>
                <AsyncButton
                  variant="contained"
                  onClick={async () => {
                    if (!usuarioAutorizoClave.trim()) {
                      setCancelError('La contraseña/PIN de autorización es obligatoria.');
                      return;
                    }
                    setCancelError('');
                    setLoadingValidate(true);
                    try {
                      await invoke('validar_clave_autorizacion_cancelacion', {
                        usuarioAutorizoId: user?.id,
                        usuarioAutorizoClave: usuarioAutorizoClave.trim(),
                        ventaId: selectedVenta?.id,
                      });
                      setCancelStep(2);
                    } catch (error) {
                      setCancelError(`Error: ${error}`);
                    } finally {
                      setLoadingValidate(false);
                    }
                  }}
                  loading={loadingValidate}
                  loadingText="Validando..."
                >{user?.role === 'USUARIO' ? 'Auto-autorizar' : 'Autorizar y continuar'}</AsyncButton>
              </Box>
            </>
          )}

          {cancelStep === 2 && (
            <>
              <Alert severity="warning">
                {selectedVenta?.tipoOrigen === 'APARTADO'
                  ? 'El apartado se cancelará, el stock regresará a la sucursal.'
                  : 'Confirma cómo procesar la cancelación de la venta.'}
              </Alert>
              <FormControlLabel
                control={<Switch checked={reintegrarStock} onChange={(e) => setReintegrarStock(e.target.checked)} />}
                label="Reintegrar stock al inventario"
              />
              <FormControlLabel
                control={<Switch checked={devolverDinero} onChange={(e) => setDevolverDinero(e.target.checked)} />}
                label="Devolver el dinero al cliente"
              />
              {devolverDinero && (
                <TextField
                  select
                  label="Método de devolución"
                  value={metodoDevolucion}
                  onChange={(e) => setMetodoDevolucion(e.target.value)}
                  fullWidth
                >
                  <MenuItem value="EFECTIVO">Efectivo</MenuItem>
                  <MenuItem value="TARJETA">Tarjeta</MenuItem>
                  <MenuItem value="TRANSFERENCIA">Transferencia</MenuItem>
                </TextField>
              )}
              {selectedVenta?.tipoOrigen === 'APARTADO' && (
                <FormControlLabel
                  control={<Switch checked={devolverAnticipo} onChange={(e) => setDevolverAnticipo(e.target.checked)} />}
                  label="Devolver anticipo en caja"
                />
              )}
              {cancelError && <Alert severity="error">{cancelError}</Alert>}
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Button onClick={() => { setCancelStep(1); setCancelError(''); }} color="inherit">Atrás</Button>
                <AsyncButton
                  color="error"
                  variant="contained"
                  onClick={handleCancelarVenta}
                  loading={loadingCancel}
                  loadingText="Cancelando..."
                >Confirmar cancelación</AsyncButton>
              </Box>
            </>
          )}

        </DialogContent>
      </Dialog>

      <Dialog open={openDevolucionDialog} onClose={loadingDevolucion ? undefined : () => setOpenDevolucionDialog(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>Registrar devolución</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Alert severity="info">
            Captura solo las cantidades que regresan y el motivo por producto. Marca "Reintegrar stock" si el producto vuelve al anaquel.
          </Alert>

          <TextField
            fullWidth
            label="Buscar producto a devolver"
            value={busquedaDevolucion}
            onChange={(e) => setBusquedaDevolucion(e.target.value)}
            sx={{ mb: 1 }}
          />

          {busquedaDevolucion.trim() && (
            <Box sx={{ mb: 1, maxHeight: 160, overflowY: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1 }}>
              {devolucionRows
                .filter((row) => !addedDetalleIds.has(row.detalleVentaId) && row.descripcion.toLowerCase().includes(busquedaDevolucion.trim().toLowerCase()))
                .map((row) => (
                  <Box key={row.detalleVentaId} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', p: 0.5 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{row.descripcion}</Typography>
                    <Button size="small" onClick={() => {
                      addDevolucionRow(row.detalleVentaId);
                      setBusquedaDevolucion('');
                    }}>+ Agregar</Button>
                  </Box>
                ))}
              {devolucionRows.filter((row) => row.descripcion.toLowerCase().includes(busquedaDevolucion.trim().toLowerCase())).length === 0 && (
                <Typography variant="body2" color="text.secondary">Sin resultados.</Typography>
              )}
            </Box>
          )}

          <Box sx={{ maxHeight: 320, overflowY: 'auto', border: '1px solid', borderColor: busquedaExcede ? 'error.main' : 'divider', borderRadius: 1, p: 1 }}>
            {devolucionRows
              .filter((row) => addedDetalleIds.has(row.detalleVentaId))
              .length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                Busca y agrega productos a devolver.
              </Typography>
            ) : (
              devolucionRows
                .filter((row) => addedDetalleIds.has(row.detalleVentaId))
                .map((row) => {
                  const disponible = row.cantidadVendida - row.cantidadDevuelta;
                  const cantidadNum = Number(row.cantidad || 0);
                  const excede = cantidadNum > disponible;
                  return (
                    <Box key={row.detalleVentaId} sx={{ p: 1, mb: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700, flex: 1 }}>{row.descripcion}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          Vendido: {row.cantidadVendida}{row.cantidadDevuelta > 0 ? ` | Devueltos: ${row.cantidadDevuelta}` : ''}
                        </Typography>
                        <IconButton size="small" onClick={() => removeDevolucionRow(row.detalleVentaId)} sx={{ ml: 1 }}>
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Box>
                      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                        <TextField
                          size="small"
                          label="Devolver"
                          type="number"
                          value={row.cantidad}
                          onChange={(e) => updateDevolucionRow(row.detalleVentaId, { cantidad: e.target.value })}
                          error={excede}
                          helperText={excede ? `Solo puedes devolver ${disponible}` : undefined}
                          slotProps={{ htmlInput: { min: 0, max: disponible, step: 1 } }}
                          sx={{ width: 140 }}
                        />
                        <FormControlLabel
                          control={<Checkbox checked={row.reintegrarStock} onChange={(e: ChangeEvent<HTMLInputElement>) => updateDevolucionRow(row.detalleVentaId, { reintegrarStock: e.target.checked })} />}
                          label="Reintegrar"
                          sx={{ '& .MuiTypography-root': { fontSize: '0.8rem' } }}
                        />
                        <TextField
                          size="small"
                          label="Motivo *"
                          value={row.motivo}
                          onChange={(e) => updateDevolucionRow(row.detalleVentaId, { motivo: e.target.value })}
                          error={cantidadNum > 0 && row.motivo.trim().length < 5}
                          helperText={cantidadNum > 0 && row.motivo.trim().length < 5 ? 'Obligatorio (mínimo 5 caracteres)' : undefined}
                          sx={{ flex: 1, minWidth: 200 }}
                        />
                      </Box>
                    </Box>
                  );
                })
            )}
          </Box>

          {busquedaExcede && (
            <Alert severity="warning">
              Hay productos con cantidad mayor a la vendida. Corrígelos antes de registrar.
            </Alert>
          )}

          <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
            Total estimado a devolver: {formatMoney(totalDevolucionPreview)}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenDevolucionDialog(false)} disabled={loadingDevolucion} color="inherit">Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={handleOpenConfirmarDevolucion}
            disabled={devolucionDisabled}
            loading={loadingDevolucion}
            loadingText="Registrando..."
          >
            Registrar devolución
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={openConfirmarDevolucion} onClose={loadingDevolucion ? undefined : () => setOpenConfirmarDevolucion(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>Confirmar devolución</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Se devolverán {devolucionSeleccionada.length} producto(s) por {formatMoney(totalDevolucionPreview)}.
          </Typography>
          <PasswordField
            label="Contraseña/PIN autorizador"
            value={claveDevolucion}
            onChange={(e) => setClaveDevolucion(e.target.value)}
            autoFocus
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenConfirmarDevolucion(false)} disabled={loadingDevolucion}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={handleRegistrarDevolucion}
            disabled={!claveDevolucion.trim()}
            loading={loadingDevolucion}
            loadingText="Registrando..."
          >
            Confirmar devolución
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(comprobanteDevolucion)}
        onClose={printingComprobante ? undefined : () => setComprobanteDevolucion(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700 }}>Comprobante de devolución</DialogTitle>
        <DialogContent>
          {comprobanteDevolucion && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              <Alert severity="info" sx={{ py: 0.5 }}>
                Comprobante interno de devolución (documento no fiscal).
              </Alert>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Folio venta</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{comprobanteDevolucion.folio}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Fecha y hora</Typography>
                <Typography variant="body2">{comprobanteDevolucion.fecha}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Sucursal</Typography>
                <Typography variant="body2">{comprobanteDevolucion.sucursal}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Usuario</Typography>
                <Typography variant="body2">{comprobanteDevolucion.usuario}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Forma de reembolso</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {etiquetaMetodoPago(comprobanteDevolucion.metodoReembolso)}
                </Typography>
              </Box>
              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 1 }}>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                  Productos devueltos
                </Typography>
                {comprobanteDevolucion.productos.map((item, idx) => (
                  <Box key={`${item.descripcion}-${idx}`} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, mt: 0.5 }}>
                    <Typography variant="body2">
                      {item.cantidad} x {item.descripcion}
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {formatMoney(item.importe)}
                    </Typography>
                  </Box>
                ))}
              </Box>
              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 1, display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>Total devuelto</Typography>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  {formatMoney(comprobanteDevolucion.total)}
                </Typography>
              </Box>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setComprobanteDevolucion(null)} disabled={printingComprobante} color="inherit">
            Cerrar
          </Button>
          {comprobanteDevolucion && (
            <AsyncButton
              variant="contained"
              startIcon={<PrintIcon />}
              onClick={() => void handleImprimirComprobanteDevolucion(comprobanteDevolucion)}
              loading={printingComprobante}
              loadingText="Imprimiendo..."
            >
              Imprimir comprobante
            </AsyncButton>
          )}
        </DialogActions>
      </Dialog>

      <HistorialDevolucionesModal
        open={openHistorialDevoluciones}
        onClose={() => setOpenHistorialDevoluciones(false)}
        sucursalId={isSuperAdmin ? sucursalId || undefined : user?.sucursalId}
      />
      <HistorialCotizacionesModal
        open={openCotizaciones}
        onClose={() => setOpenCotizaciones(false)}
        sucursalId={isSuperAdmin ? sucursalId || undefined : user?.sucursalId}
      />
    </Box>
  );
}
