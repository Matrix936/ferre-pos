import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  Paper,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  InputAdornment,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Save as SaveIcon,
  LocalOfferOutlined,
  Search as SearchIcon,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { StatusChip } from '../../shared/components/StatusChip';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDirty } from '../../shared/hooks/useDirty';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { formatMoney } from '../../utils/money';


type TipoDescuento = 'PORCENTAJE' | 'MONTO_FIJO';
type TipoAlcance = '' | 'PRODUCTO' | 'CATEGORIA' | 'MARCA';

interface PromocionWarning {
  productoId: string;
  sucursalId: string;
  descripcion: string;
  sucursal: string;
  precioOriginal: number;
  precioFinal: number;
  costo: number;
  precioMinimo: number;
  motivo: string;
}

interface PromocionGuardarResult {
  warnings: PromocionWarning[];
}

interface PromocionPerdidaTargetInput {
  productoId: string;
  sucursalId: string;
}

interface Promocion {
  id: string;
  nombre: string;
  tipoDescuento: TipoDescuento;
  valor: number;
  fechaInicio: string;
  fechaFin: string;
  activo: boolean;
  productoId?: string | null;
  categoriaId?: string | null;
  marca?: string | null;
  sucursalIds: string[];
}

interface ProductoPromocionPrecio {
  id: string;
  codigoBarras: string;
  codigoProveedor: string;
  claveProducto: string;
  descripcion: string;
  marca: string;
  categoria: string;
  unidad: string;
  marcaId: string;
  categoriaId: string;
  unidadId: string;
  precioCosto: number;
  precioVenta: number;
  precioCostoMin: number;
  precioCostoMax: number;
  precioVentaMin: number;
  precioVentaMax: number;
  sucursalesConPrecio: number;
  precioMinimoVenta: number;
}

const toLocalInput = (value: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 16);
  const offsetMs = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
};

const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : '');
const warningKey = (warning: Pick<PromocionWarning, 'productoId' | 'sucursalId'>) =>
  `${warning.productoId}|${warning.sucursalId}`;

export function PromocionesView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const [promociones, setPromociones] = useState<Promocion[]>([]);
  const [searchText, setSearchText] = useState('');
  const [filterFechaInicio, setFilterFechaInicio] = useState('');
  const [filterFechaFin, setFilterFechaFin] = useState('');
  const [productos, setProductos] = useState<ProductoPromocionPrecio[]>([]);
  const [open, setOpen] = useState(false);
  const [, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [openWarningDialog, setOpenWarningDialog] = useState(false);
  const [warnings, setWarnings] = useState<PromocionWarning[]>([]);
  const [warningSelections, setWarningSelections] = useState<Record<string, boolean>>({});
  const [forceSaving, setForceSaving] = useState(false);
  const [currentId, setCurrentId] = useState('');
  const [nombre, setNombre] = useState('');
  const [tipoDescuento, setTipoDescuento] = useState<TipoDescuento>('PORCENTAJE');
  const [valor, setValor] = useState('');
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [activo, setActivo] = useState(true);
  const [productoId, setProductoId] = useState('');
  const [productoInput, setProductoInput] = useState('');
  const [categoriaId, setCategoriaId] = useState('');
  const [categoriaInput, setCategoriaInput] = useState('');
  const [marcaId, setMarcaId] = useState('');
  const [marcaInput, setMarcaInput] = useState('');
  const [tipoAlcance, setTipoAlcance] = useState<TipoAlcance>('');
  const [valorError, setValorError] = useState('');
  const [bajoCostoInfo, setBajoCostoInfo] = useState('');
  const [permiteBajoCostoGeneral, setPermiteBajoCostoGeneral] = useState(false);
  const [alcanceError, setAlcanceError] = useState('');
  const [fechaError, setFechaError] = useState('');
  const [sucursalesError, setSucursalesError] = useState('');
  const [sucursalIds, setSucursalIds] = useState<string[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState<{ nombre: string; tipoDescuento: TipoDescuento; valor: string; fechaInicio: string; fechaFin: string; activo: boolean; productoId: string; categoriaId: string; marcaId: string; tipoAlcance: TipoAlcance; sucursalIds: string[] } | null>(null);
  const [deletingId, setDeletingId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Promocion | null>(null);
  const dataRequestRef = useRef(0);
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const sucursalesDisponibles = isSuperAdmin
    ? sucursales
    : sucursales.filter((sucursal) => sucursal.id === user?.sucursalId);
  const allSelected = sucursalesDisponibles.length > 0 && sucursalIds.length === sucursalesDisponibles.length;
  const allWarningsSelected =
    warnings.length > 0 && warnings.every((warning) => warningSelections[warningKey(warning)]);
  const someWarningsSelected =
    warnings.some((warning) => warningSelections[warningKey(warning)]) && !allWarningsSelected;

  const categorias = useMemo(
    () => {
      const map = new Map<string, string>();
      productos.forEach((p) => { if (p.categoriaId && p.categoria) map.set(p.categoriaId, p.categoria); });
      return Array.from(map.entries()).map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre));
    },
    [productos],
  );

  const marcas = useMemo(
    () => {
      const map = new Map<string, string>();
      productos.forEach((p) => { if (p.marcaId && p.marca) map.set(p.marcaId, p.marca); });
      return Array.from(map.entries()).map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre));
    },
    [productos],
  );

  const productosOpciones = useMemo(() => {
    const query = productoInput.trim().toLowerCase();
    if (query.length < 2) return productoId ? productos.filter((producto) => producto.id === productoId) : [];
    return productos
      .filter((producto) =>
        [producto.descripcion, producto.codigoBarras, producto.codigoProveedor, producto.claveProducto, producto.marca]
          .some((value) => value.toLowerCase().includes(query)),
      )
      .slice(0, 25);
  }, [productoInput, productoId, productos]);

  const categoriasOpciones = useMemo(() => {
    const query = categoriaInput.trim().toLowerCase();
    if (query.length < 2) return categoriaId ? categorias.filter((c) => c.id === categoriaId) : [];
    return categorias.filter((categoria) => categoria.nombre.toLowerCase().includes(query)).slice(0, 20);
  }, [categoriaInput, categoriaId, categorias]);

  const marcasOpciones = useMemo(() => {
    const query = marcaInput.trim().toLowerCase();
    if (query.length < 2) return marcaId ? marcas.filter((m) => m.id === marcaId) : [];
    return marcas.filter((marca) => marca.nombre.toLowerCase().includes(query)).slice(0, 20);
  }, [marcaInput, marcaId, marcas]);

  const productoSeleccionado = useMemo(
    () => productos.find((producto) => producto.id === productoId) ?? null,
    [productoId, productos],
  );

  const getScopedSucursalIds = (ids: string[] = sucursalIds) => {
    if (!isSuperAdmin) return user?.sucursalId ? [user.sucursalId] : [];
    return ids;
  };

  useEffect(() => {
    let active = true;
    const ids = getScopedSucursalIds();
    if (ids.length === 0) {
      setPermiteBajoCostoGeneral(false);
      return () => {
        active = false;
      };
    }
    Promise.all(
      ids.map((sucursalId) =>
        invoke<{ permitirVentaBajoCostoGeneral?: boolean }>('get_configuracion_general', { sucursalId }),
      ),
    )
      .then((configs) => {
        if (active) setPermiteBajoCostoGeneral(configs.some((c) => Boolean(c?.permitirVentaBajoCostoGeneral)));
      })
      .catch(() => {
        if (active) setPermiteBajoCostoGeneral(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sucursalIds, user?.sucursalId, isSuperAdmin]);

  const fetchProductosPromociones = async (ids: string[] = sucursalIds, options?: { active?: () => boolean }) => {
    const requestId = ++dataRequestRef.current;
    const data = await invoke<ProductoPromocionPrecio[]>('get_productos_para_promociones', {
      sucursalIds: getScopedSucursalIds(ids),
    });
    if (options?.active && !options.active()) return;
    if (requestId !== dataRequestRef.current) return;
    setProductos(data);
  };

  const fetchData = async (options?: { active?: () => boolean }) => {
    const requestId = ++dataRequestRef.current;
    const [promosData, productosData] = await Promise.all([
      invoke<Promocion[]>('get_promociones'),
      invoke<ProductoPromocionPrecio[]>('get_productos_para_promociones', {
        sucursalIds: getScopedSucursalIds(isSuperAdmin ? [] : user?.sucursalId ? [user.sucursalId] : []),
      }),
    ]);
    if (options?.active && !options.active()) return;
    if (requestId !== dataRequestRef.current) return;
    setPromociones(promosData);
    setProductos(productosData);
  };

  useEffect(() => {
    let active = true;
    fetchData({ active: () => active }).catch((err) => {
      if (active) {
        setError(String(err));
        showFeedback(String(err), 'error');
      }
    });
    return () => {
      active = false;
    };
  }, [showFeedback, user?.role, user?.sucursalId]);

  const resetForm = () => {
    const defaultInicio = new Date();
    const defaultFin = new Date();
    defaultFin.setDate(defaultFin.getDate() + 7);
    setCurrentId(crypto.randomUUID());
    setNombre('');
    setTipoDescuento('PORCENTAJE');
    setValor('');
    setFechaInicio(toLocalInput(defaultInicio.toISOString()));
    setFechaFin(toLocalInput(defaultFin.toISOString()));
    setActivo(true);
    setProductoId('');
    setProductoInput('');
    setCategoriaId('');
    setCategoriaInput('');
    setMarcaId('');
    setMarcaInput('');
    setTipoAlcance('');
    setValorError('');
    setBajoCostoInfo('');
    setAlcanceError('');
    setFechaError('');
    setSucursalesError('');
    setSucursalIds(isSuperAdmin ? [] : user?.sucursalId ? [user.sucursalId] : []);
    setWarnings([]);
    setWarningSelections({});
    setOpenWarningDialog(false);
    setError('');
  };

  const handleOpen = (promo?: Promocion) => {
    if (promo) {
      setCurrentId(promo.id);
      setNombre(promo.nombre);
      setTipoDescuento(promo.tipoDescuento);
      setValor(String(promo.valor));
      setFechaInicio(toLocalInput(promo.fechaInicio));
      setFechaFin(toLocalInput(promo.fechaFin));
      setActivo(promo.activo);
      setProductoId(promo.productoId || '');
      setProductoInput(productos.find((producto) => producto.id === promo.productoId)?.descripcion ?? '');
      setCategoriaId(promo.categoriaId || '');
      setCategoriaInput(productos.find((p) => p.categoriaId === promo.categoriaId)?.categoria ?? promo.categoriaId ?? '');
      setMarcaId(promo.marca || '');
      setMarcaInput(productos.find((p) => p.marcaId === promo.marca)?.marca ?? promo.marca ?? '');
      setTipoAlcance(promo.productoId ? 'PRODUCTO' : promo.categoriaId ? 'CATEGORIA' : promo.marca ? 'MARCA' : '');
      setValorError('');
      setBajoCostoInfo('');
      setAlcanceError('');
      setFechaError('');
      setSucursalesError('');
      setSucursalIds(isSuperAdmin ? promo.sucursalIds : user?.sucursalId ? [user.sucursalId] : []);
      setError('');
      setInitialSnapshot({
        nombre: promo.nombre,
        tipoDescuento: promo.tipoDescuento,
        valor: String(promo.valor),
        fechaInicio: toLocalInput(promo.fechaInicio),
        fechaFin: toLocalInput(promo.fechaFin),
        activo: promo.activo,
        productoId: promo.productoId || '',
        categoriaId: promo.categoriaId || '',
        marcaId: promo.marca || '',
        tipoAlcance: promo.productoId ? 'PRODUCTO' : promo.categoriaId ? 'CATEGORIA' : promo.marca ? 'MARCA' : '',
        sucursalIds: isSuperAdmin ? promo.sucursalIds : user?.sucursalId ? [user.sucursalId] : [],
      });
      fetchProductosPromociones(isSuperAdmin ? promo.sucursalIds : user?.sucursalId ? [user.sucursalId] : []).catch((err) => {
        setError(String(err));
        showFeedback(String(err), 'error');
      });
    } else {
      resetForm();
      setInitialSnapshot(null);
      fetchProductosPromociones(isSuperAdmin ? [] : user?.sucursalId ? [user.sucursalId] : []).catch((err) => {
        setError(String(err));
        showFeedback(String(err), 'error');
      });
    }
    setOpen(true);
  };

  const toggleAll = () => {
    if (!isSuperAdmin) return;
    const next = allSelected ? [] : sucursalesDisponibles.map((sucursal) => sucursal.id);
    setSucursalesError('');
    setSucursalIds(next);
    fetchProductosPromociones(next).catch((err) => {
      setError(String(err));
      showFeedback(String(err), 'error');
    });
  };

  const toggleSucursal = (id: string) => {
    if (!isSuperAdmin) return;
    setSucursalIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      fetchProductosPromociones(next).catch((err) => {
        setError(String(err));
        showFeedback(String(err), 'error');
      });
      return next;
    });
  };

  const handleTipoAlcanceChange = (value: TipoAlcance) => {
    setTipoAlcance(value);
    setProductoId('');
    setProductoInput('');
    setCategoriaId('');
    setCategoriaInput('');
    setMarcaId('');
    setMarcaInput('');
    setAlcanceError('');
    setSucursalesError('');
  };

  const validateValor = () => {
    const numericValue = Number(valor || 0);
    if (!Number.isFinite(numericValue) || numericValue <= 0) {
      return tipoDescuento === 'PORCENTAJE'
        ? 'El porcentaje debe ser mayor a 0.'
        : 'El monto debe ser mayor a 0.';
    }
    if (tipoDescuento === 'PORCENTAJE' && (numericValue < 1 || numericValue > 100)) {
      return 'El porcentaje debe estar entre 1 y 100.';
    }
    if (tipoDescuento === 'MONTO_FIJO' && productoSeleccionado && numericValue > productoSeleccionado.precioVenta) {
      return 'El descuento no puede superar el precio de venta del producto.';
    }
if (tipoAlcance === 'PRODUCTO' && productoSeleccionado) {
      const descuento = tipoDescuento === 'PORCENTAJE'
        ? productoSeleccionado.precioVenta * (numericValue / 100)
        : numericValue;
      const precioFinal = productoSeleccionado.precioVenta - descuento;
      const costo = productoSeleccionado.precioCosto || 0;
      const precioMinimo = productoSeleccionado.precioMinimoVenta || 0;
      setBajoCostoInfo('');
      const piso = Math.max(costo, precioMinimo);
      if (piso > 0 && precioFinal < piso) {
        if (precioMinimo > 0 && precioMinimo >= costo) {
          return 'Este descuento dejaría el producto por debajo del precio mínimo de venta configurado.';
        }
        if (permiteBajoCostoGeneral) {
          setBajoCostoInfo('Este descuento deja el precio de venta por debajo del costo. El interruptor "venta bajo costo" está activo, por lo que puedes continuar, pero el backend confirmará cada sucursal.');
          return '';
        }
        return '¡Cuidado! Este descuento supera tu margen de ganancia y venderás este producto perdiendo dinero.';
      }
    }
    return '';
  };

  const validateAlcance = () => {
    if (!tipoAlcance) return 'Selecciona cómo se aplicará el descuento.';
    if (tipoAlcance === 'PRODUCTO' && !productoId) return 'Selecciona un producto para esta promoción.';
    if (tipoAlcance === 'CATEGORIA' && !categoriaId) return 'Selecciona una categoría para esta promoción.';
    if (tipoAlcance === 'MARCA' && !marcaId) return 'Selecciona una marca para esta promoción.';
    return '';
  };

  const validateFechas = () => {
    if (!fechaInicio || !fechaFin) return 'Captura fecha de inicio y fecha fin.';
    const inicio = new Date(fechaInicio).getTime();
    const fin = new Date(fechaFin).getTime();
    if (!Number.isFinite(inicio) || !Number.isFinite(fin)) return 'Las fechas de la promoción no son válidas.';
    if (fin <= inicio) return 'La fecha fin debe ser posterior a la fecha de inicio.';
    return '';
  };

  const validateSucursales = (ids: string[]) => (
    ids.length === 0 ? 'Selecciona al menos una sucursal para aplicar la promoción.' : ''
  );

  const handleSave = async () => {
    const finalSucursalIds = isSuperAdmin ? sucursalIds : user?.sucursalId ? [user.sucursalId] : [];

    const nextAlcanceError = validateAlcance();
    const nextValorError = validateValor();
    const nextFechaError = validateFechas();
    const nextSucursalesError = validateSucursales(finalSucursalIds);
    setAlcanceError(nextAlcanceError);
    setValorError(nextValorError);
    setFechaError(nextFechaError);
    setSucursalesError(nextSucursalesError);
    if (nextAlcanceError || nextValorError || nextFechaError || nextSucursalesError) {
      return;
    }

    const isEditingPromotion = promociones.some((promo) => promo.id === currentId);
    const confirmed = await confirmAction({
      title: isEditingPromotion ? 'Actualizar promoción' : 'Crear promoción',
      message: `¿Confirmas ${isEditingPromotion ? 'actualizar' : 'crear'} la promoción "${nombre}"?`,
      confirmText: isEditingPromotion ? 'Actualizar' : 'Crear',
    });
    if (!confirmed) return;

    setSaving(true);
    setError('');
    try {
      const result = await invoke<PromocionGuardarResult>('guardar_promocion', {
        promocion: {
          id: currentId,
          nombre,
          tipoDescuento,
          valor: Number(valor || 0),
          fechaInicio: fromLocalInput(fechaInicio),
          fechaFin: fromLocalInput(fechaFin),
          activo,
          productoId: productoId || null,
          categoriaId: categoriaId || null,
          marca: marcaId || null,
          sucursalIds: finalSucursalIds,
          perdidaPermitidaTargets: [],
        },
        force: false,
      });
      if (result.warnings.length > 0) {
        setWarnings(result.warnings);
        setWarningSelections(
          Object.fromEntries(result.warnings.map((warning) => [warningKey(warning), false])),
        );
        setOpenWarningDialog(true);
        setSaving(false);
        return;
      }
      setOpen(false);
      await fetchData();
      showFeedback('Promoción guardada correctamente.');
    } catch (err) {
      setError(String(err));
      showFeedback(String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleForceSave = async () => {
    const finalSucursalIds = isSuperAdmin ? sucursalIds : user?.sucursalId ? [user.sucursalId] : [];
    const perdidaPermitidaTargets: PromocionPerdidaTargetInput[] = warnings
      .filter((warning) => warningSelections[warningKey(warning)])
      .map((warning) => ({
        productoId: warning.productoId,
        sucursalId: warning.sucursalId,
      }));
    setForceSaving(true);
    try {
      await invoke('guardar_promocion', {
        promocion: {
          id: currentId,
          nombre,
          tipoDescuento,
          valor: Number(valor || 0),
          fechaInicio: fromLocalInput(fechaInicio),
          fechaFin: fromLocalInput(fechaFin),
          activo,
          productoId: productoId || null,
          categoriaId: categoriaId || null,
          marca: marcaId || null,
          sucursalIds: finalSucursalIds,
          perdidaPermitidaTargets,
        },
        force: true,
      });
      setOpenWarningDialog(false);
      setWarnings([]);
      setWarningSelections({});
      setOpen(false);
      await fetchData();
      showFeedback('Promoción guardada con pérdida autorizada.');
    } catch (err) {
      showFeedback(String(err), 'error');
    } finally {
      setForceSaving(false);
    }
  };

  const toggleWarningSelection = (warning: PromocionWarning) => {
    const key = warningKey(warning);
    setWarningSelections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleAllWarnings = () => {
    const nextValue = !allWarningsSelected;
    setWarningSelections(
      Object.fromEntries(warnings.map((warning) => [warningKey(warning), nextValue])),
    );
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await invoke('eliminar_promocion', { id });
      await fetchData();
      setDeleteTarget(null);
      showFeedback('Promoción eliminada correctamente.');
    } catch (err) {
      setError(String(err));
      showFeedback(String(err), 'error');
    } finally {
      setDeletingId('');
    }
  };

  const getSucursalNombre = (id: string) => sucursales.find((sucursal) => sucursal.id === id)?.nombre || id;
  const getProductoNombre = (id?: string | null) => productos.find((producto) => producto.id === id)?.descripcion || id || '-';
  const formatRange = (min: number, max: number) => (
    Math.abs(min - max) < 0.005 ? formatMoney(min) : `${formatMoney(min)} - ${formatMoney(max)}`
  );

  const getAlcanceLabel = (promo: Promocion) => {
    if (promo.productoId) return getProductoNombre(promo.productoId);
    if (promo.categoriaId) {
      const cat = categorias.find((c) => c.id === promo.categoriaId)?.nombre ?? productos.find((p) => p.categoriaId === promo.categoriaId)?.categoria;
      return `Categoría: ${cat ?? promo.categoriaId}`;
    }
    if (promo.marca) {
      const m = marcas.find((mar) => mar.id === promo.marca)?.nombre ?? productos.find((p) => p.marcaId === promo.marca)?.marca;
      return `Marca: ${m ?? promo.marca}`;
    }
    return 'Sin alcance';
  };

  const getEstadoPromo = (promo: Promocion) => {
    const now = Date.now();
    const inicio = new Date(promo.fechaInicio).getTime();
    const fin = new Date(promo.fechaFin).getTime();
    if (!promo.activo) return { label: 'Inactiva', color: 'default' as const };
    if (Number.isFinite(inicio) && now < inicio) return { label: 'Programada', color: 'info' as const };
    if (Number.isFinite(fin) && now > fin) return { label: 'Expirada', color: 'warning' as const };
    return { label: 'Vigente', color: 'success' as const };
  };

  const promocionesFiltradas = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const fi = filterFechaInicio ? new Date(`${filterFechaInicio}T00:00:00`).getTime() : null;
    const ff = filterFechaFin ? new Date(`${filterFechaFin}T23:59:59`).getTime() : null;
    return promociones.filter((promo) => {
      if (q && !promo.nombre.toLowerCase().includes(q) && !getAlcanceLabel(promo).toLowerCase().includes(q)) return false;
      if (fi) {
        const fin = new Date(promo.fechaFin).getTime();
        if (fin < fi) return false;
      }
      if (ff) {
        const inicio = new Date(promo.fechaInicio).getTime();
        if (inicio > ff) return false;
      }
      return true;
    });
  }, [promociones, searchText, filterFechaInicio, filterFechaFin]);

  const promocionesPager = useLocalPagination(promocionesFiltradas);
  const isEditingPromotion = promociones.some((promo) => promo.id === currentId);
  const hasChanges = useDirty({ nombre, tipoDescuento, valor, fechaInicio, fechaFin, activo, productoId, categoriaId, marcaId, tipoAlcance, sucursalIds }, initialSnapshot);
  const saveDisabled = saving || !nombre || !valor || !fechaInicio || !fechaFin || !tipoAlcance || (isSuperAdmin && sucursalIds.length === 0) || (isEditingPromotion && !hasChanges);

  useDialogHotkeys({
    open,
    disabled: saveDisabled,
    cancelDisabled: saving,
    onConfirm: handleSave,
    onCancel: () => setOpen(false),
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, mb: 3, gap: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Promociones y descuentos
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Administra descuentos por producto, categoría o marca con alcance por sucursal.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ModuleHelpButton moduleId="promociones" />
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => handleOpen()} disableElevation sx={{ borderRadius: '10px' }}>
            Nueva promoción
          </Button>
        </Box>
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <TextField
            label="Buscar promoción"
            value={searchText}
            onChange={(e) => { setSearchText(e.target.value); promocionesPager.resetPage(); }}
            placeholder="Nombre o alcance..."
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }}
            sx={{ flex: '3 1 320px', minWidth: { xs: '100%', sm: 260 } }}
          />
          <TextField
            label="Vigencia desde"
            type="date"
            value={filterFechaInicio}
            onChange={(e) => { setFilterFechaInicio(e.target.value); promocionesPager.resetPage(); }}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: '0 1 160px', minWidth: { xs: '100%', sm: 140 } }}
          />
          <TextField
            label="Vigencia hasta"
            type="date"
            value={filterFechaFin}
            onChange={(e) => { setFilterFechaFin(e.target.value); promocionesPager.resetPage(); }}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: '0 1 160px', minWidth: { xs: '100%', sm: 140 } }}
          />
          {(searchText || filterFechaInicio || filterFechaFin) && (
            <Button
              variant="text"
              color="error"
              size="small"
              onClick={() => { setSearchText(''); setFilterFechaInicio(''); setFilterFechaFin(''); promocionesPager.resetPage(); }}
              sx={{ alignSelf: 'center', whiteSpace: 'nowrap' }}
            >
              Limpiar filtros
            </Button>
          )}
        </Box>
      </Paper>

      <BusinessTable
        showRowNumber
        rowNumberPage={promocionesPager.page}
        rowNumberPageSize={promocionesPager.pageSize}
        headers={[
          { label: 'Promoción' },
          { label: 'Alcance' },
          { label: 'Descuento' },
          { label: 'Vigencia' },
          { label: 'Estado' },
          { label: 'Sucursales' },
          { label: 'Acciones' },
        ]}
      >
        <TableBody>
              {promocionesPager.paginatedRows.map((promo, index) => {
                const estado = getEstadoPromo(promo);
                return (
                <TableRow key={promo.id} hover>
                  <RowNumberCell index={index} />
                  <TableCell sx={{ minWidth: 220 }}>
                    <Typography variant="body2" sx={{ fontWeight: 800 }}>{promo.nombre}</Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 320, pr: 3 }}>
                    <Typography variant="body2" noWrap title={getAlcanceLabel(promo)} sx={{ fontWeight: 600 }}>
                      {getAlcanceLabel(promo)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {promo.productoId ? 'Producto específico' : promo.categoriaId ? 'Categoría completa' : 'Marca completa'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Chip
                      label={promo.tipoDescuento === 'PORCENTAJE' ? `${promo.valor}% OFF` : `${formatMoney(promo.valor)} OFF`}
                      color="primary"
                      variant="outlined"
                      size="small"
                      sx={{ borderRadius: '6px', fontWeight: 800 }}
                    />
                  </TableCell>
                  <TableCell>
                    <Stack spacing={0.25}>
                      <Typography variant="body2">{new Date(promo.fechaInicio).toLocaleDateString()}</Typography>
                      <Typography variant="caption" color="text.secondary">al {new Date(promo.fechaFin).toLocaleDateString()}</Typography>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <StatusChip label={estado.label} color={estado.color} />
                  </TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                      {promo.sucursalIds.map((id) => (
                        <Chip key={id} label={getSucursalNombre(id)} size="small" sx={{ borderRadius: '6px' }} />
                      ))}
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Button size="small" onClick={() => handleOpen(promo)} disabled={Boolean(deletingId)}>Editar</Button>
                    <AsyncButton
                      size="small"
                      color="error"
                      startIcon={<DeleteIcon />}
                      onClick={() => setDeleteTarget(promo)}
                      disabled={Boolean(deletingId)}
                      loading={deletingId === promo.id}
                      loadingText="Eliminando..."
                    >
                      Eliminar
                    </AsyncButton>
                  </TableCell>
                </TableRow>
                );
              })}
              {promocionesFiltradas.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} align="center">
                    <EmptyState icon={<LocalOfferOutlined />} title={promociones.length === 0 ? 'No hay promociones configuradas.' : 'No se encontraron promociones con los filtros aplicados.'} />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
          page={promocionesPager.page}
          pageSize={promocionesPager.pageSize}
          totalPages={promocionesPager.totalPages}
          totalRows={promocionesPager.totalRows}
          fromRow={promocionesPager.fromRow}
          toRow={promocionesPager.toRow}
          canPreviousPage={promocionesPager.canPreviousPage}
          canNextPage={promocionesPager.canNextPage}
          onPreviousPage={promocionesPager.previousPage}
          onNextPage={promocionesPager.nextPage}
          onPageSizeChange={promocionesPager.setPageSize}
          rowLabel="promociones"
        />

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ pb: 1 }}>
          {isEditingPromotion ? 'Editar promoción' : 'Nueva promoción'}
          <Typography variant="body2" color="text.secondary">
            Define descuento, alcance, vigencia y sucursales.
          </Typography>
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ gap: 3 }}>
          <Stack spacing={3}>
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1.5 }}>
                Datos del descuento
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.4fr 1fr 0.8fr 0.8fr' }, gap: 2 }}>
                <TextField label="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
                <TextField select label="Tipo" value={tipoDescuento} onChange={(e) => {
                  setTipoDescuento(e.target.value as TipoDescuento);
                  setValorError('');
                  setBajoCostoInfo('');
                }}>
                  <MenuItem value="PORCENTAJE">Porcentaje</MenuItem>
                  <MenuItem value="MONTO_FIJO">Monto fijo</MenuItem>
                </TextField>
                <TextField
                  label="Valor"
                  type="number"
                  value={valor}
                  onChange={(e) => {
                    setValor(e.target.value);
                    setValorError('');
                    setBajoCostoInfo('');
                  }}
                  required
                  error={Boolean(valorError)}
                  helperText={valorError || bajoCostoInfo || (tipoDescuento === 'PORCENTAJE' ? 'Entre 1 y 100.' : 'Monto neto a descontar.')}
                  slotProps={{
                    htmlInput: { min: tipoDescuento === 'PORCENTAJE' ? 1 : 0.01, max: tipoDescuento === 'PORCENTAJE' ? 100 : undefined, step: '0.01' },
                    input: {
                      startAdornment: tipoDescuento === 'MONTO_FIJO' ? <InputAdornment position="start">$</InputAdornment> : undefined,
                      endAdornment: tipoDescuento === 'PORCENTAJE' ? <InputAdornment position="end">%</InputAdornment> : undefined,
                    },
                  }}
                />
                <TextField select label="Estado" value={activo ? '1' : '0'} onChange={(e) => setActivo(e.target.value === '1')}>
                  <MenuItem value="1">Activa</MenuItem>
                  <MenuItem value="0">Inactiva</MenuItem>
                </TextField>
              </Box>
            </Box>

            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1.5 }}>
                Alcance
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '260px 1fr' }, gap: 2, alignItems: 'start' }}>
                <TextField
                  select
                  label="Aplicar descuento por"
                  value={tipoAlcance}
                  onChange={(e) => handleTipoAlcanceChange(e.target.value as TipoAlcance)}
                  error={Boolean(alcanceError && !tipoAlcance)}
                  helperText={alcanceError && !tipoAlcance ? alcanceError : ' '}
                >
                  <MenuItem value="">Seleccionar</MenuItem>
                  <MenuItem value="PRODUCTO">Producto</MenuItem>
                  <MenuItem value="CATEGORIA">Categoría</MenuItem>
                  <MenuItem value="MARCA">Marca</MenuItem>
                </TextField>

                {tipoAlcance === 'PRODUCTO' && (
                  <Autocomplete
                    options={productosOpciones}
                    value={productos.find((producto) => producto.id === productoId) ?? null}
                    inputValue={productoInput}
                    onInputChange={(_, value, reason) => {
                      setProductoInput(value);
                      if (reason === 'clear') setProductoId('');
                      setAlcanceError('');
                    }}
                    onChange={(_, value) => {
                      setProductoId(value?.id ?? '');
                      setProductoInput(value?.descripcion ?? '');
                      setAlcanceError('');
                      setValorError('');
                    }}
                    getOptionLabel={(option) => `${option.descripcion}${option.marca ? ` · ${option.marca}` : ''}`}
                    isOptionEqualToValue={(option, value) => option.id === value.id}
                    filterOptions={(options) => options}
                    noOptionsText="Escribe al menos 2 letras para buscar productos"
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
                          <Box sx={{ minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {option.descripcion}
                            </Typography>
                            <Typography variant="caption" color="text.secondary" noWrap>
                              {[option.marca, option.codigoProveedor || option.claveProducto || option.id].filter(Boolean).join(' · ')}
                            </Typography>
                          </Box>
                          <Typography variant="body2" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {formatMoney(option.precioVenta)}
                          </Typography>
                        </Box>
                      </Box>
                    );
                  }}
                  renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Producto"
                        error={Boolean(alcanceError)}
                        helperText={
                          alcanceError
                          || (productoSeleccionado
                            ? `Venta: ${formatRange(productoSeleccionado.precioVentaMin, productoSeleccionado.precioVentaMax)} · Costo: ${formatRange(productoSeleccionado.precioCostoMin, productoSeleccionado.precioCostoMax)} · Mínimo: ${productoSeleccionado.precioMinimoVenta > 0 ? formatMoney(productoSeleccionado.precioMinimoVenta) : 'No aplica'}`
                            : '')
                        }
                      />
                    )}
                  />
                )}

                {tipoAlcance === 'CATEGORIA' && (
                  <Autocomplete
                    options={categoriasOpciones}
                    value={categorias.find((c) => c.id === categoriaId) ?? null}
                    inputValue={categoriaInput}
                    onInputChange={(_, value, reason) => {
                      setCategoriaInput(value);
                      if (reason === 'clear') setCategoriaId('');
                      setAlcanceError('');
                    }}
                    onChange={(_, value) => {
                      setCategoriaId(value?.id ?? '');
                      setCategoriaInput(value?.nombre ?? '');
                      setAlcanceError('');
                    }}
                    getOptionLabel={(option) => option.nombre}
                    isOptionEqualToValue={(option, value) => option.id === value.id}
                    filterOptions={(options) => options}
                    noOptionsText="Escribe al menos 2 letras para buscar categoría"
                    renderInput={(params) => <TextField {...params} label="Categoría" error={Boolean(alcanceError)} helperText={alcanceError} />}
                  />
                )}

                {tipoAlcance === 'MARCA' && (
                  <Autocomplete
                    options={marcasOpciones}
                    value={marcas.find((m) => m.id === marcaId) ?? null}
                    inputValue={marcaInput}
                    onInputChange={(_, value, reason) => {
                      setMarcaInput(value);
                      if (reason === 'clear') setMarcaId('');
                      setAlcanceError('');
                    }}
                    onChange={(_, value) => {
                      setMarcaId(value?.id ?? '');
                      setMarcaInput(value?.nombre ?? '');
                      setAlcanceError('');
                    }}
                    getOptionLabel={(option) => option.nombre}
                    isOptionEqualToValue={(option, value) => option.id === value.id}
                    filterOptions={(options) => options}
                    noOptionsText="Escribe al menos 2 letras para buscar marca"
                    renderInput={(params) => <TextField {...params} label="Marca" error={Boolean(alcanceError)} helperText={alcanceError} />}
                  />
                )}
              </Box>
            </Box>

            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1.5 }}>
                Vigencia
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
                <TextField
                  label="Fecha inicio"
                  type="datetime-local"
                  value={fechaInicio}
                  onChange={(e) => {
                    setFechaInicio(e.target.value);
                    setFechaError('');
                  }}
                  error={Boolean(fechaError)}
                  helperText={fechaError || ' '}
                  slotProps={{ inputLabel: { shrink: true } }}
                  required
                />
                <TextField
                  label="Fecha fin"
                  type="datetime-local"
                  value={fechaFin}
                  onChange={(e) => {
                    setFechaFin(e.target.value);
                    setFechaError('');
                  }}
                  error={Boolean(fechaError)}
                  helperText={fechaError || ' '}
                  slotProps={{ inputLabel: { shrink: true } }}
                  required
                />
              </Box>
            </Box>

          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>
              Sucursales
            </Typography>
            {sucursalesError && (
              <Typography variant="caption" color="error.main" sx={{ display: 'block', mb: 1 }}>
                {sucursalesError}
              </Typography>
            )}
            {isSuperAdmin && (
              <FormControlLabel
                control={<Checkbox checked={allSelected} indeterminate={sucursalIds.length > 0 && !allSelected} onChange={toggleAll} />}
                label="Seleccionar todas"
              />
            )}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' }, gap: 0.5 }}>
              {sucursalesDisponibles.map((sucursal) => (
                <FormControlLabel
                  key={sucursal.id}
                  control={
                    <Checkbox
                      checked={sucursalIds.includes(sucursal.id)}
                      onChange={() => {
                        setSucursalesError('');
                        toggleSucursal(sucursal.id);
                      }}
                      disabled={!isSuperAdmin}
                    />
                  }
                  label={sucursal.nombre}
                />
              ))}
            </Box>
          </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={handleSave}
            disabled={saveDisabled}
            loading={saving}
            loadingText="Guardando..."
          >
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>
      <Dialog
        open={openWarningDialog}
        onClose={() => {
          setOpenWarningDialog(false);
          setWarningSelections({});
        }}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700, color: 'warning.main' }}>
          ⚠ Productos que quedarán por debajo del costo o mínimo
        </DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            {warnings.length} producto{warnings.length !== 1 ? 's' : ''} quedar{warnings.length !== 1 ? 'án' : 'á'} por debajo del costo o precio mínimo configurado. Activa solo los productos en los que sí quieres permitir pérdida.
          </Alert>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" align="center">
                  <Checkbox
                    checked={allWarningsSelected}
                    indeterminate={someWarningsSelected}
                    onChange={toggleAllWarnings}
                  />
                </TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Producto</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Sucursal</TableCell>
                <TableCell sx={{ fontWeight: 600 }} align="right">Precio actual</TableCell>
                <TableCell sx={{ fontWeight: 600 }} align="right">Precio final</TableCell>
                <TableCell sx={{ fontWeight: 600 }} align="right">Costo</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Motivo</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {warnings.map((w, i) => (
                <TableRow key={i}>
                  <TableCell padding="checkbox" align="center">
                    <Checkbox
                      checked={Boolean(warningSelections[warningKey(w)])}
                      onChange={() => toggleWarningSelection(w)}
                    />
                  </TableCell>
                  <TableCell>{w.descripcion}</TableCell>
                  <TableCell>{w.sucursal}</TableCell>
                  <TableCell align="right">{formatMoney(w.precioOriginal)}</TableCell>
                  <TableCell align="right" sx={{ color: 'error.main', fontWeight: 600 }}>{formatMoney(w.precioFinal)}</TableCell>
                  <TableCell align="right">{formatMoney(w.costo)}</TableCell>
                  <TableCell>{w.motivo}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setOpenWarningDialog(false);
              setWarningSelections({});
            }}
            color="inherit"
          >
            Cancelar
          </Button>
          <AsyncButton
            variant="contained"
            color="warning"
            onClick={handleForceSave}
            loading={forceSaving}
            loadingText="Guardando..."
          >
            Guardar selección
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <ConfirmActionDialog
        open={Boolean(deleteTarget)}
        title="Eliminar promoción"
        message={`¿Eliminar la promoción "${deleteTarget?.nombre ?? ''}"?`}
        confirmText="Eliminar"
        confirmColor="error"
        loading={Boolean(deletingId)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) return handleDelete(deleteTarget.id);
        }}
      />
    </Box>
  );
}
