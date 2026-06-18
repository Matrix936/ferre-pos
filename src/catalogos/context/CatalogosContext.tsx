import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useAuth } from '../../auth/context/AuthContext';
import { Categoria, Marca, Proveedor, UnidadMedida } from '../../inventario/types';
import { Sucursal } from '../../sucursales/types';
import { Usuario } from '../../usuarios/types';

interface CatalogosContextType {
  sucursales: Sucursal[];
  proveedores: Proveedor[];
  marcas: Marca[];
  categorias: Categoria[];
  unidades: UnidadMedida[];
  usuarios: Usuario[];
  isLoading: boolean;
  error: string | null;
  refreshCatalogos: () => Promise<void>;
}

const CatalogosContext = createContext<CatalogosContextType | undefined>(undefined);

export const CatalogosProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, user } = useAuth();
  const [sucursales, setSucursales] = useState<Sucursal[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [marcas, setMarcas] = useState<Marca[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [unidades, setUnidades] = useState<UnidadMedida[]>([]);
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const isAdministrativeRole = ['SUPERADMIN', 'ADMIN'].includes(
    String(user?.role ?? '').trim().toUpperCase(),
  );

  const refreshCatalogos = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const isCurrentRequest = () => requestIdRef.current === requestId;

    if (!isAuthenticated) {
      if (isCurrentRequest()) {
        setSucursales([]);
        setProveedores([]);
        setMarcas([]);
        setCategorias([]);
        setUnidades([]);
        setUsuarios([]);
        setError(null);
        setIsLoading(false);
      }
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const sucursalesData = await invoke<Sucursal[]>('get_sucursales');
      if (!isCurrentRequest()) return;
      setSucursales(sucursalesData);

      if (!isAdministrativeRole) {
        setProveedores([]);
        setMarcas([]);
        setCategorias([]);
        setUnidades([]);
        setUsuarios([]);
        return;
      }

      const [proveedoresData, marcasData, categoriasData, unidadesData, usuariosData] =
        await Promise.all([
          invoke<Proveedor[]>('get_proveedores'),
          invoke<Marca[]>('get_marcas'),
          invoke<Categoria[]>('get_categorias'),
          invoke<UnidadMedida[]>('get_unidades'),
          invoke<Usuario[]>('get_usuarios'),
        ]);
      if (!isCurrentRequest()) return;
      setProveedores(proveedoresData);
      setMarcas(marcasData);
      setCategorias(categoriasData);
      setUnidades(unidadesData);
      setUsuarios(usuariosData);
    } catch (err) {
      if (!isCurrentRequest()) return;
      const message = String(err);
      setError(message);
      console.error('Error al cargar catálogos:', err);
    } finally {
      if (isCurrentRequest()) {
        setIsLoading(false);
      }
    }
  }, [isAdministrativeRole, isAuthenticated]);

  useEffect(() => {
    void refreshCatalogos();
    return () => {
      requestIdRef.current += 1;
    };
  }, [refreshCatalogos]);

  const value = useMemo(
    () => ({
      sucursales,
      proveedores,
      marcas,
      categorias,
      unidades,
      usuarios,
      isLoading,
      error,
      refreshCatalogos,
    }),
    [
      categorias,
      error,
      isLoading,
      marcas,
      proveedores,
      refreshCatalogos,
      sucursales,
      unidades,
      usuarios,
    ],
  );

  return (
    <CatalogosContext.Provider value={value}>
      {children}
    </CatalogosContext.Provider>
  );
};

export const useCatalogos = () => {
  const context = useContext(CatalogosContext);
  if (!context) throw new Error('useCatalogos debe usarse dentro de un CatalogosProvider');
  return context;
};
