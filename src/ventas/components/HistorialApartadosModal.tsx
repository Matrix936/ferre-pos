import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TableBody,
  TableCell,
  TableRow,
  Typography,
} from '@mui/material';
import {
  BookmarkBorder as BookmarkBorderIcon,
  Visibility as ViewIcon,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { SearchInput } from '../../shared/components/SearchInput';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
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

interface HistorialApartadosModalProps {
  open: boolean;
  onClose: () => void;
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

export function HistorialApartadosModal({ open, onClose }: HistorialApartadosModalProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { showFeedback } = useFeedback();
  const [apartados, setApartados] = useState<ApartadoResumen[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [detailTarget, setDetailTarget] = useState<ApartadoResumen | null>(null);
  const [detailProductos, setDetailProductos] = useState<ApartadoDetalleProducto[]>([]);
  const [detailPagos, setDetailPagos] = useState<PagoApartado[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const activeRef = useRef(true);
  const canOpenGestion = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  const isSuperAdmin = user?.role === 'SUPERADMIN';

  const filtrados = useMemo(() => {
    const s = searchQuery.trim().toLowerCase();
    if (!s) return apartados;
    return apartados.filter((apartado) =>
      (apartado.clienteNombre || 'Mostrador').toLowerCase().includes(s)
      || apartado.id.slice(0, 8).toLowerCase().includes(s)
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
              placeholder="Cliente, folio, usuario o sucursal..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              sx={{ flex: '1 1 320px', minWidth: { xs: '100%', md: 320 } }}
            />
            <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto' }}>
              {loading ? 'Cargando apartados...' : `Total: ${filtrados.length} apartado(s)`}
            </Typography>
          </Box>

          <BusinessTable
            headers={[
              { label: 'Folio' },
              { label: 'Cliente' },
              ...(isSuperAdmin ? [{ label: 'Sucursal' }] : []),
              { label: 'Usuario' },
              { label: 'Anticipo', align: 'right' },
              { label: 'Saldo', align: 'right' },
              { label: 'Vence', align: 'center' },
              { label: 'Estado', align: 'center' },
              { label: 'Detalle', align: 'center' },
            ]}
          >
            <TableBody>
              {pager.paginatedRows.map((apartado) => (
                <TableRow key={apartado.id} hover>
                  <TableCell>{apartado.id.slice(0, 8).toUpperCase()}</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{apartado.clienteNombre || 'Mostrador'}</TableCell>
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
                    <Button size="small" startIcon={<ViewIcon />} onClick={() => abrirDetalle(apartado)}>
                      Ver
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && pager.paginatedRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isSuperAdmin ? 9 : 8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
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
          {canOpenGestion && (
            <Button
              startIcon={<BookmarkBorderIcon />}
              onClick={() => {
                onClose();
                navigate('/apartados');
              }}
            >
              Ir a gestión de apartados
            </Button>
          )}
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
                <Typography variant="body2">Folio: {detailTarget.id.slice(0, 8).toUpperCase()}</Typography>
                <Typography variant="body2">Sucursal: {detailTarget.sucursalNombre}</Typography>
                <Typography variant="body2">Usuario: {detailTarget.usuarioNombre}</Typography>
                <Typography variant="body2">Fecha: {new Date(detailTarget.fecha).toLocaleDateString()}</Typography>
                {detailTarget.fechaVencimiento && (
                  <Typography variant="body2">
                    Vence: {new Date(detailTarget.fechaVencimiento).toLocaleDateString()}
                  </Typography>
                )}
                <Chip size="small" label={detailTarget.estado} color={statusChipColor(detailTarget.estado)} />
              </Box>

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
                      <TableCell colSpan={6} align="center" sx={{ py: 2, color: 'text.secondary' }}>
                        Sin productos
                      </TableCell>
                    </TableRow>
                  ) : (
                    detailProductosPager.paginatedRows.map((producto) => (
                      <TableRow key={producto.id}>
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
                headers={[
                  { label: 'Fecha' },
                  { label: 'Monto', align: 'right' },
                  { label: 'Método', align: 'center' },
                ]}
              >
                <TableBody>
                  {detailPagos.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={3} align="center" sx={{ py: 2, color: 'text.secondary' }}>
                        Sin pagos registrados
                      </TableCell>
                    </TableRow>
                  ) : (
                    detailPagos.map((pago) => (
                      <TableRow key={pago.id}>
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
          <Button onClick={() => setDetailTarget(null)}>Cerrar</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
