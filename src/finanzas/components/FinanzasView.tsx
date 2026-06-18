import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  CircularProgress,
  Paper,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Typography,
} from '@mui/material';
import { useAuth } from '../../auth/context/AuthContext';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface ArAgingRow {
  clienteId: string;
  clienteNombre: string;
  totalDeuda: number;
  deuda_0_30: number;
  deuda_31_60: number;
  deuda_61_90: number;
  deuda_90_plus: number;
  limiteCredito: number;
}

interface CxPAgingRow {
  proveedorId: string;
  proveedorNombre: string;
  totalDeuda: number;
  deuda_0_30: number;
  deuda_31_60: number;
  deuda_61_90: number;
  deuda_90_plus: number;
  comprasPendientes: number;
}

const fmt = (v: number) => `$${v.toFixed(2)}`;

const agingColor = (deuda: number, total: number): string => {
  if (total <= 0) return 'inherit';
  const pct = deuda / total;
  if (pct > 0.5) return '#d32f2f';
  if (pct > 0.2) return '#ed6c02';
  return 'inherit';
};

export function FinanzasView() {
  const { user } = useAuth();
  const { showFeedback } = useFeedback();
  const [tab, setTab] = useState(0);
  const [arRows, setArRows] = useState<ArAgingRow[]>([]);
  const [cxpRows, setCxpRows] = useState<CxPAgingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const activeRef = useRef(true);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [ar, cxp] = await Promise.all([
        invoke<ArAgingRow[]>('get_ar_aging', { sucursalId: isSuperAdmin ? null : (user?.sucursalId ?? null) }),
        invoke<CxPAgingRow[]>('get_cxp_aging', { sucursalId: isSuperAdmin ? null : (user?.sucursalId ?? null) }),
      ]);
      if (!activeRef.current) return;
      setArRows(ar);
      setCxpRows(cxp);
    } catch (error) {
      if (!activeRef.current) return;
      showFeedback(`Error al cargar datos: ${error}`, 'error');
    } finally {
        if (activeRef.current) setLoading(false);
      }
  };

  useEffect(() => {
    activeRef.current = true;
    fetchData();
    return () => { activeRef.current = false; };
  }, []);

  const arTotal = arRows.reduce((acc, r) => acc + r.totalDeuda, 0);
  const cxpTotal = cxpRows.reduce((acc, r) => acc + r.totalDeuda, 0);

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Cuentas por Cobrar / Pagar
        </Typography>
        {loading && <CircularProgress size={24} />}
      </Box>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label={`Cobrar (${arRows.length})`} />
        <Tab label={`Pagar (${cxpRows.length})`} />
      </Tabs>

      {tab === 0 && (
        <Paper>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Cliente</TableCell>
                  <TableCell align="right">Lím. Crédito</TableCell>
                  <TableCell align="right">Vigente</TableCell>
                  <TableCell align="right">1-30 días</TableCell>
                  <TableCell align="right">31-60 días</TableCell>
                  <TableCell align="right">60+ días</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Total</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {arRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                      No hay cuentas por cobrar pendientes.
                    </TableCell>
                  </TableRow>
                ) : (
                  arRows.map((row) => (
                    <TableRow key={row.clienteId}>
                      <TableCell>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{row.clienteNombre}</Typography>
                      </TableCell>
                      <TableCell align="right">{fmt(row.limiteCredito)}</TableCell>
                      <TableCell align="right">{fmt(row.deuda_0_30)}</TableCell>
                      <TableCell align="right" sx={{ color: agingColor(row.deuda_31_60, row.totalDeuda) }}>
                        {fmt(row.deuda_31_60)}
                      </TableCell>
                      <TableCell align="right" sx={{ color: agingColor(row.deuda_61_90, row.totalDeuda) }}>
                        {fmt(row.deuda_61_90)}
                      </TableCell>
                      <TableCell align="right" sx={{ color: agingColor(row.deuda_90_plus, row.totalDeuda), fontWeight: 700 }}>
                        {fmt(row.deuda_90_plus)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>{fmt(row.totalDeuda)}</TableCell>
                    </TableRow>
                  ))
                )}
                {arRows.length > 0 && (
                  <TableRow sx={{ backgroundColor: 'action.hover' }}>
                    <TableCell sx={{ fontWeight: 700 }}>TOTALES</TableCell>
                    <TableCell />
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(arRows.reduce((a, r) => a + r.deuda_0_30, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(arRows.reduce((a, r) => a + r.deuda_31_60, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(arRows.reduce((a, r) => a + r.deuda_61_90, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(arRows.reduce((a, r) => a + r.deuda_90_plus, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, fontSize: '1.1rem' }}>
                      {fmt(arTotal)}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}

      {tab === 1 && (
        <Paper>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Proveedor</TableCell>
                  <TableCell align="right">Compras pend.</TableCell>
                  <TableCell align="right">Vigente</TableCell>
                  <TableCell align="right">1-30 días</TableCell>
                  <TableCell align="right">31-60 días</TableCell>
                  <TableCell align="right">60+ días</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>Total</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {cxpRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                      No hay cuentas por pagar pendientes.
                    </TableCell>
                  </TableRow>
                ) : (
                  cxpRows.map((row) => (
                    <TableRow key={row.proveedorId}>
                      <TableCell>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{row.proveedorNombre}</Typography>
                      </TableCell>
                      <TableCell align="right">{row.comprasPendientes}</TableCell>
                      <TableCell align="right">{fmt(row.deuda_0_30)}</TableCell>
                      <TableCell align="right" sx={{ color: agingColor(row.deuda_31_60, row.totalDeuda) }}>
                        {fmt(row.deuda_31_60)}
                      </TableCell>
                      <TableCell align="right" sx={{ color: agingColor(row.deuda_61_90, row.totalDeuda) }}>
                        {fmt(row.deuda_61_90)}
                      </TableCell>
                      <TableCell align="right" sx={{ color: agingColor(row.deuda_90_plus, row.totalDeuda), fontWeight: 700 }}>
                        {fmt(row.deuda_90_plus)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>{fmt(row.totalDeuda)}</TableCell>
                    </TableRow>
                  ))
                )}
                {cxpRows.length > 0 && (
                  <TableRow sx={{ backgroundColor: 'action.hover' }}>
                    <TableCell sx={{ fontWeight: 700 }}>TOTALES</TableCell>
                    <TableCell />
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(cxpRows.reduce((a, r) => a + r.deuda_0_30, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(cxpRows.reduce((a, r) => a + r.deuda_31_60, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(cxpRows.reduce((a, r) => a + r.deuda_61_90, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>
                      {fmt(cxpRows.reduce((a, r) => a + r.deuda_90_plus, 0))}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, fontSize: '1.1rem' }}>
                      {fmt(cxpTotal)}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
    </Box>
  );
}
