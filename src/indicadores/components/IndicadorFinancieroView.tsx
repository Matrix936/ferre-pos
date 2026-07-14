import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Alert, Box, Button } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { useAuth } from '../../auth/context/AuthContext';
import { IndicadorFiltro, IndicadorFiltros, IndicadorLoadingBanner, IndicadorPage, MetricCard, MetricGrid, comparisonText, emptyIndicadorFiltro, money, previousPeriodFiltro, toBackendFiltro } from './IndicadoresCommon';
import { SimpleBarChart, SimpleDonutChart } from '../../shared/components/LazySimpleCharts';
import { downloadCsv } from '../../shared/utils/csv';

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

export function IndicadorFinancieroView() {
  const { user } = useAuth();
  const [filtro, setFiltro] = useState<IndicadorFiltro>(() => emptyIndicadorFiltro());
  const [data, setData] = useState<IndicadorFinancieroResumen | null>(null);
  const [previousData, setPreviousData] = useState<IndicadorFinancieroResumen | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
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
      invoke<IndicadorFinancieroResumen>('get_indicador_financiero', { filtro: backendFiltro }),
      previousFiltro
        ? invoke<IndicadorFinancieroResumen>('get_indicador_financiero', {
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
    <IndicadorPage title="Indicador financiero" subtitle="Flujo por caja, métodos de pago, compras y cuentas clave del negocio." helpModuleId="indicador_financiero">
      <IndicadorFiltros filtro={filtro} onChange={setFiltro} showPaymentFilter showUserFilter />
      <IndicadorLoadingBanner visible={loading} />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <MetricGrid>
        <MetricCard label="Flujo neto estimado" value={money(data?.flujoNetoEstimado ?? 0)} helper={comparisonText(data?.flujoNetoEstimado ?? 0, previousData?.flujoNetoEstimado)} />
        <MetricCard label="Ventas efectivo" value={money(data?.ventasEfectivo ?? 0)} helper={comparisonText(data?.ventasEfectivo ?? 0, previousData?.ventasEfectivo)} />
        <MetricCard label="Ventas tarjeta" value={money(data?.ventasTarjeta ?? 0)} helper={comparisonText(data?.ventasTarjeta ?? 0, previousData?.ventasTarjeta)} />
        <MetricCard label="Transferencias" value={money(data?.ventasTransferencia ?? 0)} helper={comparisonText(data?.ventasTransferencia ?? 0, previousData?.ventasTransferencia)} />
        <MetricCard label="Ventas a crédito" value={money(data?.ventasCredito ?? 0)} helper={comparisonText(data?.ventasCredito ?? 0, previousData?.ventasCredito)} />
        <MetricCard label="Apartados liquidados" value={money(data?.ventasApartado ?? 0)} helper={comparisonText(data?.ventasApartado ?? 0, previousData?.ventasApartado)} />
        <MetricCard label="Ingresos caja" value={money(data?.ingresosCaja ?? 0)} helper={comparisonText(data?.ingresosCaja ?? 0, previousData?.ingresosCaja)} />
        <MetricCard label="Egresos caja" value={money(data?.egresosCaja ?? 0)} helper={comparisonText(data?.egresosCaja ?? 0, previousData?.egresosCaja)} />
        <MetricCard label="Compras" value={money(data?.compras ?? 0)} helper={comparisonText(data?.compras ?? 0, previousData?.compras)} />
        <MetricCard label="Cuentas por cobrar" value={money(data?.cuentasPorCobrar ?? 0)} />
        <MetricCard label="Cuentas por pagar" value={money(data?.cuentasPorPagar ?? 0)} />
      </MetricGrid>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '0.9fr 1.1fr' }, mb: 2 }}>
        <SimpleDonutChart
          title="Cobros por método"
          subtitle="Composición de ingresos de ventas"
          data={[
            { label: 'Efectivo', value: data?.ventasEfectivo ?? 0, color: '#2E7D32' },
            { label: 'Tarjeta', value: data?.ventasTarjeta ?? 0, color: '#1976D2' },
            { label: 'Transferencia', value: data?.ventasTransferencia ?? 0, color: '#00897B' },
            { label: 'Crédito', value: data?.ventasCredito ?? 0, color: '#ED6C02' },
            { label: 'Apartado', value: data?.ventasApartado ?? 0, color: '#7B1FA2' },
          ]}
          formatValue={money}
        />
        <SimpleBarChart
          title="Flujo operativo"
          subtitle="Entradas, salidas y obligaciones"
          data={[
            { label: 'Ingresos caja', value: data?.ingresosCaja ?? 0, color: '#2E7D32' },
            { label: 'Egresos caja', value: data?.egresosCaja ?? 0, color: '#D32F2F' },
            { label: 'Compras', value: data?.compras ?? 0, color: '#ED6C02' },
            { label: 'Cuentas por cobrar', value: data?.cuentasPorCobrar ?? 0, color: '#9C27B0' },
            { label: 'Cuentas por pagar', value: data?.cuentasPorPagar ?? 0, color: '#6D4C41' },
          ]}
          formatValue={money}
        />
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button
          size="small"
          variant="outlined"
          startIcon={<DownloadIcon />}
          disabled={loading || !data}
          onClick={() => data && downloadCsv('indicador-financiero.csv', [
            { concepto: 'Flujo neto estimado', importe: data.flujoNetoEstimado },
            { concepto: 'Ventas efectivo', importe: data.ventasEfectivo },
            { concepto: 'Ventas tarjeta', importe: data.ventasTarjeta },
            { concepto: 'Transferencias', importe: data.ventasTransferencia },
            { concepto: 'Ventas a credito', importe: data.ventasCredito },
            { concepto: 'Apartados liquidados', importe: data.ventasApartado },
            { concepto: 'Ingresos caja', importe: data.ingresosCaja },
            { concepto: 'Egresos caja', importe: data.egresosCaja },
            { concepto: 'Compras', importe: data.compras },
            { concepto: 'Cuentas por cobrar', importe: data.cuentasPorCobrar },
            { concepto: 'Cuentas por pagar', importe: data.cuentasPorPagar },
          ])}
        >
          Exportar CSV
        </Button>
      </Box>
    </IndicadorPage>
  );
}
