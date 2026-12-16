import { ReactNode, useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Tab,
  Tabs,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Add as AddIcon, CloudUpload as CloudUploadIcon, Edit as EditIcon, Inventory2Outlined, Save as SaveIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { AsistenteCatalogoTruper } from '../../config/views/ImportadorLegacyArticulosView';
import { ProductoCatalogo } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { TableActions } from '../../shared/components/TableActions';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDirty } from '../../shared/hooks/useDirty';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';


interface ProductoCatalogoPage {
  rows: ProductoCatalogo[];
  total: number;
}

function ProductoTabPanel({ value, index, children }: { value: number; index: number; children: ReactNode }) {
  if (value !== index) return null;
  return <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2.5 }}>{children}</Box>;
}

const filterByText = <T,>(items: T[], inputValue: string, getText: (item: T) => string) => {
  const query = inputValue.trim().toLowerCase();
  if (query.length < 2) return [];
  return items
    .filter((item) => getText(item).toLowerCase().includes(query))
    .slice(0, 20);
};

const stripIncludedIva = (value: number) => {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Number((numeric / 1.16).toFixed(2));
};

const emptyProduct = (): ProductoCatalogo => ({
  id: crypto.randomUUID(),
  codigoBarras: '',
  codigoProveedor: '',
  proveedorId: '',
  claveProducto: '',
  descripcion: '',
  marca: '',
  categoria: '',
  unidad: '',
  marcaId: '',
  categoriaId: '',
  unidadId: '',
  precioCosto: 0,
  precioVenta: 0,
  precioBase: 0,
  precioMinimoVenta: 0,
  precioPublicoConIva: 0,
  satClaveProdServ: '',
  satClaveUnidad: '',
  precioMedioMayoreoConIva: 0,
  precioMayoreoConIva: 0,
  precioDistribuidorConIva: 0,
  precioPublicoSinIva: 0,
  precioMedioMayoreoSinIva: 0,
  precioMayoreoSinIva: 0,
  precioDistribuidorSinIva: 0,
  mayoreoApartir: 0,
  cajaInner: 0,
  cajaMaster: 0,
  aGranel: false,
  noEnCatalogo: false,
  ventasNegativas: false,
  requiereTrazabilidad: false,
  caducidad: null,
  descripcionCatalogo: '',
  unidadCompra: '',
  unidadVenta: '',
  factorConversion: 1,
  margenMercado: '',
  esAltaRotacion: false,
  pesoKg: 0,
  volumenCm3: 0,
  familiaCodigo: '',
  familiaDescripcion: '',
});

export function ProductosView() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const { proveedores, marcas, categorias, unidades } = useCatalogos();
  const [openImportTruper, setOpenImportTruper] = useState(false);
  const [productos, setProductos] = useState<ProductoCatalogo[]>([]);
  const [search, setSearch] = useState('');
  // OT-036: filtros con los que se obtuvo la página mostrada, para el mensaje de lista vacía.
  const [filtrosAplicados, setFiltrosAplicados] = useState({ query: '', catalogStatus: 'TODOS' });
  const [catalogStatus, setCatalogStatus] = useState<'TODOS' | 'ACTIVOS' | 'FUERA'>('TODOS');
  const [open, setOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [producto, setProducto] = useState<ProductoCatalogo>(emptyProduct);
  const [proveedorBusqueda, setProveedorBusqueda] = useState('');
  const [marcaBusqueda, setMarcaBusqueda] = useState('');
  const [categoriaBusqueda, setCategoriaBusqueda] = useState('');
  const [unidadBusqueda, setUnidadBusqueda] = useState('');
  const [unidadVentaBusqueda, setUnidadVentaBusqueda] = useState('');
  const [initialSnapshot, setInitialSnapshot] = useState<ProductoCatalogo | null>(null);
  const [warning, setWarning] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [productoTab, setProductoTab] = useState(0);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSizeState] = useState(10);
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const debouncedSearch = useDebouncedValue(search, 250);

  const fetchProductos = async (options?: { active?: () => boolean }) => {
    setLoadingRows(true);
    try {
      const query = debouncedSearch.trim();
      const data = await invoke<ProductoCatalogoPage>('get_productos_catalogo_page', {
        query,
        catalogStatus,
        page,
        pageSize,
      });
      if (options?.active && !options.active()) return;
      setProductos(data.rows);
      setTotalRows(data.total);
      setFiltrosAplicados({ query, catalogStatus });
    } finally {
      if (!options?.active || options.active()) setLoadingRows(false);
    }
  };

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, catalogStatus]);

  useEffect(() => {
    let active = true;
    fetchProductos({ active: () => active }).catch((error) => {
      if (active) {
        console.error('Error productos catálogo:', error);
        setLoadingRows(false);
      }
    });
    return () => {
      active = false;
    };
  }, [debouncedSearch, catalogStatus, page, pageSize]);

  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const fromRow = totalRows === 0 ? 0 : page * pageSize + 1;
  const toRow = Math.min((page + 1) * pageSize, totalRows);
  const setPageSize = (value: number) => {
    setPageSizeState(value);
    setPage(0);
  };

  const proveedorSeleccionado = useMemo(
    () => proveedores.find((proveedor) => proveedor.id === producto.proveedorId) ?? null,
    [producto.proveedorId, proveedores],
  );
  const marcaSeleccionada = useMemo(
    () => marcas.find((marca) => marca.id === producto.marcaId) ?? null,
    [marcas, producto.marcaId],
  );
  const categoriaSeleccionada = useMemo(
    () => categorias.find((categoria) => categoria.id === producto.categoriaId) ?? null,
    [categorias, producto.categoriaId],
  );
  const unidadSeleccionada = useMemo(
    () => unidades.find((unidad) => unidad.id === producto.unidadId) ?? null,
    [producto.unidadId, unidades],
  );
  const unidadVentaSeleccionada = useMemo(() => {
    const nombreVenta = (producto.unidadVenta || '').trim();
    if (!nombreVenta) return null;
    if (nombreVenta.toLowerCase() === (producto.unidad || '').trim().toLowerCase() && Number(producto.factorConversion || 1) === 1) {
      return null;
    }
    return unidades.find((unidad) => unidad.nombre.toLowerCase() === nombreVenta.toLowerCase()) ?? null;
  }, [producto.factorConversion, producto.unidad, producto.unidadVenta, unidades]);
  const proveedoresFiltrados = useMemo(
    () => filterByText(proveedores, proveedorBusqueda, (option) => option.nombre),
    [proveedorBusqueda, proveedores],
  );
  const marcasFiltradas = useMemo(
    () => filterByText(marcas, marcaBusqueda, (option) => option.nombre),
    [marcaBusqueda, marcas],
  );
  const categoriasFiltradas = useMemo(
    () => filterByText(categorias, categoriaBusqueda, (option) => option.nombre),
    [categoriaBusqueda, categorias],
  );
  const unidadesFiltradas = useMemo(
    () => filterByText(unidades, unidadBusqueda, (option) => `${option.nombre} ${option.claveSat ?? ''}`),
    [unidadBusqueda, unidades],
  );
  const unidadesVentaFiltradas = useMemo(
    () => filterByText(unidades, unidadVentaBusqueda, (option) => `${option.nombre} ${option.claveSat ?? ''}`),
    [unidadVentaBusqueda, unidades],
  );

  const satClaveUnidadDerivada = unidadSeleccionada?.claveSat ?? '';
  const usaUnidadVentaAlterna = Boolean(
    unidadVentaSeleccionada && unidadSeleccionada && unidadVentaSeleccionada.id !== unidadSeleccionada.id,
  );
  const unidadBaseNombre = unidadSeleccionada?.nombre ?? producto.unidad.trim();

  const handleOpen = (item?: ProductoCatalogo) => {
    setWarning('');
    setEditMode(Boolean(item));
    setProducto(item ? { ...item } : emptyProduct());
    setProveedorBusqueda(
      item ? proveedores.find((proveedor) => proveedor.id === item.proveedorId)?.nombre ?? '' : '',
    );
    setMarcaBusqueda(item?.marca ?? '');
    setCategoriaBusqueda(item?.categoria ?? '');
    setUnidadBusqueda(item?.unidad ?? '');
    setUnidadVentaBusqueda(item?.unidadVenta && item.unidadVenta !== item.unidad ? item.unidadVenta : '');
    setInitialSnapshot(item ? { ...item } : null);
    setProductoTab(0);
    setOpen(true);
  };

  const update = <K extends keyof ProductoCatalogo>(key: K, value: ProductoCatalogo[K]) => {
    setProducto((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    if (saving) return;
    if (!producto.proveedorId.trim()) {
      setWarning('Selecciona un proveedor válido.');
      return;
    }
    if (usaUnidadVentaAlterna && Number(producto.factorConversion || 0) <= 0) {
      setProductoTab(0);
      setWarning('Captura un factor de conversión mayor a cero para la unidad de venta.');
      return;
    }
    const preciosMayoreo = [producto.precioMedioMayoreoConIva, producto.precioMayoreoConIva, producto.precioDistribuidorConIva]
      .map((value) => Number(value || 0))
      .filter((value) => value > 0);
    if (Number(producto.mayoreoApartir || 0) > 0 && preciosMayoreo.length === 0) {
      setProductoTab(1);
      setWarning('Captura al menos un Precio mayoreo. "Mayoreo a partir de" solo define la cantidad mínima, no el precio especial.');
      return;
    }
    if (Number(producto.precioVenta || 0) <= 0) {
      setProductoTab(1);
      setWarning('Captura un Precio público (con IVA) mayor a cero para dejar listo el catálogo maestro.');
      return;
    }
    const confirmed = await confirmAction({
      title: editMode ? 'Actualizar producto' : 'Crear producto',
      message: `¿Confirmas ${editMode ? 'actualizar' : 'crear'} el producto "${producto.descripcion.trim()}"?`,
      confirmText: editMode ? 'Actualizar' : 'Crear',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      const unidadBase = unidadSeleccionada?.nombre?.trim() || producto.unidad.trim();
      const unidadVenta = unidadVentaSeleccionada?.nombre?.trim() || unidadBase;
      const factorConversion = usaUnidadVentaAlterna
        ? Number(producto.factorConversion || 1)
        : 1;
      const precioCosto = Number(producto.precioCosto || 0);
      const precioVenta = Number(producto.precioVenta || 0);
      const precioPublicoConIva = Number(producto.precioPublicoConIva || precioVenta || 0);
      const precioMedioMayoreoConIva = Number(producto.precioMedioMayoreoConIva || 0);
      const precioMayoreoConIva = Number(producto.precioMayoreoConIva || 0);
      const precioDistribuidorConIva = Number(producto.precioDistribuidorConIva || 0);
      const payload = {
        ...producto,
        codigoBarras: producto.codigoBarras.trim(),
        codigoProveedor: producto.codigoProveedor.trim(),
        proveedorId: producto.proveedorId.trim(),
        claveProducto: producto.claveProducto.trim(),
        descripcion: producto.descripcion.trim(),
        marca: producto.marca.trim(),
        marcaId: producto.marcaId.trim(),
        categoria: producto.categoria.trim(),
        categoriaId: producto.categoriaId.trim(),
        unidad: unidadBase,
        unidadId: producto.unidadId.trim(),
        unidadCompra: unidadBase,
        unidadVenta,
        factorConversion,
        satClaveProdServ: producto.satClaveProdServ.trim().toUpperCase(),
        satClaveUnidad: (satClaveUnidadDerivada || 'H87').trim().toUpperCase(),
        precioCosto,
        costoPromedio: precioCosto > 0 ? precioCosto : 0,
        precioVenta,
        precioBase: Number(producto.precioBase || precioPublicoConIva || precioVenta || 0),
        precioMinimoVenta: Number(producto.precioMinimoVenta || 0),
        precioPublicoConIva,
        precioMedioMayoreoConIva,
        precioMayoreoConIva,
        precioDistribuidorConIva,
        precioPublicoSinIva: stripIncludedIva(precioPublicoConIva),
        precioMedioMayoreoSinIva: stripIncludedIva(precioMedioMayoreoConIva),
        precioMayoreoSinIva: stripIncludedIva(precioMayoreoConIva),
        precioDistribuidorSinIva: stripIncludedIva(precioDistribuidorConIva),
        mayoreoApartir: Number(producto.mayoreoApartir || 0),
        cajaInner: Number(producto.cajaInner || 0),
        cajaMaster: Number(producto.cajaMaster || 0),
        aGranel: Boolean(producto.aGranel),
        noEnCatalogo: Boolean(producto.noEnCatalogo),
        ventasNegativas: Boolean(producto.ventasNegativas),
        requiereTrazabilidad: Boolean(producto.requiereTrazabilidad),
        caducidad: producto.caducidad || null,
        descripcionCatalogo: producto.descripcionCatalogo?.trim() ?? '',
        margenMercado: String(producto.margenMercado ?? '0').trim(),
        esAltaRotacion: Boolean(producto.esAltaRotacion),
        pesoKg: Number(producto.pesoKg || 0),
        volumenCm3: Number(producto.volumenCm3 || 0),
        familiaCodigo: producto.familiaCodigo?.trim() ?? '',
        familiaDescripcion: producto.familiaDescripcion?.trim() ?? '',
      };
      if (editMode) {
        await invoke('update_producto_catalogo', { productoId: producto.id, producto: payload });
      } else {
        await invoke('create_producto_catalogo', { producto: payload });
      }
      setOpen(false);
      await fetchProductos();
      showFeedback(editMode ? 'Producto actualizado correctamente.' : 'Producto creado correctamente.');
    } catch (error) {
      showFeedback(`Error al guardar: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const hasChanges = useDirty(producto as unknown as Record<string, unknown>, initialSnapshot as unknown as Record<string, unknown> | null);
  const productoSaveDisabled =
    saving ||
    !producto.descripcion.trim() ||
    !producto.proveedorId.trim() ||
    !producto.marcaId.trim() ||
    !producto.categoriaId.trim() ||
    !producto.unidadId.trim() ||
    !producto.satClaveProdServ.trim() ||
    Number(producto.precioVenta || 0) <= 0 ||
    (editMode && !hasChanges);

  const closeProductoDialog = () => {
    setOpen(false);
    setWarning('');
  };
  useDialogHotkeys({
    open,
    disabled: productoSaveDisabled,
    cancelDisabled: saving,
    onConfirm: handleSave,
    onCancel: closeProductoDialog,
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, gap: 2, flexWrap: 'wrap' }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Productos</Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <ModuleHelpButton moduleId="productos" />
          {isSuperAdmin && (
            <Button
              variant="outlined"
              startIcon={<CloudUploadIcon />}
              onClick={() => setOpenImportTruper(true)}
            >
              Importar catálogo Truper
            </Button>
          )}
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => handleOpen()} disableElevation>
            Nuevo producto
          </Button>
        </Box>
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box
          sx={{
            display: 'flex',
            gap: 2,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <Box sx={{ flex: '1 1 360px', minWidth: { xs: '100%', sm: 320 } }}>
            <TextField
              label="Buscar producto"
              placeholder="Descripción, código, clave, marca o DUN-14"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              fullWidth
            />
          </Box>
          <Box sx={{ width: { xs: '100%', sm: 220 } }}>
            <TextField
              select
              label="Estado de catálogo"
              value={catalogStatus}
              onChange={(event) => setCatalogStatus(event.target.value as 'TODOS' | 'ACTIVOS' | 'FUERA')}
              fullWidth
            >
              <MenuItem value="TODOS">Todos</MenuItem>
              <MenuItem value="ACTIVOS">En catálogo</MenuItem>
              <MenuItem value="FUERA">Fuera de catálogo</MenuItem>
            </TextField>
          </Box>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              height: 40,
              width: { xs: '100%', md: 'auto' },
              '& .MuiStack-root': {
                width: { xs: '100%', sm: 'auto' },
                alignItems: 'center',
              },
              '& .MuiButton-root': {
                height: 40,
                whiteSpace: 'nowrap',
              },
            }}
          >
            <TableActions
              filename="productos"
              rows={productos.map((item) => ({
                codigoProveedor: item.codigoProveedor,
                claveProducto: item.claveProducto,
                descripcion: item.descripcion,
                marca: item.marca,
                unidad: item.unidad,
                comercial: [
                  Number(item.mayoreoApartir || 0) > 0 ? 'Mayoreo' : '',
                  item.aGranel ? 'Granel' : '',
                  item.requiereTrazabilidad ? 'Trazable' : '',
                  item.ventasNegativas ? 'Venta sin existencia' : '',
                  item.noEnCatalogo ? 'Fuera de catálogo' : '',
                ].filter(Boolean).join(', ') || '-',
                satProducto: item.satClaveProdServ,
                satUnidad: item.satClaveUnidad,
              }))}
              columns={[
                { key: 'codigoProveedor', label: 'Código proveedor' },
                { key: 'claveProducto', label: 'Clave' },
                { key: 'descripcion', label: 'Descripción' },
                { key: 'marca', label: 'Marca' },
                { key: 'unidad', label: 'Unidad' },
                { key: 'comercial', label: 'Comercial' },
                { key: 'satProducto', label: 'SAT Producto' },
                { key: 'satUnidad', label: 'SAT Unidad' },
              ]}
            />
          </Box>
        </Box>
      </Paper>

      {loadingRows && <LinearProgress />}
      <BusinessTable
        showRowNumber
        rowNumberPage={page}
        rowNumberPageSize={pageSize}
        headers={[
          { label: 'Foto' },
          { label: 'Código proveedor' },
          { label: 'Clave' },
          { label: 'Descripción' },
          { label: 'Marca' },
          { label: 'Unidad' },
          { label: 'Caja Inner' },
          { label: 'Caja Master' },
          { label: 'Comercial' },
          { label: 'Clave SAT' },
          { label: 'Peso (kg)', align: 'right' },
          { label: 'Vol. (cm³)', align: 'right' },
          { label: 'Margen', align: 'right' },
          { label: 'Acciones' },
        ]}
        minWidth={900}
      >
        <TableBody>
              {productos.map((item, index) => (
                <TableRow
                  key={item.id}
                  hover
                  sx={{
                    '& > .MuiTableCell-root': {
                      textAlign: 'center',
                      verticalAlign: 'middle',
                    },
                  }}
                >
                  <RowNumberCell index={index} />
                  <TableCell align="center" sx={{ p: 1 }}>
                    <AvatarProductoTruper codigo={item.codigoProveedor} descripcion={item.descripcion} hoverZoom />
                  </TableCell>
                  <TableCell align="center">{item.codigoProveedor || '-'}</TableCell>
                  <TableCell align="center">{item.claveProducto || '-'}</TableCell>
                  <TableCell align="center">{item.descripcion}</TableCell>
                  <TableCell align="center">{item.marca || '-'}</TableCell>
                  <TableCell align="center">{item.unidad || '-'}</TableCell>
                  <TableCell align="center">{item.cajaInner || '-'}</TableCell>
                  <TableCell align="center">{item.cajaMaster || '-'}</TableCell>
                  <TableCell align="center" sx={{ minWidth: 180 }}>
                    <Box
                      sx={{
                        minHeight: 28,
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        alignContent: 'center',
                        gap: 0.5,
                        flexWrap: 'wrap',
                        textAlign: 'center',
                        '& .MuiChip-label': {
                          textAlign: 'center',
                          width: '100%',
                        },
                        '& .MuiChip-root': {
                          justifyContent: 'center',
                          mx: 0,
                        },
                      }}
                    >
                      {Number(item.mayoreoApartir || 0) > 0 && (
                        <Chip size="small" variant="outlined" color="primary" label="Mayoreo" sx={{ height: 22, borderRadius: 1 }} />
                      )}
                      {item.aGranel && (
                        <Chip size="small" variant="outlined" label="Granel" sx={{ height: 22, borderRadius: 1 }} />
                      )}
                      {item.requiereTrazabilidad && (
                        <Chip size="small" variant="outlined" color="secondary" label="Trazable" sx={{ height: 22, borderRadius: 1 }} />
                      )}
                      {item.ventasNegativas && (
                        <Chip size="small" variant="outlined" color="warning" label="Sin existencia" sx={{ height: 22, borderRadius: 1 }} />
                      )}
                      {item.noEnCatalogo && (
                        <Chip size="small" variant="outlined" color="default" label="Fuera de catálogo" sx={{ height: 22, borderRadius: 1 }} />
                      )}
                      {Number(item.mayoreoApartir || 0) <= 0 &&
                        !item.aGranel &&
                        !item.requiereTrazabilidad &&
                        !item.ventasNegativas &&
                        !item.noEnCatalogo && (
                          <Typography variant="body2" color="text.secondary" sx={{ width: '100%', textAlign: 'center' }}>-</Typography>
                        )}
                    </Box>
                  </TableCell>
                  <TableCell align="center">{item.satClaveProdServ || '-'}</TableCell>
                  <TableCell align="right">{item.pesoKg ? item.pesoKg.toFixed(3) : '-'}</TableCell>
                  <TableCell align="right">{item.volumenCm3 ? item.volumenCm3.toFixed(2) : '-'}</TableCell>
                  <TableCell align="right">{item.margenMercado || '-'}</TableCell>
                  <TableCell align="center">
                    <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', width: '100%' }}>
                      <Button size="small" startIcon={<EditIcon />} onClick={() => handleOpen(item)}>
                        Editar
                      </Button>
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
              {!loadingRows && productos.length === 0 && (
                <TableRow>
                  <TableCell colSpan={15} align="center">
                    {filtrosAplicados.query ? (
                      <EmptyState
                        icon={<Inventory2Outlined />}
                        title={`Sin resultados para "${filtrosAplicados.query}".`}
                        message="Revisa la descripción, el código, la clave o el DUN-14."
                      />
                    ) : filtrosAplicados.catalogStatus !== 'TODOS' ? (
                      <EmptyState icon={<Inventory2Outlined />} title="No hay productos con este filtro." />
                    ) : (
                      <EmptyState icon={<Inventory2Outlined />} title="No hay productos registrados." />
                    )}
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
          canPreviousPage={page > 0 && !loadingRows}
          canNextPage={page < totalPages - 1 && !loadingRows}
          onPreviousPage={() => setPage((current) => Math.max(0, current - 1))}
          onNextPage={() => setPage((current) => Math.min(totalPages - 1, current + 1))}
          onPageSizeChange={setPageSize}
          rowLabel="productos"
        />

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>{editMode ? 'Editar producto' : 'Nuevo producto'}</DialogTitle>
        <Divider />
        <DialogContent sx={{ gap: 2.5 }}>
          {warning && <Alert severity="warning">{warning}</Alert>}
          <Tabs
            value={productoTab}
            onChange={(_, value) => setProductoTab(value)}
            variant="scrollable"
            scrollButtons="auto"
            sx={{ minHeight: 42, borderBottom: '1px solid', borderColor: 'divider' }}
          >
            <Tab label="Datos generales" sx={{ minHeight: 42, textTransform: 'none', fontWeight: 700 }} />
            <Tab label="Precios y ficha" sx={{ minHeight: 42, textTransform: 'none', fontWeight: 700 }} />
            <Tab label="Comercial" sx={{ minHeight: 42, textTransform: 'none', fontWeight: 700 }} />
          </Tabs>

          <ProductoTabPanel value={productoTab} index={0}>
            <TextField label="Código de barras" value={producto.codigoBarras} onChange={(e) => update('codigoBarras', e.target.value)} fullWidth />
            <TextField label="Código de proveedor" value={producto.codigoProveedor} onChange={(e) => update('codigoProveedor', e.target.value)} fullWidth />
            <Autocomplete
              options={proveedoresFiltrados}
              value={proveedorSeleccionado}
              inputValue={proveedorBusqueda}
              onInputChange={(_, value, reason) => {
                if (reason === 'reset') return;
                setProveedorBusqueda(value);
                if (!value.trim()) update('proveedorId', '');
              }}
              onChange={(_, value) => {
                update('proveedorId', value?.id ?? '');
                setProveedorBusqueda(value?.nombre ?? '');
              }}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => typeof value !== 'string' && option.id === value.id}
              filterOptions={(options) => options}
              noOptionsText="Escribe al menos 2 letras para buscar proveedor"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Proveedor"
                  placeholder="Busca por nombre"
                  helperText="Escribe al menos 2 letras para buscar coincidencias"
                  fullWidth
                  required
                />
              )}
            />
            <TextField label="Clave interna" value={producto.claveProducto} onChange={(e) => update('claveProducto', e.target.value)} fullWidth />
            <TextField label="Descripción" value={producto.descripcion} onChange={(e) => update('descripcion', e.target.value)} fullWidth required />
            <Autocomplete
              options={marcasFiltradas}
              value={marcaSeleccionada}
              inputValue={marcaBusqueda}
              onInputChange={(_, value, reason) => {
                if (reason === 'reset') return;
                setMarcaBusqueda(value);
                if (!value.trim()) {
                  update('marca', '');
                  update('marcaId', '');
                }
              }}
              onChange={(_, value) => {
                update('marca', value?.nombre ?? '');
                update('marcaId', value?.id ?? '');
                setMarcaBusqueda(value?.nombre ?? '');
              }}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options) => options}
              noOptionsText="Escribe al menos 2 letras para buscar marcas"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Marca"
                  placeholder="Busca por nombre"
                  helperText="Escribe al menos 2 letras para buscar coincidencias"
                  fullWidth
                  required
                />
              )}
            />
            <Autocomplete
              options={categoriasFiltradas}
              value={categoriaSeleccionada}
              inputValue={categoriaBusqueda}
              onInputChange={(_, value, reason) => {
                if (reason === 'reset') return;
                setCategoriaBusqueda(value);
                if (!value.trim()) {
                  update('categoria', '');
                  update('categoriaId', '');
                }
              }}
              onChange={(_, value) => {
                update('categoria', value?.nombre ?? '');
                update('categoriaId', value?.id ?? '');
                setCategoriaBusqueda(value?.nombre ?? '');
              }}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options) => options}
              noOptionsText="Escribe al menos 2 letras para buscar categorías"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Categoría"
                  placeholder="Busca por nombre"
                  helperText="Escribe al menos 2 letras para buscar coincidencias"
                  fullWidth
                  required
                />
              )}
            />
            <Autocomplete
              options={unidadesFiltradas}
              value={unidadSeleccionada}
              inputValue={unidadBusqueda}
              onInputChange={(_, value, reason) => {
                if (reason === 'reset') return;
                setUnidadBusqueda(value);
                if (!value.trim()) {
                  update('unidad', '');
                  update('unidadId', '');
                  update('satClaveUnidad', '');
                }
              }}
              onChange={(_, value) => {
                update('unidad', value?.nombre ?? '');
                update('unidadId', value?.id ?? '');
                update('satClaveUnidad', value?.claveSat ?? '');
                setUnidadBusqueda(value?.nombre ?? '');
                if (!value) {
                  update('unidadVenta', '');
                  update('factorConversion', 1);
                  return;
                }
                if ((producto.unidadVenta || '').trim().toLowerCase() === value.nombre.trim().toLowerCase()) {
                  update('unidadVenta', '');
                  update('factorConversion', 1);
                  setUnidadVentaBusqueda('');
                }
              }}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options) => options}
              noOptionsText="Escribe al menos 2 letras para buscar unidades"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Unidad base de inventario"
                  placeholder="Busca por nombre o clave SAT"
                  helperText="Esta es la unidad real en la que descuenta el inventario."
                  fullWidth
                  required
                />
              )}
            />
            <Autocomplete
              options={unidadesVentaFiltradas}
              value={unidadVentaSeleccionada}
              inputValue={unidadVentaBusqueda}
              onInputChange={(_, value, reason) => {
                if (reason === 'reset') return;
                setUnidadVentaBusqueda(value);
                if (!value.trim()) {
                  update('unidadVenta', '');
                  update('factorConversion', 1);
                }
              }}
              onChange={(_, value) => {
                update('unidadVenta', value?.nombre ?? '');
                setUnidadVentaBusqueda(value?.nombre ?? '');
                if (!value || value.id === producto.unidadId) {
                  update('factorConversion', 1);
                }
              }}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options) => options}
              noOptionsText="Escribe al menos 2 letras para buscar unidades"
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Unidad de venta (opcional)"
                  placeholder="Si vendes en una presentación distinta"
                  helperText="Si la dejas vacía, el sistema usará la misma unidad base."
                  fullWidth
                />
              )}
            />
            <TextField
              label="Factor de conversión"
              type="number"
              value={producto.factorConversion ?? 1}
              onChange={(e) => update('factorConversion', Number(e.target.value || 1))}
              disabled={!usaUnidadVentaAlterna}
              helperText={
                usaUnidadVentaAlterna
                  ? `1 ${unidadVentaSeleccionada?.nombre ?? 'unidad de venta'} = cuántas ${unidadBaseNombre || 'unidades base'} descuenta del stock`
                  : 'Se mantiene en 1 cuando vendes en la misma unidad base.'
              }
              slotProps={{ htmlInput: { min: 0.0001, step: '0.0001' } }}
            />
            <TextField
              label="Clave Producto/Servicio SAT"
              value={producto.satClaveProdServ}
              onChange={(e) => update('satClaveProdServ', e.target.value.toUpperCase())}
              required
              helperText="Ej. 27111700"
              slotProps={{ htmlInput: { maxLength: 8 } }}
            />
            <Alert severity="info" sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}>
              La unidad base controla el inventario real. La unidad de venta solo se usa cuando el producto se comercializa en otra presentación, por ejemplo: base = metro, venta = tramo, factor = 6.
            </Alert>
          </ProductoTabPanel>

          <ProductoTabPanel value={productoTab} index={1}>
            <TextField
              label="Costo base (con IVA incluido)"
              type="number"
              value={producto.precioCosto ?? 0}
              onChange={(e) => update('precioCosto', Number(e.target.value || 0))}
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <TextField
              label="Precio público (con IVA)"
              type="number"
              value={producto.precioVenta ?? 0}
              onChange={(e) => update('precioVenta', Number(e.target.value || 0))}
              required
              helperText="Este será el precio general que heredarán las sucursales por defecto."
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <TextField
              label="Precio mínimo de venta"
              type="number"
              value={producto.precioMinimoVenta ?? 0}
              onChange={(e) => update('precioMinimoVenta', Number(e.target.value || 0))}
              helperText="Candado comercial mínimo para descuentos y promociones."
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <Alert severity="info" sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}>
              Captura la cantidad mínima y al menos un precio de mayoreo. El Punto de Venta aplicará el primer precio de mayoreo menor al precio de venta de la sucursal.
            </Alert>
            <TextField
              label="Mayoreo a partir de"
              type="number"
              value={producto.mayoreoApartir ?? 0}
              onChange={(e) => update('mayoreoApartir', Number(e.target.value || 0))}
              helperText="0 = mayoreo automático desactivado. Cantidad mínima para activar un precio especial."
              slotProps={{ htmlInput: { min: 0, step: '1' } }}
            />
            <TextField
              label="Precio Medio Mayoreo (con IVA)"
              type="number"
              value={producto.precioMedioMayoreoConIva ?? 0}
              onChange={(e) => update('precioMedioMayoreoConIva', Number(e.target.value || 0))}
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <TextField
              label="Precio Mayoreo (con IVA)"
              type="number"
              value={producto.precioMayoreoConIva ?? 0}
              onChange={(e) => update('precioMayoreoConIva', Number(e.target.value || 0))}
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <TextField
              label="Precio Distribuidor (con IVA)"
              type="number"
              value={producto.precioDistribuidorConIva ?? 0}
              onChange={(e) => update('precioDistribuidorConIva', Number(e.target.value || 0))}
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <TextField
              label="Margen de mercado (código)"
              value={producto.margenMercado ?? ''}
              onChange={(e) => update('margenMercado', e.target.value)}
            />
            <TextField
              label="Peso (kg)"
              type="number"
              value={producto.pesoKg ?? 0}
              onChange={(e) => update('pesoKg', Number(e.target.value || 0))}
              slotProps={{ htmlInput: { min: 0, step: '0.001' } }}
            />
            <TextField
              label="Volumen (cm³)"
              type="number"
              value={producto.volumenCm3 ?? 0}
              onChange={(e) => update('volumenCm3', Number(e.target.value || 0))}
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <TextField
              label="Familia / línea"
              value={producto.familiaCodigo ?? ''}
              onChange={(e) => update('familiaCodigo', e.target.value)}
              helperText="Código opcional para agrupar líneas o familias."
            />
            <TextField
              label="Descripción de familia"
              value={producto.familiaDescripcion ?? ''}
              onChange={(e) => update('familiaDescripcion', e.target.value)}
            />
            <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}>
              <FormControlLabel
                control={<Checkbox checked={Boolean(producto.esAltaRotacion)} onChange={(e) => update('esAltaRotacion', e.target.checked)} />}
                label="Producto de alta rotación"
              />
            </Box>
          </ProductoTabPanel>

          <ProductoTabPanel value={productoTab} index={2}>
            <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' }, display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <FormControlLabel
                control={<Checkbox checked={Boolean(producto.aGranel)} onChange={(e) => update('aGranel', e.target.checked)} />}
                label="Producto a granel"
              />
              <FormControlLabel
                control={<Checkbox checked={Boolean(producto.ventasNegativas)} onChange={(e) => update('ventasNegativas', e.target.checked)} />}
                label="Permitir venta sin existencia"
              />
              <FormControlLabel
                control={<Checkbox checked={Boolean(producto.requiereTrazabilidad)} onChange={(e) => update('requiereTrazabilidad', e.target.checked)} />}
                label="Producto trazable"
              />
              <FormControlLabel
                control={<Checkbox checked={Boolean(producto.noEnCatalogo)} onChange={(e) => update('noEnCatalogo', e.target.checked)} />}
                label="Ocultar de catálogo público"
              />
            </Box>
            <TextField
              label="Piezas por caja interna"
              type="number"
              value={producto.cajaInner ?? 0}
              onChange={(e) => update('cajaInner', Number(e.target.value || 0))}
              helperText="Dato logístico opcional."
              slotProps={{ htmlInput: { min: 0, step: '1' } }}
            />
            <TextField
              label="Piezas por caja master"
              type="number"
              value={producto.cajaMaster ?? 0}
              onChange={(e) => update('cajaMaster', Number(e.target.value || 0))}
              helperText="Dato logístico opcional."
              slotProps={{ htmlInput: { min: 0, step: '1' } }}
            />
            <TextField
              label="Descripción comercial extendida"
              value={producto.descripcionCatalogo ?? ''}
              onChange={(e) => update('descripcionCatalogo', e.target.value)}
              multiline
              minRows={3}
              sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}
            />
            <Alert severity="info" sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}>
              Estos datos son globales del producto. Cuando llegue por primera vez a una sucursal, Compras podrá sembrar defaults desde este catálogo maestro y la sucursal ajustará solo lo local.
            </Alert>
          </ProductoTabPanel>


        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={handleSave}
            disabled={productoSaveDisabled}
            loading={saving}
            loadingText="Guardando..."
          >
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      {isSuperAdmin && (
        <Dialog open={openImportTruper} onClose={() => setOpenImportTruper(false)} maxWidth="lg" fullWidth>
          <DialogTitle>Importar catálogo Truper</DialogTitle>
          <DialogContent dividers>
            <AsistenteCatalogoTruper onImported={() => { void fetchProductos(); }} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpenImportTruper(false)}>Cerrar</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}
