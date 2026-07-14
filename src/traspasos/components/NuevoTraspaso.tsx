import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  MenuItem,
  Paper,
  Stack,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Delete as DeleteIcon, LocalShipping as TraspasoIcon, SwapHorizOutlined } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { ProductoInventario } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { TablePager } from '../../shared/components/TablePager';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';

interface TraspasoRow {
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  marca: string;
  marcaId: string;
  categoria: string;
  categoriaId: string;
  unidad: string;
  unidadId: string;
  stockDisponible: number;
  cantidad: string;
}

interface HistorialTraspaso {
  id: string;
  sucursalOrigenId: string;
  sucursalOrigenNombre: string;
  sucursalDestinoId: string;
  sucursalDestinoNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  estado: 'EN_TRANSITO' | 'RECIBIDO' | 'RECHAZADO' | 'CANCELADO';
  usuarioRecibioId?: string | null;
  usuarioRecibioNombre?: string | null;
  fechaRecepcion?: string | null;
  observacionesRecepcion?: string | null;
  requisicionId?: string | null;
}

interface HistorialTraspasosPage {
  rows: HistorialTraspaso[];
  total: number;
}

const QUANTITY_PATTERN = /^\d+(\.\d{0,3})?$/;

export function NuevoTraspasoView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const [sucursalesDestino, setSucursalesDestino] = useState<typeof sucursales>([]);
  const [origenId, setOrigenId] = useState(user?.sucursalId ?? '');
  const [destinoId, setDestinoId] = useState('');
  const [search, setSearch] = useState('');
  const [productosBusqueda, setProductosBusqueda] = useState<ProductoInventario[]>([]);
  const [detalle, setDetalle] = useState<TraspasoRow[]>([]);
  const [historial, setHistorial] = useState<HistorialTraspaso[]>([]);
  const [loading, setLoading] = useState(false);
  const [receivingId, setReceivingId] = useState<string | null>(null);
  const [refreshingHistorial, setRefreshingHistorial] = useState(false);
  const [pendientesPage, setPendientesPage] = useState(0);
  const [pendientesPageSize, setPendientesPageSizeState] = useState(10);
  const [pendientesTotalRows, setPendientesTotalRows] = useState(0);
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const searchDebounced = useDebouncedValue(search, 300);

  const fetchHistorial = async (options?: { active?: () => boolean }) => {
    const data = await invoke<HistorialTraspasosPage>('get_historial_traspasos_page', {
      page: pendientesPage,
      pageSize: pendientesPageSize,
      estado: 'EN_TRANSITO',
    });
    if (options?.active && !options.active()) return;
    setHistorial(data.rows);
    setPendientesTotalRows(data.total);
  };

  useEffect(() => {
    let active = true;
    fetchHistorial({ active: () => active }).catch((error) => {
      if (active) console.error('Error historial traspasos:', error);
    });
    return () => {
      active = false;
    };
  }, [pendientesPage, pendientesPageSize]);

  useEffect(() => {
    let active = true;
    invoke<typeof sucursales>('get_sucursales_para_traspaso')
      .then((data) => {
        if (active) setSucursalesDestino(data);
      })
      .catch((error) => {
        console.error('Error cargando sucursales destino:', error);
        if (active) setSucursalesDestino([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!destinoId && sucursalesDestino.length > 0) {
      const firstDifferent = sucursalesDestino.find((s) => s.id !== (user?.sucursalId ?? ''));
      setDestinoId(firstDifferent?.id ?? '');
    }
  }, [destinoId, sucursalesDestino, user?.sucursalId]);

  useEffect(() => {
    const query = searchDebounced.trim();
    if (!origenId || query.length <= 2) {
      setProductosBusqueda([]);
      return;
    }
    let active = true;
    invoke<ProductoInventario[]>('buscar_productos_por_sucursal', { sucursalId: origenId, query })
      .then((data) => {
        if (active) setProductosBusqueda(data);
      })
      .catch((error) => {
        console.error('Error productos origen:', error);
        if (active) setProductosBusqueda([]);
      });
    return () => {
      active = false;
    };
  }, [origenId, searchDebounced]);

  useEffect(() => {
    setDetalle([]);
  }, [origenId]);

  const invalidSucursales = useMemo(
    () => !origenId || !destinoId || origenId === destinoId,
    [origenId, destinoId],
  );
  const detalleValido = detalle.every((row) => {
    const cantidad = row.cantidad.trim();
    return (
      QUANTITY_PATTERN.test(cantidad) &&
      Number(cantidad) > 0 &&
      Number(cantidad) <= row.stockDisponible
    );
  });

  const addProducto = (producto: ProductoInventario) => {
    if (detalle.some((row) => row.productoId === producto.id)) return;
    setDetalle((prev) => [
      ...prev,
      {
        productoId: producto.id,
        codigoProveedor: producto.codigoProveedor || producto.id,
        descripcion: producto.descripcion,
        marca: producto.marca,
        marcaId: producto.marcaId,
        categoria: producto.categoria,
        categoriaId: producto.categoriaId,
        unidad: producto.unidad,
        unidadId: producto.unidadId,
        stockDisponible: producto.stock,
        cantidad: '1',
      },
    ]);
  };

  const updateCantidad = (productoId: string, cantidad: string) => {
    setDetalle((prev) => prev.map((row) => (row.productoId === productoId ? { ...row, cantidad } : row)));
  };

  const removeRow = (productoId: string) => {
    setDetalle((prev) => prev.filter((row) => row.productoId !== productoId));
  };

  const clearForm = () => {
    setSearch('');
    setDetalle([]);
  };

  const handleConfirmar = async () => {
    if (loading) return;
    if (!user?.id) return;
    if (invalidSucursales) {
      showFeedback('Selecciona sucursal origen y destino distintas.', 'warning');
      return;
    }
    if (detalle.length === 0) {
      showFeedback('Agrega al menos un producto.', 'warning');
      return;
    }
    const invalidos = detalle.find(
      (row) =>
        !QUANTITY_PATTERN.test(row.cantidad.trim()) ||
        Number(row.cantidad) <= 0 ||
        Number(row.cantidad) > row.stockDisponible,
    );
    if (invalidos) {
      showFeedback(`Revisa la cantidad de ${invalidos.descripcion}. Debe ser mayor a cero, máximo 3 decimales y no superar stock.`, 'warning');
      return;
    }
    const excedidos = detalle.find((row) => Number(row.cantidad || 0) > row.stockDisponible);
    if (excedidos) {
      showFeedback(`Cantidad excedida para ${excedidos.descripcion}.`, 'warning');
      return;
    }

    const confirmed = await confirmAction({
      title: 'Registrar traspaso',
      message: `¿Confirmas enviar ${detalle.length} producto(s) a la sucursal destino? El stock saldrá de origen y quedará en tránsito.`,
      confirmText: 'Registrar',
    });
    if (!confirmed) return;

    setLoading(true);
    try {
      await invoke('registrar_traspaso', {
        traspaso: {
          id: crypto.randomUUID(),
          sucursalOrigenId: origenId,
          sucursalDestinoId: destinoId,
          usuarioId: user.id,
          fecha: new Date().toISOString(),
          detalles: detalle.map((row) => ({
            id: crypto.randomUUID(),
            productoId: row.productoId,
            cantidad: Number(row.cantidad || 0),
          })),
        },
      });
      showFeedback('Traspaso registrado en tránsito. La sucursal destino debe recibirlo para sumar inventario.');
      clearForm();
      setProductosBusqueda([]);
      await fetchHistorial();
    } catch (error) {
      showFeedback(`Error al registrar traspaso: ${error}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  const confirmarDisabled = loading || invalidSucursales || detalle.length === 0 || !detalleValido;

  const handleRecibirTraspaso = async (traspaso: HistorialTraspaso) => {
    if (!user?.id) return;
    const canReceive = user.role === 'SUPERADMIN' || user.sucursalId === traspaso.sucursalDestinoId;
    if (!canReceive) {
      showFeedback('Solo SUPERADMIN o la sucursal destino pueden recibir este traspaso.', 'warning');
      return;
    }

    const confirmed = await confirmAction({
      title: 'Recibir traspaso',
      message: `¿Confirmas recibir el traspaso #${traspaso.id}? El inventario de la sucursal destino se actualizará.`,
      confirmText: 'Recibir',
    });
    if (!confirmed) return;

    setReceivingId(traspaso.id);
    try {
      await invoke('recibir_traspaso', {
        input: {
          traspasoId: traspaso.id,
          usuarioRecibioId: user.id,
          fechaRecepcion: new Date().toISOString(),
          observacionesRecepcion: '',
        },
      });
      showFeedback('Traspaso recibido. El inventario de la sucursal destino fue actualizado.');
      await fetchHistorial();
    } catch (error) {
      showFeedback(`Error al recibir traspaso: ${error}`, 'error');
    } finally {
      setReceivingId(null);
    }
  };

  const detallePager = useLocalPagination(detalle);
  const pendientesTotalPages = Math.max(1, Math.ceil(pendientesTotalRows / pendientesPageSize));
  const pendientesFromRow = pendientesTotalRows === 0 ? 0 : pendientesPage * pendientesPageSize + 1;
  const pendientesToRow = Math.min((pendientesPage + 1) * pendientesPageSize, pendientesTotalRows);
  const setPendientesPageSize = (value: number) => {
    setPendientesPageSizeState(value);
    setPendientesPage(0);
  };

  const handleRefreshHistorial = async () => {
    setRefreshingHistorial(true);
    try {
      await fetchHistorial();
    } catch (error) {
      showFeedback(`Error al actualizar: ${error}`, 'error');
    } finally {
      setRefreshingHistorial(false);
    }
  };

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Traspaso entre Sucursales
        </Typography>
        <ModuleHelpButton moduleId="traspasos" />
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 2fr' } }}>
          <TextField select label="Sucursal origen" value={origenId} onChange={(e) => setOrigenId(e.target.value)} disabled={user?.role !== 'SUPERADMIN'}>
            {sucursales.filter((s) => user?.role === 'SUPERADMIN' || s.id === user?.sucursalId).map((sucursal) => (
              <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Sucursal destino"
            value={destinoId}
            onChange={(e) => setDestinoId(e.target.value)}
            error={Boolean(destinoId) && destinoId === origenId}
            helperText={destinoId === origenId ? 'Debe ser una sucursal distinta.' : ''}
          >
            {sucursalesDestino
              .filter((sucursal) => sucursal.id !== origenId)
              .map((sucursal) => (
              <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
            ))}
          </TextField>
          <Autocomplete
            options={productosBusqueda}
            value={null}
            getOptionLabel={(option) => option.descripcion}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options) => options}
            noOptionsText="Escribe al menos 3 caracteres para buscar coincidencias"
            inputValue={search}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') {
                setSearch('');
                setProductosBusqueda([]);
                return;
              }
              setSearch(value);
              if (reason !== 'input' || !value.trim()) {
                setProductosBusqueda([]);
              }
            }}
            onChange={(_, value) => {
              if (!value) return;
              addProducto(value);
              setSearch('');
              setProductosBusqueda([]);
            }}
            renderOption={(props, option) => {
              const { key, ...boxProps } = props;
              return (
                <Box component="li" key={key} {...boxProps} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <AvatarProductoTruper
                  codigo={option.codigoProveedor || option.id}
                  descripcion={option.descripcion}
                  sx={{ width: 40, height: 40 }}
                  hoverZoom
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 2 }}>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {option.descripcion}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {option.marca || 'Sin marca'}
                    </Typography>
                  </Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    Stock: {option.stock}
                  </Typography>
                </Box>
              </Box>
            );
          }}
          renderInput={(params) => (
              <TextField {...params} label="Buscar producto por descripción, código o clave" fullWidth />
            )}
          />
        </Box>
      </Paper>

      <BusinessTable
        showRowNumber
        rowNumberPage={detallePager.page}
        rowNumberPageSize={detallePager.pageSize}
        headers={[
          { label: '', width: 64, sx: { p: 1 } },
          { label: 'Descripción' },
          { label: 'Marca' },
          { label: 'Stock disponible' },
          { label: 'Cantidad a enviar' },
          { label: 'Acciones' },
        ]}
      >
        <TableBody>
              {detallePager.paginatedRows.map((row, index) => {
                const cantidad = Number(row.cantidad || 0);
                const invalidFormat = Boolean(row.cantidad) && !QUANTITY_PATTERN.test(row.cantidad.trim());
                const nonPositive = Boolean(row.cantidad) && cantidad <= 0;
                const exceeds = cantidad > row.stockDisponible;
                const hasError = invalidFormat || nonPositive || exceeds;
                return (
                  <TableRow
                    key={row.productoId}
                    hover
                    sx={{
                      '& > td': {
                        verticalAlign: 'middle',
                      },
                    }}
                  >
                    <RowNumberCell index={index} />
                    <TableCell sx={{ p: 1 }}>
                      <AvatarProductoTruper
                        codigo={row.codigoProveedor || row.productoId}
                        descripcion={row.descripcion}
                        hoverZoom
                      />
                    </TableCell>
                    <TableCell>{row.descripcion}</TableCell>
                    <TableCell>{row.marca || '-'}</TableCell>
                    <TableCell>{row.stockDisponible}</TableCell>
                    <TableCell sx={{ width: 168, py: 1.5 }}>
                      <TextField
                        type="number"
                        size="small"
                        value={row.cantidad}
                        onChange={(e) => updateCantidad(row.productoId, e.target.value)}
                        error={hasError}
                        sx={{ width: 132 }}
                        helperText={
                          hasError
                            ? invalidFormat || nonPositive
                            ? 'Mayor a 0, máximo 3 decimales.'
                            : exceeds
                              ? 'Supera stock disponible'
                              : undefined
                            : undefined
                        }
                        slotProps={{
                          htmlInput: {
                            min: 0,
                            step: '0.001',
                            max: row.stockDisponible,
                            inputMode: 'decimal',
                          },
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Button color="error" size="small" startIcon={<DeleteIcon />} onClick={() => removeRow(row.productoId)}>
                        Quitar
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {detalle.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} align="center">
                    <EmptyState icon={<SwapHorizOutlined />} title="Agrega productos para preparar el traspaso." />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
        page={detallePager.page}
          pageSize={detallePager.pageSize}
          totalPages={detallePager.totalPages}
          totalRows={detallePager.totalRows}
          fromRow={detallePager.fromRow}
          toRow={detallePager.toRow}
          canPreviousPage={detallePager.canPreviousPage}
          canNextPage={detallePager.canNextPage}
          onPreviousPage={detallePager.previousPage}
          onNextPage={detallePager.nextPage}
          onPageSizeChange={detallePager.setPageSize}
          rowLabel="productos"
        />

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
        <AsyncButton
          variant="contained"
          startIcon={<TraspasoIcon />}
          onClick={handleConfirmar}
          disabled={confirmarDisabled}
          loading={loading}
          loadingText="Registrando..."
        >
          Confirmar Traspaso
        </AsyncButton>
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mt: 3 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          sx={{ mb: 2, justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'center' } }}
        >
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Traspasos pendientes de recepción
            </Typography>
            <Typography variant="body2" color="text.secondary">
              La mercancía en tránsito no aparece en el inventario destino hasta confirmarse aquí.
            </Typography>
          </Box>
          <AsyncButton
            variant="outlined"
            size="small"
            onClick={handleRefreshHistorial}
            loading={refreshingHistorial}
            loadingText="Actualizando..."
          >
            Actualizar
          </AsyncButton>
        </Stack>

        <BusinessTable
          showRowNumber
          rowNumberPage={pendientesPage}
          rowNumberPageSize={pendientesPageSize}
          headers={[
            { label: 'Folio' },
            { label: 'Origen' },
            { label: 'Destino' },
            { label: 'Fecha salida' },
            { label: 'Registró' },
            { label: 'Estado' },
            { label: 'Acción' },
          ]}
        >
          <TableBody>
              {historial.map((traspaso, index) => {
                const canReceive = user?.role === 'SUPERADMIN' || user?.sucursalId === traspaso.sucursalDestinoId;
                return (
                  <TableRow key={traspaso.id} hover>
                    <RowNumberCell index={index} />
                    <TableCell>{traspaso.id.slice(0, 8)}</TableCell>
                    <TableCell>{traspaso.sucursalOrigenNombre}</TableCell>
                    <TableCell>{traspaso.sucursalDestinoNombre}</TableCell>
                    <TableCell>{new Date(traspaso.fecha).toLocaleString()}</TableCell>
                    <TableCell>{traspaso.usuarioNombre}</TableCell>
                    <TableCell>
                      <Chip label="En tránsito" color="warning" size="small" />
                    </TableCell>
                    <TableCell>
                      <AsyncButton
                        variant="contained"
                        size="small"
                        onClick={() => handleRecibirTraspaso(traspaso)}
                        disabled={!canReceive || Boolean(receivingId)}
                        loading={receivingId === traspaso.id}
                        loadingText="Recibiendo..."
                      >
                        Recibir
                      </AsyncButton>
                    </TableCell>
                  </TableRow>
                );
              })}
              {historial.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} align="center">
                    <EmptyState icon={<SwapHorizOutlined />} title="No hay traspasos pendientes." />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
        page={pendientesPage}
          pageSize={pendientesPageSize}
          totalPages={pendientesTotalPages}
          totalRows={pendientesTotalRows}
          fromRow={pendientesFromRow}
          toRow={pendientesToRow}
          canPreviousPage={pendientesPage > 0}
          canNextPage={pendientesPage + 1 < pendientesTotalPages}
          onPreviousPage={() => setPendientesPage((prev) => Math.max(0, prev - 1))}
          onNextPage={() => setPendientesPage((prev) => Math.min(pendientesTotalPages - 1, prev + 1))}
          onPageSizeChange={setPendientesPageSize}
          rowLabel="traspasos"
        />
      </Paper>

    </Box>
  );
}
