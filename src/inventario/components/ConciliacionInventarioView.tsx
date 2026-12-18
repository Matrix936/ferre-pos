import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  MenuItem,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  CheckCircleOutlined,
  DownloadOutlined,
  RefreshOutlined,
  SearchOffOutlined,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { fechaLocalInput } from '../../shared/utils/fechas';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { downloadCsv } from '../../shared/utils/csv';
import { StatusChip } from '../../shared/components/StatusChip';

interface FilaConciliacion {
  productoId: string;
  codigo: string;
  descripcion: string;
  stock: number;
  stockKardex: number;
  diferencia: number;
  movimientos: number;
  ultimoMovimiento: string | null;
}

const formatQuantity = (value: number): string => {
  if (Number.isInteger(value)) return value.toString();
  return value.toFixed(3).replace(/\.?0+$/, '');
};

export function ConciliacionInventarioView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { showFeedback } = useFeedback();

  const [selectedSucursalId, setSelectedSucursalId] = useState<string>(user?.sucursalId ?? '');
  const [rows, setRows] = useState<FilaConciliacion[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const debouncedSearch = useDebouncedValue(search, 200);

  useEffect(() => {
    if (selectedSucursalId) return;
    if (user?.sucursalId) {
      setSelectedSucursalId(user.sucursalId);
    } else if (sucursales.length > 0) {
      setSelectedSucursalId(sucursales[0].id);
    }
  }, [selectedSucursalId, sucursales, user?.sucursalId]);

  useEffect(() => {
    if (!selectedSucursalId) {
      setRows([]);
      setErrorMessage(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);

    invoke<FilaConciliacion[]>('get_conciliacion_inventario', {
      sucursalId: selectedSucursalId,
    })
      .then((data) => {
        if (cancelled) return;
        setRows(data);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = String(error);
        setRows([]);
        setErrorMessage(message);
        showFeedback(`Error al consultar conciliación: ${message}`, 'error');
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedSucursalId, refreshTick, showFeedback]);

  const filteredRows = useMemo(() => {
    const query = debouncedSearch.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(
      (row) =>
        row.codigo.toLowerCase().includes(query) ||
        row.descripcion.toLowerCase().includes(query) ||
        row.productoId.toLowerCase().includes(query),
    );
  }, [rows, debouncedSearch]);

  const pagination = useLocalPagination(filteredRows, 25);

  const selectedSucursalNombre = useMemo(() => {
    const match = sucursales.find((s) => s.id === selectedSucursalId);
    return match ? match.nombre : selectedSucursalId || 'sucursal';
  }, [sucursales, selectedSucursalId]);

  const handleExportCsv = () => {
    if (filteredRows.length === 0) return;
    const safeBranch = selectedSucursalNombre
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const dateTag = fechaLocalInput();
    downloadCsv(
      `conciliacion-inventario-${safeBranch || 'sucursal'}-${dateTag}.csv`,
      filteredRows.map((row) => ({
        producto_id: row.productoId,
        codigo: row.codigo,
        descripcion: row.descripcion,
        stock: Number(row.stock.toFixed(4)),
        stock_kardex: Number(row.stockKardex.toFixed(4)),
        diferencia: Number(row.diferencia.toFixed(4)),
        movimientos: row.movimientos,
        ultimo_movimiento: row.ultimoMovimiento ?? '',
      })),
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
        }}
      >
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Conciliación de Inventario (Kárdex vs. Stock)
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Reporte de solo lectura que muestra productos cuyo stock actual difiere de la suma de movimientos del kárdex.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <StatusChip
            color={rows.length > 0 ? 'warning' : 'success'}
            label={`Filas descuadradas: ${rows.length}`}
          />
          <Button
            variant="outlined"
            startIcon={<RefreshOutlined />}
            disabled={loading || !selectedSucursalId}
            onClick={() => setRefreshTick((tick) => tick + 1)}
          >
            Actualizar
          </Button>
          <Button
            variant="contained"
            startIcon={<DownloadOutlined />}
            disabled={loading || filteredRows.length === 0}
            onClick={handleExportCsv}
          >
            Exportar CSV
          </Button>
        </Box>
      </Box>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: { xs: '1fr', md: '260px 1fr' },
            alignItems: 'center',
          }}
        >
          <TextField
            select
            size="small"
            label="Sucursal"
            value={selectedSucursalId}
            onChange={(event) => setSelectedSucursalId(event.target.value)}
            disabled={sucursales.length === 0}
          >
            {sucursales.map((sucursal) => (
              <MenuItem key={sucursal.id} value={sucursal.id}>
                {sucursal.nombre}
              </MenuItem>
            ))}
          </TextField>

          <TextField
            size="small"
            label="Buscar por código, descripción o ID"
            placeholder="Ej. MARTILLO, 750..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            fullWidth
          />
        </Box>
      </Paper>

      {errorMessage ? (
        <Alert severity="error">{errorMessage}</Alert>
      ) : loading ? (
        <Box sx={{ py: 6, display: 'grid', placeItems: 'center' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <CircularProgress size={22} />
            <Typography variant="body2" color="text.secondary">
              Calculando conciliación de kárdex...
            </Typography>
          </Box>
        </Box>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<CheckCircleOutlined color="success" />}
          title="Inventario cuadrado"
          message="No se encontraron diferencias entre el stock actual y el kárdex en esta sucursal."
        />
      ) : filteredRows.length === 0 ? (
        <EmptyState
          icon={<SearchOffOutlined />}
          title="Sin coincidencias"
          message="Ninguna fila descuadrada coincide con el filtro de búsqueda."
        />
      ) : (
        <Paper variant="outlined">
          <BusinessTable
            headers={[
              { label: '#' },
              { label: 'Código' },
              { label: 'Descripción' },
              { label: 'Stock', align: 'right' },
              { label: 'Stock kárdex', align: 'right' },
              { label: 'Diferencia', align: 'right' },
              { label: 'Movimientos', align: 'right' },
              { label: 'Último movimiento' },
            ]}
          >
            <TableBody>
              {pagination.paginatedRows.map((row, idx) => (
                <TableRow key={row.productoId} hover>
                  <RowNumberCell index={pagination.startIndex + idx} />
                  <TableCell sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
                    {row.codigo}
                  </TableCell>
                  <TableCell>{row.descripcion}</TableCell>
                  <TableCell align="right">{formatQuantity(row.stock)}</TableCell>
                  <TableCell align="right">{formatQuantity(row.stockKardex)}</TableCell>
                  <TableCell
                    align="right"
                    sx={{
                      fontWeight: 700,
                      color: row.diferencia > 0 ? 'warning.dark' : 'error.main',
                    }}
                  >
                    {row.diferencia > 0 ? '+' : ''}
                    {formatQuantity(row.diferencia)}
                  </TableCell>
                  <TableCell align="right">{row.movimientos}</TableCell>
                  <TableCell>{row.ultimoMovimiento ?? 'Sin movimientos'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </BusinessTable>
          <TablePager
            page={pagination.page}
            pageSize={pagination.pageSize}
            totalPages={pagination.totalPages}
            totalRows={pagination.totalRows}
            fromRow={pagination.fromRow}
            toRow={pagination.toRow}
            canPreviousPage={pagination.canPreviousPage}
            canNextPage={pagination.canNextPage}
            onPreviousPage={pagination.previousPage}
            onNextPage={pagination.nextPage}
            onPageSizeChange={pagination.setPageSize}
            rowLabel="productos descuadrados"
          />
        </Paper>
      )}
    </Box>
  );
}
