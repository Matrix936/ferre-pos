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
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { Save as SaveIcon } from '@mui/icons-material';
import { User } from '../../auth/types';
import { useAuth } from '../../auth/context/AuthContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { dialogActionsSx, dialogContentSx } from '../../shared/ui/patterns';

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

  useEffect(() => {
    if (!user) return;

    const nombreSeparado = splitNombreCompleto(user.nombre);
    setNombres(nombreSeparado.nombres);
    setApellidoPaterno(nombreSeparado.apellidoPaterno);
    setApellidoMaterno(nombreSeparado.apellidoMaterno);
    setEmail(user.email);
  }, [user]);

  const requestSave = () => {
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

  useDialogHotkeys({
    open: passwordDialogOpen,
    disabled: saving || !passwordActual.trim(),
    cancelDisabled: saving,
    onConfirm: handleSave,
    onCancel: closePasswordDialog,
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 3, color: 'text.primary' }}>
        Mi perfil
      </Typography>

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
          />
        </Box>

        <Divider sx={{ my: 4 }} />

        <Typography variant="h6" sx={{ fontWeight: 600, mb: 3 }}>
          Seguridad
        </Typography>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 3 }}>
          <TextField
            label="Nueva contraseña"
            type="password"
            value={nuevaPassword}
            onChange={(event) => setNuevaPassword(event.target.value)}
            fullWidth
          />
          <TextField
            label="Confirmar nueva contraseña"
            type="password"
            value={confirmarPassword}
            onChange={(event) => setConfirmarPassword(event.target.value)}
            fullWidth
          />
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 4 }}>
          <Button
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={requestSave}
            disabled={!nombres || !apellidoPaterno || !email || saving}
            disableElevation
            sx={{ px: 4 }}
          >
            {saving ? 'Guardando...' : 'Guardar cambios'}
          </Button>
        </Box>
      </Paper>

      <Dialog open={passwordDialogOpen} onClose={closePasswordDialog} fullWidth maxWidth="xs">
        <DialogTitle>Confirmar cambios</DialogTitle>
        <DialogContent sx={dialogContentSx}>
          <Typography variant="body2" color="text.secondary">
            Ingresa tu contraseña actual para guardar los cambios de tu perfil.
          </Typography>
          <TextField
            autoFocus
            label="Contraseña actual"
            type="password"
            value={passwordActual}
            onChange={(event) => setPasswordActual(event.target.value)}
            required
            fullWidth
          />
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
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
    </Box>
  );
}
