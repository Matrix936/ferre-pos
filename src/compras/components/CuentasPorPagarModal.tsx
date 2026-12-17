import { useState, useEffect, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Chip,
  MenuItem,
  Paper,
  TextField,
  Typography,
  IconButton,
  TableBody,
  TableCell,
  TableRow,
} from '@mui/material';
import { ReceiptLongOutlined, VisibilityOutlined } from '@mui/icons-material';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { etiquetaCondicionPago } from '../../shared/utils/etiquetas';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { formatMoney } from '../../utils/money';
import { PagoCompraModal } from './PagoCompraModal';
import { TableActions } from '../../shared/components/TableActions';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';

interface CuentasPorPagarModalProps {
  open: boolean;
  onClose: () => void;
  sucursalId: string;
}

interface CompraPendiente {
  id: string;
  proveedorNombre: string;
  fecha: string;
  condicionPago: string;
  estadoPago: string;
  fechaVencimiento: string | null;
  total: number;
  totalPagado: number;
  saldoPendiente: number;
  diasVencido: number;
  origen: string;
  referenciaOrigen?: string | null;
}

interface CompraDetalleRow {
  id: string;
  compraId: string;
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  marca: string;
  unidad: string;
  cantidad: number;
  precioCostoPactado: number;
  subtotal: number;
}

const fmtDate = (str: string | null) =>
  str ? new Date(str).toLocaleDateString('es-MX') : '-';

const fmtMoney = (v: number) => formatMoney(v);

export function CuentasPorPagarModal({ open, onClose, sucursalId }: CuentasPorPagarModalProps) {
  const navigate = useNavigate();
  const [compras, setCompras] = useState<CompraPendiente[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState('TODAS');
  const [pagoModal, setPagoModal] = useState<CompraPendiente | null>(null);
  const [detalleCompra, setDetalleCompra] = useState<CompraPendiente | null>(null);
  const [detalleRows, setDetalleRows] = useState<CompraDetalleRow[]>([]);
  const [detalleSearch, setDetalleSearch] = useState('');
  const [loadingDetalle, setLoadingDetalle] = useState(false);
  const { showFeedback } = useFeedback();

  const filteredCompras = compras.filter((c) => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || (
      c.proveedorNombre.toLowerCase().includes(q) ||
      c.condicionPago.toLowerCase().includes(q) ||
      c.fecha.includes(q) ||
      c.id.toLowerCase().includes(q) ||
      c.origen.toLowerCase().includes(q) ||
      (c.referenciaOrigen ?? '').toLowerCase().includes(q)
    );
    const matchesEstado =
      estadoFiltro === 'TODAS' ||
      (estadoFiltro === 'VENCIDAS' && c.diasVencido > 0) ||
      (estadoFiltro === 'POR_VENCER' && c.saldoPendiente > 0 && c.diasVencido <= 0 && !!c.fechaVencimiento) ||
      (estadoFiltro === 'PENDIENTES' && c.saldoPendiente > 0) ||
      (estadoFiltro === 'LIQUIDADAS' && c.saldoPendiente <= 0) ||
      (estadoFiltro === 'CONTADO' && c.condicionPago === 'CONTADO') ||
      (estadoFiltro === 'CREDITO' && c.condicionPago !== 'CONTADO');
    return matchesSearch && matchesEstado;
  });

  const fetchCompras = () => {
    if (!sucursalId) return;
    setLoading(true);
    invoke<CompraPendiente[]>('listar_compras_pendientes', { sucursalId })
      .then((data) => setCompras(data))
      .catch((error) => showFeedback(`Error al cargar cuentas: ${error}`, 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (open && sucursalId) {
      fetchCompras();
    }
  }, [open, sucursalId]);

  const handlePagoRegistrado = () => {
    setPagoModal(null);
    fetchCompras();
    showFeedback('Pago registrado correctamente.');
  };

  const totalPendiente = compras.reduce((acc, c) => acc + c.saldoPendiente, 0);
  const totalVencido = compras
    .filter((compra) => compra.diasVencido > 0)
    .reduce((acc, compra) => acc + compra.saldoPendiente, 0);
  const comprasVencidas = compras.filter((compra) => compra.diasVencido > 0).length;
  const comprasCredito = compras.filter((compra) => compra.condicionPago !== 'CONTADO').length;
  const comprasPendientes = compras.filter((compra) => compra.saldoPendiente > 0).length;

  const filteredDetalleRows = useMemo(() => {
    const q = detalleSearch.trim().toLowerCase();
    if (!q) return detalleRows;
    return detalleRows.filter((row) =>
      row.codigoProveedor.toLowerCase().includes(q) ||
      row.descripcion.toLowerCase().includes(q) ||
      row.marca.toLowerCase().includes(q) ||
      row.unidad.toLowerCase().includes(q),
    );
  }, [detalleRows, detalleSearch]);

  const pager = useLocalPagination(filteredCompras);
  const detallePager = useLocalPagination(filteredDetalleRows);

  const estadoChip = (compra: CompraPendiente) => {
    if (compra.saldoPendiente <= 0 || compra.estadoPago === 'PAGADO') {
      return <Chip size="small" color="success" variant="outlined" label="Liquidada" />;
    }
    if (compra.diasVencido > 0) return <Chip size="small" color="error" variant="outlined" label={`Vencida ${compra.diasVencido}d`} />;
    if (compra.totalPagado > 0) return <Chip size="small" color="info" variant="outlined" label="Parcial" />;
    if (compra.condicionPago === 'CONTADO') return <Chip size="small" variant="outlined" label="Contado" />;
    return <Chip size="small" color="warning" variant="outlined" label="Por vencer" />;
  };

  const handleAbrirReabasto = (referenciaOrigen: string | null | undefined) => {
    const referencia = referenciaOrigen?.trim();
    if (!referencia) return;
    onClose();
    navigate(`/compras?ordenId=${encodeURIComponent(referencia)}`);
  };

  const handleOpenDetalle = async (compra: CompraPendiente) => {
    setDetalleCompra(compra);
    setDetalleRows([]);
    setDetalleSearch('');
    setLoadingDetalle(true);
    try {
      const rows = await invoke<CompraDetalleRow[]>('get_detalle_compra', { compraId: compra.id });
      setDetalleRows(rows);
    } catch (error) {
      setDetalleCompra(null);
      showFeedback(`No se pudo cargar el detalle: ${error}`, 'error');
    } finally {
      setLoadingDetalle(false);
    }
  };

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
        <DialogTitle>Cuentas</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(4, 1fr)' }, mb: 2 }}>
            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary">Compras con saldo</Typography>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>{comprasPendientes}</Typography>
            </Paper>
            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary">Total pendiente</Typography>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>{fmtMoney(totalPendiente)}</Typography>
            </Paper>
            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary">Monto vencido</Typography>
              <Typography variant="h6" sx={{ fontWeight: 800, color: totalVencido > 0 ? 'error.main' : 'text.primary' }}>{fmtMoney(totalVencido)}</Typography>
            </Paper>
            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary">Crédito / vencidas</Typography>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>{comprasCredito} / {comprasVencidas}</Typography>
            </Paper>
          </Box>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' }, mb: 2 }}>
            <TextField
              fullWidth
              label="Buscar por proveedor, folio u origen"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <TextField
              select
              fullWidth
              label="Estado"
              value={estadoFiltro}
              onChange={(e) => setEstadoFiltro(e.target.value)}
            >
              <MenuItem value="TODAS">Todas</MenuItem>
              <MenuItem value="PENDIENTES">Con saldo</MenuItem>
              <MenuItem value="VENCIDAS">Vencidas</MenuItem>
              <MenuItem value="POR_VENCER">Por vencer</MenuItem>
              <MenuItem value="LIQUIDADAS">Liquidadas</MenuItem>
              <MenuItem value="CREDITO">Crédito</MenuItem>
              <MenuItem value="CONTADO">Contado</MenuItem>
            </TextField>
          </Box>
          <BusinessTable
            headers={[
              { label: 'Proveedor', align: 'left' },
              { label: 'Origen', align: 'center' },
              { label: 'Fecha compra', align: 'center' },
              { label: 'Condición', align: 'center' },
              { label: 'Estado', align: 'center' },
              { label: 'Vence', align: 'center' },
              { label: 'Total', align: 'right' },
              { label: 'Pagado', align: 'right' },
              { label: 'Pendiente', align: 'right' },
              { label: 'Días vencido', align: 'center' },
              { label: 'Acción', align: 'center' },
            ]}
            showRowNumber
            rowNumberPage={pager.page}
            rowNumberPageSize={pager.pageSize}
          >
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={12} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    Cargando...
                  </TableCell>
                </TableRow>
              ) : filteredCompras.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={12} align="center">
                    <EmptyState icon={<ReceiptLongOutlined />} title={search ? 'No se encontraron resultados.' : 'No hay movimientos de compras para esta sucursal.'} />
                  </TableCell>
                </TableRow>
              ) : (
                pager.paginatedRows.map((compra, index) => (
                  <TableRow key={compra.id} hover>
                    <RowNumberCell index={index} />
                    <TableCell align="left">{compra.proveedorNombre}</TableCell>
                    <TableCell align="center">
                      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5 }}>
                        <Chip
                          size="small"
                          variant="outlined"
                          color={compra.origen === 'REABASTO' ? 'info' : 'default'}
                          label={compra.origen === 'REABASTO' ? 'Reabasto' : 'Directa'}
                        />
                        {compra.referenciaOrigen ? (
                          <Button
                            size="small"
                            variant="text"
                            onClick={() => handleAbrirReabasto(compra.referenciaOrigen)}
                            sx={{
                              minWidth: 0,
                              px: 0.5,
                              py: 0,
                              fontSize: '0.72rem',
                              lineHeight: 1.2,
                              textTransform: 'none',
                            }}
                          >
                            {compra.referenciaOrigen}
                          </Button>
                        ) : null}
                      </Box>
                    </TableCell>
                    <TableCell align="center">{fmtDate(compra.fecha)}</TableCell>
                    <TableCell align="center">{etiquetaCondicionPago(compra.condicionPago)}</TableCell>
                    <TableCell align="center">{estadoChip(compra)}</TableCell>
                    <TableCell align="center">{fmtDate(compra.fechaVencimiento)}</TableCell>
                    <TableCell align="right">{fmtMoney(compra.total)}</TableCell>
                    <TableCell align="right">{fmtMoney(compra.totalPagado)}</TableCell>
                    <TableCell align="right">
                      <Typography color={compra.saldoPendiente > 0 ? 'error' : undefined}>
                        {fmtMoney(compra.saldoPendiente)}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Typography color={compra.diasVencido > 0 ? 'error' : undefined}>
                        {compra.diasVencido}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <IconButton size="small" onClick={() => handleOpenDetalle(compra)} aria-label="Ver detalle de compra">
                          <VisibilityOutlined fontSize="small" />
                        </IconButton>
                        {compra.saldoPendiente > 0 ? (
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => setPagoModal(compra)}
                          >
                            Pagar
                          </Button>
                        ) : (
                          <Chip
                            size="small"
                            variant="outlined"
                            color="success"
                            label="Sin saldo"
                          />
                        )}
                      </Box>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </BusinessTable>
          {filteredCompras.length > 0 && (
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
              rowLabel="cuentas"
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cerrar</Button>
        </DialogActions>
      </Dialog>
      {pagoModal && (
        <PagoCompraModal
          open={!!pagoModal}
          onClose={() => setPagoModal(null)}
          onPagoRegistrado={handlePagoRegistrado}
          compraId={pagoModal.id}
          sucursalId={sucursalId}
          proveedorNombre={pagoModal.proveedorNombre}
          total={pagoModal.total}
          totalPagado={pagoModal.totalPagado}
          saldoPendiente={pagoModal.saldoPendiente}
        />
      )}
      <Dialog open={!!detalleCompra} onClose={() => setDetalleCompra(null)} maxWidth="lg" fullWidth>
        <DialogTitle>Detalle de compra</DialogTitle>
        <DialogContent>
          {detalleCompra && (
            <Box sx={{ display: 'grid', gap: 2 }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: { xs: 'flex-start', md: 'center' },
                  flexWrap: 'wrap',
                  gap: 2,
                  mb: 1,
                }}
              >
                <Box>
                  <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                    {detalleCompra.proveedorNombre}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Folio: {detalleCompra.id} · Fecha: {fmtDate(detalleCompra.fecha)} · Total: {fmtMoney(detalleCompra.total)}
                  </Typography>
                </Box>
                <TableActions
                  filename={`compra_${detalleCompra.id}`}
                  rows={filteredDetalleRows.map((row) => ({
                    foto: row.codigoProveedor,
                    codigoProveedor: row.codigoProveedor,
                    descripcion: row.descripcion,
                    marca: row.marca,
                    unidad: row.unidad,
                    cantidad: row.cantidad,
                    precioCostoPactado: Number(row.precioCostoPactado.toFixed(2)),
                    subtotal: Number(row.subtotal.toFixed(2)),
                  }))}
                  columns={[
                    { key: 'foto', label: 'Código foto' },
                    { key: 'codigoProveedor', label: 'Código proveedor' },
                    { key: 'descripcion', label: 'Descripción' },
                    { key: 'marca', label: 'Marca' },
                    { key: 'unidad', label: 'Unidad' },
                    { key: 'cantidad', label: 'Cantidad' },
                    { key: 'precioCostoPactado', label: 'Costo pactado' },
                    { key: 'subtotal', label: 'Subtotal' },
                  ]}
                />
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '360px' }, gap: 2 }}>
                <TextField
                  fullWidth
                  label="Buscar producto en la compra"
                  placeholder="Código, descripción, marca o unidad"
                  value={detalleSearch}
                  onChange={(event) => setDetalleSearch(event.target.value)}
                />
              </Box>
              <BusinessTable
                headers={[
                  { label: 'Foto', align: 'center' },
                  { label: 'Código proveedor', align: 'center' },
                  { label: 'Descripción', align: 'left' },
                  { label: 'Marca', align: 'center' },
                  { label: 'Unidad', align: 'center' },
                  { label: 'Cantidad', align: 'right' },
                  { label: 'Costo pactado', align: 'right' },
                  { label: 'Subtotal', align: 'right' },
                ]}
                showRowNumber
                rowNumberPage={detallePager.page}
                rowNumberPageSize={detallePager.pageSize}
              >
                <TableBody>
                  {loadingDetalle ? (
                    <TableRow>
                      <TableCell colSpan={9} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                        Cargando detalle...
                      </TableCell>
                    </TableRow>
                  ) : filteredDetalleRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} align="center">
                        <EmptyState icon={<ReceiptLongOutlined />} title={detalleSearch ? 'No se encontraron productos con ese criterio.' : 'No hay productos registrados en esta compra.'} />
                      </TableCell>
                    </TableRow>
                  ) : (
                    detallePager.paginatedRows.map((row, index) => (
                      <TableRow key={row.id} hover>
                        <RowNumberCell index={index} />
                        <TableCell align="center" sx={{ p: 1 }}>
                          <AvatarProductoTruper
                            codigo={row.codigoProveedor}
                            descripcion={row.descripcion}
                            hoverZoom
                          />
                        </TableCell>
                        <TableCell align="center">{row.codigoProveedor || '-'}</TableCell>
                        <TableCell align="left">{row.descripcion}</TableCell>
                        <TableCell align="center">{row.marca || '-'}</TableCell>
                        <TableCell align="center">{row.unidad || '-'}</TableCell>
                        <TableCell align="right">{row.cantidad.toFixed(3).replace(/\.000$/, '')}</TableCell>
                        <TableCell align="right">{fmtMoney(row.precioCostoPactado)}</TableCell>
                        <TableCell align="right">{fmtMoney(row.subtotal)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </BusinessTable>
              {filteredDetalleRows.length > 0 && (
                <TablePager
                  page={detallePager.page}
                  pageSize={detallePager.pageSize}
                  totalPages={detallePager.totalPages}
                  totalRows={detallePager.totalRows}
                  fromRow={detallePager.fromRow}
                  toRow={detallePager.toRow}
                  canPreviousPage={detallePager.canPreviousPage}
                  canNextPage={detallePager.canNextPage}
                  onPreviousPage={detallePager.previousPage}
                  onNextPage={detallePager.nextPage}
                  onPageSizeChange={detallePager.setPageSize}
                  rowLabel="productos"
                />
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDetalleCompra(null)}>Cerrar</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
