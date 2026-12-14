import { memo, useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Autocomplete, Box, Chip, TextField, Typography } from '@mui/material';
import { SearchOff as SearchOffIcon } from '@mui/icons-material';
import { ProductoInventario } from '../../inventario/types';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { findProductoBySearchText } from '../../inventario/utils/productSearch';
import { formatMoney } from '../../utils/money';

export interface BuscadorProductosPOSHandle {
  /** Borra el texto de búsqueda (equivale al antiguo setBusqueda('')). */
  limpiarTexto: () => void;
  /** Borra el texto y las sugerencias (setBusqueda('') + setOpcionesBusqueda([])). */
  limpiar: () => void;
  /** Indica si el campo tiene texto. */
  tieneTexto: () => boolean;
}

interface BuscadorProductosPOSProps {
  sucursalId: string;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Estado de carga compartido con la búsqueda de clientes del cobro (antes era el mismo estado). */
  bloqueadoExterno: boolean;
  onProductoSeleccionado: (producto: ProductoInventario) => void;
  /** Se llama cuando el texto no resuelve a un producto (misma ruta que el lector de códigos). */
  onSinCoincidencia: (codigo: string) => Promise<void>;
  onError: (mensaje: string) => void;
  ref?: Ref<BuscadorProductosPOSHandle>;
}

/**
 * Buscador de productos del POS. Vive aparte de NuevaVenta para que cada tecla solo
 * redibuje este componente y no el carrito completo (OT-032).
 */
function BuscadorProductosPOSBase({
  sucursalId,
  inputRef,
  bloqueadoExterno,
  onProductoSeleccionado,
  onSinCoincidencia,
  onError,
  ref,
}: BuscadorProductosPOSProps) {
  const [busqueda, setBusqueda] = useState('');
  const [opcionesBusqueda, setOpcionesBusqueda] = useState<ProductoInventario[]>([]);
  const [resolviendoBusquedaPropia, setResolviendoBusqueda] = useState(false);
  const [busquedaSearched, setBusquedaSearched] = useState(false);
  const resolviendoBusquedaLockRef = useRef(false);
  const busquedaRef = useRef(busqueda);
  busquedaRef.current = busqueda;
  const busquedaDebounced = useDebouncedValue(busqueda, 300);
  const resolviendoBusqueda = resolviendoBusquedaPropia || bloqueadoExterno;

  useImperativeHandle(
    ref,
    () => ({
      limpiarTexto: () => setBusqueda(''),
      limpiar: () => {
        setBusqueda('');
        setOpcionesBusqueda([]);
      },
      tieneTexto: () => Boolean(busquedaRef.current),
    }),
    [],
  );

  useEffect(() => {
    const q = busquedaDebounced.trim();
    if (!sucursalId || q.length <= 2) {
      setOpcionesBusqueda([]);
      return;
    }
    let active = true;
    setBusquedaSearched(false);
    invoke<ProductoInventario[]>('buscar_productos_por_sucursal', { sucursalId, query: q })
      .then((data) => {
        if (active) {
          setOpcionesBusqueda(data);
          setBusquedaSearched(true);
        }
      })
      .catch((error) => {
        console.error('Error buscando sugerencias:', error);
        if (active) {
          setOpcionesBusqueda([]);
          setBusquedaSearched(true);
        }
      });
    return () => {
      active = false;
    };
  }, [sucursalId, busquedaDebounced]);

  const resolveProductoBusqueda = async (rawValue: string) => {
    const query = rawValue.trim();
    if (!query || !sucursalId) return null;

    const normalizedQuery = query.toLowerCase();
    const exactLocalMatch = opcionesBusqueda.find(
      (item) =>
        item.codigoBarras.toLowerCase() === normalizedQuery ||
        item.codigoProveedor.toLowerCase() === normalizedQuery ||
        item.claveProducto.toLowerCase() === normalizedQuery ||
        item.id.toLowerCase() === normalizedQuery,
    );
    if (exactLocalMatch) return exactLocalMatch;

    if (query === busquedaDebounced.trim()) {
      const localMatch = findProductoBySearchText(opcionesBusqueda, query);
      if (localMatch) return localMatch;
    }

    const data = await invoke<ProductoInventario[]>('buscar_productos_por_sucursal', {
      sucursalId,
      query,
    });
    return (
      data.find(
        (item) =>
          item.codigoBarras.toLowerCase() === normalizedQuery ||
          item.codigoProveedor.toLowerCase() === normalizedQuery ||
          item.claveProducto.toLowerCase() === normalizedQuery ||
          item.id.toLowerCase() === normalizedQuery,
      ) ??
      findProductoBySearchText(data, query) ??
      null
    );
  };

  const handleAgregarDesdeBusqueda = async (rawValue: string) => {
    if (resolviendoBusquedaLockRef.current) return;
    if (resolviendoBusqueda) return;
    resolviendoBusquedaLockRef.current = true;
    setResolviendoBusqueda(true);
    try {
      const producto = await resolveProductoBusqueda(rawValue);
      if (!producto) {
        await onSinCoincidencia(rawValue);
        return;
      }
      onProductoSeleccionado(producto);
      setBusqueda('');
      setOpcionesBusqueda([]);
    } catch (error) {
      console.error('Error resolviendo producto:', error);
      onError(`Error al buscar producto: ${error}`);
    } finally {
      resolviendoBusquedaLockRef.current = false;
      setResolviendoBusqueda(false);
    }
  };

  return (
    <Autocomplete
      freeSolo
      options={opcionesBusqueda}
      getOptionLabel={(option) => (typeof option === 'string' ? option : option.descripcion)}
      filterOptions={(options) => options}
      loading={resolviendoBusqueda}
      open={busqueda.trim().length >= 3 && !resolviendoBusqueda && busquedaSearched}
      slotProps={{ listbox: { style: { maxHeight: 360 } } }}
      noOptionsText={
        busqueda.trim().length < 3 ? (
          'Escribe al menos 3 caracteres para buscar coincidencias'
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, py: 1 }}>
            <SearchOffIcon sx={{ fontSize: 28, opacity: 0.35 }} />
            <Typography variant="body2" sx={{ fontWeight: 600 }}>No se encontraron productos</Typography>
            <Typography variant="caption" color="text.secondary">
              Verifica el código o usa "Artículo diverso" si no está en catálogo.
            </Typography>
          </Box>
        )
      }
      inputValue={busqueda}
      onInputChange={(_, value, reason) => {
        if (reason === 'input') {
          setBusqueda(value);
          if (!value.trim()) {
            setOpcionesBusqueda([]);
          }
          return;
        }
        // reason === 'reset' | 'setValue' — Autocomplete interno,
        // no hay que pelear el estado controlado
        setOpcionesBusqueda([]);
      }}
      onChange={(_, value) => {
        if (!value) return;
        if (typeof value === 'string') {
          void handleAgregarDesdeBusqueda(value);
          return;
        }
        onProductoSeleccionado(value);
        setBusqueda('');
        setOpcionesBusqueda([]);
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
            <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 2, alignItems: 'center' }}>
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {option.descripcion}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {option.marca || 'Sin marca'}
                </Typography>
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {option.nombrePromo && option.precioOriginal ? (
                  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <Chip
                      label={option.nombrePromo}
                      color="success"
                      size="small"
                      sx={{ height: 20, borderRadius: '6px', fontWeight: 700 }}
                    />
                    {(option.promocionesActivas ?? [])
                      .filter((nombre) => nombre && nombre !== option.nombrePromo)
                      .slice(0, 2)
                      .map((nombre) => (
                        <Chip
                          key={`${option.id}-${nombre}`}
                          label={nombre}
                          color="success"
                          variant="outlined"
                          size="small"
                          sx={{ height: 20, borderRadius: '6px', fontWeight: 700 }}
                        />
                      ))}
                    <Box component="span" sx={{ color: 'text.secondary', textDecoration: 'line-through', fontWeight: 500 }}>
                      {formatMoney(option.precioOriginal)}
                    </Box>
                    <Box component="span">{formatMoney(option.precioVenta)}</Box>
                  </Box>
                ) : (
                  <>{formatMoney(option.precioVenta)}</>
                )}
              </Typography>
            </Box>
          </Box>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          fullWidth
          size="medium"
          label="Buscar producto"
          placeholder="Descripción, código de barras, código proveedor o clave"
          autoFocus
          inputRef={inputRef}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && busqueda.trim()) {
              const highlightedOption = (event.target as HTMLInputElement).getAttribute('aria-activedescendant');
              if (highlightedOption) {
                return;
              }
              event.preventDefault();
              void handleAgregarDesdeBusqueda(busqueda);
            }
          }}
          helperText="F2 enfoca este campo. Enter agrega solo productos válidos."
        />
      )}
    />
  );
}

export const BuscadorProductosPOS = memo(BuscadorProductosPOSBase);
