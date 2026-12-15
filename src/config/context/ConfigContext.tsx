import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const DEFAULT_SYSTEM_NAME = 'Ferre-POS';

interface ConfigContextType {
  systemName: string;
  setSystemName: (name: string) => void;
  logo: string | null;
  setLogo: (logo: string | null) => void;
  logoAnimationEnabled: boolean;
  setLogoAnimationEnabled: (enabled: boolean) => void;
  resetBranding: () => void;
}

const ConfigContext = createContext<ConfigContextType | undefined>(undefined);

export function ConfigProvider({ children }: { children: React.ReactNode }) {
  const [systemName, setSystemName] = useState(() => {
    return localStorage.getItem('systemName') || DEFAULT_SYSTEM_NAME;
  });
  
  const [logo, setLogo] = useState<string | null>(() => {
    return localStorage.getItem('systemLogo') || null;
  });

  const [logoAnimationEnabled, setLogoAnimationEnabled] = useState(() => {
    return localStorage.getItem('logoAnimationEnabled') !== 'false';
  });

  useEffect(() => {
    const trimmed = systemName.trim();
    if (trimmed && trimmed !== DEFAULT_SYSTEM_NAME) {
      localStorage.setItem('systemName', trimmed);
    } else {
      localStorage.removeItem('systemName');
    }
  }, [systemName]);

  useEffect(() => {
    if (logo) {
      localStorage.setItem('systemLogo', logo);
    } else {
      localStorage.removeItem('systemLogo');
    }
  }, [logo]);

  useEffect(() => {
    localStorage.setItem('logoAnimationEnabled', String(logoAnimationEnabled));
  }, [logoAnimationEnabled]);

  const resetBranding = useCallback(() => {
    localStorage.removeItem('systemName');
    localStorage.removeItem('systemLogo');
    setSystemName(DEFAULT_SYSTEM_NAME);
    setLogo(null);
  }, []);

  const value = useMemo(
    () => ({
      systemName,
      setSystemName,
      logo,
      setLogo,
      logoAnimationEnabled,
      setLogoAnimationEnabled,
      resetBranding,
    }),
    [logo, logoAnimationEnabled, resetBranding, systemName],
  );

  return (
    <ConfigContext.Provider value={value}>
      {children}
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  const context = useContext(ConfigContext);
  if (context === undefined) {
    throw new Error('useConfig must be used within a ConfigProvider');
  }
  return context;
}
