import { 
  AppBar, 
  Toolbar, 
  Typography, 
  IconButton, 
  Box, 
  Avatar, 
  Menu, 
  MenuItem, 
  Tooltip,
  Divider,
  Chip,
  Badge,
  Button,
  useTheme
} from '@mui/material';
import { EmptyState } from '../../shared/components/EmptyState';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { 
  Logout, 
  Settings, 
  Person,
  Menu as MenuIcon,
  Brightness4 as Brightness4Icon,
  Brightness7 as Brightness7Icon,
  DoneAll as DoneAllIcon,
  FiberManualRecord as FiberManualRecordIcon,
  Notifications as NotificationsIcon,
  Wifi as WifiIcon,
  NotificationsNoneOutlined,
  WifiOff as WifiOffIcon
} from '@mui/icons-material';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useLocation, useNavigate } from 'react-router-dom';
import { ColorModeContext } from '../../theme';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useSerialPolling } from '../../shared/hooks/useSerialPolling';

interface TopbarProps {
  onToggleSidebar: () => void;
}

interface SyncStatus {
  pendientes: number;
  ventasPendientes?: number;
  tablasPendientes?: Array<{
    tabla: string;
    pendientes: number;
  }>;
  ultimoIntentoAt?: string | null;
  ultimoExitoAt?: string | null;
  ultimoErrorAt?: string | null;
  ultimoError?: string | null;
}

interface Notificacion {
  id: string;
  categoria: string;
  severidad: 'INFO' | 'WARNING' | 'CRITICAL';
  titulo: string;
  mensaje: string;
  leida: boolean;
  creadaAt: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const DB_LOCKED_ERRORS = ['database is locked', 'database_lock'];

async function withRetryOnLock<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const message = String(error);
      const isLocked = DB_LOCKED_ERRORS.some((keyword) => message.includes(keyword));
      if (isLocked && attempt < maxRetries) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      throw error;
    }
  }
}

const formatCurrentDateTime = (date: Date) => {
  const formattedDate = new Intl.DateTimeFormat('es-MX', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date);

  const formattedTime = new Intl.DateTimeFormat('es-MX', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(date);

  return `${formattedDate.charAt(0).toUpperCase()}${formattedDate.slice(1)} - ${formattedTime.toUpperCase()}`;
};

const formatSyncDate = (value?: string | null) => {
  if (!value) return '';
  const parsed = new Date(value.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
};

export function Topbar({ onToggleSidebar }: TopbarProps) {
  const { user, logout } = useAuth();
  const theme = useTheme();
  const colorMode = useContext(ColorModeContext);
  const { sucursales } = useCatalogos();
  const [currentDateTime, setCurrentDateTime] = useState(() => formatCurrentDateTime(new Date()));
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ pendientes: 0 });
  const [notificaciones, setNotificaciones] = useState<Notificacion[]>([]);
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const [notificationsAnchorEl, setNotificationsAnchorEl] = useState<null | HTMLElement>(null);
  const { showFeedback } = useFeedback();
  const notificationsMountedRef = useRef(true);
  const navigate = useNavigate();
  const location = useLocation();
  const isSuperAdmin = String(user?.role ?? '').trim().toUpperCase() === 'SUPERADMIN';
  const [isOnline, setIsOnline] = useState(true);
  const [appVersion, setAppVersion] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getVersion()
      .then((version) => {
        if (active) setAppVersion(version);
      })
      .catch((error: unknown) => {
        console.warn('No se pudo obtener la versión de la aplicación:', error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setCurrentDateTime(formatCurrentDateTime(new Date()));
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, []);

  const loadSyncStatus = useCallback(async (signal?: AbortSignal) => {
    try {
      const status = await withRetryOnLock(() => invoke<SyncStatus>('get_sync_status'));
      if (signal?.aborted) return;
      setSyncStatus(status);
    } catch (error) {
      console.error('Error al consultar sincronización:', error);
    }
  }, []);

  useSerialPolling(loadSyncStatus, 15000);

  const loadNotificaciones = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await withRetryOnLock(() =>
        invoke<Notificacion[]>('get_notificaciones', { soloNoLeidas: false }),
      );
      if (!signal?.aborted && notificationsMountedRef.current) {
        setNotificaciones(data);
      }
    } catch (error) {
      console.error('Error al consultar notificaciones:', error);
    }
  }, []);

  useEffect(() => {
    notificationsMountedRef.current = true;

    return () => {
      notificationsMountedRef.current = false;
    };
  }, []);

  const loadConexionInternet = useCallback(async (signal?: AbortSignal) => {
    try {
      const online = await invoke<boolean>('verificar_conexion_internet');
      if (signal?.aborted) return;
      setIsOnline(online);
    } catch {
      if (!signal?.aborted) setIsOnline(false);
    }
  }, []);

  useSerialPolling(loadNotificaciones, 15000);
  useSerialPolling(loadConexionInternet, 10000);

  const sucursalNombre = useMemo(() => {
    const sucursal = sucursales.find((item) => item.id === user?.sucursalId);
    return sucursal?.nombre || 'Principal';
  }, [sucursales, user?.sucursalId]);

  const syncLabel = useMemo(() => {
    if (syncStatus.ultimoError) return 'Error de sync';
    if (syncStatus.pendientes <= 0) return 'Sincronizado';
    if (syncStatus.ventasPendientes && syncStatus.ventasPendientes > 0) {
      return `${syncStatus.ventasPendientes} ${syncStatus.ventasPendientes === 1 ? 'venta' : 'ventas'}`;
    }
    return `${syncStatus.pendientes} ${syncStatus.pendientes === 1 ? 'pendiente' : 'pendientes'}`;
  }, [syncStatus]);

  const hasSyncError = Boolean(syncStatus.ultimoError);
  const syncTone = hasSyncError ? 'error' : syncStatus.pendientes <= 0 ? 'success' : 'warning';

  const syncTooltip = useMemo(() => {
    const lastSuccess = formatSyncDate(syncStatus.ultimoExitoAt);
    const lastError = formatSyncDate(syncStatus.ultimoErrorAt);
    if (syncStatus.pendientes <= 0) {
      return lastSuccess
        ? `Todos los cambios locales están sincronizados con Supabase. Última sync correcta: ${lastSuccess}.`
        : 'Todos los cambios locales están sincronizados con Supabase.';
    }

    const topTables = (syncStatus.tablasPendientes ?? [])
      .slice(0, 5)
      .map((item) => `${item.tabla}: ${item.pendientes}`)
      .join(' · ');
    const detail = topTables
      ? `Pendientes por subir: ${syncStatus.pendientes}. ${topTables}.`
      : `Pendientes por subir: ${syncStatus.pendientes}.`;
    if (syncStatus.ultimoError) {
      return `${detail} Último error${lastError ? ` (${lastError})` : ''}: ${syncStatus.ultimoError}`;
    }
    return lastSuccess ? `${detail} Última sync correcta: ${lastSuccess}.` : detail;
  }, [syncStatus]);

  const unreadNotifications = useMemo(
    () => notificaciones.filter((notificacion) => !notificacion.leida).length,
    [notificaciones],
  );

  const severityColor = (severidad: Notificacion['severidad']) => {
    if (severidad === 'CRITICAL') return 'error.main';
    if (severidad === 'WARNING') return 'warning.main';
    return 'info.main';
  };
  
  const handleOpenMenu = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleCloseMenu = () => {
    setAnchorEl(null);
  };

  const safeNavigate = useCallback((to: string) => {
    handleCloseMenu();
    if (location.pathname !== to) {
      navigate(to);
    }
  }, [handleCloseMenu, location.pathname, navigate]);

  const handleOpenNotifications = (event: React.MouseEvent<HTMLElement>) => {
    setNotificationsAnchorEl(event.currentTarget);
    loadNotificaciones();
  };

  const handleCloseNotifications = () => {
    setNotificationsAnchorEl(null);
  };

  const handleMarkNotificationRead = async (id: string) => {
    try {
      await invoke('marcar_notificacion_leida', { id });
      loadNotificaciones();
    } catch (error) {
      console.error('Error al marcar notificación:', error);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await invoke('marcar_todas_notificaciones_leidas');
      loadNotificaciones();
    } catch (error) {
      console.error('Error al marcar notificaciones:', error);
    }
  };

  const handleLogout = async () => {
    handleCloseMenu();
    try {
      await logout();
    } catch (error) {
      showFeedback(String(error), 'error');
    }
  };

  return (
    <AppBar 
      position="sticky" 
      elevation={0} 
      sx={{ 
        bgcolor: 'background.paper', 
        borderBottom: '1px solid',
        borderColor: 'divider',
        color: 'text.primary'
      }}
    >
      <Toolbar sx={{ justifyContent: 'space-between' }}>
        
        {/* Sección Izquierda: Sucursal y sincronización */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <IconButton onClick={onToggleSidebar} edge="start" aria-label="toggle sidebar">
            <MenuIcon />
          </IconButton>
          <Tooltip title={`Sucursal activa: ${sucursalNombre}`} enterDelay={200}>
            <Box
              sx={{
                display: { xs: 'none', sm: 'flex' },
                alignItems: 'center',
                gap: 1,
                minHeight: 36,
                minWidth: 0,
                px: 1.25,
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: '10px',
                bgcolor: 'background.paper',
                color: 'text.primary',
                overflow: 'hidden',
                transition: (muiTheme) => muiTheme.transitions.create(['background-color', 'border-color'], {
                  duration: 240,
                  easing: muiTheme.transitions.easing.easeInOut,
                }),
                '&:hover': {
                  borderColor: 'primary.main',
                  bgcolor: theme.palette.mode === 'dark' ? 'rgba(25, 118, 210, 0.12)' : 'rgba(25, 118, 210, 0.06)',
                },
              }}
            >
              <Box
                sx={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  bgcolor: 'primary.main',
                  boxShadow: theme.palette.mode === 'dark'
                    ? '0 0 0 3px rgba(25, 118, 210, 0.18)'
                    : '0 0 0 3px rgba(25, 118, 210, 0.12)',
                  flex: '0 0 auto',
                }}
              />
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                  Sucursal
                </Typography>
                <Box
                  component="span"
                  sx={{
                    px: 0.75,
                    py: 0.25,
                    borderRadius: '6px',
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(25, 118, 210, 0.18)' : 'rgba(25, 118, 210, 0.1)',
                    color: 'primary.main',
                    fontSize: '0.65rem',
                    fontWeight: 800,
                    lineHeight: 1,
                    maxWidth: 150,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {sucursalNombre}
                </Box>
              </Box>
            </Box>
          </Tooltip>
          <Tooltip title={syncTooltip} enterDelay={200}>
            <Box
              sx={{
                display: { xs: 'none', md: 'flex' },
                alignItems: 'center',
                gap: 1,
                minHeight: 36,
                px: 1.25,
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: '10px',
                bgcolor: 'background.paper',
                color: 'text.primary',
                overflow: 'hidden',
                transition: (muiTheme) => muiTheme.transitions.create(['background-color', 'border-color'], {
                  duration: 240,
                  easing: muiTheme.transitions.easing.easeInOut,
                }),
                '&:hover': {
                  borderColor: `${syncTone}.main`,
                  bgcolor: syncTone === 'success'
                    ? theme.palette.mode === 'dark' ? 'rgba(46, 125, 50, 0.12)' : 'rgba(46, 125, 50, 0.06)'
                    : syncTone === 'warning'
                      ? theme.palette.mode === 'dark' ? 'rgba(237, 108, 2, 0.14)' : 'rgba(237, 108, 2, 0.08)'
                      : theme.palette.mode === 'dark' ? 'rgba(211, 47, 47, 0.14)' : 'rgba(211, 47, 47, 0.08)',
                },
              }}
            >
              <Box
                sx={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  bgcolor: `${syncTone}.main`,
                  boxShadow: syncTone === 'success'
                    ? '0 0 0 3px rgba(46, 125, 50, 0.12)'
                    : syncTone === 'warning'
                      ? '0 0 0 3px rgba(237, 108, 2, 0.14)'
                      : '0 0 0 3px rgba(211, 47, 47, 0.14)',
                  flex: '0 0 auto',
                }}
              />
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                  Sync
                </Typography>
                <Box
                  component="span"
                  sx={{
                    px: 0.75,
                    py: 0.25,
                    borderRadius: '6px',
                    bgcolor: syncTone === 'success'
                      ? theme.palette.mode === 'dark' ? 'rgba(46, 125, 50, 0.18)' : 'rgba(46, 125, 50, 0.1)'
                      : syncTone === 'warning'
                        ? theme.palette.mode === 'dark' ? 'rgba(237, 108, 2, 0.2)' : 'rgba(237, 108, 2, 0.12)'
                        : theme.palette.mode === 'dark' ? 'rgba(211, 47, 47, 0.2)' : 'rgba(211, 47, 47, 0.12)',
                    color: `${syncTone}.main`,
                    fontSize: '0.65rem',
                    fontWeight: 800,
                    lineHeight: 1,
                    maxWidth: 100,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {syncLabel}
                </Box>
              </Box>
            </Box>
          </Tooltip>
          {appVersion && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontSize: '0.72rem', whiteSpace: 'nowrap', userSelect: 'text' }}
            >
              v{appVersion}
            </Typography>
          )}
        </Box>

        {/* Sección Derecha: Usuario y Acciones */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>

          <Box 
            sx={{ 
              display: { xs: 'none', md: 'flex' }, 
              flexDirection: 'column', 
              alignItems: 'center', // Empuja el texto hacia la derecha para que rime con los iconos
              mr: 2 
            }}
          >
            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.1 }}>
              {currentDateTime.split(' - ')[0]} {/* Agarra solo la Fecha */}
            </Typography>
            <Typography variant="body2" color="text.primary" sx={{ fontWeight: 'bold', lineHeight: 1.1 }}>
              {currentDateTime.split(' - ')[1]} {/* Agarra solo la Hora */}
            </Typography>
          </Box>

          <Tooltip title={theme.palette.mode === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'} enterDelay={200}>
            <IconButton onClick={colorMode.toggleColorMode} color="inherit">
              {theme.palette.mode === 'dark' ? <Brightness7Icon /> : <Brightness4Icon />}
            </IconButton>
          </Tooltip>

          <Tooltip title={isOnline ? 'Conectado a internet' : 'Sin conexión a internet'} enterDelay={200}>
            <IconButton color="inherit" sx={{ cursor: 'default' }}>
              {isOnline ? <WifiIcon sx={{ color: 'success.main' }} /> : <WifiOffIcon color="error" />}
            </IconButton>
          </Tooltip>

          <Tooltip title="Centro de notificaciones" enterDelay={200}>
            <IconButton onClick={handleOpenNotifications} color="inherit" aria-label="notificaciones">
              <Badge color="error" badgeContent={unreadNotifications} max={99}>
                <NotificationsIcon />
              </Badge>
            </IconButton>
          </Tooltip>

          <Tooltip title="Opciones de cuenta" enterDelay={200}>
            <IconButton onClick={handleOpenMenu} sx={{ p: 0.5 }}>
              <Avatar 
                sx={{ 
                  width: 35, 
                  height: 35, 
                  bgcolor: 'primary.main',
                  fontSize: '0.9rem',
                  fontWeight: 600
                }}
              >
                {user?.nombre?.charAt(0).toUpperCase() || 'U'}
              </Avatar>
            </IconButton>
          </Tooltip>

          <Menu
            anchorEl={notificationsAnchorEl}
            open={Boolean(notificationsAnchorEl)}
            onClose={handleCloseNotifications}
            transformOrigin={{ horizontal: 'right', vertical: 'top' }}
            anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
            slotProps={{
              paper: {
                elevation: 3,
                sx: { width: 390, maxWidth: 'calc(100vw - 24px)', mt: 1.5, borderRadius: 2 }
              }
            }}
          >
            <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
                  Notificaciones
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {unreadNotifications} pendientes por atender
                </Typography>
              </Box>
              <Button
                size="small"
                startIcon={<DoneAllIcon fontSize="small" />}
                onClick={handleMarkAllNotificationsRead}
                disabled={unreadNotifications === 0}
              >
                Leer todas
              </Button>
            </Box>
            <Divider />
            {notificaciones.length === 0 ? (
              <Box sx={{ px: 2, py: 2 }}>
                <EmptyState icon={<NotificationsNoneOutlined />} title="Todo tranquilo por ahora." />
              </Box>
            ) : (
              notificaciones.slice(0, 8).map((notificacion) => (
                <MenuItem
                  key={notificacion.id}
                  onClick={() => handleMarkNotificationRead(notificacion.id)}
                  sx={{
                    alignItems: 'flex-start',
                    gap: 1.25,
                    py: 1.4,
                    whiteSpace: 'normal',
                    bgcolor: notificacion.leida ? 'transparent' : 'action.hover',
                  }}
                >
                  <FiberManualRecordIcon
                    sx={{
                      mt: 0.55,
                      fontSize: 12,
                      color: severityColor(notificacion.severidad),
                      flex: '0 0 auto',
                    }}
                  />
                  <Box sx={{ minWidth: 0 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.25, flexWrap: 'wrap' }}>
                      <Typography variant="body2" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                        {notificacion.titulo}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>
                        {notificacion.categoria.toLowerCase()}
                      </Typography>
                    </Box>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.35 }}>
                      {notificacion.mensaje}
                    </Typography>
                  </Box>
                </MenuItem>
              ))
            )}
          </Menu>

          {/* Menú Desplegable */}
          <Menu
            anchorEl={anchorEl}
            open={Boolean(anchorEl)}
            onClose={handleCloseMenu}
            transformOrigin={{ horizontal: 'right', vertical: 'top' }}
            anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
            slotProps={{
              paper: {
                elevation: 2,
                sx: { minWidth: 180, mt: 1.5, borderRadius: 2 }
              }
            }}
          >
            <Box sx={{ px: 2, py: 1.5 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                {user?.nombre || 'Usuario'}
              </Typography>
              <Chip
                label={user?.role || 'Sin rol'}
                size="small"
                color="primary"
                variant="outlined"
                sx={{ mt: 0.75, height: 22, borderRadius: '6px', fontSize: '0.72rem' }}
              />
            </Box>
            <Divider />
            <MenuItem onClick={() => safeNavigate('/mi-perfil')} sx={{ gap: 1.5, py: 1.5 }}>
              <Person fontSize="small" color="action" /> Mi Perfil
            </MenuItem>
            {isSuperAdmin && (
              <MenuItem onClick={() => safeNavigate('/configuracion')} sx={{ gap: 1.5, py: 1.5 }}>
                <Settings fontSize="small" color="action" /> Configuración
              </MenuItem>
            )}
            <Divider />
            <MenuItem onClick={handleLogout} sx={{ gap: 1.5, py: 1.5, color: 'error.main' }}>
              <Logout fontSize="small" /> Cerrar Sesión
            </MenuItem>
          </Menu>
        </Box>

      </Toolbar>
    </AppBar>
  );
}
