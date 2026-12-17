import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Typography,
  Stepper,
  Step,
  StepLabel,
} from '@mui/material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { OtpInput } from '../../shared/components/OtpInput';
import { PasswordField } from '../../shared/components/PasswordField';
import {
  getPasswordPolicyHint,
  usePasswordPolicy,
  validatePasswordPolicy,
} from '../../shared/utils/passwordPolicy';

interface RecuperarPasswordDialogProps {
  open: boolean;
  onClose: () => void;
}

const steps = ['Ingresar email', 'Verificar código', 'Nueva contraseña'];

export function RecuperarPasswordDialog({ open, onClose }: RecuperarPasswordDialogProps) {
  const [step, setStep] = useState(0);
  const [email, setEmail] = useState('');
  const [codigo, setCodigo] = useState('');
  const [nuevaPassword, setNuevaPassword] = useState('');
  const [confirmarPassword, setConfirmarPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');

  const reset = () => {
    setStep(0);
    setEmail('');
    setCodigo('');
    setNuevaPassword('');
    setConfirmarPassword('');
    setError('');
    setToken('');
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleEnviarCodigo = async () => {
    if (!email.trim()) return;
    setLoading(true);
    setError('');
    try {
      await invoke('solicitar_recuperacion', { email: email.trim().toLowerCase() });
      setStep(1);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleVerificarCodigo = async () => {
    if (codigo.length !== 6) return;
    setLoading(true);
    setError('');
    try {
      const result = await invoke<string>('validar_codigo_recuperacion', {
        email: email.trim().toLowerCase(),
        codigo: codigo.trim(),
      });
      setToken(result);
      setStep(2);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const passwordPolicy = usePasswordPolicy(open);
  const passwordError = nuevaPassword.length > 0 ? validatePasswordPolicy('USUARIO', nuevaPassword, passwordPolicy) : null;
  const confirmarMismatch = confirmarPassword.length > 0 && nuevaPassword !== confirmarPassword;
  const cambiarPasswordDisabled =
    !nuevaPassword.trim() ||
    Boolean(validatePasswordPolicy('USUARIO', nuevaPassword, passwordPolicy)) ||
    nuevaPassword !== confirmarPassword;

  const handleCambiarPassword = async () => {
    const policyError = validatePasswordPolicy('USUARIO', nuevaPassword, passwordPolicy);
    if (policyError) {
      setError(policyError);
      return;
    }
    if (nuevaPassword !== confirmarPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await invoke('cambiar_password_con_token', { token, nuevaPassword });
      handleClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      if (step === 0) handleEnviarCodigo();
      else if (step === 1) handleVerificarCodigo();
      else if (step === 2) handleCambiarPassword();
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="xs" fullWidth onKeyDown={handleKeyDown}>
      <DialogTitle sx={{ fontWeight: 700 }}>Recuperar contraseña</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
        <Stepper activeStep={step} alternativeLabel sx={{ mb: 1 }}>
          {steps.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {error && (
          <Typography variant="body2" color="error" sx={{ fontWeight: 600 }}>
            {error}
          </Typography>
        )}

        {step === 0 && (
          <>
            <Typography variant="body2" color="text.secondary">
              Ingresa tu email registrado para recibir un código de recuperación.
            </Typography>
            <TextField
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value.trim())}
              autoFocus
              fullWidth
            />
          </>
        )}

        {step === 1 && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
              Se envió un código de 6 dígitos a <strong>{email}</strong>.
            </Typography>
            <OtpInput value={codigo} onChange={setCodigo} autoFocus />
          </>
        )}

        {step === 2 && (
          <>
            <Typography variant="body2" color="text.secondary">
              Crea una nueva contraseña para tu cuenta.
            </Typography>
            <PasswordField
              label="Nueva contraseña"
              value={nuevaPassword}
              onChange={(e) => setNuevaPassword(e.target.value)}
              error={Boolean(passwordError)}
              helperText={passwordError ?? getPasswordPolicyHint(null, passwordPolicy)}
              autoFocus
              fullWidth
            />
            <PasswordField
              label="Confirmar contraseña"
              value={confirmarPassword}
              onChange={(e) => setConfirmarPassword(e.target.value)}
              error={confirmarMismatch}
              helperText={confirmarMismatch ? 'Las contraseñas no coinciden.' : undefined}
              fullWidth
            />
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose}>Cancelar</Button>
        {step === 0 && (
          <AsyncButton variant="contained" onClick={handleEnviarCodigo} disabled={!email.trim()} loading={loading} loadingText="Enviando...">
            Enviar código
          </AsyncButton>
        )}
        {step === 1 && (
          <AsyncButton variant="contained" onClick={handleVerificarCodigo} disabled={codigo.length !== 6} loading={loading} loadingText="Verificando...">
            Verificar
          </AsyncButton>
        )}
        {step === 2 && (
          <AsyncButton
            variant="contained"
            onClick={handleCambiarPassword}
            disabled={cambiarPasswordDisabled}
            loading={loading}
            loadingText="Cambiando..."
          >
            Cambiar contraseña
          </AsyncButton>
        )}
      </DialogActions>
    </Dialog>
  );
}
