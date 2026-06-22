import { Button, DialogActions } from '@mui/material';
import { AsyncButton } from './AsyncButton';

interface ConfirmCancelActionsProps {
  onCancel: () => void;
  onConfirm: () => void;
  loading?: boolean;
  confirmText?: string;
  cancelText?: string;
  confirmColor?: 'primary' | 'secondary' | 'error' | 'success' | 'warning' | 'info';
  disabled?: boolean;
}

export function ConfirmCancelActions({
  onCancel,
  onConfirm,
  loading,
  confirmText = 'Guardar',
  cancelText = 'Cancelar',
  confirmColor = 'primary',
  disabled,
}: ConfirmCancelActionsProps) {
  return (
    <DialogActions sx={{ p: 2 }}>
      <Button onClick={onCancel} disabled={loading || disabled} color="inherit">
        {cancelText}
      </Button>
      <AsyncButton
        onClick={onConfirm}
        loading={loading}
        variant="contained"
        color={confirmColor}
      >
        {confirmText}
      </AsyncButton>
    </DialogActions>
  );
}
