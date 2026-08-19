import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  FormHelperText,
  IconButton,
  MenuItem,
  Paper,
  Radio,
  RadioGroup,
  Step,
  StepLabel,
  Stepper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add as AddIcon,
  FileOpen as FileOpenIcon,
  CategoryOutlined,
  InfoOutlined,
  PriceCheck as PriceCheckIcon,
  Refresh as RefreshIcon,
  RemoveCircleOutlined as RemoveCircleIcon,
  Replay as ReplayIcon,
  Save as ImportIcon,
  SyncAlt as SyncAltIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { EmptyState } from '../../shared/components/EmptyState';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { formatMoney } from '../../utils/money';

interface ImportarCatalogoResult {
  totalLeidos: number;
  insertados: number;
  actualizados: number;
  reactivados: number;
  descontinuados: number;
  costosActualizados: number;
  costosProtegidos: number;
  dunInsertados: number;
  dunActualizados: number;
  errores: string[];
  duracionMs: number;
  simulacion: boolean;
}

interface CsvArchivoSeleccionado {
  filePath: string;
  fileName: string;
  headers: string[];
  delimiter: string;
}

interface CostoTruperInventarioPreview {
  productoId: string;
  codigoProveedor: string;
  descripcion: string;
  sucursalId: string;
  sucursalNombre: string;
  stock: number;
  costoActual: number;
  costoActualConIva: number;
  costoCatalogoSinIva: number;
  costoCatalogoConIva: number;
  diferenciaUnitaria: number;
  impactoValuacion: number;
}

interface AlinearCostoTruperRechazo {
  productoId: string;
  sucursalId: string;
  codigoProveedor: string;
  descripcion: string;
  motivo: string;
  stockEsperado: number;
  stockEncontrado: number;
  costoActualEsperado: number;
  costoActualEncontrado: number;
  costoCatalogoEsperado: number;
  costoCatalogoEncontrado: number;
}

interface AlinearCostosTruperResult {
  filasActualizadas: number;
  filasRechazadas: number;
  impactoValuacion: number;
  rechazos: AlinearCostoTruperRechazo[];
}

interface TruperAmbiguidadFila {
  codigo: string;
  descripcion: string;
  ean: string;
}

interface TruperConflictoExistente {
  productoId: string;
  ean: string;
  descripcion: string;
}

interface TruperAmbiguidad {
  codigo: string;
  filas: TruperAmbiguidadFila[];
  conflictosExistentes: TruperConflictoExistente[];
}

interface SucursalPreviewTruper {
  sucursalId: string;
  nombre: string;
  filasConCambio: number;
  costoActualizables: number;
  costoProtegidas: number;
  preciosAActualizar: number;
  impactoValuacion: number;
}

interface PreviewActualizarCatalogoTruperResult {
  totalLeidos: number;
  nuevos: number;
  conCambio: number;
  sinCambio: number;
  descontinuadosEstimados: number;
  costosActualizables: number;
  costosProtegidos: number;
  ambiguedades: TruperAmbiguidad[];
  ambiguedadesOmitidas: number;
  errores: string[];
  sucursales: SucursalPreviewTruper[];
  duracionMs: number;
}

interface SucursalAplicacionTruper {
  sucursalId: string;
  nombre: string;
  filasActualizadas: number;
  costoProtegidas: number;
  preciosActualizados: number;
  impactoValuacion: number;
}

interface AplicarActualizarCatalogoTruperResult {
  totalLeidos: number;
  insertados: number;
  actualizados: number;
  reactivados: number;
  descontinuados: number;
  costosActualizados: number;
  costosProtegidos: number;
  dunInsertados: number;
  dunActualizados: number;
  ambiguedadesOmitidas: number;
  errores: string[];
  sucursales: SucursalAplicacionTruper[];
  duracionMs: number;
}

const alignmentKey = (row: Pick<CostoTruperInventarioPreview, 'productoId' | 'sucursalId'>) => `${row.productoId}|${row.sucursalId}`;

type KpiTone = 'success' | 'info' | 'warning' | 'error' | 'default';
const kpiToneColor: Record<KpiTone, { border: string; bg: string; text: string }> = {
  success: { border: 'success.main', bg: 'success.light', text: 'success.dark' },
  info: { border: 'info.main', bg: 'info.light', text: 'info.dark' },
  warning: { border: 'warning.main', bg: 'warning.light', text: 'warning.dark' },
  error: { border: 'error.main', bg: 'error.light', text: 'error.dark' },
  default: { border: 'divider', bg: 'action.hover', text: 'text.primary' },
};

function KpiChip({ label, value, tone = 'default', icon }: { label: string; value: string | number; tone?: KpiTone; icon?: ReactNode }) {
  const colors = kpiToneColor[tone];
  return (
    <Paper variant="outlined" sx={{ borderColor: colors.border, bgcolor: colors.bg, p: 1.25, minWidth: 150, display: 'flex', alignItems: 'center', gap: 1 }}>
      {icon}
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="h6" sx={{ lineHeight: 1.1, color: colors.text }}>{value}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.2, display: 'block' }}>{label}</Typography>
      </Box>
    </Paper>
  );
}

export function ImportadorLegacyArticulosView() {
  const { user } = useAuth();
  const { sucursales, refreshCatalogos } = useCatalogos();
  const { showFeedback } = useFeedback();
  const [sucursalId, setSucursalId] = useState(user?.sucursalId ?? '');
  const [truperFileCatalog, setTruperFileCatalog] = useState<{ path: string; name: string } | null>(null);
  const [truperFileDun, setTruperFileDun] = useState<{ path: string; name: string } | null>(null);
  const [truperResult, setTruperResult] = useState<ImportarCatalogoResult | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);
  const [alignmentRows, setAlignmentRows] = useState<CostoTruperInventarioPreview[]>([]);
  const [alignmentResult, setAlignmentResult] = useState<AlinearCostosTruperResult | null>(null);
  const [alignmentSearch, setAlignmentSearch] = useState('');
  const [alignmentSucursalId, setAlignmentSucursalId] = useState('');
  const [alignmentMinDiff, setAlignmentMinDiff] = useState('');
  const [alignmentOnlyStock, setAlignmentOnlyStock] = useState(true);
  const [selectedAlignmentKeys, setSelectedAlignmentKeys] = useState<Set<string>>(() => new Set());
  const [isLoadingAlignment, setIsLoadingAlignment] = useState(false);
  const [isAligningCosts, setIsAligningCosts] = useState(false);
const [confirmAlignmentOpen, setConfirmAlignmentOpen] = useState(false);
  const [updFileCatalog, setUpdFileCatalog] = useState<{ path: string; name: string } | null>(null);
  const [updFileDun, setUpdFileDun] = useState<{ path: string; name: string } | null>(null);
  const [updAlcance, setUpdAlcance] = useState<'general' | 'sucursales'>('general');
  const [updSucursalIds, setUpdSucursalIds] = useState<string[]>([]);
  const [updActualizarPrecios, setUpdActualizarPrecios] = useState(true);
  const [updForzarCostos, setUpdForzarCostos] = useState(false);
  const [updPreview, setUpdPreview] = useState<PreviewActualizarCatalogoTruperResult | null>(null);
  const [updResult, setUpdResult] = useState<AplicarActualizarCatalogoTruperResult | null>(null);
  const [updAmbiguedadesRevisadas, setUpdAmbiguedadesRevisadas] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [confirmUpdateOpen, setConfirmUpdateOpen] = useState(false);
  const [updActiveStep, setUpdActiveStep] = useState(0);

  const canImport = truperFileCatalog !== null && sucursalId.trim().length > 0 && !isParsing && !isSimulating && !isImporting;
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const canApplyUpdate = updPreview !== null && (updPreview.ambiguedades.length === 0 || updAmbiguedadesRevisadas) && !isPreviewing && !isUpdating;
  const updAmbiguityPager = useLocalPagination(updPreview?.ambiguedades ?? []);

  const loadAlignmentRows = async () => {
    if (!isSuperAdmin) return;
    setIsLoadingAlignment(true);
    try {
      const rows = await invoke<CostoTruperInventarioPreview[]>('get_costos_truper_desalineados');
      setAlignmentRows(rows);
      setSelectedAlignmentKeys(new Set());
    } catch (loadError) {
      showFeedback(String(loadError), 'error');
    } finally {
      setIsLoadingAlignment(false);
    }
  };

  useEffect(() => {
    void loadAlignmentRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin]);

  const filteredAlignmentRows = useMemo(() => {
    const search = alignmentSearch.trim().toLowerCase();
    const minDiff = Number(alignmentMinDiff);
    return alignmentRows.filter((row) => {
      const matchesSearch = !search
        || row.codigoProveedor.toLowerCase().includes(search)
        || row.descripcion.toLowerCase().includes(search)
        || row.sucursalNombre.toLowerCase().includes(search);
      const matchesSucursal = !alignmentSucursalId || row.sucursalId === alignmentSucursalId;
      const matchesStock = !alignmentOnlyStock || row.stock > 0;
      const matchesDiff = !Number.isFinite(minDiff) || alignmentMinDiff.trim() === '' || Math.abs(row.diferenciaUnitaria) >= minDiff;
      return matchesSearch && matchesSucursal && matchesStock && matchesDiff;
    });
  }, [alignmentMinDiff, alignmentOnlyStock, alignmentRows, alignmentSearch, alignmentSucursalId]);

  const alignmentPager = useLocalPagination(filteredAlignmentRows);
  const selectedAlignmentRows = useMemo(
    () => alignmentRows.filter((row) => selectedAlignmentKeys.has(alignmentKey(row))),
    [alignmentRows, selectedAlignmentKeys],
  );
  const selectedImpact = selectedAlignmentRows.reduce((sum, row) => sum + row.impactoValuacion, 0);
  const selectedFilteredAlignmentCount = filteredAlignmentRows.filter((row) => selectedAlignmentKeys.has(alignmentKey(row))).length;
  const allFilteredAlignmentSelected = filteredAlignmentRows.length > 0 && selectedFilteredAlignmentCount === filteredAlignmentRows.length;
  const someFilteredAlignmentSelected = selectedFilteredAlignmentCount > 0 && !allFilteredAlignmentSelected;

  const toggleAlignmentRow = (row: CostoTruperInventarioPreview) => {
    const key = alignmentKey(row);
    setSelectedAlignmentKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleFilteredAlignmentRows = () => {
    setSelectedAlignmentKeys((current) => {
      const next = new Set(current);
      const allSelected = filteredAlignmentRows.length > 0 && filteredAlignmentRows.every((row) => next.has(alignmentKey(row)));
      filteredAlignmentRows.forEach((row) => {
        const key = alignmentKey(row);
        if (allSelected) next.delete(key);
        else next.add(key);
      });
      return next;
    });
  };

  const executeAlignment = async () => {
    if (selectedAlignmentRows.length === 0) return;
    setIsAligningCosts(true);
    setConfirmAlignmentOpen(false);
    try {
      const result = await invoke<AlinearCostosTruperResult>('alinear_costos_truper_inventario', {
        input: {
          filas: selectedAlignmentRows.map((row) => ({
            productoId: row.productoId,
            sucursalId: row.sucursalId,
            stockEsperado: row.stock,
            costoActualEsperado: row.costoActual,
            costoCatalogoEsperado: row.costoCatalogoConIva,
          })),
        },
      });
      setAlignmentResult(result);
      showFeedback(
        `Alineación Truper: ${result.filasActualizadas} filas producto+sucursal actualizadas, ${result.filasRechazadas} rechazadas.`,
        result.filasRechazadas > 0 ? 'warning' : 'success',
      );
      await loadAlignmentRows();
    } catch (alignError) {
      showFeedback(String(alignError), 'error');
    } finally {
      setIsAligningCosts(false);
    }
  };

  const toggleUpdSucursal = (id: string) => {
    setUpdSucursalIds((current) => {
      const next = current.includes(id) ? current.filter((s) => s !== id) : [...current, id];
      invalidateUpdResult();
      if (updActiveStep >= 2) setUpdActiveStep(1);
      return next;
    });
  };

  const invalidateUpdResult = () => {
    setUpdPreview(null);
    setUpdResult(null);
    setUpdAmbiguedadesRevisadas(false);
  };

  const changeUpdAlcance = (value: 'general' | 'sucursales') => {
    setUpdAlcance(value);
    invalidateUpdResult();
    if (updActiveStep >= 2) setUpdActiveStep(1);
  };

  const updCanContinue = () => {
    if (updActiveStep === 0) return updFileCatalog !== null;
    if (updActiveStep === 1) return updAlcance === 'general' || updSucursalIds.length > 0;
    if (updActiveStep === 2) return updPreview !== null;
    return false;
  };

  const goUpdNext = () => {
    if (!updCanContinue()) return;
    setUpdActiveStep((step) => Math.min(3, step + 1));
  };

  const goUpdBack = () => setUpdActiveStep((step) => Math.max(0, step - 1));

  const restartUpdWizard = () => {
    setUpdActiveStep(0);
    setUpdFileCatalog(null);
    setUpdFileDun(null);
    setUpdAlcance('general');
    setUpdSucursalIds([]);
    setUpdActualizarPrecios(true);
    setUpdForzarCostos(false);
    invalidateUpdResult();
  };

  const handleSelectUpdFile = async (type: 'catalog' | 'dun') => {
    try {
      const selected = await invoke<CsvArchivoSeleccionado | null>('seleccionar_archivo_csv_importacion');
      if (!selected) return;
      const info = { path: selected.filePath, name: selected.fileName };
      if (type === 'catalog') setUpdFileCatalog(info);
      else setUpdFileDun(info);
      invalidateUpdResult();
      setUpdActiveStep(0);
    } catch (selectError) {
      showFeedback(String(selectError), 'error');
    }
  };

  const executePreviewUpdate = async () => {
    if (!updFileCatalog) return;
    setIsPreviewing(true);
    setUpdPreview(null);
    setUpdResult(null);
    setUpdAmbiguedadesRevisadas(false);
    try {
      const result = await invoke<PreviewActualizarCatalogoTruperResult>('preview_actualizar_catalogo_truper', {
        input: { rutaCatalogo: updFileCatalog.path, sucursalIds: updSucursalIds },
      });
      setUpdPreview(result);
      updAmbiguityPager.resetPage();
      showFeedback(
        `Preview catálogo Truper listo. Nuevos: ${result.nuevos}, con cambio: ${result.conCambio}, ambigüedades omitidas: ${result.ambiguedadesOmitidas}.`,
        result.ambiguedadesOmitidas > 0 || result.errores.length > 0 ? 'warning' : 'info',
      );
    } catch (previewError) {
      showFeedback(String(previewError), 'error');
    } finally {
      setIsPreviewing(false);
    }
  };

  const executeUpdate = async () => {
    if (!updFileCatalog || !updPreview) return;
    setIsUpdating(true);
    setConfirmUpdateOpen(false);
    setUpdResult(null);
    try {
      const result = await invoke<AplicarActualizarCatalogoTruperResult>('aplicar_actualizar_catalogo_truper', {
        input: {
          rutaCatalogo: updFileCatalog.path,
          rutaCatalogoDun: updFileDun?.path ?? null,
          sucursalIds: updSucursalIds,
          actualizarPreciosVenta: updActualizarPrecios,
          forzarCostos: updForzarCostos,
        },
      });
      setUpdResult(result);
      await refreshCatalogos();
      showFeedback(
        `Catálogo Truper actualizado. Catálogo: ${result.insertados} nuevos, ${result.actualizados} actualizados, ${result.descontinuados} descontinuados. Costos: ${result.costosActualizados} actualizados, ${result.costosProtegidos} protegidos. Ambigüedades omitidas: ${result.ambiguedadesOmitidas}.`,
        result.ambiguedadesOmitidas > 0 || result.errores.length > 0 ? 'warning' : 'success',
      );
    } catch (updateError) {
      showFeedback(String(updateError), 'error');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleSelectTruperFile = async (type: 'catalog' | 'dun') => {
    setIsParsing(true);
    try {
      const selected = await invoke<CsvArchivoSeleccionado | null>('seleccionar_archivo_csv_importacion');
      if (!selected) return;
      const info = { path: selected.filePath, name: selected.fileName };
      if (type === 'catalog') setTruperFileCatalog(info);
      else if (type === 'dun') setTruperFileDun(info);
      setTruperResult(null);
    } catch (selectError) {
      showFeedback(String(selectError), 'error');
    } finally {
      setIsParsing(false);
    }
  };

  const executeSimulation = async () => {
    if (!canImport) return;
    setIsSimulating(true);
    setTruperResult(null);
    try {
      const result = await invoke<ImportarCatalogoResult>('simular_importacion_catalogo_truper', {
        rutaCatalogo: truperFileCatalog!.path,
        rutaCatalogoDun: truperFileDun?.path ?? null,
        sucursalId: sucursalId.trim(),
      });
      setTruperResult(result);
      showFeedback(
        `Simulación Truper lista. Costos actualizables: ${result.costosActualizados}. Protegidos por historial: ${result.costosProtegidos}.`,
        result.errores.length > 0 ? 'warning' : 'info',
      );
    } catch (simulationError) {
      showFeedback(String(simulationError), 'error');
    } finally {
      setIsSimulating(false);
    }
  };

  const executeImport = async () => {
    if (!canImport) return;
    setIsImporting(true);
    setConfirmImportOpen(false);
    setTruperResult(null);
    try {
      const result = await invoke<ImportarCatalogoResult>('importar_catalogo_truper', {
        rutaCatalogo: truperFileCatalog!.path,
        rutaCatalogoDun: truperFileDun?.path ?? null,
        sucursalId: sucursalId.trim(),
      });
      setTruperResult(result);
      await refreshCatalogos();
      showFeedback(
        `Catálogo Truper importado. Leídos: ${result.totalLeidos}. Catálogo: ${result.insertados} nuevos, ${result.actualizados} actualizados. Costos: ${result.costosActualizados} actualizados, ${result.costosProtegidos} protegidos.${result.dunInsertados !== undefined ? ` DUN: ${result.dunInsertados} nuevos, ${result.dunActualizados} actualizados.` : ''} ${result.errores.length > 0 ? `${result.errores.length} errores.` : ''} (${result.duracionMs}ms)`,
        result.errores.length > 0 ? 'warning' : 'success',
      );
    } catch (importError) {
      showFeedback(String(importError), 'error');
    } finally {
      setIsImporting(false);
    }
  };

  const handleImport = () => {
    if (!canImport) return;
    setConfirmImportOpen(true);
  };

  return (
    <Box sx={{ width: '100%', mt: 3 }}>
      <Card elevation={0} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <CardContent sx={{ p: 3 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2, mb: 2.5 }}>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800, mb: 0.5 }}>
                Importador Catálogo Universal Truper
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Importa `catalogo.csv` y `catalogoDun.csv` al catálogo general de productos. Los cambios se reflejan en productos, DUN, proveedor Truper, marcas, categorías y unidades del POS.
              </Typography>
            </Box>
            <ModuleHelpButton moduleId="importador_legacy" />
          </Box>

          <TextField
            select
            label="Sucursal destino"
            value={sucursalId}
            onChange={(event) => setSucursalId(event.target.value)}
            required
            sx={{ mb: 2, minWidth: 280 }}
          >
            {sucursales.map((sucursal) => (
              <MenuItem key={sucursal.id} value={sucursal.id}>
                {sucursal.nombre}
              </MenuItem>
            ))}
          </TextField>

          <Paper sx={{ p: 2, mb: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 2 }}>
              Archivos del Catálogo Universal Truper
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                <Button variant="outlined" startIcon={<FileOpenIcon />} disabled={isParsing || isSimulating || isImporting} onClick={() => handleSelectTruperFile('catalog')}>
                  catalogo.csv *
                </Button>
                {truperFileCatalog && <Chip size="small" color="primary" label={truperFileCatalog.name} onDelete={() => { setTruperFileCatalog(null); setTruperResult(null); }} />}
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                <Button variant="outlined" startIcon={<FileOpenIcon />} disabled={isParsing || isSimulating || isImporting} onClick={() => handleSelectTruperFile('dun')}>
                  catalogoDun.csv (opcional)
                </Button>
                {truperFileDun && <Chip size="small" color="info" label={truperFileDun.name} onDelete={() => { setTruperFileDun(null); setTruperResult(null); }} />}
              </Box>
            </Box>

            {!truperFileCatalog && (
              <Alert severity="info" sx={{ mt: 2, mb: 2 }}>
                Selecciona el archivo catalogo.csv (obligatorio) para habilitar la importación.
              </Alert>
            )}

            {truperResult && (
              <Box sx={{ mt: 2 }}>
                <Alert severity={truperResult.errores.length > 0 ? 'warning' : 'success'}>
                  <Typography variant="body2"><strong>{truperResult.simulacion ? 'Simulación' : 'Importación real'}:</strong> no se modifican datos cuando es simulación.</Typography>
                  <Typography variant="body2"><strong>Catálogo:</strong> {truperResult.totalLeidos} leídos, {truperResult.insertados} insertados, {truperResult.actualizados} actualizados.</Typography>
                  <Typography variant="body2"><strong>Estado de catálogo:</strong> {truperResult.reactivados} reactivados y {truperResult.descontinuados} marcados como fuera de catálogo.</Typography>
                  <Typography variant="body2"><strong>Costos operativos:</strong> {truperResult.costosActualizados} actualizables y {truperResult.costosProtegidos} protegidos por historial/inventario.</Typography>
                  {truperResult.dunInsertados !== undefined && (
                    <Typography variant="body2"><strong>DUN:</strong> {truperResult.dunInsertados} insertados, {truperResult.dunActualizados} actualizados.</Typography>
                  )}
                  <Typography variant="body2"><strong>Duración:</strong> {truperResult.duracionMs}ms</Typography>
                  {truperResult.errores.length > 0 && (
                    <Box sx={{ mt: 1, maxHeight: 200, overflow: 'auto' }}>
                      {truperResult.errores.map((e, i) => <Typography key={i} variant="caption" sx={{ display: 'block' }}>{e}</Typography>)}
                    </Box>
                  )}
                </Alert>
              </Box>
            )}

            <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 2 }}>
              <AsyncButton
                variant="outlined"
                color="primary"
                onClick={executeSimulation}
                disabled={!canImport}
                loading={isSimulating}
                loadingText="Simulando..."
              >
                Simular impacto
              </AsyncButton>
              <AsyncButton
                variant="contained"
                color="primary"
                startIcon={<ImportIcon />}
                onClick={handleImport}
                disabled={!canImport}
                loading={isImporting}
                loadingText="Importando..."
              >
                Importar Catálogo Truper
              </AsyncButton>
            </Box>
          </Paper>

          {isSuperAdmin && (
            <Paper sx={{ p: 2, mb: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'flex-start', md: 'center' }, gap: 2, mb: 2 }}>
                <Box>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                    Alinear costo de inventario con catálogo Truper
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Revisa filas producto+sucursal con costo local distinto al costo de catálogo con IVA. Esta acción no modifica ventas ni compras históricas.
                  </Typography>
                </Box>
                <Button
                  variant="outlined"
                  startIcon={isLoadingAlignment ? <CircularProgress size={16} /> : <RefreshIcon />}
                  onClick={loadAlignmentRows}
                  disabled={isLoadingAlignment || isAligningCosts}
                >
                  Actualizar revisión
                </Button>
              </Box>

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.4fr 1fr 1fr auto' }, gap: 1.5, mb: 2, alignItems: 'center' }}>
                <TextField
                  label="Buscar fila producto+sucursal"
                  value={alignmentSearch}
                  onChange={(event) => {
                    setAlignmentSearch(event.target.value);
                    alignmentPager.resetPage();
                  }}
                  size="small"
                  placeholder="Código, descripción o sucursal"
                />
                <TextField
                  select
                  label="Sucursal"
                  value={alignmentSucursalId}
                  onChange={(event) => {
                    setAlignmentSucursalId(event.target.value);
                    alignmentPager.resetPage();
                  }}
                  size="small"
                >
                  <MenuItem value="">Todas</MenuItem>
                  {sucursales.map((sucursal) => (
                    <MenuItem key={sucursal.id} value={sucursal.id}>
                      {sucursal.nombre}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  label="Diferencia mínima"
                  value={alignmentMinDiff}
                  onChange={(event) => {
                    setAlignmentMinDiff(event.target.value);
                    alignmentPager.resetPage();
                  }}
                  size="small"
                  type="number"
                  slotProps={{ htmlInput: { min: 0, step: 0.01 } }}
                />
                <FormControlLabel
                  control={(
                    <Checkbox
                      checked={alignmentOnlyStock}
                      onChange={(event) => {
                        setAlignmentOnlyStock(event.target.checked);
                        alignmentPager.resetPage();
                      }}
                    />
                  )}
                  label="Solo con stock"
                  sx={{ m: 0, whiteSpace: 'nowrap' }}
                />
              </Box>

              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', mb: 1.5 }}>
                <Chip size="small" label={`${filteredAlignmentRows.length} filas producto+sucursal en revisión`} />
                <Chip size="small" color="primary" variant="outlined" label={`${selectedAlignmentRows.length} filas producto+sucursal seleccionadas`} />
                <Chip size="small" color={selectedImpact >= 0 ? 'warning' : 'info'} variant="outlined" label={`Impacto seleccionado: ${formatMoney(selectedImpact)}`} />
                <Button size="small" onClick={toggleFilteredAlignmentRows} disabled={filteredAlignmentRows.length === 0 || isAligningCosts}>
                  {allFilteredAlignmentSelected
                    ? `Limpiar filtradas (${filteredAlignmentRows.length})`
                    : `Seleccionar todas las filtradas (${filteredAlignmentRows.length})`}
                </Button>
              </Box>

              {alignmentResult && (
                <Alert severity={alignmentResult.filasRechazadas > 0 ? 'warning' : 'success'} sx={{ mb: 2 }}>
                  <Typography variant="body2">
                    <strong>Resultado real:</strong> {alignmentResult.filasActualizadas} filas producto+sucursal actualizadas y {alignmentResult.filasRechazadas} rechazadas.
                  </Typography>
                  <Typography variant="body2">
                    <strong>Impacto de valuación aplicado:</strong> {formatMoney(alignmentResult.impactoValuacion)}
                  </Typography>
                  {alignmentResult.rechazos.length > 0 && (
                    <Box sx={{ mt: 1, maxHeight: 160, overflow: 'auto' }}>
                      {alignmentResult.rechazos.slice(0, 20).map((rechazo) => (
                        <Typography key={`${rechazo.productoId}-${rechazo.sucursalId}`} variant="caption" sx={{ display: 'block' }}>
                          {rechazo.codigoProveedor || rechazo.productoId}: {rechazo.motivo}
                        </Typography>
                      ))}
                    </Box>
                  )}
                </Alert>
              )}

              <BusinessTable
                headers={[
                  {
                    label: (
                      <Checkbox
                        size="small"
                        checked={allFilteredAlignmentSelected}
                        indeterminate={someFilteredAlignmentSelected}
                        disabled={filteredAlignmentRows.length === 0 || isAligningCosts}
                        onChange={toggleFilteredAlignmentRows}
                        slotProps={{ input: { 'aria-label': 'Seleccionar todas las filas producto-sucursal filtradas' } }}
                      />
                    ),
                    width: 52,
                    align: 'center',
                  },
                  { label: 'Código', align: 'center' },
                  { label: 'Producto' },
                  { label: 'Sucursal', align: 'center' },
                  { label: 'Stock', align: 'right' },
                  { label: 'Costo actual', align: 'right' },
                  { label: 'Actual + IVA', align: 'right' },
                  { label: 'Catálogo s/IVA', align: 'right' },
                  { label: 'Costo catálogo c/IVA', align: 'right' },
                  { label: 'Diferencia', align: 'right' },
                  { label: 'Impacto valuación', align: 'right' },
                ]}
                minWidth={1420}
                showRowNumber
                rowNumberPage={alignmentPager.page}
                rowNumberPageSize={alignmentPager.pageSize}
                density="comfortable"
              >
                <TableBody>
                  {alignmentPager.paginatedRows.map((row, index) => {
                    const key = alignmentKey(row);
                    const checked = selectedAlignmentKeys.has(key);
                    return (
                      <TableRow key={key} hover selected={checked}>
                        <RowNumberCell index={index} />
                        <TableCell align="center">
                          <Checkbox checked={checked} onChange={() => toggleAlignmentRow(row)} disabled={isAligningCosts} />
                        </TableCell>
                        <TableCell align="center">{row.codigoProveedor}</TableCell>
                        <TableCell sx={{ whiteSpace: 'normal !important', minWidth: 260 }}>{row.descripcion}</TableCell>
                        <TableCell align="center">{row.sucursalNombre}</TableCell>
                        <TableCell align="right">{row.stock.toLocaleString('es-MX')}</TableCell>
                        <TableCell align="right">{formatMoney(row.costoActual)}</TableCell>
                        <TableCell align="right">{formatMoney(row.costoActualConIva)}</TableCell>
                        <TableCell align="right">{formatMoney(row.costoCatalogoSinIva)}</TableCell>
                        <TableCell align="right">{formatMoney(row.costoCatalogoConIva)}</TableCell>
                        <TableCell align="right" sx={{ color: row.diferenciaUnitaria >= 0 ? 'warning.main' : 'info.main', fontWeight: 700 }}>
                          {formatMoney(row.diferenciaUnitaria)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>{formatMoney(row.impactoValuacion)}</TableCell>
                      </TableRow>
                    );
                  })}
{filteredAlignmentRows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={12} align="center">
                        <EmptyState
                          icon={<CategoryOutlined />}
                          title="Sin filas desalineadas"
                          message="No hay filas producto+sucursal desalineadas con los filtros actuales."
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </BusinessTable>
              <TablePager
                page={alignmentPager.page}
                pageSize={alignmentPager.pageSize}
                totalPages={alignmentPager.totalPages}
                totalRows={alignmentPager.totalRows}
                fromRow={alignmentPager.fromRow}
                toRow={alignmentPager.toRow}
                canPreviousPage={alignmentPager.canPreviousPage}
                canNextPage={alignmentPager.canNextPage}
                onPreviousPage={alignmentPager.previousPage}
                onNextPage={alignmentPager.nextPage}
                onPageSizeChange={alignmentPager.setPageSize}
                rowLabel="filas producto+sucursal"
              />

              <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
                <AsyncButton
                  variant="contained"
                  color="warning"
                  startIcon={<PriceCheckIcon />}
                  disabled={selectedAlignmentRows.length === 0 || isLoadingAlignment || isAligningCosts}
                  loading={isAligningCosts}
                  loadingText="Alineando..."
                  onClick={() => setConfirmAlignmentOpen(true)}
                >
                  Alinear seleccionadas
                </AsyncButton>
              </Box>
            </Paper>
          )}

          {isSuperAdmin && (
            <Paper sx={{ p: 2, mb: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Box sx={{ mb: 2 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  Actualizar Catálogo Truper
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Actualiza el catálogo de productos Truper con un catalogo.csv reciente. El asistente te guía paso a paso y no modifica nada hasta que confirmas al final.
                </Typography>
              </Box>

              <Stepper activeStep={updActiveStep} sx={{ mb: 3 }}>
                <Step><StepLabel>Archivos</StepLabel></Step>
                <Step><StepLabel>Alcance</StepLabel></Step>
                <Step><StepLabel>Revisión</StepLabel></Step>
                <Step><StepLabel>Aplicar</StepLabel></Step>
              </Stepper>

              {updActiveStep === 0 && (
                <Box sx={{ mb: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                  <Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                      <Button variant="outlined" startIcon={<FileOpenIcon />} disabled={isPreviewing || isUpdating} onClick={() => handleSelectUpdFile('catalog')}>
                        catalogo.csv *
                      </Button>
                      {updFileCatalog && <Chip size="small" color="primary" label={updFileCatalog.name} onDelete={() => { setUpdFileCatalog(null); invalidateUpdResult(); }} />}
                    </Box>
                    <Typography variant="caption" color="text.secondary">Catálogo de precios y descripciones Truper. Archivo obligatorio.</Typography>
                  </Box>
                  <Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                      <Button variant="outlined" startIcon={<FileOpenIcon />} disabled={isPreviewing || isUpdating} onClick={() => handleSelectUpdFile('dun')}>
                        catalogoDun.csv (opcional)
                      </Button>
                      {updFileDun && <Chip size="small" color="info" label={updFileDun.name} onDelete={() => { setUpdFileDun(null); }} />}
                    </Box>
                    <Typography variant="caption" color="text.secondary">Códigos de caja (DUN-14) por producto. Si no lo cargas, no se actualizarán.</Typography>
                  </Box>
                </Box>
              )}

              {updActiveStep === 1 && (
                <Box sx={{ mb: 2 }}>
                  <RadioGroup
                    row
                    value={updAlcance}
                    onChange={(event) => changeUpdAlcance(event.target.value as 'general' | 'sucursales')}
                    sx={{ mb: 2 }}
                  >
                    <FormControlLabel value="general" control={<Radio size="small" />} label="Solo catálogo general" />
                    <FormControlLabel value="sucursales" control={<Radio size="small" />} label="Catálogo general + sucursales" />
                  </RadioGroup>

                  {updAlcance === 'sucursales' && (
                    <Box sx={{ mb: 2 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                        ¿En qué sucursales actualizo el inventario?
                      </Typography>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1 }}>
                        {sucursales.map((sucursal) => (
                          <FormControlLabel
                            key={sucursal.id}
                            control={<Checkbox size="small" checked={updSucursalIds.includes(sucursal.id)} onChange={() => toggleUpdSucursal(sucursal.id)} />}
                            label={sucursal.nombre}
                          />
                        ))}
                      </Box>
                      {updSucursalIds.length === 0 && (
                        <FormHelperText error sx={{ mb: 1 }}>Selecciona al menos una sucursal para continuar.</FormHelperText>
                      )}
                      <FormControlLabel
                        control={(
                          <Checkbox
                            checked={updActualizarPrecios}
                            onChange={(event) => setUpdActualizarPrecios(event.target.checked)}
                          />
                        )}
                        label="Actualizar los precios de venta de esas sucursales (mostrador, distribuidor, mayoreo, medio mayoreo)"
                      />
                    </Box>
                  )}

                  <Box sx={{ display: 'flex', alignItems: 'center' }}>
                    <FormControlLabel
                      control={(
                        <Checkbox
                          checked={updForzarCostos}
                          onChange={(event) => setUpdForzarCostos(event.target.checked)}
                        />
                      )}
                      label="Opción avanzada: forzar costos protegidos"
                    />
                    <Tooltip title="Por defecto, los costos con historial real (compras, ventas o inventario) quedan protegidos. Activa esto para sobreescribirlos con el costo del catálogo.">
                      <IconButton size="small"><InfoOutlined fontSize="small" /></IconButton>
                    </Tooltip>
                  </Box>
                </Box>
              )}

              {updActiveStep === 2 && (
                <Box sx={{ mb: 2 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, flexWrap: 'wrap' }}>
                    <AsyncButton
                      variant="outlined"
                      color="primary"
                      onClick={executePreviewUpdate}
                      disabled={!updFileCatalog || isPreviewing || isUpdating}
                      loading={isPreviewing}
                      loadingText="Analizando catálogo..."
                    >
                      Ver preview
                    </AsyncButton>
                    {updPreview && (
                      <Typography variant="caption" color="text.secondary">
                        El preview es solo lectura: no se modifica nada hasta que confirmes en el último paso.
                      </Typography>
                    )}
                  </Box>

                  {!updPreview && !isPreviewing && (
                    <Alert severity="info">
                      Ejecuta "Ver preview" para analizar el catálogo y conocer el impacto antes de aplicar.
                    </Alert>
                  )}

                  {updPreview && (
                    <>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mb: 1 }}>
                        <KpiChip label="Productos nuevos (se crearán)" value={updPreview.nuevos} tone="success" icon={<AddIcon />} />
                        <KpiChip label="Se actualizarán" value={updPreview.conCambio} tone="info" icon={<SyncAltIcon />} />
                        <KpiChip label="Sin cambios" value={updPreview.sinCambio} tone="default" />
                        <KpiChip label="Dejarán de estar en catálogo" value={updPreview.descontinuadosEstimados} tone="warning" icon={<RemoveCircleIcon />} />
                      </Box>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
                        <KpiChip label="Costos a actualizar" value={updPreview.costosActualizables} tone="info" />
                        <KpiChip label="Costos protegidos (con historial)" value={updPreview.costosProtegidos} tone="warning" />
                      </Box>
                      {updPreview.sucursales.length > 0 && (
                        <Box sx={{ mb: 2, overflowX: 'auto' }}>
                          <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                            Impacto por sucursal
                          </Typography>
                          <BusinessTable
                            headers={[
                              { label: 'Sucursal' },
                              { label: 'Filas con cambio', align: 'center' },
                              { label: 'Costos a actualizar', align: 'center' },
                              { label: 'Costos protegidos', align: 'center' },
                              { label: 'Precios a actualizar', align: 'center' },
                              { label: 'Impacto valuación', align: 'right' },
                            ]}
                            minWidth={760}
                            density="comfortable"
                          >
                            <TableBody>
                              {updPreview.sucursales.map((sucursal) => (
                                <TableRow key={sucursal.sucursalId} hover>
                                  <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{sucursal.nombre}</TableCell>
                                  <TableCell align="center">{sucursal.filasConCambio}</TableCell>
                                  <TableCell align="center">{sucursal.costoActualizables}</TableCell>
                                  <TableCell align="center">{sucursal.costoProtegidas}</TableCell>
                                  <TableCell align="center">{sucursal.preciosAActualizar}</TableCell>
                                  <TableCell align="right">{formatMoney(sucursal.impactoValuacion)}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </BusinessTable>
                        </Box>
                      )}
                      {updPreview.ambiguedadesOmitidas > 0 && (
                        <Alert severity="warning" sx={{ mb: 2 }}>
                          <strong>{updPreview.ambiguedadesOmitidas} filas ambiguas</strong> se omitirán. Las revisarás en el siguiente paso antes de aplicar.
                        </Alert>
                      )}
                      {updPreview.errores.length > 0 && (
                        <Box sx={{ mb: 2 }}>
                          <Typography variant="body2" color="error" sx={{ mb: 0.5 }}>
                            {updPreview.errores.length} advertencia(s) al leer el archivo:
                          </Typography>
                          <Box sx={{ maxHeight: 140, overflow: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1 }}>
                            {updPreview.errores.slice(0, 20).map((e, i) => (
                              <Typography key={i} variant="caption" sx={{ display: 'block' }}>{e}</Typography>
                            ))}
                          </Box>
                        </Box>
                      )}
                    </>
                  )}
                </Box>
              )}

              {updActiveStep === 3 && (
                <Box sx={{ mb: 2 }}>
                  {!updResult ? (
                    <>
                      {updPreview && updPreview.ambiguedades.length > 0 && (
                        <Box sx={{ mb: 2 }}>
                          <Alert severity="warning" sx={{ mb: 1 }}>
                            Estas filas tienen un mismo código con varios EANs o EANs duplicados. Se <strong>omiten</strong> para no actualizar el producto equivocado. Si alguna te interesa, revísala manualmente después.
                          </Alert>
                          <FormControlLabel
                            control={(
                              <Checkbox
                                checked={updAmbiguedadesRevisadas}
                                onChange={(event) => setUpdAmbiguedadesRevisadas(event.target.checked)}
                              />
                            )}
                            label="Revisé las ambigüedades y quiero continuar"
                            sx={{ mb: 1 }}
                          />
                          <BusinessTable
                            headers={[
                              { label: 'Código', align: 'center' },
                              { label: 'Filas en conflicto' },
                              { label: 'Ya existen en el catálogo' },
                            ]}
                            minWidth={900}
                            showRowNumber
                            rowNumberPage={updAmbiguityPager.page}
                            rowNumberPageSize={updAmbiguityPager.pageSize}
                            density="comfortable"
                          >
                            <TableBody>
                              {updAmbiguityPager.paginatedRows.map((ambiguedad, index) => (
                                <TableRow key={ambiguedad.codigo} hover>
                                  <RowNumberCell index={index} />
                                  <TableCell align="center" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{ambiguedad.codigo}</TableCell>
                                  <TableCell>
                                    {ambiguedad.filas.map((fila, i) => (
                                      <Typography key={i} variant="body2">
                                        {fila.descripcion} <Chip size="small" variant="outlined" label={fila.ean || 'sin EAN'} />
                                      </Typography>
                                    ))}
                                  </TableCell>
                                  <TableCell>
                                    {ambiguedad.conflictosExistentes.length === 0 && <Typography variant="body2" color="text.secondary">Ninguno (solo hay duplicados en el archivo)</Typography>}
                                    {ambiguedad.conflictosExistentes.map((conflicto) => (
                                      <Typography key={conflicto.productoId} variant="body2">
                                        {conflicto.descripcion} <Chip size="small" variant="outlined" label={conflicto.ean || conflicto.productoId} />
                                      </Typography>
                                    ))}
                                  </TableCell>
                                </TableRow>
                              ))}
                              {updAmbiguityPager.paginatedRows.length === 0 && (
                                <TableRow>
                                  <TableCell colSpan={3} align="center">
                                    <EmptyState icon={<CategoryOutlined />} title="Sin ambigüedades" message="No hay filas ambiguas en este catálogo." />
                                  </TableCell>
                                </TableRow>
                              )}
                            </TableBody>
                          </BusinessTable>
                          <TablePager
                            page={updAmbiguityPager.page}
                            pageSize={updAmbiguityPager.pageSize}
                            totalPages={updAmbiguityPager.totalPages}
                            totalRows={updAmbiguityPager.totalRows}
                            fromRow={updAmbiguityPager.fromRow}
                            toRow={updAmbiguityPager.toRow}
                            canPreviousPage={updAmbiguityPager.canPreviousPage}
                            canNextPage={updAmbiguityPager.canNextPage}
                            onPreviousPage={updAmbiguityPager.previousPage}
                            onNextPage={updAmbiguityPager.nextPage}
                            onPageSizeChange={updAmbiguityPager.setPageSize}
                            rowLabel="ambigüedades"
                          />
                        </Box>
                      )}

                      {updPreview && (
                        <Alert severity="info" sx={{ mb: 1 }}>
                          Al confirmar: se aplicarán los cambios del catálogo{updAlcance === 'sucursales' ? ` en las sucursales seleccionadas${updActualizarPrecios ? ' con sus precios de venta actualizados' : ' sin tocar precios de venta'}` : ' sin tocar costos ni precios por sucursal'}{updForzarCostos ? ' y se forzarán los costos protegidos' : '; los costos con historial real quedarán protegidos'}.
                        </Alert>
                      )}
                    </>
                  ) : (
                    <>
                      <Alert severity={updResult.ambiguedadesOmitidas > 0 || updResult.errores.length > 0 ? 'warning' : 'success'} sx={{ mb: 2 }}>
                        <Typography variant="body2">
                          <strong>Actualización aplicada.</strong> Se leyeron {updResult.totalLeidos} productos del catálogo.
                        </Typography>
                      </Alert>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mb: 1 }}>
                        <KpiChip label="Productos creados" value={updResult.insertados} tone="success" icon={<AddIcon />} />
                        <KpiChip label="Productos actualizados" value={updResult.actualizados} tone="info" icon={<SyncAltIcon />} />
                        <KpiChip label="Reactivados" value={updResult.reactivados} tone="default" />
                        <KpiChip label="Dejaron de estar en catálogo" value={updResult.descontinuados} tone="warning" icon={<RemoveCircleIcon />} />
                        <KpiChip label="Ambigüedades omitidas" value={updResult.ambiguedadesOmitidas} tone="warning" />
                      </Box>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
                        <KpiChip label="Costos actualizados" value={updResult.costosActualizados} tone="info" />
                        <KpiChip label="Costos protegidos" value={updResult.costosProtegidos} tone="default" />
                        <KpiChip label="DUN nuevos" value={updResult.dunInsertados} tone="info" />
                        <KpiChip label="DUN actualizados" value={updResult.dunActualizados} tone="info" />
                      </Box>
                      {updResult.sucursales.length > 0 && (
                        <Box sx={{ mb: 2, overflowX: 'auto' }}>
                          <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                            Resultado por sucursal
                          </Typography>
                          <BusinessTable
                            headers={[
                              { label: 'Sucursal' },
                              { label: 'Filas actualizadas', align: 'center' },
                              { label: 'Costos protegidos', align: 'center' },
                              { label: 'Precios actualizados', align: 'center' },
                              { label: 'Impacto valuación', align: 'right' },
                            ]}
                            minWidth={640}
                            density="comfortable"
                          >
                            <TableBody>
                              {updResult.sucursales.map((sucursal) => (
                                <TableRow key={sucursal.sucursalId} hover>
                                  <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{sucursal.nombre}</TableCell>
                                  <TableCell align="center">{sucursal.filasActualizadas}</TableCell>
                                  <TableCell align="center">{sucursal.costoProtegidas}</TableCell>
                                  <TableCell align="center">{sucursal.preciosActualizados}</TableCell>
                                  <TableCell align="right">{formatMoney(sucursal.impactoValuacion)}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </BusinessTable>
                        </Box>
                      )}
                      {updResult.errores.length > 0 && (
                        <Box sx={{ mb: 1 }}>
                          <Typography variant="body2" color="error" sx={{ mb: 0.5 }}>
                            {updResult.errores.length} advertencia(s) durante la aplicación:
                          </Typography>
                          <Box sx={{ maxHeight: 140, overflow: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1 }}>
                            {updResult.errores.slice(0, 20).map((e, i) => (
                              <Typography key={i} variant="caption" sx={{ display: 'block' }}>{e}</Typography>
                            ))}
                          </Box>
                        </Box>
                      )}
                      <Typography variant="caption" color="text.secondary">Duración: {updResult.duracionMs}ms</Typography>
                    </>
                  )}
                </Box>
              )}

              <Divider sx={{ my: 2 }} />
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Button onClick={goUpdBack} disabled={updActiveStep === 0 || isPreviewing || isUpdating}>Atrás</Button>
                {updActiveStep < 3 && (
                  <AsyncButton variant="contained" color="primary" onClick={goUpdNext} disabled={!updCanContinue()}>
                    Continuar
                  </AsyncButton>
                )}
                {updActiveStep === 3 && !updResult && (
                  <AsyncButton
                    variant="contained"
                    color="primary"
                    startIcon={<ImportIcon />}
                    disabled={!canApplyUpdate}
                    loading={isUpdating}
                    loadingText="Actualizando..."
                    onClick={() => setConfirmUpdateOpen(true)}
                  >
                    Aplicar actualización
                  </AsyncButton>
                )}
                {updActiveStep === 3 && updResult && (
                  <Button variant="outlined" color="primary" startIcon={<ReplayIcon />} onClick={restartUpdWizard} disabled={isUpdating}>
                    Comenzar de nuevo
                  </Button>
                )}
              </Box>
            </Paper>
          )}

          {isParsing && (
            <Paper sx={{ p: 2, mb: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <CircularProgress size={18} />
                <Typography variant="body2">Seleccionando archivo...</Typography>
              </Box>
            </Paper>
          )}
        </CardContent>
      </Card>
      <ConfirmActionDialog
        open={confirmImportOpen}
        title="Confirmar importación"
        message="Se importarán los archivos seleccionados al catálogo general de productos. Las columnas de catálogo y precios de lista se actualizarán para todos los productos Truper. El precio_costo y costo_promedio solo se actualizarán en productos sin historial real; los productos con compras, ventas, stock o costo ajustado quedarán protegidos."
        confirmText="Importar"
        confirmColor="primary"
        loading={isImporting}
        onCancel={() => setConfirmImportOpen(false)}
        onConfirm={executeImport}
      />
      <ConfirmActionDialog
        open={confirmAlignmentOpen}
        title="Alinear costos de inventario"
        message={`Vas a actualizar ${selectedAlignmentRows.length} filas producto+sucursal seleccionadas. Esto NO modifica ventas ni compras históricas; solo cambia inventario_sucursal.costo_promedio hacia adelante. Impacto estimado de valuación: ${formatMoney(selectedImpact)}. Antes de actualizar, el backend releerá cada fila producto+sucursal y rechazará las que hayan cambiado desde el preview.`}
        confirmText="Alinear costos"
        confirmColor="warning"
        loading={isAligningCosts}
onCancel={() => setConfirmAlignmentOpen(false)}
        onConfirm={executeAlignment}
      />
      <ConfirmActionDialog
        open={confirmUpdateOpen}
        title="Confirmar actualización de catálogo Truper"
        message={`Se aplicarán los cambios del catálogo Truper. Esto creará ${updPreview?.nuevos ?? 0} productos nuevos, actualizará ${updPreview?.conCambio ?? 0} y marcará ${updPreview?.descontinuadosEstimados ?? 0} como fuera de catálogo. ${updAlcance === 'sucursales' ? `Además se actualizarán las sucursales seleccionadas${updActualizarPrecios ? ' con sus precios de venta' : ' sin tocar precios de venta'}.` : 'No se tocarán costos ni precios por sucursal.'} ${updForzarCostos ? 'Se forzarán los costos protegidos.' : 'Los costos con historial real o inventario quedarán protegidos.'} ${updPreview && updPreview.ambiguedadesOmitidas > 0 ? `${updPreview.ambiguedadesOmitidas} filas ambiguas se omitirán y quedarán con los datos actuales.` : ''}`}
        confirmText="Aplicar actualización"
        confirmColor="primary"
        loading={isUpdating}
        onCancel={() => setConfirmUpdateOpen(false)}
        onConfirm={executeUpdate}
      />
    </Box>
  );
}
