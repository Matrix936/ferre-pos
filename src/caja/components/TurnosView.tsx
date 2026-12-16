import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Chip,
  CircularProgress,
  MenuItem,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { PaymentsOutlined } from '@mui/icons-material';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { rangoDiaLocalIso } from '../../shared/utils/fechas';

interface TurnoResumen {
  id: string;
  usuarioId: string;
  usuarioNombre: string;
  sucursalId: string;
  sucursalNombre: string;
  fechaApertura: string;
  fechaCierre: string | null;
  montoInicial: number;
  ventasEfectivo: number;
  ingresos: number;
  egresos: number;
  montoEsperado: number;
  montoFinalReal: number | null;
  diferencia: number | null;
  estado: 'ABIERTA' | 'CERRADA';
}

interface TurnosPage {
  rows: TurnoResumen[];
  total: number;
}

import { formatMoney } from '../../utils/money';

const formatMoneyDisplay = (value: number | null | undefined) =>
  value == null ? '-' : formatMoney(value);

const formatDate = (value: string | null | undefined) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
};

export function TurnosView() {
  const { user } = useAuth();
  const { sucursales, usuarios } = useCatalogos();
  const { showFeedback } = useFeedback();
  const isSuperAdmin = String(user?.role ?? '').trim().toUpperCase() === 'SUPERADMIN';

  const [rows, setRows] = useState<TurnoResumen[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [sucursalId, setSucursalId] = useState('');
  const [usuarioId, setUsuarioId] = useState('');
  const [estado, setEstado] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);

  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const fromRow = totalRows === 0 ? 0 : page * pageSize + 1;
  const toRow = Math.min(totalRows, (page + 1) * pageSize);

  const resetPage = () => setPage(0);

  const resumen = useMemo(() => {
    const abiertos = rows.filter((turno) => turno.estado === 'ABIERTA').length;
    const diferencia = rows.reduce((acc, turno) => acc + (turno.diferencia ?? 0), 0);
    return { abiertos, diferencia };
  }, [rows]);

  useEffect(() => {
    let active = true;
    const fetchTurnos = async () => {
      setLoading(true);
      try {
        const rango = rangoDiaLocalIso(fechaInicio, fechaFin);
        const filtro = {
          fechaInicio: rango.fechaInicio,
          fechaFin: rango.fechaFin,
          sucursalId: isSuperAdmin ? sucursalId || undefined : user?.sucursalId,
          usuarioId: usuarioId || undefined,
          estado: estado || undefined,
        };
        const data = await invoke<TurnosPage>('get_turnos_page', { filtro, page, pageSize });
        if (!active) return;
        setRows(data.rows);
        setTotalRows(data.total);
      } catch (error) {
        if (!active) return;
        showFeedback(`Error al cargar turnos: ${error}`, 'error');
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchTurnos();
    return () => {
      active = false;
    };
  }, [fechaInicio, fechaFin, sucursalId, usuarioId, estado, page, pageSize, isSuperAdmin, user?.sucursalId, showFeedback]);

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ mb: 3 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2 }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>
              Turnos
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Control de aperturas, cortes y diferencias de caja por sucursal.
            </Typography>
          </Box>
          <ModuleHelpButton moduleId="turnos" />
        </Box>
      </Box>

      <Paper elevation={0} sx={{ p: 2, mb: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(5, 1fr)' }, gap: 2 }}>
          <TextField
            label="Desde"
            type="date"
            value={fechaInicio}
            onChange={(event) => {
              setFechaInicio(event.target.value);
              resetPage();
            }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            label="Hasta"
            type="date"
            value={fechaFin}
            onChange={(event) => {
              setFechaFin(event.target.value);
              resetPage();
            }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            select
            label="Sucursal"
            value={isSuperAdmin ? sucursalId : user?.sucursalId || ''}
            onChange={(event) => {
              setSucursalId(event.target.value);
              resetPage();
            }}
            disabled={!isSuperAdmin}
          >
            <MenuItem value="">Todas</MenuItem>
            {sucursales.map((sucursal) => (
              <MenuItem key={sucursal.id} value={sucursal.id}>
                {sucursal.nombre}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Usuario"
            value={usuarioId}
            onChange={(event) => {
              setUsuarioId(event.target.value);
              resetPage();
            }}
          >
            <MenuItem value="">Todos</MenuItem>
            {usuarios.map((usuario) => (
              <MenuItem key={usuario.id} value={usuario.id}>
                {usuario.nombre}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Estado"
            value={estado}
            onChange={(event) => {
              setEstado(event.target.value);
              resetPage();
            }}
          >
            <MenuItem value="">Todos</MenuItem>
            <MenuItem value="ABIERTA">Abierta</MenuItem>
            <MenuItem value="CERRADA">Cerrada</MenuItem>
          </TextField>
        </Box>
      </Paper>

      <BusinessTable
        showRowNumber
        rowNumberPage={page}
        rowNumberPageSize={pageSize}
        headers={[
          { label: 'Apertura' },
          { label: 'Cierre' },
          { label: 'Usuario' },
          { label: 'Sucursal' },
          { label: 'Estado', align: 'center' },
          { label: 'Inicial', align: 'right' },
          { label: 'Ventas efectivo', align: 'right' },
          { label: 'Ingresos', align: 'right' },
          { label: 'Egresos', align: 'right' },
          { label: 'Esperado', align: 'right' },
          { label: 'Contado', align: 'right' },
          { label: 'Diferencia', align: 'center' },
        ]}
        minWidth={1080}
      >
        <TableBody>
              {rows.map((turno, index) => (
                <TableRow key={turno.id} hover>
                  <RowNumberCell index={index} />
                  <TableCell>{formatDate(turno.fechaApertura)}</TableCell>
                  <TableCell>{formatDate(turno.fechaCierre)}</TableCell>
                  <TableCell>{turno.usuarioNombre}</TableCell>
                  <TableCell>{turno.sucursalNombre}</TableCell>
                  <TableCell align="center">
                    <Chip
                      size="small"
                      label={turno.estado}
                      color={turno.estado === 'ABIERTA' ? 'success' : 'default'}
                      variant="outlined"
                      sx={{ borderRadius: '6px', fontWeight: 700 }}
                    />
                  </TableCell>
                  <TableCell align="right">{formatMoneyDisplay(turno.montoInicial)}</TableCell>
                  <TableCell align="right">{formatMoneyDisplay(turno.ventasEfectivo)}</TableCell>
                  <TableCell align="right">{formatMoneyDisplay(turno.ingresos)}</TableCell>
                  <TableCell align="right">{formatMoneyDisplay(turno.egresos)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{formatMoneyDisplay(turno.montoEsperado)}</TableCell>
                  <TableCell align="right">{formatMoneyDisplay(turno.montoFinalReal)}</TableCell>
                  <TableCell
                    align="center"
                    sx={{
                      fontWeight: 800,
                      color:
                        turno.diferencia == null || turno.diferencia === 0
                          ? 'text.primary'
                          : turno.diferencia < 0
                            ? 'error.main'
                            : 'warning.main',
                    }}
                  >
                    {turno.diferencia == null ? (
                      '-'
                    ) : turno.diferencia === 0 ? (
                      'Diferencia: $0.00'
                    ) : turno.diferencia < 0 ? (
                      `Faltante: ${formatMoneyDisplay(turno.diferencia)}`
                    ) : (
                      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                        <span>{`Sobrante: ${turno.diferencia >= 0 ? '+' : ''}${formatMoneyDisplay(turno.diferencia)}`}</span>
                        {turno.montoEsperado < 0 && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ lineHeight: 1.2, whiteSpace: 'normal', textAlign: 'center', maxWidth: 'max-content', mt: 0.25 }}
                          >
                            La caja esperaba un déficit; el conteo confirma que no hay faltante.
                          </Typography>
                        )}
                      </Box>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={13} align="center">
                    <EmptyState icon={<PaymentsOutlined />} title="No hay turnos para los filtros seleccionados." />
                  </TableCell>
                </TableRow>
              )}
              {loading && (
                <TableRow>
                  <TableCell colSpan={13} align="center" sx={{ py: 4 }}>
                    <CircularProgress size={24} />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
          page={page}
          pageSize={pageSize}
          totalPages={totalPages}
          totalRows={totalRows}
          fromRow={fromRow}
          toRow={toRow}
          canPreviousPage={page > 0}
          canNextPage={page + 1 < totalPages}
          onPreviousPage={() => setPage((prev) => Math.max(0, prev - 1))}
          onNextPage={() => setPage((prev) => Math.min(totalPages - 1, prev + 1))}
          onPageSizeChange={(value) => {
            setPageSize(value);
            setPage(0);
          }}
          rowLabel="turnos"
          summary={`Mostrando ${fromRow}-${toRow} de ${totalRows} turnos · Abiertos en página: ${resumen.abiertos} · Diferencia visible: ${formatMoneyDisplay(resumen.diferencia)}`}
        />
    </Box>
  );
}
