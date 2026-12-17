import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  InputAdornment,
  Paper,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  CheckCircleOutlined as CheckCircleOutlinedIcon,
  Save as SaveIcon,
  WarningAmberOutlined as WarningAmberOutlinedIcon,
} from '@mui/icons-material';
import { User } from '../../auth/types';
import { useAuth } from '../../auth/context/AuthContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { OtpInput } from '../../shared/components/OtpInput';
import { PasswordField } from '../../shared/components/PasswordField';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import {
  getPasswordPolicyHint,
  usePasswordPolicy,
  validatePasswordPolicy,
} from '../../shared/utils/passwordPolicy';


function splitNombreCompleto(nombreCompleto: string) {
  const parts = nombreCompleto.trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return { nombres: '', apellidoPaterno: '', apellidoMaterno: '' };
  }

  if (parts.length === 1) {
    return { nombres: parts[0], apellidoPaterno: '', apellidoMaterno: '' };
  }

  if (parts.length === 2) {
    return { nombres: parts[0], apellidoPaterno: parts[1], apellidoMaterno: '' };
  }

  return {
    nombres: parts.slice(0, -2).join(' '),
    apellidoPaterno: parts[parts.length - 2],
    apellidoMaterno: parts[parts.length - 1],
  };
}

export function MiPerfilView() {
  const { user, updateUser } = useAuth();
  const { showFeedback } = useFeedback();
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [email, setEmail] = useState('');
  const [passwordActual, setPasswordActual] = useState('');
  const [nuevaPassword, setNuevaPassword] = useState('');
  const [confirmarPassword, setConfirmarPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [openVerificarEmail, setOpenVerificarEmail] = useState(false);
  const [codigoVerificacion, setCodigoVerificacion] = useState('');
  const [enviandoCodigo, setEnviandoCodigo] = useState(false);
  const [verificandoEmail, setVerificandoEmail] = useState(false);

  useEffect(() => {
    if (!user) return;

    const nombreSeparado = splitNombreCompleto(user.nombre);
    setNombres(nombreSeparado.nombres);
    setApellidoPaterno(nombreSeparado.apellidoPaterno);
    setApellidoMaterno(nombreSeparado.apellidoMaterno);
    setEmail(user.email);
  }, [user]);

  const emailActualNormalizado = user?.email.trim().toLowerCase() ?? '';
  const emailCapturadoNormalizado = email.trim().toLowerCase();
  const emailPendienteDeGuardar = Boolean(user) && emailCapturadoNormalizado !== emailActualNormalizado;
  const passwordPolicy = usePasswordPolicy();
  const nuevaPasswordError =
    nuevaPassword.length > 0 ? validatePasswordPolicy(user?.role, nuevaPassword, passwordPolicy) : null;
  const confirmarPasswordMismatch =
    confirmarPassword.length > 0 && nuevaPassword !== confirmarPassword;
  const passwordInvalida =
    Boolean(nuevaPasswordError) || (nuevaPassword.length > 0 && nuevaPassword !== confirmarPassword);

  const requestSave = () => {
    if (nuevaPasswordError) {
      showFeedback(nuevaPasswordError, 'warning');
      return;
    }

    if (nuevaPassword && nuevaPassword !== confirmarPassword) {
      showFeedback('La nueva contraseña y su confirmación no coinciden.', 'warning');
      return;
    }

    if (!nombres.trim() || !apellidoPaterno.trim() || !email.trim()) {
      showFeedback('Completa nombres, apellido paterno y correo electrónico.', 'warning');
      return;
    }

    setPasswordActual('');
    setPasswordDialogOpen(true);
  };

  const closePasswordDialog = () => {
    if (saving) return;
    setPasswordDialogOpen(false);
    setPasswordActual('');
  };

  const handleSave = async () => {
    if (!passwordActual.trim()) {
      showFeedback('Confirma tu contraseña actual para guardar los cambios.', 'warning');
      return;
    }

    setSaving(true);
    try {
      const usuario = await invoke<User>('update_mi_perfil', {
        perfil: {
          nombres: nombres.trim(),
          apellidoPaterno: apellidoPaterno.trim(),
          apellidoMaterno: apellidoMaterno.trim(),
          email: email.trim(),
          passwordActual: passwordActual.trim(),
          nuevaPassword: nuevaPassword || null,
        },
      });

      updateUser(usuario);
      setPasswordActual('');
      setNuevaPassword('');
      setConfirmarPassword('');
      setPasswordDialogOpen(false);
      showFeedback('Perfil actualizado correctamente.', 'success');
    } catch (err) {
      showFeedback(String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEnviarCodigo = async () => {
    if (!email.trim()) return;
    if (emailPendienteDeGuardar) {
      showFeedback('Primero guarda el nuevo correo para poder verificarlo.', 'info');
      return;
    }
    setEnviandoCodigo(true);
    try {
      await invoke('enviar_codigo_verificacion', { email: email.trim() });
      showFeedback('Código enviado. Revisa tu correo.', 'success');
      setOpenVerificarEmail(true);
    } catch (error) {
      showFeedback(`Error al enviar código: ${error}`, 'error');
    } finally {
      setEnviandoCodigo(false);
    }
  };

  const handleVerificarCodigo = async () => {
    if (!codigoVerificacion.trim()) return;
    if (emailPendienteDeGuardar) {
      showFeedback('Primero guarda el nuevo correo para poder verificarlo.', 'info');
      return;
    }
    setVerificandoEmail(true);
    try {
      await invoke('verificar_codigo', { email: email.trim(), codigo: codigoVerificacion.trim() });
      setOpenVerificarEmail(false);
      setCodigoVerificacion('');
      updateUser({ ...user!, emailVerificado: true });
      showFeedback('Correo verificado exitosamente.', 'success');
    } catch (error) {
      showFeedback(`Código inválido: ${error}`, 'error');
    } finally {
      setVerificandoEmail(false);
    }
  };

  useDialogHotkeys({
    open: passwordDialogOpen,
    disabled: saving || !passwordActual.trim(),
    cancelDisabled: saving,
    onConfirm: handleSave,
    onCancel: closePasswordDialog,
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700, color: 'text.primary' }}>
          Mi perfil
        </Typography>
        <ModuleHelpButton moduleId="perfil" />
      </Box>

      <Paper elevation={0} sx={{ p: 4, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
        <Typography variant="h6" sx={{ fontWeight: 600, mb: 1 }}>
          Información personal
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Edita tus datos con calma. Al guardar te pediremos tu contraseña actual para confirmar la operación.
        </Typography>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 3 }}>
          <TextField
            label="Nombres"
            value={nombres}
            onChange={(event) => setNombres(event.target.value)}
            required
            fullWidth
          />
          <TextField
            label="Apellido paterno"
            value={apellidoPaterno}
            onChange={(event) => setApellidoPaterno(event.target.value)}
            required
            fullWidth
          />
          <TextField
            label="Apellido materno"
            value={apellidoMaterno}
            onChange={(event) => setApellidoMaterno(event.target.value)}
            fullWidth
          />
          <TextField
            label="Correo electrónico"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            fullWidth
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                      <Tooltip
                        title={user?.emailVerificado ? 'Correo verificado' : 'Correo pendiente de verificación'}
                        arrow
                      >
                        <Box
                          sx={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: 30,
                            height: 30,
                            borderRadius: '50%',
                            color: user?.emailVerificado ? 'success.main' : 'warning.main',
                            bgcolor: user?.emailVerificado ? 'success.50' : 'warning.50',
                            border: '1px solid',
                            borderColor: user?.emailVerificado ? 'success.light' : 'warning.light',
                            cursor: 'help',
                          }}
                        >
                          {user?.emailVerificado ? (
                            <CheckCircleOutlinedIcon sx={{ fontSize: 18 }} />
                          ) : (
                            <WarningAmberOutlinedIcon sx={{ fontSize: 18 }} />
                          )}
                        </Box>
                      </Tooltip>
                      {!user?.emailVerificado && (
                        <AsyncButton
                          size="small"
                          variant="text"
                          onClick={handleEnviarCodigo}
                          loading={enviandoCodigo}
                          loadingText="Enviando..."
                          disabled={!email.trim() || emailPendienteDeGuardar}
                          sx={{ minWidth: 0, px: 0.75 }}
                        >
                          Verificar
                        </AsyncButton>
                      )}
                    </Box>
                  </InputAdornment>
                ),
              },
            }}
            helperText={emailPendienteDeGuardar ? 'Guarda el nuevo correo para poder enviar el código de verificación.' : ' '}
          />
          </Box>

        <Divider sx={{ my: 4 }} />

        <Typography variant="h6" sx={{ fontWeight: 600, mb: 3 }}>
          Seguridad
        </Typography>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 3 }}>
          <PasswordField
            label="Nueva contraseña"
            value={nuevaPassword}
            onChange={(event) => setNuevaPassword(event.target.value)}
            error={Boolean(nuevaPasswordError)}
            helperText={nuevaPasswordError ?? getPasswordPolicyHint(user?.role, passwordPolicy)}
            fullWidth
          />
          <PasswordField
            label="Confirmar nueva contraseña"
            value={confirmarPassword}
            onChange={(event) => setConfirmarPassword(event.target.value)}
            error={confirmarPasswordMismatch}
            helperText={confirmarPasswordMismatch ? 'Las contraseñas no coinciden.' : ' '}
            fullWidth
          />
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 4 }}>
          <Button
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={requestSave}
            disabled={!nombres.trim() || !apellidoPaterno.trim() || !email.trim() || passwordInvalida || saving}
            disableElevation
            sx={{ px: 4 }}
          >
            {saving ? 'Guardando...' : 'Guardar cambios'}
          </Button>
        </Box>
      </Paper>

      <Dialog open={passwordDialogOpen} onClose={closePasswordDialog} fullWidth maxWidth="xs">
        <DialogTitle>Confirmar cambios</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Ingresa tu contraseña actual para guardar los cambios de tu perfil.
          </Typography>
          <PasswordField
            autoFocus
            label="Contraseña actual"
            value={passwordActual}
            onChange={(event) => setPasswordActual(event.target.value)}
            required
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={closePasswordDialog} disabled={saving}>
            Cancelar
          </Button>
          <AsyncButton
            variant="contained"
            loading={saving}
            loadingText="Guardando..."
            disabled={!passwordActual.trim()}
            onClick={handleSave}
            disableElevation
          >
            Guardar cambios
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog
        open={openVerificarEmail}
        onClose={() => {
          if (verificandoEmail) return;
          setOpenVerificarEmail(false);
          setCodigoVerificacion('');
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 600 }}>Verificar correo</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
            Se envió un código de 6 dígitos a <strong>{email}</strong>. Ingrésalo aquí:
          </Typography>
          <OtpInput value={codigoVerificacion} onChange={setCodigoVerificacion} autoFocus disabled={verificandoEmail} />
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setOpenVerificarEmail(false);
              setCodigoVerificacion('');
            }}
            disabled={verificandoEmail}
          >
            Cancelar
          </Button>
          <AsyncButton
            variant="contained"
            onClick={handleVerificarCodigo}
            disabled={codigoVerificacion.length !== 6}
            loading={verificandoEmail}
            loadingText="Verificando..."
          >
            Verificar
          </AsyncButton>
        </DialogActions>
      </Dialog>

    </Box>
  );
}
