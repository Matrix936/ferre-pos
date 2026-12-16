import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Alert, Box, Button, TableBody, TableCell, TableRow } from '@mui/material';
import BarChartOutlined from '@mui/icons-material/BarChartOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import { useAuth } from '../../auth/context/AuthContext';
import { IndicadorFiltro, IndicadorFiltros, IndicadorLoadingBanner, IndicadorPage, MetricCard, MetricGrid, comparisonText, emptyIndicadorFiltro, money, numberText, percent, previousPeriodFiltro, toBackendFiltro } from './IndicadoresCommon';
import { SimpleBarChart } from '../../shared/components/LazySimpleCharts';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { downloadCsv } from '../../shared/utils/csv';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';

interface ProductoRentabilidad {
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  marca: string;
  unidades: number;
  ventaTotal: number;
  costoTotal: number;
  utilidad: number;
  margenPorcentaje: number;
}

interface RentabilidadResumen {
  ventaTotal: number;
  ventaArticuloDiverso?: number;
  costoTotal: number;
  utilidadBruta: number;
  margenPorcentaje: number;
  productos: ProductoRentabilidad[];
}

export function RentabilidadView() {
  const { user } = useAuth();
  const [filtro, setFiltro] = useState<IndicadorFiltro>(() => emptyIndicadorFiltro());
  const [data, setData] = useState<RentabilidadResumen | null>(null);
  const [previousData, setPreviousData] = useState<RentabilidadResumen | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pager = useLocalPagination(data?.productos ?? []);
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
      invoke<RentabilidadResumen>('get_rentabilidad', { filtro: backendFiltro }),
      previousFiltro
        ? invoke<RentabilidadResumen>('get_rentabilidad', {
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
    <IndicadorPage title="Rentabilidad" subtitle="Utilidad bruta, margen y productos que más aportan al negocio." helpModuleId="rentabilidad">
      <IndicadorFiltros filtro={filtro} onChange={setFiltro} showCatalogFilters showPaymentFilter showUserFilter />
      <IndicadorLoadingBanner visible={loading} />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <MetricGrid>
        <MetricCard label="Venta neta" value={money(data?.ventaTotal ?? 0)} helper={comparisonText(data?.ventaTotal ?? 0, previousData?.ventaTotal)} />
        <MetricCard label="Costo vendido" value={money(data?.costoTotal ?? 0)} helper={comparisonText(data?.costoTotal ?? 0, previousData?.costoTotal)} />
        <MetricCard
          label="Utilidad bruta"
          value={money(data?.utilidadBruta ?? 0)}
          helper={`${comparisonText(data?.utilidadBruta ?? 0, previousData?.utilidadBruta)} · no incluye artículo diverso`}
        />
        <MetricCard
          label="Margen"
          value={percent(data?.margenPorcentaje ?? 0)}
          helper={`${comparisonText(data?.margenPorcentaje ?? 0, previousData?.margenPorcentaje)} · no incluye artículo diverso`}
        />
        <MetricCard label="Productos evaluados" value={numberText(data?.productos.length ?? 0)} />
      </MetricGrid>
      {(data?.ventaArticuloDiverso ?? 0) > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Artículo diverso: {money(data?.ventaArticuloDiverso ?? 0)} vendidos (sin costo registrado)
        </Alert>
      )}
      <Box sx={{ mb: 2 }}>
        <SimpleBarChart
          title="Utilidad por producto"
          subtitle="Los artículos que más aportan margen bruto"
          data={(data?.productos ?? []).map((item) => ({
            label: item.descripcion,
            value: Math.max(item.utilidad, 0),
            color: item.margenPorcentaje < 10 ? '#ED6C02' : '#2E7D32',
          }))}
          formatValue={money}
        />
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1.5 }}>
        <Button
          size="small"
          variant="outlined"
          startIcon={<DownloadIcon />}
          disabled={loading || !data?.productos.length}
          onClick={() => downloadCsv('rentabilidad-productos.csv', (data?.productos ?? []).map((item) => ({
            producto: item.descripcion,
            marca: item.marca,
            unidades: item.unidades,
            venta: item.ventaTotal,
            costo: item.costoTotal,
            utilidad: item.utilidad,
            margen: item.margenPorcentaje,
          })))}
        >
          Exportar CSV
        </Button>
      </Box>
      <BusinessTable
        showRowNumber rowNumberPage={pager.page} rowNumberPageSize={pager.pageSize}
        headers={[
          { label: 'Producto' },
          { label: 'Marca' },
          { label: 'Unidades' },
          { label: 'Venta' },
          { label: 'Costo' },
          { label: 'Utilidad' },
          { label: 'Margen' },
        ]}
      >
        <TableBody>
              {pager.paginatedRows.map((item, index) => (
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
                  <TableCell>{item.unidades}</TableCell>
                  <TableCell>{money(item.ventaTotal)}</TableCell>
                  <TableCell>{money(item.costoTotal)}</TableCell>
                  <TableCell>{money(item.utilidad)}</TableCell>
                  <TableCell>{percent(item.margenPorcentaje)}</TableCell>
                </TableRow>
              ))}
              {pager.totalRows === 0 && (
                <TableRow><TableCell colSpan={8} align="center"><EmptyState icon={<BarChartOutlined />} title="Sin ventas para calcular rentabilidad." /></TableCell></TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager {...pagerProps(pager, 'productos')}       />

    </IndicadorPage>
  );
}

function pagerProps(pager: ReturnType<typeof useLocalPagination<ProductoRentabilidad>>, rowLabel: string) {
  return { page: pager.page, pageSize: pager.pageSize, totalPages: pager.totalPages, totalRows: pager.totalRows, fromRow: pager.fromRow, toRow: pager.toRow, canPreviousPage: pager.canPreviousPage, canNextPage: pager.canNextPage, onPreviousPage: pager.previousPage, onNextPage: pager.nextPage, onPageSizeChange: pager.setPageSize, rowLabel };
}
