import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  CircularProgress,
  Alert,
  MenuItem,
  Paper,
  Chip,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ShoppingCart as ReabastecerIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { SimpleBarChart, SimpleDonutChart } from '../../shared/components/LazySimpleCharts';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';

interface DashboardStats {
  totalVendido: number;
  utilidadNeta: number;
  transacciones: number;
  ticketPromedio: number;
  margenPorcentaje: number;
}

interface ProductoBajoStock {
  productoId: string;
  descripcion: string;
  marca: string;
  sucursalId: string;
  sucursalNombre: string;
  stock: number;
  stockMinimo: number;
  unidad: string;
}

interface ProductosBajoStockPage {
  rows: ProductoBajoStock[];
  total: number;
}

interface ProductoMasVendido {
  productoId: string;
  descripcion: string;
  marca: string;
  unidadesVendidas: number;
}

interface IndicadorInventarioResumen {
  productosEnInventario: number;
  valorInventario: number;
  stockTotal: number;
  stockBajo: number;
  sinStock: number;
  sobreStock: number;
}

interface IndicadorFinancieroResumen {
  ingresosCaja: number;
  egresosCaja: number;
  ventasEfectivo: number;
  ventasTarjeta: number;
  ventasTransferencia: number;
  ventasCredito: number;
  compras: number;
  cuentasPorCobrar: number;
  flujoNetoEstimado: number;
}

const money = (value: number) => `$${Number(value || 0).toFixed(2)}`;
const numberText = (value: number) => Number(value || 0).toLocaleString('es-MX');

export function DashboardView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const navigate = useNavigate();
  const [selectedSucursalId, setSelectedSucursalId] = useState('');
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [stats, setStats] = useState<DashboardStats>({
    totalVendido: 0,
    utilidadNeta: 0,
    transacciones: 0,
    ticketPromedio: 0,
    margenPorcentaje: 0,
  });
  const [bajoStock, setBajoStock] = useState<ProductoBajoStock[]>([]);
  const [topVendidos, setTopVendidos] = useState<ProductoMasVendido[]>([]);
  const [inventario, setInventario] = useState<IndicadorInventarioResumen | null>(null);
  const [financiero, setFinanciero] = useState<IndicadorFinancieroResumen | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [bajoStockPage, setBajoStockPage] = useState(0);
  const [bajoStockPageSize, setBajoStockPageSizeState] = useState(10);
  const [bajoStockTotalRows, setBajoStockTotalRows] = useState(0);

  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const canViewDashboard = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';

  const filtro = useMemo(
    () => ({
      sucursalId: isSuperAdmin ? selectedSucursalId || undefined : user?.sucursalId || undefined,
      fechaInicio: fechaInicio ? `${fechaInicio}T00:00:00.000Z` : undefined,
      fechaFin: fechaFin ? `${fechaFin}T23:59:59.999Z` : undefined,
    }),
    [selectedSucursalId, fechaInicio, fechaFin, isSuperAdmin, user?.sucursalId],
  );

  useEffect(() => {
    setBajoStockPage(0);
  }, [selectedSucursalId, fechaInicio, fechaFin]);

  useEffect(() => {
    if (!canViewDashboard) return;
    let active = true;
    setLoading(true);
    setError('');

    Promise.all([
      invoke<DashboardStats>('get_dashboard_stats', { filtro }),
      invoke<ProductosBajoStockPage>('get_productos_bajo_stock_page', {
        sucursalId: filtro.sucursalId,
        page: bajoStockPage,
        pageSize: bajoStockPageSize,
      }),
      invoke<ProductoMasVendido[]>('get_productos_mas_vendidos', { filtro }),
      invoke<IndicadorInventarioResumen>('get_indicador_inventario', { filtro }),
      invoke<IndicadorFinancieroResumen>('get_indicador_financiero', { filtro }),
    ])
      .then(([statsData, lowStockData, topData, inventarioData, financieroData]) => {
        if (!active) return;
        setStats(statsData);
        setBajoStock(lowStockData.rows);
        setBajoStockTotalRows(lowStockData.total);
        setTopVendidos(topData);
        setInventario(inventarioData);
        setFinanciero(financieroData);
      })
      .catch((err) => {
        if (!active) return;
        setError(String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [canViewDashboard, filtro, bajoStockPage, bajoStockPageSize]);

  const bajoStockTotalPages = Math.max(1, Math.ceil(bajoStockTotalRows / bajoStockPageSize));
  const bajoStockFromRow = bajoStockTotalRows === 0 ? 0 : bajoStockPage * bajoStockPageSize + 1;
  const bajoStockToRow = Math.min((bajoStockPage + 1) * bajoStockPageSize, bajoStockTotalRows);
  const setBajoStockPageSize = (value: number) => {
    setBajoStockPageSizeState(value);
    setBajoStockPage(0);
  };

  if (!canViewDashboard) {
    return (
      <Box sx={{ width: '100%', mt: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 1 }}>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Panel principal
          </Typography>
          <ModuleHelpButton moduleId="dashboard" />
        </Box>
        <Typography color="text.secondary">
          Bienvenido. Este panel analítico está disponible para administradores.
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Dashboard Analítico
        </Typography>
        <ModuleHelpButton moduleId="dashboard" />
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Paper elevation={1} sx={{ p: 2, borderRadius: 2, mb: 2 }}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          {isSuperAdmin ? (
            <TextField
              select
              size="small"
              label="Sucursal"
              value={selectedSucursalId}
              onChange={(event) => setSelectedSucursalId(event.target.value)}
              sx={{ minWidth: 220 }}
            >
              <MenuItem value="">Todas</MenuItem>
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>
                  {sucursal.nombre}
                </MenuItem>
              ))}
            </TextField>
          ) : (
            <TextField
              size="small"
              label="Sucursal"
              value={sucursales.find((sucursal) => sucursal.id === user?.sucursalId)?.nombre ?? 'Mi sucursal'}
              sx={{ minWidth: 220 }}
              disabled
            />
          )}
          <TextField
            size="small"
            label="Fecha inicio"
            type="date"
            value={fechaInicio}
            onChange={(event) => setFechaInicio(event.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            size="small"
            label="Fecha fin"
            type="date"
            value={fechaFin}
            onChange={(event) => setFechaFin(event.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
          />
        </Box>
      </Paper>

      {loading && (
        <Paper elevation={1} sx={{ p: 1.5, borderRadius: 2, mb: 2, display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <CircularProgress size={18} />
          <Typography variant="body2" color="text.secondary">Actualizando métricas...</Typography>
        </Paper>
      )}

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', xl: 'repeat(4, 1fr)' }, mb: 2 }}>
        <ExecutiveCard label="Ventas" value={money(stats.totalVendido)} helper={`${numberText(stats.transacciones)} tickets`} onClick={() => navigate('/indicadores/ventas')} />
        <ExecutiveCard label="Utilidad bruta" value={money(stats.utilidadNeta)} helper={`Margen ${stats.margenPorcentaje.toFixed(2)}%`} onClick={() => navigate('/indicadores/rentabilidad')} />
        <ExecutiveCard label="Flujo neto" value={money(financiero?.flujoNetoEstimado ?? 0)} helper={`Caja: ${money((financiero?.ingresosCaja ?? 0) - (financiero?.egresosCaja ?? 0))}`} onClick={() => navigate('/indicadores/financiero')} />
        <ExecutiveCard label="Inventario valuado" value={money(inventario?.valorInventario ?? 0)} helper={`${numberText(inventario?.stockTotal ?? 0)} piezas`} onClick={() => navigate('/indicadores/inventario')} />
        <ExecutiveCard label="Ticket promedio" value={money(stats.ticketPromedio)} helper="Venta promedio por ticket" onClick={() => navigate('/indicadores/ventas')} />
        <ExecutiveCard label="Cuentas por cobrar" value={money(financiero?.cuentasPorCobrar ?? 0)} helper="Crédito pendiente" onClick={() => navigate('/clientes')} />
        <ExecutiveCard label="Stock bajo" value={numberText(inventario?.stockBajo ?? bajoStock.length)} helper={`${numberText(inventario?.sinStock ?? 0)} sin stock`} onClick={() => navigate('/indicadores/inventario')} />
        <ExecutiveCard label="Sobreinventario" value={numberText(inventario?.sobreStock ?? 0)} helper="Capital detenido" onClick={() => navigate('/indicadores/inventario')} />
      </Box>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1.25fr 0.75fr' }, mb: 2 }}>
        <SimpleBarChart
          title="Productos que más se mueven"
          subtitle="Unidades vendidas en el periodo"
          data={topVendidos.map((item) => ({
            label: item.descripcion,
            value: item.unidadesVendidas,
          }))}
          formatValue={numberText}
        />
        <SimpleDonutChart
          title="Ingresos por forma de pago"
          subtitle="Composición del periodo"
          data={[
            { label: 'Efectivo', value: financiero?.ventasEfectivo ?? 0, color: '#2E7D32' },
            { label: 'Tarjeta', value: financiero?.ventasTarjeta ?? 0, color: '#1976D2' },
            { label: 'Transferencia', value: financiero?.ventasTransferencia ?? 0, color: '#00897B' },
            { label: 'Crédito', value: financiero?.ventasCredito ?? 0, color: '#ED6C02' },
          ]}
          formatValue={money}
        />
      </Box>

      <Paper elevation={1} sx={{ p: 2, borderRadius: 2, mb: 2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1 }}>
          Alertas gerenciales
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          <Chip
            size="small"
            label={`${numberText(inventario?.stockBajo ?? bajoStock.length)} productos en bajo stock`}
            color={(inventario?.stockBajo ?? bajoStock.length) > 0 ? 'warning' : 'success'}
            variant="outlined"
          />
          <Chip
            size="small"
            label={`${numberText(inventario?.sinStock ?? 0)} productos sin stock`}
            color={(inventario?.sinStock ?? 0) > 0 ? 'error' : 'success'}
            variant="outlined"
          />
          <Chip
            size="small"
            label={`${money(financiero?.cuentasPorCobrar ?? 0)} por cobrar`}
            color={(financiero?.cuentasPorCobrar ?? 0) > 0 ? 'warning' : 'success'}
            variant="outlined"
          />
          <Chip
            size="small"
            label={`Margen ${stats.margenPorcentaje.toFixed(2)}%`}
            color={stats.margenPorcentaje < 15 && stats.totalVendido > 0 ? 'warning' : 'success'}
            variant="outlined"
          />
        </Box>
      </Paper>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1.2fr 0.8fr' } }}>
        <Box sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider', overflow: 'hidden', bgcolor: 'background.paper' }}>
          <Box sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>Productos bajo stock</Typography>
              <Typography variant="body2" color="text.secondary">
                Detecta faltantes y envíalos al flujo de reabasto para convertirlos en compra al recibir mercancía.
              </Typography>
            </Box>
            <Button size="small" variant="contained" startIcon={<ReabastecerIcon />} onClick={() => navigate('/reabasto')}>
              Reabastecer
            </Button>
          </Box>
          <BusinessTable
            headers={[
              { label: 'Producto' },
              { label: 'Marca' },
              { label: 'Sucursal' },
              { label: 'Stock', align: 'right' },
              { label: 'Mín.', align: 'right' },
            ]}
            sx={{ borderTop: '1px solid', borderColor: 'divider' }}
          >
            <TableBody>
              {bajoStock.map((item) => (
                <TableRow key={`${item.productoId}-${item.sucursalId}`} hover>
                  <TableCell>{item.descripcion}</TableCell>
                  <TableCell>{item.marca || '-'}</TableCell>
                  <TableCell>{item.sucursalNombre}</TableCell>
                  <TableCell align="right">{item.stock} {item.unidad}</TableCell>
                  <TableCell align="right">{item.stockMinimo}</TableCell>
                </TableRow>
              ))}
              {bajoStock.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                    Sin alertas de bajo stock.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </BusinessTable>
          <TablePager
            page={bajoStockPage}
            pageSize={bajoStockPageSize}
            totalPages={bajoStockTotalPages}
            totalRows={bajoStockTotalRows}
            fromRow={bajoStockFromRow}
            toRow={bajoStockToRow}
            canPreviousPage={bajoStockPage > 0}
            canNextPage={bajoStockPage + 1 < bajoStockTotalPages}
            onPreviousPage={() => setBajoStockPage((prev) => Math.max(0, prev - 1))}
            onNextPage={() => setBajoStockPage((prev) => Math.min(bajoStockTotalPages - 1, prev + 1))}
            onPageSizeChange={setBajoStockPageSize}
            rowLabel="alertas"
          />
        </Box>

        <Paper elevation={1} sx={{ borderRadius: 2, overflow: 'hidden' }}>
          <Box sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>Top 5 más vendidos</Typography>
            <Typography variant="body2" color="text.secondary">Movimiento principal del periodo actual</Typography>
          </Box>
          <Box sx={{ p: 2 }}>
            {topVendidos.map((item, index) => (
              <Box
                key={item.productoId}
                sx={{
                  py: 1.2,
                  borderBottom: index < topVendidos.length - 1 ? '1px solid' : 'none',
                  borderColor: 'divider',
                }}
              >
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{item.descripcion}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {item.marca || 'Sin marca'} · {item.unidadesVendidas} unidades
                </Typography>
              </Box>
            ))}
            {topVendidos.length === 0 && (
              <Typography variant="body2" color="text.secondary">Aún no hay ventas en el rango seleccionado.</Typography>
            )}
            <Typography variant="caption" sx={{ display: 'block', mt: 2 }} color="text.secondary">
              Transacciones: {stats.transacciones}
            </Typography>
          </Box>
        </Paper>
      </Box>
    </Box>
  );
}

function ExecutiveCard({
  label,
  value,
  helper,
  onClick,
}: {
  label: string;
  value: string;
  helper: string;
  onClick: () => void;
}) {
  return (
    <Paper
      onClick={onClick}
      elevation={1}
      sx={{
        borderRadius: 2,
        cursor: 'pointer',
        transition: 'box-shadow 160ms ease, background-color 160ms ease',
        '&:hover': {
          elevation: 3,
          boxShadow: (t) => t.shadows[3],
          bgcolor: 'action.hover',
        },
      }}
    >
      <Box sx={{ p: 2 }}>
        <Typography color="text.secondary" variant="subtitle2" sx={{ fontWeight: 800 }}>
          {label}
        </Typography>
        <Typography variant="h4" sx={{ fontWeight: 900, mt: 1 }}>
          {value}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {helper}
        </Typography>
      </Box>
    </Paper>
  );
}
