import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';

interface AppErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    error: null,
  };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Error renderizando módulo:', error, errorInfo);
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 360, p: 3 }}>
        <Paper
          elevation={0}
          sx={{
            width: 'min(640px, 100%)',
            p: 3,
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 2,
            bgcolor: 'background.paper',
          }}
        >
          <Stack spacing={2}>
            <Alert severity="error" variant="outlined">
              No se pudo renderizar este módulo. El sistema sigue activo; puedes intentar recargar la vista.
            </Alert>
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Error de interfaz
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {this.state.error.message || 'Error inesperado en la pantalla actual.'}
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
              <Button variant="outlined" onClick={() => this.setState({ error: null })}>
                Reintentar
              </Button>
              <Button variant="contained" onClick={() => window.location.reload()}>
                Recargar
              </Button>
            </Box>
          </Stack>
        </Paper>
      </Box>
    );
  }
}
