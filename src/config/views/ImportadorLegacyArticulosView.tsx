import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import {
  FileOpen as FileOpenIcon,
  Save as ImportIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface ImportarCatalogoResult {
  totalLeidos: number;
  insertados: number;
  actualizados: number;
  reactivados: number;
  descontinuados: number;
  dunInsertados: number;
  dunActualizados: number;
  errores: string[];
  duracionMs: number;
}

interface CsvArchivoSeleccionado {
  filePath: string;
  fileName: string;
  headers: string[];
  delimiter: string;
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
  const [isImporting, setIsImporting] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);

  const canImport = truperFileCatalog !== null && sucursalId.trim().length > 0 && !isParsing && !isImporting;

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
        `Catálogo Truper importado. Leídos: ${result.totalLeidos}. Catálogo: ${result.insertados} nuevos, ${result.actualizados} actualizados, ${result.reactivados} reactivados, ${result.descontinuados} fuera de catálogo.${result.dunInsertados !== undefined ? ` DUN: ${result.dunInsertados} nuevos, ${result.dunActualizados} actualizados.` : ''} ${result.errores.length > 0 ? `${result.errores.length} errores.` : ''} (${result.duracionMs}ms)`,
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
                <Button variant="outlined" startIcon={<FileOpenIcon />} disabled={isParsing || isImporting} onClick={() => handleSelectTruperFile('catalog')}>
                  catalogo.csv *
                </Button>
                {truperFileCatalog && <Chip size="small" color="primary" label={truperFileCatalog.name} onDelete={() => { setTruperFileCatalog(null); setTruperResult(null); }} />}
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                <Button variant="outlined" startIcon={<FileOpenIcon />} disabled={isParsing || isImporting} onClick={() => handleSelectTruperFile('dun')}>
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
                  <Typography variant="body2"><strong>Catálogo:</strong> {truperResult.totalLeidos} leídos, {truperResult.insertados} insertados, {truperResult.actualizados} actualizados.</Typography>
                  <Typography variant="body2"><strong>Estado de catálogo:</strong> {truperResult.reactivados} reactivados y {truperResult.descontinuados} marcados como fuera de catálogo.</Typography>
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

            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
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
        message={`Se importarán los archivos seleccionados al catálogo general de productos. Tablas afectadas: productos, catalogo_dun, proveedores, marcas, categorías y unidades. El inventario por sucursal no se modifica aquí; se refleja cuando entren existencias por compras, devoluciones o traspasos.`}
        confirmText="Importar"
        confirmColor="primary"
        loading={isImporting}
        onCancel={() => setConfirmImportOpen(false)}
        onConfirm={executeImport}
      />
    </Box>
  );
}
