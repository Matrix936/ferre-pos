import { ReactNode, useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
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
  Switch,
  Tab,
  TableBody,
  Tabs,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  Add as AddIcon,
  DeleteOutlined as DeleteOutlineIcon,
  Edit as EditIcon,
  LocalOffer as LocalOfferIcon,
  Save as SaveIcon,
  Inventory2Outlined,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { costoEfectivo, precioSinIva } from '../../utils/iva';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { InventarioSucursalPayload, ProductoCatalogo, ProductoCatalogoPage, ProductoInventario, ProductoInventarioPage } from '../types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { EmptyState } from '../../shared/components/EmptyState';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { TableActions } from '../../shared/components/TableActions';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useDirty } from '../../shared/hooks/useDirty';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';

import { EtiquetasPrecioModal } from './EtiquetasPrecioModal';
import { formatMoney, parseMoneyInput } from '../../utils/money';

const QUANTITY_PATTERN = /^\d+(\.\d{0,3})?$/;
const MONEY_PATTERN = /^\d+(\.\d{0,2})?$/;
const isValidQuantity = (value: string) => {
  const trimmed = value.trim();
  if (!QUANTITY_PATTERN.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0;
};
const isValidMoney = (value: string) => {
  const trimmed = value.trim();
  if (!MONEY_PATTERN.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0;
};

function InventarioTabPanel({ value, index, children }: { value: number; index: number; children: ReactNode }) {
  if (value !== index) return null;
  return <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>{children}</Box>;
}

export function InventarioView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const [inventario, setInventario] = useState<ProductoInventario[]>([]);
  const [catalogo, setCatalogo] = useState<ProductoCatalogo[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [selectedSucursalId, setSelectedSucursalId] = useState('');
  const [open, setOpen] = useState(false);
  const [productoSeleccionado, setProductoSeleccionado] = useState<ProductoCatalogo | null>(null);
  const [catalogoInput, setCatalogoInput] = useState('');
  const [stockSucursalId, setStockSucursalId] = useState('');
  const [stock, setStock] = useState('0');
  const [stockMinimo, setStockMinimo] = useState('0');
  const [costoPromedio, setCostoPromedio] = useState('0');
  const [precioVenta, setPrecioVenta] = useState('0');
  const [precioDistribuidor, setPrecioDistribuidor] = useState('0');
  const [precioMayoreo, setPrecioMayoreo] = useState('0');
  const [precioMedioMayoreo, setPrecioMedioMayoreo] = useState('0');
  const [tieneCaducidad, setTieneCaducidad] = useState(false);
  const [ultimaFechaIngreso, setUltimaFechaIngreso] = useState('');
  const [fechaCaducidad, setFechaCaducidad] = useState('');
  const [inventarioTab, setInventarioTab] = useState(0);
  const [productosEtiqueta, setProductosEtiqueta] = useState<ProductoInventario[]>([]);
  const [deletingKey, setDeletingKey] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ProductoInventario | null>(null);
  const [initialSnapshot, setInitialSnapshot] = useState<{ stockSucursalId: string; stockMinimo: string; costoPromedio: string; precioVenta: string; precioDistribuidor: string; precioMayoreo: string; precioMedioMayoreo: string; tieneCaducidad: boolean; ultimaFechaIngreso: string; fechaCaducidad: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [loadingCatalogo, setLoadingCatalogo] = useState(false);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSizeState] = useState(10);
  const [acreditaIvaEmpresa, setAcreditaIvaEmpresa] = useState(true);
  const [ivaPorcentajeSucursal, setIvaPorcentajeSucursal] = useState(16);
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  const userSucursalId = user?.sucursalId ?? '';
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const sucursalConsulta = isSuperAdmin ? selectedSucursalId : userSucursalId;
  const debouncedSearchInput = useDebouncedValue(searchInput, 300);
  const debouncedCatalogoInput = useDebouncedValue(catalogoInput, 250);
  const stockInvalido = Boolean(stock) && !isValidQuantity(stock);
  const stockMinimoInvalido = Boolean(stockMinimo) && !isValidQuantity(stockMinimo);
  const costoPromedioInvalido = Boolean(costoPromedio) && !isValidMoney(costoPromedio);
  const precioVentaInvalido = Boolean(precioVenta) && !isValidMoney(precioVenta);
  const precioDistribuidorInvalido = Boolean(precioDistribuidor) && !isValidMoney(precioDistribuidor);
  const precioMayoreoInvalido = Boolean(precioMayoreo) && !isValidMoney(precioMayoreo);
  const precioMedioMayoreoInvalido = Boolean(precioMedioMayoreo) && !isValidMoney(precioMedioMayoreo);
  const formInvalido = stockInvalido || stockMinimoInvalido || costoPromedioInvalido || precioVentaInvalido || precioDistribuidorInvalido || precioMayoreoInvalido || precioMedioMayoreoInvalido;

  const fetchInventario = async (options?: { active?: () => boolean }) => {
    if (!sucursalConsulta) return;
    setLoadingRows(true);
    try {
      const data = await invoke<ProductoInventarioPage>('get_productos_por_sucursal_page', {
        sucursalId: sucursalConsulta,
        query: searchApplied.trim(),
        page,
        pageSize,
      });
      if (options?.active && !options.active()) return;
      setInventario(data.rows);
      setTotalRows(data.total);
    } finally {
      if (!options?.active || options.active()) setLoadingRows(false);
    }
  };

  const fetchCatalogo = async (query: string, options?: { active?: () => boolean }) => {
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2) {
      setCatalogo(productoSeleccionado ? [productoSeleccionado] : []);
      setLoadingCatalogo(false);
      return;
    }
    setLoadingCatalogo(true);
    try {
      const data = await invoke<ProductoCatalogoPage>('get_productos_catalogo_page', {
        query: cleanQuery,
        page: 0,
        pageSize: 25,
      });
      if (options?.active && !options.active()) return;
      setCatalogo(data.rows);
    } finally {
      if (!options?.active || options.active()) setLoadingCatalogo(false);
    }
  };

  useEffect(() => {
    if (!selectedSucursalId && sucursales.length > 0) {
      setSelectedSucursalId(userSucursalId || sucursales[0].id);
    }
  }, [selectedSucursalId, sucursales, userSucursalId]);

  useEffect(() => {
    if (!isSuperAdmin && userSucursalId) setSelectedSucursalId(userSucursalId);
  }, [isSuperAdmin, userSucursalId]);

  useEffect(() => {
    let active = true;
    invoke<{ acreditaIva?: boolean } | null>('get_empresa_config')
      .then((cfg) => {
        if (active && cfg) setAcreditaIvaEmpresa(cfg.acreditaIva ?? true);
      })
      .catch(() => {
        if (active) setAcreditaIvaEmpresa(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!sucursalConsulta) return;
    let active = true;
    invoke<{ ivaPorcentaje?: number }>('get_configuracion_general', { sucursalId: sucursalConsulta })
      .then((cfg) => {
        if (!active) return;
        const iva = Number(cfg.ivaPorcentaje ?? 16);
        setIvaPorcentajeSucursal(Number.isFinite(iva) ? Math.min(30, Math.max(0, iva)) : 16);
      })
      .catch(() => {
        if (active) setIvaPorcentajeSucursal(16);
      });
    return () => {
      active = false;
    };
  }, [sucursalConsulta]);

  useEffect(() => {
    setPage(0);
  }, [sucursalConsulta, searchApplied]);

  useEffect(() => {
    let active = true;
    fetchInventario({ active: () => active }).catch((error) => {
      if (active) {
        console.error('Error inventario:', error);
        setLoadingRows(false);
      }
    });
    return () => {
      active = false;
    };
  }, [sucursalConsulta, searchApplied, page, pageSize]);

  useEffect(() => {
    let active = true;
    fetchCatalogo(debouncedCatalogoInput, { active: () => active }).catch((error) => {
      if (active) {
        console.error('Error catálogo productos:', error);
        setLoadingCatalogo(false);
      }
    });
    return () => {
      active = false;
    };
  }, [debouncedCatalogoInput, productoSeleccionado?.id]);

  useEffect(() => {
    const q = debouncedSearchInput.trim();
    if (!q) {
      if (!q) setSearchApplied('');
      return;
    }
    if (q.length >= 2) setSearchApplied(q);
  }, [sucursalConsulta, debouncedSearchInput]);

  const catalogoOpciones = useMemo(() => {
    if (productoSeleccionado && catalogoInput.trim().length < 2) return [productoSeleccionado];
    return catalogo;
  }, [catalogo, catalogoInput, productoSeleccionado]);

  const openNew = () => {
    setProductoSeleccionado(null);
    setStockSucursalId(sucursalConsulta || userSucursalId);
    setStock('0');
    setStockMinimo('0');
    setCostoPromedio('0');
    setPrecioVenta('0');
    setTieneCaducidad(false);
    setUltimaFechaIngreso('');
    setFechaCaducidad('');
    setCatalogoInput('');
    setInitialSnapshot(null);
    setOpen(true);
  };

  const openEdit = (producto: ProductoInventario) => {
    setProductoSeleccionado(catalogo.find((item) => item.id === producto.id) ?? {
      id: producto.id,
      codigoBarras: producto.codigoBarras,
      codigoProveedor: producto.codigoProveedor,
      proveedorId: producto.proveedorId,
      claveProducto: producto.claveProducto,
      descripcion: producto.descripcion,
      marca: producto.marca,
      marcaId: producto.marcaId,
      categoria: producto.categoria,
      categoriaId: producto.categoriaId,
      unidad: producto.unidad,
      unidadId: producto.unidadId,
      precioCosto: 0,
      precioVenta: 0,
      satClaveProdServ: producto.satClaveProdServ,
      satClaveUnidad: producto.satClaveUnidad,
    });
    setStockSucursalId(producto.sucursalId || sucursalConsulta || userSucursalId);
    setStock(String(producto.stock ?? 0));
    setStockMinimo(String(producto.stockMinimo ?? 0));
    setCostoPromedio(String(producto.costoPromedio ?? producto.precioCosto ?? 0));
    setPrecioVenta(String(producto.precioVenta ?? 0));
    setPrecioDistribuidor(String(producto.precioDistribuidor ?? 0));
    setPrecioMayoreo(String(producto.precioMayoreo ?? 0));
    setPrecioMedioMayoreo(String(producto.precioMedioMayoreo ?? 0));
    setTieneCaducidad(producto.tieneCaducidad ?? false);
    setUltimaFechaIngreso(producto.ultimaFechaIngreso ?? '');
    setFechaCaducidad(producto.fechaCaducidad ?? '');
    setCatalogoInput(producto.descripcion);
    setInitialSnapshot({
      stockSucursalId: producto.sucursalId || sucursalConsulta || userSucursalId,
      stockMinimo: String(producto.stockMinimo ?? 0),
      costoPromedio: String(producto.costoPromedio ?? producto.precioCosto ?? 0),
      precioVenta: String(producto.precioVenta ?? 0),
      precioDistribuidor: String(producto.precioDistribuidor ?? 0),
      precioMayoreo: String(producto.precioMayoreo ?? 0),
      precioMedioMayoreo: String(producto.precioMedioMayoreo ?? 0),
      tieneCaducidad: producto.tieneCaducidad ?? false,
      ultimaFechaIngreso: producto.ultimaFechaIngreso ?? '',
      fechaCaducidad: producto.fechaCaducidad ?? '',
    });
    setOpen(true);
  };

  const handleSave = async () => {
    if (saving) return;
    if (!productoSeleccionado || !stockSucursalId) return;
    if (formInvalido) return;
    const inventarioPayload: InventarioSucursalPayload = {
      sucursalId: stockSucursalId,
      stock: Number(stock || 0),
      stockMinimo: Number(stockMinimo || 0),
      costoPromedio: parseMoneyInput(costoPromedio),
      precioVenta: parseMoneyInput(precioVenta),
      precioDistribuidor: parseMoneyInput(precioDistribuidor),
      precioMayoreo: parseMoneyInput(precioMayoreo),
      precioMedioMayoreo: parseMoneyInput(precioMedioMayoreo),
      tieneCaducidad,
      ultimaFechaIngreso: ultimaFechaIngreso || null,
      fechaCaducidad: fechaCaducidad || null,
    };
    const confirmed = await confirmAction({
      title: isNuevaConfiguracionSucursal ? 'Habilitar producto en sucursal' : 'Actualizar configuración local',
      message: isNuevaConfiguracionSucursal
        ? `¿Confirmas habilitar "${productoSeleccionado.descripcion}" en esta sucursal con sus parámetros locales? La existencia real se registra desde Compras o ajustes auditados.`
        : `¿Confirmas actualizar precios, mínimos y parámetros locales de "${productoSeleccionado.descripcion}" en esta sucursal?`,
      confirmText: isNuevaConfiguracionSucursal ? 'Habilitar' : 'Actualizar',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await invoke('guardar_inventario_sucursal', {
        productoId: productoSeleccionado.id,
        inventario: inventarioPayload,
      });
      setOpen(false);
      await fetchInventario();
      showFeedback(
        isNuevaConfiguracionSucursal
          ? 'Producto habilitado correctamente en la sucursal.'
          : 'Configuración local del inventario actualizada correctamente.',
      );
    } catch (error) {
      showFeedback(`Error al guardar inventario: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEliminarInventario = async (producto: ProductoInventario) => {
    const key = `${producto.id}-${producto.sucursalId}`;
    if (deletingKey) return;
    setDeletingKey(key);
    try {
      await invoke('eliminar_inventario_sucursal', {
        productoId: producto.id,
        sucursalId: producto.sucursalId,
      });
      await fetchInventario();
      setDeleteTarget(null);
      showFeedback('Producto retirado del inventario de la sucursal.');
    } catch (error) {
      showFeedback(`Error al eliminar del inventario: ${error}`, 'error');
    } finally {
      setDeletingKey('');
    }
  };

  const hasChanges = useDirty({ stockSucursalId, stockMinimo, costoPromedio, precioVenta, precioDistribuidor, precioMayoreo, precioMedioMayoreo, tieneCaducidad, ultimaFechaIngreso, fechaCaducidad }, initialSnapshot);
  const inventarioSaveDisabled = saving || !productoSeleccionado || !stockSucursalId || formInvalido || !hasChanges;
  const isNuevaConfiguracionSucursal = !initialSnapshot;
  const closeInventarioDialog = () => setOpen(false);
  useDialogHotkeys({
    open,
    disabled: inventarioSaveDisabled,
    cancelDisabled: saving,
    onConfirm: handleSave,
    onCancel: closeInventarioDialog,
  });

  const exportRows = useMemo(
    () =>
      inventario.map((producto) => ({
        codigoProveedor: producto.codigoProveedor,
        descripcion: producto.descripcion,
        marca: producto.marca,
        precioVenta: producto.precioVenta,
        costoPromedio: producto.costoPromedio,
        stock: producto.stock,
        stockMinimo: producto.stockMinimo,
      })),
    [inventario],
  );
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const fromRow = totalRows === 0 ? 0 : page * pageSize + 1;
  const toRow = Math.min((page + 1) * pageSize, totalRows);

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, gap: 2, flexWrap: 'wrap' }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Inventario por sucursal</Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <ModuleHelpButton moduleId="inventario_sucursal" />
          <Button variant="contained" startIcon={<AddIcon />} onClick={openNew} disableElevation>
            Habilitar en sucursal
          </Button>
        </Box>
</Box>

      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Existencias, mínimos, costos y precios locales de cada producto en esta sucursal.
      </Typography>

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
              label="Buscar inventario por producto, código o marca"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              fullWidth
            />
          </Box>
          {isSuperAdmin && (
            <TextField
              select
              label="Sucursal consultada"
              value={selectedSucursalId}
              onChange={(e) => setSelectedSucursalId(e.target.value)}
              sx={{ minWidth: { xs: '100%', sm: 260 } }}
            >
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
              ))}
            </TextField>
          )}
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
              filename="inventario"
              rows={exportRows}
              columns={[
                { key: 'codigoProveedor', label: 'Código Proveedor' },
                { key: 'descripcion', label: 'Descripción' },
                { key: 'marca', label: 'Marca' },
                { key: 'precioVenta', label: 'Precio Venta (con IVA)' },
                { key: 'costoPromedio', label: 'Costo Promedio (con IVA)' },
                { key: 'stock', label: 'Stock Actual' },
                { key: 'stockMinimo', label: 'Stock Mínimo' },
              ]}
            />
          </Box>
        </Box>
        {searchInput.trim() && searchInput.trim().length < 2 && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, ml: 0.5 }}>
            Escribe al menos 2 letras para buscar.
          </Typography>
        )}
      </Paper>

      {loadingRows && <LinearProgress />}
      <BusinessTable
        headers={[
          { label: 'Código' },
          { label: '', width: 64, sx: { p: 1 } },
          { label: 'Producto' },
          { label: 'Marca' },
          { label: 'Precio venta (con IVA)' },
          { label: 'Costo prom. (con IVA)' },
          { label: 'Stock' },
          { label: 'Mínimo' },
          { label: 'Caduca', width: 80 },
          { label: 'Caducidad' },
          { label: 'Acciones' },
        ]}
        minWidth={900}
        resetScrollKey={`${sucursalConsulta}-${searchApplied}-${page}-${pageSize}-${inventario.length}-${totalRows}`}
        showRowNumber
        rowNumberPage={page}
        rowNumberPageSize={pageSize}
      >
        <TableBody>
              {inventario.map((producto, index) => (
                <TableRow key={`${producto.id}-${producto.sucursalId}`} hover>
                  <RowNumberCell index={index} />
                  <TableCell>{producto.codigoProveedor || producto.claveProducto || '-'}</TableCell>
                  <TableCell sx={{ p: 1 }}>
                    <AvatarProductoTruper 
                      codigo={producto.codigoProveedor || producto.id} 
                      descripcion={producto.descripcion} 
                      hoverZoom
                    />
                  </TableCell>
                  <TableCell>{producto.descripcion}
                    {producto.esAltaRotacion && <Chip size="small" label="Alta rotación" color="warning" variant="outlined" sx={{ ml: 1, height: 20, fontSize: 11 }} />}
                  </TableCell>
                  <TableCell><Chip label={producto.marca || 'Sin marca'} size="small" sx={{ borderRadius: '6px' }} /></TableCell>
                  <TableCell>{formatMoney(producto.precioVenta)}</TableCell>
                  <TableCell>{formatMoney((producto.costoPromedio ?? producto.precioCosto ?? 0))}</TableCell>
                  <TableCell>{producto.stock} {producto.unidad}</TableCell>
                  <TableCell>{producto.stockMinimo}</TableCell>
                  <TableCell>{producto.tieneCaducidad ? 'Sí' : 'No'}</TableCell>
                  <TableCell>
                    {producto.tieneCaducidad && producto.fechaCaducidad
                      ? (() => {
                          const d = new Date(producto.fechaCaducidad);
                          const now = new Date();
                          const diff = (d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
                          const color = d < now ? 'error.main' : diff <= 30 ? 'warning.main' : 'text.primary';
                          return <Typography component="span" color={color}>{d.toLocaleDateString('es-MX')}</Typography>;
                        })()
                      : '-'}
                  </TableCell>
                  <TableCell>
                    <Button size="small" startIcon={<LocalOfferIcon />} onClick={() => setProductosEtiqueta([producto])}>
                      Etiqueta
                    </Button>
                    <Button size="small" startIcon={<EditIcon />} onClick={() => openEdit(producto)}>
                      Editar
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      startIcon={<DeleteOutlineIcon />}
                      onClick={() => setDeleteTarget(producto)}
                      disabled={deletingKey === `${producto.id}-${producto.sucursalId}`}
                    >
                      Eliminar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!loadingRows && inventario.length === 0 && (
                <TableRow>
                  <TableCell colSpan={12} align="center">
                    <EmptyState icon={<Inventory2Outlined />} title="No hay productos configurados en esta sucursal." />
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
          onPageSizeChange={(value: number) => { setPageSizeState(value); setPage(0); }}
          rowLabel="productos"
        />

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 600 }}>
          {isNuevaConfiguracionSucursal ? 'Habilitar producto en sucursal' : 'Configurar inventario por sucursal'}
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ gap: 2 }}>
          <Alert severity="info" variant="outlined">
            Este módulo prepara el producto para operar en la sucursal: mínimos, costos y precios locales. La existencia física real entra por <strong>Compras</strong> o por ajustes auditados, no desde aquí.
          </Alert>
          <Tabs value={inventarioTab} onChange={(_, v) => setInventarioTab(v)} sx={{ minHeight: 42, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Tab label="Datos del producto" sx={{ minHeight: 42, textTransform: 'none', fontWeight: 700 }} />
            <Tab label="Precios por cliente" sx={{ minHeight: 42, textTransform: 'none', fontWeight: 700 }} />
          </Tabs>
          <InventarioTabPanel value={inventarioTab} index={0}>
            <Autocomplete
              options={catalogoOpciones}
              value={productoSeleccionado}
              inputValue={catalogoInput}
              onInputChange={(_, value, reason) => {
                setCatalogoInput(value);
                if (reason === 'clear') setProductoSeleccionado(null);
              }}
              onChange={(_, value) => {
                setProductoSeleccionado(value);
                setCatalogoInput(value?.descripcion ?? '');
              }}
              getOptionLabel={(option) => `${option.descripcion}${option.marca ? ` · ${option.marca}` : ''}`}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options) => options}
              loading={loadingCatalogo}
              slotProps={{ listbox: { style: { maxHeight: 360 } } }}
              noOptionsText="Escribe al menos 2 letras para buscar producto"
              renderInput={(params) => <TextField {...params} label="Producto" required />}
              sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}
            />
            <TextField
              label="Stock actual"
              type="number"
              value={stock}
              disabled
              helperText="Solo lectura. La existencia real se registra por Compras o ajustes."
              slotProps={{ htmlInput: { min: 0, step: '1', inputMode: 'decimal' } }}
            />
            <TextField
              label="Stock mínimo"
              type="number"
              value={stockMinimo}
              onChange={(e) => setStockMinimo(e.target.value)}
              required
              error={stockMinimoInvalido}
              helperText={stockMinimoInvalido ? 'Máximo 3 decimales.' : undefined}
              slotProps={{ htmlInput: { min: 0, step: '1', inputMode: 'decimal' } }}
            />
            <TextField
              label="Costo promedio (con IVA incluido)"
              type="number"
              value={costoPromedio}
              onChange={(e) => setCostoPromedio(e.target.value)}
              error={costoPromedioInvalido}
              helperText={costoPromedioInvalido ? 'Máximo 2 decimales.' : undefined}
              slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
            />
            <TextField select label="Sucursal" value={stockSucursalId} onChange={(e) => setStockSucursalId(e.target.value)} required>
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>{sucursal.nombre}</MenuItem>
              ))}
            </TextField>
            <FormControlLabel
              control={<Switch checked={tieneCaducidad} onChange={(e) => setTieneCaducidad(e.target.checked)} />}
              label="Producto con caducidad"
              sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}
            />
            {tieneCaducidad && (
              <>
                <TextField
                  label="Última fecha de ingreso"
                  type="date"
                  value={ultimaFechaIngreso ? ultimaFechaIngreso.substring(0, 10) : ''}
                  onChange={(e) => setUltimaFechaIngreso(e.target.value)}
                  slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: 'none' } }}
                />
                <TextField
                  label="Fecha de caducidad"
                  type="date"
                  value={fechaCaducidad ? fechaCaducidad.substring(0, 10) : ''}
                  onChange={(e) => setFechaCaducidad(e.target.value)}
                  slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: 'none' } }}
                />
              </>
            )}
          </InventarioTabPanel>
          <InventarioTabPanel value={inventarioTab} index={1}>
            <TextField
              label="Precio venta (con IVA)"
              type="number"
              value={precioVenta}
              onChange={(e) => setPrecioVenta(e.target.value)}
              required
              error={precioVentaInvalido}
              helperText={precioVentaInvalido ? 'Máximo 2 decimales.' : undefined}
              slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
            />
            {productoSeleccionado?.margenMercado && (() => {
              const rawMargen = productoSeleccionado.margenMercado.trim();
              const margenNum = Number(rawMargen);
              const esNumerico = rawMargen !== '' && Number.isFinite(margenNum);
              const ventaNum = Number(precioVenta);
              const costoNum = Number(costoPromedio);
              const ventaSinIvaNum = precioSinIva(ventaNum, ivaPorcentajeSucursal);
              const costoEfNum = costoEfectivo(costoNum, ivaPorcentajeSucursal, acreditaIvaEmpresa);
              const real = ventaSinIvaNum > 0 ? ((ventaSinIvaNum - costoEfNum) / ventaSinIvaNum) * 100 : null;
              return (
                <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' }, display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                  <Typography variant="caption" color="text.secondary">
                    Margen Truper: {esNumerico ? `${rawMargen}%` : rawMargen}
                  </Typography>
                  {costoNum > 0 && real !== null && (
                    <Typography
                      variant="caption"
                      color={esNumerico ? (real < margenNum ? 'error.main' : 'success.main') : 'text.secondary'}
                    >
                      Margen actual: {real.toFixed(1)}%
                    </Typography>
                  )}
                </Box>
              );
            })()}
            <TextField
              label="Precio distribuidor (con IVA)"
              type="number"
              value={precioDistribuidor}
              onChange={(e) => setPrecioDistribuidor(e.target.value)}
              error={precioDistribuidorInvalido}
              helperText={precioDistribuidorInvalido ? 'Máximo 2 decimales.' : '0 = usa precio del catálogo.'}
              slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
            />
            <TextField
              label="Precio mayoreo (con IVA)"
              type="number"
              value={precioMayoreo}
              onChange={(e) => setPrecioMayoreo(e.target.value)}
              error={precioMayoreoInvalido}
              helperText={precioMayoreoInvalido ? 'Máximo 2 decimales.' : '0 = usa precio del catálogo.'}
              slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
            />
            <TextField
              label="Precio medio mayoreo (con IVA)"
              type="number"
              value={precioMedioMayoreo}
              onChange={(e) => setPrecioMedioMayoreo(e.target.value)}
              error={precioMedioMayoreoInvalido}
              helperText={precioMedioMayoreoInvalido ? 'Máximo 2 decimales.' : '0 = usa precio del catálogo.'}
              slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
            />
          </InventarioTabPanel>
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={handleSave}
            disabled={inventarioSaveDisabled}
            loading={saving}
            loadingText="Guardando..."
          >
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>
      <EtiquetasPrecioModal
        open={productosEtiqueta.length > 0}
        productos={productosEtiqueta}
        onClose={() => setProductosEtiqueta([])}
      />
      <ConfirmActionDialog
        open={Boolean(deleteTarget)}
        title="Quitar del inventario"
        message={`¿Quitar "${deleteTarget?.descripcion ?? ''}" del inventario de esta sucursal? El producto seguirá existiendo en el catálogo general.`}
        confirmText="Quitar"
        confirmColor="error"
        loading={Boolean(deletingKey)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) return handleEliminarInventario(deleteTarget);
        }}
      />
    </Box>
  );
}
