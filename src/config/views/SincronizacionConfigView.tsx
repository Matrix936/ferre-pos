import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
  Paper,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import {
  ArrowForward as ArrowForwardIcon,
  Check as CheckIcon,
  CloudDone as CloudDoneIcon,
  CloudUpload as CloudUploadSyncIcon,
  CloudDownload as CloudDownloadIcon,
  Download as DownloadIcon,
  ContentCopy as ContentCopyIcon,
  Key as KeyIcon,
  PowerSettingsNew as PowerSettingsNewIcon,
  Security as SecurityIcon,
  Storage as StorageIcon,
  Upload as UploadIcon,
  Visibility as VisibilityIcon,
  VisibilityOff as VisibilityOffIcon,
} from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { PasswordField } from '../../shared/components/PasswordField';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { configActionButtonSx, configIconBadgeSx, configPanelSx, configSectionHeaderSx } from '../components/configSectionStyles';

interface SupabaseConfig {
  url: string;
  anonKey: string;
  isConnected: boolean;
}

interface SyncUploadResult {
  totalRegistros: number;
  porTabla: Record<string, number>;
}

interface SyncStatus {
  pendientes: number;
  ventasPendientes?: number;
  tablasPendientes?: Array<{
    tabla: string;
    pendientes: number;
  }>;
  ultimoIntentoAt?: string | null;
  ultimoExitoAt?: string | null;
  ultimoErrorAt?: string | null;
  ultimoError?: string | null;
}

interface PendingConfirm {
  title: string;
  message: string;
  confirmText: string;
  confirmColor?: 'primary' | 'error' | 'warning';
  onConfirm: () => Promise<void> | void;
}

type RecoveryAction = 'showKey' | 'exportPlain' | '';

const formatSyncDate = (value?: string | null) => {
  if (!value) return 'Sin registro';
  const parsed = new Date(value.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
};

export function SincronizacionConfigView() {
  const theme = useTheme();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [inputUrl, setInputUrl] = useState('');
  const [inputKey, setInputKey] = useState('');
  const [currentUrl, setCurrentUrl] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isBusyBackup, setIsBusyBackup] = useState(false);
  const [backupAction, setBackupAction] = useState<'download' | 'apply' | 'upload' | 'uploadFull' | 'restore' | ''>('');
  const [recoveryAction, setRecoveryAction] = useState<RecoveryAction>('');
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryDialogOpen, setRecoveryDialogOpen] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const { showFeedback } = useFeedback();

  const isDark = theme.palette.mode === 'dark';

  const loadStatus = async () => {
    setCheckingStatus(true);
    try {
      const config = await invoke<SupabaseConfig>('get_supabase_config');
      const status = await invoke<SyncStatus>('get_sync_status').catch(() => null);
      setIsConnected(config.isConnected);
      setSyncStatus(status);
      setCurrentUrl(config.url || '');
      setInputUrl(config.isConnected ? '' : config.url || '');
      setInputKey('');
    } catch (error) {
      showFeedback(String(error), 'error');
    } finally {
      setCheckingStatus(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleConnect = async () => {
    if (!inputUrl.trim() || !inputKey.trim()) {
      showFeedback('Ambos campos son obligatorios.', 'warning');
      return;
    }

    setIsBusy(true);
    try {
      const config = await invoke<SupabaseConfig>('test_and_save_supabase_connect', {
        url: inputUrl.trim(),
        anonKey: inputKey.trim(),
      });
      setIsConnected(config.isConnected);
      await loadStatus();
      setCurrentUrl(config.url);
      setInputUrl('');
      setInputKey('');
      showFeedback('Conexión exitosa. El sistema ahora está listo para sincronizar.');
    } catch (error) {
      showFeedback(String(error), 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const executeDisconnect = async () => {
    setIsBusy(true);
    try {
      await invoke('disconnect_supabase');
      setIsConnected(false);
      setSyncStatus(null);
      setCurrentUrl('');
      setInputUrl('');
      setInputKey('');
      showFeedback('Conexión a Supabase desactivada.', 'info');
    } catch (error) {
      showFeedback(String(error), 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDisconnect = () => {
    setPendingConfirm({
      title: 'Desconectar Supabase',
      message: 'La sincronización se detendrá hasta que vuelvas a conectar las credenciales.',
      confirmText: 'Desconectar',
      confirmColor: 'error',
      onConfirm: executeDisconnect,
    });
  };

  const handleDownloadBackup = async () => {
    setIsBusyBackup(true);
    setBackupAction('download');
    try {
      const path = await invoke<string | null>('crear_respaldo_local');
      if (!path) {
        showFeedback('Guardado cancelado.', 'info');
        return;
      }
      showFeedback(`Respaldo guardado en: ${path}`);
    } catch (error) {
      showFeedback(`Error al generar respaldo: ${String(error)}`, 'error');
    } finally {
      setIsBusyBackup(false);
      setBackupAction('');
    }
  };

  const executeApplyBackup = async (file: File) => {
    setIsBusyBackup(true);
    setBackupAction('apply');
    try {
      const backupJson = await file.text();
      await invoke('aplicar_respaldo_local', { backupJson });
      showFeedback('Respaldo aplicado correctamente.');
    } catch (error) {
      showFeedback(`Error al aplicar respaldo: ${String(error)}`, 'error');
    } finally {
      setIsBusyBackup(false);
      setBackupAction('');
    }
  };

  const handleApplyBackup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      showFeedback('Selección cancelada.', 'info');
      return;
    }

    setPendingConfirm({
      title: 'Restaurar respaldo local',
      message: 'Aplicar un respaldo puede modificar datos locales. Revisa que el archivo corresponda a este sistema antes de continuar.',
      confirmText: 'Restaurar',
      confirmColor: 'warning',
      onConfirm: () => executeApplyBackup(file),
    });
  };

  const executeRestoreFromCloud = async () => {
    setIsBusyBackup(true);
    setBackupAction('restore');
    try {
      await invoke('sincronizar_desde_nube');
      await loadStatus();
      showFeedback('Restauración exitosa. Tus datos locales han sido actualizados.');
    } catch (error) {
      showFeedback(`Error en la restauración: ${String(error)}`, 'error');
    } finally {
      setIsBusyBackup(false);
      setBackupAction('');
    }
  };

  const handleRestoreFromCloud = () => {
    setPendingConfirm({
      title: 'Restaurar desde nube',
      message: 'Esto descargará la información de Supabase y sobrescribirá los datos locales que coincidan.',
      confirmText: 'Restaurar nube',
      confirmColor: 'warning',
      onConfirm: executeRestoreFromCloud,
    });
  };

  const handleUploadToCloud = async () => {
    setIsBusyBackup(true);
    setBackupAction('upload');
    try {
      const result = await invoke<SyncUploadResult>('sincronizar_hacia_nube');
      await loadStatus();
      const tableSummary = Object.entries(result.porTabla)
        .map(([table, count]) => `${table}: ${count}`)
        .join(', ');
      showFeedback(
        result.totalRegistros > 0
          ? `Sincronización completada. ${result.totalRegistros} registros subidos (${tableSummary}).`
          : 'No hay cambios locales pendientes por subir.'
      );
    } catch (error) {
      showFeedback(`Error al subir cambios: ${String(error)}`, 'error');
    } finally {
      setIsBusyBackup(false);
      setBackupAction('');
    }
  };

  const executeUploadFullToCloud = async () => {
    setIsBusyBackup(true);
    setBackupAction('uploadFull');
    try {
      const result = await invoke<SyncUploadResult>('subir_base_local_completa_a_nube');
      await loadStatus();
      const tableSummary = Object.entries(result.porTabla)
        .map(([table, count]) => `${table}: ${count}`)
        .join(', ');
      showFeedback(
        result.totalRegistros > 0
          ? `Base local subida correctamente. ${result.totalRegistros} registros enviados (${tableSummary}). No se purgaron registros existentes solo en Supabase.`
          : 'No se encontraron registros locales para subir.'
      );
    } catch (error) {
      showFeedback(`Error al subir base local completa: ${String(error)}`, 'error');
    } finally {
      setIsBusyBackup(false);
      setBackupAction('');
    }
  };

  const handleUploadFullToCloud = () => {
    setPendingConfirm({
      title: 'Subir base local completa',
      message: 'Esto tomará la base local como fuente principal y subirá sus registros a Supabase. No elimina registros que existan solo en la nube.',
      confirmText: 'Subir local',
      confirmColor: 'error',
      onConfirm: executeUploadFullToCloud,
    });
  };

  const openRecoveryDialog = (action: RecoveryAction) => {
    setRecoveryAction(action);
    setRecoveryPassword('');
    setRecoveryDialogOpen(true);
  };

  const closeRecoveryDialog = () => {
    if (recoveryBusy) return;
    setRecoveryDialogOpen(false);
    setRecoveryPassword('');
    setRecoveryAction('');
  };

  const handleExecuteRecovery = async () => {
    if (!recoveryPassword.trim()) {
      showFeedback('Ingresa tu contraseña actual para continuar.', 'warning');
      return;
    }

    setRecoveryBusy(true);
    try {
      if (recoveryAction === 'showKey') {
        const key = await invoke<string>('obtener_clave_recuperacion_db', {
          passwordActual: recoveryPassword,
        });
        setRecoveryKey(key);
        showFeedback('Clave de recuperación cargada. Guárdala en un lugar seguro fuera de esta computadora.', 'success');
      } else if (recoveryAction === 'exportPlain') {
        const outputPath = await save({
          defaultPath: 'ferreteria_descifrada.db',
          filters: [
            { name: 'Base de datos SQLite', extensions: ['db', 'sqlite', 'sqlite3'] },
            { name: 'Todos los archivos', extensions: ['*'] },
          ],
        });
        if (!outputPath) {
          showFeedback('Exportación cancelada.', 'info');
          setRecoveryDialogOpen(false);
          setRecoveryPassword('');
          setRecoveryAction('');
          return;
        }
        const path = await invoke<string>('exportar_respaldo_descifrado_db', {
          passwordActual: recoveryPassword,
          outputPath,
        });
        showFeedback(`Copia descifrada exportada en: ${path}`, 'success');
      }
      setRecoveryDialogOpen(false);
      setRecoveryPassword('');
      setRecoveryAction('');
    } catch (error) {
      showFeedback(String(error), 'error');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleCopyRecoveryKey = async () => {
    if (!recoveryKey) return;
    try {
      await navigator.clipboard.writeText(recoveryKey);
      showFeedback('Clave copiada al portapapeles.', 'success');
    } catch (error) {
      showFeedback(`No se pudo copiar la clave: ${String(error)}`, 'error');
    }
  };

  const actionCardSx = {
    width: '100%',
    justifyContent: 'flex-start',
    textAlign: 'left',
    p: 2,
    borderRadius: '12px',
    borderColor: 'divider',
    bgcolor: 'background.default',
    color: 'text.primary',
    '&:hover': {
      bgcolor: 'action.hover',
      borderColor: 'divider',
    },
  };

  return (
    <Box sx={{ p: { xs: 0, md: 1 } }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 3 }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <Paper elevation={0} sx={configPanelSx}>
        <Box sx={configSectionHeaderSx}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Box sx={configIconBadgeSx}>
              <CloudDoneIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>
                Conexión a Supabase
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Sincronización remota de datos
              </Typography>
            </Box>
          </Box>
          <ModuleHelpButton moduleId="sincronizacion" />
        </Box>

        {checkingStatus ? (
          <Box
            sx={{
              textAlign: 'center',
              py: 5,
              px: 3,
              borderRadius: 3,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'action.hover',
            }}
          >
            <CircularProgress size={34} sx={{ mb: 2 }} />
            <Typography sx={{ fontWeight: 700 }}>Verificando conexión...</Typography>
            <Typography variant="body2" color="text.secondary">
              Consultando la configuración local de Supabase.
            </Typography>
          </Box>
        ) : isConnected ? (
          <Box
            sx={{
              textAlign: 'center',
              py: 5,
              px: 3,
              borderRadius: 3,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.default',
            }}
          >
            <Box sx={{ position: 'relative', display: 'inline-flex', mb: 2 }}>
              <SecurityIcon color="success" sx={{ fontSize: 72 }} />
              <Box
                sx={{
                  position: 'absolute',
                  right: -4,
                  top: 2,
                  width: 30,
                  height: 30,
                  borderRadius: '50%',
                  bgcolor: 'background.paper',
                  border: '1px solid',
                  borderColor: 'divider',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <CheckIcon color="success" fontSize="small" />
              </Box>
            </Box>

            <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
              Todo sincronizado
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Ferre-POS está conectado a la nube.
            </Typography>
            <Typography
              variant="caption"
              sx={{
                display: 'inline-block',
                maxWidth: '100%',
                px: 1.5,
                py: 0.75,
                borderRadius: 1,
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: 'background.paper',
                color: 'text.secondary',
                fontFamily: 'monospace',
                wordBreak: 'break-all',
                mb: 3,
              }}
            >
              {currentUrl || 'Conectado'}
            </Typography>

            <Box sx={{ mb: 3 }}>
              <Chip
                size="small"
                color={(syncStatus?.pendientes ?? 0) > 0 ? 'warning' : 'success'}
                label={(syncStatus?.pendientes ?? 0) > 0
                  ? `${syncStatus?.pendientes ?? 0} pendientes por subir`
                  : 'Sin pendientes locales'}
                sx={{ borderRadius: '8px', fontWeight: 800, mb: (syncStatus?.tablasPendientes?.length ?? 0) > 0 ? 1 : 0 }}
              />
              {(syncStatus?.tablasPendientes?.length ?? 0) > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, justifyContent: 'center' }}>
                  {syncStatus?.tablasPendientes?.slice(0, 8).map((item) => (
                    <Chip
                      key={item.tabla}
                      size="small"
                      variant="outlined"
                      label={`${item.tabla}: ${item.pendientes}`}
                      sx={{ borderRadius: '8px', fontFamily: 'monospace', fontSize: '0.7rem' }}
                    />
                  ))}
                </Box>
              )}
              {syncStatus?.ultimoError && (
                <Alert severity="warning" sx={{ mt: 2, textAlign: 'left' }}>
                  <Typography variant="caption" sx={{ display: 'block', fontWeight: 800 }}>
                    Último error de sincronización: {formatSyncDate(syncStatus.ultimoErrorAt)}
                  </Typography>
                  <Typography variant="caption" sx={{ display: 'block', wordBreak: 'break-word' }}>
                    {syncStatus.ultimoError}
                  </Typography>
                </Alert>
              )}
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
                Último intento: {formatSyncDate(syncStatus?.ultimoIntentoAt)} · Último éxito: {formatSyncDate(syncStatus?.ultimoExitoAt)}
              </Typography>
            </Box>

            <Box>
            <AsyncButton
              color="error"
              variant="outlined"
              size="small"
              startIcon={<PowerSettingsNewIcon />}
              onClick={handleDisconnect}
              loading={isBusy}
              loadingText="Desconectando..."
              sx={configActionButtonSx}
            >
              Desconectar
            </AsyncButton>
            </Box>
          </Box>
        ) : (
          <Box>
            <Alert severity="info" sx={{ mb: 2 }}>
              Ve a <strong>Settings &gt; API</strong> en tu panel de Supabase para obtener las credenciales.
            </Alert>

            <TextField
              fullWidth
              label="Project URL"
              value={inputUrl}
              onChange={(event) => setInputUrl(event.target.value)}
              disabled={isBusy}
              sx={{ mb: 2 }}
            />
            <PasswordField
              fullWidth
              label="Service Role Key"
              value={inputKey}
              onChange={(event) => setInputKey(event.target.value)}
              disabled={isBusy}
              helperText="La API key service_role (no la anónima). Se encuentra en Supabase > Settings > API > service_role key."
              sx={{ mb: 3 }}
            />

            <AsyncButton
              fullWidth
              variant="contained"
              size="large"
              onClick={handleConnect}
              loading={isBusy}
              loadingText="Conectando..."
              endIcon={<ArrowForwardIcon />}
              disableElevation
              sx={{ ...configActionButtonSx, py: 1.4 }}
            >
              Conectar servicio
            </AsyncButton>
          </Box>
        )}
      </Paper>

      <Paper elevation={0} sx={configPanelSx}>
        <Box sx={configSectionHeaderSx}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Box sx={{ ...configIconBadgeSx, color: 'warning.main' }}>
              <StorageIcon />
            </Box>
            <Box>
              <Typography sx={{ fontWeight: 700 }}>Respaldos locales</Typography>
              <Typography variant="body2" color="text.secondary">
                Gestión manual de respaldos en archivos .JSON
              </Typography>
            </Box>
          </Box>
        </Box>

        <Box sx={{ display: 'grid', gap: 2 }}>
          <AsyncButton
            variant="outlined"
            onClick={handleDownloadBackup}
            disabled={isBusyBackup}
            sx={actionCardSx}
            startIcon={<DownloadIcon color="primary" />}
            loading={backupAction === 'download'}
            loadingText="Guardando respaldo..."
          >
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                Guardar respaldo
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Exportar archivo .JSON local
              </Typography>
            </Box>
          </AsyncButton>

          <input ref={fileInputRef} hidden type="file" accept="application/json,.json" onChange={handleApplyBackup} />
          <AsyncButton
            variant="outlined"
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusyBackup}
            sx={actionCardSx}
            startIcon={<UploadIcon color="success" />}
            loading={backupAction === 'apply'}
            loadingText="Restaurando archivo..."
          >
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                Restaurar archivo
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Importar desde .JSON
              </Typography>
            </Box>
          </AsyncButton>
        </Box>
      </Paper>
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {!checkingStatus && isConnected && (
        <Paper elevation={0} sx={configPanelSx}>
          <Box sx={configSectionHeaderSx}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Box sx={configIconBadgeSx}>
                <CloudUploadSyncIcon fontSize="small" />
              </Box>
              <Box>
                <Typography sx={{ fontWeight: 700 }}>Sincronización en la nube</Typography>
                <Typography variant="body2" color="text.secondary">
                  Sube cambios o restaura datos desde Supabase
                </Typography>
              </Box>
            </Box>
          </Box>

          <Box sx={{ display: 'grid', gap: 2 }}>
            <AsyncButton
              variant="outlined"
              onClick={handleUploadToCloud}
              disabled={isBusyBackup}
              sx={actionCardSx}
              startIcon={<CloudUploadSyncIcon color="primary" />}
              loading={backupAction === 'upload'}
              loadingText="Subiendo cambios..."
            >
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Subir cambios
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Enviar pendientes locales a Supabase
                </Typography>
              </Box>
            </AsyncButton>

            <Alert
              severity="warning"
              sx={{
                border: 'none',
                bgcolor: isDark ? 'rgba(255, 193, 7, 0.12)' : 'rgba(255, 193, 7, 0.16)',
              }}
            >
              <Typography variant="caption" sx={{ display: 'block', fontWeight: 700, textTransform: 'uppercase', mb: 1 }}>
                Zona de peligro
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
                Descargar la base de datos completa de la nube sobrescribirá los datos locales.
              </Typography>
              <Box sx={{ display: 'grid', gap: 1 }}>
                <AsyncButton
                  fullWidth
                  color="warning"
                  variant="contained"
                  startIcon={<CloudDownloadIcon />}
                  onClick={handleRestoreFromCloud}
                  disabled={isBusyBackup}
                  loading={backupAction === 'restore'}
                  loadingText="Restaurando nube..."
                  disableElevation
                  sx={configActionButtonSx}
                >
                  Restaurar nube
                </AsyncButton>
                <AsyncButton
                  fullWidth
                  color="error"
                  variant="outlined"
                  startIcon={<CloudUploadSyncIcon />}
                  onClick={handleUploadFullToCloud}
                  disabled={isBusyBackup}
                  loading={backupAction === 'uploadFull'}
                  loadingText="Subiendo local..."
                  sx={configActionButtonSx}
                >
                  Subir local a nube
                </AsyncButton>
              </Box>
            </Alert>
          </Box>
        </Paper>
      )}

      <Paper elevation={0} sx={configPanelSx}>
        <Box sx={configSectionHeaderSx}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Box sx={{ ...configIconBadgeSx, color: 'info.main' }}>
              <KeyIcon />
            </Box>
            <Box>
              <Typography sx={{ fontWeight: 700 }}>Recuperación de acceso</Typography>
              <Typography variant="body2" color="text.secondary">
                Herramientas de emergencia para abrir la base cifrada fuera del sistema.
              </Typography>
            </Box>
          </Box>
        </Box>

        <Alert severity="warning" sx={{ mb: 2 }}>
          Estas acciones exponen información sensible. Úsalas solo como <strong>SUPERADMIN</strong> y guarda cualquier copia o clave fuera del alcance del mostrador.
        </Alert>

        <Box sx={{ display: 'grid', gap: 1.5 }}>
          <AsyncButton
            variant="outlined"
            onClick={() => {
              if (recoveryKey) {
                setRecoveryKey('');
              } else {
                openRecoveryDialog('showKey');
              }
            }}
            disabled={recoveryBusy}
            sx={actionCardSx}
            startIcon={recoveryKey ? <VisibilityOffIcon color="info" /> : <VisibilityIcon color="info" />}
          >
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {recoveryKey ? 'Ocultar clave de recuperación' : 'Mostrar clave de recuperación'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {recoveryKey ? 'Ocultar la llave SQLCipher de la pantalla' : 'Ver la llave SQLCipher almacenada en este equipo'}
              </Typography>
            </Box>
          </AsyncButton>

          <AsyncButton
            variant="outlined"
            onClick={() => openRecoveryDialog('exportPlain')}
            disabled={recoveryBusy}
            sx={actionCardSx}
            startIcon={<DownloadIcon color="warning" />}
          >
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                Exportar copia descifrada
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Generar una base SQLite legible para recuperación externa
              </Typography>
            </Box>
          </AsyncButton>
        </Box>

        {recoveryKey && (
          <TextField
            fullWidth
            label="Clave de recuperación SQLCipher"
            value={recoveryKey}
            slotProps={{
              input: {
                readOnly: true,
                endAdornment: (
                  <InputAdornment position="end">
                    <AsyncButton
                      variant="text"
                      onClick={handleCopyRecoveryKey}
                      sx={{ minWidth: 0, px: 1 }}
                      startIcon={<ContentCopyIcon fontSize="small" />}
                    >
                      Copiar
                    </AsyncButton>
                  </InputAdornment>
                ),
              },
            }}
            sx={{ mt: 2 }}
          />
        )}
      </Paper>
        </Box>
      </Box>
      <ConfirmActionDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmText={pendingConfirm?.confirmText ?? 'Continuar'}
        confirmColor={pendingConfirm?.confirmColor ?? 'primary'}
        loading={isBusy || isBusyBackup}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={async () => {
          if (!pendingConfirm) return;
          const action = pendingConfirm.onConfirm;
          setPendingConfirm(null);
          await action();
        }}
      />
      <Dialog open={recoveryDialogOpen} onClose={recoveryBusy ? undefined : closeRecoveryDialog} maxWidth="xs" fullWidth>
        <DialogTitle>
          {recoveryAction === 'showKey' ? 'Mostrar clave de recuperación' : 'Exportar copia descifrada'}
        </DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 2 }}>
          <Typography variant="body2" color="text.secondary">
            {recoveryAction === 'showKey'
              ? 'Confirma tu contraseña actual de SUPERADMIN para revelar la clave SQLCipher almacenada en esta computadora.'
              : 'Confirma tu contraseña actual de SUPERADMIN para exportar una copia descifrada de la base local.'}
          </Typography>
          <PasswordField
            autoFocus
            fullWidth
            label="Contraseña actual"
            value={recoveryPassword}
            onChange={(event) => setRecoveryPassword(event.target.value)}
            disabled={recoveryBusy}
          />
        </DialogContent>
        <DialogActions>
          <AsyncButton variant="text" onClick={closeRecoveryDialog} disabled={recoveryBusy}>
            Cancelar
          </AsyncButton>
          <AsyncButton
            variant="contained"
            color={recoveryAction === 'showKey' ? 'warning' : 'error'}
            onClick={handleExecuteRecovery}
            loading={recoveryBusy}
            loadingText={recoveryAction === 'showKey' ? 'Consultando...' : 'Exportando...'}
          >
            {recoveryAction === 'showKey' ? 'Mostrar clave' : 'Exportar copia'}
          </AsyncButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
