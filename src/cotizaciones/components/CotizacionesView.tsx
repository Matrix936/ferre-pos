import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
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
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Visibility as ViewIcon,
  LocalShipping as EnviarIcon,
  Cancel as CancelarIcon,
  ShoppingCart as ConvertirIcon,
  Save as SaveIcon,
  Today as VencerIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { useAuth } from '../../auth/context/AuthContext';

interface ClienteItem {
  id: string;
  nombre: string;
}

interface CotizacionRow {
  id: string;
  clienteId: string;
  clienteNombre: string;
  sucursalId: string;
  sucursalNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  vigenciaDias: number;
  fechaVencimiento: string;
  estado: string;
  observaciones: string;
  ventaId: string | null;
}

interface CotizacionFull extends CotizacionRow {
  detalles: CotizacionDetalleRow[];
}

interface CotizacionDetalleRow {
  id: string;
  cotizacionId: string;
  productoId: string;
  productoDescripcion: string;
  cantidad: number;
  precioUnitario: number;
  tipoPrecio: string;
}

const estadosValidos = [
  { value: 'BORRADOR', label: 'Borrador', color: 'default' },
  { value: 'ENVIADA', label: 'Enviada', color: 'info' },
  { value: 'ACEPTADA', label: 'Aceptada', color: 'success' },
  { value: 'VENCIDA', label: 'Vencida', color: 'error' },
  { value: 'CANCELADA', label: 'Cancelada', color: 'error' },
] as const;

export function CotizacionesView() {
  const { user } = useAuth();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [clientes, setClientes] = useState<ClienteItem[]>([]);
  const [cotizaciones, setCotizaciones] = useState<CotizacionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const activeRef = useRef(true);

  const [openNew, setOpenNew] = useState(false);
  const [clienteId, setClienteId] = useState('');
  const [vigencia, setVigencia] = useState('15');
  const [obs, setObs] = useState('');
  const [detalles, setDetalles] = useState<{ productoId: string; cantidad: string; precioUnitario: string; tipoPrecio: string }[]>([]);
  const [saving, setSaving] = useState(false);

  const [openDetail, setOpenDetail] = useState(false);
  const [detailCot, setDetailCot] = useState<CotizacionFull | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [converting, setConverting] = useState(false);

  const cargar = async () => {
    setLoading(true);
    try {
      const rows = await invoke<CotizacionRow[]>('get_cotizaciones', { clienteId: null as string | null });
      if (!activeRef.current) return;
      setCotizaciones(rows);
    } catch (e: unknown) {
      if (activeRef.current) showFeedback(`Error al cargar: ${e}`, 'error');
    } finally {
      if (activeRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    activeRef.current = true;
    cargar();
    return () => { activeRef.current = false; };
  }, []);

  useEffect(() => {
    invoke<ClienteItem[]>('get_clientes').then((data) => {
      if (activeRef.current) setClientes(data);
    }).catch(() => {});
  }, []);

  const filtrados = cotizaciones.filter((c) => {
    const s = search.toLowerCase();
    return c.clienteNombre.toLowerCase().includes(s) || c.id.slice(0, 8).toLowerCase().includes(s);
  });
  const pager = useLocalPagination(filtrados, 10);

  const resetNewForm = () => {
    setClienteId('');
    setVigencia('15');
    setObs('');
    setDetalles([{ productoId: '', cantidad: '1', precioUnitario: '', tipoPrecio: 'MOSTRADOR' }]);
  };

  const agregarLinea = () => setDetalles([...detalles, { productoId: '', cantidad: '1', precioUnitario: '', tipoPrecio: 'MOSTRADOR' }]);
  const quitarLinea = (i: number) => setDetalles(detalles.filter((_, idx) => idx !== i));
  const updateLinea = (i: number, field: string, value: string) => {
    const next = [...detalles];
    next[i] = { ...next[i], [field]: value };
    setDetalles(next);
  };

  const guardarCotizacion = async () => {
    const confirmed = await confirmAction({
      title: 'Crear cotización',
      message: '¿Confirmas crear esta cotización?',
      confirmText: 'Crear',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await invoke('create_cotizacion', {
        input: {
          clienteId,
          sucursalId: user?.sucursalId ?? '',
          fecha: new Date().toISOString(),
          vigenciaDias: parseInt(vigencia, 10) || 15,
          observaciones: obs.trim() || undefined,
          detalles: detalles.map((d) => ({
            productoId: d.productoId.trim(),
            cantidad: parseFloat(d.cantidad) || 0,
            precioUnitario: parseFloat(d.precioUnitario) || 0,
            tipoPrecio: d.tipoPrecio || 'MOSTRADOR',
          })),
        },
      });
      showFeedback('Cotización creada correctamente.');
      setOpenNew(false);
      await cargar();
    } catch (e: unknown) {
      showFeedback(`Error al crear: ${e}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const abrirDetalle = async (id: string) => {
    setOpenDetail(true);
    setLoadingDetail(true);
    try {
      const full = await invoke<CotizacionFull>('get_cotizacion_detalle', { id });
      setDetailCot(full);
    } catch (e: unknown) {
      showFeedback(`Error al cargar: ${e}`, 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const cambiarEstado = async (id: string, nuevoEstado: string) => {
    const labels: Record<string, string> = { ENVIADA: 'enviar', CANCELADA: 'cancelar', VENCIDA: 'marcar vencida' };
    const confirmed = await confirmAction({
      title: `${labels[nuevoEstado]?.charAt(0).toUpperCase() ?? ''}${labels[nuevoEstado]?.slice(1) ?? nuevoEstado} cotización`,
      message: `¿Confirmas ${labels[nuevoEstado] ?? nuevoEstado} esta cotización?`,
      confirmText: labels[nuevoEstado]?.charAt(0).toUpperCase() + (labels[nuevoEstado]?.slice(1) ?? nuevoEstado),
    });
    if (!confirmed) return;
    try {
      await invoke('update_cotizacion_estado', { id, estado: nuevoEstado, observaciones: null as string | null });
      showFeedback('Cotización actualizada');
      await cargar();
      if (openDetail) setOpenDetail(false);
    } catch (e: unknown) {
      showFeedback(`Error: ${e}`, 'error');
    }
  };

  const convertir = async (id: string) => {
    const confirmed = await confirmAction({
      title: 'Convertir a venta',
      message: '¿Convertir esta cotización en una venta? Se descontará inventario y se marcará como ACEPTADA.',
      confirmText: 'Convertir',
    });
    if (!confirmed) return;
    setConverting(true);
    try {
      const ventaId = await invoke<string>('convertir_cotizacion_a_venta', { id });
      showFeedback(`Cotización convertida a venta #${ventaId.slice(0, 8)}`);
      await cargar();
      if (openDetail) setOpenDetail(false);
    } catch (e: unknown) {
      showFeedback(`Error: ${e}`, 'error');
    } finally {
      setConverting(false);
    }
  };

  const estadoChip = (estado: string) => {
    const found = estadosValidos.find((e) => e.value === estado);
    return <Chip label={found?.label ?? estado} size="small" color={(found?.color ?? 'default') as 'warning' | 'info' | 'primary' | 'success' | 'error' | 'default'} variant="outlined" />;
  };

  const accionesEstado = (estado: string) => {
    if (estado === 'BORRADOR') return ['ENVIADA', 'CANCELADA', 'CONVERTIR'];
    if (estado === 'ENVIADA') return ['CANCELADA', 'VENCIDA', 'CONVERTIR'];
    return [];
  };

  const totalDetalle = (det: CotizacionDetalleRow[]) => det.reduce((s, d) => s + d.cantidad * d.precioUnitario, 0);

  const fmt = (v: number) => {
    if (Number.isInteger(v)) return v.toString();
    return v.toFixed(2);
  };

  useDialogHotkeys({
    open: openNew,
    disabled: !clienteId || detalles.some((d) => !d.productoId.trim()),
    cancelDisabled: saving,
    onConfirm: guardarCotizacion,
    onCancel: () => setOpenNew(false),
  });

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Cotizaciones</Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { resetNewForm(); setOpenNew(true); }}>
          Nueva cotización
        </Button>
      </Box>

      <TextField fullWidth size="small" placeholder="Buscar por cliente o ID..." value={search} onChange={(e) => setSearch(e.target.value)} sx={{ mb: 2 }} />

      <Paper>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 600 }}>Cliente</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Sucursal</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Fecha</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Vigencia</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Estado</TableCell>
                <TableCell sx={{ fontWeight: 600 }} align="right">Acciones</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pager.paginatedRows.length === 0 ? (
                <TableRow><TableCell colSpan={6} align="center">No se encontraron cotizaciones</TableCell></TableRow>
              ) : (
                pager.paginatedRows.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{c.clienteNombre}</TableCell>
                    <TableCell>{c.sucursalNombre}</TableCell>
                    <TableCell>{new Date(c.fecha).toLocaleDateString()}</TableCell>
                    <TableCell>{new Date(c.fechaVencimiento).toLocaleDateString()}</TableCell>
                    <TableCell>{estadoChip(c.estado)}</TableCell>
                    <TableCell align="right">
                      <IconButton size="small" onClick={() => abrirDetalle(c.id)}><ViewIcon fontSize="small" /></IconButton>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePager
          page={pager.page} pageSize={pager.pageSize} totalPages={pager.totalPages} totalRows={pager.totalRows}
          fromRow={pager.fromRow} toRow={pager.toRow} canPreviousPage={pager.canPreviousPage} canNextPage={pager.canNextPage}
          onPreviousPage={pager.previousPage} onNextPage={pager.nextPage} onPageSizeChange={pager.setPageSize}
          rowLabel="cotizaciones"
        />
      </Paper>

      <Dialog open={openNew} onClose={() => setOpenNew(false)} fullWidth maxWidth="md">
        <DialogTitle>Nueva cotización</DialogTitle>
        <DialogContent>
          <TextField select fullWidth label="Cliente" size="small" value={clienteId} onChange={(e) => setClienteId(e.target.value)} sx={{ mb: 1.5, mt: 1 }}>
            {clientes.map((c) => <MenuItem key={c.id} value={c.id}>{c.nombre}</MenuItem>)}
          </TextField>
          <Box sx={{ display: 'flex', gap: 1.5, mb: 1.5 }}>
            <TextField label="Vigencia (días)" type="number" size="small" value={vigencia} onChange={(e) => setVigencia(e.target.value)} sx={{ flex: 1 }} />
            <TextField fullWidth label="Observaciones" size="small" multiline rows={2} value={obs} onChange={(e) => setObs(e.target.value)} sx={{ flex: 2 }} />
          </Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>Productos</Typography>
          {detalles.map((d, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, mb: 1, alignItems: 'center' }}>
              <TextField size="small" label="ID Producto" value={d.productoId} onChange={(e) => updateLinea(i, 'productoId', e.target.value)} sx={{ flex: 1.5 }} />
              <TextField size="small" label="Cantidad" type="number" value={d.cantidad} onChange={(e) => updateLinea(i, 'cantidad', e.target.value)} sx={{ flex: 1 }} />
              <TextField size="small" label="Precio" type="number" value={d.precioUnitario} onChange={(e) => updateLinea(i, 'precioUnitario', e.target.value)} sx={{ flex: 1 }} />
              <TextField select size="small" label="Tipo" value={d.tipoPrecio} onChange={(e) => updateLinea(i, 'tipoPrecio', e.target.value)} sx={{ flex: 1 }}>
                <MenuItem value="MOSTRADOR">Mostrador</MenuItem>
                <MenuItem value="CONTRATISTA">Contratista</MenuItem>
                <MenuItem value="CONSTRUCTOR">Constructor</MenuItem>
                <MenuItem value="EMPRESA">Empresa</MenuItem>
              </TextField>
              <IconButton size="small" onClick={() => quitarLinea(i)} disabled={detalles.length <= 1}><DeleteIcon fontSize="small" /></IconButton>
            </Box>
          ))}
          <Button size="small" onClick={agregarLinea}>+ Agregar producto</Button>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenNew(false)} color="inherit">Cancelar</Button>
          <AsyncButton variant="contained" onClick={guardarCotizacion} loading={saving} startIcon={<SaveIcon />}>Crear</AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={openDetail} onClose={() => setOpenDetail(false)} fullWidth maxWidth="md">
        <DialogTitle>{detailCot ? `Cotización — ${detailCot.clienteNombre}` : 'Cargando...'}</DialogTitle>
        <DialogContent>
          {loadingDetail ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
          ) : !detailCot ? (
            <Typography color="text.secondary">Sin datos</Typography>
          ) : (
            <Box>
              <Box sx={{ display: 'flex', gap: 2, mb: 0.5, flexWrap: 'wrap' }}>
                <Typography variant="body2">Estado: {estadoChip(detailCot.estado)}</Typography>
                <Typography variant="body2">Sucursal: {detailCot.sucursalNombre}</Typography>
                <Typography variant="body2">Vence: {new Date(detailCot.fechaVencimiento).toLocaleDateString()}</Typography>
                {detailCot.ventaId && <Typography variant="body2">Venta: {detailCot.ventaId.slice(0, 8)}</Typography>}
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{detailCot.observaciones}</Typography>

              <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Producto</TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>Tipo</TableCell>
                      <TableCell sx={{ fontWeight: 600 }} align="right">Cantidad</TableCell>
                      <TableCell sx={{ fontWeight: 600 }} align="right">Precio</TableCell>
                      <TableCell sx={{ fontWeight: 600 }} align="right">Importe</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {detailCot.detalles.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell>{d.productoDescripcion || d.productoId}</TableCell>
                        <TableCell>{d.tipoPrecio}</TableCell>
                        <TableCell align="right">{fmt(d.cantidad)}</TableCell>
                        <TableCell align="right">${fmt(d.precioUnitario)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600 }}>${fmt(d.cantidad * d.precioUnitario)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell colSpan={4} align="right" sx={{ fontWeight: 600 }}>Total</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>${fmt(totalDetalle(detailCot.detalles))}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>

              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                {accionesEstado(detailCot.estado).map((accion) => {
                  if (accion === 'ENVIADA') return <Button key={accion} size="small" variant="outlined" color="info" startIcon={<EnviarIcon />} onClick={() => cambiarEstado(detailCot.id, accion)}>Enviar</Button>;
                  if (accion === 'CANCELADA') return <Button key={accion} size="small" variant="outlined" color="error" startIcon={<CancelarIcon />} onClick={() => cambiarEstado(detailCot.id, accion)}>Cancelar</Button>;
                  if (accion === 'VENCIDA') return <Button key={accion} size="small" variant="outlined" color="error" startIcon={<VencerIcon />} onClick={() => cambiarEstado(detailCot.id, accion)}>Vencida</Button>;
                  if (accion === 'CONVERTIR') return <Button key={accion} size="small" variant="contained" color="primary" startIcon={<ConvertirIcon />} onClick={() => convertir(detailCot.id)} disabled={converting}>{converting ? 'Convirtiendo...' : 'Convertir a venta'}</Button>;
                  return null;
                })}
              </Box>
            </Box>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setOpenDetail(false)} color="inherit">Cerrar</Button></DialogActions>
      </Dialog>
    </Box>
  );
}
