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
          // Especificidad mayor que la del tema: el tema colorea el texto de cada severidad y aquí va en text.primary.
          '&&&': {
            width: '100%',
            minWidth: { xs: 'calc(100vw - 32px)', sm: 260 },
            maxWidth: { xs: 'calc(100vw - 32px)', sm: 390 },
            color: 'text.primary',
            bgcolor: 'background.paper',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: '16px',
            boxShadow: isDark ? '0 8px 24px rgba(0,0,0,0.4)' : '0 8px 24px rgba(16,24,40,0.1)',
            py: 0.75,
            '& .MuiAlert-icon': {
              width: 30,
              height: 30,
              flexShrink: 0,
              p: 0,
              mr: 1.25,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '50%',
              fontSize: 18,
              bgcolor: alpha(paletteColor, 0.12),
              color: paletteColor,
              opacity: 1,
            },
            '& .MuiAlert-action': {
              color: 'text.secondary',
              alignItems: 'center',
              pt: 0,
            },
            '& .MuiAlert-message': {
              fontWeight: 500,
              lineHeight: 1.45,
              letterSpacing: 0,
            },
          },
        }}
      >
        {message}
      </Alert>
    </Snackbar>
  );
}
