import React from "react";
import ReactDOM from "react-dom/client";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import type { PaletteMode } from "@mui/material";

import "@fontsource/hanken-grotesk/400.css";
import "@fontsource/hanken-grotesk/500.css";
import "@fontsource/hanken-grotesk/600.css";
import "@fontsource/hanken-grotesk/700.css";

import {
  ColorModeContext,
  createAppTheme,
  DEFAULT_ACCENT_COLOR,
  normalizeAccentHex,
} from "./theme";
import App from "./App";
import './App.css';

function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = React.useState<PaletteMode>(() => {
    const stored = localStorage.getItem('themeMode');
    return stored === 'dark' ? 'dark' : 'light';
  });

  const [accentColor, setAccentColorState] = React.useState<string>(() => {
    const stored = normalizeAccentHex(localStorage.getItem('accentColor'));
    return stored ?? DEFAULT_ACCENT_COLOR;
  });

  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', mode);
  }, [mode]);

  React.useEffect(() => {
    localStorage.setItem('themeMode', mode);
  }, [mode]);

  React.useEffect(() => {
    localStorage.setItem('accentColor', accentColor);
  }, [accentColor]);

  const updateMode = React.useCallback((nextMode: PaletteMode) => {
    setMode(nextMode);
  }, []);

  const updateAccentColor = React.useCallback((hex: string) => {
    const norm = normalizeAccentHex(hex);
    if (norm) {
      setAccentColorState(norm);
    }
  }, []);

  const colorMode = React.useMemo(
    () => ({
      mode,
      setMode: updateMode,
      toggleColorMode: () => {
        setMode((prevMode) => (prevMode === 'light' ? 'dark' : 'light'));
      },
      accentColor,
      setAccentColor: updateAccentColor,
    }),
    [mode, updateMode, accentColor, updateAccentColor],
  );

  const theme = React.useMemo(() => createAppTheme(mode, accentColor), [mode, accentColor]);

  return (
    <ColorModeContext.Provider value={colorMode}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppThemeProvider>
      <App />
    </AppThemeProvider>
  </React.StrictMode>,
);
