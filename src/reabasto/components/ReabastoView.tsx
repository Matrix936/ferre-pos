import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useNavigate } from 'react-router-dom';
import {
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
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  SelectChangeEvent,
  Stack,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { AddShoppingCart, AssignmentOutlined, CheckCircle, Download, LocalShipping, RemoveShoppingCart, Refresh } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { EmptyState } from '../../shared/components/EmptyState';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfig } from '../../config/context/ConfigContext';
import { formatMoney } from '../../utils/money';
import { ProductoInventario } from '../../inventario/types';

interface ReabastoSugeridoItem {
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  marca: string;
  categoria: string;
  unidad: string;
  proveedorId: string;
  proveedorNombre: string;
  sucursalId: string;
  sucursalNombre: string;
  stock: number;
  stockMinimo: number;
  ventas30Dias: number;
  sugerido: number;
  costoPromedio: number;
  precioVenta: number;
  costoEstimado: number;
  motivo: string;
  origen?: string;
}

interface ReabastoSugeridoPage {
  rows: ReabastoSugeridoItem[];
  total: number;
  allItems: ReabastoSugeridoItem[];
}

interface OrdenCompraSugeridaResumen {
  id: string;
  sucursalId: string;
  sucursalNombre: string;
  proveedorId: string;
  proveedorNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  estado: string;
  observaciones: string;
  totalEstimado: number;
  totalItems: number;
  comprasGeneradas: number;
  compraId?: string | null;
}

interface OrdenCompraSugeridaPage {
  rows: OrdenCompraSugeridaResumen[];
  total: number;
}

interface ReabastoOrdenDetalleDraft {
  productoId: string;
  descripcion: string;
  proveedorId: string;
  cantidadSugerida: number;
  cantidadConfirmada: string;
  precioCostoSugerido: number;
  costoPromedioSugerido: number;
  ventas30Dias: number;
  origen: string;
}

interface OrdenCompraDetalleRow {
  productoId: string;
  descripcion: string;
  codigoBarras: string;
  marca: string;
  unidad: string;
  cantidadSugerida: number;
  cantidadConfirmada: number;
  precioCostoSugerido: number;
}

interface EmpresaConfigFiscal {
  rfc: string;
  razonSocial: string;
  regimenFiscal: string;
  registroPatronal?: string | null;
  actualizadoAt: string;
}

function formatDate(value: string) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('es-MX');
}

function statusChipColor(status: string): 'default' | 'success' | 'warning' | 'error' {
  switch (status.toUpperCase()) {
    case 'CONFIRMADA':
      return 'warning';
    case 'PARCIAL':
      return 'warning';
    case 'RECIBIDA':
      return 'success';
    case 'CANCELADA':
      return 'error';
    default:
      return 'default';
  }
}

export function ReabastoView() {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { confirmAction } = useConfirm();
  const { showFeedback } = useFeedback();
  const { logo } = useConfig();
  const navigate = useNavigate();

  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const [selectedSucursalId, setSelectedSucursalId] = useState(user?.sucursalId ?? '');
  const sucursalScope = isSuperAdmin ? selectedSucursalId : user?.sucursalId ?? '';

  const [suggestions, setSuggestions] = useState<ReabastoSugeridoItem[]>([]);
  const [suggestionTotal, setSuggestionTotal] = useState(0);
  const [suggestionPage, setSuggestionPage] = useState(0);
  const [suggestionPageSize, setSuggestionPageSize] = useState(10);
  const [allMatchingItems, setAllMatchingItems] = useState<ReabastoSugeridoItem[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [suggestionSearch, setSuggestionSearch] = useState('');
  const [suggestionProveedorFilter, setSuggestionProveedorFilter] = useState('');

  const [orders, setOrders] = useState<OrdenCompraSugeridaResumen[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersPage, setOrdersPage] = useState(0);
  const [ordersPageSize, setOrdersPageSize] = useState(10);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [ordersSearch, setOrdersSearch] = useState('');
  const [ordersEstadoFilter, setOrdersEstadoFilter] = useState('');
  const [ordersFechaInicio, setOrdersFechaInicio] = useState('');
  const [ordersFechaFin, setOrdersFechaFin] = useState('');

  const [selectedRows, setSelectedRows] = useState<ReabastoSugeridoItem[]>([]);
  const [orderDialogOpen, setOrderDialogOpen] = useState(false);
  const [orderNotes, setOrderNotes] = useState('');
  const [draftRows, setDraftRows] = useState<ReabastoOrdenDetalleDraft[]>([]);
  const [savingOrder, setSavingOrder] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  const [manualSearchText, setManualSearchText] = useState('');
  const [manualSearchResults, setManualSearchResults] = useState<ProductoInventario[]>([]);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const [manualSearching, setManualSearching] = useState(false);

  useEffect(() => {
    if (!isSuperAdmin && user?.sucursalId) {
      setSelectedSucursalId(user.sucursalId);
    }
    if (isSuperAdmin && !selectedSucursalId && sucursales.length > 0) {
      setSelectedSucursalId(sucursales[0].id);
    }
  }, [isSuperAdmin, selectedSucursalId, sucursales, user?.sucursalId]);

  useEffect(() => {
    if (!sucursalScope) return;
    let active = true;
    setLoadingSuggestions(true);
    invoke<ReabastoSugeridoPage>('get_reabasto_sugerido', {
      sucursalId: isSuperAdmin ? sucursalScope : null,
      page: suggestionPage,
      pageSize: suggestionPageSize,
    })
      .then((data) => {
        if (!active) return;
        setSuggestions(data.rows ?? []);
        setSuggestionTotal(Number(data.total ?? 0));
        setAllMatchingItems(data.allItems ?? []);
      })
      .catch((error) => {
        if (!active) return;
        showFeedback(`No se pudo cargar el reabasto sugerido: ${String(error)}`, 'error');
        setSuggestions([]);
        setSuggestionTotal(0);
      })
      .finally(() => {
        if (active) setLoadingSuggestions(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, pageSizeKey(suggestionPage, suggestionPageSize), showFeedback, sucursalScope]);

  useEffect(() => {
    if (!sucursalScope) return;
    let active = true;
    setLoadingOrders(true);
    invoke<OrdenCompraSugeridaPage>('get_ordenes_compra', {
      sucursalId: isSuperAdmin ? sucursalScope : null,
      page: ordersPage,
      pageSize: ordersPageSize,
    })
      .then((data) => {
        if (!active) return;
        setOrders(data.rows ?? []);
        setOrdersTotal(Number(data.total ?? 0));
      })
      .catch((error) => {
        if (!active) return;
        showFeedback(`No se pudo cargar el historial de órdenes: ${String(error)}`, 'error');
        setOrders([]);
        setOrdersTotal(0);
      })
      .finally(() => {
        if (active) setLoadingOrders(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, pageSizeKey(ordersPage, ordersPageSize), showFeedback, sucursalScope]);

  const totalSuggestionsPages = Math.max(1, Math.ceil(suggestionTotal / suggestionPageSize));
  const totalOrdersPages = Math.max(1, Math.ceil(ordersTotal / ordersPageSize));

  const selectedProveedorId = selectedRows[0]?.proveedorId ?? '';

  const selectedSupplierMismatch = useMemo(
    () => selectedRows.some((row) => row.proveedorId !== selectedProveedorId),
    [selectedProveedorId, selectedRows],
  );

  const availableSuggestionProviders = useMemo(
    () =>
      Array.from(
        new Map(
          suggestions
            .filter((item) => item.proveedorId.trim())
            .map((item) => [item.proveedorId, item.proveedorNombre || item.proveedorId]),
        ).entries(),
      ).map(([id, nombre]) => ({ id, nombre })),
    [suggestions],
  );

  const filteredSuggestions = useMemo(() => {
    const query = suggestionSearch.trim().toLowerCase();
    return suggestions.filter((item) => {
      const matchesProvider = !suggestionProveedorFilter || item.proveedorId === suggestionProveedorFilter;
      if (!matchesProvider) return false;
      if (!query) return true;
      return [
        item.descripcion,
        item.proveedorNombre,
        item.sucursalNombre,
        item.marca,
        item.categoria,
        item.motivo,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [suggestionProveedorFilter, suggestionSearch, suggestions]);

  const filteredOrders = useMemo(() => {
    const query = ordersSearch.trim().toLowerCase();
    const fi = ordersFechaInicio ? new Date(`${ordersFechaInicio}T00:00:00`).getTime() : null;
    const ff = ordersFechaFin ? new Date(`${ordersFechaFin}T23:59:59`).getTime() : null;
    return orders.filter((orden) => {
      const matchesEstado = !ordersEstadoFilter || orden.estado === ordersEstadoFilter;
      if (!matchesEstado) return false;
      if (fi || ff) {
        const fecha = new Date(orden.fecha).getTime();
        if (!Number.isFinite(fecha)) return !fi && !ff;
        if (fi && fecha < fi) return false;
        if (ff && fecha > ff) return false;
      }
      if (!query) return true;
      return [
        orden.id,
        orden.proveedorNombre,
        orden.sucursalNombre,
        orden.estado,
        orden.usuarioNombre,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [orders, ordersEstadoFilter, ordersSearch, ordersFechaInicio, ordersFechaFin]);

  const selectableFilteredSuggestions = useMemo(
    () => filteredSuggestions.filter((item) => item.proveedorId.trim()),
    [filteredSuggestions],
  );

  const bulkSelectionProviderId = useMemo(() => {
    if (selectedProveedorId) return selectedProveedorId;
    const unique = Array.from(new Set(selectableFilteredSuggestions.map((item) => item.proveedorId)));
    return unique.length === 1 ? unique[0] : '';
  }, [selectableFilteredSuggestions, selectedProveedorId]);

  const visibleSelectableSuggestions = useMemo(
    () =>
      bulkSelectionProviderId
        ? selectableFilteredSuggestions.filter((item) => item.proveedorId === bulkSelectionProviderId)
        : [],
    [bulkSelectionProviderId, selectableFilteredSuggestions],
  );

  const allVisibleSelected =
    visibleSelectableSuggestions.length > 0 &&
    visibleSelectableSuggestions.every((item) =>
      selectedRows.some((row) => row.productoId === item.productoId && row.sucursalId === item.sucursalId),
    );

  const someVisibleSelected =
    visibleSelectableSuggestions.some((item) =>
      selectedRows.some((row) => row.productoId === item.productoId && row.sucursalId === item.sucursalId),
    ) && !allVisibleSelected;

  const clearSelection = () => {
    setSelectedRows([]);
    setDraftRows([]);
    setOrderNotes('');
  };

  const handleManualSearch = useCallback((value: string) => {
    setManualSearchText(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!value.trim() || value.trim().length < 2) {
      setManualSearchResults([]);
      return;
    }
    searchTimer.current = setTimeout(async () => {
      setManualSearching(true);
      try {
        const results = await invoke<ProductoInventario[]>('buscar_productos_para_reabasto', {
          sucursalId: sucursalScope,
          query: value.trim(),
          proveedorId: null,
        });
        setManualSearchResults(results);
      } catch {
        setManualSearchResults([]);
      } finally {
        setManualSearching(false);
      }
    }, 300);
  }, [sucursalScope]);

  const handleAddManualProduct = useCallback((producto: ProductoInventario) => {
    setManualSearchText('');
    setManualSearchResults([]);

    if (!producto.proveedorId?.trim()) {
      showFeedback('Este producto no tiene proveedor válido y no puede agregarse a una orden.', 'warning');
      return;
    }

    if (suggestions.some((s) => s.productoId === producto.id)) {
      showFeedback('Este producto ya está en la lista. Selecciónalo con el checkbox.', 'warning');
      return;
    }

    const sucursalNombre = sucursales.find((s) => s.id === sucursalScope)?.nombre ?? sucursalScope ?? '';

    const manualItem: ReabastoSugeridoItem = {
      productoId: producto.id,
      codigoProveedor: producto.codigoProveedor || '',
      descripcion: producto.descripcion,
      marca: producto.marca || '',
      categoria: producto.categoria || '',
      unidad: producto.unidad || 'Pieza',
      proveedorId: producto.proveedorId || '',
      proveedorNombre: (producto as any).proveedorNombre || producto.proveedorId || '',
      sucursalId: sucursalScope || '',
      sucursalNombre,
      stock: producto.stock ?? 0,
      stockMinimo: 0,
      ventas30Dias: 0,
      sugerido: 1,
      costoPromedio: producto.costoPromedio || 0,
      precioVenta: producto.precioVenta || 0,
      costoEstimado: (producto.costoPromedio || 0) * 1,
      motivo: 'Agregado manual',
      origen: 'MANUAL',
    };
    setSuggestions((prev) => [manualItem, ...prev]);
    setSuggestionTotal((prev) => prev + 1);
    toggleSelection(manualItem);
    showFeedback(`${producto.descripcion} agregado a la selección`, 'success');
  }, [suggestions, selectedRows, sucursalScope, sucursales, showFeedback]);

  const toggleSelection = (item: ReabastoSugeridoItem) => {
    if (!item.proveedorId.trim()) {
      showFeedback('Este producto no tiene proveedor válido y no puede entrar a una orden.', 'warning');
      return;
    }

    setSelectedRows((current) => {
      const exists = current.some((row) => row.productoId === item.productoId);
      if (exists) {
        setDraftRows((draft) => draft.filter((row) => row.productoId !== item.productoId));
        if (item.origen === 'MANUAL') {
          setSuggestions((prev) => prev.filter((s) => s.productoId !== item.productoId));
          setSuggestionTotal((prev) => Math.max(prev - 1, 0));
        }
        return current.filter((row) => row.productoId !== item.productoId);
      }

      if (current.length > 0 && current[0].proveedorId !== item.proveedorId) {
        showFeedback('Selecciona productos del mismo proveedor para generar una sola orden.', 'warning');
        return current;
      }

      setDraftRows((draft) => [
        ...draft,
        {
          productoId: item.productoId,
          descripcion: item.descripcion,
          proveedorId: item.proveedorId,
          cantidadSugerida: item.sugerido,
          cantidadConfirmada: String(item.sugerido.toFixed(3)),
          precioCostoSugerido: item.costoPromedio,
          costoPromedioSugerido: item.costoPromedio,
          ventas30Dias: item.ventas30Dias,
          origen: item.origen || 'SISTEMA',
        },
      ]);
      return [...current, item];
    });
  };

  const toggleSelectAllVisible = () => {
    if (!visibleSelectableSuggestions.length) {
      showFeedback('No hay productos visibles seleccionables para marcar.', 'warning');
      return;
    }

    if (!bulkSelectionProviderId) {
      showFeedback('Filtra o selecciona un solo proveedor antes de marcar todos los productos.', 'warning');
      return;
    }

    setSelectedRows((current) => {
      if (allVisibleSelected) {
        setDraftRows([]);
        return [];
      }

      const allProviderItems = allMatchingItems.filter(
        (item) => item.proveedorId === bulkSelectionProviderId,
      );
      const newItems = allProviderItems.filter(
        (item) =>
          !current.some((row) => row.productoId === item.productoId && row.sucursalId === item.sucursalId),
      );

      setDraftRows((draft) => {
        const existingIds = new Set(draft.map((row) => row.productoId));
        return [
          ...draft,
          ...newItems
            .filter((item) => !existingIds.has(item.productoId))
            .map((item) => ({
              productoId: item.productoId,
              descripcion: item.descripcion,
              proveedorId: item.proveedorId,
              cantidadSugerida: item.sugerido,
              cantidadConfirmada: String(item.sugerido.toFixed(3)),
              precioCostoSugerido: item.costoPromedio,
              costoPromedioSugerido: item.costoPromedio,
              ventas30Dias: item.ventas30Dias,
              origen: 'SISTEMA',
            })),
        ];
      });

      return [...current, ...newItems];
    });
  };

  const handleOpenOrderDialog = () => {
    if (!selectedRows.length) {
      showFeedback('Selecciona al menos un producto para crear una orden.', 'warning');
      return;
    }
    if (selectedSupplierMismatch) {
      showFeedback('La selección contiene productos de proveedores diferentes.', 'warning');
      return;
    }
    setDraftRows(
      selectedRows.map((row) => ({
        productoId: row.productoId,
        descripcion: row.descripcion,
        proveedorId: row.proveedorId,
        cantidadSugerida: row.sugerido,
        cantidadConfirmada: String(row.sugerido.toFixed(3)),
        precioCostoSugerido: row.costoPromedio,
        costoPromedioSugerido: row.costoPromedio,
        ventas30Dias: row.ventas30Dias,
        origen: (row as any).origen || 'SISTEMA',
      })),
    );
    setOrderDialogOpen(true);
  };

  const updateDraftQuantity = (productoId: string, value: string) => {
    setDraftRows((current) => current.map((row) => (row.productoId === productoId ? { ...row, cantidadConfirmada: value } : row)));
  };

  const handleCreateOrder = async () => {
    if (savingOrder) return;
    if (!sucursalScope || !selectedRows.length) return;
    if (!selectedProveedorId) {
      showFeedback('La orden requiere proveedor válido.', 'warning');
      return;
    }

    const confirmed = await confirmAction({
      title: 'Generar orden de compra',
      message: `Se generará una orden con ${selectedRows.length} producto(s) para reabasto. El flujo no modifica stock, solo prepara la compra.`,
      confirmText: 'Generar',
    });
    if (!confirmed) return;

    const detalle = draftRows
      .map((row) => ({
        id: crypto.randomUUID(),
        productoId: row.productoId,
        cantidadSugerida: row.cantidadSugerida,
        cantidadConfirmada: Number(row.cantidadConfirmada || row.cantidadSugerida || 0),
        precioCostoSugerido: row.precioCostoSugerido,
        costoPromedioSugerido: row.costoPromedioSugerido,
        ventas30Dias: row.ventas30Dias,
        origen: row.origen,
      }))
      .filter((row) => row.cantidadConfirmada > 0);

    if (!detalle.length) {
      showFeedback('Todas las cantidades deben ser mayores a cero.', 'warning');
      return;
    }

    setSavingOrder(true);
    try {
      await invoke('crear_orden_compra_sugerida', {
        orden: {
          id: crypto.randomUUID(),
          sucursalId: sucursalScope,
          proveedorId: selectedProveedorId,
          fecha: new Date().toISOString(),
          observaciones: orderNotes.trim(),
          detalles: detalle,
        },
      });
      showFeedback('Orden de compra sugerida generada correctamente.');
      setOrderDialogOpen(false);
      clearSelection();
      await refreshOrders();
    } catch (error) {
      showFeedback(`No se pudo generar la orden: ${String(error)}`, 'error');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleUpdateOrderState = async (orden: OrdenCompraSugeridaResumen, estado: string) => {
    const confirmed = await confirmAction({
      title: 'Cancelar orden',
      message: 'La orden se cancelará y quedará solo como referencia histórica. Si ya necesitas recibir mercancía, hazlo desde Compras cargando esta orden.',
      confirmText: 'Cancelar',
      confirmColor: 'error',
    });
    if (!confirmed) return;

    setUpdatingOrderId(orden.id);
    try {
      await invoke('actualizar_estado_orden_compra', {
        orden: {
          id: orden.id,
          sucursalId: orden.sucursalId,
          estado,
          observaciones: null,
        },
      });
      showFeedback(`La orden se actualizó a ${estado.toLowerCase()}.`);
      await refreshOrders();
    } catch (error) {
      showFeedback(`No se pudo actualizar la orden: ${String(error)}`, 'error');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const saveWithPicker = async (defaultName: string, mimeType: string, content: Blob | Uint8Array) => {
    const win = window as Window & {
      showSaveFilePicker?: (options: { suggestedName: string; types: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<{ createWritable: () => Promise<{ write: (data: Blob | Uint8Array) => Promise<void>; close: () => Promise<void> }> }>;
    };
    if (win.showSaveFilePicker) {
      const handle = await win.showSaveFilePicker({ suggestedName: defaultName, types: [{ description: 'Archivo', accept: { [mimeType]: [`.${defaultName.split('.').pop()}`] } }] });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return true;
    }
    return false;
  };

  const fmt = (v: number) => {
    if (Number.isInteger(v)) return v.toString();
    return v.toFixed(2);
  };

  const descargarPDF = async (orden: OrdenCompraSugeridaResumen) => {
    try {
      const [empresaConfig, detalles] = await Promise.all([
        invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
        invoke<OrdenCompraDetalleRow[]>('get_orden_compra_detalle', { ordenId: orden.id }),
      ]);
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const doc = new jsPDF();
      const pw = doc.internal.pageSize.getWidth();
      const m = 14;
      const cx = pw / 2;
      const sucursal = sucursales.find((s) => s.id === orden.sucursalId);

      let y = 25;

      if (logo) {
        try {
          const img = new Image();
          img.src = logo;
          await img.decode();
          const ratio = img.width / img.height;
          let w = 50, h = w / ratio;
          if (h > 25) { h = 25; w = h * ratio; }
          doc.addImage(logo, 'PNG', cx - w / 2, y - h / 2, w, h);
          y += h + 5;
        } catch { /* ignore */ }
      }

      doc.setFontSize(12);
      if (empresaConfig?.razonSocial) doc.text(empresaConfig.razonSocial, cx, y, { align: 'center' });
      y += 5;
      doc.setFontSize(8);
      if (empresaConfig?.rfc) {
        doc.text(`RFC: ${empresaConfig.rfc}`, cx, y, { align: 'center' });
        y += 4;
      }

      y += 6;

      doc.setFontSize(13);
      doc.text('ORDEN DE COMPRA', cx, y, { align: 'center' });
      y += 10;

      doc.setFontSize(9);
      const lx = m;
      const rx = pw - m;

      doc.text(`Folio: ${orden.id.slice(0, 8).toUpperCase()}`, lx, y);
      doc.text(`Fecha: ${new Date(orden.fecha).toLocaleDateString()}`, rx, y, { align: 'right' });
      y += 5;
      doc.text(`Proveedor: ${orden.proveedorNombre}`, lx, y);
      doc.text(`Sucursal: ${orden.sucursalNombre}`, rx, y, { align: 'right' });
      y += 5;
      doc.text(`Estado: ${orden.estado}`, lx, y);
      y += 6;

      if (orden.observaciones) {
        doc.text(`Observaciones: ${orden.observaciones}`, m, y);
        y += 5;
      }

      const totalDetalles = detalles.reduce((s, d) => {
        const cantidad = d.cantidadConfirmada > 0 ? d.cantidadConfirmada : d.cantidadSugerida;
        return s + cantidad * d.precioCostoSugerido;
      }, 0);

      autoTable(doc, {
        startY: y,
        head: [['Código', 'Descripción', 'Cant. Sug.', 'Cant. Conf.', 'Costo Unit.', 'Importe']],
        body: detalles.map((d) => {
          const cantidad = d.cantidadConfirmada > 0 ? d.cantidadConfirmada : d.cantidadSugerida;
          return [
            d.codigoBarras || d.productoId.slice(0, 8),
            d.descripcion,
            fmt(d.cantidadSugerida),
            fmt(d.cantidadConfirmada),
            `$${fmt(d.precioCostoSugerido)}`,
            `$${fmt(cantidad * d.precioCostoSugerido)}`,
          ];
        }),
        foot: [
          ['', '', '', '', 'Total estimado', `$${fmt(totalDetalles)}`],
        ],
        styles: {
          fontSize: 8,
          halign: 'center',
          valign: 'middle',
        },
        headStyles: {
          fillColor: [66, 66, 66],
          halign: 'center',
          valign: 'middle',
        },
        footStyles: {
          fillColor: [255, 255, 255],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
          halign: 'center',
          valign: 'middle',
        },
        margin: { left: m, right: m },
        columnStyles: {
          0: { cellWidth: 30, halign: 'center' },
          1: { cellWidth: 'auto', halign: 'center' },
          2: { cellWidth: 18, halign: 'center' },
          3: { cellWidth: 18, halign: 'center' },
          4: { cellWidth: 24, halign: 'center' },
          5: { cellWidth: 24, halign: 'center' },
        },
      });

      const fy = (doc as any).lastAutoTable?.finalY || y + 20;

      doc.setFontSize(8);
      doc.text('Gracias por su preferencia.', cx, fy + 10, { align: 'center' });

      if (sucursal) {
        doc.text(`Dirección: ${sucursal.direccion || ''}`, cx, fy + 20, { align: 'center' });
        doc.text(`CP: ${sucursal.codigoPostal || ''}  Tel: ${sucursal.telefono || ''}`, cx, fy + 25, { align: 'center' });
      }

      const pdfBlob = doc.output('blob');
      const saved = await saveWithPicker(`orden-compra-${orden.id.slice(0, 8)}.pdf`, 'application/pdf', pdfBlob);
      if (!saved) doc.save(`orden-compra-${orden.id.slice(0, 8)}.pdf`);
    } catch (e: unknown) {
      showFeedback(`Error al generar PDF: ${e}`, 'error');
    }
  };

  const refreshSuggestions = async () => {
    if (!sucursalScope) return;
    setLoadingSuggestions(true);
    try {
      const data = await invoke<ReabastoSugeridoPage>('get_reabasto_sugerido', {
        sucursalId: isSuperAdmin ? sucursalScope : null,
        page: suggestionPage,
        pageSize: suggestionPageSize,
      });
      setSuggestions(data.rows ?? []);
      setSuggestionTotal(Number(data.total ?? 0));
    } catch (error) {
      showFeedback(`No se pudo refrescar el reabasto sugerido: ${String(error)}`, 'error');
    } finally {
      setLoadingSuggestions(false);
    }
  };

  const refreshOrders = async () => {
    if (!sucursalScope) return;
    setLoadingOrders(true);
    try {
      const data = await invoke<OrdenCompraSugeridaPage>('get_ordenes_compra', {
        sucursalId: isSuperAdmin ? sucursalScope : null,
        page: ordersPage,
        pageSize: ordersPageSize,
      });
      setOrders(data.rows ?? []);
      setOrdersTotal(Number(data.total ?? 0));
    } catch (error) {
      showFeedback(`No se pudo refrescar el historial de órdenes: ${String(error)}`, 'error');
    } finally {
      setLoadingOrders(false);
    }
  };

  const selectedSummary = selectedRows.length
    ? `${selectedRows.length} producto(s) del proveedor ${selectedRows[0]?.proveedorNombre || selectedProveedorId || 'sin proveedor'}`
    : 'Sin selección';

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Paper elevation={0} sx={{ p: 2.5, mb: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={2}
          sx={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: { xs: 'stretch', md: 'center' },
          }}
        >
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>
              Reabasto sugerido
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Detecta faltantes, genera la orden y envíala a Compras para recibirla con cantidad y costo real antes de afectar inventario.
            </Typography>
          </Box>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <ModuleHelpButton moduleId="reabasto" />
            <Chip color="warning" label={selectedSummary} />
            <Button variant="outlined" startIcon={<Refresh />} onClick={refreshSuggestions} disabled={loadingSuggestions || !sucursalScope}>
              Actualizar
            </Button>
            <AsyncButton
              variant="contained"
              startIcon={<AddShoppingCart />}
              onClick={handleOpenOrderDialog}
              disabled={!selectedRows.length || selectedSupplierMismatch || savingOrder}
              loading={savingOrder}
              loadingText="Generando..."
            >
              Generar orden
            </AsyncButton>
          </Box>
        </Stack>

        <Divider sx={{ my: 2 }} />

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
          {isSuperAdmin ? (
            <FormControl size="small" sx={{ minWidth: 260 }}>
              <InputLabel>Sucursal</InputLabel>
              <Select
                label="Sucursal"
                value={selectedSucursalId}
                onChange={(event: SelectChangeEvent) => {
                  setSelectedSucursalId(event.target.value);
                  setSuggestionPage(0);
                  setOrdersPage(0);
                  clearSelection();
                }}
              >
                {sucursales.map((sucursal) => (
                  <MenuItem key={sucursal.id} value={sucursal.id}>
                    {sucursal.nombre}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          ) : (
            <TextField value={sucursales.find((s) => s.id === user?.sucursalId)?.nombre ?? user?.sucursalId ?? ''} label="Sucursal" disabled sx={{ minWidth: 260 }} />
          )}
          <TextField
            size="small"
            label="Buscar sugerencias"
            placeholder="Producto, proveedor, marca, motivo..."
            value={suggestionSearch}
            onChange={(event) => setSuggestionSearch(event.target.value)}
            sx={{ minWidth: { xs: '100%', md: 320 } }}
          />
          <FormControl size="small" sx={{ minWidth: { xs: '100%', md: 260 } }}>
            <InputLabel>Proveedor</InputLabel>
            <Select
              label="Proveedor"
              value={suggestionProveedorFilter}
              onChange={(event) => {
                setSuggestionProveedorFilter(event.target.value);
                clearSelection();
              }}
            >
              <MenuItem value="">Todos</MenuItem>
              {availableSuggestionProviders.map((provider) => (
                <MenuItem key={provider.id} value={provider.id}>
                  {provider.nombre}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>

        <Autocomplete
          options={manualSearchResults}
          getOptionLabel={(option) => `${option.codigoProveedor || option.codigoBarras || ''} — ${option.descripcion}`}
          inputValue={manualSearchText}
          onInputChange={(_, value, reason) => {
            if (reason === 'reset') {
              setManualSearchText('');
              setManualSearchResults([]);
              return;
            }
            handleManualSearch(value);
          }}
          onChange={(_, value) => {
            if (value) handleAddManualProduct(value);
          }}
          loading={manualSearching}
          noOptionsText={manualSearchText.length < 2 ? 'Escribe al menos 2 caracteres' : 'Sin resultados'}
          renderOption={(props, option) => {
            const { key, ...rest } = props;
            return (
              <Box component="li" key={key} {...rest} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <AvatarProductoTruper codigo={option.codigoProveedor || option.id} descripcion={option.descripcion} sx={{ width: 36, height: 36 }} />
                <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{option.descripcion}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {[option.codigoProveedor, option.codigoBarras, option.marca].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
              </Box>
            );
          }}
          renderInput={(params) => (
            <TextField {...params} label="Buscar y agregar producto manualmente..." size="small" sx={{ mb: 1.5 }} />
          )}
          sx={{ minWidth: { xs: '100%', md: 480 } }}
        />

        <BusinessTable
          showRowNumber
          rowNumberPage={suggestionPage}
          rowNumberPageSize={suggestionPageSize}
          headers={[
            {
              label: (
                <Checkbox
                  size="small"
                  checked={allVisibleSelected}
                  indeterminate={someVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  disabled={!visibleSelectableSuggestions.length}
                />
              ),
              align: 'center',
              width: 56,
            },
            { label: 'Foto', align: 'center', width: 76 },
            { label: 'Producto', align: 'center' },
            { label: 'Proveedor', align: 'center' },
            { label: 'Sucursal', align: 'center' },
            { label: 'Stock', align: 'center' },
            { label: 'Mínimo', align: 'center' },
            { label: 'Ventas 30d', align: 'center' },
            { label: 'Sugerido', align: 'center' },
            { label: 'Costo estimado', align: 'center' },
            { label: 'Motivo', align: 'center' },
          ]}
        >
          <TableBody>
              {loadingSuggestions ? (
                <TableRow>
                  <TableCell colSpan={12} align="center">
                    Cargando sugerencias...
                  </TableCell>
                </TableRow>
              ) : filteredSuggestions.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={12} align="center">
                    <EmptyState icon={<AssignmentOutlined />} title={suggestions.length === 0 ? 'No hay productos para reabasto en esta sucursal.' : 'No hay coincidencias con los filtros aplicados.'} />
                  </TableCell>
                </TableRow>
              ) : (
                filteredSuggestions.map((item, index) => {
                  const selected = selectedRows.some((row) => row.productoId === item.productoId);
                  return (
                    <TableRow key={`${item.productoId}-${item.sucursalId}`} hover>
                      <RowNumberCell index={index} />
                      <TableCell align="center" padding="checkbox">
                        <Checkbox checked={selected} onChange={() => toggleSelection(item)} />
                      </TableCell>
                      <TableCell align="center">
                        <AvatarProductoTruper
                          codigo={item.codigoProveedor || item.productoId}
                          descripcion={item.descripcion}
                          sx={{ width: 42, height: 42, mx: 'auto' }}
                        />
                      </TableCell>
                      <TableCell align="center">{item.descripcion}</TableCell>
                      <TableCell align="center">{item.proveedorNombre || 'Sin proveedor'}</TableCell>
                      <TableCell align="center">{item.sucursalNombre}</TableCell>
                      <TableCell align="center">{item.stock.toFixed(2)}</TableCell>
                      <TableCell align="center">{item.stockMinimo.toFixed(2)}</TableCell>
                      <TableCell align="center">{item.ventas30Dias.toFixed(2)}</TableCell>
                      <TableCell align="center">{item.sugerido.toFixed(2)}</TableCell>
                      <TableCell align="center">{formatMoney(item.costoEstimado)}</TableCell>
                      <TableCell align="center">{item.motivo}</TableCell>
                    </TableRow>
                  );
                })
              )}
        </TableBody>
      </BusinessTable>

      <TablePager
        page={suggestionPage}
          pageSize={suggestionPageSize}
          totalPages={totalSuggestionsPages}
          totalRows={suggestionTotal}
          fromRow={suggestionTotal === 0 ? 0 : suggestionPage * suggestionPageSize + 1}
          toRow={Math.min((suggestionPage + 1) * suggestionPageSize, suggestionTotal)}
          canPreviousPage={suggestionPage > 0}
          canNextPage={suggestionPage + 1 < totalSuggestionsPages}
          onPreviousPage={() => setSuggestionPage((current) => Math.max(current - 1, 0))}
          onNextPage={() => setSuggestionPage((current) => Math.min(current + 1, totalSuggestionsPages - 1))}
          onPageSizeChange={(next) => {
            setSuggestionPageSize(next);
            setSuggestionPage(0);
          }}
          rowLabel="sugerencias"
          summary={`Mostrando ${suggestionTotal === 0 ? '0' : suggestionPage * suggestionPageSize + 1}-${Math.min((suggestionPage + 1) * suggestionPageSize, suggestionTotal)} de ${suggestionTotal} sugerencias`}
        />
      </Paper>

      <Paper elevation={0} sx={{ p: 2.5, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
          <LocalShipping color="primary" />
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              Ordenes de compra
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Historial de órdenes listas para seguimiento y recepción desde Compras.
            </Typography>
          </Box>
        </Box>

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField
            size="small"
            label="Buscar órdenes"
            placeholder="Folio, proveedor, sucursal, usuario..."
            value={ordersSearch}
            onChange={(event) => { setOrdersSearch(event.target.value); setOrdersPage(0); }}
            sx={{ flex: '2 1 260px', minWidth: { xs: '100%', md: 200 } }}
          />
          <TextField
            size="small"
            label="Desde"
            type="date"
            value={ordersFechaInicio}
            onChange={(event) => { setOrdersFechaInicio(event.target.value); setOrdersPage(0); }}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: '0 1 160px', minWidth: { xs: '100%', md: 140 } }}
          />
          <TextField
            size="small"
            label="Hasta"
            type="date"
            value={ordersFechaFin}
            onChange={(event) => { setOrdersFechaFin(event.target.value); setOrdersPage(0); }}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: '0 1 160px', minWidth: { xs: '100%', md: 140 } }}
          />
          <FormControl size="small" sx={{ flex: '0 1 160px', minWidth: { xs: '100%', md: 140 } }}>
            <InputLabel>Estado</InputLabel>
            <Select
              label="Estado"
              value={ordersEstadoFilter}
              onChange={(event) => setOrdersEstadoFilter(event.target.value)}
            >
              <MenuItem value="">Todos</MenuItem>
              <MenuItem value="CONFIRMADA">Confirmada</MenuItem>
              <MenuItem value="PARCIAL">Parcial</MenuItem>
              <MenuItem value="RECIBIDA">Recibida</MenuItem>
              <MenuItem value="CANCELADA">Cancelada</MenuItem>
            </Select>
          </FormControl>
        </Stack>

        <BusinessTable
          showRowNumber
          rowNumberPage={ordersPage}
          rowNumberPageSize={ordersPageSize}
          headers={[
            { label: 'Folio', align: 'center' },
            { label: 'Proveedor', align: 'center' },
            { label: 'Sucursal', align: 'center' },
            { label: 'Estado', align: 'center' },
            { label: 'Compra generada', align: 'center' },
            { label: 'Items', align: 'center' },
            { label: 'Total', align: 'center' },
            { label: 'Fecha', align: 'center' },
            { label: 'Acciones', align: 'center' },
          ]}
        >
          <TableBody>
              {loadingOrders ? (
                <TableRow>
                  <TableCell colSpan={10} align="center">
                    Cargando ordenes...
                  </TableCell>
                </TableRow>
              ) : filteredOrders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} align="center">
                    <EmptyState icon={<AssignmentOutlined />} title={orders.length === 0 ? 'Todavía no hay órdenes generadas.' : 'No hay órdenes que coincidan con los filtros aplicados.'} />
                  </TableCell>
                </TableRow>
              ) : (
                filteredOrders.map((orden, index) => (
                  <TableRow key={orden.id} hover>
                    <RowNumberCell index={index} />
                    <TableCell align="center">{orden.id}</TableCell>
                    <TableCell align="center">{orden.proveedorNombre}</TableCell>
                    <TableCell align="center">{orden.sucursalNombre}</TableCell>
                    <TableCell align="center">
                      <Chip size="small" label={orden.estado} color={statusChipColor(orden.estado)} />
                    </TableCell>
                    <TableCell align="center">
                      {orden.compraId ? (
                        <Stack spacing={0.25} sx={{ alignItems: 'center' }}>
                          <Chip size="small" color={orden.estado === 'RECIBIDA' ? 'success' : 'warning'} variant="outlined" label={orden.estado === 'RECIBIDA' ? 'Entrada creada' : 'Recepción en curso'} />
                          <Typography variant="caption" color="text.secondary">
                            {orden.compraId}
                          </Typography>
                          {orden.comprasGeneradas > 1 ? (
                            <Typography variant="caption" color="text.secondary">
                              {orden.comprasGeneradas} recepciones ligadas
                            </Typography>
                          ) : null}
                        </Stack>
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          {orden.estado === 'CANCELADA' ? 'Sin compra' : 'Pendiente de recepción'}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="center">{orden.totalItems}</TableCell>
                    <TableCell align="center">{formatMoney(orden.totalEstimado)}</TableCell>
                    <TableCell align="center">{formatDate(orden.fecha)}</TableCell>
                    <TableCell align="center">
                      <Box sx={{ display: 'flex', justifyContent: 'center', gap: 1 }}>
                        {(orden.estado === 'CONFIRMADA' || orden.estado === 'PARCIAL') ? (
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => navigate(`/compras?ordenId=${encodeURIComponent(orden.id)}`)}
                            disabled={updatingOrderId === orden.id}
                            startIcon={<CheckCircle fontSize="small" />}
                          >
                            Cargar en compras
                          </Button>
                        ) : null}
                        <Button
                          size="small"
                          variant="outlined"
                          color="error"
                          onClick={() => handleUpdateOrderState(orden, 'CANCELADA')}
                          disabled={updatingOrderId === orden.id || orden.estado === 'CANCELADA' || orden.estado === 'RECIBIDA'}
                          startIcon={<RemoveShoppingCart fontSize="small" />}
                        >
                          Cancelar
                        </Button>
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => descargarPDF(orden)}
                          startIcon={<Download fontSize="small" />}
                        >
                          PDF
                        </Button>
                        {orden.compraId ? (
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => navigate(`/compras?ordenId=${encodeURIComponent(orden.id)}`)}
                          >
                            Ir a compras
                          </Button>
                        ) : null}
                      </Box>
                    </TableCell>
                  </TableRow>
                ))
              )}
          </TableBody>
        </BusinessTable>

        <TablePager
          page={ordersPage}
          pageSize={ordersPageSize}
          totalPages={totalOrdersPages}
          totalRows={ordersTotal}
          fromRow={ordersTotal === 0 ? 0 : ordersPage * ordersPageSize + 1}
          toRow={Math.min((ordersPage + 1) * ordersPageSize, ordersTotal)}
          canPreviousPage={ordersPage > 0}
          canNextPage={ordersPage + 1 < totalOrdersPages}
          onPreviousPage={() => setOrdersPage((current) => Math.max(current - 1, 0))}
          onNextPage={() => setOrdersPage((current) => Math.min(current + 1, totalOrdersPages - 1))}
          onPageSizeChange={(next) => {
            setOrdersPageSize(next);
            setOrdersPage(0);
          }}
          rowLabel="ordenes"
          summary={`Mostrando ${ordersTotal === 0 ? '0' : ordersPage * ordersPageSize + 1}-${Math.min((ordersPage + 1) * ordersPageSize, ordersTotal)} de ${ordersTotal} ordenes`}
        />
      </Paper>

      <Dialog open={orderDialogOpen} onClose={savingOrder ? undefined : () => setOrderDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Confirmar orden de compra</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <TextField
              label="Observaciones"
              value={orderNotes}
              onChange={(event) => setOrderNotes(event.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            <BusinessTable
              showRowNumber
              headers={[
                { label: 'Producto', align: 'center' },
                { label: 'Sugerido', align: 'center' },
                { label: 'Confirmado', align: 'center' },
                { label: 'Costo', align: 'center' },
                { label: 'Total', align: 'center' },
              ]}
            >
              <TableBody>
                  {draftRows.map((row, index) => {
                    const cantidad = Number(row.cantidadConfirmada || row.cantidadSugerida || 0);
                    const totalLinea = cantidad * row.precioCostoSugerido;
                    return (
                      <TableRow key={row.productoId}>
                        <RowNumberCell index={index} />
                        <TableCell align="center">{row.descripcion}</TableCell>
                        <TableCell align="center">{row.cantidadSugerida.toFixed(2)}</TableCell>
                        <TableCell align="center">
                          <TextField
                            value={row.cantidadConfirmada}
                            onChange={(event) => updateDraftQuantity(row.productoId, event.target.value)}
                            type="number"
                            slotProps={{
                              htmlInput: {
                                min: 0,
                                step: 0.001,
                              },
                            }}
                            sx={{ maxWidth: 120 }}
                          />
                        </TableCell>
                        <TableCell align="center">{formatMoney(row.precioCostoSugerido)}</TableCell>
                        <TableCell align="center">{formatMoney(totalLinea)}</TableCell>
                      </TableRow>
                    );
                  })}
            </TableBody>
          </BusinessTable>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOrderDialogOpen(false)} disabled={savingOrder}>
            Cancelar
          </Button>
          <AsyncButton variant="contained" onClick={handleCreateOrder} loading={savingOrder} loadingText="Generando...">
            Generar orden
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function pageSizeKey(page: number, pageSize: number) {
  return `${page}:${pageSize}`;
}
