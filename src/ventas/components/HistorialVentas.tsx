import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { BookmarkBorder as BookmarkBorderIcon, Delete as DeleteIcon, Print as PrintIcon } from '@mui/icons-material';
import { RoleGuard } from '../../auth/components/RoleGuard';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';

import { TicketPreview } from './TicketPreview';
import { buildEscposLogoRaster } from '../utils/escposLogo';
import { HistorialDevolucionesModal } from './HistorialDevolucionesModal';
import { HistorialCotizacionesModal } from './HistorialCotizacionesModal';

interface HistorialVenta {
  id: string;
  fecha: string;
  total: number;
  metodoPago: string;
  efectivoRecibido?: number | null;
  cambioEntregado?: number | null;
  estado: string;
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
  cantidad: number;
  precioVentaPactado: number;
  cantidadDevuelta?: number;
}

interface DevolucionFormRow {
  detalleVentaId: string;
  productoId: string;
  descripcion: string;
  cantidadVendida: number;
  precioVentaPactado: number;
  cantidad: string;
  reintegrarStock: boolean;
  motivo: string;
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

interface HistorialVentasPage {
  rows: HistorialVenta[];
  total: number;
}

const toCents = (value: number) => Math.round((Number.isFinite(value) ? value : 0) * 100);
const fromCents = (value: number) => value / 100;
const roundMoney = (value: number) => fromCents(toCents(value));

interface ApartadoResumen {
  id: string;
  clienteNombre: string;
  sucursalNombre: string;
  usuarioNombre: string;
  fecha: string;
  fechaVencimiento: string | null;
  total: number;
  anticipoTotal: number;
  saldoPendiente: number;
  estado: string;
}

const statusChipColor = (estado: string): 'default' | 'success' | 'warning' | 'error' | 'info' => {
  switch (estado) {
    case 'ABIERTO': return 'warning';
    case 'LIQUIDADO': return 'success';
    case 'CANCELADO': return 'error';
    default: return 'default';
  }
};

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const fmt = (v: number) => money.format(Number.isFinite(v) ? v : 0);

function HistorialApartadosList() {
  const [apartados, setApartados] = useState<ApartadoResumen[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    invoke<ApartadoResumen[]>('get_apartados')
      .then((data) => { if (active) setApartados(data); })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  if (loading) return <Typography color="text.secondary">Cargando...</Typography>;
  if (apartados.length === 0) return <Typography color="text.secondary">No hay apartados registrados.</Typography>;

  return (
    <Box sx={{ maxHeight: 400, overflow: 'auto' }}>
      {apartados.map((a) => (
        <Paper key={a.id} sx={{ p: 1.5, mb: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{a.clienteNombre || 'Mostrador'}</Typography>
            <Typography variant="caption" color="text.secondary">
              {new Date(a.fecha).toLocaleDateString()} — {fmt(a.total)}
              {a.saldoPendiente > 0 ? ` — Saldo: ${fmt(a.saldoPendiente)}` : ''}
            </Typography>
          </Box>
          <Chip label={a.estado} size="small" color={statusChipColor(a.estado)} />
        </Paper>
      ))}
    </Box>
  );
}

export function HistorialVentasView() {
  const { user } = useAuth();
  const { sucursales, usuarios } = useCatalogos();
  const { logo } = useConfig();
  const { showFeedback } = useFeedback();
  const navigate = useNavigate();
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const [ventas, setVentas] = useState<HistorialVenta[]>([]);
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [folioSearch, setFolioSearch] = useState('');
  const [sucursalId, setSucursalId] = useState('');
  const [usuarioId, setUsuarioId] = useState('');
  const [selectedVenta, setSelectedVenta] = useState<HistorialVenta | null>(null);
  const [detalle, setDetalle] = useState<HistorialVentaDetalle[]>([]);
  const [loadingCancel, setLoadingCancel] = useState(false);
  const [openCancelDialog, setOpenCancelDialog] = useState(false);
  const [motivoCancelacion, setMotivoCancelacion] = useState('');
  const [usuarioAutorizoClave, setUsuarioAutorizoClave] = useState('');
  const [cancelError, setCancelError] = useState('');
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
  const [busquedaDevolucion, setBusquedaDevolucion] = useState('');
  const [empresaConfig, setEmpresaConfig] = useState<EmpresaConfigFiscal | null>(null);
  const [mostrarSubtotalIva, setMostrarSubtotalIva] = useState(true);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSizeState] = useState(10);
  const [totalRows, setTotalRows] = useState(0);
  const debouncedFolioSearch = useDebouncedValue(folioSearch, 250);
  const detalleRequestRef = useRef(0);

  const fetchVentas = async (active = () => true) => {
    const filtro = {
      fechaInicio: fechaInicio ? `${fechaInicio}T00:00:00.000Z` : undefined,
      fechaFin: fechaFin ? `${fechaFin}T23:59:59.999Z` : undefined,
      sucursalId: isSuperAdmin ? sucursalId || undefined : user?.sucursalId,
      usuarioId: usuarioId || undefined,
      folio: debouncedFolioSearch.trim() || undefined,
    };
    const data = await invoke<HistorialVentasPage>('get_historial_ventas_page', { filtro, page, pageSize });
    if (active()) {
      setVentas(data.rows);
      setTotalRows(data.total);
    }
  };

  useEffect(() => {
    let active = true;
    fetchVentas(() => active).catch((error) => console.error('Error historial ventas:', error));
    return () => {
      active = false;
    };
  }, [fechaInicio, fechaFin, sucursalId, usuarioId, user?.sucursalId, isSuperAdmin, debouncedFolioSearch, page, pageSize]);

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
      await invoke('imprimir_ticket_y_abrir_caja', {
        printerName,
        paperWidth,
        ticketDensity: config.ticketDensity ?? 2,
        abrirCajon: false,
        ticket: {
          folio: selectedVenta.id.slice(0, 8).toUpperCase(),
          fecha: new Date(selectedVenta.fecha).toLocaleString(),
          cajero: selectedVenta.usuarioNombre,
          sucursal: selectedVenta.sucursalNombre,
          logoBytes,
          empresaNombre: empresaConfig?.razonSocial,
          rfc: empresaConfig?.rfc,
          regimenFiscal: empresaConfig?.regimenFiscal,
          codigoPostal: sucursal?.codigoPostal,
          metodoPago: selectedVenta.metodoPago,
          estado: selectedVenta.estado,
          productos: detalle.map((item) => ({
            descripcion: item.descripcion,
            marca: item.marca,
            cantidad: item.cantidad,
            precioUnitario: item.precioVentaPactado,
            importe: roundMoney(item.cantidad * item.precioVentaPactado),
          })),
          subtotal: roundMoney(selectedVenta.total / 1.16),
          descuento: 0,
          total: roundMoney(selectedVenta.total),
          recibido: selectedVenta.metodoPago === 'EFECTIVO' ? roundMoney(selectedVenta.efectivoRecibido ?? selectedVenta.total) : undefined,
          cambio: selectedVenta.metodoPago === 'EFECTIVO' ? roundMoney(selectedVenta.cambioEntregado ?? 0) : undefined,
          mensaje: '¡Gracias por su compra!',
          mostrarSubtotalIva,
        },
      });
      showFeedback('Ticket reimpreso correctamente.');
    } catch (error) {
      setDetailError(`Error al reimprimir ticket: ${error}`);
    } finally {
      setPrinting(false);
    }
  };

  const handleCancelarVenta = async () => {
    if (!selectedVenta) return;
    if (!user) {
      setCancelError('No hay una sesión activa para autorizar la cancelación.');
      return;
    }
    if (!motivoCancelacion.trim() || !usuarioAutorizoClave.trim()) {
      setCancelError('Motivo y contraseña/PIN de autorización son obligatorios.');
      return;
    }
    setLoadingCancel(true);
    setCancelError('');
    try {
      await invoke('cancelar_venta', {
        ventaId: selectedVenta.id,
        usuarioAutorizoId: user.id,
        usuarioAutorizoClave: usuarioAutorizoClave.trim(),
        motivoCancelacion: motivoCancelacion.trim(),
        fechaCancelacion: new Date().toISOString(),
      });
      const ventaActualizada = { ...selectedVenta, estado: 'CANCELADA' };
      setSelectedVenta(ventaActualizada);
      setVentas((prev) => prev.map((v) => (v.id === ventaActualizada.id ? ventaActualizada : v)));
      setOpenCancelDialog(false);
      setMotivoCancelacion('');
      setUsuarioAutorizoClave('');
    } catch (error) {
      setCancelError(`Error al cancelar venta: ${error}`);
    } finally {
      setLoadingCancel(false);
    }
  };
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const fromRow = totalRows === 0 ? 0 : page * pageSize + 1;
  const toRow = Math.min((page + 1) * pageSize, totalRows);
  const setPageSize = (value: number) => {
    setPageSizeState(value);
    setPage(0);
  };
  const resetPage = () => setPage(0);

  const openCancelacion = () => {
    setMotivoCancelacion('');
    setUsuarioAutorizoClave('');
    setCancelError('');
    setOpenCancelDialog(true);
  };

  const cancelacionDisabled = loadingCancel || !motivoCancelacion.trim() || !usuarioAutorizoClave.trim();
  const openDevolucion = () => {
    if (!selectedVenta || detalle.length === 0) return;
    setDevolucionRows(
      detalle.map((item) => ({
        detalleVentaId: item.id,
        productoId: item.productoId,
        descripcion: item.descripcion,
        cantidadVendida: item.cantidad,
        precioVentaPactado: item.precioVentaPactado,
        cantidad: '',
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
    .map((row) => ({ ...row, cantidadNumber: Number(row.cantidad || 0) }))
    .filter((row) => Number.isFinite(row.cantidadNumber) && row.cantidadNumber > 0);
  const totalDevolucionPreview = devolucionSeleccionada.reduce(
    (sum, row) => sum + roundMoney(row.cantidadNumber * row.precioVentaPactado),
    0,
  );
  const devolucionDisabled =
    loadingDevolucion ||
    devolucionSeleccionada.length === 0 ||
    devolucionSeleccionada.some((row) => row.cantidadNumber > row.cantidadVendida) ||
    devolucionSeleccionada.some((row) => !row.motivo.trim());

  const addedDetalleIds = useMemo(() => new Set(devolucionRows.filter((r) => Number(r.cantidad || 0) > 0).map((r) => r.detalleVentaId)), [devolucionRows]);

  const busquedaExcede = devolucionSeleccionada.some((row) => row.cantidadNumber > row.cantidadVendida);

  const addDevolucionRow = (detalleVentaId: string) => {
    setDevolucionRows((prev) => prev.map((row) =>
      row.detalleVentaId === detalleVentaId ? { ...row, cantidad: String(row.cantidadVendida) } : row
    ));
  };

  const removeDevolucionRow = (detalleVentaId: string) => {
    setDevolucionRows((prev) => prev.map((row) =>
      row.detalleVentaId === detalleVentaId ? { ...row, cantidad: '', motivo: '' } : row
    ));
  };

  const handleOpenConfirmarDevolucion = () => {
    setClaveDevolucion('');
    setOpenConfirmarDevolucion(true);
  };

  const handleRegistrarDevolucion = async () => {
    if (!selectedVenta || !user || devolucionDisabled) return;
    setLoadingDevolucion(true);
    setDetailError('');
    try {
      await invoke('registrar_devolucion', {
        devolucion: {
          id: crypto.randomUUID(),
          ventaId: selectedVenta.id,
          usuarioSolicitoId: user.id,
          usuarioAutorizoId: user.id,
          usuarioAutorizoClave: claveDevolucion.trim(),
          motivo: devolucionSeleccionada.map((r) => r.motivo).filter(Boolean).join('; ') || 'Devolución de productos',
          fecha: new Date().toISOString(),
          detalles: devolucionSeleccionada.map((row) => ({
            id: crypto.randomUUID(),
            detalleVentaId: row.detalleVentaId,
            productoId: row.productoId,
            cantidad: row.cantidadNumber,
            reintegrarStock: row.reintegrarStock,
            motivo: row.motivo,
          })),
        },
      });
      setOpenDevolucionDialog(false);
      setOpenConfirmarDevolucion(false);
      if (selectedVenta) openDetalle(selectedVenta);
      showFeedback('Devolución registrada correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar devolución: ${error}`, 'error');
    } finally {
      setLoadingDevolucion(false);
    }
  };

  useDialogHotkeys({
    open: openCancelDialog,
    disabled: cancelacionDisabled,
    cancelDisabled: loadingCancel,
    onConfirm: handleCancelarVenta,
    onCancel: () => setOpenCancelDialog(false),
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 3 }}>
        Historial de Ventas
      </Typography>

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
          <TextField select label="Usuario" value={usuarioId} onChange={(e) => { setUsuarioId(e.target.value); resetPage(); }} sx={{ flex: '1 1 180px', minWidth: { xs: '100%', sm: 200, md: 180 } }}>
            <MenuItem value="">Todos</MenuItem>
            {usuarios.map((usuario) => (
              <MenuItem key={usuario.id} value={usuario.id}>{usuario.nombre}</MenuItem>
            ))}
          </TextField>
        </Box>
      </Paper>

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 2, gap: 1 }}>
        <Button variant="outlined" onClick={() => setOpenCotizaciones(true)}>
          Cotizaciones
        </Button>
        <Button variant="outlined" startIcon={<BookmarkBorderIcon />} onClick={() => setOpenApartados(true)}>
          Apartados
        </Button>
        <Button variant="outlined" onClick={() => setOpenHistorialDevoluciones(true)} disabled={isSuperAdmin ? !sucursalId : !user?.sucursalId}>
          Historial de devoluciones
        </Button>
      </Box>

      <BusinessTable
        headers={[
          { label: 'Folio' },
          { label: 'Fecha' },
          { label: 'Sucursal' },
          { label: 'Usuario' },
          { label: 'Método' },
          { label: 'Estado' },
          { label: 'Total' },
          { label: 'Detalle' },
        ]}
      >
        <TableBody>
              {ventas.map((venta) => (
                <TableRow key={venta.id} hover>
                  <TableCell>{venta.id.slice(0, 8)}</TableCell>
                  <TableCell>{new Date(venta.fecha).toLocaleString()}</TableCell>
                  <TableCell>{venta.sucursalNombre}</TableCell>
                  <TableCell>{venta.usuarioNombre}</TableCell>
                  <TableCell>{venta.metodoPago}</TableCell>
                  <TableCell>{venta.estado}</TableCell>
                  <TableCell>${venta.total.toFixed(2)}</TableCell>
                  <TableCell>
                    <Button size="small" onClick={() => openDetalle(venta)}>Ver ticket</Button>
                  </TableCell>
                </TableRow>
              ))}
              {ventas.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    No hay ventas para los filtros seleccionados.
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
                empresaNombre={empresaConfig?.razonSocial}
                rfc={empresaConfig?.rfc}
                regimenFiscal={empresaConfig?.regimenFiscal}
                codigoPostal={sucursales.find((sucursal) => sucursal.id === selectedVenta.sucursalId)?.codigoPostal}
                logoSrc={logo || undefined}
                mostrarSubtotalIva={mostrarSubtotalIva}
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
                  ${selectedVenta.total.toFixed(2)}
                </Typography>
              </Paper>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <RoleGuard allowedRoles={['SUPERADMIN', 'ADMIN']}>
            <AsyncButton
              variant="outlined"
              onClick={openDevolucion}
              disabled={!selectedVenta || selectedVenta.estado === 'CANCELADA' || detalle.length === 0 || loadingDevolucion}
              loading={loadingDevolucion}
              loadingText="Registrando..."
            >
              Devolver
            </AsyncButton>

            <AsyncButton
              color="error"
              variant="contained"
              onClick={openCancelacion}
              disabled={!selectedVenta || selectedVenta.estado === 'CANCELADA' || loadingCancel}
              loading={loadingCancel}
              loadingText="Cancelando..."
            >
              Cancelar Venta
            </AsyncButton>
          </RoleGuard>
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

      <Dialog open={openCancelDialog} onClose={loadingCancel ? undefined : () => setOpenCancelDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Autorizar cancelación</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Alert severity="warning">
            La venta se cancelará, el stock regresará a la sucursal y se registrará la salida de efectivo en caja.
          </Alert>
          {cancelError && <Alert severity="error">{cancelError}</Alert>}
          <TextField
            label="Motivo de cancelación"
            value={motivoCancelacion}
            onChange={(e) => setMotivoCancelacion(e.target.value)}
            multiline
            minRows={3}
            autoFocus
          />
          <TextField
            label="Contraseña/PIN autorizador"
            type="password"
            value={usuarioAutorizoClave}
            onChange={(e) => setUsuarioAutorizoClave(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenCancelDialog(false)} disabled={loadingCancel} color="inherit">Cancelar</Button>
          <AsyncButton
            color="error"
            variant="contained"
            onClick={handleCancelarVenta}
            disabled={cancelacionDisabled}
            loading={loadingCancel}
            loadingText="Cancelando..."
          >
            Confirmar cancelación
          </AsyncButton>
        </DialogActions>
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
                  const cantidadNum = Number(row.cantidad || 0);
                  const excede = cantidadNum > row.cantidadVendida;
                  return (
                    <Box key={row.detalleVentaId} sx={{ p: 1, mb: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700, flex: 1 }}>{row.descripcion}</Typography>
                        <Typography variant="caption" color="text.secondary">Vendido: {row.cantidadVendida}</Typography>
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
                          helperText={excede ? 'Supera lo vendido' : undefined}
                          slotProps={{ htmlInput: { min: 0, max: row.cantidadVendida, step: 1 } }}
                          sx={{ width: 120 }}
                        />
                        <FormControlLabel
                          control={<Checkbox checked={row.reintegrarStock} onChange={(e) => updateDevolucionRow(row.detalleVentaId, { reintegrarStock: e.target.checked })} />}
                          label="Reintegrar"
                          sx={{ '& .MuiTypography-root': { fontSize: '0.8rem' } }}
                        />
                        <TextField
                          size="small"
                          label="Motivo"
                          value={row.motivo}
                          onChange={(e) => updateDevolucionRow(row.detalleVentaId, { motivo: e.target.value })}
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
            Total estimado a devolver: ${roundMoney(totalDevolucionPreview).toFixed(2)}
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

      <Dialog open={openConfirmarDevolucion} onClose={() => setOpenConfirmarDevolucion(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>Confirmar devolución</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Se devolverán {devolucionSeleccionada.length} producto(s) por ${roundMoney(totalDevolucionPreview).toFixed(2)}.
          </Typography>
          <TextField
            label="Contraseña/PIN autorizador"
            type="password"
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

      <HistorialDevolucionesModal
        open={openHistorialDevoluciones}
        onClose={() => setOpenHistorialDevoluciones(false)}
        sucursalId={sucursalId}
      />
      <HistorialCotizacionesModal
        open={openCotizaciones}
        onClose={() => setOpenCotizaciones(false)}
        sucursalId={sucursalId}
      />
      <Dialog open={openApartados} onClose={() => setOpenApartados(false)} maxWidth="md" fullWidth>
        <DialogTitle>Historial de apartados</DialogTitle>
        <DialogContent>
          <HistorialApartadosList />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setOpenApartados(false); navigate('/apartados'); }} color="primary">
            Ir a gestión de apartados
          </Button>
          <Button onClick={() => setOpenApartados(false)} color="inherit">Cerrar</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
