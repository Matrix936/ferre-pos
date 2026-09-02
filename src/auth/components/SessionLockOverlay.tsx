import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Alert, Box, Paper, Typography } from '@mui/material';
import { LockOutlined as LockOutlinedIcon } from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { PasswordField } from '../../shared/components/PasswordField';
import { useAuth } from '../context/AuthContext';

const VERIFY_WATCHDOG_MS = 15_000;

interface SessionLockOverlayProps {
  onUnlock: () => void;
}

export function SessionLockOverlay({ onUnlock }: SessionLockOverlayProps) {
  const { user, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const verifyingRef = useRef(false);
  verifyingRef.current = verifying;

  useEffect(() => {
    const frame = requestAnimationFrame(() => passwordRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [error]);

  useEffect(() => {
    if (!verifying) return;
    const watchdog = window.setTimeout(() => {
      setVerifying(false);
      setError('La verificación tardó demasiado. Inténtalo de nuevo.');
    }, VERIFY_WATCHDOG_MS);
    return () => window.clearTimeout(watchdog);
  }, [verifying]);

  const handleUnlock = async () => {
    if (verifyingRef.current) return;
    if (!password) {
      setError('Ingresa tu contraseña.');
      return;
    }
    setVerifying(true);
    verifyingRef.current = true;
    setError('');
    try {
      const correcta = await invoke<boolean>('verificar_password_sesion_actual', { password });
      if (correcta) {
        setPassword('');
        onUnlock();
      } else {
        setError('Contraseña incorrecta.');
      }
    } catch (err) {
      setError(`Error al verificar la contraseña: ${err}`);
    } finally {
      setVerifying(false);
      verifyingRef.current = false;
    }
  };

  return (
    <Box
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: 1500,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: 'rgba(0, 0, 0, 0.6)',
        backdropFilter: 'blur(6px)',
      }}
    >
      <Paper elevation={6} sx={{ p: 4, borderRadius: 3, width: 360, maxWidth: '90vw', textAlign: 'center' }}>
        <LockOutlinedIcon sx={{ fontSize: 48, color: 'primary.main', mb: 1 }} />
        <Typography variant="h6" sx={{ fontWeight: 800, mb: 0.5 }}>
          Sesión bloqueada por inactividad
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          {user?.nombre || user?.email}
        </Typography>
        <PasswordField
          label="Contraseña"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            setError('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void handleUnlock();
          }}
          slotProps={{
            input: {
              ref: passwordRef,
              name: 'ferre-pos-session-lock-password',
              autoComplete: 'off',
              spellCheck: false,
            },
          }}
          fullWidth
          autoFocus
        />
        {error && (
          <Alert severity="error" sx={{ mt: 2, textAlign: 'left' }}>
            {error}
          </Alert>
        )}
        <AsyncButton
          variant="contained"
          fullWidth
          sx={{ mt: 3 }}
          onClick={() => void handleUnlock()}
          loading={verifying}
          loadingText="Verificando..."
        >
          Desbloquear
        </AsyncButton>
        <Typography
          variant="body2"
          sx={{ mt: 2, cursor: 'pointer', color: 'text.secondary', textDecoration: 'underline' }}
          onClick={() => void logout()}
        >
          Cerrar sesión
        </Typography>
      </Paper>
    </Box>
  );
}