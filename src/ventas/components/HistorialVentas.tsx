import { useEffect, useRef, useState } from 'react';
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
  MenuItem,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Print as PrintIcon } from '@mui/icons-material';
import { RoleGuard } from '../../auth/components/RoleGuard';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { dialogActionsSx, dialogContentSx } from '../../shared/ui/patterns';
import { TicketPreview } from './TicketPreview';
import { buildEscposLogoRaster } from '../utils/escposLogo';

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
}

interface DevolucionFormRow {
  detalleVentaId: string;
  productoId: string;
  descripcion: string;
  cantidadVendida: number;
  precioVentaPactado: number;
  cantidad: string;
  reintegrarStock: boolean;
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

export function HistorialVentasView() {
  const { user } = useAuth();
  const { sucursales, usuarios } = useCatalogos();
  const { logo } = useConfig();
  const { showFeedback } = useFeedback();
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
  const [motivoDevolucion, setMotivoDevolucion] = useState('');
  const [claveDevolucion, setClaveDevolucion] = useState('');
  const [loadingDevolucion, setLoadingDevolucion] = useState(false);
  const [openGarantiaDialog, setOpenGarantiaDialog] = useState(false);
  const [garantiaDetalleId, setGarantiaDetalleId] = useState('');
  const [motivoGarantia, setMotivoGarantia] = useState('');
  const [loadingGarantia, setLoadingGarantia] = useState(false);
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
    if (printing || loadingCancel || loadingDevolucion || loadingGarantia) return;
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
      })),
    );
    setMotivoDevolucion('');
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
    !motivoDevolucion.trim() ||
    !claveDevolucion.trim() ||
    devolucionSeleccionada.length === 0 ||
    devolucionSeleccionada.some((row) => row.cantidadNumber > row.cantidadVendida);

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
          motivo: motivoDevolucion.trim(),
          fecha: new Date().toISOString(),
          detalles: devolucionSeleccionada.map((row) => ({
            id: crypto.randomUUID(),
            detalleVentaId: row.detalleVentaId,
            productoId: row.productoId,
            cantidad: row.cantidadNumber,
            reintegrarStock: row.reintegrarStock,
          })),
        },
      });
      setOpenDevolucionDialog(false);
      showFeedback('Devolución registrada correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar devolución: ${error}`, 'error');
    } finally {
      setLoadingDevolucion(false);
    }
  };

  const openGarantia = () => {
    if (detalle.length === 0) return;
    setGarantiaDetalleId(detalle[0]?.id ?? '');
    setMotivoGarantia('');
    setOpenGarantiaDialog(true);
  };

  const garantiaDisabled = loadingGarantia || !garantiaDetalleId || !motivoGarantia.trim();

  const handleRegistrarGarantia = async () => {
    if (!selectedVenta || !user || garantiaDisabled) return;
    const detalleSeleccionado = detalle.find((item) => item.id === garantiaDetalleId);
    if (!detalleSeleccionado) return;
    setLoadingGarantia(true);
    try {
      await invoke('registrar_garantia', {
        garantia: {
          id: crypto.randomUUID(),
          ventaId: selectedVenta.id,
          detalleVentaId: detalleSeleccionado.id,
          productoId: detalleSeleccionado.productoId,
          usuarioRegistroId: user.id,
          fechaRegistro: new Date().toISOString(),
          motivo: motivoGarantia.trim(),
        },
      });
      setOpenGarantiaDialog(false);
      showFeedback('Garantía registrada correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar garantía: ${error}`, 'error');
    } finally {
      setLoadingGarantia(false);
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
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(5, minmax(180px, 1fr))' } }}>
          <TextField label="Fecha inicio" type="date" value={fechaInicio} onChange={(e) => { setFechaInicio(e.target.value); resetPage(); }} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField label="Fecha fin" type="date" value={fechaFin} onChange={(e) => { setFechaFin(e.target.value); resetPage(); }} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField
            label="Buscar por folio"
            value={folioSearch}
            onChange={(e) => { setFolioSearch(e.target.value); resetPage(); }}
            placeholder="Ej: A1B2C3D4"
          />
          {isSuperAdmin && (
            <TextField select label="Sucursal" value={sucursalId} onChange={(e) => { setSucursalId(e.target.value); resetPage(); }}>
              <MenuItem value="">Todas</MenuItem>
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
              ))}
            </TextField>
          )}
          <TextField select label="Usuario" value={usuarioId} onChange={(e) => { setUsuarioId(e.target.value); resetPage(); }}>
            <MenuItem value="">Todos</MenuItem>
            {usuarios.map((usuario) => (
              <MenuItem key={usuario.id} value={usuario.id}>{usuario.nombre}</MenuItem>
            ))}
          </TextField>
        </Box>
      </Paper>

      <Paper elevation={0} sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider', overflow: 'hidden' }}>
        <TableContainer>
          <Table sx={{ '& th, & td': { textAlign: 'center', verticalAlign: 'middle' } }}>
            <TableHead sx={{ bgcolor: 'background.default' }}>
              <TableRow>
                <TableCell sx={{ fontWeight: 600 }}>Folio</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Fecha</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Sucursal</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Usuario</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Método</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Estado</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Total</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Detalle</TableCell>
              </TableRow>
            </TableHead>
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
          </Table>
        </TableContainer>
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
      </Paper>

      <Dialog open={Boolean(selectedVenta)} onClose={handleCloseDetalle} maxWidth="md" fullWidth>
        <DialogTitle>Detalle de Venta</DialogTitle>
        <DialogContent sx={dialogContentSx}>
          {detailError && <Alert severity="error" sx={{ mb: 2 }}>{detailError}</Alert>}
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
        <DialogActions sx={dialogActionsSx}>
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
              variant="outlined"
              onClick={openGarantia}
              disabled={!selectedVenta || selectedVenta.estado === 'CANCELADA' || detalle.length === 0 || loadingGarantia}
              loading={loadingGarantia}
              loadingText="Registrando..."
            >
              Garantía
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
        <DialogContent sx={dialogContentSx}>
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
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={() => setOpenCancelDialog(false)} disabled={loadingCancel}>Cancelar</Button>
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
        <DialogTitle>Registrar devolución</DialogTitle>
        <DialogContent sx={dialogContentSx}>
          <Alert severity="info">
            Captura solo las cantidades que regresan. Si el producto vuelve al anaquel, deja activa la casilla de reintegrar stock.
          </Alert>
          <TableContainer component={Paper} elevation={0} sx={{ border: '1px solid', borderColor: 'divider' }}>
            <Table size="small" sx={{ '& th, & td': { textAlign: 'center', verticalAlign: 'middle' } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Producto</TableCell>
                  <TableCell align="right">Vendido</TableCell>
                  <TableCell align="right">Devolver</TableCell>
                  <TableCell align="center">Stock</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {devolucionRows.map((row) => (
                  <TableRow key={row.detalleVentaId}>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>{row.descripcion}</Typography>
                      <Typography variant="caption" color="text.secondary">${row.precioVentaPactado.toFixed(2)} c/u</Typography>
                    </TableCell>
                    <TableCell align="right">{row.cantidadVendida}</TableCell>
                    <TableCell align="right">
                      <TextField
                        size="small"
                        type="number"
                        value={row.cantidad}
                        onChange={(event) => updateDevolucionRow(row.detalleVentaId, { cantidad: event.target.value })}
                        slotProps={{ htmlInput: { min: 0, max: row.cantidadVendida, step: 1 } }}
                        sx={{ width: 110 }}
                      />
                    </TableCell>
                    <TableCell align="center">
                      <Checkbox
                        checked={row.reintegrarStock}
                        onChange={(event) => updateDevolucionRow(row.detalleVentaId, { reintegrarStock: event.target.checked })}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <TextField
            label="Motivo de devolución"
            value={motivoDevolucion}
            onChange={(event) => setMotivoDevolucion(event.target.value)}
            multiline
            minRows={3}
            fullWidth
          />
          <TextField
            label="Contraseña/PIN autorizador"
            type="password"
            value={claveDevolucion}
            onChange={(event) => setClaveDevolucion(event.target.value)}
            fullWidth
          />
          <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
            Total estimado a devolver: ${roundMoney(totalDevolucionPreview).toFixed(2)}
          </Typography>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={() => setOpenDevolucionDialog(false)} disabled={loadingDevolucion}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={handleRegistrarDevolucion}
            disabled={devolucionDisabled}
            loading={loadingDevolucion}
            loadingText="Registrando..."
          >
            Registrar devolución
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={openGarantiaDialog} onClose={loadingGarantia ? undefined : () => setOpenGarantiaDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Registrar garantía</DialogTitle>
        <DialogContent sx={dialogContentSx}>
          <TextField
            select
            label="Producto"
            value={garantiaDetalleId}
            onChange={(event) => setGarantiaDetalleId(event.target.value)}
            fullWidth
          >
            {detalle.map((item) => (
              <MenuItem key={item.id} value={item.id}>
                {item.descripcion}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Motivo / falla reportada"
            value={motivoGarantia}
            onChange={(event) => setMotivoGarantia(event.target.value)}
            multiline
            minRows={4}
            fullWidth
          />
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={() => setOpenGarantiaDialog(false)} disabled={loadingGarantia}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={handleRegistrarGarantia}
            disabled={garantiaDisabled}
            loading={loadingGarantia}
            loadingText="Registrando..."
          >
            Registrar garantía
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
