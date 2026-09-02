import { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Accordion, AccordionDetails, AccordionSummary, Autocomplete, Box, Button,
  Dialog, DialogActions, DialogContent, DialogTitle,
  TextField, Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Categoria, Marca, Proveedor, ProductoInventario, UnidadMedida } from '../../inventario/types';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface StockOtraSucursal {
  sucursal_id: string;
  sucursal_nombre: string;
  stock: number;
}

interface RegistrarProductoRapidoDialogProps {
  open: boolean;
  onClose: () => void;
  onProductoCreado: (producto: ProductoInventario) => void;
  sucursalId: string;
  scannedCode: string;
  productoGlobal: ProductoInventario | null;
}

export function RegistrarProductoRapidoDialog({
  open,
  onClose,
  onProductoCreado,
  sucursalId,
  scannedCode,
  productoGlobal,
}: RegistrarProductoRapidoDialogProps) {
  const { showFeedback } = useFeedback();
  const [loading, setLoading] = useState(false);
  const [otrasSucursales, setOtrasSucursales] = useState<StockOtraSucursal[]>([]);
  const [cargandoOtrasSucursales, setCargandoOtrasSucursales] = useState(false);

  // Catalog data
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [marcas, setMarcas] = useState<Marca[]>([]);
  const [unidades, setUnidades] = useState<UnidadMedida[]>([]);

  // Form fields
  const [codigoBarras, setCodigoBarras] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [precioVenta, setPrecioVenta] = useState('');
  const [stock, setStock] = useState('');
  const [costoConIva, setCostoConIva] = useState('');
  const [proveedor, setProveedor] = useState<Proveedor | null>(null);
  const [categoria, setCategoria] = useState<Categoria | null>(null);
  const [marca, setMarca] = useState<Marca | null>(null);
  const [unidad, setUnidad] = useState<UnidadMedida | null>(null);

  // Validation errors
  const [errors, setErrors] = useState<Record<string, string>>({});

  const loadCatalogos = useCallback(async () => {
    try {
      const [provs, cats, marcasData, unis] = await Promise.all([
        invoke<Proveedor[]>('get_proveedores'),
        invoke<Categoria[]>('get_categorias'),
        invoke<Marca[]>('get_marcas'),
        invoke<UnidadMedida[]>('get_unidades'),
      ]);
      setProveedores(provs);
      setCategorias(cats);
      setMarcas(marcasData);
      setUnidades(unis);
    } catch (err) {
      console.error('Error al cargar catálogos:', err);
    }
  }, []);

  // When dialog opens, load catalog and prefill form
  useEffect(() => {
    if (!open) return;
    setErrors({});
    setLoading(false);
    setCodigoBarras(productoGlobal?.codigoBarras || scannedCode);
    setDescripcion(productoGlobal?.descripcion || '');
    setPrecioVenta(productoGlobal?.precioVenta ? String(productoGlobal.precioVenta) : '');
    setStock('');
    setCostoConIva(productoGlobal?.precioCosto && productoGlobal.precioCosto > 0 ? String(productoGlobal.precioCosto) : '');
    setProveedor(null);
    setCategoria(null);
    setMarca(null);
    setUnidad(null);
    void loadCatalogos();
  }, [open, scannedCode, productoGlobal, loadCatalogos]);

  // After catalog data loads, pre-select matching values from productoGlobal
  useEffect(() => {
    if (!productoGlobal || proveedores.length === 0) return;

    const provMatch = proveedores.find((p) => p.id === productoGlobal.proveedorId);
    if (provMatch) setProveedor(provMatch);

    const catMatch = categorias.find((c) => c.id === productoGlobal.categoriaId);
    if (catMatch) setCategoria(catMatch);

    const marMatch = marcas.find((m) => m.id === productoGlobal.marcaId);
    if (marMatch) setMarca(marMatch);

    const uniMatch = unidades.find((u) => u.id === productoGlobal.unidadId);
    if (uniMatch) setUnidad(uniMatch);
  }, [productoGlobal, proveedores, categorias, marcas, unidades]);

  // Fetch stock from other branches when productoGlobal is available
  useEffect(() => {
    if (!productoGlobal || !sucursalId) return;
    let isMounted = true;
    setCargandoOtrasSucursales(true);
    invoke<StockOtraSucursal[]>('obtener_stock_otras_sucursales', {
      productoId: productoGlobal.id,
      sucursalId: sucursalId,
    })
      .then((data) => {
        if (isMounted) setOtrasSucursales(data);
      })
      .catch((err) => {
        console.error('Error al consultar stock en otras sucursales:', err);
      })
      .finally(() => {
        if (isMounted) setCargandoOtrasSucursales(false);
      });
    return () => {
      isMounted = false;
    };
  }, [productoGlobal, sucursalId]);

  const validate = useCallback((): boolean => {
    const errs: Record<string, string> = {};
    if (!descripcion.trim()) errs.descripcion = 'La descripción es obligatoria';
    if (!precioVenta || Number(precioVenta) <= 0) errs.precioVenta = 'El precio debe ser mayor a 0';
    if (!stock || Number(stock) <= 0) errs.stock = 'El stock inicial debe ser mayor a 0';
    if (!productoGlobal && !proveedor) errs.proveedor = 'Selecciona un proveedor';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }, [descripcion, precioVenta, stock, proveedor]);

  const handleSubmit = useCallback(async () => {
    if (!validate()) return;
    setLoading(true);
    try {
      const input = {
        id: productoGlobal?.id ?? undefined,
        codigoBarras: codigoBarras.trim(),
        descripcion: descripcion.trim(),
        precioVenta: Number(precioVenta),
        stock: Number(stock),
        proveedorId: proveedor?.id ?? undefined,
        costoSinIva: costoConIva ? Number(costoConIva) : undefined,
        categoriaId: categoria?.id ?? undefined,
        marcaId: marca?.id ?? undefined,
        unidadId: unidad?.id ?? undefined,
        sucursalId,
      };
      const result = await invoke<{ producto: ProductoInventario; esNuevo: boolean }>(
        'crear_producto_rapido_pos',
        { input },
      );
      showFeedback(
        result.esNuevo
          ? 'Producto creado y agregado al carrito.'
          : 'Existencia registrada y producto agregado al carrito.',
        'success',
      );
      onProductoCreado(result.producto);
      onClose();
    } catch (err) {
      console.error('Error al crear producto rápido:', err);
      showFeedback(`Error: ${err}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [
    validate, codigoBarras, descripcion, precioVenta, stock, proveedor,
    costoConIva, categoria, marca, unidad, sucursalId, productoGlobal,
    onProductoCreado, onClose, showFeedback,
  ]);

  const proveedorOptions = useMemo(() => proveedores, [proveedores]);
  const categoriaOptions = useMemo(() => categorias, [categorias]);
  const marcaOptions = useMemo(() => marcas, [marcas]);
  const unidadOptions = useMemo(() => unidades, [unidades]);
  const submitDisabled =
    loading ||
    !descripcion.trim() ||
    !precioVenta ||
    Number(precioVenta) <= 0 ||
    !stock ||
    Number(stock) <= 0 ||
    (!productoGlobal && !proveedor);

  useDialogHotkeys({
    open,
    disabled: submitDisabled,
    cancelDisabled: loading,
    onConfirm: () => void handleSubmit(),
    onCancel: onClose,
  });

  const title = productoGlobal
    ? 'Registrar existencia en sucursal'
    : 'Registrar producto nuevo';
  const stockLabel = productoGlobal ? 'Existencia actual *' : 'Stock inicial *';

  return (
    <Dialog open={open} onClose={loading ? undefined : onClose} maxWidth="sm" fullWidth disableRestoreFocus>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {!productoGlobal && (
            <Typography variant="body2" color="text.secondary">
              El código de barras escaneado no existe en el sistema. Completa los campos
              obligatorios para crear el producto y agregarlo al carrito.
            </Typography>
          )}
          {productoGlobal && (
            <Typography variant="body2" color="text.secondary">
              El producto existe en el catálogo. Captura la existencia actual y confirma el precio
              de venta para agregarlo al carrito.
            </Typography>
          )}

          {productoGlobal && otrasSucursales.length > 0 && (
            <Accordion
              disableGutters
              elevation={0}
              sx={{
                border: '1px solid',
                borderColor: 'divider',
                '&:before': { display: 'none' },
              }}
            >
              <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                <Typography variant="body2" color="text.secondary">
                  Stock en otras sucursales ({otrasSucursales.length})
                </Typography>
              </AccordionSummary>
              <AccordionDetails sx={{ pt: 0 }}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                  {otrasSucursales.map((s) => (
                    <Box
                      key={s.sucursal_id}
                      sx={{ display: 'flex', justifyContent: 'space-between' }}
                    >
                      <Typography variant="body2">{s.sucursal_nombre}</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {s.stock} pzas
                      </Typography>
                    </Box>
                  ))}
                </Box>
              </AccordionDetails>
            </Accordion>
          )}
          {productoGlobal && !cargandoOtrasSucursales && otrasSucursales.length === 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
              Sin stock disponible en otras sucursales.
            </Typography>
          )}

          {productoGlobal && (
            <Box sx={{ display: 'flex', justifyContent: 'center', my: 1 }}>
              <AvatarProductoTruper
                codigo={productoGlobal.codigoProveedor || productoGlobal.id}
                descripcion={productoGlobal.descripcion}
                sx={{ width: 100, height: 100, fontSize: '2rem' }}
                hoverZoom
              />
            </Box>
          )}

          <TextField
            label="Código de barras"
            value={codigoBarras}
            onChange={(e) => setCodigoBarras(e.target.value)}
            fullWidth
          />

          <TextField
            label="Descripción *"
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
            error={!!errors.descripcion}
            helperText={errors.descripcion}
            fullWidth
            autoFocus={!productoGlobal}
          />

          <Box sx={{ display: 'flex', gap: 2 }}>
            <TextField
              label="Precio de venta (con IVA) *"
              type="number"
              value={precioVenta}
              onChange={(e) => setPrecioVenta(e.target.value)}
              error={!!errors.precioVenta}
              helperText={errors.precioVenta}
              slotProps={{ htmlInput: { min: 0, step: 0.01 } }}
              fullWidth
            />
            <TextField
              label={stockLabel}
              type="number"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              error={!!errors.stock}
              helperText={errors.stock}
              slotProps={{ htmlInput: { min: 0, step: 1 } }}
              fullWidth
              autoFocus={!!productoGlobal}
            />
          </Box>

          <TextField
            label="Costo (con IVA incluido)"
            type="number"
            value={costoConIva}
            onChange={(e) => setCostoConIva(e.target.value)}
            slotProps={{ htmlInput: { min: 0, step: 0.01 } }}
            fullWidth
          />

          <Autocomplete
            options={proveedorOptions}
            getOptionLabel={(o) => o.nombre}
            value={proveedor}
            onChange={(_, v) => setProveedor(v)}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Proveedor *"
                error={!!errors.proveedor}
                helperText={errors.proveedor}
              />
            )}
            fullWidth
          />

          <Box sx={{ display: 'flex', gap: 2 }}>
            <Autocomplete
              options={categoriaOptions}
              getOptionLabel={(o) => o.nombre}
              value={categoria}
              onChange={(_, v) => setCategoria(v)}
              renderInput={(params) => <TextField {...params} label="Categoría" />}
              sx={{ flex: 1 }}
            />
            <Autocomplete
              options={marcaOptions}
              getOptionLabel={(o) => o.nombre}
              value={marca}
              onChange={(_, v) => setMarca(v)}
              renderInput={(params) => <TextField {...params} label="Marca" />}
              sx={{ flex: 1 }}
            />
          </Box>

          <Autocomplete
            options={unidadOptions}
            getOptionLabel={(o) => o.nombre}
            value={unidad}
            onChange={(_, v) => setUnidad(v)}
            renderInput={(params) => <TextField {...params} label="Unidad de medida" />}
            fullWidth
          />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit" disabled={loading}>
          Cancelar
        </Button>
        <Button onClick={handleSubmit} variant="contained" disabled={submitDisabled}>
          {loading ? 'Guardando...' : 'Agregar al carrito'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
