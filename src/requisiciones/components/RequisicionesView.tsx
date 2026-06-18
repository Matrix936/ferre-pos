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
  CheckCircle as AprobarIcon,
  LocalShipping as DespacharIcon,
  Cancel as CancelarIcon,
  KeyboardReturn as DevolverIcon,
  Save as SaveIcon,
  TaskAlt as RecibirIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useAuth } from '../../auth/context/AuthContext';

interface RequisicionRow {
  id: string;
  sucursalId: string;
  sucursalNombre: string;
  sucursalBodegaId: string;
  sucursalBodegaNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  estado: string;
  observaciones: string;
  traspasoId?: string;
}

interface RequisicionFull extends RequisicionRow {
  detalles: RequisicionDetalleRow[];
}

interface RequisicionDetalleRow {
  id: string;
  requisicionId: string;
  productoId: string;
  productoDescripcion: string;
  cantidadSolicitada: number;
  cantidadDespachada: number;
}

const estadosValidos = [
  { value: 'PENDIENTE', label: 'Pendiente', color: 'warning' },
  { value: 'APROBADA', label: 'Aprobada', color: 'info' },
  { value: 'DESPACHADA', label: 'Despachada', color: 'primary' },
  { value: 'RECIBIDA', label: 'Recibida', color: 'success' },
  { value: 'CANCELADA', label: 'Cancelada', color: 'error' },
  { value: 'DEVUELTA', label: 'Devuelta', color: 'error' },
] as const;

export function RequisicionesView() {
  const { user } = useAuth();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const { sucursales } = useCatalogos();
  const [requisiciones, setRequisiciones] = useState<RequisicionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const activeRef = useRef(true);

  const [openNew, setOpenNew] = useState(false);
  const [sucursalBodegaId, setSucursalBodegaId] = useState('');
  const [obs, setObs] = useState('');
  const [detalles, setDetalles] = useState<{ productoId: string; cantidadSolicitada: string }[]>([]);
  const [saving, setSaving] = useState(false);

  const [openDetail, setOpenDetail] = useState(false);
  const [detailReq, setDetailReq] = useState<RequisicionFull | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const cargar = async () => {
    try {
      const rows = await invoke<RequisicionRow[]>('get_requisiciones', { sucursalId: null as string | null });
      if (!activeRef.current) return;
      setRequisiciones(rows);
    } catch {
      if (activeRef.current) showFeedback('Error al cargar requisiciones', 'error');
    } finally {
      if (activeRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    activeRef.current = true;
    cargar();
    return () => { activeRef.current = false; };
  }, []);

  const filtrados = requisiciones.filter((r) => {
    const s = search.toLowerCase();
    return r.sucursalNombre.toLowerCase().includes(s) || r.sucursalBodegaNombre.toLowerCase().includes(s);
  });
  const pager = useLocalPagination(filtrados, 10);

  const resetNewForm = () => {
    setSucursalBodegaId('');
    setObs('');
    setDetalles([{ productoId: '', cantidadSolicitada: '1' }]);
  };

  const agregarLinea = () => setDetalles([...detalles, { productoId: '', cantidadSolicitada: '1' }]);
  const quitarLinea = (i: number) => setDetalles(detalles.filter((_, idx) => idx !== i));
  const updateLinea = (i: number, field: 'productoId' | 'cantidadSolicitada', value: string) => {
    const next = [...detalles];
    next[i] = { ...next[i], [field]: value };
    setDetalles(next);
  };

  const guardarRequisicion = async () => {
    const confirmed = await confirmAction({
      title: 'Crear requisición',
      message: '¿Confirmas crear esta requisición?',
      confirmText: 'Crear',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await invoke('create_requisicion', {
        input: {
          sucursalId: user?.sucursalId ?? '',
          sucursalBodegaId,
          fecha: new Date().toISOString(),
          observaciones: obs.trim() || undefined,
          detalles: detalles.map((d) => ({
            productoId: d.productoId.trim(),
            cantidadSolicitada: parseFloat(d.cantidadSolicitada) || 0,
          })),
        },
      });
      showFeedback('Requisición creada correctamente.');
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
      const full = await invoke<RequisicionFull>('get_requisicion_detalle', { id });
      setDetailReq(full);
    } catch (e: unknown) {
      showFeedback(`Error al cargar: ${e}`, 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const cambiarEstado = async (id: string, nuevoEstado: string) => {
    const labels: Record<string, string> = { APROBADA: 'aprobar', CANCELADA: 'cancelar', DEVUELTA: 'devolver', RECIBIDA: 'recibir' };
    const confirmed = await confirmAction({
      title: `${labels[nuevoEstado]?.charAt(0).toUpperCase() ?? ''}${labels[nuevoEstado]?.slice(1) ?? nuevoEstado} requisición`,
      message: `¿Confirmas ${labels[nuevoEstado] ?? nuevoEstado} esta requisición?`,
      confirmText: labels[nuevoEstado]?.charAt(0).toUpperCase() + (labels[nuevoEstado]?.slice(1) ?? nuevoEstado),
    });
    if (!confirmed) return;
    try {
      await invoke('update_requisicion_estado', { id, estado: nuevoEstado, observaciones: null as string | null });
      showFeedback('Requisición actualizada');
      await cargar();
      if (openDetail && detailReq) setOpenDetail(false);
    } catch (e: unknown) {
      showFeedback(`Error: ${e}`, 'error');
    }
  };

  const despachar = async (id: string) => {
    const confirmed = await confirmAction({
      title: 'Despachar requisición',
      message: '¿Crear traspaso y despachar esta requisición? Se generará un traspaso EN_TRÁNSITO.',
      confirmText: 'Despachar',
    });
    if (!confirmed) return;
    try {
      await invoke('despachar_requisicion', { id });
      showFeedback('Requisición despachada. Traspaso creado.');
      await cargar();
      if (openDetail && detailReq) setOpenDetail(false);
    } catch (e: unknown) {
      showFeedback(`Error: ${e}`, 'error');
    }
  };

  const estadoChip = (estado: string) => {
    const found = estadosValidos.find((e) => e.value === estado);
    return <Chip label={found?.label ?? estado} size="small" color={(found?.color ?? 'default') as 'warning' | 'info' | 'primary' | 'success' | 'error' | 'default'} variant="outlined" />;
  };

  const accionesEstado = (estado: string) => {
    if (estado === 'PENDIENTE') return ['APROBADA', 'CANCELADA', 'DEVUELTA'];
    if (estado === 'APROBADA') return ['DESPACHADA', 'CANCELADA'];
    if (estado === 'DESPACHADA') return ['RECIBIDA'];
    return [];
  };

  useDialogHotkeys({ open: openNew, disabled: !sucursalBodegaId || detalles.some((d) => !d.productoId.trim()), cancelDisabled: saving, onConfirm: guardarRequisicion, onCancel: () => setOpenNew(false) });

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Requisiciones</Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { resetNewForm(); setOpenNew(true); }}>
          Nueva requisición
        </Button>
      </Box>

      <TextField fullWidth size="small" placeholder="Buscar..." value={search} onChange={(e) => setSearch(e.target.value)} sx={{ mb: 2 }} />

      <Paper>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 600 }}>Sucursal</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Bodega</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Fecha</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Estado</TableCell>
                <TableCell sx={{ fontWeight: 600 }} align="right">Acciones</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pager.paginatedRows.length === 0 ? (
                <TableRow><TableCell colSpan={5} align="center">No se encontraron requisiciones</TableCell></TableRow>
              ) : (
                pager.paginatedRows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{r.sucursalNombre}</TableCell>
                    <TableCell>{r.sucursalBodegaNombre}</TableCell>
                    <TableCell>{new Date(r.fecha).toLocaleDateString()}</TableCell>
                    <TableCell>{estadoChip(r.estado)}</TableCell>
                    <TableCell align="right">
                      <IconButton size="small" onClick={() => abrirDetalle(r.id)}><ViewIcon fontSize="small" /></IconButton>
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
          rowLabel="requisiciones"
        />
      </Paper>

      <Dialog open={openNew} onClose={() => setOpenNew(false)} fullWidth maxWidth="sm">
        <DialogTitle>Nueva requisición</DialogTitle>
        <DialogContent>
          <TextField select fullWidth label="Bodega proveedora" size="small" value={sucursalBodegaId} onChange={(e) => setSucursalBodegaId(e.target.value)} sx={{ mb: 1.5, mt: 1 }}>
            {sucursales.map((s) => <MenuItem key={s.id} value={s.id}>{s.nombre}</MenuItem>)}
          </TextField>
          <TextField fullWidth label="Observaciones" size="small" multiline rows={2} value={obs} onChange={(e) => setObs(e.target.value)} sx={{ mb: 1.5 }} />
          <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>Productos solicitados</Typography>
          {detalles.map((d, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, mb: 1, alignItems: 'center' }}>
              <TextField size="small" label="ID Producto" value={d.productoId} onChange={(e) => updateLinea(i, 'productoId', e.target.value)} sx={{ flex: 2 }} />
              <TextField size="small" label="Cantidad" type="number" value={d.cantidadSolicitada} onChange={(e) => updateLinea(i, 'cantidadSolicitada', e.target.value)} sx={{ flex: 1 }} />
              <IconButton size="small" onClick={() => quitarLinea(i)} disabled={detalles.length <= 1}><DeleteIcon fontSize="small" /></IconButton>
            </Box>
          ))}
          <Button size="small" onClick={agregarLinea}>+ Agregar producto</Button>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenNew(false)} color="inherit">Cancelar</Button>
          <AsyncButton variant="contained" onClick={guardarRequisicion} loading={saving} startIcon={<SaveIcon />}>Crear</AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={openDetail} onClose={() => setOpenDetail(false)} fullWidth maxWidth="md">
        <DialogTitle>{detailReq ? `Requisición ${detailReq.sucursalNombre} → ${detailReq.sucursalBodegaNombre}` : 'Cargando...'}</DialogTitle>
        <DialogContent>
          {loadingDetail ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
          ) : !detailReq ? (
            <Typography color="text.secondary">Sin datos</Typography>
          ) : (
            <Box>
              <Box sx={{ display: 'flex', gap: 2, mb: 2 }}>
                <Typography variant="body2">Estado: {estadoChip(detailReq.estado)}</Typography>
                <Typography variant="body2">Traspaso: {detailReq.traspasoId ?? '—'}</Typography>
                <Typography variant="body2" color="text.secondary">{detailReq.observaciones}</Typography>
              </Box>

              <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Producto</TableCell>
                      <TableCell sx={{ fontWeight: 600 }} align="right">Solicitado</TableCell>
                      <TableCell sx={{ fontWeight: 600 }} align="right">Despachado</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {detailReq.detalles.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell>{d.productoDescripcion || d.productoId}</TableCell>
                        <TableCell align="right">{d.cantidadSolicitada}</TableCell>
                        <TableCell align="right">{d.cantidadDespachada}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>

              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                {accionesEstado(detailReq.estado).map((est) => {
                  if (est === 'APROBADA') return <Button key={est} size="small" variant="outlined" color="info" startIcon={<AprobarIcon />} onClick={() => cambiarEstado(detailReq.id, est)}>Aprobar</Button>;
                  if (est === 'CANCELADA') return <Button key={est} size="small" variant="outlined" color="error" startIcon={<CancelarIcon />} onClick={() => cambiarEstado(detailReq.id, est)}>Cancelar</Button>;
                  if (est === 'DEVUELTA') return <Button key={est} size="small" variant="outlined" color="error" startIcon={<DevolverIcon />} onClick={() => cambiarEstado(detailReq.id, est)}>Devolver</Button>;
                  if (est === 'RECIBIDA') return <Button key={est} size="small" variant="outlined" color="success" startIcon={<RecibirIcon />} onClick={() => cambiarEstado(detailReq.id, est)}>Recibir</Button>;
                  if (est === 'DESPACHADA') return <Button key={est} size="small" variant="contained" color="primary" startIcon={<DespacharIcon />} onClick={() => despachar(detailReq.id)}>Despachar (crear traspaso)</Button>;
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
