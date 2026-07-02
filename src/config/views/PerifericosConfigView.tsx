import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Box,
  CircularProgress,
  Divider,
  FormControlLabel,
  MenuItem,
  Paper,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { Print as PrintIcon, Refresh as RefreshIcon, Save as SaveIcon } from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { configActionButtonSx, configIconBadgeSx, configPanelSx, configSectionHeaderSx } from '../components/configSectionStyles';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface PerifericosConfig {
  impresoraTickets: string;
  impresoraEtiquetas: string;
  ticketPaperWidth: number;
  ticketDensity: number;
  ticketLogoWidthDots: number;
  mostrarSubtotalIva: boolean;
  updatedAt: string;
}

const emptyConfig: PerifericosConfig = {
  impresoraTickets: '',
  impresoraEtiquetas: '',
  ticketPaperWidth: 42,
  ticketDensity: 2,
  ticketLogoWidthDots: 384,
  mostrarSubtotalIva: true,
  updatedAt: '',
};

export function PerifericosConfigView() {
  const { confirmAction } = useConfirm();
  const { showFeedback } = useFeedback();
  const [printers, setPrinters] = useState<string[]>([]);
  const [config, setConfig] = useState<PerifericosConfig>(emptyConfig);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingTicket, setTestingTicket] = useState(false);
  const [testingLabel, setTestingLabel] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [systemPrinters, savedConfig] = await Promise.all([
        invoke<string[]>('get_system_printers'),
        invoke<PerifericosConfig>('get_perifericos_config'),
      ]);
      setPrinters(systemPrinters);
      setConfig(savedConfig ?? emptyConfig);
    } catch (loadError) {
      showFeedback(String(loadError), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load().catch((loadError) => showFeedback(String(loadError), 'error'));
  }, []);

  const handleSave = async () => {
    const confirmed = await confirmAction({
      title: 'Guardar periféricos',
      message: 'Se actualizarán las impresoras predeterminadas y el perfil de ticket térmico. ¿Deseas continuar?',
      confirmText: 'Guardar',
      confirmColor: 'primary',
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const saved = await invoke<PerifericosConfig>('guardar_perifericos_config', {
        config: {
          impresoraTickets: config.impresoraTickets,
          impresoraEtiquetas: config.impresoraEtiquetas,
          ticketPaperWidth: config.ticketPaperWidth,
          ticketDensity: config.ticketDensity,
          ticketLogoWidthDots: config.ticketLogoWidthDots,
          mostrarSubtotalIva: config.mostrarSubtotalIva,
        },
      });
      setConfig(saved);
      showFeedback('Periféricos guardados correctamente.', 'success');
    } catch (saveError) {
      showFeedback(String(saveError), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTestTicket = async () => {
    setTestingTicket(true);
    try {
      await invoke('imprimir_ticket_prueba');
      showFeedback('Ticket de prueba enviado a la impresora configurada.', 'success');
    } catch (testError) {
      showFeedback(String(testError), 'error');
    } finally {
      setTestingTicket(false);
    }
  };

  const handleTestLabel = async () => {
    setTestingLabel(true);
    try {
      await invoke('imprimir_etiqueta_prueba');
      showFeedback('Etiqueta de prueba enviada a la impresora configurada.', 'success');
    } catch (testError) {
      showFeedback(String(testError), 'error');
    } finally {
      setTestingLabel(false);
    }
  };

  return (
    <Paper elevation={0} sx={{ ...configPanelSx, mb: 3, position: 'relative' }}>
      {loading && (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            zIndex: 2,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: (theme) => theme.palette.mode === 'dark' ? 'rgba(18,18,18,0.58)' : 'rgba(255,255,255,0.72)',
            backdropFilter: 'blur(2px)',
          }}
        >
          <Paper
            elevation={0}
            sx={{
              px: 2.5,
              py: 1.5,
              borderRadius: 2,
              border: '1px solid',
              borderColor: 'divider',
              display: 'flex',
              alignItems: 'center',
              gap: 1.5,
            }}
          >
            <CircularProgress size={22} />
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              Buscando impresoras...
            </Typography>
          </Paper>
        </Box>
      )}
      <Box sx={configSectionHeaderSx}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box sx={configIconBadgeSx}>
            <PrintIcon fontSize="small" />
          </Box>
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              Periféricos e impresión silenciosa
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Define las impresoras que usará el POS sin abrir diálogos de Windows.
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ModuleHelpButton moduleId="perifericos" />
          <AsyncButton
            startIcon={<RefreshIcon />}
            onClick={() => void load()}
            disabled={saving}
            loading={loading}
            loadingText="Buscando..."
            sx={configActionButtonSx}
          >
            Actualizar
          </AsyncButton>
        </Box>
      </Box>
      <Divider sx={{ mb: 3 }} />

      {printers.length === 0 && !loading && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          No se encontraron impresoras instaladas. Revisa los drivers de Windows y vuelve a actualizar.
        </Alert>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        <TextField
          select
          label="Impresora de Tickets Predeterminada"
          value={config.impresoraTickets}
          onChange={(event) => setConfig((prev) => ({ ...prev, impresoraTickets: event.target.value }))}
          disabled={loading}
          helperText="Tickets térmicos y apertura de cajón."
        >
          <MenuItem value="">Sin configurar</MenuItem>
          {printers.map((printer) => (
            <MenuItem key={printer} value={printer}>
              {printer}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          select
          label="Impresora de Etiquetas Predeterminada"
          value={config.impresoraEtiquetas}
          onChange={(event) => setConfig((prev) => ({ ...prev, impresoraEtiquetas: event.target.value }))}
          disabled={loading}
          helperText="Etiquetas de precio desde inventario."
        >
          <MenuItem value="">Sin configurar</MenuItem>
          {printers.map((printer) => (
            <MenuItem key={printer} value={printer}>
              {printer}
            </MenuItem>
          ))}
        </TextField>
      </Box>

      <Divider sx={{ my: 3 }} />

      <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>
        Perfil de ticket térmico
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 2 }}>
        <TextField
          select
          label="Ancho del papel"
          value={config.ticketPaperWidth}
          onChange={(event) => setConfig((prev) => ({ ...prev, ticketPaperWidth: Number(event.target.value) }))}
          disabled={loading}
          helperText="58mm suele usar 32; 80mm usa 42 o 48."
        >
          <MenuItem value={32}>58mm - 32 caracteres</MenuItem>
          <MenuItem value={42}>80mm - 42 caracteres</MenuItem>
          <MenuItem value={48}>80mm ancho - 48 caracteres</MenuItem>
        </TextField>

        <TextField
          select
          label="Densidad de impresión"
          value={config.ticketDensity}
          onChange={(event) => setConfig((prev) => ({ ...prev, ticketDensity: Number(event.target.value) }))}
          disabled={loading}
          helperText="Sube este valor si la tinta se ve baja."
        >
          <MenuItem value={0}>Baja</MenuItem>
          <MenuItem value={1}>Media</MenuItem>
          <MenuItem value={2}>Alta</MenuItem>
          <MenuItem value={3}>Máxima</MenuItem>
        </TextField>

        <TextField
          select
          label="Tamaño máximo del logo"
          value={config.ticketLogoWidthDots}
          onChange={(event) => setConfig((prev) => ({ ...prev, ticketLogoWidthDots: Number(event.target.value) }))}
          disabled={loading}
          helperText="Reduce si el logo se corta; sube si queda pequeño."
        >
          <MenuItem value={240}>Compacto</MenuItem>
          <MenuItem value={384}>Normal</MenuItem>
          <MenuItem value={504}>Grande 80mm</MenuItem>
          <MenuItem value={576}>Máximo</MenuItem>
        </TextField>
      </Box>

      <Divider sx={{ my: 3 }} />

      <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>
        Visualización del ticket
      </Typography>
      <FormControlLabel
        control={
          <Switch
            checked={config.mostrarSubtotalIva}
            onChange={(event) => setConfig((prev) => ({ ...prev, mostrarSubtotalIva: event.target.checked }))}
            disabled={loading}
          />
        }
        label="Mostrar Subtotal e IVA en ticket"
      />

      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', mt: 3 }}>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          <AsyncButton
            variant="outlined"
            startIcon={<PrintIcon />}
            onClick={handleTestTicket}
            disabled={loading || saving || !config.impresoraTickets}
            loading={testingTicket}
            loadingText="Imprimiendo..."
            sx={configActionButtonSx}
          >
            Probar ticket
          </AsyncButton>
          <AsyncButton
            variant="outlined"
            startIcon={<PrintIcon />}
            onClick={handleTestLabel}
            disabled={loading || saving || !config.impresoraEtiquetas}
            loading={testingLabel}
            loadingText="Imprimiendo..."
            sx={configActionButtonSx}
          >
            Probar etiqueta
          </AsyncButton>
        </Box>
        <AsyncButton
          variant="contained"
          startIcon={<SaveIcon />}
          onClick={handleSave}
          disabled={loading}
          loading={saving}
          loadingText="Guardando..."
          disableElevation
          sx={configActionButtonSx}
        >
          Guardar periféricos
        </AsyncButton>
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 2, color: 'text.secondary' }}>
        <PrintIcon fontSize="small" />
        <Typography variant="caption">
          La impresión se enviará directo al spooler del sistema usando el nombre del driver seleccionado.
        </Typography>
      </Box>
    </Paper>
  );
}
