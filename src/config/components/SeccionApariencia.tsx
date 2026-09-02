import { useContext, useRef, useState } from 'react';
import {
  Box,
  Button,
  Divider,
  FormControlLabel,
  IconButton,
  Paper,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  CloudUpload as CloudUploadIcon,
  InfoOutlined,
  Palette as PaletteIcon,
  Save as SaveIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { useConfig } from '../../config/context/ConfigContext';
import { ColorModeContext } from '../../theme';
import { validateLogoFile } from '../../shared/utils/logoValidation';
import { configActionButtonSx, configIconBadgeSx, configPanelSx, configSectionHeaderSx } from './configSectionStyles';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useFeedback } from '../../shared/hooks/useFeedback';

export function SeccionApariencia() {
  const { systemName, setSystemName, logo, setLogo, logoAnimationEnabled, setLogoAnimationEnabled } = useConfig();
  const { confirmAction } = useConfirm();
  const { showFeedback } = useFeedback();
  const colorMode = useContext(ColorModeContext);
  const [tempName, setTempName] = useState(systemName);
  const [logoFileName, setLogoFileName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const nameDirty = tempName.trim() !== systemName;

  const handleSave = () => {
    const next = tempName.trim();
    if (next.length === 0 || next === systemName) return;
    setSystemName(next);
    showFeedback('Nombre de la empresa actualizado.', 'success');
  };

  const handleLogoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      try {
        const result = await validateLogoFile(file);
        setLogo(result.dataUrl);
        setLogoFileName(file.name);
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
    setLogoFileName('');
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
              Ajusta el modo claro/oscuro, el logotipo y el nombre de la empresa.
            </Typography>
          </Box>
        </Box>
      </Box>
      <Divider sx={{ mb: 3 }} />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
        <Box sx={{ width: '100%' }}>
          <Typography variant="subtitle2" color="text.secondary">
            Tema de la aplicación
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
            Elige entre modo claro y oscuro. Se aplica de inmediato y se recuerda en esta terminal.
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Typography
              variant="body2"
              color={colorMode.mode === 'light' ? 'text.primary' : 'text.secondary'}
            >
              Claro
            </Typography>
            <Switch
              checked={colorMode.mode === 'dark'}
              onChange={(event) => colorMode.setMode(event.target.checked ? 'dark' : 'light')}
            />
            <Typography
              variant="body2"
              color={colorMode.mode === 'dark' ? 'text.primary' : 'text.secondary'}
            >
              Oscuro
            </Typography>
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
            Se aplica de inmediato y se recuerda en esta terminal. Activo: {colorMode.mode === 'dark' ? 'modo oscuro' : 'modo claro'}
          </Typography>
        </Box>

        <Divider sx={{ width: '100%' }} />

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
              <Typography color="text.secondary">Sin logo</Typography>
            )}
          </Box>

          {logo && (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, width: '100%', maxWidth: 520 }}>
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5, bgcolor: 'background.default' }}>
                <Typography variant="caption" color="text.secondary">
                  Menú lateral abierto
                </Typography>
                <Box sx={{ height: 54, mt: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.paper', borderRadius: 1.5 }}>
                  <Box component="img" src={logo} alt="Vista menú lateral abierto" sx={{ maxWidth: 180, maxHeight: 42, objectFit: 'contain' }} />
                </Box>
              </Box>
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5, bgcolor: 'background.default' }}>
                <Typography variant="caption" color="text.secondary">
                  Menú lateral cerrado
                </Typography>
                <Box sx={{ height: 54, mt: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.paper', borderRadius: 1.5 }}>
                  <Box component="img" src={logo} alt="Vista menú lateral cerrado" sx={{ maxWidth: 44, maxHeight: 44, objectFit: 'contain' }} />
                </Box>
              </Box>
            </Box>
          )}

          <input type="file" accept="image/*" hidden ref={fileInputRef} onChange={handleLogoUpload} />
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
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
                  Quitar logo
                </Button>
              )}
            </Box>
            {logoFileName && (
              <Typography variant="caption" color="text.secondary">
                Archivo: {logoFileName}
              </Typography>
            )}
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <FormControlLabel
              control={<Switch checked={logoAnimationEnabled} onChange={(event) => setLogoAnimationEnabled(event.target.checked)} />}
              label="Animar logo en el sistema"
            />
            <Tooltip title="Hace girar el logo durante unos segundos en el menú lateral y al iniciar sesión.">
              <IconButton size="small"><InfoOutlined fontSize="small" /></IconButton>
            </Tooltip>
          </Box>
        </Box>

        <Divider sx={{ width: '100%' }} />

        <Box sx={{ flex: 1, width: '100%' }}>
          <TextField
            fullWidth
            label="Nombre de la empresa"
            value={tempName}
            onChange={(event) => setTempName(event.target.value)}
            slotProps={{
              formHelperText: {
                sx: { color: nameDirty ? 'warning.dark' : undefined },
              },
            }}
            helperText={
              nameDirty
                ? 'Cambios sin guardar. Pulsa "Guardar cambios" para aplicarlos.'
                : 'Aparece en el menú lateral y en la pantalla de inicio de sesión.'
            }
            sx={{ mb: 3 }}
          />

          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
            <AsyncButton
              variant="contained"
              startIcon={<SaveIcon />}
              onClick={handleSave}
              disabled={!nameDirty}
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
