import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Alert, Box, Button, useTheme } from '@mui/material';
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
  abonosCredito: number;
  pagosApartados: number;
  pagosProveedores: number;
  devolucionesReembolsadas: number;
  compras: number;
  cuentasPorCobrar: number;
  cuentasPorPagar: number;
  flujoNetoEstimado: number;
  ventaNetaRentabilidad: number;
  ajusteDevolucionesConciliacion: number;
  totalCobradoClientes: number;
}

export function IndicadorFinancieroView() {
  const theme = useTheme();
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
        <MetricCard
          label="Flujo neto"
          value={money(data?.flujoNetoEstimado ?? 0)}
          helper={`Entradas cobradas menos pagos y salidas · ${comparisonText(data?.flujoNetoEstimado ?? 0, previousData?.flujoNetoEstimado)}`}
        />
        <MetricCard
          label="Ventas de contado (efectivo)"
          value={money(data?.ventasEfectivo ?? 0)}
          helper={`Una venta cancelada sale del periodo de la venta · ${comparisonText(data?.ventasEfectivo ?? 0, previousData?.ventasEfectivo)}`}
        />
        <MetricCard
          label="Ventas de contado (tarjeta)"
          value={money(data?.ventasTarjeta ?? 0)}
          helper={`Una venta cancelada sale del periodo de la venta · ${comparisonText(data?.ventasTarjeta ?? 0, previousData?.ventasTarjeta)}`}
        />
        <MetricCard
          label="Ventas de contado (transferencia)"
          value={money(data?.ventasTransferencia ?? 0)}
          helper={`Una venta cancelada sale del periodo de la venta · ${comparisonText(data?.ventasTransferencia ?? 0, previousData?.ventasTransferencia)}`}
        />
        <MetricCard
          label="Ventas a crédito"
          value={money(data?.ventasCredito ?? 0)}
          helper={`Emitidas en el periodo (no cobradas al vender) · ${comparisonText(data?.ventasCredito ?? 0, previousData?.ventasCredito)}`}
        />
        <MetricCard
          label="Abonos a crédito"
          value={money(data?.abonosCredito ?? 0)}
          helper={`Cobros sobre saldos a crédito · ${comparisonText(data?.abonosCredito ?? 0, previousData?.abonosCredito)}`}
        />
        <MetricCard
          label="Pagos de apartados"
          value={money(data?.pagosApartados ?? 0)}
          helper={`Anticipos y abonos cobrados en el periodo · ${comparisonText(data?.pagosApartados ?? 0, previousData?.pagosApartados)}`}
        />
        <MetricCard
          label="Apartados liquidados"
          value={money(data?.ventasApartado ?? 0)}
          helper={`Total de apartados liquidados en el periodo · ${comparisonText(data?.ventasApartado ?? 0, previousData?.ventasApartado)}`}
        />
        <MetricCard
          label="Pagos a proveedores"
          value={money(data?.pagosProveedores ?? 0)}
          helper={`Pagos desde caja y externos (una sola vez) · ${comparisonText(data?.pagosProveedores ?? 0, previousData?.pagosProveedores)}`}
        />
        <MetricCard
          label="Devoluciones reembolsadas"
          value={money(data?.devolucionesReembolsadas ?? 0)}
          helper={`Efectivo, tarjeta, transferencia y apartados cancelados · ${comparisonText(data?.devolucionesReembolsadas ?? 0, previousData?.devolucionesReembolsadas)}`}
        />
        <MetricCard
          label="Otros ingresos de caja"
          value={money(data?.ingresosCaja ?? 0)}
          helper={`Ingresos manuales · fecha del turno · ${comparisonText(data?.ingresosCaja ?? 0, previousData?.ingresosCaja)}`}
        />
        <MetricCard
          label="Otros egresos de caja"
          value={money(data?.egresosCaja ?? 0)}
          helper={`Egresos manuales sin proveedores · fecha del turno · ${comparisonText(data?.egresosCaja ?? 0, previousData?.egresosCaja)}`}
        />
        <MetricCard
          label="Compras del periodo"
          value={money(data?.compras ?? 0)}
          helper={`Total comprado, pagado o no (no se resta del flujo) · ${comparisonText(data?.compras ?? 0, previousData?.compras)}`}
        />
        <MetricCard label="Cuentas por cobrar" value={money(data?.cuentasPorCobrar ?? 0)} helper="Saldo pendiente actual de clientes" />
        <MetricCard label="Cuentas por pagar" value={money(data?.cuentasPorPagar ?? 0)} helper="Saldo pendiente actual con proveedores" />
      </MetricGrid>
      {data && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <strong>Conciliación con Rentabilidad:</strong>{' '}
          Venta neta (Rentabilidad) {money(data.ventaNetaRentabilidad)}
          {' − '}Ventas a crédito {money(data.ventasCredito)}
          {' + '}Abonos a crédito {money(data.abonosCredito)}
          {' + '}Pagos de apartados {money(data.pagosApartados)}
          {Math.abs(data.ajusteDevolucionesConciliacion) >= 0.005
            ? ` ${data.ajusteDevolucionesConciliacion >= 0 ? '+' : '−'} Ajuste devoluciones ${money(Math.abs(data.ajusteDevolucionesConciliacion))}`
            : ''}
          {' = '}Total cobrado a clientes {money(data.totalCobradoClientes)}
        </Alert>
      )}
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '0.9fr 1.1fr' }, mb: 2 }}>
        <SimpleDonutChart
          title="Cobros por método"
          subtitle="Composición de ingresos de ventas"
          data={[
            { label: 'Efectivo', value: data?.ventasEfectivo ?? 0, color: '#2E7D32' },
            { label: 'Tarjeta', value: data?.ventasTarjeta ?? 0, color: theme.palette.primary.main },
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
            { label: 'Pagos a proveedores', value: data?.pagosProveedores ?? 0, color: '#D32F2F' },
            { label: 'Devoluciones reembolsadas', value: data?.devolucionesReembolsadas ?? 0, color: '#C62828' },
            { label: 'Otros ingresos caja', value: data?.ingresosCaja ?? 0, color: '#2E7D32' },
            { label: 'Otros egresos caja', value: data?.egresosCaja ?? 0, color: '#E64A19' },
            { label: 'Compras del periodo', value: data?.compras ?? 0, color: '#ED6C02' },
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
            { concepto: 'Flujo neto', importe: data.flujoNetoEstimado },
            { concepto: 'Ventas efectivo', importe: data.ventasEfectivo },
            { concepto: 'Ventas tarjeta', importe: data.ventasTarjeta },
            { concepto: 'Transferencias', importe: data.ventasTransferencia },
            { concepto: 'Ventas a credito', importe: data.ventasCredito },
            { concepto: 'Abonos a credito', importe: data.abonosCredito },
            { concepto: 'Pagos de apartados', importe: data.pagosApartados },
            { concepto: 'Apartados liquidados', importe: data.ventasApartado },
            { concepto: 'Pagos a proveedores', importe: data.pagosProveedores },
            { concepto: 'Devoluciones reembolsadas', importe: data.devolucionesReembolsadas },
            { concepto: 'Otros ingresos caja', importe: data.ingresosCaja },
            { concepto: 'Otros egresos caja', importe: data.egresosCaja },
            { concepto: 'Compras del periodo', importe: data.compras },
            { concepto: 'Cuentas por cobrar', importe: data.cuentasPorCobrar },
            { concepto: 'Cuentas por pagar', importe: data.cuentasPorPagar },
            { concepto: 'Venta neta (Rentabilidad)', importe: data.ventaNetaRentabilidad },
            { concepto: 'Total cobrado a clientes', importe: data.totalCobradoClientes },
          ])}
        >
          Exportar CSV
        </Button>
      </Box>
    </IndicadorPage>
  );
}
