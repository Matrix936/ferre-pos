import { createContext } from 'react';
import { alpha, createTheme } from '@mui/material/styles';
import type { PaletteMode } from '@mui/material';

export const ColorModeContext = createContext<{
  mode: PaletteMode;
  setMode: (mode: PaletteMode) => void;
  toggleColorMode: () => void;
}>({
  mode: 'light',
  setMode: () => {},
  toggleColorMode: () => {},
});

export const createAppTheme = (mode: PaletteMode) => createTheme({
  palette: {
    mode,
    primary: {
      main: '#1a73e8',
    },
    secondary: {
      main: '#ea4335',
    },
    error: {
      main: '#d32f2f',
      light: '#ef5350',
      dark: '#c62828',
    },
    warning: {
      main: '#ed6c02',
      light: '#ff9800',
      dark: '#e65100',
    },
    info: {
      main: '#0288d1',
      light: '#03a9f4',
      dark: '#01579b',
    },
    success: {
      main: '#2e7d32',
      light: '#4caf50',
      dark: '#1b5e20',
    },
    background: {
      default: mode === 'light' ? '#f8f9fa' : '#121212',
      paper: mode === 'light' ? '#ffffff' : '#1e1e1e',
    },
  },
  typography: {
    fontFamily: [
      'Roboto',
      '"Helvetica Neue"',
      'Arial',
      'sans-serif',
    ].join(','),
    h3: { fontWeight: 800 },
    h4: { fontWeight: 900 },
    h5: { fontWeight: 700, fontSize: '1.5rem' },
    h6: { fontWeight: 600, fontSize: '1.25rem' },
    subtitle1: { fontWeight: 700 },
    subtitle2: { fontWeight: 600 },
    caption: { fontWeight: 500 },
    h1: { fontWeight: 900, fontSize: '3.75rem' },
    h2: { fontWeight: 800, fontSize: '2.5rem' },
    body1: { fontWeight: 400, fontSize: '1rem' },
    body2: { fontWeight: 400, fontSize: '0.875rem' },
    button: { fontWeight: 500, fontSize: '0.875rem' },
  },
  components: {
    MuiButton: {
      defaultProps: {
        disableElevation: true,
      },
      styleOverrides: {
        root: {
          textTransform: 'none',
          borderRadius: '8px',
          fontWeight: 500,
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          borderRadius: '12px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.12), 0 1px 2px rgba(0,0,0,0.24)',
        },
      },
    },
    MuiTextField: {
      defaultProps: {
        variant: 'outlined',
        size: 'small',
      },
    },
    MuiAutocomplete: {
      defaultProps: {
        size: 'small',
      },
    },
    MuiAlert: {
      defaultProps: {
        variant: 'standard',
      },
      styleOverrides: {
        root: ({ theme }) => ({
          borderRadius: 12,
          alignItems: 'center',
          fontWeight: 600,
          boxShadow: 'none',
          '& .MuiAlert-icon': {
            opacity: 1,
          },
          '& .MuiAlert-message': {
            lineHeight: 1.45,
          },
          '&.MuiAlert-standardSuccess, &.MuiAlert-filledSuccess': {
            color: theme.palette.success.dark,
            backgroundColor: alpha(theme.palette.success.main, theme.palette.mode === 'dark' ? 0.18 : 0.1),
            border: `1px solid ${alpha(theme.palette.success.main, 0.26)}`,
            '& .MuiAlert-icon': { color: theme.palette.success.main },
          },
          '&.MuiAlert-standardInfo, &.MuiAlert-filledInfo': {
            color: theme.palette.info.dark,
            backgroundColor: alpha(theme.palette.info.main, theme.palette.mode === 'dark' ? 0.18 : 0.1),
            border: `1px solid ${alpha(theme.palette.info.main, 0.26)}`,
            '& .MuiAlert-icon': { color: theme.palette.info.main },
          },
          '&.MuiAlert-standardWarning, &.MuiAlert-filledWarning': {
            color: theme.palette.warning.dark,
            backgroundColor: alpha(theme.palette.warning.main, theme.palette.mode === 'dark' ? 0.2 : 0.12),
            border: `1px solid ${alpha(theme.palette.warning.main, 0.3)}`,
            '& .MuiAlert-icon': { color: theme.palette.warning.main },
          },
          '&.MuiAlert-standardError, &.MuiAlert-filledError': {
            color: theme.palette.error.dark,
            backgroundColor: alpha(theme.palette.error.main, theme.palette.mode === 'dark' ? 0.18 : 0.1),
            border: `1px solid ${alpha(theme.palette.error.main, 0.26)}`,
            '& .MuiAlert-icon': { color: theme.palette.error.main },
          },
        }),
      },
    },
    MuiTableContainer: {
      styleOverrides: {
        root: {
          width: '100%',
        },
      },
    },
    MuiTable: {
      defaultProps: {
        size: 'small',
      },
      styleOverrides: {
        root: {
          '& th, & td': {
            textAlign: 'center',
            verticalAlign: 'middle',
          },
        },
      },
    },
    MuiTableHead: {
      styleOverrides: {
        root: ({ theme }) => ({
          backgroundColor: theme.palette.background.default,
        }),
      },
    },
    MuiTableCell: {
      defaultProps: {
        align: 'center',
      },
      styleOverrides: {
        root: {
          verticalAlign: 'middle',
          textAlign: 'center',
          '& > .MuiBox-root, & > .MuiStack-root': {
            marginLeft: 'auto',
            marginRight: 'auto',
          },
          '& .MuiChip-root': {
            justifyContent: 'center',
          },
        },
        head: {
          fontWeight: 700,
          whiteSpace: 'nowrap',
        },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          borderRadius: 16,
        },
      },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: {
          fontWeight: 700,
          fontSize: '1.25rem',
        },
      },
    },
    MuiDialogContent: {
      styleOverrides: {
        root: {
          display: 'flex',
          flexDirection: 'column',
          paddingTop: '20px !important',
        },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: {
          padding: 16,
        },
      },
    },
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          scrollbarWidth: 'thin',
          scrollbarColor: 'rgba(0,0,0,0.2) transparent',
        },
        '& *': {
          boxSizing: 'border-box',
        },
      },
    },
  },
});

const theme = createAppTheme('light');

export default theme;
