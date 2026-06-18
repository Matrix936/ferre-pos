import { useEffect, useMemo, useState } from 'react';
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
import { Add as AddIcon, Delete as DeleteIcon, Payments as PaymentsIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { Cliente, ProductoInventario } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { TablePager } from '../../shared/components/TablePager';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { dialogActionsSx, dialogContentSx } from '../../shared/ui/patterns';

interface ApartadoResumen {
  id: string;
  clienteId?: string | null;
  clienteNombre: string;
  sucursalId: string;
  sucursalNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  fechaVencimiento?: string | null;
  total: number;
  anticipoTotal: number;
  saldoPendiente: number;
  estado: string;
}

interface ApartadoRow {
  id: string;
  productoId: string;
  descripcion: string;
  marca: string;
  stock: number;
  precioVenta: number;
  cantidad: string;
}

const money = (value: number) => `$${Number(value || 0).toFixed(2)}`;
const today = () => new Date().toISOString().slice(0, 10);

export function ApartadosView() {
  const { user } = useAuth();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [apartados, setApartados] = useState<ApartadoResumen[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(false);
  const [openForm, setOpenForm] = useState(false);
  const [clienteId, setClienteId] = useState('');
  const [clienteRapido, setClienteRapido] = useState('');
  const [fechaVencimiento, setFechaVencimiento] = useState('');
  const [anticipo, setAnticipo] = useState('0');
  const [query, setQuery] = useState('');
  const [opciones, setOpciones] = useState<ProductoInventario[]>([]);
  const [productoSeleccionado, setProductoSeleccionado] = useState<ProductoInventario | null>(null);
  const [rows, setRows] = useState<ApartadoRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [pagoTarget, setPagoTarget] = useState<ApartadoResumen | null>(null);
  const [pagoMonto, setPagoMonto] = useState('');
  const [pagoMetodo, setPagoMetodo] = useState('EFECTIVO');
  const [cancelTarget, setCancelTarget] = useState<ApartadoResumen | null>(null);
  const [cancelMotivo, setCancelMotivo] = useState('');
  const [devolverAnticipo, setDevolverAnticipo] = useState(true);
  const debouncedQuery = useDebouncedValue(query, 250);

  const sucursalId = user?.sucursalId ?? '';
  const filteredPager = useLocalPagination(apartados);
  const total = useMemo(
    () => rows.reduce((sum, row) => sum + Number(row.cantidad || 0) * row.precioVenta, 0),
    [rows],
  );
  const saldo = Math.max(0, total - Number(anticipo || 0));

  const fetchData = async (shouldUpdate: () => boolean = () => true) => {
    if (shouldUpdate()) setLoading(true);
    try {
      const [apartadosData, clientesData] = await Promise.all([
        invoke<ApartadoResumen[]>('get_apartados'),
        invoke<Cliente[]>('get_clientes'),
      ]);
      if (!shouldUpdate()) return;
      setApartados(apartadosData);
      setClientes(clientesData);
    } catch (error) {
      if (shouldUpdate()) showFeedback(`Error al cargar apartados: ${error}`, 'error');
    } finally {
      if (shouldUpdate()) setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchData(() => active);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const q = debouncedQuery.trim();
    if (!sucursalId || q.length < 2) {
      setOpciones([]);
      return;
    }
    invoke<ProductoInventario[]>('buscar_productos_por_sucursal', { sucursalId, query: q })
      .then((data) => {
        if (active) setOpciones(data);
      })
      .catch(() => {
        if (active) setOpciones([]);
      });
    return () => {
      active = false;
    };
  }, [debouncedQuery, sucursalId]);

  const resetForm = () => {
    setClienteId('');
    setClienteRapido('');
    setFechaVencimiento('');
    setAnticipo('0');
    setQuery('');
    setProductoSeleccionado(null);
    setRows([]);
  };

  const addProducto = () => {
    if (!productoSeleccionado) return;
    if (rows.some((row) => row.productoId === productoSeleccionado.id)) {
      showFeedback('El producto ya está en el apartado.', 'warning');
      return;
    }
    setRows((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        productoId: productoSeleccionado.id,
        descripcion: productoSeleccionado.descripcion,
        marca: productoSeleccionado.marca,
        stock: productoSeleccionado.stock,
        precioVenta: productoSeleccionado.precioVenta,
        cantidad: '1',
      },
    ]);
    setProductoSeleccionado(null);
    setQuery('');
  };

  const saveDisabled =
    saving ||
    rows.length === 0 ||
    (!clienteId && !clienteRapido.trim()) ||
    rows.some((row) => Number(row.cantidad || 0) <= 0 || Number(row.cantidad || 0) > row.stock) ||
    Number(anticipo || 0) < 0 ||
    Number(anticipo || 0) > total;

  const handleCrearApartado = async () => {
    if (!user || saveDisabled) return;
    const confirmed = await confirmAction({
      title: 'Crear apartado',
      message: `¿Confirmas crear el apartado por ${money(total)}?`,
      confirmText: 'Crear',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await invoke('crear_apartado', {
        apartado: {
          id: crypto.randomUUID(),
          clienteId: clienteId || undefined,
          clienteNombreRapido: clienteRapido.trim() || undefined,
          sucursalId,
          usuarioId: user.id,
          fecha: new Date().toISOString(),
          fechaVencimiento: fechaVencimiento ? `${fechaVencimiento}T23:59:59.999Z` : undefined,
          anticipo: Number(anticipo || 0),
          detalles: rows.map((row) => ({
            id: row.id,
            productoId: row.productoId,
            cantidad: Number(row.cantidad || 0),
          })),
        },
      });
      setOpenForm(false);
      resetForm();
      fetchData();
      showFeedback('Apartado creado correctamente.');
    } catch (error) {
      showFeedback(`Error al crear apartado: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRegistrarPago = async () => {
    if (!user || !pagoTarget) return;
    setSaving(true);
    try {
      await invoke('registrar_pago_apartado', {
        pago: {
          id: crypto.randomUUID(),
          apartadoId: pagoTarget.id,
          usuarioId: user.id,
          fecha: new Date().toISOString(),
          monto: Number(pagoMonto || 0),
          metodoPago: pagoMetodo,
        },
      });
      setPagoTarget(null);
      setPagoMonto('');
      fetchData();
      showFeedback('Pago registrado correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar pago: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleLiquidar = async (apartado: ApartadoResumen) => {
    const confirmed = await confirmAction({
      title: 'Liquidar apartado',
      message: `¿Confirmas marcar como liquidado el apartado de "${apartado.clienteNombre}"?`,
      confirmText: 'Liquidar',
    });
    if (!confirmed) return;
    try {
      await invoke('liquidar_apartado', { apartadoId: apartado.id });
      fetchData();
      showFeedback('Apartado liquidado correctamente.');
    } catch (error) {
      showFeedback(`Error al liquidar apartado: ${error}`, 'error');
    }
  };

  const handleCancelar = async () => {
    if (!user || !cancelTarget) return;
    setSaving(true);
    try {
      await invoke('cancelar_apartado', {
        input: {
          apartadoId: cancelTarget.id,
          usuarioId: user.id,
          fecha: new Date().toISOString(),
          motivo: cancelMotivo.trim(),
          devolverAnticipo,
        },
      });
      setCancelTarget(null);
      setCancelMotivo('');
      fetchData();
      showFeedback('Apartado cancelado correctamente.');
    } catch (error) {
      showFeedback(`Error al cancelar apartado: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 800 }}>Apartados</Typography>
          <Typography variant="body2" color="text.secondary">Reserva mercancía, controla anticipos y liquida pedidos pendientes.</Typography>
        </Box>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { resetForm(); setOpenForm(true); }}>
          Nuevo apartado
        </Button>
      </Box>

      <Paper elevation={0} sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider', overflow: 'hidden' }}>
        <TableContainer>
          <Table sx={{ '& th, & td': { textAlign: 'center', verticalAlign: 'middle' } }}>
            <TableHead sx={{ bgcolor: 'background.default' }}>
              <TableRow>
                <TableCell>Folio</TableCell>
                <TableCell>Cliente</TableCell>
                <TableCell>Sucursal</TableCell>
                <TableCell>Fecha</TableCell>
                <TableCell align="right">Total</TableCell>
                <TableCell align="right">Saldo</TableCell>
                <TableCell align="center">Estado</TableCell>
                <TableCell align="center">Acciones</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredPager.paginatedRows.map((apartado) => (
                <TableRow key={apartado.id} hover>
                  <TableCell>{apartado.id.slice(0, 8)}</TableCell>
                  <TableCell>{apartado.clienteNombre || '-'}</TableCell>
                  <TableCell>{apartado.sucursalNombre}</TableCell>
                  <TableCell>{new Date(apartado.fecha).toLocaleString()}</TableCell>
                  <TableCell align="right">{money(apartado.total)}</TableCell>
                  <TableCell align="right">{money(apartado.saldoPendiente)}</TableCell>
                  <TableCell align="center">
                    <Chip size="small" label={apartado.estado} color={apartado.estado === 'ABIERTO' ? 'primary' : apartado.estado === 'LIQUIDADO' ? 'success' : 'default'} />
                  </TableCell>
                  <TableCell align="center">
                    <Button size="small" startIcon={<PaymentsIcon />} disabled={apartado.estado !== 'ABIERTO'} onClick={() => { setPagoTarget(apartado); setPagoMonto(String(apartado.saldoPendiente)); }}>
                      Pago
                    </Button>
                    <Button size="small" disabled={apartado.estado !== 'ABIERTO' || apartado.saldoPendiente > 0} onClick={() => handleLiquidar(apartado)}>
                      Liquidar
                    </Button>
                    <Button size="small" color="error" disabled={apartado.estado !== 'ABIERTO'} onClick={() => { setCancelTarget(apartado); setCancelMotivo(''); setDevolverAnticipo(true); }}>
                      Cancelar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && filteredPager.paginatedRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    No hay apartados registrados.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePager
          page={filteredPager.page}
          pageSize={filteredPager.pageSize}
          totalPages={filteredPager.totalPages}
          totalRows={filteredPager.totalRows}
          fromRow={filteredPager.fromRow}
          toRow={filteredPager.toRow}
          canPreviousPage={filteredPager.canPreviousPage}
          canNextPage={filteredPager.canNextPage}
          onPreviousPage={filteredPager.previousPage}
          onNextPage={filteredPager.nextPage}
          onPageSizeChange={filteredPager.setPageSize}
          rowLabel="apartados"
        />
      </Paper>

      <Dialog open={openForm} onClose={saving ? undefined : () => setOpenForm(false)} maxWidth="md" fullWidth>
        <DialogTitle>Nuevo apartado</DialogTitle>
        <DialogContent sx={dialogContentSx}>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <TextField select label="Cliente registrado" value={clienteId} onChange={(event) => { setClienteId(event.target.value); setClienteRapido(''); }} fullWidth>
              <MenuItem value="">Sin cliente registrado</MenuItem>
              {clientes.map((cliente) => <MenuItem key={cliente.id} value={cliente.id}>{cliente.nombre}</MenuItem>)}
            </TextField>
            <TextField label="Cliente rápido" value={clienteRapido} onChange={(event) => { setClienteRapido(event.target.value); setClienteId(''); }} disabled={Boolean(clienteId)} />
            <TextField label="Fecha vencimiento" type="date" value={fechaVencimiento || today()} onChange={(event) => setFechaVencimiento(event.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <TextField label="Anticipo" type="number" value={anticipo} onChange={(event) => setAnticipo(event.target.value)} />
          </Box>

          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '1fr auto' }, alignItems: 'center' }}>
            <Autocomplete
              options={opciones}
              value={productoSeleccionado}
              inputValue={query}
              onInputChange={(_, value) => setQuery(value)}
              onChange={(_, value) => setProductoSeleccionado(value)}
              getOptionLabel={(option) => `${option.descripcion} · ${option.marca} · Stock ${option.stock}`}
              noOptionsText="Escribe al menos 2 letras para buscar productos"
              renderInput={(params) => <TextField {...params} label="Buscar producto" />}
            />
            <Button variant="outlined" onClick={addProducto} disabled={!productoSeleccionado}>Agregar</Button>
          </Box>

          <TableContainer component={Paper} elevation={0} sx={{ border: '1px solid', borderColor: 'divider' }}>
            <Table size="small" sx={{ '& th, & td': { textAlign: 'center', verticalAlign: 'middle' } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Producto</TableCell>
                  <TableCell align="right">Stock</TableCell>
                  <TableCell align="right">Cantidad</TableCell>
                  <TableCell align="right">Precio</TableCell>
                  <TableCell align="right">Importe</TableCell>
                  <TableCell align="center"></TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>{row.descripcion}</Typography>
                      <Typography variant="caption" color="text.secondary">{row.marca}</Typography>
                    </TableCell>
                    <TableCell align="right">{row.stock}</TableCell>
                    <TableCell align="right">
                      <TextField
                        size="small"
                        type="number"
                        value={row.cantidad}
                        onChange={(event) => setRows((prev) => prev.map((item) => item.id === row.id ? { ...item, cantidad: event.target.value } : item))}
                        slotProps={{ htmlInput: { min: 1, max: row.stock, step: 1 } }}
                        sx={{ width: 100 }}
                      />
                    </TableCell>
                    <TableCell align="right">{money(row.precioVenta)}</TableCell>
                    <TableCell align="right">{money(Number(row.cantidad || 0) * row.precioVenta)}</TableCell>
                    <TableCell align="center">
                      <Button size="small" color="error" startIcon={<DeleteIcon />} onClick={() => setRows((prev) => prev.filter((item) => item.id !== row.id))}>
                        Quitar
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="h6" sx={{ fontWeight: 900 }}>Total: {money(total)} · Saldo: {money(saldo)}</Typography>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={() => setOpenForm(false)} disabled={saving}>Cancelar</Button>
          <AsyncButton variant="contained" onClick={handleCrearApartado} disabled={saveDisabled} loading={saving} loadingText="Creando...">
            Crear apartado
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(pagoTarget)} onClose={saving ? undefined : () => setPagoTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Registrar pago</DialogTitle>
        <DialogContent sx={dialogContentSx}>
          <TextField label="Monto" type="number" value={pagoMonto} onChange={(event) => setPagoMonto(event.target.value)} fullWidth />
          <TextField select label="Método" value={pagoMetodo} onChange={(event) => setPagoMetodo(event.target.value)} fullWidth>
            <MenuItem value="EFECTIVO">Efectivo</MenuItem>
            <MenuItem value="TARJETA">Tarjeta</MenuItem>
            <MenuItem value="TRANSFERENCIA">Transferencia</MenuItem>
          </TextField>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={() => setPagoTarget(null)} disabled={saving}>Cancelar</Button>
          <AsyncButton variant="contained" onClick={handleRegistrarPago} disabled={saving || Number(pagoMonto || 0) <= 0} loading={saving} loadingText="Registrando...">
            Registrar pago
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(cancelTarget)} onClose={saving ? undefined : () => setCancelTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancelar apartado</DialogTitle>
        <DialogContent sx={dialogContentSx}>
          <TextField label="Motivo" value={cancelMotivo} onChange={(event) => setCancelMotivo(event.target.value)} multiline minRows={3} fullWidth />
          <TextField select label="Anticipo" value={devolverAnticipo ? 'SI' : 'NO'} onChange={(event) => setDevolverAnticipo(event.target.value === 'SI')} fullWidth>
            <MenuItem value="SI">Devolver anticipo en caja</MenuItem>
            <MenuItem value="NO">No devolver anticipo ahora</MenuItem>
          </TextField>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={() => setCancelTarget(null)} disabled={saving}>Cerrar</Button>
          <AsyncButton color="error" variant="contained" onClick={handleCancelar} disabled={saving || cancelMotivo.trim().length < 5} loading={saving} loadingText="Cancelando...">
            Cancelar apartado
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
