import { Alert, Snackbar } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';

export type FeedbackSeverity = 'success' | 'info' | 'warning' | 'error';

interface FeedbackSnackbarProps {
  message: string;
  severity?: FeedbackSeverity;
  onClose: () => void;
  autoHideDuration?: number;
}

export function FeedbackSnackbar({
  message,
  severity = 'success',
  onClose,
  autoHideDuration,
}: FeedbackSnackbarProps) {
  const theme = useTheme();
  const paletteColor = theme.palette[severity].main;
  const duration = autoHideDuration ?? (severity === 'error' ? 5000 : severity === 'warning' ? 4000 : 3500);
  const isDark = theme.palette.mode === 'dark';

  return (
    <Snackbar
      open={Boolean(message)}
      autoHideDuration={duration}
      onClose={onClose}
      anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
      sx={{ top: { xs: 68, sm: 72 }, right: { xs: 16, sm: 20 } }}
      slotProps={{
        clickAwayListener: {
          onClickAway: (event) => {
            (event as MouseEvent & { defaultMuiPrevented?: boolean }).defaultMuiPrevented = true;
          },
        },
      }}
    >
      <Alert
        onClose={onClose}
        severity={severity}
        sx={{
          width: '100%',
          minWidth: { xs: 'calc(100vw - 32px)', sm: 260 },
          maxWidth: { xs: 'calc(100vw - 32px)', sm: 390 },
          color: 'text.primary',
          bgcolor: isDark
            ? alpha(theme.palette.background.paper, 0.94)
            : alpha(theme.palette.background.paper, 0.98),
          border: '1px solid',
          borderColor: alpha(paletteColor, isDark ? 0.24 : 0.18),
          borderLeft: '4px solid',
          borderLeftColor: alpha(paletteColor, isDark ? 0.82 : 0.72),
          borderRadius: 2,
          boxShadow: isDark
            ? '0 16px 40px rgba(0,0,0,0.38)'
            : '0 16px 36px rgba(15,23,42,0.12)',
          backdropFilter: 'blur(12px)',
          py: 0.75,
          '& .MuiAlert-icon': {
            color: alpha(paletteColor, isDark ? 0.9 : 0.78),
            opacity: 1,
          },
          '& .MuiAlert-action': {
            color: 'text.secondary',
            alignItems: 'center',
            pt: 0,
          },
          '& .MuiAlert-message': {
            fontWeight: 600,
            lineHeight: 1.45,
            letterSpacing: 0,
          },
        }}
      >
        {message}
      </Alert>
    </Snackbar>
  );
}
