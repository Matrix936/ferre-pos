import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  SelectChangeEvent,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { AddShoppingCart, CheckCircle, LocalShipping, RemoveShoppingCart, Refresh } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { TablePager } from '../../shared/components/TablePager';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface ReabastoSugeridoItem {
  productoId: string;
  descripcion: string;
  marca: string;
  categoria: string;
  unidad: string;
  proveedorId: string;
  proveedorNombre: string;
  sucursalId: string;
  sucursalNombre: string;
  stock: number;
  stockMinimo: number;
  ventas30Dias: number;
  sugerido: number;
  costoPromedio: number;
  precioVenta: number;
  costoEstimado: number;
  motivo: string;
}

interface ReabastoSugeridoPage {
  rows: ReabastoSugeridoItem[];
  total: number;
}

interface OrdenCompraSugeridaResumen {
  id: string;
  sucursalId: string;
  sucursalNombre: string;
  proveedorId: string;
  proveedorNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  estado: string;
  observaciones: string;
  totalEstimado: number;
  totalItems: number;
}

interface OrdenCompraSugeridaPage {
  rows: OrdenCompraSugeridaResumen[];
  total: number;
}

interface ReabastoOrdenDetalleDraft {
  productoId: string;
  descripcion: string;
  proveedorId: string;
  cantidadSugerida: number;
  cantidadConfirmada: string;
  precioCostoSugerido: number;
  costoPromedioSugerido: number;
  ventas30Dias: number;
}

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function formatMoney(value: number) {
  return money.format(Number.isFinite(value) ? value : 0);
}

function formatDate(value: string) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('es-MX');
}

function statusChipColor(status: string): 'default' | 'success' | 'warning' | 'error' {
  switch (status.toUpperCase()) {
    case 'CONFIRMADA':
      return 'warning';
    case 'RECIBIDA':
      return 'success';
    case 'CANCELADA':
      return 'error';
    default:
      return 'default';
  }
}

export function ReabastoView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { confirmAction } = useConfirm();
  const { showFeedback } = useFeedback();

  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const [selectedSucursalId, setSelectedSucursalId] = useState(user?.sucursalId ?? '');
  const sucursalScope = isSuperAdmin ? selectedSucursalId : user?.sucursalId ?? '';

  const [suggestions, setSuggestions] = useState<ReabastoSugeridoItem[]>([]);
  const [suggestionTotal, setSuggestionTotal] = useState(0);
  const [suggestionPage, setSuggestionPage] = useState(0);
  const [suggestionPageSize, setSuggestionPageSize] = useState(10);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  const [orders, setOrders] = useState<OrdenCompraSugeridaResumen[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersPage, setOrdersPage] = useState(0);
  const [ordersPageSize, setOrdersPageSize] = useState(10);
  const [loadingOrders, setLoadingOrders] = useState(false);

  const [selectedRows, setSelectedRows] = useState<ReabastoSugeridoItem[]>([]);
  const [orderDialogOpen, setOrderDialogOpen] = useState(false);
  const [orderNotes, setOrderNotes] = useState('');
  const [draftRows, setDraftRows] = useState<ReabastoOrdenDetalleDraft[]>([]);
  const [savingOrder, setSavingOrder] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!isSuperAdmin && user?.sucursalId) {
      setSelectedSucursalId(user.sucursalId);
    }
    if (isSuperAdmin && !selectedSucursalId && sucursales.length > 0) {
      setSelectedSucursalId(sucursales[0].id);
    }
  }, [isSuperAdmin, selectedSucursalId, sucursales, user?.sucursalId]);

  useEffect(() => {
    if (!sucursalScope) return;
    let active = true;
    setLoadingSuggestions(true);
    invoke<ReabastoSugeridoPage>('get_reabasto_sugerido', {
      sucursalId: isSuperAdmin ? sucursalScope : null,
      page: suggestionPage,
      pageSize: suggestionPageSize,
    })
      .then((data) => {
        if (!active) return;
        setSuggestions(data.rows ?? []);
        setSuggestionTotal(Number(data.total ?? 0));
      })
      .catch((error) => {
        if (!active) return;
        showFeedback(`No se pudo cargar el reabasto sugerido: ${String(error)}`, 'error');
        setSuggestions([]);
        setSuggestionTotal(0);
      })
      .finally(() => {
        if (active) setLoadingSuggestions(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, pageSizeKey(suggestionPage, suggestionPageSize), showFeedback, sucursalScope]);

  useEffect(() => {
    if (!sucursalScope) return;
    let active = true;
    setLoadingOrders(true);
    invoke<OrdenCompraSugeridaPage>('get_ordenes_compra', {
      sucursalId: isSuperAdmin ? sucursalScope : null,
      page: ordersPage,
      pageSize: ordersPageSize,
    })
      .then((data) => {
        if (!active) return;
        setOrders(data.rows ?? []);
        setOrdersTotal(Number(data.total ?? 0));
      })
      .catch((error) => {
        if (!active) return;
        showFeedback(`No se pudo cargar el historial de órdenes: ${String(error)}`, 'error');
        setOrders([]);
        setOrdersTotal(0);
      })
      .finally(() => {
        if (active) setLoadingOrders(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, pageSizeKey(ordersPage, ordersPageSize), showFeedback, sucursalScope]);

  const totalSuggestionsPages = Math.max(1, Math.ceil(suggestionTotal / suggestionPageSize));
  const totalOrdersPages = Math.max(1, Math.ceil(ordersTotal / ordersPageSize));

  const selectedProveedorId = selectedRows[0]?.proveedorId ?? '';

  const selectedSupplierMismatch = useMemo(
    () => selectedRows.some((row) => row.proveedorId !== selectedProveedorId),
    [selectedProveedorId, selectedRows],
  );

  const clearSelection = () => {
    setSelectedRows([]);
    setDraftRows([]);
    setOrderNotes('');
  };

  const toggleSelection = (item: ReabastoSugeridoItem) => {
    if (!item.proveedorId.trim()) {
      showFeedback('Este producto no tiene proveedor válido y no puede entrar a una orden.', 'warning');
      return;
    }

    setSelectedRows((current) => {
      const exists = current.some((row) => row.productoId === item.productoId);
      if (exists) {
        setDraftRows((draft) => draft.filter((row) => row.productoId !== item.productoId));
        return current.filter((row) => row.productoId !== item.productoId);
      }

      if (current.length > 0 && current[0].proveedorId !== item.proveedorId) {
        showFeedback('Selecciona productos del mismo proveedor para generar una sola orden.', 'warning');
        return current;
      }

      setDraftRows((draft) => [
        ...draft,
        {
          productoId: item.productoId,
          descripcion: item.descripcion,
          proveedorId: item.proveedorId,
          cantidadSugerida: item.sugerido,
          cantidadConfirmada: String(item.sugerido.toFixed(3)),
          precioCostoSugerido: item.costoPromedio,
          costoPromedioSugerido: item.costoPromedio,
          ventas30Dias: item.ventas30Dias,
        },
      ]);
      return [...current, item];
    });
  };

  const handleOpenOrderDialog = () => {
    if (!selectedRows.length) {
      showFeedback('Selecciona al menos un producto para crear una orden.', 'warning');
      return;
    }
    if (selectedSupplierMismatch) {
      showFeedback('La selección contiene productos de proveedores diferentes.', 'warning');
      return;
    }
    setDraftRows(
      selectedRows.map((row) => ({
        productoId: row.productoId,
        descripcion: row.descripcion,
        proveedorId: row.proveedorId,
        cantidadSugerida: row.sugerido,
        cantidadConfirmada: String(row.sugerido.toFixed(3)),
        precioCostoSugerido: row.costoPromedio,
        costoPromedioSugerido: row.costoPromedio,
        ventas30Dias: row.ventas30Dias,
      })),
    );
    setOrderDialogOpen(true);
  };

  const updateDraftQuantity = (productoId: string, value: string) => {
    setDraftRows((current) => current.map((row) => (row.productoId === productoId ? { ...row, cantidadConfirmada: value } : row)));
  };

  const handleCreateOrder = async () => {
    if (savingOrder) return;
    if (!sucursalScope || !selectedRows.length) return;
    if (!selectedProveedorId) {
      showFeedback('La orden requiere proveedor válido.', 'warning');
      return;
    }

    const confirmed = await confirmAction({
      title: 'Generar orden de compra',
      message: `Se generará una orden con ${selectedRows.length} producto(s) para reabasto. El flujo no modifica stock, solo prepara la compra.`,
      confirmText: 'Generar',
    });
    if (!confirmed) return;

    const detalle = draftRows
      .map((row) => ({
        id: crypto.randomUUID(),
        productoId: row.productoId,
        cantidadSugerida: row.cantidadSugerida,
        cantidadConfirmada: Number(row.cantidadConfirmada || row.cantidadSugerida || 0),
        precioCostoSugerido: row.precioCostoSugerido,
        costoPromedioSugerido: row.costoPromedioSugerido,
        ventas30Dias: row.ventas30Dias,
      }))
      .filter((row) => row.cantidadConfirmada > 0);

    if (!detalle.length) {
      showFeedback('Todas las cantidades deben ser mayores a cero.', 'warning');
      return;
    }

    setSavingOrder(true);
    try {
      await invoke('crear_orden_compra_sugerida', {
        orden: {
          id: crypto.randomUUID(),
          sucursalId: sucursalScope,
          proveedorId: selectedProveedorId,
          fecha: new Date().toISOString(),
          observaciones: orderNotes.trim(),
          detalles: detalle,
        },
      });
      showFeedback('Orden de compra sugerida generada correctamente.');
      setOrderDialogOpen(false);
      clearSelection();
      await refreshOrders();
    } catch (error) {
      showFeedback(`No se pudo generar la orden: ${String(error)}`, 'error');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleUpdateOrderState = async (orden: OrdenCompraSugeridaResumen, estado: string) => {
    const confirmed = await confirmAction({
      title: estado === 'RECIBIDA' ? 'Recibir orden y actualizar inventario' : 'Cancelar orden',
      message:
        estado === 'RECIBIDA'
          ? 'Se generará una compra con los productos confirmados, se sumará el stock a la sucursal y se actualizará el costo promedio.'
          : 'La orden se cancelará y quedará solo como referencia histórica.',
      confirmText: estado === 'RECIBIDA' ? 'Recibir' : 'Cancelar',
      confirmColor: estado === 'RECIBIDA' ? 'primary' : 'error',
    });
    if (!confirmed) return;

    setUpdatingOrderId(orden.id);
    try {
      await invoke('actualizar_estado_orden_compra', {
        orden: {
          id: orden.id,
          sucursalId: orden.sucursalId,
          estado,
          observaciones: null,
        },
      });
      showFeedback(`La orden se actualizó a ${estado.toLowerCase()}.`);
      await refreshOrders();
    } catch (error) {
      showFeedback(`No se pudo actualizar la orden: ${String(error)}`, 'error');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const refreshSuggestions = async () => {
    if (!sucursalScope) return;
    setLoadingSuggestions(true);
    try {
      const data = await invoke<ReabastoSugeridoPage>('get_reabasto_sugerido', {
        sucursalId: isSuperAdmin ? sucursalScope : null,
        page: suggestionPage,
        pageSize: suggestionPageSize,
      });
      setSuggestions(data.rows ?? []);
      setSuggestionTotal(Number(data.total ?? 0));
    } catch (error) {
      showFeedback(`No se pudo refrescar el reabasto sugerido: ${String(error)}`, 'error');
    } finally {
      setLoadingSuggestions(false);
    }
  };

  const refreshOrders = async () => {
    if (!sucursalScope) return;
    setLoadingOrders(true);
    try {
      const data = await invoke<OrdenCompraSugeridaPage>('get_ordenes_compra', {
        sucursalId: isSuperAdmin ? sucursalScope : null,
        page: ordersPage,
        pageSize: ordersPageSize,
      });
      setOrders(data.rows ?? []);
      setOrdersTotal(Number(data.total ?? 0));
    } catch (error) {
      showFeedback(`No se pudo refrescar el historial de órdenes: ${String(error)}`, 'error');
    } finally {
      setLoadingOrders(false);
    }
  };

  const selectedSummary = selectedRows.length
    ? `${selectedRows.length} producto(s) del proveedor ${selectedRows[0]?.proveedorNombre || selectedProveedorId || 'sin proveedor'}`
    : 'Sin selección';

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Paper elevation={0} sx={{ p: 2.5, mb: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={2}
          sx={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: { xs: 'stretch', md: 'center' },
          }}
        >
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>
              Reabasto sugerido
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Sugiere compras con base en stock bajo, rotacion reciente y proveedor del producto.
            </Typography>
          </Box>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <Chip color="warning" label={selectedSummary} />
            <Button variant="outlined" startIcon={<Refresh />} onClick={refreshSuggestions} disabled={loadingSuggestions || !sucursalScope}>
              Actualizar
            </Button>
            <AsyncButton
              variant="contained"
              startIcon={<AddShoppingCart />}
              onClick={handleOpenOrderDialog}
              disabled={!selectedRows.length || selectedSupplierMismatch}
              loading={savingOrder}
              loadingText="Generando..."
            >
              Generar orden
            </AsyncButton>
          </Box>
        </Stack>

        <Divider sx={{ my: 2 }} />

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
          {isSuperAdmin ? (
            <FormControl size="small" sx={{ minWidth: 260 }}>
              <InputLabel>Sucursal</InputLabel>
              <Select
                label="Sucursal"
                value={selectedSucursalId}
                onChange={(event: SelectChangeEvent) => {
                  setSelectedSucursalId(event.target.value);
                  setSuggestionPage(0);
                  setOrdersPage(0);
                  clearSelection();
                }}
              >
                {sucursales.map((sucursal) => (
                  <MenuItem key={sucursal.id} value={sucursal.id}>
                    {sucursal.nombre}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          ) : (
            <TextField value={user?.sucursalId ?? ''} label="Sucursal" size="small" disabled sx={{ minWidth: 260 }} />
          )}
        </Stack>

        <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
          <Table size="small" sx={{ '& th, & td': { textAlign: 'center', verticalAlign: 'middle' } }}>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" align="center">Sel.</TableCell>
                <TableCell align="center">Producto</TableCell>
                <TableCell align="center">Proveedor</TableCell>
                <TableCell align="center">Sucursal</TableCell>
                <TableCell align="center">Stock</TableCell>
                <TableCell align="center">Mínimo</TableCell>
                <TableCell align="center">Ventas 30d</TableCell>
                <TableCell align="center">Sugerido</TableCell>
                <TableCell align="center">Costo estimado</TableCell>
                <TableCell align="center">Motivo</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loadingSuggestions ? (
                <TableRow>
                  <TableCell colSpan={10} align="center">
                    Cargando sugerencias...
                  </TableCell>
                </TableRow>
              ) : suggestions.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} align="center">
                    No hay productos para reabasto en esta sucursal.
                  </TableCell>
                </TableRow>
              ) : (
                suggestions.map((item) => {
                  const selected = selectedRows.some((row) => row.productoId === item.productoId);
                  return (
                    <TableRow key={`${item.productoId}-${item.sucursalId}`} hover>
                      <TableCell align="center" padding="checkbox">
                        <Checkbox checked={selected} onChange={() => toggleSelection(item)} />
                      </TableCell>
                      <TableCell align="center">{item.descripcion}</TableCell>
                      <TableCell align="center">{item.proveedorNombre || 'Sin proveedor'}</TableCell>
                      <TableCell align="center">{item.sucursalNombre}</TableCell>
                      <TableCell align="center">{item.stock.toFixed(2)}</TableCell>
                      <TableCell align="center">{item.stockMinimo.toFixed(2)}</TableCell>
                      <TableCell align="center">{item.ventas30Dias.toFixed(2)}</TableCell>
                      <TableCell align="center">{item.sugerido.toFixed(2)}</TableCell>
                      <TableCell align="center">{formatMoney(item.costoEstimado)}</TableCell>
                      <TableCell align="center">{item.motivo}</TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <TablePager
          page={suggestionPage}
          pageSize={suggestionPageSize}
          totalPages={totalSuggestionsPages}
          totalRows={suggestionTotal}
          fromRow={suggestionTotal === 0 ? 0 : suggestionPage * suggestionPageSize + 1}
          toRow={Math.min((suggestionPage + 1) * suggestionPageSize, suggestionTotal)}
          canPreviousPage={suggestionPage > 0}
          canNextPage={suggestionPage + 1 < totalSuggestionsPages}
          onPreviousPage={() => setSuggestionPage((current) => Math.max(current - 1, 0))}
          onNextPage={() => setSuggestionPage((current) => Math.min(current + 1, totalSuggestionsPages - 1))}
          onPageSizeChange={(next) => {
            setSuggestionPageSize(next);
            setSuggestionPage(0);
          }}
          rowLabel="sugerencias"
          summary={`Mostrando ${suggestionTotal === 0 ? '0' : suggestionPage * suggestionPageSize + 1}-${Math.min((suggestionPage + 1) * suggestionPageSize, suggestionTotal)} de ${suggestionTotal} sugerencias`}
        />
      </Paper>

      <Paper elevation={0} sx={{ p: 2.5, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
          <LocalShipping color="primary" />
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              Ordenes de compra
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Historial de sugerencias convertidas en orden.
            </Typography>
          </Box>
        </Box>

        <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
          <Table size="small" sx={{ '& th, & td': { textAlign: 'center', verticalAlign: 'middle' } }}>
            <TableHead>
              <TableRow>
                <TableCell align="center">Folio</TableCell>
                <TableCell align="center">Proveedor</TableCell>
                <TableCell align="center">Sucursal</TableCell>
                <TableCell align="center">Estado</TableCell>
                <TableCell align="center">Items</TableCell>
                <TableCell align="center">Total</TableCell>
                <TableCell align="center">Fecha</TableCell>
                <TableCell align="center">Acciones</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loadingOrders ? (
                <TableRow>
                  <TableCell colSpan={8} align="center">
                    Cargando ordenes...
                  </TableCell>
                </TableRow>
              ) : orders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} align="center">
                    Todavía no hay órdenes generadas.
                  </TableCell>
                </TableRow>
              ) : (
                orders.map((orden) => (
                  <TableRow key={orden.id} hover>
                    <TableCell align="center">{orden.id}</TableCell>
                    <TableCell align="center">{orden.proveedorNombre}</TableCell>
                    <TableCell align="center">{orden.sucursalNombre}</TableCell>
                    <TableCell align="center">
                      <Chip size="small" label={orden.estado} color={statusChipColor(orden.estado)} />
                    </TableCell>
                    <TableCell align="center">{orden.totalItems}</TableCell>
                    <TableCell align="center">{formatMoney(orden.totalEstimado)}</TableCell>
                    <TableCell align="center">{formatDate(orden.fecha)}</TableCell>
                    <TableCell align="center">
                      <Box sx={{ display: 'flex', justifyContent: 'center', gap: 1 }}>
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => handleUpdateOrderState(orden, 'RECIBIDA')}
                          disabled={updatingOrderId === orden.id || orden.estado === 'RECIBIDA' || orden.estado === 'CANCELADA'}
                          startIcon={<CheckCircle fontSize="small" />}
                        >
                          Recibir
                        </Button>
                        <Button
                          size="small"
                          variant="outlined"
                          color="error"
                          onClick={() => handleUpdateOrderState(orden, 'CANCELADA')}
                          disabled={updatingOrderId === orden.id || orden.estado === 'CANCELADA'}
                          startIcon={<RemoveShoppingCart fontSize="small" />}
                        >
                          Cancelar
                        </Button>
                      </Box>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <TablePager
          page={ordersPage}
          pageSize={ordersPageSize}
          totalPages={totalOrdersPages}
          totalRows={ordersTotal}
          fromRow={ordersTotal === 0 ? 0 : ordersPage * ordersPageSize + 1}
          toRow={Math.min((ordersPage + 1) * ordersPageSize, ordersTotal)}
          canPreviousPage={ordersPage > 0}
          canNextPage={ordersPage + 1 < totalOrdersPages}
          onPreviousPage={() => setOrdersPage((current) => Math.max(current - 1, 0))}
          onNextPage={() => setOrdersPage((current) => Math.min(current + 1, totalOrdersPages - 1))}
          onPageSizeChange={(next) => {
            setOrdersPageSize(next);
            setOrdersPage(0);
          }}
          rowLabel="ordenes"
          summary={`Mostrando ${ordersTotal === 0 ? '0' : ordersPage * ordersPageSize + 1}-${Math.min((ordersPage + 1) * ordersPageSize, ordersTotal)} de ${ordersTotal} ordenes`}
        />
      </Paper>

      <Dialog open={orderDialogOpen} onClose={savingOrder ? undefined : () => setOrderDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Confirmar orden de compra</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <TextField
              label="Observaciones"
              value={orderNotes}
              onChange={(event) => setOrderNotes(event.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
              <Table size="small" sx={{ '& th, & td': { textAlign: 'center', verticalAlign: 'middle' } }}>
                <TableHead>
                  <TableRow>
                    <TableCell align="center">Producto</TableCell>
                    <TableCell align="center">Sugerido</TableCell>
                    <TableCell align="center">Confirmado</TableCell>
                    <TableCell align="center">Costo</TableCell>
                    <TableCell align="center">Total</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {draftRows.map((row) => {
                    const cantidad = Number(row.cantidadConfirmada || row.cantidadSugerida || 0);
                    const totalLinea = cantidad * row.precioCostoSugerido;
                    return (
                      <TableRow key={row.productoId}>
                        <TableCell align="center">{row.descripcion}</TableCell>
                        <TableCell align="center">{row.cantidadSugerida.toFixed(2)}</TableCell>
                        <TableCell align="center">
                          <TextField
                            value={row.cantidadConfirmada}
                            onChange={(event) => updateDraftQuantity(row.productoId, event.target.value)}
                            type="number"
                            size="small"
                            slotProps={{
                              htmlInput: {
                                min: 0,
                                step: 0.001,
                              },
                            }}
                            sx={{ maxWidth: 120 }}
                          />
                        </TableCell>
                        <TableCell align="center">{formatMoney(row.precioCostoSugerido)}</TableCell>
                        <TableCell align="center">{formatMoney(totalLinea)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOrderDialogOpen(false)} disabled={savingOrder}>
            Cancelar
          </Button>
          <AsyncButton variant="contained" onClick={handleCreateOrder} loading={savingOrder} loadingText="Generando...">
            Generar orden
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function pageSizeKey(page: number, pageSize: number) {
  return `${page}:${pageSize}`;
}
