import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Alert, Box, Button, TableBody, TableCell, TableRow, Typography, useTheme } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined';
import { useAuth } from '../../auth/context/AuthContext';
import { IndicadorFiltro, IndicadorFiltros, IndicadorLoadingBanner, IndicadorPage, MetricCard, MetricGrid, emptyIndicadorFiltro, money, numberText, toBackendFiltro } from './IndicadoresCommon';
import { SimpleDonutChart } from '../../shared/components/LazySimpleCharts';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { downloadCsv } from '../../shared/utils/csv';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';

interface ProductoBajoStock {
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  marca: string;
  sucursalNombre: string;
  stock: number;
  stockMinimo: number;
}

interface IndicadorInventarioResumen {
  productosEnInventario: number;
  valorInventario: number;
  stockTotal: number;
  stockBajo: number;
  sinStock: number;
  sobreStock: number;
  bajoStock: ProductoBajoStock[];
}

export function IndicadorInventarioView() {
  const theme = useTheme();
  const { user } = useAuth();
  const [filtro, setFiltro] = useState<IndicadorFiltro>(() => emptyIndicadorFiltro());
  const [data, setData] = useState<IndicadorInventarioResumen | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pager = useLocalPagination(data?.bajoStock ?? []);
  const backendFiltro = useMemo(
    () => user?.role === 'SUPERADMIN'
      ? toBackendFiltro(filtro)
      : { ...toBackendFiltro(filtro), sucursalId: user?.sucursalId },
    [filtro, user?.role, user?.sucursalId],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    invoke<IndicadorInventarioResumen>('get_indicador_inventario', { filtro: backendFiltro })
      .then((result) => {
        if (!active) return;
        setData(result);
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
  }, [backendFiltro]);

  return (
    <IndicadorPage title="Indicador de inventario" subtitle="Valor del inventario, riesgo de agotados y mercancía con exceso." helpModuleId="indicador_inventario">
      <IndicadorFiltros filtro={filtro} onChange={setFiltro} showDates={false} showCatalogFilters />
      <IndicadorLoadingBanner visible={loading} />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <MetricGrid>
        <MetricCard label="Valor inventario" value={money(data?.valorInventario ?? 0)} />
        <MetricCard label="Productos" value={numberText(data?.productosEnInventario ?? 0)} />
        <MetricCard label="Piezas totales" value={numberText(data?.stockTotal ?? 0)} />
        <MetricCard label="Stock bajo" value={numberText(data?.stockBajo ?? 0)} />
        <MetricCard label="Sin stock" value={numberText(data?.sinStock ?? 0)} />
        <MetricCard label="Sobreinventario" value={numberText(data?.sobreStock ?? 0)} />
      </MetricGrid>
      <Box sx={{ mb: 2 }}>
        <SimpleDonutChart
          title="Salud del inventario"
          subtitle="Distribución de productos por condición"
          data={[
            {
              label: 'En rango',
              value: Math.max((data?.productosEnInventario ?? 0) - (data?.stockBajo ?? 0) - (data?.sinStock ?? 0) - (data?.sobreStock ?? 0), 0),
              color: '#2E7D32',
            },
            { label: 'Stock bajo', value: data?.stockBajo ?? 0, color: '#ED6C02' },
            { label: 'Sin stock', value: data?.sinStock ?? 0, color: '#D32F2F' },
            { label: 'Sobreinventario', value: data?.sobreStock ?? 0, color: theme.palette.primary.main },
          ]}
          formatValue={numberText}
        />
      </Box>
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>Productos con stock bajo</Typography>
        <Typography variant="body2" color="text.secondary">
          Solo aparecen los productos de la consulta con existencia igual o menor a su stock mínimo (alertas de reabastecimiento). Si necesitas el listado completo de la sede, usa Inventario por sucursal.
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1.5 }}>
        <Button
          size="small"
          variant="outlined"
          startIcon={<DownloadIcon />}
          disabled={loading || !data?.bajoStock.length}
          onClick={() => downloadCsv('inventario-bajo-stock.csv', (data?.bajoStock ?? []).map((item) => ({
            producto: item.descripcion,
            marca: item.marca,
            sucursal: item.sucursalNombre,
            stock: item.stock,
            minimo: item.stockMinimo,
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
          { label: 'Sucursal' },
          { label: 'Stock' },
          { label: 'Mínimo' },
        ]}
      >
        <TableBody>
              {pager.paginatedRows.map((item, index) => (
                <TableRow key={`${item.productoId}-${item.sucursalNombre}`} hover>
                  <RowNumberCell index={index} />
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                      <AvatarProductoTruper
                        codigo={item.codigoProveedor || item.productoId}
                        descripcion={item.descripcion}
                        sx={{ width: 34, height: 34, flexShrink: 0 }}
                      />
                      <Box sx={{ minWidth: 0 }}>
                        {item.descripcion}
                      </Box>
                    </Box>
                  </TableCell>
                  <TableCell>{item.marca || '-'}</TableCell>
                  <TableCell>{item.sucursalNombre}</TableCell>
                  <TableCell>{item.stock}</TableCell>
                  <TableCell>{item.stockMinimo}</TableCell>
                </TableRow>
              ))}
              {data && pager.paginatedRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} align="center">
                    <EmptyState
                      icon={<WarningAmberOutlined />}
                      title="No hay productos con stock bajo"
                      message="Todos los productos de la consulta están por encima de su stock mínimo."
                    />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager {...pagerProps(pager, 'alertas')}       />

    </IndicadorPage>
  );
}

function pagerProps(pager: ReturnType<typeof useLocalPagination<ProductoBajoStock>>, rowLabel: string) {
  return { page: pager.page, pageSize: pager.pageSize, totalPages: pager.totalPages, totalRows: pager.totalRows, fromRow: pager.fromRow, toRow: pager.toRow, canPreviousPage: pager.canPreviousPage, canNextPage: pager.canNextPage, onPreviousPage: pager.previousPage, onNextPage: pager.nextPage, onPageSizeChange: pager.setPageSize, rowLabel };
}
