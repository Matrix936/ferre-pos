import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../auth/context/AuthContext';
import type { Cliente } from '../../inventario/types';
import type { VentaRow } from '../components/NuevaVenta';

export const AUTH_LOGOUT_EVENT = 'ferre-pos:auth-logout';

interface VentaActivaContextType {
  carrito: VentaRow[];
  setCarrito: React.Dispatch<React.SetStateAction<VentaRow[]>>;
  metodoPago: string;
  setMetodoPago: React.Dispatch<React.SetStateAction<string>>;
  clienteId: string;
  setClienteId: React.Dispatch<React.SetStateAction<string>>;
  clienteSeleccionado: Cliente | null;
  setClienteSeleccionado: React.Dispatch<React.SetStateAction<Cliente | null>>;
  clienteRapidoNombre: string;
  setClienteRapidoNombre: React.Dispatch<React.SetStateAction<string>>;
  clienteRapidoTelefono: string;
  setClienteRapidoTelefono: React.Dispatch<React.SetStateAction<string>>;
  clienteRapidoDomicilio: string;
  setClienteRapidoDomicilio: React.Dispatch<React.SetStateAction<string>>;
  clienteRapidoNombres: string;
  setClienteRapidoNombres: React.Dispatch<React.SetStateAction<string>>;
  clienteRapidoApellidoPaterno: string;
  setClienteRapidoApellidoPaterno: React.Dispatch<React.SetStateAction<string>>;
  clienteRapidoApellidoMaterno: string;
  setClienteRapidoApellidoMaterno: React.Dispatch<React.SetStateAction<string>>;
  clienteRapidoActivo: boolean;
  setClienteRapidoActivo: React.Dispatch<React.SetStateAction<boolean>>;
  efectivoRecibido: string;
  setEfectivoRecibido: React.Dispatch<React.SetStateAction<string>>;
  vueltoExacto: boolean;
  setVueltoExacto: React.Dispatch<React.SetStateAction<boolean>>;
  cotizacionACobrarId: string | null;
  setCotizacionACobrarId: React.Dispatch<React.SetStateAction<string | null>>;
  clearVentaActiva: () => void;
  consumirAvisoRecuperacion: () => boolean;
}

const VentaActivaContext = createContext<VentaActivaContextType | undefined>(undefined);

/**
 * Mantiene la venta en curso viva mientras el usuario navega entre módulos dentro de la misma
 * sesión (OT-038). No persiste en localStorage y se limpia al cobrar, al confirmar F8, al cerrar
 * sesión o al cambiar de usuario/sucursal.
 */
export const VentaActivaProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();

  const [carrito, setCarrito] = useState<VentaRow[]>([]);
  const [metodoPago, setMetodoPago] = useState('EFECTIVO');
  const [clienteId, setClienteId] = useState('');
  const [clienteSeleccionado, setClienteSeleccionado] = useState<Cliente | null>(null);
  const [clienteRapidoNombre, setClienteRapidoNombre] = useState('');
  const [clienteRapidoTelefono, setClienteRapidoTelefono] = useState('');
  const [clienteRapidoDomicilio, setClienteRapidoDomicilio] = useState('');
  const [clienteRapidoNombres, setClienteRapidoNombres] = useState('');
  const [clienteRapidoApellidoPaterno, setClienteRapidoApellidoPaterno] = useState('');
  const [clienteRapidoApellidoMaterno, setClienteRapidoApellidoMaterno] = useState('');
  const [clienteRapidoActivo, setClienteRapidoActivo] = useState(false);
  const [efectivoRecibido, setEfectivoRecibido] = useState('');
  const [vueltoExacto, setVueltoExacto] = useState(false);
  const [cotizacionACobrarId, setCotizacionACobrarId] = useState<string | null>(null);

  const ownerKeyRef = useRef<string | null>(null);
  const avisoRecuperacionPendienteRef = useRef(false);

  const clearVentaActiva = useCallback(() => {
    avisoRecuperacionPendienteRef.current = false;
    setCotizacionACobrarId(null);
    setCarrito([]);
    setMetodoPago('EFECTIVO');
    setEfectivoRecibido('');
    setVueltoExacto(false);
    setClienteId('');
    setClienteSeleccionado(null);
    setClienteRapidoNombre('');
    setClienteRapidoTelefono('');
    setClienteRapidoDomicilio('');
    setClienteRapidoNombres('');
    setClienteRapidoApellidoPaterno('');
    setClienteRapidoApellidoMaterno('');
    setClienteRapidoActivo(false);
  }, []);

  const consumirAvisoRecuperacion = useCallback(() => {
    if (!avisoRecuperacionPendienteRef.current) return false;
    avisoRecuperacionPendienteRef.current = false;
    return true;
  }, []);

  // Limpia la venta activa al cerrar sesión o al cambiar de usuario o de sucursal.
  useEffect(() => {
    const nextOwnerKey =
      isAuthenticated && user?.id
        ? `${user.id}:${user.sucursalId ?? ''}`
        : null;

    if (!nextOwnerKey || (ownerKeyRef.current !== null && ownerKeyRef.current !== nextOwnerKey)) {
      clearVentaActiva();
    }
    ownerKeyRef.current = nextOwnerKey;
  }, [clearVentaActiva, isAuthenticated, user?.id, user?.sucursalId]);

  // Escucha explícita de cierre de sesión desde AuthContext.
  useEffect(() => {
    const handleLogout = () => {
      ownerKeyRef.current = null;
      clearVentaActiva();
    };
    window.addEventListener(AUTH_LOGOUT_EVENT, handleLogout);
    return () => {
      window.removeEventListener(AUTH_LOGOUT_EVENT, handleLogout);
    };
  }, [clearVentaActiva]);

  // Marca el aviso de recuperación únicamente cuando el usuario sale de /ventas con artículos.
  useEffect(() => {
    if (location.pathname !== '/ventas' && carrito.length > 0) {
      avisoRecuperacionPendienteRef.current = true;
    } else if (carrito.length === 0) {
      avisoRecuperacionPendienteRef.current = false;
    }
  }, [carrito.length, location.pathname]);

  const value = useMemo<VentaActivaContextType>(
    () => ({
      carrito,
      setCarrito,
      metodoPago,
      setMetodoPago,
      clienteId,
      setClienteId,
      clienteSeleccionado,
      setClienteSeleccionado,
      clienteRapidoNombre,
      setClienteRapidoNombre,
      clienteRapidoTelefono,
      setClienteRapidoTelefono,
      clienteRapidoDomicilio,
      setClienteRapidoDomicilio,
      clienteRapidoNombres,
      setClienteRapidoNombres,
      clienteRapidoApellidoPaterno,
      setClienteRapidoApellidoPaterno,
      clienteRapidoApellidoMaterno,
      setClienteRapidoApellidoMaterno,
      clienteRapidoActivo,
      setClienteRapidoActivo,
      efectivoRecibido,
      setEfectivoRecibido,
      vueltoExacto,
      setVueltoExacto,
      cotizacionACobrarId,
      setCotizacionACobrarId,
      clearVentaActiva,
      consumirAvisoRecuperacion,
    }),
    [
      carrito,
      metodoPago,
      clienteId,
      clienteSeleccionado,
      clienteRapidoNombre,
      clienteRapidoTelefono,
      clienteRapidoDomicilio,
      clienteRapidoNombres,
      clienteRapidoApellidoPaterno,
      clienteRapidoApellidoMaterno,
      clienteRapidoActivo,
      efectivoRecibido,
      vueltoExacto,
      cotizacionACobrarId,
      clearVentaActiva,
      consumirAvisoRecuperacion,
    ],
  );

  return (
    <VentaActivaContext.Provider value={value}>
      {children}
    </VentaActivaContext.Provider>
  );
};

export const useVentaActiva = () => {
  const context = useContext(VentaActivaContext);
  if (!context) {
    throw new Error('useVentaActiva debe usarse dentro de un VentaActivaProvider');
  }
  return context;
};
