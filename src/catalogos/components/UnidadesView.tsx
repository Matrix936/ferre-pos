import { useEffect, useMemo, useState } from 'react';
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
  Divider,
  IconButton,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon, Save as SaveIcon, StraightenOutlined } from '@mui/icons-material';
import { useCatalogos } from '../context/CatalogosContext';
import { UnidadMedida } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { TableActions } from '../../shared/components/TableActions';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDirty } from '../../shared/hooks/useDirty';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';


interface SatCatalogItem {
  codigo: string;
  descripcion: string;
}

export function UnidadesView() {
  const { unidades, refreshCatalogos } = useCatalogos();
  const [clavesUnidadSat, setClavesUnidadSat] = useState<SatCatalogItem[]>([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [currentId, setCurrentId] = useState('');
  const [nombre, setNombre] = useState('');
  const [claveSat, setClaveSat] = useState('');
  const [claveSatInput, setClaveSatInput] = useState('');
  const [initialSnapshot, setInitialSnapshot] = useState<{ nombre: string; claveSat: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<UnidadMedida | null>(null);
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  useEffect(() => {
    let active = true;
    invoke<SatCatalogItem[]>('get_claves_unidad_sat')
      .then((items) => {
        if (active) setClavesUnidadSat(items);
      })
      .catch(() => {
        if (active) setClavesUnidadSat([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? unidades.filter((unidad) => unidad.nombre.toLowerCase().includes(q) || unidad.claveSat.toLowerCase().includes(q))
      : unidades;
  }, [unidades, search]);
  const unidadesPager = useLocalPagination(filtered);

  const handleOpen = (unidad?: UnidadMedida) => {
    const code = (unidad?.claveSat ?? '').trim().toUpperCase();
    const match = clavesUnidadSat.find((item) => item.codigo === code);
    setEditMode(Boolean(unidad));
    setCurrentId(unidad?.id ?? crypto.randomUUID());
    setNombre(unidad?.nombre ?? '');
    setClaveSat(code);
    setClaveSatInput(match ? `${match.codigo} - ${match.descripcion}` : code);
    setInitialSnapshot(unidad ? { nombre: unidad.nombre, claveSat: unidad.claveSat } : null);
    setOpen(true);
  };

  const handleSave = async () => {
    if (saving) return;
    const unidad: UnidadMedida = { id: currentId, nombre: nombre.trim(), claveSat: claveSat.trim().toUpperCase() };
    const confirmed = await confirmAction({
      title: editMode ? 'Actualizar unidad' : 'Crear unidad',
      message: `¿Confirmas ${editMode ? 'actualizar' : 'crear'} la unidad "${unidad.nombre}"?`,
      confirmText: editMode ? 'Actualizar' : 'Crear',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      if (editMode) {
        await invoke('update_unidad', { id: currentId, unidad });
      } else {
        await invoke('create_unidad', { unidad });
      }
      setOpen(false);
      await refreshCatalogos();
      showFeedback(editMode ? 'Unidad actualizada.' : 'Unidad creada.', 'success');
    } catch (error) {
      showFeedback(`Error al guardar: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await invoke('delete_unidad', { id });
      await refreshCatalogos();
      setDeleteTarget(null);
      showFeedback('Unidad eliminada.', 'success');
    } catch (error) {
      showFeedback(`Error al eliminar: ${error}`, 'error');
    } finally {
      setDeletingId('');
    }
  };

  const claveSatLimpia = claveSat.trim().toUpperCase();
  const claveSatInvalida =
    claveSatLimpia.length > 0 &&
    clavesUnidadSat.length > 0 &&
    !clavesUnidadSat.some((item) => item.codigo === claveSatLimpia);
  const selectedClaveSat = clavesUnidadSat.find((item) => item.codigo === claveSatLimpia) ?? null;
  const hasChanges = useDirty({ nombre, claveSat: claveSatLimpia }, initialSnapshot);
  const saveDisabled = saving || !nombre.trim() || claveSatInvalida || (editMode && !hasChanges);

  useDialogHotkeys({
    open,
    disabled: saveDisabled,
    cancelDisabled: saving,
    onConfirm: handleSave,
    onCancel: () => setOpen(false),
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, gap: 2, flexWrap: 'wrap' }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Unidades</Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ModuleHelpButton moduleId="unidades" />
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => handleOpen()} disableElevation>
            Nueva unidad
          </Button>
        </Box>
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <TextField label="Buscar unidad o clave SAT" value={search} onChange={(event) => setSearch(event.target.value)} fullWidth />
          <TableActions
            filename="unidades"
            rows={filtered.map((unidad) => ({ nombre: unidad.nombre, claveSat: unidad.claveSat }))}
            columns={[
              { key: 'nombre', label: 'Nombre' },
              { key: 'claveSat', label: 'Clave SAT' },
            ]}
          />
        </Box>
      </Paper>

      <BusinessTable
        headers={[
          { label: 'Nombre' },
          { label: 'Clave SAT' },
          { label: 'Acciones' },
        ]}
        showRowNumber
        rowNumberPage={unidadesPager.page}
        rowNumberPageSize={unidadesPager.pageSize}
      >
        <TableBody>
              {unidadesPager.paginatedRows.map((unidad, index) => (
                <TableRow key={unidad.id} hover>
                  <RowNumberCell index={index} />
                  <TableCell>{unidad.nombre}</TableCell>
                  <TableCell>{unidad.claveSat || '-'}</TableCell>
                  <TableCell>
                    <IconButton color="primary" size="small" onClick={() => handleOpen(unidad)} sx={{ mr: 1 }} disabled={Boolean(deletingId)}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                    <IconButton color="error" size="small" onClick={() => setDeleteTarget(unidad)} disabled={Boolean(deletingId)}>
                      {deletingId === unidad.id ? <CircularProgress size={18} /> : <DeleteIcon fontSize="small" />}
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} align="center">
                    <EmptyState icon={<StraightenOutlined />} title="No hay unidades registradas." />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
          page={unidadesPager.page}
          pageSize={unidadesPager.pageSize}
          totalPages={unidadesPager.totalPages}
          totalRows={unidadesPager.totalRows}
          fromRow={unidadesPager.fromRow}
          toRow={unidadesPager.toRow}
          canPreviousPage={unidadesPager.canPreviousPage}
          canNextPage={unidadesPager.canNextPage}
          onPreviousPage={unidadesPager.previousPage}
          onNextPage={unidadesPager.nextPage}
          onPageSizeChange={unidadesPager.setPageSize}
          rowLabel="unidades"
        />

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>{editMode ? 'Editar unidad' : 'Nueva unidad'}</DialogTitle>
        <Divider />
        <DialogContent sx={{ gap: 2 }}>
          <TextField label="Nombre" value={nombre} onChange={(event) => setNombre(event.target.value)} fullWidth required />
          <Autocomplete<SatCatalogItem, false, false, true>
            freeSolo
            options={clavesUnidadSat}
            value={selectedClaveSat ?? (claveSatLimpia || null)}
            inputValue={claveSatInput}
            getOptionLabel={(option) =>
              typeof option === 'string' ? option : `${option.codigo} - ${option.descripcion}`
            }
            isOptionEqualToValue={(option, value) =>
              typeof value === 'string' ? option.codigo === value : option.codigo === value.codigo
            }
            onChange={(_, newValue) => {
              if (!newValue) {
                setClaveSat('');
                setClaveSatInput('');
              } else if (typeof newValue === 'string') {
                const clean = newValue.trim().toUpperCase();
                setClaveSat(clean);
                setClaveSatInput(clean);
              } else {
                setClaveSat(newValue.codigo);
                setClaveSatInput(`${newValue.codigo} - ${newValue.descripcion}`);
              }
            }}
            onInputChange={(_, newInput, reason) => {
              if (reason === 'input') {
                setClaveSatInput(newInput);
                const code = newInput.split(' - ')[0].trim().toUpperCase();
                setClaveSat(code);
              } else if (reason === 'clear') {
                setClaveSat('');
                setClaveSatInput('');
              }
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Clave Unidad SAT"
                fullWidth
                error={claveSatInvalida}
                helperText={
                  claveSatInvalida
                    ? `La clave "${claveSatLimpia}" no está en el catálogo permitido; elige una de la lista o déjala vacía.`
                    : 'Opcional. Busca por clave o descripción (ej. H87, KGM)'
                }
              />
            )}
          />
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={handleSave}
            disabled={saveDisabled}
            loading={saving}
            loadingText="Guardando..."
          >
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>
      <ConfirmActionDialog
        open={Boolean(deleteTarget)}
        title="Eliminar unidad"
        message={`¿Eliminar la unidad "${deleteTarget?.nombre ?? ''}"?`}
        confirmText="Eliminar"
        confirmColor="error"
        loading={Boolean(deletingId)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) return handleDelete(deleteTarget.id);
        }}
      />
    </Box>
  );
}
