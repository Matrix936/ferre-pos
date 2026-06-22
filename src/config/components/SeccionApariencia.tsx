import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  Divider,
  FormControlLabel,
  Paper,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { CloudUpload as CloudUploadIcon, Palette as PaletteIcon, Save as SaveIcon } from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { useConfig } from '../../config/context/ConfigContext';
import { validateLogoFile } from '../../shared/utils/logoValidation';
import { configActionButtonSx, configIconBadgeSx, configPanelSx, configSectionHeaderSx } from './configSectionStyles';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useFeedback } from '../../shared/hooks/useFeedback';

export function SeccionApariencia() {
  const { systemName, setSystemName, logo, setLogo, logoAnimationEnabled, setLogoAnimationEnabled } = useConfig();
  const { confirmAction } = useConfirm();
  const { showFeedback } = useFeedback();
  const [tempName, setTempName] = useState(systemName);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current !== null) {
        window.clearTimeout(saveTimeoutRef.current);
      }
    };
  }, []);

  const handleSave = async () => {
    const confirmed = await confirmAction({
      title: 'Guardar apariencia',
      message: 'Se actualizará la identidad visual del sistema en esta terminal. ¿Deseas continuar?',
      confirmText: 'Guardar',
      confirmColor: 'primary',
    });
    if (!confirmed) return;

    setSaving(true);
    setSystemName(tempName.trim());
    if (saveTimeoutRef.current !== null) {
      window.clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = window.setTimeout(() => {
      setSaving(false);
      showFeedback('Apariencia guardada correctamente.', 'success');
      saveTimeoutRef.current = null;
    }, 450);
  };

  const handleLogoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      try {
        const result = await validateLogoFile(file);
        setLogo(result.dataUrl);
        showFeedback(
          result.warning || `Logo cargado correctamente (${result.width}x${result.height}px).`,
          result.warning ? 'warning' : 'success',
        );
      } catch (validationError) {
        showFeedback(validationError instanceof Error ? validationError.message : 'No se pudo validar el logo.', 'error');
      }
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveLogo = async () => {
    const confirmed = await confirmAction({
      title: 'Quitar logo',
      message: 'El sistema volverá a usar el identificador visual predeterminado hasta que cargues otro logotipo.',
      confirmText: 'Quitar',
      confirmColor: 'error',
    });
    if (!confirmed) return;

    setLogo(null);
    showFeedback('Logo eliminado correctamente.', 'info');
  };

  return (
    <Paper elevation={0} sx={configPanelSx}>
      <Box sx={configSectionHeaderSx}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box sx={configIconBadgeSx}>
            <PaletteIcon fontSize="small" />
          </Box>
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              Apariencia
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Ajusta identidad visual, logo y comportamiento del sidebar.
            </Typography>
          </Box>
        </Box>
      </Box>
      <Divider sx={{ mb: 3 }} />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, width: '100%' }}>
          <Typography variant="subtitle2" color="text.secondary">
            Logotipo del sistema
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Acepta logos horizontales, cuadrados o verticales. Se adaptan al espacio sin recortarse.
          </Typography>

          <Box
            sx={{
              width: '100%',
              maxWidth: 520,
              minHeight: 172,
              bgcolor: 'background.default',
              border: '1px dashed',
              borderColor: 'divider',
              boxShadow: 'inset 0 0 10px rgba(0,0,0,0.05)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              borderRadius: 2,
            }}
          >
            {logo ? (
              <Box component="img" src={logo} alt="Logo" sx={{ maxWidth: '92%', maxHeight: 140, objectFit: 'contain' }} />
            ) : (
              <Typography color="text.secondary">Sin Logo</Typography>
            )}
          </Box>

          {logo && (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, width: '100%', maxWidth: 520 }}>
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5, bgcolor: 'background.default' }}>
                <Typography variant="caption" color="text.secondary">
                  Sidebar abierto
                </Typography>
                <Box sx={{ height: 54, mt: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.paper', borderRadius: 1.5 }}>
                  <Box component="img" src={logo} alt="Vista sidebar abierto" sx={{ maxWidth: 180, maxHeight: 42, objectFit: 'contain' }} />
                </Box>
              </Box>
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5, bgcolor: 'background.default' }}>
                <Typography variant="caption" color="text.secondary">
                  Sidebar cerrado
                </Typography>
                <Box sx={{ height: 54, mt: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.paper', borderRadius: 1.5 }}>
                  <Box component="img" src={logo} alt="Vista sidebar cerrado" sx={{ maxWidth: 44, maxHeight: 44, objectFit: 'contain' }} />
                </Box>
              </Box>
            </Box>
          )}

          <input type="file" accept="image/*" hidden ref={fileInputRef} onChange={handleLogoUpload} />
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Button variant="outlined" startIcon={<CloudUploadIcon />} onClick={() => fileInputRef.current?.click()} sx={configActionButtonSx}>
              Cargar logo
            </Button>
            {logo && (
              <Button
                variant="text"
                color="error"
                size="small"
                onClick={handleRemoveLogo}
              >
                Quitar Logo
              </Button>
            )}
          </Box>

          <FormControlLabel
            control={<Switch checked={logoAnimationEnabled} onChange={(event) => setLogoAnimationEnabled(event.target.checked)} />}
            label="Animar logo en el sistema"
          />
        </Box>

        <Divider sx={{ width: '100%' }} />

        <Box sx={{ flex: 1, width: '100%' }}>
          <TextField
            fullWidth
            label="Nombre de la empresa"
            value={tempName}
            onChange={(event) => setTempName(event.target.value)}
            helperText="Este nombre aparecerá en la barra superior y el menú lateral."
            sx={{ mb: 3 }}
          />

          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
            <AsyncButton
              variant="contained"
              startIcon={<SaveIcon />}
              onClick={handleSave}
              loading={saving}
              loadingText="Guardando..."
          disableElevation
          sx={configActionButtonSx}
        >
              Guardar cambios
            </AsyncButton>
          </Box>
        </Box>
      </Box>
    </Paper>
  );
}
