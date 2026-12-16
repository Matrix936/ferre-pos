import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Alert, Box, Button, Paper, TableBody, TableCell, TableRow, Typography } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import BarChartOutlined from '@mui/icons-material/BarChartOutlined';
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined';
import { useAuth } from '../../auth/context/AuthContext';
import { IndicadorFiltro, IndicadorFiltros, IndicadorLoadingBanner, IndicadorPage, MetricCard, MetricGrid, comparisonText, emptyIndicadorFiltro, money, numberText, previousPeriodFiltro, toBackendFiltro } from './IndicadoresCommon';
import { SimpleBarChart, SimpleDonutChart } from '../../shared/components/LazySimpleCharts';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { downloadCsv } from '../../shared/utils/csv';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { etiquetaMetodoPago } from '../../shared/utils/etiquetas';

interface MetodoPagoResumen {
  metodoPago: string;
  total: number;
  transacciones: number;
}

interface ProductoMasVendido {
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  marca: string;
  unidadesVendidas: number;
}

interface IndicadorVentasResumen {
  totalVendido: number;
  transacciones: number;
  ticketPromedio: number;
  ventasCanceladas: number;
  ventasCredito: number;
  ventasContado: number;
  metodos: MetodoPagoResumen[];
  productosMasVendidos: ProductoMasVendido[];
}

export function IndicadorVentasView() {
  const { user } = useAuth();
  const [filtro, setFiltro] = useState<IndicadorFiltro>(() => emptyIndicadorFiltro());
  const [data, setData] = useState<IndicadorVentasResumen | null>(null);
  const [previousData, setPreviousData] = useState<IndicadorVentasResumen | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const productosPager = useLocalPagination(data?.productosMasVendidos ?? []);
  const backendFiltro = useMemo(
    () => user?.role === 'SUPERADMIN'
      ? toBackendFiltro(filtro)
      : { ...toBackendFiltro(filtro), sucursalId: user?.sucursalId },
    [filtro, user?.role, user?.sucursalId],
  );

  useEffect(() => {
    let active = true;
    const previousFiltro = previousPeriodFiltro(filtro);
    setLoading(true);
    Promise.all([
      invoke<IndicadorVentasResumen>('get_indicador_ventas', { filtro: backendFiltro }),
      previousFiltro
        ? invoke<IndicadorVentasResumen>('get_indicador_ventas', {
            filtro: user?.role === 'SUPERADMIN'
              ? toBackendFiltro(previousFiltro)
              : { ...toBackendFiltro(previousFiltro), sucursalId: user?.sucursalId },
          })
        : Promise.resolve(null),
    ])
      .then(([result, previous]) => {
        if (!active) return;
        setData(result);
        setPreviousData(previous);
        setError('');
      })
      .catch((err) => {
        if (active) setError(String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [backendFiltro, filtro, user?.role, user?.sucursalId]);

  return (
    <IndicadorPage title="Indicador de ventas" subtitle="Comportamiento de ventas por periodo, método de pago y productos." helpModuleId="indicador_ventas">
      <IndicadorFiltros filtro={filtro} onChange={setFiltro} showCatalogFilters showPaymentFilter showUserFilter />
      <IndicadorLoadingBanner visible={loading} />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <MetricGrid>
        <MetricCard label="Total vendido" value={money(data?.totalVendido ?? 0)} helper={comparisonText(data?.totalVendido ?? 0, previousData?.totalVendido)} />
        <MetricCard label="Transacciones" value={numberText(data?.transacciones ?? 0)} helper={comparisonText(data?.transacciones ?? 0, previousData?.transacciones)} />
        <MetricCard label="Ticket promedio" value={money(data?.ticketPromedio ?? 0)} helper={comparisonText(data?.ticketPromedio ?? 0, previousData?.ticketPromedio)} />
        <MetricCard label="Canceladas" value={numberText(data?.ventasCanceladas ?? 0)} helper={comparisonText(data?.ventasCanceladas ?? 0, previousData?.ventasCanceladas)} />
        <MetricCard label="Contado" value={money(data?.ventasContado ?? 0)} helper={comparisonText(data?.ventasContado ?? 0, previousData?.ventasContado)} />
        <MetricCard label="Crédito" value={money(data?.ventasCredito ?? 0)} helper={comparisonText(data?.ventasCredito ?? 0, previousData?.ventasCredito)} />
      </MetricGrid>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '0.9fr 1.1fr' }, mb: 2 }}>
        <SimpleDonutChart
          title="Métodos de pago"
          subtitle="Participación por importe"
          data={(data?.metodos ?? []).map((item) => ({ label: etiquetaMetodoPago(item.metodoPago), value: item.total }))}
          formatValue={money}
        />
        <SimpleBarChart
          title="Productos más vendidos"
          subtitle="Unidades por producto"
          data={(data?.productosMasVendidos ?? []).map((item) => ({ label: item.descripcion, value: item.unidadesVendidas }))}
          formatValue={numberText}
        />
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1.5 }}>
        <Button
          size="small"
          variant="outlined"
          startIcon={<DownloadIcon />}
          disabled={loading || (!data?.productosMasVendidos.length && !data?.metodos.length)}
          onClick={() => downloadCsv('indicador-ventas.csv', [
            ...(data?.metodos ?? []).map((item) => ({
              seccion: 'Método de pago',
              concepto: etiquetaMetodoPago(item.metodoPago),
              total: item.total,
              tickets: item.transacciones,
              unidades: '',
            })),
            ...(data?.productosMasVendidos ?? []).map((item) => ({
              seccion: 'Producto vendido',
              concepto: item.descripcion,
              total: '',
              tickets: '',
              unidades: item.unidadesVendidas,
            })),
          ])}
        >
          Exportar CSV
        </Button>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '0.8fr 1.2fr' }, gap: 2 }}>
        <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1.5 }}>Métodos de pago</Typography>
          <BusinessTable
            showRowNumber rowNumberPage={0} rowNumberPageSize={25}
            headers={[
              { label: 'Método' },
              { label: 'Total' },
              { label: 'Tickets' },
            ]}
          >
            <TableBody>
              {(data?.metodos ?? []).map((item, index) => (
                <TableRow key={item.metodoPago}>
                  <RowNumberCell index={index} />
                  <TableCell>{etiquetaMetodoPago(item.metodoPago)}</TableCell>
                  <TableCell>{money(item.total)}</TableCell>
                  <TableCell>{item.transacciones}</TableCell>
                </TableRow>
              ))}
              {data && (data?.metodos ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} align="center">
                    <EmptyState
                      icon={<PaymentsOutlined />}
                      title="Sin ventas en el periodo"
                      message="No se registraron cobros con el filtro seleccionado."
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </BusinessTable>
        </Paper>
        <BusinessTable
          showRowNumber rowNumberPage={productosPager.page} rowNumberPageSize={productosPager.pageSize}
          headers={[
            { label: 'Producto' },
            { label: 'Marca' },
            { label: 'Unidades' },
          ]}
        >
          <TableBody>
                {productosPager.paginatedRows.map((item, index) => (
                  <TableRow key={item.productoId} hover>
                    <RowNumberCell index={index} />
                    <TableCell>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                        <AvatarProductoTruper
                          codigo={item.codigoProveedor || item.productoId}
                          descripcion={item.descripcion}
                          sx={{ width: 34, height: 34, flexShrink: 0 }}
                        />
                        <Box sx={{ minWidth: 0 }}>{item.descripcion}</Box>
                      </Box>
                    </TableCell>
                    <TableCell>{item.marca || '-'}</TableCell>
                    <TableCell>{item.unidadesVendidas}</TableCell>
</TableRow>
              ))}
                {data && productosPager.paginatedRows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} align="center">
                      <EmptyState
                        icon={<BarChartOutlined />}
                        title="Sin productos vendidos"
                        message="No se registraron ventas de productos con el filtro seleccionado."
                      />
                    </TableCell>
                  </TableRow>
                )}
        </TableBody>
      </BusinessTable>
      <TablePager {...pagerProps(productosPager, 'productos')} />
    </Box>
    </IndicadorPage>
  );
}

function pagerProps(pager: ReturnType<typeof useLocalPagination<ProductoMasVendido>>, rowLabel: string) {
  return { page: pager.page, pageSize: pager.pageSize, totalPages: pager.totalPages, totalRows: pager.totalRows, fromRow: pager.fromRow, toRow: pager.toRow, canPreviousPage: pager.canPreviousPage, canNextPage: pager.canNextPage, onPreviousPage: pager.previousPage, onNextPage: pager.nextPage, onPageSizeChange: pager.setPageSize, rowLabel };
}
