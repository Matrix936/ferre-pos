import { invoke } from '@tauri-apps/api/core';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Add, Edit, QrCodeScannerOutlined } from '@mui/icons-material';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface ProductoInventario {
  id: string;
  descripcion: string;
  marca: string;
  unidad: string;
  stock: number;
}

interface TrazabilidadItem {
  id: string;
  productoId: string;
  productoDescripcion: string;
  sucursalId: string;
  sucursalNombre: string;
  tipo: string;
  identificador: string;
  cantidad: number;
  estado: string;
  referenciaTipo?: string | null;
  referenciaId?: string | null;
  usuarioNombre?: string | null;
  fecha: string;
  observaciones: string;
}

interface TrazabilidadPage {
  rows: TrazabilidadItem[];
  total: number;
}

const tipoOptions = ['SERIAL', 'LOTE'];
const estadoOptions = ['DISPONIBLE', 'VENDIDO', 'DEVUELTO', 'GARANTIA', 'BAJA'];

function formatDate(value: string) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
}

function todayIso() {
  return new Date().toISOString();
}

export function TrazabilidadView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { showFeedback } = useFeedback();
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const [selectedSucursalId, setSelectedSucursalId] = useState(user?.sucursalId ?? '');
  const sucursalScope = isSuperAdmin ? selectedSucursalId : user?.sucursalId ?? '';
  const [rows, setRows] = useState<TrazabilidadItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(false);
  const [estadoFiltro, setEstadoFiltro] = useState('');
  const [tipoFiltro, setTipoFiltro] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [productoSearch, setProductoSearch] = useState('');
  const [productos, setProductos] = useState<ProductoInventario[]>([]);
  const [selectedProducto, setSelectedProducto] = useState<ProductoInventario | null>(null);
  const [tipo, setTipo] = useState('SERIAL');
  const [identificador, setIdentificador] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [observaciones, setObservaciones] = useState('');
  const [editingRow, setEditingRow] = useState<TrazabilidadItem | null>(null);
  const [editingEstado, setEditingEstado] = useState('DISPONIBLE');
  const [editingObservaciones, setEditingObservaciones] = useState('');

  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const sucursalNombre = useMemo(
    () => sucursales.find((item) => item.id === sucursalScope)?.nombre ?? sucursalScope,
    [sucursalScope, sucursales],
  );

  useEffect(() => {
    if (!isSuperAdmin && user?.sucursalId) setSelectedSucursalId(user.sucursalId);
    if (isSuperAdmin && !selectedSucursalId && sucursales[0]) setSelectedSucursalId(sucursales[0].id);
  }, [isSuperAdmin, selectedSucursalId, sucursales, user?.sucursalId]);

  useEffect(() => {
    if (!sucursalScope) return;
    let active = true;
    setLoading(true);
    invoke<TrazabilidadPage>('get_producto_trazabilidad', {
      filtro: {
        sucursalId: isSuperAdmin ? sucursalScope : null,
        productoId: null,
        tipo: tipoFiltro || null,
        estado: estadoFiltro || null,
        busqueda: busqueda.trim() || null,
      },
      page,
      pageSize,
    })
      .then((data) => {
        if (!active) return;
        setRows(data.rows);
        setTotalRows(data.total);
      })
      .catch((error) => {
        if (active) showFeedback(`No se pudo cargar trazabilidad: ${String(error)}`, 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [busqueda, estadoFiltro, isSuperAdmin, page, pageSize, showFeedback, sucursalScope, tipoFiltro]);

  useEffect(() => {
    const query = productoSearch.trim();
    if (!sucursalScope || query.length < 3) {
      setProductos([]);
      return;
    }
    let active = true;
    invoke<ProductoInventario[]>('buscar_productos_por_sucursal', { sucursalId: sucursalScope, query })
      .then((data) => {
        if (active) setProductos(data);
      })
      .catch(() => {
        if (active) setProductos([]);
      });
    return () => {
      active = false;
    };
  }, [productoSearch, sucursalScope]);

  const refresh = async () => {
    if (!sucursalScope) return;
    const data = await invoke<TrazabilidadPage>('get_producto_trazabilidad', {
      filtro: {
        sucursalId: isSuperAdmin ? sucursalScope : null,
        productoId: null,
        tipo: tipoFiltro || null,
        estado: estadoFiltro || null,
        busqueda: busqueda.trim() || null,
      },
      page,
      pageSize,
    });
    setRows(data.rows);
    setTotalRows(data.total);
  };

  const resetForm = () => {
    setSelectedProducto(null);
    setProductoSearch('');
    setProductos([]);
    setTipo('SERIAL');
    setIdentificador('');
    setCantidad('1');
    setObservaciones('');
  };

  const handleSave = async () => {
    if (!user || !sucursalScope || !selectedProducto || !identificador.trim()) {
      showFeedback('Selecciona producto e identificador antes de guardar.', 'warning');
      return;
    }
    const parsedCantidad = tipo === 'SERIAL' ? 1 : Number(cantidad);
    if (!Number.isFinite(parsedCantidad) || parsedCantidad <= 0) {
      showFeedback('La cantidad debe ser mayor a cero.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await invoke('registrar_producto_trazabilidad', {
        input: {
          id: crypto.randomUUID(),
          productoId: selectedProducto.id,
          sucursalId: sucursalScope,
          tipo,
          identificador: identificador.trim(),
          cantidad: parsedCantidad,
          estado: 'DISPONIBLE',
          referenciaTipo: null,
          referenciaId: null,
          usuarioId: user.id,
          fecha: todayIso(),
          observaciones: observaciones.trim() || null,
        },
      });
      showFeedback('Trazabilidad registrada correctamente.');
      setOpen(false);
      resetForm();
      await refresh();
    } catch (error) {
      showFeedback(`No se pudo registrar trazabilidad: ${String(error)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const openEstadoDialog = (row: TrazabilidadItem) => {
    setEditingRow(row);
    setEditingEstado(row.estado);
    setEditingObservaciones(row.observaciones);
  };

  const handleUpdateEstado = async () => {
    if (!editingRow || !user) return;
    setSaving(true);
    try {
      await invoke('actualizar_estado_trazabilidad', {
        input: {
          id: editingRow.id,
          sucursalId: editingRow.sucursalId,
          estado: editingEstado,
          referenciaTipo: editingRow.referenciaTipo ?? null,
          referenciaId: editingRow.referenciaId ?? null,
          observaciones: editingObservaciones.trim() || null,
          usuarioId: user.id,
        },
      });
      showFeedback('Estado de trazabilidad actualizado.');
      setEditingRow(null);
      await refresh();
    } catch (error) {
      showFeedback(`No se pudo actualizar trazabilidad: ${String(error)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Paper elevation={0} sx={{ p: 2.5, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { xs: 'stretch', md: 'center' } }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>
              Trazabilidad
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Control de seriales y lotes por producto y sucursal.
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Se alimenta de compras, ventas, devoluciones y traspasos para mantener el historial en orden.
            </Typography>
          </Box>
          <Button variant="contained" startIcon={<Add />} onClick={() => setOpen(true)} disabled={!sucursalScope}>
            Registrar
          </Button>
        </Stack>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 2, mt: 2.5 }}>
          {isSuperAdmin ? (
            <FormControl size="small">
              <InputLabel>Sucursal</InputLabel>
              <Select label="Sucursal" value={selectedSucursalId} onChange={(event) => { setSelectedSucursalId(event.target.value); setPage(0); }}>
                {sucursales.map((sucursal) => <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>)}
              </Select>
            </FormControl>
          ) : (
            <TextField label="Sucursal" value={sucursalNombre} disabled />
          )}
          <FormControl size="small">
            <InputLabel>Tipo</InputLabel>
            <Select label="Tipo" value={tipoFiltro} onChange={(event) => { setTipoFiltro(event.target.value); setPage(0); }}>
              <MenuItem value="">Todos</MenuItem>
              {tipoOptions.map((option) => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small">
            <InputLabel>Estado</InputLabel>
            <Select label="Estado" value={estadoFiltro} onChange={(event) => { setEstadoFiltro(event.target.value); setPage(0); }}>
              <MenuItem value="">Todos</MenuItem>
              {estadoOptions.map((option) => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </Select>
          </FormControl>
          <TextField label="Buscar producto, serial o lote" value={busqueda} onChange={(event) => { setBusqueda(event.target.value); setPage(0); }} />
        </Box>

        <BusinessTable
          headers={[
            { label: 'Producto' },
            { label: 'Tipo' },
            { label: 'Identificador' },
            { label: 'Cantidad', align: 'center' },
            { label: 'Estado', align: 'center' },
            { label: 'Sucursal' },
            { label: 'Fecha' },
            { label: 'Acciones', align: 'center' },
          ]}
          sx={{ mt: 2 }}
          showRowNumber
          rowNumberPage={page}
          rowNumberPageSize={pageSize}
        >
          <TableBody>
              {rows.length === 0 && !loading ? (
                <TableRow>
                  <TableCell colSpan={9} align="center">
                    <EmptyState icon={<QrCodeScannerOutlined />} title="No hay seriales o lotes con los filtros actuales." />
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 && loading ? (
                <TableRow>
                  <TableCell colSpan={9} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    Cargando trazabilidad...
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row, index) => (
                  <TableRow key={row.id} hover>
                    <RowNumberCell index={index} />
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{row.productoDescripcion}</Typography>
                      <Typography variant="caption" color="text.secondary">{row.productoId}</Typography>
                    </TableCell>
                    <TableCell>{row.tipo}</TableCell>
                    <TableCell>{row.identificador}</TableCell>
                    <TableCell align="center">{row.cantidad.toFixed(3)}</TableCell>
                    <TableCell align="center"><Chip size="small" label={row.estado} variant="outlined" /></TableCell>
                    <TableCell>{row.sucursalNombre}</TableCell>
                    <TableCell>{formatDate(row.fecha)}</TableCell>
                    <TableCell align="center">
                      <Button size="small" startIcon={<Edit />} onClick={() => openEstadoDialog(row)}>
                        Estado
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
          </TableBody>
        </BusinessTable>

        <TablePager
          page={page}
          pageSize={pageSize}
          totalPages={totalPages}
          totalRows={totalRows}
          fromRow={totalRows === 0 ? 0 : page * pageSize + 1}
          toRow={Math.min((page + 1) * pageSize, totalRows)}
          canPreviousPage={page > 0 && !loading}
          canNextPage={page + 1 < totalPages && !loading}
          onPreviousPage={() => setPage((current) => Math.max(current - 1, 0))}
          onNextPage={() => setPage((current) => Math.min(current + 1, totalPages - 1))}
          onPageSizeChange={(next) => { setPageSize(next); setPage(0); }}
          rowLabel="registros"
          summary={`Mostrando ${totalRows === 0 ? '0' : page * pageSize + 1}-${Math.min((page + 1) * pageSize, totalRows)} de ${totalRows} registros`}
        />
      </Paper>

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Registrar trazabilidad</DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 2, pt: 2 }}>
          <Autocomplete
            options={productos}
            value={selectedProducto}
            onChange={(_, value) => setSelectedProducto(value)}
            inputValue={productoSearch}
            onInputChange={(_, value) => setProductoSearch(value)}
            getOptionLabel={(option) => option.descripcion}
            noOptionsText="Escribe al menos 3 letras para buscar productos"
            renderInput={(params) => <TextField {...params} label="Producto" />}
          />
          <FormControl size="small">
            <InputLabel>Tipo</InputLabel>
            <Select label="Tipo" value={tipo} onChange={(event) => { setTipo(event.target.value); if (event.target.value === 'SERIAL') setCantidad('1'); }}>
              {tipoOptions.map((option) => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </Select>
          </FormControl>
          <TextField label={tipo === 'SERIAL' ? 'Número de serie' : 'Lote'} value={identificador} onChange={(event) => setIdentificador(event.target.value.toUpperCase())} />
          <TextField label="Cantidad" type="number" value={cantidad} disabled={tipo === 'SERIAL'} onChange={(event) => setCantidad(event.target.value)} />
          <TextField label="Observaciones" value={observaciones} onChange={(event) => setObservaciones(event.target.value)} multiline minRows={2} />
        </DialogContent>
        <DialogActions sx={{ p: 2.5 }}>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
          <AsyncButton variant="contained" onClick={handleSave} loading={saving} loadingText="Guardando...">
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(editingRow)} onClose={saving ? undefined : () => setEditingRow(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Cambiar estado</DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 2, pt: 2 }}>
          <FormControl size="small">
            <InputLabel>Estado</InputLabel>
            <Select label="Estado" value={editingEstado} onChange={(event) => setEditingEstado(event.target.value)}>
              {estadoOptions.map((option) => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </Select>
          </FormControl>
          <TextField label="Observaciones" value={editingObservaciones} onChange={(event) => setEditingObservaciones(event.target.value)} multiline minRows={2} />
        </DialogContent>
        <DialogActions sx={{ p: 2.5 }}>
          <Button onClick={() => setEditingRow(null)} disabled={saving}>Cancelar</Button>
          <AsyncButton variant="contained" onClick={handleUpdateEstado} loading={saving} loadingText="Actualizando...">
            Actualizar
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
