import { createContext } from 'react';
import { alpha, createTheme } from '@mui/material/styles';
import type { PaletteMode, ThemeOptions } from '@mui/material';

export const DEFAULT_ACCENT_COLOR = '#0097B2';
export const DEFAULT_DARK_ACCENT_COLOR = '#00D2FF';

export const SUGGESTED_ACCENT_COLORS = [
  { hex: '#0097B2', label: 'Turquesa (predeterminado)' },
  { hex: '#1D4ED8', label: 'Azul cobalto' },
  { hex: '#C2410C', label: 'Naranja ferretero' },
  { hex: '#047857', label: 'Verde esmeralda' },
  { hex: '#7C3AED', label: 'Violeta' },
  { hex: '#334155', label: 'Pizarra' },
] as const;

export function normalizeAccentHex(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(trimmed)) return trimmed;
  return null;
}

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function contrastAgainstWhite(hex: string): number {
  const norm = normalizeAccentHex(hex);
  if (!norm) return 0;
  const [r, g, b] = parseHexRgb(norm);
  const lum = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  return 1.05 / (lum + 0.05);
}

/**
 * En modo oscuro, el acento por defecto (#0097B2) usa #00D2FF (Smart Gym).
 * Para otros colores elegidos por la empresa, aclara el mismo tono si el contraste
 * contra el fondo oscuro (#10141A) es bajo.
 */
export function resolveDarkAccent(lightAccent: string): string {
  const norm = normalizeAccentHex(lightAccent) ?? DEFAULT_ACCENT_COLOR;
  if (norm === DEFAULT_ACCENT_COLOR) return DEFAULT_DARK_ACCENT_COLOR;
  const [r, g, b] = parseHexRgb(norm);
  const lum = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  if (lum >= 0.28) return norm;
  // Mezcla progresiva hacia blanco manteniendo el tono para lograr buena legibilidad sobre #10141A
  const factor = 0.42;
  const nr = Math.min(255, Math.round(r + (255 - r) * factor));
  const ng = Math.min(255, Math.round(g + (255 - g) * factor));
  const nb = Math.min(255, Math.round(b + (255 - b) * factor));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`.toUpperCase();
}

export const ColorModeContext = createContext<{
  mode: PaletteMode;
  setMode: (mode: PaletteMode) => void;
  toggleColorMode: () => void;
  accentColor: string;
  setAccentColor: (hex: string) => void;
}>({
  mode: 'light',
  setMode: () => {},
  toggleColorMode: () => {},
  accentColor: DEFAULT_ACCENT_COLOR,
  setAccentColor: () => {},
});

const sharedTypography: ThemeOptions['typography'] = {
  fontFamily: '"Hanken Grotesk", "Roboto", "Helvetica", "Arial", sans-serif',
  h1: { fontWeight: 700, fontSize: '3.25rem' },
  h2: { fontWeight: 700, fontSize: '2.25rem' },
  h3: { fontWeight: 700, fontSize: '2rem' },
  h4: { fontWeight: 700 },
  h5: { fontWeight: 700, fontSize: '1.75rem', lineHeight: 1.25 },
  h6: { fontWeight: 600, fontSize: '1.15rem' },
  subtitle1: { fontWeight: 600 },
  subtitle2: { fontWeight: 600 },
  body1: { fontWeight: 400, fontSize: '1rem' },
  body2: { fontWeight: 400, fontSize: '0.9375rem' },
  caption: { fontWeight: 500 },
  button: { fontWeight: 600, fontSize: '0.875rem' },
};

export const createAppTheme = (mode: PaletteMode, rawAccent: string = DEFAULT_ACCENT_COLOR) => {
  const safeLightAccent = normalizeAccentHex(rawAccent) ?? DEFAULT_ACCENT_COLOR;
  const isDark = mode === 'dark';
  const primaryMain = isDark ? resolveDarkAccent(safeLightAccent) : safeLightAccent;

  return createTheme({
    palette: isDark
      ? {
          mode: 'dark',
          primary: { main: primaryMain },
          secondary: { main: '#7c4dff' },
          background: {
            default: '#10141a',
            paper: '#171c24',
          },
          text: {
            primary: '#ffffff',
            secondary: 'rgba(255,255,255,0.7)',
            disabled: 'rgba(255,255,255,0.4)',
          },
          divider: 'rgba(255,255,255,0.14)',
          error: { main: '#ff5252' },
          warning: { main: '#ffab40' },
          success: { main: '#69f0ae' },
          info: { main: primaryMain },
        }
      : {
          mode: 'light',
          primary: { main: primaryMain },
          secondary: { main: '#7c4dff' },
          background: {
            default: '#f8f9fa',
            paper: '#ffffff',
          },
          text: {
            primary: '#1a1a2e',
            secondary: '#5b6472',
          },
          divider: '#eef1f3',
          error: { main: '#d32f2f', light: '#ef5350', dark: '#c62828' },
          warning: { main: '#ed6c02', light: '#ff9800', dark: '#e65100' },
          info: { main: primaryMain },
          success: { main: '#2e7d32', light: '#4caf50', dark: '#1b5e20' },
        },
    typography: sharedTypography,
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            background: isDark
              ? 'linear-gradient(45deg, #10141a 0%, #0a0e14 100%)'
              : '#f8f9fa',
            minHeight: '100vh',
            scrollbarWidth: 'thin',
            scrollbarColor: isDark ? 'rgba(255,255,255,0.28) transparent' : 'rgba(0,0,0,0.2) transparent',
          },
          '#root': { minHeight: '100vh' },
          '& *': {
            boxSizing: 'border-box',
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            borderRadius: 20,
            border: isDark ? '1px solid rgba(255,255,255,0.12)' : '1px solid #EEF1F3',
            boxShadow: isDark ? 'none' : '0 4px 18px rgba(16,24,40,0.05)',
            backgroundImage: 'none',
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
          },
          rounded: {
            borderRadius: 20,
          },
        },
      },
      MuiButton: {
        defaultProps: {
          disableElevation: true,
        },
        styleOverrides: {
          root: {
            textTransform: 'none',
            borderRadius: 30,
            fontWeight: 600,
          },
          sizeMedium: {
            padding: '10px 32px',
          },
          sizeSmall: {
            padding: '5px 16px',
          },
        },
      },
      MuiTextField: {
        defaultProps: {
          variant: 'outlined',
          size: 'small',
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 30,
            backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.6)',
            '&.MuiInputBase-multiline': {
              borderRadius: 16,
            },
            '&:hover': {
              backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.78)',
            },
            '&.Mui-focused': {
              backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.9)',
            },
            '& fieldset': {
              borderColor: isDark ? 'rgba(255,255,255,0.2)' : 'rgba(16,24,40,0.14)',
            },
            '&:hover fieldset': {
              borderColor: alpha(primaryMain, 0.55),
            },
            '&.Mui-focused fieldset': {
              borderColor: primaryMain,
            },
          },
        },
      },
      MuiSelect: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiAutocomplete: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiAppBar: {
        styleOverrides: {
          root: {
            background: isDark ? 'rgba(16,20,26,0.8)' : 'rgba(255,255,255,0.8)',
            backdropFilter: 'blur(20px)',
            borderBottom: isDark
              ? '1px solid rgba(255,255,255,0.1)'
              : '1px solid rgba(0,0,0,0.06)',
            boxShadow: 'none',
            color: isDark ? '#ffffff' : '#1a1a2e',
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            background: isDark ? 'rgba(16,20,26,0.9)' : 'rgba(255,255,255,0.9)',
            backdropFilter: 'blur(20px)',
            borderRight: isDark
              ? '1px solid rgba(255,255,255,0.1)'
              : '1px solid rgba(0,0,0,0.06)',
          },
        },
      },
      MuiAlert: {
        defaultProps: {
          variant: 'standard',
        },
        styleOverrides: {
          root: ({ theme }) => ({
            borderRadius: 16,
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
              color: isDark ? theme.palette.success.main : theme.palette.success.dark,
              backgroundColor: alpha(theme.palette.success.main, isDark ? 0.16 : 0.1),
              border: `1px solid ${alpha(theme.palette.success.main, 0.28)}`,
              '& .MuiAlert-icon': { color: theme.palette.success.main },
            },
            '&.MuiAlert-standardInfo, &.MuiAlert-filledInfo': {
              color: isDark ? theme.palette.info.main : theme.palette.info.dark,
              backgroundColor: alpha(theme.palette.info.main, isDark ? 0.16 : 0.1),
              border: `1px solid ${alpha(theme.palette.info.main, 0.28)}`,
              '& .MuiAlert-icon': { color: theme.palette.info.main },
            },
            '&.MuiAlert-standardWarning, &.MuiAlert-filledWarning': {
              color: isDark ? theme.palette.warning.main : theme.palette.warning.dark,
              backgroundColor: alpha(theme.palette.warning.main, isDark ? 0.18 : 0.12),
              border: `1px solid ${alpha(theme.palette.warning.main, 0.3)}`,
              '& .MuiAlert-icon': { color: theme.palette.warning.main },
            },
            '&.MuiAlert-standardError, &.MuiAlert-filledError': {
              color: isDark ? theme.palette.error.main : theme.palette.error.dark,
              backgroundColor: alpha(theme.palette.error.main, isDark ? 0.16 : 0.1),
              border: `1px solid ${alpha(theme.palette.error.main, 0.28)}`,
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
          root: {
            backgroundColor: 'transparent',
          },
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
          head: ({ theme }) => ({
            textTransform: 'uppercase',
            fontSize: '0.75rem',
            fontWeight: 600,
            letterSpacing: '0.08em',
            color: theme.palette.text.secondary,
            whiteSpace: 'nowrap',
            backgroundColor: 'transparent',
          }),
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: 24,
            border: isDark ? '1px solid rgba(255,255,255,0.12)' : '1px solid #EEF1F3',
            boxShadow: isDark
              ? '0 24px 64px rgba(0,0,0,0.6)'
              : '0 20px 50px rgba(16,24,40,0.14)',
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
    },
  });
};

const theme = createAppTheme('light');

export default theme;
