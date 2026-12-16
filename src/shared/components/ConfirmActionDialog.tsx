import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';
import { AsyncButton } from './AsyncButton';


interface ConfirmActionDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  loading?: boolean;
  confirmColor?: 'primary' | 'error' | 'warning';
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmActionDialog({
  open,
  title,
  message,
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  loading = false,
  confirmColor = 'primary',
  onCancel,
  onConfirm,
}: ConfirmActionDialogProps) {
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.stopPropagation();

    if (loading) {
      event.preventDefault();
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
      return;
    }

    event.preventDefault();
    void onConfirm();
  };

  return (
    <Dialog
      open={open}
      onClose={loading ? undefined : onCancel}
      maxWidth="xs"
      fullWidth
      onKeyDownCapture={handleKeyDown}
    >
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <DialogContentText>{message}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={loading}>
          {cancelText}
        </Button>
        <AsyncButton
          variant="contained"
          color={confirmColor}
          loading={loading}
          loadingText="Procesando..."
          onClick={onConfirm}
        >
          {confirmText}
        </AsyncButton>
      </DialogActions>
    </Dialog>
  );
}
