import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Autocomplete,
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
  TableBody,
  TableCell,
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
  AssignmentOutlined,
  TaskAlt as RecibirIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { EmptyState } from '../../shared/components/EmptyState';
import { SearchInput } from '../../shared/components/SearchInput';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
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
  const [detalles, setDetalles] = useState<{ productoId: string; cantidadSolicitada: string; descripcion: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [opcionesBusqueda, setOpcionesBusqueda] = useState<{ id: string; descripcion: string; codigoProveedor?: string }[]>([]);
  const debouncedBusqueda = useDebouncedValue(busqueda, 300);

  useEffect(() => {
    const q = debouncedBusqueda.trim();
    const searchSucursal = sucursalBodegaId || user?.sucursalId;
    if (q.length < 2 || !searchSucursal) { setOpcionesBusqueda([]); return; }
    let active = true;
    invoke<{ id: string; descripcion: string; codigoProveedor?: string }[]>('buscar_productos_por_sucursal', {
      sucursalId: searchSucursal,
      query: q,
    }).then((data) => { if (active) setOpcionesBusqueda(data); })
      .catch(() => { if (active) setOpcionesBusqueda([]); });
    return () => { active = false; };
  }, [debouncedBusqueda, sucursalBodegaId, user?.sucursalId]);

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
    setDetalles([{ productoId: '', cantidadSolicitada: '1', descripcion: '' }]);
  };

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

      <SearchInput fullWidth placeholder="Buscar..." value={search} onChange={(e) => setSearch(e.target.value)} sx={{ mb: 2 }} />

      <BusinessTable
        headers={[
          { label: 'Sucursal' },
          { label: 'Bodega' },
          { label: 'Fecha' },
          { label: 'Estado' },
          { label: 'Acciones', align: 'right' },
        ]}
        showRowNumber rowNumberPage={pager.page} rowNumberPageSize={pager.pageSize}
      >
        <TableBody>
              {pager.paginatedRows.length === 0 ? (
                <TableRow><TableCell colSpan={6} align="center"><EmptyState icon={<AssignmentOutlined />} title="No se encontraron requisiciones" /></TableCell></TableRow>
              ) : (
                pager.paginatedRows.map((r, index) => (
                  <TableRow key={r.id} hover>
                    <RowNumberCell index={index} />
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
      </BusinessTable>
      <TablePager
          page={pager.page} pageSize={pager.pageSize} totalPages={pager.totalPages} totalRows={pager.totalRows}
          fromRow={pager.fromRow} toRow={pager.toRow} canPreviousPage={pager.canPreviousPage} canNextPage={pager.canNextPage}
          onPreviousPage={pager.previousPage} onNextPage={pager.nextPage} onPageSizeChange={pager.setPageSize}
          rowLabel="requisiciones"
        />

      <Dialog open={openNew} onClose={saving ? undefined : () => setOpenNew(false)} fullWidth maxWidth="sm">
        <DialogTitle>Nueva requisición</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <TextField select fullWidth label="Bodega proveedora" value={sucursalBodegaId} onChange={(e) => setSucursalBodegaId(e.target.value)}>
            {sucursales.map((s) => <MenuItem key={s.id} value={s.id}>{s.nombre}</MenuItem>)}
          </TextField>
          <TextField fullWidth label="Observaciones" multiline rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Productos solicitados</Typography>
          <Autocomplete
            options={opcionesBusqueda}
            value={null}
            getOptionLabel={(option) => `${option.descripcion}${option.codigoProveedor ? ` (${option.codigoProveedor})` : ''}`}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options) => options}
            noOptionsText={!sucursalBodegaId ? 'Selecciona una bodega proveedora primero' : (busqueda.trim().length < 2 ? 'Escribe al menos 2 letras' : 'Sin resultados')}
            inputValue={busqueda}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') { setBusqueda(''); return; }
              setBusqueda(value);
              if (reason !== 'input' || !value.trim()) setOpcionesBusqueda([]);
            }}
            onChange={(_, value) => {
              if (!value) return;
              setDetalles((prev) => {
                const exists = prev.some((d) => d.productoId === value.id);
                if (exists) return prev;
                return [...prev, { productoId: value.id, cantidadSolicitada: '1', descripcion: value.descripcion }];
              });
              setBusqueda('');
              setOpcionesBusqueda([]);
            }}
            renderOption={(props, option) => {
              const { key, ...boxProps } = props;
              return (
                <Box component="li" key={key} {...boxProps} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <AvatarProductoTruper codigo={option.codigoProveedor || option.id} descripcion={option.descripcion} sx={{ width: 36, height: 36 }} />
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{option.descripcion}</Typography>
                  {option.codigoProveedor && <Typography variant="caption" color="text.secondary">Código: {option.codigoProveedor}</Typography>}
                </Box>
              </Box>
            );
          }}
          renderInput={(params) => <TextField {...params} label="Buscar producto" />}
            sx={{ mb: 1 }}
          />
          {detalles.map((d, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 0.5 }}>
              <Box sx={{ flex: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                {d.productoId ? (
                  <>
                    <AvatarProductoTruper codigo={d.productoId} descripcion={d.descripcion} sx={{ width: 28, height: 28 }} />
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{d.descripcion}</Typography>
                  </>
                ) : (
                  <Typography variant="body2" color="text.secondary">Producto no seleccionado</Typography>
                )}
              </Box>
              <TextField label="Cantidad" type="number" value={d.cantidadSolicitada} onChange={(e) => updateLinea(i, 'cantidadSolicitada', e.target.value)} sx={{ width: 100 }} />
              <IconButton size="small" onClick={() => quitarLinea(i)} disabled={detalles.length <= 1}><DeleteIcon fontSize="small" /></IconButton>
            </Box>
          ))}
          {detalles.length === 0 && <Typography variant="caption" color="text.secondary">Busca y selecciona productos arriba.</Typography>}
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
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="body2">Estado:</Typography>
                  {estadoChip(detailReq.estado)}
                </Box>
                <Typography variant="body2">Traspaso: {detailReq.traspasoId ?? '—'}</Typography>
                <Typography variant="body2" color="text.secondary">{detailReq.observaciones}</Typography>
              </Box>

              <BusinessTable
                headers={[
                  { label: 'Producto' },
                  { label: 'Solicitado', align: 'right' },
                  { label: 'Despachado', align: 'right' },
                ]}
                showRowNumber
                sx={{ mb: 2 }}
              >
                <TableBody>
                    {detailReq.detalles.map((d, index) => (
                      <TableRow key={d.id}>
                        <RowNumberCell index={index} />
                        <TableCell>{d.productoDescripcion || d.productoId}</TableCell>
                        <TableCell align="right">{d.cantidadSolicitada}</TableCell>
                        <TableCell align="right">{d.cantidadDespachada}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
              </BusinessTable>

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
