import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Autocomplete,
  Box,
  Button,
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
  Chip,
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  Analytics as RentabilidadIcon,
  FolderOutlined,
  Save as SaveIcon,
} from '@mui/icons-material';
import { Cliente } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDirty } from '../../shared/hooks/useDirty';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { ProyectoRentabilidadView } from './ProyectoRentabilidadView';
import { formatMoney, parseMoneyInput } from '../../utils/money';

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

const fmt = (v: number) => formatMoney(v);

export function ProyectosView() {
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [proyectos, setProyectos] = useState<Proyecto[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteOpciones, setClienteOpciones] = useState<Cliente[]>([]);
  const [clienteBusqueda, setClienteBusqueda] = useState('');
  const [clienteSeleccionado, setClienteSeleccionado] = useState<Cliente | null>(null);
  const [loadingClientes, setLoadingClientes] = useState(false);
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
  const [initialSnapshot, setInitialSnapshot] = useState<{ nombre: string; clienteId: string; descripcion: string; ubicacion: string; fechaInicio: string; fechaFinEstimada: string; presupuestoTotal: string; estado: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const activeRef = useRef(true);

  const [rentabilidadOpen, setRentabilidadOpen] = useState(false);
  const [rentabilidadProyectoId, setRentabilidadProyectoId] = useState('');
  const [rentabilidadProyectoNombre, setRentabilidadProyectoNombre] = useState('');
  const debouncedClienteBusqueda = useDebouncedValue(clienteBusqueda, 250);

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
    } catch (error) {
      if (!activeRef.current) return;
      console.error('Error al cargar datos:', error);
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
  useEffect(() => {
    let active = true;
    const filtro = debouncedClienteBusqueda.trim();
    if (!openDialog || filtro.length < 2) {
      setClienteOpciones(clienteSeleccionado ? [clienteSeleccionado] : []);
      setLoadingClientes(false);
      return () => {
        active = false;
      };
    }
    setLoadingClientes(true);
    invoke<Cliente[]>('get_clientes', { filtro })
      .then((data) => {
        if (!active) return;
        setClienteOpciones(data.filter((cliente) => cliente.tipoCliente !== 'CONSUMIDOR'));
      })
      .catch(() => {
        if (active) setClienteOpciones(clienteSeleccionado ? [clienteSeleccionado] : []);
      })
      .finally(() => {
        if (active) setLoadingClientes(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedClienteBusqueda, openDialog, clienteSeleccionado]);

  const resetForm = () => {
    setCurrentId('');
    setNombre('');
    setClienteId('');
    setClienteBusqueda('');
    setClienteSeleccionado(null);
    setClienteOpciones([]);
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
    setInitialSnapshot(null);
    setOpenDialog(true);
  };

  const openEdit = (p: Proyecto) => {
    setEditMode(true);
    setCurrentId(p.id);
    setNombre(p.nombre);
    setClienteId(p.clienteId);
    const clienteActual = clientes.find((c) => c.id === p.clienteId) ?? null;
    setClienteSeleccionado(clienteActual);
    setClienteBusqueda(clienteActual?.nombre ?? '');
    setClienteOpciones(clienteActual ? [clienteActual] : []);
    setDescripcion(p.descripcion);
    setUbicacion(p.ubicacion);
    setFechaInicio(p.fechaInicio ?? '');
    setFechaFinEstimada(p.fechaFinEstimada ?? '');
    setPresupuestoTotal(p.presupuestoTotal.toString());
    setEstado(p.estado);
    setInitialSnapshot({ nombre: p.nombre, clienteId: p.clienteId, descripcion: p.descripcion, ubicacion: p.ubicacion, fechaInicio: p.fechaInicio ?? '', fechaFinEstimada: p.fechaFinEstimada ?? '', presupuestoTotal: p.presupuestoTotal.toString(), estado: p.estado });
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
        presupuestoTotal: parseMoneyInput(presupuestoTotal),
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

  const hasChanges = useDirty({ nombre, clienteId, descripcion, ubicacion, fechaInicio, fechaFinEstimada, presupuestoTotal, estado }, initialSnapshot);
  const dialogDisabled = !clienteId || !nombre.trim() || (editMode && !hasChanges);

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

      <BusinessTable
        headers={[
          { label: 'Nombre' },
          { label: 'Cliente' },
          { label: 'Ubicación' },
          { label: 'Presupuesto' },
          { label: 'Estado' },
          { label: 'Acciones', align: 'right' },
        ]}
        showRowNumber
        rowNumberPage={pager.page}
        rowNumberPageSize={pager.pageSize}
      >
        <TableBody>
              {pager.paginatedRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} align="center"><EmptyState icon={<FolderOutlined />} title="No se encontraron proyectos" /></TableCell>
                </TableRow>
              ) : (
                pager.paginatedRows.map((p, index) => {
                  const clienteName = clientes.find((c) => c.id === p.clienteId)?.nombre ?? p.clienteId;
                  return (
                    <TableRow key={p.id} hover>
                      <RowNumberCell index={index} />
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
      </BusinessTable>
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

      <Dialog open={openDialog} onClose={saving ? undefined : () => setOpenDialog(false)} fullWidth maxWidth="sm">
        <DialogTitle>{editMode ? 'Editar proyecto' : 'Nuevo proyecto'}</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Autocomplete
            options={clienteOpciones}
            value={clienteSeleccionado}
            inputValue={clienteBusqueda}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') return;
              setClienteBusqueda(value);
              if (!value.trim()) {
                setClienteId('');
                setClienteSeleccionado(null);
                setClienteOpciones([]);
              }
            }}
            onChange={(_, value) => {
              setClienteSeleccionado(value);
              setClienteId(value?.id ?? '');
              setClienteBusqueda(value?.nombre ?? '');
            }}
            getOptionLabel={(option) => {
              if (typeof option === 'string') return option;
              return option.tipoCliente && option.tipoCliente !== 'CONSUMIDOR' ? `${option.nombre} · ${option.tipoCliente}` : option.nombre;
            }}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options, state) => {
              const filtro = state.inputValue.trim().toLowerCase();
              if (filtro.length < 2) return [];
              return options.filter((cliente) => {
                const nombre = cliente.nombre.toLowerCase();
                const tipo = (cliente.tipoCliente || '').toLowerCase();
                const id = cliente.id.toLowerCase();
                return nombre.includes(filtro) || tipo.includes(filtro) || id.includes(filtro);
              });
            }}
            loading={loadingClientes}
            noOptionsText="Escribe al menos 2 letras para buscar clientes"
            renderOption={(props, option) => {
              const { key, ...liProps } = props;
              return (
                <li key={key} {...liProps}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>{option.nombre}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {option.tipoCliente && option.tipoCliente !== 'CONSUMIDOR' ? option.tipoCliente : option.id}
                  </Typography>
                </Box>
              </li>
            );
          }}
          renderInput={(params) => (
              <TextField
                {...params}
                fullWidth
                label="Cliente"
                size="small"
                helperText={clienteId ? 'Cliente vinculado al proyecto.' : 'Escribe al menos 2 letras para buscar coincidencias.'}
              />
            )}
          />
          <TextField
            fullWidth
            label="Nombre del proyecto"
            size="small"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
          />
          <TextField
            fullWidth
            label="Descripción"
            size="small"
            multiline
            rows={2}
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
          />
          <TextField
            fullWidth
            label="Ubicación"
            size="small"
            value={ubicacion}
            onChange={(e) => setUbicacion(e.target.value)}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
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
