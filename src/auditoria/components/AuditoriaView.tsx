import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { SecurityOutlined } from '@mui/icons-material';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { SearchInput } from '../../shared/components/SearchInput';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { formatearFechaHoraLocal, rangoDiaLocalIso } from '../../shared/utils/fechas';
import { etiquetaAccionAuditoria, etiquetaEntidadAuditoria } from '../../shared/utils/etiquetas';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface BitacoraItem {
  id: string;
  entidadTipo: string;
  entidadId: string;
  accion: string;
  descripcion: string;
  usuarioId: string;
  usuarioNombre: string;
  sucursalId?: string | null;
  sucursalNombre?: string | null;
  fecha: string;
  metadataJson: string;
}

interface BitacoraPage {
  rows: BitacoraItem[];
  total: number;
}

const entidadOptions = ['VENTA', 'DEVOLUCION', 'GARANTIA', 'ORDEN_COMPRA', 'PAGO_COMPRA', 'CAJA', 'TRAZABILIDAD', 'APARTADO'];
const accionOptions = [
  'CREAR',
  'REGISTRAR',
  'ACTUALIZAR_ESTADO',
  'CAMBIAR_ESTADO',
  'AUTORIZACION_VENTA',
  'PRECIO_BAJO_MINIMO_PERMITIDO',
  'REGISTRAR_PAGO_PROVEEDOR',
];

function normalizeMetadata(value: string) {
  if (!value || value === '{}') return '';
  try {
    return JSON.stringify(JSON.parse(value), null, 0);
  } catch {
    return value;
  }
}

export function AuditoriaView() {
  const { user } = useAuth();
  const { sucursales, usuarios } = useCatalogos();
  const { showFeedback } = useFeedback();
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const [rows, setRows] = useState<BitacoraItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(false);
  const [sucursalId, setSucursalId] = useState('');
  const [usuarioId, setUsuarioId] = useState('');
  const [entidadTipo, setEntidadTipo] = useState('');
  const [accion, setAccion] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');

  const scopedSucursalId = isSuperAdmin ? sucursalId : user?.sucursalId ?? '';
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));

  const usuariosFiltrados = useMemo(() => {
    if (isSuperAdmin || !user?.sucursalId) return usuarios;
    return usuarios.filter((usuario) => usuario.sucursalId === user.sucursalId);
  }, [isSuperAdmin, user?.sucursalId, usuarios]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const rango = rangoDiaLocalIso(fechaInicio, fechaFin);
    invoke<BitacoraPage>('get_bitacora_auditoria', {
      filtro: {
        fechaInicio: rango.fechaInicio ?? null,
        fechaFin: rango.fechaFin ?? null,
        sucursalId: scopedSucursalId || null,
        usuarioId: usuarioId || null,
        entidadTipo: entidadTipo || null,
        accion: accion || null,
        busqueda: busqueda.trim() || null,
      },
      page,
      pageSize,
    })
      .then((data) => {
        if (!active) return;
        setRows(data.rows);
        setTotalRows(data.total);
      })
      .catch((error) => {
        if (active) showFeedback(`No se pudo cargar la auditoría: ${String(error)}`, 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accion, busqueda, entidadTipo, fechaFin, fechaInicio, page, pageSize, scopedSucursalId, showFeedback, usuarioId]);

  const resetPage = () => setPage(0);

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Paper elevation={0} sx={{ p: 2.5, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { xs: 'stretch', md: 'center' } }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>
              Auditoría operativa
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Trazabilidad de acciones sensibles por usuario, sucursal y módulo.
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ModuleHelpButton moduleId="auditoria" />
            <Chip label={loading ? 'Cargando...' : `${totalRows} eventos`} color={loading ? 'default' : 'primary'} variant="outlined" />
          </Box>
        </Stack>

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: 'repeat(4, minmax(0, 1fr))' },
            gap: 2,
            mt: 2.5,
          }}
        >
          {isSuperAdmin ? (
            <FormControl size="small">
              <InputLabel>Sucursal</InputLabel>
              <Select label="Sucursal" value={sucursalId} onChange={(event) => { setSucursalId(event.target.value); resetPage(); }}>
                <MenuItem value="">Todas</MenuItem>
                {sucursales.map((sucursal) => (
                  <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
                ))}
              </Select>
            </FormControl>
          ) : (
            <TextField label="Sucursal" value={sucursales.find((item) => item.id === user?.sucursalId)?.nombre ?? user?.sucursalId ?? ''} disabled />
          )}
          <FormControl size="small">
            <InputLabel>Usuario</InputLabel>
            <Select label="Usuario" value={usuarioId} onChange={(event) => { setUsuarioId(event.target.value); resetPage(); }}>
              <MenuItem value="">Todos</MenuItem>
              {usuariosFiltrados.map((usuario) => (
                <MenuItem key={usuario.id} value={usuario.id}>{usuario.nombre}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small">
            <InputLabel>Módulo</InputLabel>
            <Select label="Módulo" value={entidadTipo} onChange={(event) => { setEntidadTipo(event.target.value); resetPage(); }}>
              <MenuItem value="">Todos</MenuItem>
              {entidadOptions.map((option) => <MenuItem key={option} value={option}>{etiquetaEntidadAuditoria(option)}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small">
            <InputLabel>Acción</InputLabel>
            <Select label="Acción" value={accion} onChange={(event) => { setAccion(event.target.value); resetPage(); }}>
              <MenuItem value="">Todas</MenuItem>
              {accionOptions.map((option) => <MenuItem key={option} value={option}>{etiquetaAccionAuditoria(option)}</MenuItem>)}
            </Select>
          </FormControl>
          <TextField type="date" label="Desde" slotProps={{ inputLabel: { shrink: true } }} value={fechaInicio} onChange={(event) => { setFechaInicio(event.target.value); resetPage(); }} />
          <TextField type="date" label="Hasta" slotProps={{ inputLabel: { shrink: true } }} value={fechaFin} onChange={(event) => { setFechaFin(event.target.value); resetPage(); }} />
          <SearchInput label="Buscar" value={busqueda} onChange={(event) => { setBusqueda(event.target.value); resetPage(); }} sx={{ gridColumn: { xs: 'auto', md: 'span 2' } }} />
        </Box>

        <BusinessTable
          headers={[
            { label: 'Fecha' },
            { label: 'Módulo' },
            { label: 'Acción' },
            { label: 'Descripción' },
            { label: 'Usuario' },
            { label: 'Sucursal' },
            { label: 'Referencia' },
          ]}
          showRowNumber
          rowNumberPage={page}
          rowNumberPageSize={pageSize}
          sx={{ mt: 2 }}
        >
          <TableBody>
              {rows.length === 0 && !loading ? (
                <TableRow>
                  <TableCell colSpan={8} align="center">
                    <EmptyState icon={<SecurityOutlined />} title="No hay eventos con los filtros actuales." />
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 && loading ? (
                <TableRow>
                  <TableCell colSpan={8} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    Cargando eventos...
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row, index) => (
                  <TableRow key={row.id} hover>
                    <RowNumberCell index={index} />
                    <TableCell>{formatearFechaHoraLocal(row.fecha)}</TableCell>
                    <TableCell><Chip size="small" label={etiquetaEntidadAuditoria(row.entidadTipo)} variant="outlined" /></TableCell>
                    <TableCell>{etiquetaAccionAuditoria(row.accion)}</TableCell>
                    <TableCell>{row.descripcion}</TableCell>
                    <TableCell>{row.usuarioNombre}</TableCell>
                    <TableCell>{row.sucursalNombre ?? '-'}</TableCell>
                    <TableCell>
                      <Typography variant="caption" sx={{ display: 'block' }}>{row.entidadId}</Typography>
                      {normalizeMetadata(row.metadataJson) && (
                        <Typography variant="caption" color="text.secondary">{normalizeMetadata(row.metadataJson)}</Typography>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
          </TableBody>
        </BusinessTable>

        <TablePager
          page={page}
          pageSize={pageSize}
          totalPages={totalPages}
          totalRows={totalRows}
          fromRow={totalRows === 0 ? 0 : page * pageSize + 1}
          toRow={Math.min((page + 1) * pageSize, totalRows)}
          canPreviousPage={page > 0 && !loading}
          canNextPage={page + 1 < totalPages && !loading}
          onPreviousPage={() => setPage((current) => Math.max(current - 1, 0))}
          onNextPage={() => setPage((current) => Math.min(current + 1, totalPages - 1))}
          onPageSizeChange={(next) => { setPageSize(next); setPage(0); }}
          rowLabel="eventos"
          summary={`Mostrando ${totalRows === 0 ? '0' : page * pageSize + 1}-${Math.min((page + 1) * pageSize, totalRows)} de ${totalRows} eventos`}
        />
      </Paper>
    </Box>
  );
}
