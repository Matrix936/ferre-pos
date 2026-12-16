import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Autocomplete,
  Box,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { BuildCircle as AjusteIcon } from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { ProductoInventario } from '../types';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { etiquetaTipoAjuste } from '../../shared/utils/etiquetas';

const motivosSalida = [
  'Defecto de fábrica',
  'Daño por humedad',
  'Robo/Extravío',
  'Caducidad',
  'Ajuste por conteo físico',
  'Otro (especificar)',
];

const motivosEntrada = [
  'Sobrante en conteo físico',
  'Mercancía encontrada',
  'Corrección de captura',
  'Otro (especificar)',
];

const QUANTITY_PATTERN = /^\d+(\.\d{0,3})?$/;
type TipoMovimiento = 'MERMA' | 'AJUSTE_ENTRADA' | 'AJUSTE_SALIDA';

export function MermasAjustesView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const [selectedSucursalId, setSelectedSucursalId] = useState(user?.sucursalId ?? '');
  const [search, setSearch] = useState('');
  const [productos, setProductos] = useState<ProductoInventario[]>([]);
  const [loadingProductos, setLoadingProductos] = useState(false);
  const [productosError, setProductosError] = useState('');
  const [productoSeleccionado, setProductoSeleccionado] = useState<ProductoInventario | null>(null);
  const searchRequestRef = useRef(0);
  const [tipoMovimiento, setTipoMovimiento] = useState<TipoMovimiento>('MERMA');
  const [motivo, setMotivo] = useState(motivosSalida[0]);
  const [motivoOtro, setMotivoOtro] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [loading, setLoading] = useState(false);
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const sucursalTrabajo = isSuperAdmin ? selectedSucursalId : user?.sucursalId ?? '';
  const searchDebounced = useDebouncedValue(search, 300);
  const motivosDisponibles = tipoMovimiento === 'AJUSTE_ENTRADA' ? motivosEntrada : motivosSalida;
  const motivoFinal = motivo === 'Otro (especificar)' ? motivoOtro.trim() : motivo.trim();
  const cantidadValida =
    QUANTITY_PATTERN.test(cantidad.trim()) &&
    Number(cantidad) > 0 &&
    (
      tipoMovimiento === 'AJUSTE_ENTRADA' ||
      !productoSeleccionado ||
      Number(cantidad) <= productoSeleccionado.stock
    );

  useEffect(() => {
    if (!selectedSucursalId && sucursales.length > 0) {
      setSelectedSucursalId(user?.sucursalId || sucursales[0].id);
    }
  }, [selectedSucursalId, sucursales, user?.sucursalId]);

  useEffect(() => {
    const query = searchDebounced.trim();
    if (!sucursalTrabajo || query.length <= 2) {
      searchRequestRef.current += 1;
      setProductos([]);
      setLoadingProductos(false);
      setProductosError('');
      return;
    }
    let active = true;
    const requestId = searchRequestRef.current + 1;
    searchRequestRef.current = requestId;
    setLoadingProductos(true);
    setProductosError('');
    invoke<ProductoInventario[]>('buscar_productos_por_sucursal', { sucursalId: sucursalTrabajo, query })
      .then((data) => {
        if (active && searchRequestRef.current === requestId) {
          setProductos(data);
        }
      })
      .catch((error) => {
        console.error('Error productos:', error);
        if (active && searchRequestRef.current === requestId) {
          setProductos([]);
          setProductosError(`No se pudo cargar la lista de productos: ${String(error)}`);
        }
      })
      .finally(() => {
        if (active && searchRequestRef.current === requestId) {
          setLoadingProductos(false);
        }
      });
    return () => {
      active = false;
    };
  }, [sucursalTrabajo, searchDebounced]);

  const clearForm = () => {
    searchRequestRef.current += 1;
    setProductoSeleccionado(null);
    setSearch('');
    setProductos([]);
    setLoadingProductos(false);
    setProductosError('');
    setCantidad('');
    setTipoMovimiento('MERMA');
    setMotivo(motivosSalida[0]);
    setMotivoOtro('');
  };

  const handleRegistrar = async () => {
    if (!user?.id || !sucursalTrabajo || !productoSeleccionado?.id) {
      showFeedback('Completa sucursal y producto.', 'warning');
      return;
    }
    if (!cantidadValida) {
      showFeedback('La cantidad debe ser mayor a cero, máximo 3 decimales y no superar stock si es salida.', 'warning');
      return;
    }
    const qty = Number(cantidad || 0);
    if (tipoMovimiento !== 'AJUSTE_ENTRADA' && productoSeleccionado && qty > productoSeleccionado.stock) {
      showFeedback('La cantidad supera el stock disponible.', 'warning');
      return;
    }

    if (!motivoFinal) {
      showFeedback('Especifica el motivo del ajuste.', 'warning');
      return;
    }

    const confirmed = await confirmAction({
      title: 'Registrar ajuste de inventario',
      message: `¿Confirmas registrar ${etiquetaTipoAjuste(tipoMovimiento).toLowerCase()} por ${qty} pieza(s) de "${productoSeleccionado.descripcion}"? El stock se actualizará inmediatamente.`,
      confirmText: 'Registrar',
      confirmColor: tipoMovimiento === 'AJUSTE_ENTRADA' ? 'primary' : 'warning',
    });
    if (!confirmed) return;

    setLoading(true);
    try {
      await invoke('registrar_merma_ajuste', {
        movimiento: {
          id: crypto.randomUUID(),
          productoId: productoSeleccionado.id,
          sucursalId: sucursalTrabajo,
          usuarioId: user.id,
          cantidad: qty,
          tipoMovimiento,
          motivo: motivoFinal,
          fecha: new Date().toISOString(),
        },
      });
      showFeedback('Ajuste registrado correctamente.');
      clearForm();
    } catch (error) {
      showFeedback(`Error al registrar ajuste: ${error}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Registro de Merma y Ajustes
        </Typography>
        <ModuleHelpButton moduleId="mermas_ajustes" />
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 2fr' } }}>
          {isSuperAdmin ? (
            <TextField select label="Sucursal" value={selectedSucursalId} onChange={(e) => {
              setSelectedSucursalId(e.target.value);
              setProductoSeleccionado(null);
              setProductos([]);
              setSearch('');
            }}>
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
              ))}
            </TextField>
          ) : (
            <TextField label="Sucursal" value={sucursales.find((s) => s.id === sucursalTrabajo)?.nombre || ''} disabled />
          )}
          <Autocomplete
            options={productos}
            value={productoSeleccionado}
            loading={loadingProductos}
            loadingText="Buscando productos..."
            getOptionLabel={(option) => option.descripcion}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            filterOptions={(options) => options}
            noOptionsText={
              search.trim().length <= 2
                ? 'Escribe al menos 3 caracteres para buscar coincidencias'
                : 'No se encontraron productos'
            }
            inputValue={search}
            onInputChange={(_, value, reason) => {
              if (reason === 'reset') {
                return;
              }
              setSearch(value);
              if (reason === 'input') {
                setProductoSeleccionado(null);
                setProductosError('');
              }
              if (reason === 'clear' || !value.trim()) {
                setProductoSeleccionado(null);
                setProductos([]);
                setProductosError('');
              }
            }}
            onChange={(_, value) => {
              setProductoSeleccionado(value);
              setSearch(value?.descripcion ?? '');
              if (!value) setProductos([]);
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
                    Stock: {option.stock} {option.unidad || ''}
                  </Typography>
                </Box>
              </Box>
            );
          }}
          renderInput={(params) => (
              <TextField
                {...params}
                label="Buscar producto por descripción, código o clave"
                error={Boolean(productosError)}
                helperText={
                  productosError
                    ? productosError
                    : productoSeleccionado
                      ? ' '
                      : 'Selecciona un producto válido de la lista.'
                }
                fullWidth
              />
            )}
          />
        </Box>
        {productosError && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {productosError}
          </Alert>
        )}
      </Paper>

      <Paper elevation={0} sx={{ p: 2.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: { xs: '1fr', md: 'minmax(220px, 260px) minmax(0, 1fr)' },
            alignItems: 'start',
          }}
        >
          <Box
            sx={{
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 2,
              p: 2,
              minHeight: 184,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 1.5,
              bgcolor: 'background.default',
              gridColumn: { xs: '1 / -1', md: '1' },
            }}
          >
            <AvatarProductoTruper
              codigo={productoSeleccionado?.codigoProveedor || productoSeleccionado?.id || ''}
              descripcion={productoSeleccionado?.descripcion || 'Producto'}
              sx={{ width: 92, height: 92 }}
              hoverZoom
            />
            <Box sx={{ textAlign: 'center' }}>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {productoSeleccionado?.descripcion || 'Sin producto seleccionado'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {productoSeleccionado
                  ? `${productoSeleccionado.marca || 'Sin marca'}${productoSeleccionado.unidad ? ` · ${productoSeleccionado.unidad}` : ''}`
                  : 'Selecciona un producto para ajustar inventario'}
              </Typography>
            </Box>
          </Box>

          <Box
            sx={{
              display: 'grid',
              gap: 2,
              gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
              alignItems: 'start',
              '& .MuiTextField-root': {
                minWidth: 0,
              },
            }}
          >
            <TextField
              label="Stock actual"
              value={
                productoSeleccionado
                  ? `${productoSeleccionado.stock} ${productoSeleccionado.unidad || ''}`.trim()
                  : ''
              }
              disabled
              fullWidth
            />

            <TextField
              select
              label="Tipo de movimiento"
              value={tipoMovimiento}
              onChange={(e) => {
                const nextTipo = e.target.value as TipoMovimiento;
                setTipoMovimiento(nextTipo);
                const nextMotivos = nextTipo === 'AJUSTE_ENTRADA' ? motivosEntrada : motivosSalida;
                if (!nextMotivos.includes(motivo)) {
                  setMotivo(nextMotivos[0]);
                  setMotivoOtro('');
                }
              }}
              fullWidth
            >
              <MenuItem value="MERMA">Merma</MenuItem>
              <MenuItem value="AJUSTE_SALIDA">Ajuste de salida</MenuItem>
              <MenuItem value="AJUSTE_ENTRADA">Ajuste de entrada</MenuItem>
            </TextField>

            <TextField
              label="Cantidad"
              type="number"
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              error={Boolean(cantidad) && !cantidadValida}
              helperText={
                Boolean(cantidad) && !cantidadValida
                  ? 'Mayor a 0, máximo 3 decimales y no debe superar stock en salidas.'
                  : tipoMovimiento === 'AJUSTE_ENTRADA'
                    ? 'Entrada por conteo físico o corrección autorizada.'
                    : 'Salida de inventario por pérdida, daño o corrección.'
              }
              fullWidth
              slotProps={{ htmlInput: { min: 0, step: '0.001', inputMode: 'decimal' } }}
            />

            <TextField
              select
              label="Motivo"
              value={motivo}
              onChange={(e) => {
                setMotivo(e.target.value);
                if (e.target.value !== 'Otro (especificar)') {
                  setMotivoOtro('');
                }
              }}
              fullWidth
            >
              {motivosDisponibles.map((item) => (
                <MenuItem key={item} value={item}>{item}</MenuItem>
              ))}
            </TextField>
            {motivo === 'Otro (especificar)' && (
              <TextField
                label="Especificar motivo"
                value={motivoOtro}
                onChange={(e) => setMotivoOtro(e.target.value)}
                fullWidth
                sx={{ gridColumn: { xs: '1', md: '1 / -1' } }}
              />
            )}
          </Box>
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2.5 }}>
          <AsyncButton
            variant="contained"
            startIcon={<AjusteIcon />}
            onClick={handleRegistrar}
            disabled={!productoSeleccionado?.id || !cantidadValida || !motivoFinal}
            loading={loading}
            loadingText="Registrando..."
            sx={{ minWidth: 220 }}
          >
            Registrar Ajuste
          </AsyncButton>
        </Box>
      </Paper>

    </Box>
  );
}
