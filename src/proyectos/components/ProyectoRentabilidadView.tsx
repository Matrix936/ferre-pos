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
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  Chip,
  LinearProgress,
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  Save as SaveIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';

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

const fmt = (v: number) => `$${v.toFixed(2)}`;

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
    setDialogPartidaOpen(true);
  };

  const openEditPartida = (p: PresupuestoObra) => {
    setEditPartidaMode(true);
    setCurrentPartidaId(p.id);
    setConcepto(p.concepto);
    setCategoria(p.categoria);
    setMontoPresupuestado(p.montoPresupuestado.toString());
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
        montoPresupuestado: parseFloat(montoPresupuestado) || 0,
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

  useDialogHotkeys({
    open: dialogPartidaOpen,
    disabled: !concepto.trim(),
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

            <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600 }}>Concepto</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>Categoría</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Presupuesto</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Real</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Diferencia</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Acciones</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {partidas.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} align="center">Sin partidas registradas</TableCell>
                    </TableRow>
                  ) : (
                    partidas.map((p) => (
                      <TableRow key={p.id} hover>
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
              </Table>
            </TableContainer>

            <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>Resumen por categoría</Typography>
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600 }}>Categoría</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Presupuestado</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Real</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Diferencia</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {Array.from(partidasPorCategoria.entries()).map(([cat, vals]) => (
                    <TableRow key={cat}>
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
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit">Cerrar</Button>
      </DialogActions>

      <Dialog open={dialogPartidaOpen} onClose={() => setDialogPartidaOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{editPartidaMode ? 'Editar partida' : 'Nueva partida'}</DialogTitle>
        <DialogContent>
          <TextField
            fullWidth
            label="Concepto"
            size="small"
            value={concepto}
            onChange={(e) => setConcepto(e.target.value)}
            sx={{ mb: 1.5, mt: 1 }}
          />
          <TextField
            select
            fullWidth
            label="Categoría"
            size="small"
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            sx={{ mb: 1.5 }}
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
