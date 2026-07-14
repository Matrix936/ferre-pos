import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  Payments as PaymentsIcon,
  Visibility as ViewIcon,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { SearchInput } from '../../shared/components/SearchInput';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { buildEscposLogoRaster } from '../utils/escposLogo';
import { formatMoney, parseMoneyInput } from '../../utils/money';

interface ApartadoResumen {
  id: string;
  folio: string;
  clienteId?: string | null;
  clienteNombre: string;
  nombreReferencia: string;
  telefonoReferencia: string;
  observaciones: string;
  tipoPrecio: string;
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

interface HistorialApartadosModalProps {
  open: boolean;
  onClose: () => void;
  onVentaChange?: () => void;
}

interface EmpresaConfigFiscal {
  rfc: string;
  razonSocial: string;
  regimenFiscal: string;
}

interface PerifericosConfig {
  impresoraTickets: string;
  ticketPaperWidth: number;
  ticketDensity: number;
  ticketLogoWidthDots: number;
  mostrarSubtotalIva: boolean;
}

const money = (value: number) => formatMoney(value);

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

export function HistorialApartadosModal({ open, onClose, onVentaChange }: HistorialApartadosModalProps) {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { logo } = useConfig();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const [apartados, setApartados] = useState<ApartadoResumen[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pagoTarget, setPagoTarget] = useState<ApartadoResumen | null>(null);
  const [pagoMonto, setPagoMonto] = useState('');
  const [pagoMetodo, setPagoMetodo] = useState('EFECTIVO');
  const [cancelTarget, setCancelTarget] = useState<ApartadoResumen | null>(null);
  const [cancelMotivo, setCancelMotivo] = useState('');
  const [devolverAnticipo, setDevolverAnticipo] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detailTarget, setDetailTarget] = useState<ApartadoResumen | null>(null);
  const [detailProductos, setDetailProductos] = useState<ApartadoDetalleProducto[]>([]);
  const [detailPagos, setDetailPagos] = useState<PagoApartado[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const activeRef = useRef(true);
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const canCancelOrLiquidate = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';

  const imprimirComprobanteApartado = useCallback(
    async (
      apartado: ApartadoResumen,
      productos: ApartadoDetalleProducto[],
      metodoPago: string,
      mensaje: string,
    ) => {
      const [config, empresaConfig] = await Promise.all([
        invoke<PerifericosConfig>('get_perifericos_config'),
        invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
      ]);
      const printerName = config.impresoraTickets?.trim();
      if (!printerName) {
        throw new Error('No hay impresora de tickets configurada.');
      }
      const sucursal = sucursales.find((item) => item.id === apartado.sucursalId);
      const paperWidth = config.ticketPaperWidth || 42;
      const logoBytes = await buildEscposLogoRaster(
        logo,
        paperWidth,
        config.ticketLogoWidthDots || 384,
      ).catch(() => undefined);

      await invoke('imprimir_ticket_y_abrir_caja', {
        printerName,
        paperWidth,
        ticketDensity: config.ticketDensity ?? 2,
        abrirCajon: false,
        ticket: {
          tituloDocumento: 'APARTADO',
          folio: apartado.folio || apartado.id.slice(0, 8).toUpperCase(),
          fecha: new Date().toLocaleString(),
          cajero: user?.nombre ?? '',
          sucursal: sucursal?.nombre ?? apartado.sucursalNombre,
          direccion: sucursal?.direccion,
          logoBytes,
          empresaNombre: empresaConfig?.razonSocial,
          rfc: empresaConfig?.rfc,
          regimenFiscal: empresaConfig?.regimenFiscal,
          codigoPostal: sucursal?.codigoPostal,
          telefono: sucursal?.telefono,
          metodoPago,
          estado: apartado.estado,
          productos: productos.map((item) => ({
            descripcion: item.descripcion,
            marca: item.marca,
            cantidad: item.cantidad,
            precioUnitario: item.precioVentaPactado,
            importe: item.total,
          })),
          subtotal: apartado.total,
          descuento: 0,
          total: apartado.total,
          anticipo: apartado.anticipoTotal,
          saldoPendiente: apartado.saldoPendiente,
          fechaVencimiento: apartado.fechaVencimiento || undefined,
          mensaje,
          mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
        },
      });

      return printerName;
    },
    [logo, sucursales, user?.nombre],
  );

  const filtrados = useMemo(() => {
    const s = searchQuery.trim().toLowerCase();
    if (!s) return apartados;
    return apartados.filter((apartado) =>
      (apartado.clienteNombre || 'Mostrador').toLowerCase().includes(s)
      || (apartado.nombreReferencia || '').toLowerCase().includes(s)
      || (apartado.telefonoReferencia || '').toLowerCase().includes(s)
      || (apartado.folio || apartado.id.slice(0, 8).toUpperCase()).toLowerCase().includes(s)
      || apartado.usuarioNombre.toLowerCase().includes(s)
      || apartado.sucursalNombre.toLowerCase().includes(s),
    );
  }, [apartados, searchQuery]);

  const pager = useLocalPagination(filtrados);
  const detailProductosPager = useLocalPagination(detailProductos);

  const fetchApartados = useCallback(async () => {
    setLoading(true);
    try {
      const data = await invoke<ApartadoResumen[]>('get_apartados');
      if (!activeRef.current) return;
      setApartados(data);
    } catch (error) {
      if (activeRef.current) {
        showFeedback(`Error al cargar apartados: ${error}`, 'error');
      }
    } finally {
      if (activeRef.current) {
        setLoading(false);
      }
    }
  }, [showFeedback]);

  useEffect(() => {
    activeRef.current = true;
    if (open) {
      fetchApartados();
    }
    return () => {
      activeRef.current = false;
    };
  }, [fetchApartados, open]);

  useEffect(() => {
    pager.resetPage();
  }, [searchQuery]);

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
      showFeedback(`Error al cargar detalle del apartado: ${error}`, 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleRegistrarPago = async () => {
    if (!user || !pagoTarget) return;
    setSaving(true);
    try {
      const montoPago = parseMoneyInput(pagoMonto);
      await invoke('registrar_pago_apartado', {
        pago: {
          id: crypto.randomUUID(),
          apartadoId: pagoTarget.id,
          usuarioId: user.id,
          fecha: new Date().toISOString(),
          monto: montoPago,
          metodoPago: pagoMetodo,
        },
      });
      const apartadoActualizado: ApartadoResumen = {
        ...pagoTarget,
        anticipoTotal: pagoTarget.anticipoTotal + montoPago,
        saldoPendiente: Math.max(0, pagoTarget.saldoPendiente - montoPago),
        estado: pagoTarget.saldoPendiente - montoPago <= 0 ? 'LIQUIDADO' : 'ABIERTO',
      };
      const productosParaTicket =
        detailTarget?.id === pagoTarget.id && detailProductos.length > 0
          ? detailProductos
          : await invoke<ApartadoDetalleProducto[]>('get_detalle_apartado', { apartadoId: pagoTarget.id });
      setPagoTarget(null);
      setPagoMonto('');
      await fetchApartados();
      onVentaChange?.();
      if (detailTarget?.id === pagoTarget.id) {
        setDetailProductos([]);
        setDetailPagos([]);
        setLoadingDetail(true);
        try {
          const [productos, pagos] = await Promise.all([
            invoke<ApartadoDetalleProducto[]>('get_detalle_apartado', { apartadoId: pagoTarget.id }),
            invoke<PagoApartado[]>('get_pagos_apartado', { apartadoId: pagoTarget.id }),
          ]);
          setDetailProductos(productos);
          setDetailPagos(pagos);
        } finally {
          setLoadingDetail(false);
        }
      }
      try {
        const printerName = await imprimirComprobanteApartado(
          apartadoActualizado,
          productosParaTicket,
          pagoMetodo,
          'Gracias por su pago',
        );
        showFeedback(`Pago registrado correctamente. Ticket enviado a ${printerName}.`);
      } catch (printError) {
        showFeedback(`Pago registrado, pero no se pudo imprimir: ${String(printError)}`, 'warning');
      }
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
      fetchApartados();
      onVentaChange?.();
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
      fetchApartados();
      onVentaChange?.();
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
    <>
      <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
        <DialogTitle>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Historial de apartados
            </Typography>
            <ModuleHelpButton moduleId="historial_apartados" />
          </Box>
        </DialogTitle>
        <DialogContent dividers>
          <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
            <SearchInput
              label="Buscar apartado"
              placeholder="Cliente, referencia, teléfono, folio, usuario o sucursal..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              sx={{ flex: '1 1 320px', minWidth: { xs: '100%', md: 320 } }}
            />
            <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto' }}>
              {loading ? 'Cargando apartados...' : `Total: ${filtrados.length} apartado(s)`}
            </Typography>
          </Box>

          <BusinessTable
            showRowNumber
            rowNumberPage={pager.page}
            rowNumberPageSize={pager.pageSize}
            headers={[
              { label: 'Folio' },
              { label: 'Cliente' },
              ...(isSuperAdmin ? [{ label: 'Sucursal' }] : []),
              { label: 'Usuario' },
              { label: 'Anticipo', align: 'right' },
              { label: 'Saldo', align: 'right' },
              { label: 'Vence', align: 'center' },
              { label: 'Estado', align: 'center' },
              { label: 'Acciones', align: 'center' },
            ]}
          >
            <TableBody>
              {pager.paginatedRows.map((apartado, index) => (
                <TableRow key={apartado.id} hover>
                  <RowNumberCell index={index} />
                  <TableCell>{apartado.folio || apartado.id.slice(0, 8).toUpperCase()}</TableCell>
                  <TableCell>{apartado.clienteNombre || 'Mostrador'}{apartado.nombreReferencia ? ` — ${apartado.nombreReferencia}` : ''}</TableCell>
                  {isSuperAdmin && <TableCell>{apartado.sucursalNombre}</TableCell>}
                  <TableCell>{apartado.usuarioNombre}</TableCell>
                  <TableCell align="right">{money(apartado.anticipoTotal)}</TableCell>
                  <TableCell align="right">{money(apartado.saldoPendiente)}</TableCell>
                  <TableCell align="center">
                    <ChipVencimiento fechaVencimiento={apartado.fechaVencimiento} />
                  </TableCell>
                  <TableCell align="center">
                    <Chip size="small" label={apartado.estado} color={statusChipColor(apartado.estado)} />
                  </TableCell>
                  <TableCell align="center">
                    <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'center' }}>
                      <Button size="small" startIcon={<ViewIcon />} onClick={() => abrirDetalle(apartado)}>
                        Ver
                      </Button>
                      <Button
                        size="small"
                        startIcon={<PaymentsIcon />}
                        disabled={apartado.estado !== 'ABIERTO'}
                        onClick={() => { setPagoTarget(apartado); setPagoMonto(''); }}
                      >
                        Pago
                      </Button>
                      {canCancelOrLiquidate && (
                        <Button
                          size="small"
                          color="error"
                          disabled={apartado.estado !== 'ABIERTO'}
                          onClick={() => { setCancelTarget(apartado); setCancelMotivo(''); setDevolverAnticipo(true); }}
                        >
                          Cancelar
                        </Button>
                      )}
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && pager.paginatedRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isSuperAdmin ? 10 : 9} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    No hay apartados que coincidan con la búsqueda.
                  </TableCell>
                </TableRow>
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
            rowLabel="apartados"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cerrar</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(detailTarget)} onClose={() => setDetailTarget(null)} maxWidth="lg" fullWidth>
        <DialogTitle>{detailTarget?.clienteNombre || 'Detalle de apartado'}</DialogTitle>
        <DialogContent dividers>
          {loadingDetail ? (
            <Typography color="text.secondary">Cargando detalle...</Typography>
          ) : !detailTarget ? null : (
            <>
              <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap' }}>
                <Typography variant="body2">Folio: {detailTarget.folio || detailTarget.id.slice(0, 8).toUpperCase()}</Typography>
                <Typography variant="body2">Sucursal: {detailTarget.sucursalNombre}</Typography>
                <Typography variant="body2">Usuario: {detailTarget.usuarioNombre}</Typography>
                <Typography variant="body2">Fecha: {new Date(detailTarget.fecha).toLocaleDateString()}</Typography>
                <Typography variant="body2">Lista: {detailTarget.tipoPrecio}</Typography>
                {detailTarget.fechaVencimiento && (
                  <Typography variant="body2">
                    Vence: {new Date(detailTarget.fechaVencimiento).toLocaleDateString()}
                  </Typography>
                )}
                <Chip size="small" label={detailTarget.estado} color={statusChipColor(detailTarget.estado)} />
              </Box>

              {(detailTarget.nombreReferencia || detailTarget.telefonoReferencia || detailTarget.observaciones) && (
                <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap' }}>
                  {detailTarget.nombreReferencia && (
                    <Typography variant="body2">Referencia: {detailTarget.nombreReferencia}</Typography>
                  )}
                  {detailTarget.telefonoReferencia && (
                    <Typography variant="body2">Teléfono: {detailTarget.telefonoReferencia}</Typography>
                  )}
                  {detailTarget.observaciones && (
                    <Typography variant="body2">Observaciones: {detailTarget.observaciones}</Typography>
                  )}
                </Box>
              )}

              <Box sx={{ display: 'flex', gap: 3, mb: 2, flexWrap: 'wrap' }}>
                <Typography variant="body1" sx={{ fontWeight: 700 }}>
                  Total: {money(detailTarget.total)}
                </Typography>
                <Typography variant="body1" sx={{ fontWeight: 700, color: 'success.main' }}>
                  Anticipo: {money(detailTarget.anticipoTotal)}
                </Typography>
                <Typography
                  variant="body1"
                  sx={{ fontWeight: 700, color: detailTarget.saldoPendiente > 0 ? 'warning.main' : 'text.primary' }}
                >
                  Saldo: {money(detailTarget.saldoPendiente)}
                </Typography>
              </Box>

              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                Productos
              </Typography>
              <BusinessTable
                showRowNumber
                rowNumberPage={detailProductosPager.page}
                rowNumberPageSize={detailProductosPager.pageSize}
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
                    <TableRow>
                      <TableCell colSpan={7} align="center" sx={{ py: 2, color: 'text.secondary' }}>
                        Sin productos
                      </TableCell>
                    </TableRow>
                  ) : (
                    detailProductosPager.paginatedRows.map((producto, index) => (
                      <TableRow key={producto.id}>
                        <RowNumberCell index={index} />
                        <TableCell>{producto.productoCodigo || producto.codigoProveedor || producto.productoId}</TableCell>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                            <AvatarProductoTruper
                              codigo={producto.codigoProveedor || producto.productoId}
                              descripcion={producto.descripcion}
                              hoverZoom
                              sx={{ width: 34, height: 34, flexShrink: 0 }}
                            />
                            <Box sx={{ minWidth: 0 }}>
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                {producto.descripcion}
                              </Typography>
                            </Box>
                          </Box>
                        </TableCell>
                        <TableCell>{producto.marca || '-'}</TableCell>
                        <TableCell align="right">{producto.cantidad}</TableCell>
                        <TableCell align="right">{money(producto.precioVentaPactado)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600 }}>
                          {money(producto.total)}
                        </TableCell>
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

              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                Pagos
              </Typography>
              <BusinessTable
                showRowNumber
                headers={[
                  { label: 'Fecha' },
                  { label: 'Monto', align: 'right' },
                  { label: 'Método', align: 'center' },
                ]}
              >
                <TableBody>
                  {detailPagos.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} align="center" sx={{ py: 2, color: 'text.secondary' }}>
                        Sin pagos registrados
                      </TableCell>
                    </TableRow>
                  ) : (
                    detailPagos.map((pago, index) => (
                      <TableRow key={pago.id}>
                        <RowNumberCell index={index} />
                        <TableCell>{new Date(pago.fecha).toLocaleDateString()}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600 }}>
                          {money(pago.monto)}
                        </TableCell>
                        <TableCell align="center">{pago.metodoPago}</TableCell>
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
            <Button
              onClick={() => { const t = detailTarget; setDetailTarget(null); setPagoTarget(t); setPagoMonto(''); }}
              startIcon={<PaymentsIcon />}
            >
              Registrar pago
            </Button>
          )}
          {detailTarget?.estado === 'ABIERTO' && detailTarget.saldoPendiente <= 0 && canCancelOrLiquidate && (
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
          {pagoTarget && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 1 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Total apartado</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{money(pagoTarget.total)}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Pagado hasta ahora</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, color: 'success.main' }}>{money(pagoTarget.anticipoTotal)}</Typography>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="body2" color="text.secondary">Saldo pendiente</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, color: 'warning.main' }}>{money(pagoTarget.saldoPendiente)}</Typography>
              </Box>
              <Box sx={{ borderTop: 1, borderColor: 'divider', my: 0.5 }} />
              <TextField label="Monto a pagar" type="number" value={pagoMonto} onChange={(event) => setPagoMonto(event.target.value)} fullWidth />
              <TextField select label="Método" value={pagoMetodo} onChange={(event) => setPagoMetodo(event.target.value)} fullWidth>
                <MenuItem value="EFECTIVO">Efectivo</MenuItem>
                <MenuItem value="TARJETA">Tarjeta</MenuItem>
                <MenuItem value="TRANSFERENCIA">Transferencia</MenuItem>
              </TextField>
              {(() => {
                const monto = Number(pagoMonto || 0);
                if (monto <= 0) return null;
                const nuevoSaldo = Math.max(0, pagoTarget.saldoPendiente - monto);
                const liquida = nuevoSaldo <= 0;
                return (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1.5, bgcolor: 'grey.100', border: 1, borderColor: 'divider', borderRadius: 1, mt: 1 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      Nuevo saldo: {money(nuevoSaldo)}
                    </Typography>
                    {liquida && <Chip label="LIQUIDADO" size="small" color="success" sx={{ fontWeight: 700 }} />}
                  </Box>
                );
              })()}
            </Box>
          )}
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
    </>
  );
}
