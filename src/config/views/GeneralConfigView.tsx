import { useState, useEffect, useRef } from 'react';
import {
  Box, Paper, TextField, Alert, CircularProgress, Divider,
  FormControl, InputLabel, Select, MenuItem,
  Typography, Chip, InputAdornment,
  Checkbox, FormControlLabel,
} from '@mui/material';
import {
  PointOfSale as PointOfSaleIcon,
  Storefront as StorefrontIcon,
  MailOutlined as MailOutlineIcon,
  SettingsSuggest as SettingsSuggestIcon,
} from '@mui/icons-material';
import { invoke } from '@tauri-apps/api/core';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { PasswordField } from '../../shared/components/PasswordField';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useAuth } from '../../auth/context/AuthContext';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { parseMoneyInput } from '../../utils/money';
import {
  configActionButtonSx,
  configIconBadgeSx,
  configPanelSx,
  configSectionHeaderSx,
} from '../components/configSectionStyles';

interface ConfigGeneral {
  sucursalId: string;
  mayoreoGlobal: number;
  stockMinimoDefault: number;
  ivaPorcentaje: number;
  articuloDiversoTopeLinea: number;
  articuloDiversoTopeVenta: number;
  promocionesAcumulables: boolean;
  permitirPrecioManualTodos: boolean;
  permitirVentaBajoCostoGeneral: boolean;
  permitirDevolucionUsuario: boolean;
  montoMaxDevolucionUsuario: number;
  permitirCancelacionUsuario: boolean;
  montoMaxCancelacionUsuario: number;
  precioNivelRoles: string;
  pagoProveedorCajaModo: 'CAJA_PROPIA' | 'CAJA_ELEGIDA' | 'EXTERNO';
  precioBajoMinimoModo: 'AUTORIZACION' | 'BLOQUEAR' | 'PERMITIR';
  apartadoDiasVencimiento: number;
  smtpHost: string;
  smtpPort: string;
  smtpUsuario: string;
  smtpPasswordConfigured: boolean;
  emailOrigen: string;
  emailNombreRemitente: string;
  updatedAt: string;
}

export function GeneralConfigView() {
  const { sucursales } = useCatalogos();
  const { user } = useAuth();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  const esSuperadmin = user?.role === 'SUPERADMIN';
  const [sucursalId, setSucursalId] = useState(esSuperadmin ? '' : (user?.sucursalId ?? ''));
  const [mayoreoGlobal, setMayoreoGlobal] = useState(0);
  const [stockMinimoDefault, setStockMinimoDefault] = useState(5);
  const [ivaPorcentaje, setIvaPorcentaje] = useState(16);
  const [articuloDiversoTopeLinea, setArticuloDiversoTopeLinea] = useState(0);
  const [articuloDiversoTopeVenta, setArticuloDiversoTopeVenta] = useState(0);
  const [promocionesAcumulables, setPromocionesAcumulables] = useState(false);
  const [permitirPrecioManualTodos, setPermitirPrecioManualTodos] = useState(true);
  const [permitirVentaBajoCostoGeneral, setPermitirVentaBajoCostoGeneral] = useState(false);
  const [permitirDevolucionUsuario, setPermitirDevolucionUsuario] = useState(false);
  const [montoMaxDevolucionUsuario, setMontoMaxDevolucionUsuario] = useState(0);
  const [permitirCancelacionUsuario, setPermitirCancelacionUsuario] = useState(false);
  const [montoMaxCancelacionUsuario, setMontoMaxCancelacionUsuario] = useState(0);
  // OT-015: roles que pueden vender a precio de mayoreo/distribuidor (SUPERADMIN siempre puede).
  const [precioNivelUsuario, setPrecioNivelUsuario] = useState(true);
  const [precioNivelAdmin, setPrecioNivelAdmin] = useState(true);
  // OT-009b: caja de origen para pagos a proveedor en efectivo.
  const [pagoProveedorCajaModo, setPagoProveedorCajaModo] = useState<'CAJA_PROPIA' | 'CAJA_ELEGIDA' | 'EXTERNO'>('CAJA_PROPIA');
  // OT-050: política de precio manual bajo mínimo y días propuestos de vencimiento de apartados.
  const [precioBajoMinimoModo, setPrecioBajoMinimoModo] = useState<'AUTORIZACION' | 'BLOQUEAR' | 'PERMITIR'>('AUTORIZACION');
  const [apartadoDiasVencimiento, setApartadoDiasVencimiento] = useState(30);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUsuario, setSmtpUsuario] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpPasswordConfigured, setSmtpPasswordConfigured] = useState(false);
  const [emailOrigen, setEmailOrigen] = useState('');
  const [emailNombreRemitente, setEmailNombreRemitente] = useState('');
  const [terminalSucursalId, setTerminalSucursalId] = useState(localStorage.getItem('defaultSucursalId') || '');
  const [savingOperacion, setSavingOperacion] = useState(false);
  const [savingReglas, setSavingReglas] = useState(false);
  const [savingCorreo, setSavingCorreo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [savingTerminal, setSavingTerminal] = useState(false);
  const sucursalActiva = sucursales.find((item) => item.id === sucursalId);
  const terminalSucursal = sucursales.find((item) => item.id === terminalSucursalId);
  const sucursalNoSeleccionada = !sucursalId;

  const operacionBaselineRef = useRef('');
  const reglasBaselineRef = useRef('');
  const correoBaselineRef = useRef('');
  const buildOperacionSnapshot = () => JSON.stringify({ mayoreoGlobal, stockMinimoDefault, ivaPorcentaje });
  const buildReglasSnapshot = () => JSON.stringify({
    promocionesAcumulables, permitirPrecioManualTodos, permitirVentaBajoCostoGeneral,
    permitirDevolucionUsuario, montoMaxDevolucionUsuario,
    permitirCancelacionUsuario, montoMaxCancelacionUsuario,
    articuloDiversoTopeLinea, articuloDiversoTopeVenta,
    precioNivelUsuario, precioNivelAdmin, pagoProveedorCajaModo,
    precioBajoMinimoModo, apartadoDiasVencimiento,
  });
  const buildCorreoSnapshot = () => JSON.stringify({
    smtpHost, smtpPort, smtpUsuario, smtpPassword, emailOrigen, emailNombreRemitente,
  });
  const hayCambiosSinGuardar = Boolean(sucursalId) && (
    buildOperacionSnapshot() !== operacionBaselineRef.current ||
    buildReglasSnapshot() !== reglasBaselineRef.current ||
    buildCorreoSnapshot() !== correoBaselineRef.current
  );

  const handleSucursalChange = async (nuevaSucursalId: string) => {
    if (nuevaSucursalId === sucursalId) return;
    if (hayCambiosSinGuardar) {
      const confirmado = await confirmAction({
        title: 'Cambiar de sucursal',
        message: 'Tienes cambios sin guardar en esta sucursal. Si cambias de sucursal ahora, se perderán. ¿Deseas continuar?',
        confirmText: 'Cambiar sucursal',
        confirmColor: 'warning',
      });
      if (!confirmado) return;
    }
    setSucursalId(nuevaSucursalId);
  };

  const buildOperacionPayload = () => ({
    sucursalId,
    mayoreoGlobal: parseMoneyInput(String(mayoreoGlobal || 0)),
    stockMinimoDefault: Math.max(0, Number(stockMinimoDefault || 0)),
    ivaPorcentaje: Math.min(30, Math.max(0, Number(ivaPorcentaje || 0))),
  });

  const buildReglasPayload = () => ({
    sucursalId,
    promocionesAcumulables,
    permitirPrecioManualTodos,
    permitirVentaBajoCostoGeneral,
    permitirCancelacionUsuario,
    montoMaxCancelacionUsuario: Math.max(0, Number(montoMaxCancelacionUsuario || 0)),
    permitirDevolucionUsuario,
    montoMaxDevolucionUsuario: Math.max(0, Number(montoMaxDevolucionUsuario || 0)),
    articuloDiversoTopeLinea: Math.max(0, Number(articuloDiversoTopeLinea || 0)),
    articuloDiversoTopeVenta: Math.max(0, Number(articuloDiversoTopeVenta || 0)),
    ...(esSuperadmin
      ? {
          precioNivelRoles: buildPrecioNivelRoles(),
          pagoProveedorCajaModo,
          precioBajoMinimoModo,
          apartadoDiasVencimiento: Math.trunc(Number(apartadoDiasVencimiento || 0)),
        }
      : {}),
  });

  function buildPrecioNivelRoles() {
    return [precioNivelUsuario ? 'USUARIO' : '', precioNivelAdmin ? 'ADMIN' : '', 'SUPERADMIN']
      .filter(Boolean)
      .join(',');
  }

  const buildCorreoPayload = () => ({
    sucursalId,
    smtpHost: smtpHost || null,
    smtpPort: smtpPort || null,
    smtpUsuario: smtpUsuario || null,
    smtpPassword: smtpPassword.trim() ? smtpPassword.trim() : null,
    emailOrigen: emailOrigen || null,
    emailNombreRemitente: emailNombreRemitente || null,
  });

  const loadConfig = () => {
    if (!sucursalId) {
      operacionBaselineRef.current = '';
      reglasBaselineRef.current = '';
      correoBaselineRef.current = '';
      return;
    }
    setLoading(true);
    invoke<ConfigGeneral>('get_configuracion_general', { sucursalId })
      .then((config) => {
        const mayoreoGlobalCargado = config.mayoreoGlobal;
        const stockMinimoDefaultCargado = Number(config.stockMinimoDefault || 5);
        const ivaPorcentajeCargado = Number(config.ivaPorcentaje ?? 16);
        const articuloDiversoTopeLineaCargado = Number(config.articuloDiversoTopeLinea || 0);
        const articuloDiversoTopeVentaCargado = Number(config.articuloDiversoTopeVenta || 0);
        const promocionesAcumulablesCargado = Boolean(config.promocionesAcumulables);
        const permitirPrecioManualTodosCargado = config.permitirPrecioManualTodos !== false;
        const permitirVentaBajoCostoGeneralCargado = Boolean(config.permitirVentaBajoCostoGeneral);
        const permitirDevolucionUsuarioCargado = Boolean(config.permitirDevolucionUsuario);
        const montoMaxDevolucionUsuarioCargado = Number(config.montoMaxDevolucionUsuario || 0);
        const permitirCancelacionUsuarioCargado = Boolean(config.permitirCancelacionUsuario);
        const montoMaxCancelacionUsuarioCargado = Number(config.montoMaxCancelacionUsuario || 0);
        const precioNivelRolesCargado = (config.precioNivelRoles ?? 'USUARIO,ADMIN,SUPERADMIN')
          .split(',')
          .map((role) => role.trim().toUpperCase());
        const precioNivelUsuarioCargado = precioNivelRolesCargado.includes('USUARIO');
        const precioNivelAdminCargado = precioNivelRolesCargado.includes('ADMIN');
        const pagoProveedorCajaModoRaw = String(config.pagoProveedorCajaModo ?? 'CAJA_PROPIA').toUpperCase();
        const pagoProveedorCajaModoCargado: 'CAJA_PROPIA' | 'CAJA_ELEGIDA' | 'EXTERNO' =
          pagoProveedorCajaModoRaw === 'CAJA_ELEGIDA' || pagoProveedorCajaModoRaw === 'EXTERNO'
            ? pagoProveedorCajaModoRaw
            : 'CAJA_PROPIA';
        const precioBajoMinimoModoRaw = String(config.precioBajoMinimoModo ?? 'AUTORIZACION').toUpperCase();
        const precioBajoMinimoModoCargado: 'AUTORIZACION' | 'BLOQUEAR' | 'PERMITIR' =
          precioBajoMinimoModoRaw === 'BLOQUEAR' || precioBajoMinimoModoRaw === 'PERMITIR'
            ? precioBajoMinimoModoRaw
            : 'AUTORIZACION';
        const apartadoDiasVencimientoCargado =
          Number.isFinite(Number(config.apartadoDiasVencimiento)) &&
          Number(config.apartadoDiasVencimiento) >= 1 &&
          Number(config.apartadoDiasVencimiento) <= 365
            ? Math.trunc(Number(config.apartadoDiasVencimiento))
            : 30;
        const smtpHostCargado = config.smtpHost || 'smtp.gmail.com';
        const smtpPortCargado = config.smtpPort || '587';
        const smtpUsuarioCargado = config.smtpUsuario || '';
        const smtpPasswordConfiguredCargado = Boolean(config.smtpPasswordConfigured);
        const emailOrigenCargado = config.emailOrigen || '';
        const emailNombreRemitenteCargado = config.emailNombreRemitente || '';

        setMayoreoGlobal(mayoreoGlobalCargado);
        setStockMinimoDefault(stockMinimoDefaultCargado);
        setIvaPorcentaje(ivaPorcentajeCargado);
        setArticuloDiversoTopeLinea(articuloDiversoTopeLineaCargado);
        setArticuloDiversoTopeVenta(articuloDiversoTopeVentaCargado);
        setPromocionesAcumulables(promocionesAcumulablesCargado);
        setPermitirPrecioManualTodos(permitirPrecioManualTodosCargado);
        setPermitirVentaBajoCostoGeneral(permitirVentaBajoCostoGeneralCargado);
        setPermitirDevolucionUsuario(permitirDevolucionUsuarioCargado);
        setMontoMaxDevolucionUsuario(montoMaxDevolucionUsuarioCargado);
        setPermitirCancelacionUsuario(permitirCancelacionUsuarioCargado);
        setMontoMaxCancelacionUsuario(montoMaxCancelacionUsuarioCargado);
        setPrecioNivelUsuario(precioNivelUsuarioCargado);
        setPrecioNivelAdmin(precioNivelAdminCargado);
        setPagoProveedorCajaModo(pagoProveedorCajaModoCargado);
        setPrecioBajoMinimoModo(precioBajoMinimoModoCargado);
        setApartadoDiasVencimiento(apartadoDiasVencimientoCargado);
        setSmtpHost(smtpHostCargado);
        setSmtpPort(smtpPortCargado);
        setSmtpUsuario(smtpUsuarioCargado);
        setSmtpPassword('');
        setSmtpPasswordConfigured(smtpPasswordConfiguredCargado);
        setEmailOrigen(emailOrigenCargado);
        setEmailNombreRemitente(emailNombreRemitenteCargado);

        operacionBaselineRef.current = JSON.stringify({
          mayoreoGlobal: mayoreoGlobalCargado,
          stockMinimoDefault: stockMinimoDefaultCargado,
          ivaPorcentaje: ivaPorcentajeCargado,
        });
        reglasBaselineRef.current = JSON.stringify({
          promocionesAcumulables: promocionesAcumulablesCargado,
          permitirPrecioManualTodos: permitirPrecioManualTodosCargado,
          permitirVentaBajoCostoGeneral: permitirVentaBajoCostoGeneralCargado,
          permitirDevolucionUsuario: permitirDevolucionUsuarioCargado,
          montoMaxDevolucionUsuario: montoMaxDevolucionUsuarioCargado,
          permitirCancelacionUsuario: permitirCancelacionUsuarioCargado,
          montoMaxCancelacionUsuario: montoMaxCancelacionUsuarioCargado,
          articuloDiversoTopeLinea: articuloDiversoTopeLineaCargado,
          articuloDiversoTopeVenta: articuloDiversoTopeVentaCargado,
          precioNivelUsuario: precioNivelUsuarioCargado,
          precioNivelAdmin: precioNivelAdminCargado,
          pagoProveedorCajaModo: pagoProveedorCajaModoCargado,
          precioBajoMinimoModo: precioBajoMinimoModoCargado,
          apartadoDiasVencimiento: apartadoDiasVencimientoCargado,
        });
        correoBaselineRef.current = JSON.stringify({
          smtpHost: smtpHostCargado,
          smtpPort: smtpPortCargado,
          smtpUsuario: smtpUsuarioCargado,
          smtpPassword: '',
          emailOrigen: emailOrigenCargado,
          emailNombreRemitente: emailNombreRemitenteCargado,
        });
      })
      .catch((err) => showFeedback(`Error al cargar configuración: ${err}`, 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadConfig();
  }, [sucursalId]);

  const handleSaveTerminalSucursal = async () => {
    setSavingTerminal(true);
    try {
      const sucursal = sucursales.find((item) => item.id === terminalSucursalId);
      localStorage.setItem('defaultSucursalId', terminalSucursalId);
      localStorage.setItem('defaultSucursalName', sucursal?.nombre || '');
      showFeedback('Sucursal del equipo actualizada correctamente.', 'success');
    } catch (error) {
      showFeedback(`No se pudo actualizar la sucursal del equipo: ${error}`, 'error');
    } finally {
      setSavingTerminal(false);
    }
  };

  const handleSaveOperacion = async () => {
    setSavingOperacion(true);
    try {
      await invoke('guardar_configuracion_general', {
        config: buildOperacionPayload(),
      });
      operacionBaselineRef.current = buildOperacionSnapshot();
      showFeedback('Parámetros comerciales guardados.', 'success');
    } catch (error) {
      showFeedback(`Error al guardar: ${error}`, 'error');
    } finally {
      setSavingOperacion(false);
    }
  };

  const handleSaveReglas = async () => {
    setSavingReglas(true);
    try {
      await invoke('guardar_configuracion_general', {
        config: buildReglasPayload(),
      });
      reglasBaselineRef.current = buildReglasSnapshot();
      showFeedback('Reglas de mostrador guardadas.', 'success');
    } catch (error) {
      showFeedback(`Error al guardar: ${error}`, 'error');
    } finally {
      setSavingReglas(false);
    }
  };

  const handleSaveCorreo = async () => {
    setSavingCorreo(true);
    try {
      const updated = await invoke<ConfigGeneral>('guardar_configuracion_general', {
        config: buildCorreoPayload(),
      });
      setSmtpPasswordConfigured(Boolean(updated.smtpPasswordConfigured));
      setSmtpPassword('');
      correoBaselineRef.current = JSON.stringify({
        smtpHost, smtpPort, smtpUsuario, smtpPassword: '', emailOrigen, emailNombreRemitente,
      });
      showFeedback('Configuración de correo guardada.', 'success');
    } catch (error) {
      showFeedback(`Error al guardar: ${error}`, 'error');
    } finally {
      setSavingCorreo(false);
    }
  };

  const handleTestEmail = async () => {
    setTestingEmail(true);
    try {
      const msg = await invoke<string>('probar_conexion_smtp');
      showFeedback(msg, 'success');
    } catch (error) {
      showFeedback(`Error: ${error}`, 'error');
    } finally {
      setTestingEmail(false);
    }
  };

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress /></Box>;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, p: { xs: 0, md: 1 } }}>
      <Paper
        elevation={0}
        sx={{ ...configPanelSx, position: 'sticky', top: 54, zIndex: 2 }}
      >
        <Box sx={configSectionHeaderSx}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
            <Box sx={configIconBadgeSx}>
              <StorefrontIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>
                Sucursal a configurar
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Define sobre qué sucursal aplican los parámetros comerciales, las reglas de mostrador y el correo de más abajo.
              </Typography>
            </Box>
          </Box>
          {sucursalActiva && (
            <Chip
              label={`Editando: ${sucursalActiva.nombre}`}
              color="primary"
              variant="filled"
              sx={{ fontWeight: 700 }}
            />
          )}
        </Box>
        <Divider sx={{ mb: 3 }} />

        {esSuperadmin ? (
          <FormControl sx={{ width: '100%', maxWidth: 420 }}>
            <InputLabel>Sucursal a configurar</InputLabel>
            <Select
              value={sucursalId}
              label="Sucursal a configurar"
              onChange={(e) => handleSucursalChange(e.target.value)}
            >
              {sucursales.map((s) => (
                <MenuItem key={s.id} value={s.id}>{s.nombre}</MenuItem>
              ))}
            </Select>
          </FormControl>
        ) : (
          <TextField
            label="Sucursal a configurar"
            value={sucursalActiva?.nombre || user?.sucursalId || ''}
            slotProps={{ input: { readOnly: true } }}
            sx={{ width: '100%', maxWidth: 420 }}
          />
        )}

        {sucursalNoSeleccionada && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            Selecciona una sucursal para continuar. No podrás guardar cambios en los módulos de abajo hasta elegir una.
          </Alert>
        )}
      </Paper>

      <Paper elevation={0} sx={configPanelSx}>
        <Box sx={configSectionHeaderSx}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
            <Box sx={configIconBadgeSx}>
              <StorefrontIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>
                Operación general
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Define qué sucursal representa este equipo.
              </Typography>
            </Box>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Chip
              label={terminalSucursal ? `Equipo: ${terminalSucursal.nombre}` : 'Equipo sin sucursal asignada'}
              color={terminalSucursal ? 'primary' : 'default'}
              variant={terminalSucursal ? 'filled' : 'outlined'}
              sx={{ fontWeight: 700 }}
            />
            <ModuleHelpButton moduleId="operacion_general" />
          </Box>
        </Box>
        <Divider sx={{ mb: 3 }} />

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', xl: '1fr 1fr' },
            gap: 3,
          }}
        >
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              height: '100%',
              gap: 2,
              p: 2,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 2,
              bgcolor: 'background.default',
            }}
          >
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Sucursal del equipo
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Se guarda solo en este equipo (no se sincroniza) y limita qué usuarios aparecen en el login de esta computadora.
              </Typography>
            </Box>

            <FormControl fullWidth>
              <InputLabel>Sucursal del equipo</InputLabel>
              <Select
                value={terminalSucursalId}
                label="Sucursal del equipo"
                onChange={(e) => setTerminalSucursalId(e.target.value)}
              >
                {sucursales.map((s) => (
                  <MenuItem key={s.id} value={s.id}>{s.nombre}</MenuItem>
                ))}
              </Select>
            </FormControl>

            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 'auto' }}>
              <AsyncButton
                variant="contained"
                onClick={handleSaveTerminalSucursal}
                disabled={!terminalSucursalId}
                loading={savingTerminal}
                loadingText="Guardando..."
                sx={configActionButtonSx}
              >
                Guardar sucursal del equipo
              </AsyncButton>
            </Box>
          </Box>

          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              height: '100%',
              gap: 2,
              p: 2,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 2,
              bgcolor: 'background.default',
            }}
          >
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Parámetros comerciales
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Valores iniciales que se usan al crear inventario nuevo en la sucursal seleccionada arriba.
              </Typography>
            </Box>

            <TextField
              label="Cantidad mínima de mayoreo"
              type="number"
              value={mayoreoGlobal}
              onChange={(e) => setMayoreoGlobal(Number(e.target.value || 0))}
              helperText="0 = mayoreo automático desactivado. Respaldo cuando el producto no tiene umbral propio."
              slotProps={{ htmlInput: { min: 0, step: '1' } }}
            />

            <TextField
              label="Stock mínimo por defecto"
              type="number"
              value={stockMinimoDefault}
              onChange={(e) => setStockMinimoDefault(Number(e.target.value || 0))}
              helperText="Se aplicará cuando un producto llegue por primera vez a esta sucursal vía compra, traspaso, devolución o ajuste."
              slotProps={{ htmlInput: { min: 0, step: '1' } }}
            />

            <TextField
              label="IVA general (%)"
              type="number"
              value={ivaPorcentaje}
              onChange={(e) => setIvaPorcentaje(Number(e.target.value || 0))}
              helperText="Se usará para estimar compras y separar subtotal/IVA. Cada compra guarda la tasa aplicada."
              slotProps={{
                input: {
                  endAdornment: <InputAdornment position="end">%</InputAdornment>,
                },
                htmlInput: { min: 0, max: 30, step: '0.01' },
              }}
            />

            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 'auto' }}>
              <AsyncButton
                variant="contained"
                onClick={handleSaveOperacion}
                disabled={sucursalNoSeleccionada}
                loading={savingOperacion}
                loadingText="Guardando..."
                sx={configActionButtonSx}
              >
                Guardar parámetros
              </AsyncButton>
            </Box>
          </Box>
        </Box>
      </Paper>

      <Paper elevation={0} sx={configPanelSx}>
        <Box sx={configSectionHeaderSx}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
            <Box sx={configIconBadgeSx}>
              <PointOfSaleIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>
                Reglas de mostrador
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Configura políticas de promociones, precios manuales, autorizaciones automáticas y límites de artículo diverso.
              </Typography>
            </Box>
          </Box>
          <ModuleHelpButton moduleId="reglas_mostrador" />
        </Box>
        <Divider sx={{ mb: 3 }} />

        <Alert severity="info" sx={{ mb: 3 }}>
          Con <strong>0</strong> se desactivan los topes de artículo diverso. La auto-autorización de <strong>USUARIO</strong> solo tiene efecto con el interruptor activo y un monto mayor a 0.
        </Alert>

<Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
              Políticas de precio
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                gap: 2,
              }}
            >
              <TextField
                select
                label="Política de promociones"
                value={promocionesAcumulables ? 'ACUMULAR' : 'MEJOR'}
                onChange={(e) => setPromocionesAcumulables(e.target.value === 'ACUMULAR')}
                helperText="Define si el POS aplica solo la mejor promoción o combina varias compatibles."
              >
                <MenuItem value="MEJOR">Aplicar solo la mejor promoción</MenuItem>
                <MenuItem value="ACUMULAR">Acumular promociones compatibles</MenuItem>
              </TextField>
              {esSuperadmin && (
                <TextField
                  select
                  label="Política de precios manuales"
                  value={permitirPrecioManualTodos ? 'TODOS' : 'SOLO_ADMIN'}
                  onChange={(e) => setPermitirPrecioManualTodos(e.target.value === 'TODOS')}
                  helperText="Define si cualquier usuario puede editar manualmente el precio de venta, o solo ADMIN y SUPERADMIN."
                >
<MenuItem value="TODOS">Todos los usuarios</MenuItem>
                <MenuItem value="SOLO_ADMIN">Solo ADMIN y SUPERADMIN</MenuItem>
                </TextField>
              )}
            </Box>
          </Box>

          {esSuperadmin && (
            <Box sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                Puede vender a precio de mayoreo/distribuidor
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Aplica a los niveles mayoreo, medio mayoreo y distribuidor en ventas, apartados y cotizaciones. SUPERADMIN siempre puede.
              </Typography>
              <FormControlLabel
                control={<Checkbox checked={precioNivelUsuario} onChange={(e) => setPrecioNivelUsuario(e.target.checked)} />}
                label="USUARIO"
              />
              <FormControlLabel
                control={<Checkbox checked={precioNivelAdmin} onChange={(e) => setPrecioNivelAdmin(e.target.checked)} />}
                label="ADMIN"
              />
            </Box>
          )}

          {esSuperadmin && (
            <Box sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                Pago a proveedor en efectivo
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Define de qué caja se descuenta un pago en efectivo a proveedores. Los pagos por transferencia o tarjeta nunca afectan caja, y ninguna caja puede quedar con saldo negativo.
              </Typography>
              <TextField
                select
                fullWidth
                label="Pago a proveedor en efectivo sale de"
                value={pagoProveedorCajaModo}
                onChange={(e) => setPagoProveedorCajaModo(e.target.value as 'CAJA_PROPIA' | 'CAJA_ELEGIDA' | 'EXTERNO')}
                helperText="CAJA PROPIA usa el turno abierto de quien registra; CAJA ELEGIDA permite a ADMIN/SUPERADMIN elegir una caja abierta de la sucursal; EXTERNO nunca descuenta de caja."
              >
                <MenuItem value="CAJA_PROPIA">La caja abierta de quien registra (por defecto)</MenuItem>
                <MenuItem value="CAJA_ELEGIDA">Una caja abierta elegida por el administrador</MenuItem>
                <MenuItem value="EXTERNO">Pago externo (nunca se descuenta de caja)</MenuItem>
              </TextField>
            </Box>
          )}

          {esSuperadmin && (
            <Box sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                Precio manual bajo el mínimo y vencimiento de apartados
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Define qué ocurre cuando un precio manual queda debajo del precio mínimo configurado (sin cambiar la regla de bajo costo ni el tope de artículo diverso), y los días propuestos al crear un apartado.
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                  gap: 2,
                }}
              >
                <TextField
                  select
                  fullWidth
                  label="Precio manual bajo el mínimo"
                  value={precioBajoMinimoModo}
                  onChange={(e) => setPrecioBajoMinimoModo(e.target.value as 'AUTORIZACION' | 'BLOQUEAR' | 'PERMITIR')}
                  helperText="AUTORIZACIÓN pide aprobación con motivo; BLOQUEAR impide cobrar a cualquier rol; PERMITIR avisa en el renglón y registra evento en bitácora."
                >
                  <MenuItem value="AUTORIZACION">Pedir autorización con motivo (por defecto)</MenuItem>
                  <MenuItem value="BLOQUEAR">Bloquear venta (nadie puede vender bajo el mínimo)</MenuItem>
                  <MenuItem value="PERMITIR">Permitir con aviso y registro en bitácora</MenuItem>
                </TextField>
                <TextField
                  label="Días de vencimiento de apartados"
                  type="number"
                  value={apartadoDiasVencimiento}
                  onChange={(e) => setApartadoDiasVencimiento(Number(e.target.value || 0))}
                  error={apartadoDiasVencimiento < 1 || apartadoDiasVencimiento > 365 || !Number.isInteger(apartadoDiasVencimiento)}
                  helperText={
                    apartadoDiasVencimiento < 1 || apartadoDiasVencimiento > 365 || !Number.isInteger(apartadoDiasVencimiento)
                      ? 'Debe ser un entero entre 1 y 365 días.'
                      : 'Fecha propuesta automáticamente al crear un apartado (por defecto 30 días).'
                  }
                  slotProps={{ htmlInput: { min: 1, max: 365, step: '1' } }}
                  fullWidth
                />
              </Box>
            </Box>
          )}

          {esSuperadmin && (
            <Box
              sx={{
                p: 2,
                border: '1px solid',
                borderColor: 'warning.main',
                borderRadius: 2,
                bgcolor: 'warning.light',
              }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                Venta por debajo del costo
              </Typography>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={permitirVentaBajoCostoGeneral}
                    onChange={(e) => setPermitirVentaBajoCostoGeneral(e.target.checked)}
                  />
                }
                label="Permitir vender por debajo del costo en ventas, apartados y cotizaciones"
              />
              <Typography variant="caption" color="text.secondary">
                Impacto financiero: permite precios por debajo del costo sin restricción de rol en todos los flujos. No afecta quién puede editar precios manualmente.
              </Typography>
            </Box>
          )}

          {esSuperadmin && (
            <Box
              sx={{
                p: 2,
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 2,
                bgcolor: 'background.default',
              }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
                Autorizaciones automáticas de USUARIO
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                  gap: 2,
                  alignItems: 'center',
                }}
              >
                <FormControlLabel
                  control={<Checkbox checked={permitirCancelacionUsuario} onChange={(e) => setPermitirCancelacionUsuario(e.target.checked)} />}
                  label="Permitir auto-autorización de cancelaciones por USUARIO"
                />
                <TextField
                  label="Monto máximo para cancelación"
                  type="number"
                  value={montoMaxCancelacionUsuario}
                  onChange={(e) => setMontoMaxCancelacionUsuario(Number(e.target.value || 0))}
                  disabled={!permitirCancelacionUsuario}
                  helperText={
                    !permitirCancelacionUsuario
                      ? 'Se habilita al activar la auto-autorización.'
                      : montoMaxCancelacionUsuario <= 0
                        ? 'Sin un monto mayor a 0, la auto-autorización no tendrá efecto.'
                        : 'Monto máximo que un cajero puede auto-autorizar por venta o apartado.'
                  }
                  slotProps={{
                    input: {
                      startAdornment: <InputAdornment position="start">$</InputAdornment>,
                    },
                    formHelperText: {
                      sx: {
                        color:
                          permitirCancelacionUsuario && montoMaxCancelacionUsuario <= 0
                            ? 'warning.dark'
                            : undefined,
                      },
                    },
                    htmlInput: { min: 0, step: '0.01' },
                  }}
                />
                <FormControlLabel
                  control={<Checkbox checked={permitirDevolucionUsuario} onChange={(e) => setPermitirDevolucionUsuario(e.target.checked)} />}
                  label="Permitir auto-autorización de devoluciones por USUARIO"
                />
                <TextField
                  label="Monto máximo para devolución"
                  type="number"
                  value={montoMaxDevolucionUsuario}
                  onChange={(e) => setMontoMaxDevolucionUsuario(Number(e.target.value || 0))}
                  disabled={!permitirDevolucionUsuario}
                  helperText={
                    !permitirDevolucionUsuario
                      ? 'Se habilita al activar la auto-autorización.'
                      : montoMaxDevolucionUsuario <= 0
                        ? 'Sin un monto mayor a 0, la auto-autorización no tendrá efecto.'
                        : 'Monto máximo que un cajero puede auto-autorizar en una devolución.'
                  }
                  slotProps={{
                    input: {
                      startAdornment: <InputAdornment position="start">$</InputAdornment>,
                    },
                    formHelperText: {
                      sx: {
                        color:
                          permitirDevolucionUsuario && montoMaxDevolucionUsuario <= 0
                            ? 'warning.dark'
                            : undefined,
                      },
                    },
                    htmlInput: { min: 0, step: '0.01' },
                  }}
                />
              </Box>
            </Box>
          )}

          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
              Artículo diverso
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                gap: 2,
              }}
            >
              <TextField
                label="Tope por línea"
                type="number"
                value={articuloDiversoTopeLinea}
                onChange={(e) => setArticuloDiversoTopeLinea(Number(e.target.value || 0))}
                helperText="Monto máximo permitido por renglón. Usa 0 para dejarlo sin tope."
                slotProps={{
                  input: {
                    startAdornment: <InputAdornment position="start">$</InputAdornment>,
                  },
                  htmlInput: { min: 0, step: '0.01' },
                }}
              />
              <TextField
                label="Tope acumulado por venta"
                type="number"
                value={articuloDiversoTopeVenta}
                onChange={(e) => setArticuloDiversoTopeVenta(Number(e.target.value || 0))}
                helperText="Suma máxima de artículos diversos dentro del ticket. Usa 0 para dejarlo sin tope."
                slotProps={{
                  input: {
                    startAdornment: <InputAdornment position="start">$</InputAdornment>,
                  },
                  htmlInput: { min: 0, step: '0.01' },
                }}
              />
            </Box>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 3 }}>
          <AsyncButton
            variant="contained"
            onClick={handleSaveReglas}
            disabled={sucursalNoSeleccionada}
            loading={savingReglas}
            loadingText="Guardando..."
            sx={configActionButtonSx}
          >
            Guardar reglas de mostrador
          </AsyncButton>
        </Box>
      </Paper>

      <Paper elevation={0} sx={configPanelSx}>
        <Box sx={configSectionHeaderSx}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
            <Box sx={configIconBadgeSx}>
              <MailOutlineIcon fontSize="small" />
            </Box>
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 800 }}>
                Correo y recuperación
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Configura SMTP para verificación, recuperación de contraseña y avisos automáticos.
              </Typography>
            </Box>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Chip icon={<SettingsSuggestIcon />} label="SMTP" variant="outlined" sx={{ fontWeight: 700 }} />
            <ModuleHelpButton moduleId="correo_recuperacion" />
          </Box>
        </Box>
        <Divider sx={{ mb: 3 }} />

        <Alert severity="info" sx={{ mb: 3 }}>
          Para Gmail usa puerto 587 y una contraseña de aplicación. Evita espacios en la contraseña SMTP.
        </Alert>

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
            gap: 2,
          }}
        >
          <TextField
            label="Servidor SMTP"
            value={smtpHost}
            onChange={(e) => setSmtpHost(e.target.value.trim())}
            helperText="Ej. smtp.gmail.com"
          />
          <TextField
            label="Puerto"
            value={smtpPort}
            onChange={(e) => setSmtpPort(e.target.value.trim())}
            helperText="587 o 465"
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <TextField
            label="Usuario SMTP"
            value={smtpUsuario}
            onChange={(e) => setSmtpUsuario(e.target.value.trim())}
            helperText="Tu correo completo"
          />
          <PasswordField
            label="Contraseña SMTP"
            value={smtpPassword}
            onChange={(e) => setSmtpPassword(e.target.value.replace(/\s+/g, ''))}
            placeholder={smtpPasswordConfigured ? 'Contraseña guardada (dejar vacío para conservar)' : ''}
            helperText={
              smtpPasswordConfigured
                ? 'Ya hay una contraseña guardada. Escribe una nueva solo si deseas reemplazarla.'
                : 'Contraseña de aplicación'
            }
          />
          <TextField
            label="Email remitente"
            value={emailOrigen}
            onChange={(e) => setEmailOrigen(e.target.value.trim())}
            helperText="Correo desde el cual se envían los emails"
          />
          <TextField
            label="Nombre del remitente"
            value={emailNombreRemitente}
            onChange={(e) => setEmailNombreRemitente(e.target.value.trim())}
            helperText="Nombre visible en la bandeja"
          />
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap', mt: 3 }}>
          <AsyncButton
            variant="outlined"
            onClick={handleTestEmail}
            loading={testingEmail}
            loadingText="Probando..."
            sx={configActionButtonSx}
          >
            Probar conexión
          </AsyncButton>
          <AsyncButton
            variant="contained"
            onClick={handleSaveCorreo}
            disabled={sucursalNoSeleccionada}
            loading={savingCorreo}
            loadingText="Guardando..."
            sx={configActionButtonSx}
          >
            Guardar correo
          </AsyncButton>
        </Box>
      </Paper>
    </Box>
  );
}
