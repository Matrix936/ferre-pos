import { useState, useEffect } from 'react';
import {
  Box, Paper, TextField, Alert, CircularProgress,
  FormControl, InputLabel, Select, MenuItem,
} from '@mui/material';
import { invoke } from '@tauri-apps/api/core';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useAuth } from '../../auth/context/AuthContext';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface ConfigGeneral {
  sucursalId: string;
  mayoreoGlobal: number;
  smtpHost: string;
  smtpPort: string;
  smtpUsuario: string;
  smtpPassword: string;
  emailOrigen: string;
  emailNombreRemitente: string;
  updatedAt: string;
}

export function GeneralConfigView() {
  const { sucursales } = useCatalogos();
  const { user } = useAuth();
  const { showFeedback } = useFeedback();

  const esSuperadmin = user?.role === 'SUPERADMIN';
  const [sucursalId, setSucursalId] = useState(user?.sucursalId ?? '');
  const [mayoreoGlobal, setMayoreoGlobal] = useState(0);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUsuario, setSmtpUsuario] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [emailOrigen, setEmailOrigen] = useState('');
  const [emailNombreRemitente, setEmailNombreRemitente] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);

  const loadConfig = () => {
    if (!sucursalId) return;
    setLoading(true);
    invoke<ConfigGeneral>('get_configuracion_general', { sucursalId })
      .then((config) => {
        setMayoreoGlobal(config.mayoreoGlobal);
        setSmtpHost(config.smtpHost || '');
        setSmtpPort(config.smtpPort || '587');
        setSmtpUsuario(config.smtpUsuario || '');
        setSmtpPassword(config.smtpPassword || '');
        setEmailOrigen(config.emailOrigen || '');
        setEmailNombreRemitente(config.emailNombreRemitente || '');
      })
      .catch((err) => showFeedback(`Error al cargar configuración: ${err}`, 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadConfig();
  }, [sucursalId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await invoke('guardar_configuracion_general', {
        config: {
          sucursalId,
          mayoreoGlobal: Math.max(0, Number(mayoreoGlobal || 0)),
          smtpHost: smtpHost || null,
          smtpPort: smtpPort || null,
          smtpUsuario: smtpUsuario || null,
          smtpPassword: smtpPassword || null,
          emailOrigen: emailOrigen || null,
          emailNombreRemitente: emailNombreRemitente || null,
        },
      });
      showFeedback('Configuración general guardada.', 'success');
    } catch (error) {
      showFeedback(`Error al guardar: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTestEmail = async () => {
    setTestingEmail(true);
    try {
      const msg = await invoke<string>('probar_conexion_smtp');
      showFeedback(msg, 'success');
    } catch (error) {
      showFeedback(`Error: ${error}`, 'error');
    } finally {
      setTestingEmail(false);
    }
  };

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress /></Box>;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, p: 3 }}>
        <Alert severity="info" sx={{ mb: 2 }}>
        Configura la cantidad mínima global de mayoreo. Si un producto no tiene definido su propio umbral de mayoreo,
        se usará este valor como predeterminado en el Punto de Venta.
      </Alert>

      <Paper elevation={0} sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider', p: 3 }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, maxWidth: 500 }}>
          {esSuperadmin && (
            <FormControl fullWidth>
              <InputLabel>Sucursal</InputLabel>
              <Select
                value={sucursalId}
                label="Sucursal"
                onChange={(e) => setSucursalId(e.target.value)}
              >
                {sucursales.map((s) => (
                  <MenuItem key={s.id} value={s.id}>{s.nombre}</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}

          <TextField
            label="Cantidad mínima global de mayoreo"
            type="number"
            value={mayoreoGlobal}
            onChange={(e) => setMayoreoGlobal(Number(e.target.value || 0))}
            helperText="A partir de esta cantidad se activarán los precios de mayoreo en productos sin umbral propio"
            slotProps={{ htmlInput: { min: 0, step: '1' } }}
          />
        </Box>
      </Paper>

      <Paper elevation={0} sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider', p: 3 }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 500 }}>
          <Alert severity="info">
            Configura el servidor SMTP para enviar correos de verificación y recuperación de contraseña.
            Para Gmail usa puerto 587 y una contraseña de aplicación (sin espacios).
          </Alert>
          <TextField label="Servidor SMTP" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value.trim())} helperText="Ej. smtp.gmail.com" />
          <TextField label="Puerto" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value.trim())} helperText="587 para STARTTLS, 465 para SSL directo" slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          <TextField label="Usuario SMTP" value={smtpUsuario} onChange={(e) => setSmtpUsuario(e.target.value.trim())} helperText="Tu correo completo" />
          <TextField label="Contraseña SMTP" type="password" value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value.replace(/\s+/g, ''))} helperText="Contraseña de aplicación (sin espacios)" />
          <TextField label="Email remitente" value={emailOrigen} onChange={(e) => setEmailOrigen(e.target.value.trim())} helperText="Correo desde el cual se envían los emails" />
          <TextField label="Nombre del remitente" value={emailNombreRemitente} onChange={(e) => setEmailNombreRemitente(e.target.value.trim())} helperText="Ej. Ferre-POS. Se muestra en la bandeja del destinatario" />

          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <AsyncButton variant="outlined" onClick={handleTestEmail} loading={testingEmail} loadingText="Probando...">
              Probar conexión
            </AsyncButton>
            <AsyncButton
              variant="contained"
              onClick={handleSave}
              loading={saving}
              loadingText="Guardando..."
            >
              Guardar
            </AsyncButton>
          </Box>
        </Box>
      </Paper>
    </Box>
  );
}
