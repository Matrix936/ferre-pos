import { useEffect, useRef, useState } from 'react';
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
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  Analytics as RentabilidadIcon,
  Save as SaveIcon,
} from '@mui/icons-material';
import { Cliente } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { ProyectoRentabilidadView } from './ProyectoRentabilidadView';

interface Proyecto {
  id: string;
  clienteId: string;
  nombre: string;
  descripcion: string;
  ubicacion: string;
  fechaInicio?: string;
  fechaFinEstimada?: string;
  presupuestoTotal: number;
  estado: string;
}

interface ProyectoInput {
  id?: string;
  clienteId: string;
  nombre: string;
  descripcion?: string;
  ubicacion?: string;
  fechaInicio?: string;
  fechaFinEstimada?: string;
  presupuestoTotal?: number;
  estado?: string;
}

const estadosList = [
  { value: 'ACTIVO', label: 'Activo', color: 'success' },
  { value: 'COMPLETADO', label: 'Completado', color: 'info' },
  { value: 'CANCELADO', label: 'Cancelado', color: 'error' },
] as const;

const fmt = (v: number) => `$${v.toFixed(2)}`;

export function ProyectosView() {
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [proyectos, setProyectos] = useState<Proyecto[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [openDialog, setOpenDialog] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [currentId, setCurrentId] = useState('');
  const [nombre, setNombre] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [ubicacion, setUbicacion] = useState('');
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFinEstimada, setFechaFinEstimada] = useState('');
  const [presupuestoTotal, setPresupuestoTotal] = useState('0');
  const [estado, setEstado] = useState('ACTIVO');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const activeRef = useRef(true);

  const [rentabilidadOpen, setRentabilidadOpen] = useState(false);
  const [rentabilidadProyectoId, setRentabilidadProyectoId] = useState('');
  const [rentabilidadProyectoNombre, setRentabilidadProyectoNombre] = useState('');

  const filtrados = proyectos.filter((p) => {
    const s = search.toLowerCase();
    return (
      p.nombre.toLowerCase().includes(s) ||
      p.descripcion.toLowerCase().includes(s) ||
      p.ubicacion.toLowerCase().includes(s)
    );
  });
  const pager = useLocalPagination(filtrados, 10);

  const cargarTodo = async () => {
    try {
      const [p, c] = await Promise.all([
        invoke<Proyecto[]>('get_proyectos', { clienteId: null }),
        invoke<Cliente[]>('get_clientes'),
      ]);
      if (!activeRef.current) return;
      setProyectos(p);
      setClientes(c);
    } catch {
      if (!activeRef.current) return;
      showFeedback('Error al cargar datos', 'error');
    } finally {
      if (activeRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    activeRef.current = true;
    cargarTodo();
    return () => { activeRef.current = false; };
  }, []);

  const resetForm = () => {
    setCurrentId('');
    setNombre('');
    setClienteId('');
    setDescripcion('');
    setUbicacion('');
    setFechaInicio('');
    setFechaFinEstimada('');
    setPresupuestoTotal('0');
    setEstado('ACTIVO');
  };

  const openNew = () => {
    setEditMode(false);
    resetForm();
    setOpenDialog(true);
  };

  const openEdit = (p: Proyecto) => {
    setEditMode(true);
    setCurrentId(p.id);
    setNombre(p.nombre);
    setClienteId(p.clienteId);
    setDescripcion(p.descripcion);
    setUbicacion(p.ubicacion);
    setFechaInicio(p.fechaInicio ?? '');
    setFechaFinEstimada(p.fechaFinEstimada ?? '');
    setPresupuestoTotal(p.presupuestoTotal.toString());
    setEstado(p.estado);
    setOpenDialog(true);
  };

  const guardar = async () => {
    const confirmed = await confirmAction({
      title: editMode ? 'Actualizar proyecto' : 'Crear proyecto',
      message: `¿Confirmas ${editMode ? 'actualizar' : 'crear'} el proyecto "${nombre.trim()}"?`,
      confirmText: editMode ? 'Actualizar' : 'Crear',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      const input: ProyectoInput = {
        clienteId,
        nombre: nombre.trim(),
        descripcion: descripcion.trim() || undefined,
        ubicacion: ubicacion.trim() || undefined,
        fechaInicio: fechaInicio || undefined,
        fechaFinEstimada: fechaFinEstimada || undefined,
        presupuestoTotal: parseFloat(presupuestoTotal) || 0,
        estado: estado || 'ACTIVO',
      };
      if (editMode) {
        await invoke('update_proyecto', { id: currentId, proyecto: { ...input, id: currentId } });
        showFeedback('Proyecto actualizado correctamente.');
      } else {
        await invoke('create_proyecto', { proyecto: input });
        showFeedback('Proyecto creado correctamente.');
      }
      setOpenDialog(false);
      await cargarTodo();
    } catch (e: unknown) {
      showFeedback(`Error al guardar proyecto: ${e}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const eliminar = async (id: string) => {
    const confirmed = await confirmAction({
      title: 'Eliminar proyecto',
      message: '¿Eliminar este proyecto de forma permanente?',
      confirmText: 'Eliminar',
    });
    if (!confirmed) return;
    setDeletingId(id);
    try {
      await invoke('delete_proyecto', { id });
      showFeedback('Proyecto eliminado correctamente.');
      await cargarTodo();
    } catch (e: unknown) {
      showFeedback(`Error al eliminar proyecto: ${e}`, 'error');
    } finally {
      setDeletingId('');
    }
  };

  const abrirRentabilidad = (p: Proyecto) => {
    setRentabilidadProyectoId(p.id);
    setRentabilidadProyectoNombre(p.nombre);
    setRentabilidadOpen(true);
  };

  const dialogDisabled = !clienteId || !nombre.trim();

  useDialogHotkeys({
    open: openDialog,
    disabled: dialogDisabled,
    cancelDisabled: saving,
    onConfirm: guardar,
    onCancel: () => setOpenDialog(false),
  });

  const estadoChip = (value: string) => {
    const found = estadosList.find((e) => e.value === value);
    return (
      <Chip
        label={found?.label ?? value}
        size="small"
        color={(found?.color ?? 'default') as 'success' | 'info' | 'error' | 'default'}
        variant="outlined"
      />
    );
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Obras / Proyectos</Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openNew}>
          Nuevo proyecto
        </Button>
      </Box>

      <TextField
        fullWidth
        size="small"
        placeholder="Buscar por nombre, descripción o ubicación..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        sx={{ mb: 2 }}
      />

      <Paper>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 600 }}>Nombre</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Cliente</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Ubicación</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Presupuesto</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Estado</TableCell>
                <TableCell sx={{ fontWeight: 600 }} align="right">Acciones</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pager.paginatedRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} align="center">No se encontraron proyectos</TableCell>
                </TableRow>
              ) : (
                pager.paginatedRows.map((p) => {
                  const clienteName = clientes.find((c) => c.id === p.clienteId)?.nombre ?? p.clienteId;
                  return (
                    <TableRow key={p.id} hover>
                      <TableCell sx={{ fontWeight: 600 }}>{p.nombre}</TableCell>
                      <TableCell>{clienteName}</TableCell>
                      <TableCell>{p.ubicacion}</TableCell>
                      <TableCell>{fmt(p.presupuestoTotal)}</TableCell>
                      <TableCell>{estadoChip(p.estado)}</TableCell>
                      <TableCell align="right">
                        <IconButton size="small" onClick={() => abrirRentabilidad(p)} title="Rentabilidad">
                          <RentabilidadIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" onClick={() => openEdit(p)} title="Editar">
                          <EditIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" onClick={() => eliminar(p.id)} disabled={deletingId === p.id} title="Eliminar">
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePager
          page={pager.page}
          pageSize={pager.pageSize}
          totalPages={pager.totalPages}
          totalRows={pager.totalRows}
          fromRow={pager.fromRow}
          toRow={pager.toRow}
          canPreviousPage={pager.canPreviousPage}
          canNextPage={pager.canNextPage}
          onPreviousPage={pager.previousPage}
          onNextPage={pager.nextPage}
          onPageSizeChange={pager.setPageSize}
          rowLabel="proyectos"
        />
      </Paper>

      <Dialog open={openDialog} onClose={() => setOpenDialog(false)} fullWidth maxWidth="sm">
        <DialogTitle>{editMode ? 'Editar proyecto' : 'Nuevo proyecto'}</DialogTitle>
        <DialogContent>
          <TextField
            select
            fullWidth
            label="Cliente"
            size="small"
            value={clienteId}
            onChange={(e) => setClienteId(e.target.value)}
            sx={{ mb: 1.5, mt: 1 }}
          >
            {clientes
              .filter((c) => c.tipoCliente !== 'CONSUMIDOR')
              .map((c) => (
                <MenuItem key={c.id} value={c.id}>
                  {c.nombre}
                </MenuItem>
              ))}
          </TextField>
          <TextField
            fullWidth
            label="Nombre del proyecto"
            size="small"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            sx={{ mb: 1.5 }}
          />
          <TextField
            fullWidth
            label="Descripción"
            size="small"
            multiline
            rows={2}
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
            sx={{ mb: 1.5 }}
          />
          <TextField
            fullWidth
            label="Ubicación"
            size="small"
            value={ubicacion}
            onChange={(e) => setUbicacion(e.target.value)}
            sx={{ mb: 1.5 }}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, mb: 1.5 }}>
            <TextField
              fullWidth
              label="Fecha inicio"
              type="date"
              size="small"
              slotProps={{ inputLabel: { shrink: true } }}
              value={fechaInicio}
              onChange={(e) => setFechaInicio(e.target.value)}
            />
            <TextField
              fullWidth
              label="Fin estimado"
              type="date"
              size="small"
              slotProps={{ inputLabel: { shrink: true } }}
              value={fechaFinEstimada}
              onChange={(e) => setFechaFinEstimada(e.target.value)}
            />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
            <TextField
              fullWidth
              label="Presupuesto total"
              size="small"
              value={presupuestoTotal}
              onChange={(e) => setPresupuestoTotal(e.target.value)}
            />
            <TextField
              select
              fullWidth
              label="Estado"
              size="small"
              value={estado}
              onChange={(e) => setEstado(e.target.value)}
            >
              {estadosList.map((e) => (
                <MenuItem key={e.value} value={e.value}>{e.label}</MenuItem>
              ))}
            </TextField>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenDialog(false)} color="inherit">
            Cancelar
          </Button>
          <AsyncButton variant="contained" onClick={guardar} loading={saving} startIcon={<SaveIcon />}>
            {editMode ? 'Actualizar' : 'Crear'}
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <ProyectoRentabilidadView
        open={rentabilidadOpen}
        onClose={() => setRentabilidadOpen(false)}
        proyectoId={rentabilidadProyectoId}
        proyectoNombre={rentabilidadProyectoNombre}
      />
    </Box>
  );
}
