import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  CircularProgress,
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
  Typography,
  Chip,
  LinearProgress,
} from '@mui/material';
import {
  Add as AddIcon,
  CategoryOutlined,
  Delete as DeleteIcon,
  Edit as EditIcon,
  AssignmentOutlined,
  Save as SaveIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDirty } from '../../shared/hooks/useDirty';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { formatMoney, parseMoneyInput } from '../../utils/money';

interface PresupuestoObra {
  id: string;
  proyectoId: string;
  concepto: string;
  categoria: string;
  montoPresupuestado: number;
  montoReal: number;
}

interface ProyectoRentabilidadRow {
  proyectoId: string;
  nombreProyecto: string;
  clienteNombre: string;
  presupuestoTotal: number;
  totalVentas: number;
  totalCompras: number;
  costoMateriales: number;
  margenBruto: number;
  porcentajeAvance: number;
  estado: string;
}

interface ProyectoRentabilidad {
  resumen: ProyectoRentabilidadRow;
  partidas: PresupuestoObra[];
}

const categorias = [
  { value: 'MATERIALES', label: 'Materiales' },
  { value: 'MANO_OBRA', label: 'Mano de obra' },
  { value: 'EQUIPO', label: 'Equipo' },
  { value: 'OTROS', label: 'Otros' },
];

const fmt = (v: number) => formatMoney(v);

interface Props {
  open: boolean;
  onClose: () => void;
  proyectoId: string;
  proyectoNombre: string;
}

export function ProyectoRentabilidadView({ open, onClose, proyectoId, proyectoNombre }: Props) {
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ProyectoRentabilidad | null>(null);

  const [dialogPartidaOpen, setDialogPartidaOpen] = useState(false);
  const [editPartidaMode, setEditPartidaMode] = useState(false);
  const [currentPartidaId, setCurrentPartidaId] = useState('');
  const [concepto, setConcepto] = useState('');
  const [categoria, setCategoria] = useState('MATERIALES');
  const [montoPresupuestado, setMontoPresupuestado] = useState('0');
  const [initialSnapshot, setInitialSnapshot] = useState<{ concepto: string; categoria: string; montoPresupuestado: string } | null>(null);
  const [savingPartida, setSavingPartida] = useState(false);
  const [deletingPartidaId, setDeletingPartidaId] = useState('');

  const cargar = async () => {
    if (!proyectoId) return;
    setLoading(true);
    try {
      const result = await invoke<ProyectoRentabilidad>('get_proyecto_rentabilidad', { proyectoId });
      setData(result);
    } catch (e: unknown) {
      showFeedback(`Error al cargar rentabilidad: ${e}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && proyectoId) cargar();
  }, [open, proyectoId]);

  const resetPartidaForm = () => {
    setCurrentPartidaId('');
    setConcepto('');
    setCategoria('MATERIALES');
    setMontoPresupuestado('0');
  };

  const openNewPartida = () => {
    setEditPartidaMode(false);
    resetPartidaForm();
    setInitialSnapshot(null);
    setDialogPartidaOpen(true);
  };

  const openEditPartida = (p: PresupuestoObra) => {
    setEditPartidaMode(true);
    setCurrentPartidaId(p.id);
    setConcepto(p.concepto);
    setCategoria(p.categoria);
    setMontoPresupuestado(p.montoPresupuestado.toString());
    setInitialSnapshot({ concepto: p.concepto, categoria: p.categoria, montoPresupuestado: p.montoPresupuestado.toString() });
    setDialogPartidaOpen(true);
  };

  const guardarPartida = async () => {
    const confirmed = await confirmAction({
      title: editPartidaMode ? 'Actualizar partida' : 'Nueva partida',
      message: `¿Confirmas ${editPartidaMode ? 'actualizar' : 'crear'} la partida "${concepto.trim()}"?`,
      confirmText: editPartidaMode ? 'Actualizar' : 'Crear',
    });
    if (!confirmed) return;
    setSavingPartida(true);
    try {
      const input = {
        proyectoId,
        concepto: concepto.trim(),
        categoria: categoria || 'MATERIALES',
        montoPresupuestado: parseMoneyInput(montoPresupuestado),
      };
      if (editPartidaMode) {
        await invoke('update_presupuesto_obra', { id: currentPartidaId, input: { ...input, id: currentPartidaId } });
        showFeedback('Partida actualizada correctamente.');
      } else {
        await invoke('create_presupuesto_obra', { input });
        showFeedback('Partida creada correctamente.');
      }
      setDialogPartidaOpen(false);
      await cargar();
    } catch (e: unknown) {
      showFeedback(`Error al guardar partida: ${e}`, 'error');
    } finally {
      setSavingPartida(false);
    }
  };

  const eliminarPartida = async (id: string) => {
    const confirmed = await confirmAction({
      title: 'Eliminar partida',
      message: '¿Eliminar esta partida permanentemente?',
      confirmText: 'Eliminar',
    });
    if (!confirmed) return;
    setDeletingPartidaId(id);
    try {
      await invoke('delete_presupuesto_obra', { id });
      showFeedback('Partida eliminada correctamente.');
      await cargar();
    } catch (e: unknown) {
      showFeedback(`Error al eliminar partida: ${e}`, 'error');
    } finally {
      setDeletingPartidaId('');
    }
  };

  const hasChanges = useDirty({ concepto, categoria, montoPresupuestado }, initialSnapshot);
  useDialogHotkeys({
    open: dialogPartidaOpen,
    disabled: !concepto.trim() || (editPartidaMode && !hasChanges),
    cancelDisabled: savingPartida,
    onConfirm: guardarPartida,
    onCancel: () => setDialogPartidaOpen(false),
  });

  const r = data?.resumen;
  const progress = r ? Math.min(r.porcentajeAvance, 100) : 0;
  const partidas = data?.partidas ?? [];

  const partidasPorCategoria = new Map<string, { presupuestado: number; real: number }>();
  partidas.forEach((p) => {
    const entry = partidasPorCategoria.get(p.categoria) ?? { presupuestado: 0, real: 0 };
    entry.presupuestado += p.montoPresupuestado;
    entry.real += p.montoReal;
    partidasPorCategoria.set(p.categoria, entry);
  });

  const colorMargin = (real: number, presup: number) =>
    real > presup ? 'error.main' : real < presup ? 'success.main' : 'text.primary';

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{proyectoNombre}</DialogTitle>
      <DialogContent>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
            <CircularProgress />
          </Box>
        ) : !r ? (
          <Typography color="text.secondary">Sin datos</Typography>
        ) : (
          <Box>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: 1.5,
                mb: 2.5,
                mt: 1,
              }}
            >
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="caption" color="text.secondary">Cliente</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.clienteNombre}</Typography>
              </Paper>
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="caption" color="text.secondary">Estado</Typography>
                <Chip label={r.estado} size="small" color={r.estado === 'ACTIVO' ? 'success' : r.estado === 'COMPLETADO' ? 'info' : 'error'} variant="outlined" sx={{ mt: 0.25 }} />
              </Paper>
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="caption" color="text.secondary">Ventas</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{fmt(r.totalVentas)}</Typography>
              </Paper>
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="caption" color="text.secondary">Compras</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{fmt(r.totalCompras)}</Typography>
              </Paper>
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="caption" color="text.secondary">Margen bruto</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, color: r.margenBruto >= 0 ? 'success.main' : 'error.main' }}>
                  {fmt(r.margenBruto)}
                </Typography>
              </Paper>
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="caption" color="text.secondary">Avance</Typography>
                <LinearProgress
                  variant="determinate"
                  value={progress}
                  sx={{ mt: 0.5, height: 6, borderRadius: 3 }}
                />
                <Typography variant="caption">{r.porcentajeAvance.toFixed(1)}%</Typography>
              </Paper>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Partidas de presupuesto</Typography>
              <Button size="small" startIcon={<AddIcon />} onClick={openNewPartida}>
                Agregar
              </Button>
            </Box>

            <BusinessTable
              showRowNumber
              headers={[
                { label: 'Concepto' },
                { label: 'Categoría' },
                { label: 'Presupuesto', align: 'right' },
                { label: 'Real', align: 'right' },
                { label: 'Diferencia', align: 'right' },
                { label: 'Acciones', align: 'right' },
              ]}
              sx={{ mb: 2 }}
            >
              <TableBody>
                  {partidas.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} align="center"><EmptyState icon={<AssignmentOutlined />} title="Sin partidas registradas" /></TableCell>
                    </TableRow>
                  ) : (
                    partidas.map((p, index) => (
                      <TableRow key={p.id} hover>
                        <RowNumberCell index={index} />
                        <TableCell>{p.concepto}</TableCell>
                        <TableCell>
                          <Chip label={categorias.find((c) => c.value === p.categoria)?.label ?? p.categoria} size="small" variant="outlined" />
                        </TableCell>
                        <TableCell align="right">{fmt(p.montoPresupuestado)}</TableCell>
                        <TableCell align="right">{fmt(p.montoReal)}</TableCell>
                        <TableCell align="right" sx={{ color: colorMargin(p.montoReal, p.montoPresupuestado) }}>
                          {fmt(p.montoPresupuestado - p.montoReal)}
                        </TableCell>
                        <TableCell align="right">
                          <IconButton size="small" onClick={() => openEditPartida(p)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                          <IconButton size="small" onClick={() => eliminarPartida(p.id)} disabled={deletingPartidaId === p.id}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
              </TableBody>
            </BusinessTable>

            <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>Resumen por categoría</Typography>
            <BusinessTable
              showRowNumber
              headers={[
                { label: 'Categoría' },
                { label: 'Presupuestado', align: 'right' },
                { label: 'Real', align: 'right' },
                { label: 'Diferencia', align: 'right' },
              ]}
            >
              <TableBody>
                  {Array.from(partidasPorCategoria.entries()).map(([cat, vals], index) => (
                    <TableRow key={cat}>
                      <RowNumberCell index={index} />
                      <TableCell>
                        <Chip label={categorias.find((c) => c.value === cat)?.label ?? cat} size="small" variant="outlined" />
                      </TableCell>
                      <TableCell align="right">{fmt(vals.presupuestado)}</TableCell>
                      <TableCell align="right">{fmt(vals.real)}</TableCell>
                      <TableCell align="right" sx={{ color: colorMargin(vals.real, vals.presupuestado) }}>
                        {fmt(vals.presupuestado - vals.real)}
                      </TableCell>
                    </TableRow>
                  ))}
                  {partidasPorCategoria.size === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} align="center">
                        <EmptyState
                          icon={<CategoryOutlined />}
                          title="Sin resumen por categoría"
                          message="Agrega partidas de presupuesto para ver el desglose por categoría."
                        />
                      </TableCell>
                    </TableRow>
                  )}
              </TableBody>
            </BusinessTable>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit">Cerrar</Button>
      </DialogActions>

      <Dialog open={dialogPartidaOpen} onClose={savingPartida ? undefined : () => setDialogPartidaOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{editPartidaMode ? 'Editar partida' : 'Nueva partida'}</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <TextField
            fullWidth
            label="Concepto"
            size="small"
            value={concepto}
            onChange={(e) => setConcepto(e.target.value)}
          />
          <TextField
            select
            fullWidth
            label="Categoría"
            size="small"
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
          >
            {categorias.map((c) => (
              <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>
            ))}
          </TextField>
          <TextField
            fullWidth
            label="Monto presupuestado"
            size="small"
            value={montoPresupuestado}
            onChange={(e) => setMontoPresupuestado(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogPartidaOpen(false)} color="inherit">Cancelar</Button>
          <AsyncButton variant="contained" onClick={guardarPartida} loading={savingPartida} startIcon={<SaveIcon />}>
            {editPartidaMode ? 'Actualizar' : 'Crear'}
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
