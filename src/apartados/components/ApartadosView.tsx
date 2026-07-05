import { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Payments as PaymentsIcon, Visibility as ViewIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';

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

interface ApartadoDetalleProducto {
  id: string;
  apartadoId: string;
  productoId: string;
  codigoProveedor: string;
  productoCodigo: string;
  descripcion: string;
  marca: string;
  cantidad: number;
  precioVentaPactado: number;
  total: number;
}

interface PagoApartado {
  id: string;
  apartadoId: string;
  fecha: string;
  monto: number;
  metodoPago: string;
}

const money = (value: number) => `$${Number(value || 0).toFixed(2)}`;

const statusChipColor = (estado: string): 'primary' | 'success' | 'default' | 'error' => {
  switch (estado) {
    case 'ABIERTO': return 'primary';
    case 'LIQUIDADO': return 'success';
    case 'CANCELADO': return 'error';
    default: return 'default';
  }
};

function diasParaVencer(fechaVencimiento: string | null | undefined): number | null {
  if (!fechaVencimiento) return null;
  const venc = new Date(fechaVencimiento);
  const hoy = new Date();
  const diff = Math.ceil((venc.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24));
  return diff;
}

function ChipVencimiento({ fechaVencimiento }: { fechaVencimiento: string | null | undefined }) {
  const dias = diasParaVencer(fechaVencimiento);
  if (dias === null) return <Typography variant="body2">-</Typography>;
  const label = dias <= 0 ? 'Vencido' : `${dias}d`;
  return (
    <Chip
      size="small"
      label={label}
      color={dias <= 0 ? 'error' : dias <= 7 ? 'warning' : 'default'}
      variant={dias <= 0 ? 'filled' : 'outlined'}
    />
  );
}

export function ApartadosView() {
  const { user } = useAuth();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [apartados, setApartados] = useState<ApartadoResumen[]>([]);
  const [loading, setLoading] = useState(false);
  const [pagoTarget, setPagoTarget] = useState<ApartadoResumen | null>(null);
  const [pagoMonto, setPagoMonto] = useState('');
  const [pagoMetodo, setPagoMetodo] = useState('EFECTIVO');
  const [cancelTarget, setCancelTarget] = useState<ApartadoResumen | null>(null);
  const [cancelMotivo, setCancelMotivo] = useState('');
  const [devolverAnticipo, setDevolverAnticipo] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [detailTarget, setDetailTarget] = useState<ApartadoResumen | null>(null);
  const [detailProductos, setDetailProductos] = useState<ApartadoDetalleProducto[]>([]);
  const [detailPagos, setDetailPagos] = useState<PagoApartado[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const filtrados = useMemo(() => {
    const s = searchQuery.toLowerCase();
    if (!s) return apartados;
    return apartados.filter(
      (a) =>
        a.clienteNombre.toLowerCase().includes(s) ||
        a.id.slice(0, 8).toLowerCase().includes(s) ||
        a.usuarioNombre.toLowerCase().includes(s),
    );
  }, [apartados, searchQuery]);
  const filteredPager = useLocalPagination(filtrados);
  const detailProductosPager = useLocalPagination(detailProductos);

  const fetchData = useCallback(async (shouldUpdate: () => boolean = () => true) => {
    if (shouldUpdate()) setLoading(true);
    try {
      const apartadosData = await invoke<ApartadoResumen[]>('get_apartados');
      if (!shouldUpdate()) return;
      setApartados(apartadosData);
    } catch (error) {
      if (shouldUpdate()) showFeedback(`Error al cargar apartados: ${error}`, 'error');
    } finally {
      if (shouldUpdate()) setLoading(false);
    }
  }, [showFeedback]);

  useEffect(() => {
    let active = true;
    fetchData(() => active);
    return () => { active = false; };
  }, [fetchData]);

  useEffect(() => {
    detailProductosPager.resetPage();
  }, [detailTarget?.id]);

  const abrirDetalle = async (apartado: ApartadoResumen) => {
    setDetailTarget(apartado);
    setDetailProductos([]);
    setDetailPagos([]);
    setLoadingDetail(true);
    try {
      const [productos, pagos] = await Promise.all([
        invoke<ApartadoDetalleProducto[]>('get_detalle_apartado', { apartadoId: apartado.id }),
        invoke<PagoApartado[]>('get_pagos_apartado', { apartadoId: apartado.id }),
      ]);
      setDetailProductos(productos);
      setDetailPagos(pagos);
    } catch (error) {
      showFeedback(`Error al cargar detalle: ${error}`, 'error');
    } finally {
      setLoadingDetail(false);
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
      if (detailTarget?.id === apartado.id) {
        setDetailTarget({ ...apartado, estado: 'LIQUIDADO' });
      }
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
      if (detailTarget?.id === cancelTarget.id) {
        setDetailTarget(null);
      }
      showFeedback('Apartado cancelado correctamente.');
    } catch (error) {
      showFeedback(`Error al cancelar apartado: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 800 }}>Apartados</Typography>
          <Typography variant="body2" color="text.secondary">Reserva mercancía, controla anticipos y liquida pedidos pendientes.</Typography>
        </Box>
        <ModuleHelpButton moduleId="apartados" />
      </Box>

      <TextField
        fullWidth
        placeholder="Buscar por cliente, folio o usuario..."
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        sx={{ mb: 2 }}
      />

      <BusinessTable
        headers={[
          { label: 'Folio' },
          { label: 'Cliente' },
          { label: 'Usuario' },
          { label: 'Anticipo', align: 'right' },
          { label: 'Saldo', align: 'right' },
          { label: 'Vence', align: 'center' },
          { label: 'Estado', align: 'center' },
          { label: 'Acciones', align: 'center' },
        ]}
      >
        <TableBody>
              {filteredPager.paginatedRows.map((apartado) => (
                <TableRow key={apartado.id} hover sx={{ cursor: 'pointer' }} onClick={() => abrirDetalle(apartado)}>
                  <TableCell>{apartado.id.slice(0, 8)}</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{apartado.clienteNombre || '-'}</TableCell>
                  <TableCell>{apartado.usuarioNombre}</TableCell>
                  <TableCell align="right">{money(apartado.anticipoTotal)}</TableCell>
                  <TableCell align="right">{money(apartado.saldoPendiente)}</TableCell>
                  <TableCell align="center"><ChipVencimiento fechaVencimiento={apartado.fechaVencimiento} /></TableCell>
                  <TableCell align="center">
                    <Chip size="small" label={apartado.estado} color={statusChipColor(apartado.estado)} />
                  </TableCell>
                  <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                    <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'center' }}>
                      <Button size="small" startIcon={<ViewIcon />} onClick={() => abrirDetalle(apartado)}>
                        Ver
                      </Button>
                      <Button size="small" startIcon={<PaymentsIcon />} disabled={apartado.estado !== 'ABIERTO'} onClick={() => { setPagoTarget(apartado); setPagoMonto(String(apartado.saldoPendiente)); }}>
                        Pago
                      </Button>
                      <Button size="small" color="error" disabled={apartado.estado !== 'ABIERTO'} onClick={() => { setCancelTarget(apartado); setCancelMotivo(''); setDevolverAnticipo(true); }}>
                        Cancelar
                      </Button>
                    </Box>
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
      </BusinessTable>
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

      <Dialog open={Boolean(detailTarget)} onClose={() => setDetailTarget(null)} maxWidth="lg" fullWidth>
        <DialogTitle>{detailTarget?.clienteNombre || 'Detalle'}</DialogTitle>
        <DialogContent>
          {loadingDetail ? (
            <Typography color="text.secondary">Cargando...</Typography>
          ) : !detailTarget ? null : (
            <>
              <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap' }}>
                <Typography variant="body2">Folio: {detailTarget.id.slice(0, 8)}</Typography>
                <Typography variant="body2">Estado: <Chip size="small" label={detailTarget.estado} color={statusChipColor(detailTarget.estado)} /></Typography>
                <Typography variant="body2">Sucursal: {detailTarget.sucursalNombre}</Typography>
                <Typography variant="body2">Usuario: {detailTarget.usuarioNombre}</Typography>
                <Typography variant="body2">Fecha: {new Date(detailTarget.fecha).toLocaleDateString()}</Typography>
                {detailTarget.fechaVencimiento && (
                  <Typography variant="body2">Vence: {new Date(detailTarget.fechaVencimiento).toLocaleDateString()} <ChipVencimiento fechaVencimiento={detailTarget.fechaVencimiento} /></Typography>
                )}
              </Box>
              <Box sx={{ display: 'flex', gap: 3, mb: 2 }}>
                <Typography variant="body1" sx={{ fontWeight: 700 }}>Total: {money(detailTarget.total)}</Typography>
                <Typography variant="body1" sx={{ fontWeight: 700, color: 'success.main' }}>Anticipos: {money(detailTarget.anticipoTotal)}</Typography>
                <Typography variant="body1" sx={{ fontWeight: 700, color: detailTarget.saldoPendiente > 0 ? 'warning.main' : 'text.primary' }}>Saldo: {money(detailTarget.saldoPendiente)}</Typography>
              </Box>

              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>Productos</Typography>
              <BusinessTable
                headers={[
                  { label: 'Código' },
                  { label: 'Producto' },
                  { label: 'Marca' },
                  { label: 'Cantidad', align: 'right' },
                  { label: 'Precio pactado', align: 'right' },
                  { label: 'Total', align: 'right' },
                ]}
                sx={{ mb: 2 }}
              >
                <TableBody>
                  {detailProductos.length === 0 ? (
                    <TableRow><TableCell colSpan={6} align="center" sx={{ py: 2, color: 'text.secondary' }}>Sin productos</TableCell></TableRow>
                  ) : (
                    detailProductosPager.paginatedRows.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{p.productoCodigo || p.codigoProveedor || p.productoId}</TableCell>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                            <AvatarProductoTruper
                              codigo={p.codigoProveedor || p.productoId}
                              descripcion={p.descripcion}
                              hoverZoom
                              sx={{ width: 34, height: 34, flexShrink: 0 }}
                            />
                            <Box sx={{ minWidth: 0 }}>
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                {p.descripcion}
                              </Typography>
                            </Box>
                          </Box>
                        </TableCell>
                        <TableCell>{p.marca || '-'}</TableCell>
                        <TableCell align="right">{p.cantidad}</TableCell>
                        <TableCell align="right">{money(p.precioVentaPactado)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600 }}>{money(p.total)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </BusinessTable>
              <TablePager
                page={detailProductosPager.page}
                pageSize={detailProductosPager.pageSize}
                totalPages={detailProductosPager.totalPages}
                totalRows={detailProductosPager.totalRows}
                fromRow={detailProductosPager.fromRow}
                toRow={detailProductosPager.toRow}
                canPreviousPage={detailProductosPager.canPreviousPage}
                canNextPage={detailProductosPager.canNextPage}
                onPreviousPage={detailProductosPager.previousPage}
                onNextPage={detailProductosPager.nextPage}
                onPageSizeChange={detailProductosPager.setPageSize}
                rowLabel="productos"
              />

              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>Pagos</Typography>
              <BusinessTable
                headers={[
                  { label: 'Fecha' },
                  { label: 'Monto', align: 'right' },
                  { label: 'Método', align: 'center' },
                ]}
              >
                <TableBody>
                  {detailPagos.length === 0 ? (
                    <TableRow><TableCell colSpan={3} align="center" sx={{ py: 2, color: 'text.secondary' }}>Sin pagos registrados</TableCell></TableRow>
                  ) : (
                    detailPagos.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{new Date(p.fecha).toLocaleDateString()}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600 }}>{money(p.monto)}</TableCell>
                        <TableCell align="center">{p.metodoPago}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </BusinessTable>
            </>
          )}
        </DialogContent>
        <DialogActions>
          {detailTarget?.estado === 'ABIERTO' && detailTarget.saldoPendiente > 0 && (
            <Button onClick={() => { const t = detailTarget; setDetailTarget(null); setPagoTarget(t); setPagoMonto(String(t.saldoPendiente)); }} startIcon={<PaymentsIcon />}>
              Registrar pago
            </Button>
          )}
          {detailTarget?.estado === 'ABIERTO' && detailTarget.saldoPendiente <= 0 && (
            <AsyncButton onClick={() => { if (detailTarget) handleLiquidar(detailTarget); }} loading={false}>
              Liquidar
            </AsyncButton>
          )}
          <Button onClick={() => setDetailTarget(null)} color="inherit">Cerrar</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(pagoTarget)} onClose={saving ? undefined : () => setPagoTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Registrar pago</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            <TextField label="Monto" type="number" value={pagoMonto} onChange={(event) => setPagoMonto(event.target.value)} fullWidth />
            <TextField select label="Método" value={pagoMetodo} onChange={(event) => setPagoMetodo(event.target.value)} fullWidth>
              <MenuItem value="EFECTIVO">Efectivo</MenuItem>
              <MenuItem value="TARJETA">Tarjeta</MenuItem>
              <MenuItem value="TRANSFERENCIA">Transferencia</MenuItem>
            </TextField>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPagoTarget(null)} disabled={saving} color="inherit">Cancelar</Button>
          <AsyncButton variant="contained" onClick={handleRegistrarPago} disabled={saving || Number(pagoMonto || 0) <= 0} loading={saving} loadingText="Registrando...">
            Registrar pago
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(cancelTarget)} onClose={saving ? undefined : () => setCancelTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancelar apartado</DialogTitle>
        <DialogContent>
          <TextField label="Motivo" value={cancelMotivo} onChange={(event) => setCancelMotivo(event.target.value)} multiline minRows={3} fullWidth sx={{ mb: 2 }} />
          <TextField select label="Anticipo" value={devolverAnticipo ? 'SI' : 'NO'} onChange={(event) => setDevolverAnticipo(event.target.value === 'SI')} fullWidth>
            <MenuItem value="SI">Devolver anticipo en caja</MenuItem>
            <MenuItem value="NO">No devolver anticipo ahora</MenuItem>
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelTarget(null)} disabled={saving} color="inherit">Cancelar</Button>
          <AsyncButton color="error" variant="contained" onClick={handleCancelar} disabled={saving || cancelMotivo.trim().length < 5} loading={saving} loadingText="Cancelando...">
            Cancelar apartado
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
