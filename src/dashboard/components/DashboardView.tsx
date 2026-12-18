import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  alpha,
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
  useTheme,
} from '@mui/material';
import {
  PointOfSale as PointOfSaleIcon,
  ReceiptLong as ReceiptLongIcon,
  ShoppingCart as ReabastecerIcon,
  TimelineOutlined,
  WarningAmberOutlined,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { SimpleBarChart, SimpleDonutChart } from '../../shared/components/LazySimpleCharts';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { formatMoney } from '../../utils/money';
import { fechaLocalInput, rangoDiaLocalIso } from '../../shared/utils/fechas';
import { StatusChip } from '../../shared/components/StatusChip';

type PeriodoDashboard = 'hoy' | 'semana' | 'mes' | 'personalizado';

function fechasPorPeriodo(periodo: PeriodoDashboard): { inicio: string; fin: string } {
  const hoy = new Date();
  const fin = fechaLocalInput(hoy);
  if (periodo === 'hoy') {
    return { inicio: fin, fin };
  }
  if (periodo === 'semana') {
    const inicioSemana = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 6);
    return { inicio: fechaLocalInput(inicioSemana), fin };
  }
  const inicioMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  return { inicio: fechaLocalInput(inicioMes), fin };
}

interface DashboardStats {
  totalVendido: number;
  utilidadNeta: number;
  transacciones: number;
  ticketPromedio: number;
  margenPorcentaje: number;
}

interface ProductoBajoStock {
  productoId: string;
  codigoProveedor: string;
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
  codigoProveedor: string;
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
  ventasApartado: number;
  compras: number;
  cuentasPorCobrar: number;
  cuentasPorPagar: number;
  flujoNetoEstimado: number;
}

interface CajaSesion {
  id: string;
  usuarioId: string;
  sucursalId: string;
  fechaApertura: string;
  montoInicial: number;
  fechaCierre: string | null;
  montoFinalReal: number | null;
  montoEsperado: number;
  estado: 'ABIERTA' | 'CERRADA';
}

interface CajaActualResumen {
  sesion: CajaSesion;
  ventasEfectivo: number;
  ingresos: number;
  egresos: number;
  montoEsperadoActual: number;
}

interface HistorialVenta {
  id: string;
  fecha: string;
  total: number;
  metodoPago: string;
  estado: string;
  sucursalId: string;
  sucursalNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  clienteId?: string;
  clienteNombre?: string;
  efectivoRecibido?: number | null;
  cambioEntregado?: number | null;
}

interface HistorialVentasPage {
  rows: HistorialVenta[];
  total: number;
}

const money = (value: number) => formatMoney(value);
const numberText = (value: number) => Number(value || 0).toLocaleString('es-MX');
const dateTimeText = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString('es-MX', {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '-';

export function DashboardView() {
  const theme = useTheme();
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const navigate = useNavigate();
  const location = useLocation();
  const [permissionDeniedNotice, setPermissionDeniedNotice] = useState(false);

  useEffect(() => {
    const state = location.state as { permissionDenied?: boolean } | null;
    if (state?.permissionDenied) {
      setPermissionDeniedNotice(true);
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.pathname, location.state, navigate]);
  const [selectedSucursalId, setSelectedSucursalId] = useState('');
  const [periodo, setPeriodo] = useState<PeriodoDashboard>('mes');
  const [fechaInicio, setFechaInicio] = useState(() => fechasPorPeriodo('mes').inicio);
  const [fechaFin, setFechaFin] = useState(() => fechasPorPeriodo('mes').fin);

  const handleSelectPeriodo = (next: PeriodoDashboard) => {
    setPeriodo(next);
    if (next !== 'personalizado') {
      const range = fechasPorPeriodo(next);
      setFechaInicio(range.inicio);
      setFechaFin(range.fin);
    }
  };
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
  const [cajaActual, setCajaActual] = useState<CajaActualResumen | null>(null);
  const [actividadReciente, setActividadReciente] = useState<HistorialVenta[]>([]);
  const [loadingOperativo, setLoadingOperativo] = useState(false);
  const [errorOperativo, setErrorOperativo] = useState('');

  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const canViewAnalyticalDashboard = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  const isOperationalUser = user?.role === 'USUARIO';

  const filtro = useMemo(
    () => {
      const rango = rangoDiaLocalIso(fechaInicio, fechaFin);
      return {
        sucursalId: isSuperAdmin ? selectedSucursalId || undefined : user?.sucursalId || undefined,
        fechaInicio: rango.fechaInicio,
        fechaFin: rango.fechaFin,
      };
    },
    [selectedSucursalId, fechaInicio, fechaFin, isSuperAdmin, user?.sucursalId],
  );

  useEffect(() => {
    setBajoStockPage(0);
  }, [selectedSucursalId, fechaInicio, fechaFin]);

  useEffect(() => {
    if (!canViewAnalyticalDashboard) return;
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
  }, [canViewAnalyticalDashboard, filtro, bajoStockPage, bajoStockPageSize]);

  useEffect(() => {
    if (!isOperationalUser || !user?.id || !user?.sucursalId) return;
    let active = true;
    setLoadingOperativo(true);
    setErrorOperativo('');

    Promise.all([
      invoke<CajaActualResumen | null>('get_caja_actual', {
        usuarioId: user.id,
        sucursalId: user.sucursalId,
      }),
      invoke<HistorialVentasPage>('get_historial_ventas_page', {
        filtro: {
          usuarioId: user.id,
          sucursalId: user.sucursalId,
        },
        page: 0,
        pageSize: 5,
      }),
    ])
      .then(([cajaData, ventasData]) => {
        if (!active) return;
        setCajaActual(cajaData);
        setActividadReciente(ventasData.rows);
      })
      .catch((err) => {
        if (!active) return;
        setErrorOperativo(String(err));
      })
      .finally(() => {
        if (active) setLoadingOperativo(false);
      });

    return () => {
      active = false;
    };
  }, [isOperationalUser, user?.id, user?.sucursalId]);

  const bajoStockTotalPages = Math.max(1, Math.ceil(bajoStockTotalRows / bajoStockPageSize));
  const bajoStockFromRow = bajoStockTotalRows === 0 ? 0 : bajoStockPage * bajoStockPageSize + 1;
  const bajoStockToRow = Math.min((bajoStockPage + 1) * bajoStockPageSize, bajoStockTotalRows);
  const setBajoStockPageSize = (value: number) => {
    setBajoStockPageSizeState(value);
    setBajoStockPage(0);
  };

  if (isOperationalUser) {
    return (
      <Box sx={{ width: '100%', mt: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 700 }}>
              Panel principal
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Resumen operativo de tu caja y tu actividad reciente de mostrador.
            </Typography>
          </Box>
          <ModuleHelpButton moduleId="dashboard" />
        </Box>

        {permissionDeniedNotice && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setPermissionDeniedNotice(false)}>
          No tienes permiso para abrir esa sección.
        </Alert>
      )}
      {errorOperativo && <Alert severity="error" sx={{ mb: 2 }}>{errorOperativo}</Alert>}

        {loadingOperativo && (
          <Paper elevation={1} sx={{ p: 1.5, borderRadius: 2, mb: 2, display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <CircularProgress size={18} />
            <Typography variant="body2" color="text.secondary">Cargando estado operativo...</Typography>
          </Paper>
        )}

        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', xl: '1.05fr 0.95fr' } }}>
          <Paper elevation={1} sx={{ borderRadius: 2, overflow: 'hidden' }}>
            <Box sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  Caja actual
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Estado de tu sesión de caja en esta sucursal.
                </Typography>
              </Box>
              <Button size="small" variant="contained" startIcon={<PointOfSaleIcon />} onClick={() => navigate('/caja')}>
                Ir a caja
              </Button>
            </Box>

            {cajaActual ? (
              <Box sx={{ px: 2, pb: 2 }}>
                <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' }, mb: 2 }}>
                  <OperationalMetric label="Estado" value={cajaActual.sesion.estado} highlight={cajaActual.sesion.estado === 'ABIERTA' ? 'success' : 'warning'} />
                  <OperationalMetric label="Apertura" value={dateTimeText(cajaActual.sesion.fechaApertura)} />
                  <OperationalMetric label="Monto inicial" value={money(cajaActual.sesion.montoInicial)} />
                  <OperationalMetric label="Monto esperado" value={money(cajaActual.montoEsperadoActual)} />
                  <OperationalMetric label="Ventas en efectivo" value={money(cajaActual.ventasEfectivo)} />
                  <OperationalMetric label="Ingresos / egresos" value={`${money(cajaActual.ingresos)} / ${money(cajaActual.egresos)}`} />
                </Box>
              </Box>
            ) : (
              <Box sx={{ px: 2, pb: 2 }}>
                <Alert severity="info" sx={{ borderRadius: 2 }}>
                  No tienes una caja abierta en este momento.
                </Alert>
              </Box>
            )}
          </Paper>

          <Paper elevation={1} sx={{ borderRadius: 2, overflow: 'hidden' }}>
            <Box sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  Actividad reciente
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Tus últimas ventas registradas en el sistema.
                </Typography>
              </Box>
              <Button size="small" variant="outlined" startIcon={<ReceiptLongIcon />} onClick={() => navigate('/ventas/historial')}>
                Ver historial
              </Button>
            </Box>

            <BusinessTable
              headers={[
                { label: 'Folio', align: 'center' },
                { label: 'Fecha', align: 'center' },
                { label: 'Pago', align: 'center' },
                { label: 'Total', align: 'center' },
                { label: 'Estado', align: 'center' },
              ]}
              showRowNumber
              sx={{ borderTop: '1px solid', borderColor: 'divider' }}
            >
              <TableBody>
                {actividadReciente.map((venta, index) => (
                  <TableRow key={venta.id} hover>
                    <RowNumberCell index={index} />
                    <TableCell align="center" sx={{ fontWeight: 700 }}>
                      {venta.id.slice(0, 8).toUpperCase()}
                    </TableCell>
                    <TableCell align="center">{dateTimeText(venta.fecha)}</TableCell>
                    <TableCell align="center">{venta.metodoPago}</TableCell>
                    <TableCell align="center">{money(venta.total)}</TableCell>
                    <TableCell align="center">
                      <StatusChip
                        label={venta.estado}
                        color={venta.estado === 'COMPLETADA' ? 'success' : venta.estado === 'CANCELADA' ? 'error' : 'default'}
                      />
                    </TableCell>
                  </TableRow>
                ))}
                {!actividadReciente.length && (
                  <TableRow>
                    <TableCell colSpan={6} align="center">
                      <EmptyState icon={<TimelineOutlined />} title="Aún no tienes ventas registradas recientemente." />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </BusinessTable>
          </Paper>
        </Box>
      </Box>
    );
  }

  if (!canViewAnalyticalDashboard) {
    return (
      <Box sx={{ width: '100%', mt: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 1 }}>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Panel principal
          </Typography>
          <ModuleHelpButton moduleId="dashboard" />
        </Box>
        <Typography color="text.secondary">
          Bienvenido. Este panel está disponible según el rol activo del sistema.
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ width: '100%', mt: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, mb: 2.5 }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Inicio
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Resumen operativo y financiero por sucursal.
          </Typography>
        </Box>
        <ModuleHelpButton moduleId="dashboard" />
      </Box>

      {permissionDeniedNotice && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setPermissionDeniedNotice(false)}>
          No tienes permiso para abrir esa sección.
        </Alert>
      )}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Paper
        elevation={0}
        sx={{
          p: 2,
          borderRadius: '20px',
          border: '1px solid',
          borderColor: 'divider',
          boxShadow: theme.palette.mode === 'dark' ? 'none' : '0 4px 18px rgba(16,24,40,0.05)',
          mb: 2.5,
        }}
      >
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
            {(
              [
                { id: 'hoy', label: 'Hoy' },
                { id: 'semana', label: 'Esta semana' },
                { id: 'mes', label: 'Este mes' },
                { id: 'personalizado', label: 'Personalizado' },
              ] as const
            ).map((opt) => {
              const active = periodo === opt.id;
              return (
                <Button
                  key={opt.id}
                  size="small"
                  variant={active ? 'contained' : 'outlined'}
                  onClick={() => handleSelectPeriodo(opt.id)}
                  sx={{
                    borderRadius: 999,
                    px: 2,
                    minHeight: 34,
                    fontWeight: 600,
                    borderColor: active ? 'primary.main' : 'divider',
                    color: active ? 'primary.contrastText' : 'text.primary',
                  }}
                >
                  {opt.label}
                </Button>
              );
            })}
          </Box>
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
            {isSuperAdmin ? (
              <TextField
                select
                size="small"
                label="Sucursal"
                value={selectedSucursalId}
                onChange={(event) => setSelectedSucursalId(event.target.value)}
                sx={{ minWidth: 210 }}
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
                sx={{ minWidth: 210 }}
                disabled
              />
            )}
            {periodo === 'personalizado' && (
              <>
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
              </>
            )}
          </Box>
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
        <ExecutiveCard label="Flujo neto" value={money(financiero?.flujoNetoEstimado ?? 0)} helper="Entradas cobradas menos pagos y salidas" onClick={() => navigate('/indicadores/financiero')} />
        <ExecutiveCard label="Inventario valuado" value={money(inventario?.valorInventario ?? 0)} helper={`${numberText(inventario?.stockTotal ?? 0)} piezas`} onClick={() => navigate('/indicadores/inventario')} />
        <ExecutiveCard label="Ticket promedio" value={money(stats.ticketPromedio)} helper="Venta promedio por ticket" onClick={() => navigate('/indicadores/ventas')} />
        <ExecutiveCard label="Cuentas por cobrar" value={money(financiero?.cuentasPorCobrar ?? 0)} helper="Crédito pendiente" onClick={() => navigate('/clientes')} />
        <ExecutiveCard label="Cuentas por pagar" value={money(financiero?.cuentasPorPagar ?? 0)} helper="Compromisos con proveedores" onClick={() => navigate('/cuentas')} />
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
            { label: 'Efectivo', value: financiero?.ventasEfectivo ?? 0, color: theme.palette.primary.main },
            { label: 'Tarjeta', value: financiero?.ventasTarjeta ?? 0, color: alpha(theme.palette.primary.main, 0.78) },
            { label: 'Transferencia', value: financiero?.ventasTransferencia ?? 0, color: alpha(theme.palette.primary.main, 0.58) },
            { label: 'Crédito', value: financiero?.ventasCredito ?? 0, color: alpha(theme.palette.primary.main, 0.42) },
            { label: 'Apartado', value: financiero?.ventasApartado ?? 0, color: alpha(theme.palette.primary.main, 0.28) },
          ]}
          formatValue={money}
        />
      </Box>

      <Paper
        elevation={0}
        sx={{
          p: 2.25,
          borderRadius: '20px',
          border: '1px solid',
          borderColor: 'divider',
          boxShadow: theme.palette.mode === 'dark' ? 'none' : '0 4px 18px rgba(16,24,40,0.05)',
          mb: 2,
        }}
      >
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', mb: 1.25 }}
        >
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
            label={`${money(financiero?.cuentasPorPagar ?? 0)} por pagar`}
            color={(financiero?.cuentasPorPagar ?? 0) > 0 ? 'warning' : 'success'}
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
            showRowNumber
            rowNumberPage={bajoStockPage}
            rowNumberPageSize={bajoStockPageSize}
            sx={{ borderTop: '1px solid', borderColor: 'divider' }}
          >
            <TableBody>
              {bajoStock.map((item, index) => (
                <TableRow key={`${item.productoId}-${item.sucursalId}`} hover>
                  <RowNumberCell index={index} />
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                      <AvatarProductoTruper
                        codigo={item.codigoProveedor || item.productoId}
                        descripcion={item.descripcion}
                        sx={{ width: 34, height: 34, flexShrink: 0 }}
                      />
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {item.descripcion}
                      </Typography>
                    </Box>
                  </TableCell>
                  <TableCell>{item.marca || '-'}</TableCell>
                  <TableCell>{item.sucursalNombre}</TableCell>
                  <TableCell align="right">{item.stock} {item.unidad}</TableCell>
                  <TableCell align="right">{item.stockMinimo}</TableCell>
                </TableRow>
              ))}
              {bajoStock.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} align="center">
                    <EmptyState icon={<WarningAmberOutlined />} title="Sin alertas de bajo stock." />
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
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                  <AvatarProductoTruper
                    codigo={item.codigoProveedor || item.productoId}
                    descripcion={item.descripcion}
                    sx={{ width: 34, height: 34, flexShrink: 0 }}
                  />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{item.descripcion}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {item.marca || 'Sin marca'} · {item.unidadesVendidas} unidades
                    </Typography>
                  </Box>
                </Box>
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

function OperationalMetric({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: 'success' | 'warning';
}) {
  return (
    <Box
      sx={{
        p: 1.5,
        borderRadius: 2,
        border: '1px solid',
        borderColor: highlight === 'success' ? 'success.light' : highlight === 'warning' ? 'warning.light' : 'divider',
        bgcolor: highlight === 'success' ? 'success.50' : highlight === 'warning' ? 'warning.50' : 'background.default',
      }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
        {label}
      </Typography>
      <Typography variant="body1" sx={{ fontWeight: 800 }}>
        {value}
      </Typography>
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
      elevation={0}
      sx={(theme) => ({
        borderRadius: '20px',
        border: '1px solid',
        borderColor: 'divider',
        boxShadow: theme.palette.mode === 'dark' ? 'none' : '0 4px 18px rgba(16,24,40,0.05)',
        cursor: 'pointer',
        transition: 'border-color 160ms ease, background-color 160ms ease',
        '&:hover': {
          borderColor: 'primary.main',
          bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.08 : 0.03),
        },
      })}
    >
      <Box sx={{ p: 2.25 }}>
        <Typography
          color="text.secondary"
          variant="caption"
          sx={{
            display: 'block',
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
          }}
        >
          {label}
        </Typography>
        <Typography
          sx={{
            fontSize: '1.875rem',
            lineHeight: 1.2,
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
            mt: 0.75,
            mb: 0.5,
          }}
        >
          {value}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {helper}
        </Typography>
      </Box>
    </Paper>
  );
}
