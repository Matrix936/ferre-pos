import {
  alpha,
  Box,
  Collapse,
  Divider,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  keyframes,
  Tooltip,
  Typography,
} from "@mui/material";

import { Theme } from "@mui/material/styles";
import { KeyboardArrowDown as KeyboardArrowDownIcon } from "@mui/icons-material";
import { ReactNode, useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLocation, useNavigate } from "react-router-dom";
import { Role } from "../../auth/types";
import { RoleGuard } from "../../auth/components/RoleGuard";
import { useAuth } from "../../auth/context/AuthContext";
import { useConfig } from "../../config/context/ConfigContext";
import logoDefecto from "../../images/logoDefecto.png";
import { useSerialPolling } from "../../shared/hooks/useSerialPolling";
import { IconifyIcon } from "../../shared/components/IconifyIcon";

const spin = keyframes`
  from {
    transform: perspective(600px) rotateY(0deg);
  }
  to {
    transform: perspective(600px) rotateY(360deg);
  }
`;

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

interface CajaEstado {
  sesion: {
    estado: "ABIERTA" | "CERRADA";
  };
}

interface NavItem {
  label: string;
  tooltip?: string;
  to: string;
  icon: ReactNode;
  allowedRoles?: Role[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const inicioItem: NavItem = {
  label: "Inicio",
  tooltip: "Inicio",
  to: "/",
  icon: <IconifyIcon icon="solar:widget-3-line-duotone" />,
};

const navGroups: NavGroup[] = [
  {
    label: "Operación",
    items: [
      { label: "Ventas", tooltip: "Punto de venta", to: "/ventas", icon: <IconifyIcon icon="solar:cart-5-line-duotone" /> },
      { label: "Historial Ventas", tooltip: "Historial de ventas", to: "/ventas/historial", icon: <IconifyIcon icon="solar:history-2-line-duotone" /> },
      { label: "Turnos", tooltip: "Historial de turnos", to: "/turnos", icon: <IconifyIcon icon="solar:calendar-mark-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Comercial",
    items: [
      { label: "Clientes", tooltip: "Clientes y crédito", to: "/clientes", icon: <IconifyIcon icon="solar:users-group-two-rounded-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Compras", tooltip: "Compras y entradas", to: "/compras", icon: <IconifyIcon icon="solar:cart-4-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Reabasto", tooltip: "Sugerencias y órdenes de compra", to: "/reabasto", icon: <IconifyIcon icon="solar:clipboard-list-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Promociones", tooltip: "Promociones y descuentos", to: "/promociones", icon: <IconifyIcon icon="solar:tag-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Inventario",
    items: [
      { label: "Productos", tooltip: "Catálogo maestro de productos", to: "/productos", icon: <IconifyIcon icon="solar:box-minimalistic-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Inventario", tooltip: "Inventario por sucursal", to: "/inventario", icon: <IconifyIcon icon="solar:box-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Traspasos", tooltip: "Traspasos entre sucursales", to: "/traspasos", icon: <IconifyIcon icon="solar:round-transfer-horizontal-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Mermas y Ajustes", tooltip: "Mermas y ajustes de inventario", to: "/inventario/mermas", icon: <IconifyIcon icon="solar:danger-triangle-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Consolidado", tooltip: "Inventario consolidado multi-sucursal", to: "/inventario/consolidado", icon: <IconifyIcon icon="solar:layers-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Conciliación", tooltip: "Conciliación kárdex vs. stock", to: "/inventario/conciliacion", icon: <IconifyIcon icon="solar:scale-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Indicadores",
    items: [
      { label: "Rentabilidad", tooltip: "Rentabilidad por producto", to: "/indicadores/rentabilidad", icon: <IconifyIcon icon="solar:graph-up-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Ventas", tooltip: "Indicador de ventas", to: "/indicadores/ventas", icon: <IconifyIcon icon="solar:chart-square-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Inventario", tooltip: "Indicador de inventario", to: "/indicadores/inventario", icon: <IconifyIcon icon="solar:archive-down-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Financiero", tooltip: "Indicador financiero", to: "/indicadores/financiero", icon: <IconifyIcon icon="solar:pie-chart-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Administración",
    items: [
      { label: "Usuarios", tooltip: "Gestión de usuarios", to: "/usuarios", icon: <IconifyIcon icon="solar:shield-user-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Sucursales", tooltip: "Gestión de sucursales", to: "/sucursales", icon: <IconifyIcon icon="solar:buildings-2-line-duotone" />, allowedRoles: ["SUPERADMIN"] },
      { label: "Auditoría", tooltip: "Bitácora operativa", to: "/auditoria", icon: <IconifyIcon icon="solar:clipboard-check-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Proveedores", tooltip: "Catálogo de proveedores", to: "/proveedores", icon: <IconifyIcon icon="solar:delivery-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Marcas", tooltip: "Catálogo de marcas", to: "/marcas", icon: <IconifyIcon icon="solar:crown-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Categorías", tooltip: "Catálogo de categorías", to: "/categorias", icon: <IconifyIcon icon="solar:widget-5-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Unidades", tooltip: "Unidades de medida", to: "/unidades", icon: <IconifyIcon icon="solar:ruler-angular-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
];

export function Sidebar({ isOpen, onClose: _onClose }: SidebarProps) {
  const { user } = useAuth();
  const { systemName, logo, logoAnimationEnabled } = useConfig();
  const navigate = useNavigate();
  const location = useLocation();
  const [isCajaAbierta, setIsCajaAbierta] = useState(false);
  const displayLogo = logo || logoDefecto;
  const currentRole = String(user?.role ?? "").trim().toUpperCase() as Role;
  const canSeeNavItem = (item: NavItem) => !item.allowedRoles || item.allowedRoles.includes(currentRole);
  const visibleNavGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(canSeeNavItem),
    }))
    .filter((group) => group.items.length > 0);


  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem("sidebar-collapsed-groups");
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });

  const toggleGroup = useCallback((label: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) {
        next.delete(label);
      } else {
        next.add(label);
      }
      localStorage.setItem("sidebar-collapsed-groups", JSON.stringify([...next]));
      return next;
    });
  }, []);

  const fetchCajaActual = useCallback(async (signal: AbortSignal) => {
    if (!user?.id || !user?.sucursalId) {
      setIsCajaAbierta(false);
      return;
    }

    try {
      const data = await invoke<CajaEstado | null>("get_caja_actual", {
        usuarioId: user.id,
        sucursalId: user.sucursalId,
      });
      if (signal.aborted) return;
      setIsCajaAbierta(data?.sesion.estado === "ABIERTA");
    } catch (error) {
      if (signal.aborted) return;
      console.error("Error al consultar estado de caja en el sidebar:", error);
      setIsCajaAbierta(false);
    }
  }, [user?.id, user?.sucursalId]);

  useSerialPolling(fetchCajaActual, 5000, {
    enabled: Boolean(user?.id && user?.sucursalId),
  });

  useEffect(() => {
    if (!user?.id || !user?.sucursalId) {
      setIsCajaAbierta(false);
    }
  }, [user?.id, user?.sucursalId]);

  const navItemSx = {
    position: "relative",
    borderRadius: 999,
    mb: 0.25,
    minHeight: 42,
    overflow: "hidden",
    "&::before": {
      content: '""',
      position: "absolute",
      left: 6,
      top: 10,
      bottom: 10,
      width: 3,
      borderRadius: 999,
      bgcolor: "primary.main",
      opacity: 0,
      transform: "scaleY(0.4)",
      transition: (theme: Theme) => theme.transitions.create(["opacity", "transform"], {
        duration: 180,
        easing: theme.transitions.easing.easeInOut,
      }),
    },
    "&.Mui-selected": {
      bgcolor: (theme: Theme) => alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.22 : 0.1),
      color: "primary.main",
      "&::before": {
        opacity: 1,
        transform: "scaleY(1)",
      },
      "& .MuiListItemIcon-root": { color: "primary.main" },
      "&:hover": {
        bgcolor: (theme: Theme) => alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.28 : 0.16),
      },
    },
    "&:not(.Mui-selected)": {
      color: "text.secondary",
      "& .MuiListItemIcon-root": { color: "text.secondary" },
      "&:hover": {
        bgcolor: "action.hover",
        color: "text.primary",
        "& .MuiListItemIcon-root": { color: "text.primary" },
      },
    },
  };

  const isItemActive = useCallback(
    (to: string) => location.pathname === to,
    [location.pathname],
  );

  const handleNavigate = useCallback(
    (to: string) => {
      if (location.pathname !== to) {
        navigate(to);
      }
    },
    [location.pathname, navigate],
  );

  const renderNavItem = (item: NavItem) => {
    const content = (
      <ListItem disablePadding key={item.to}>
        <Tooltip title={!isOpen ? item.label : ""} placement="right" arrow>
          <ListItemButton
            selected={isItemActive(item.to)}
            onClick={() => handleNavigate(item.to)}
            sx={navItemSx}
          >
            <ListItemIcon>{item.icon}</ListItemIcon>
            <ListItemText
              primary={
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {item.label}
                </Typography>
              }
            />
          </ListItemButton>
        </Tooltip>
      </ListItem>
    );

    return item.allowedRoles ? (
      <RoleGuard key={item.to} allowedRoles={item.allowedRoles}>
        {content}
      </RoleGuard>
    ) : content;
  };

  return (
    <Box
      component="aside"
      sx={{
        width: isOpen ? 260 : 72,
        flexShrink: 0,
        bgcolor: "background.paper",
        borderRight: "1px solid",
        borderColor: "divider",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        height: "100%",
        zIndex: 10,
        overflow: "hidden",
        transition: (theme) => theme.transitions.create("width", {
          duration: 280,
          easing: theme.transitions.easing.easeInOut,
        }),
        willChange: "width",
      }}
    >
      <Box
        sx={{
          height: 64,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderBottom: "1px solid",
          borderColor: "divider",
          px: isOpen ? 2 : 1,
          py: 1,
          transition: (theme) => theme.transitions.create("padding", {
            duration: 260,
            easing: theme.transitions.easing.easeInOut,
          }),
        }}
      >
        <Box
          component="button"
          type="button"
          onClick={() => handleNavigate("/")}
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            textDecoration: "none",
            background: "transparent",
            border: 0,
            p: 0,
            m: 0,
            cursor: "pointer",
          }}
        >
          <Box
            sx={(theme) => ({
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "12px",
              px: theme.palette.mode === "dark" ? (isOpen ? 1.25 : 0.5) : 0,
              py: theme.palette.mode === "dark" ? 0.45 : 0,
              bgcolor: theme.palette.mode === "dark" ? "rgba(255, 255, 255, 0.94)" : "transparent",
              transition: theme.transitions.create(["background-color", "padding"], { duration: 200 }),
            })}
          >
            <Box
              component="img"
              src={displayLogo}
              alt={systemName || "Ferre-POS"}
              sx={{
                width: "auto",
                height: "auto",
                maxWidth: isOpen ? 168 : 40,
                maxHeight: 40,
                objectFit: "contain",
                opacity: isOpen ? 1 : 0.9,
                animation: logoAnimationEnabled ? `${spin} 15s linear infinite` : "none",
                transformStyle: "preserve-3d",
                backfaceVisibility: "visible",
                transition: (theme) => theme.transitions.create(["opacity", "transform"], {
                  duration: 260,
                  easing: theme.transitions.easing.easeInOut,
                }),
                cursor: "pointer",
              }}
            />
          </Box>
        </Box>
      </Box>

      <Box
        sx={{
          flex: 1,
          py: 1.5,
          px: isOpen ? 1.25 : 1,
          overflowY: "auto",
          overflowX: "hidden",
          transition: (theme) => theme.transitions.create("padding", {
            duration: 260,
            easing: theme.transitions.easing.easeInOut,
          }),
        }}
      >
        <List
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 0.5,
            "& .MuiListItemButton-root": {
              justifyContent: isOpen ? "flex-start" : "center",
              px: isOpen ? 2 : 1,
              transition: (theme) => theme.transitions.create(["padding", "background-color", "color"], {
                duration: 240,
                easing: theme.transitions.easing.easeInOut,
              }),
            },
            "& .MuiListItemIcon-root": {
              minWidth: isOpen ? 38 : 0,
              justifyContent: "center",
              transition: (theme) => theme.transitions.create(["min-width", "color"], {
                duration: 260,
                easing: theme.transitions.easing.easeInOut,
              }),
            },
            "& .MuiListItemText-root": {
              m: 0,
              opacity: isOpen ? 1 : 0,
              maxWidth: isOpen ? 176 : 0,
              transform: isOpen ? "translateX(0)" : "translateX(-8px)",
              overflow: "hidden",
              whiteSpace: "nowrap",
              pointerEvents: isOpen ? "auto" : "none",
              transition: (theme) => theme.transitions.create(["opacity", "max-width", "transform"], {
                duration: isOpen ? 260 : 180,
                easing: theme.transitions.easing.easeInOut,
              }),
              "& .MuiTypography-root": {
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              },
            },
          }}
        >
          {renderNavItem(inicioItem)}

          {visibleNavGroups.length > 0 && <Divider sx={{ my: 1, mx: isOpen ? 1 : 1.5 }} />}

          {visibleNavGroups.map((group) => {
            const isCollapsed = collapsedGroups.has(group.label);
            return (
              <Box key={group.label} sx={{ mb: 1 }}>
                <Box
                  onClick={() => isOpen && toggleGroup(group.label)}
                  sx={{
                    cursor: isOpen ? "pointer" : "default",
                    userSelect: "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    height: isOpen ? 26 : 8,
                    px: isOpen ? 1.5 : 0,
                    mb: isOpen ? 0.25 : 0,
                    opacity: isOpen ? 1 : 0,
                    color: "text.disabled",
                    overflow: "hidden",
                    whiteSpace: "nowrap",
                    transition: (theme) => theme.transitions.create(["height", "opacity", "margin", "padding"], {
                      duration: 220,
                      easing: theme.transitions.easing.easeInOut,
                    }),
                    "&:hover": isOpen ? { color: "text.primary" } : {},
                  }}
                >
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: "inherit",
                      lineHeight: 1,
                    }}
                  >
                    {group.label}
                  </Typography>
                  {isOpen && (
                    <KeyboardArrowDownIcon
                      sx={{
                        fontSize: 16,
                        color: "inherit",
                        transform: isCollapsed ? "rotate(-90deg)" : "rotate(0deg)",
                        transition: (theme) => theme.transitions.create("transform", { duration: 180 }),
                      }}
                    />
                  )}
                </Box>
                <Collapse in={isOpen ? !isCollapsed : true} timeout={250} easing="cubic-bezier(0.4, 0, 0.2, 1)">
                  {group.items.map(renderNavItem)}
                </Collapse>
              </Box>
            );
          })}
        </List>
      </Box>

      <Box component="div" sx={{ mt: "auto", p: 1.5 }}>
        <Tooltip title={!isOpen ? "Caja" : ""} placement="right" arrow>
          <ListItem disablePadding>
            <ListItemButton
              selected={isItemActive("/caja")}
              onClick={() => handleNavigate("/caja")}
              sx={{
                minHeight: 44,
                borderRadius: "10px",
                border: "1px solid",
                borderColor: "divider",
                color: "text.primary",
                justifyContent: isOpen ? "flex-start" : "center",
                px: isOpen ? 1.5 : 1,
                overflow: "hidden",
                transition: (theme: Theme) => theme.transitions.create(["padding", "background-color", "border-color"], {
                  duration: 240,
                  easing: theme.transitions.easing.easeInOut,
                }),
                "&:hover": {
                  borderColor: isCajaAbierta ? "success.main" : "error.main",
                  bgcolor: (theme: Theme) => alpha(isCajaAbierta ? theme.palette.success.main : theme.palette.error.main, 0.08),
                },
              }}
            >
              <ListItemIcon
                sx={{
                  minWidth: isOpen ? 34 : 0,
                  justifyContent: "center",
                  transition: (theme) => theme.transitions.create("min-width", {
                    duration: 240,
                    easing: theme.transitions.easing.easeInOut,
                  }),
                }}
              >
                <Box
                  sx={{
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    bgcolor: isCajaAbierta ? "success.main" : "error.main",
                    boxShadow: (theme) => `0 0 0 3px ${alpha(isCajaAbierta ? theme.palette.success.main : theme.palette.error.main, 0.12)}`,
                  }}
                />
              </ListItemIcon>
              <ListItemText
                primary={
                  <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      Caja
                    </Typography>
                    <Box
                      component="span"
                      sx={{
                        px: 0.75,
                        py: 0.25,
                        borderRadius: "6px",
                        bgcolor: (theme) => alpha(isCajaAbierta ? theme.palette.success.main : theme.palette.error.main, 0.12),
                        color: isCajaAbierta ? "success.main" : "error.main",
                        fontSize: "0.65rem",
                        fontWeight: 800,
                        lineHeight: 1,
                        opacity: isOpen ? 1 : 0,
                        maxWidth: isOpen ? 72 : 0,
                        overflow: "hidden",
                        whiteSpace: "nowrap",
                        transition: (theme) => theme.transitions.create(["opacity", "max-width"], {
                          duration: isOpen ? 240 : 160,
                          easing: theme.transitions.easing.easeInOut,
                        }),
                      }}
                    >
                      {isCajaAbierta ? "ABIERTA" : "CERRADA"}
                    </Box>
                  </Box>
                }
                sx={{
                  m: 0,
                  opacity: isOpen ? 1 : 0,
                  maxWidth: isOpen ? 176 : 0,
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  transition: (theme) => theme.transitions.create(["opacity", "max-width"], {
                    duration: isOpen ? 240 : 160,
                    easing: theme.transitions.easing.easeInOut,
                  }),
                }}
              />
            </ListItemButton>
          </ListItem>
        </Tooltip>
      </Box>
    </Box>
  );
}
