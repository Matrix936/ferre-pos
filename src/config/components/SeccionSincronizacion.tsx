import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  Typography,
} from '@mui/material';
import { RefreshOutlined } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { SincronizacionConfigView } from '../views/SincronizacionConfigView';

interface SyncCuarentenaRow {
  tabla: string;
  idLocal: string;
  descripcion: string | null;
  error: string;
  codigo: string;
  intentos: number;
  primerError: string;
  ultimoError: string;
}

export function SeccionSincronizacion() {
  const { user } = useAuth();
  const isAdmin = ['SUPERADMIN', 'ADMIN'].includes(
    String(user?.role ?? '').trim().toUpperCase(),
  );

  const [rows, setRows] = useState<SyncCuarentenaRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!isAdmin) {
      setRows([]);
      setErrorMessage(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);

    invoke<SyncCuarentenaRow[]>('get_sync_cuarentena')
      .then((data) => {
        if (cancelled) return;
        setRows(data);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setRows([]);
        setErrorMessage(String(error));
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isAdmin, refreshTick]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <SincronizacionConfigView />

      {isAdmin && (
        <Paper variant="outlined" sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1.5,
            }}
          >
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                Cuarentena de sincronización
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Registros rechazados por Supabase que se aislaron para no bloquear el resto del lote.
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Chip
                size="small"
                color={rows.length > 0 ? 'warning' : 'success'}
                label={`En cuarentena: ${rows.length}`}
                sx={{ fontWeight: 600 }}
              />
              <Button
                size="small"
                variant="outlined"
                startIcon={<RefreshOutlined />}
                disabled={loading}
                onClick={() => setRefreshTick((tick) => tick + 1)}
              >
                Actualizar
              </Button>
            </Box>
          </Box>

          <Alert severity="info">
            Esta fila no recibirá cambios de la nube hasta resolverse
          </Alert>

          {errorMessage ? (
            <Alert severity="error">{errorMessage}</Alert>
          ) : loading ? (
            <Box sx={{ py: 3, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.5 }}>
              <CircularProgress size={20} />
              <Typography variant="body2" color="text.secondary">
                Cargando cuarentena de sincronización...
              </Typography>
            </Box>
          ) : rows.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No hay registros en cuarentena en este equipo.
            </Typography>
          ) : (
            <BusinessTable
              headers={[
                { label: 'Tabla' },
                { label: 'Registro / Producto' },
                { label: 'Error' },
                { label: 'Fecha' },
                { label: 'Intentos', align: 'right' },
              ]}
            >
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.tabla}:${row.idLocal}`} hover>
                    <TableCell sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
                      {row.tabla}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {row.descripcion ?? row.idLocal}
                      </Typography>
                      {row.descripcion && (
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                          {row.idLocal}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">
                        {row.codigo ? `[${row.codigo}] ` : ''}
                        {row.error}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Esta fila no recibirá cambios de la nube hasta resolverse
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.ultimoError}</TableCell>
                    <TableCell align="right">{row.intentos}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </BusinessTable>
          )}
        </Paper>
      )}
    </Box>
  );
}
