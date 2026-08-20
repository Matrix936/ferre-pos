import { useState, useEffect } from 'react';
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
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useAuth } from '../../auth/context/AuthContext';
import { useFeedback } from '../../shared/hooks/useFeedback';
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
  permitirDevolucionUsuario: boolean;
  montoMaxDevolucionUsuario: number;
  permitirCancelacionUsuario: boolean;
  montoMaxCancelacionUsuario: number;
  smtpHost: string;
  smtpPort: string;
  smtpUsuario: string;
  smtpPassword: string;
  emailOrigen: string;
  emailNombreRemitente: string;
  updatedAt: string;
}

export function GeneralConfigView() {
  const { sucursales } = useCatalogos();
  const { user } = useAuth();
  const { showFeedback } = useFeedback();

  const esSuperadmin = user?.role === 'SUPERADMIN';
  const [sucursalId, setSucursalId] = useState(user?.sucursalId ?? '');
  const [mayoreoGlobal, setMayoreoGlobal] = useState(0);
  const [stockMinimoDefault, setStockMinimoDefault] = useState(5);
  const [ivaPorcentaje, setIvaPorcentaje] = useState(16);
  const [articuloDiversoTopeLinea, setArticuloDiversoTopeLinea] = useState(0);
  const [articuloDiversoTopeVenta, setArticuloDiversoTopeVenta] = useState(0);
  const [promocionesAcumulables, setPromocionesAcumulables] = useState(false);
  const [permitirPrecioManualTodos, setPermitirPrecioManualTodos] = useState(true);
  const [permitirDevolucionUsuario, setPermitirDevolucionUsuario] = useState(false);
  const [montoMaxDevolucionUsuario, setMontoMaxDevolucionUsuario] = useState(0);
  const [permitirCancelacionUsuario, setPermitirCancelacionUsuario] = useState(false);
  const [montoMaxCancelacionUsuario, setMontoMaxCancelacionUsuario] = useState(0);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUsuario, setSmtpUsuario] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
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
    permitirCancelacionUsuario,
    montoMaxCancelacionUsuario: Math.max(0, Number(montoMaxCancelacionUsuario || 0)),
    permitirDevolucionUsuario,
    montoMaxDevolucionUsuario: Math.max(0, Number(montoMaxDevolucionUsuario || 0)),
    articuloDiversoTopeLinea: Math.max(0, Number(articuloDiversoTopeLinea || 0)),
    articuloDiversoTopeVenta: Math.max(0, Number(articuloDiversoTopeVenta || 0)),
  });

  const buildCorreoPayload = () => ({
    sucursalId,
    smtpHost: smtpHost || null,
    smtpPort: smtpPort || null,
    smtpUsuario: smtpUsuario || null,
    smtpPassword: smtpPassword || null,
    emailOrigen: emailOrigen || null,
    emailNombreRemitente: emailNombreRemitente || null,
  });

  const loadConfig = () => {
    if (!sucursalId) return;
    setLoading(true);
    invoke<ConfigGeneral>('get_configuracion_general', { sucursalId })
      .then((config) => {
        setMayoreoGlobal(config.mayoreoGlobal);
        setStockMinimoDefault(Number(config.stockMinimoDefault || 5));
        setIvaPorcentaje(Number(config.ivaPorcentaje ?? 16));
        setArticuloDiversoTopeLinea(Number(config.articuloDiversoTopeLinea || 0));
        setArticuloDiversoTopeVenta(Number(config.articuloDiversoTopeVenta || 0));
        setPromocionesAcumulables(Boolean(config.promocionesAcumulables));
        setPermitirPrecioManualTodos(config.permitirPrecioManualTodos !== false);
        setPermitirDevolucionUsuario(Boolean(config.permitirDevolucionUsuario));
        setMontoMaxDevolucionUsuario(Number(config.montoMaxDevolucionUsuario || 0));
        setPermitirCancelacionUsuario(Boolean(config.permitirCancelacionUsuario));
        setMontoMaxCancelacionUsuario(Number(config.montoMaxCancelacionUsuario || 0));
        setSmtpHost(config.smtpHost || 'smtp.gmail.com');
        setSmtpPort(config.smtpPort || '587');
        setSmtpUsuario(config.smtpUsuario || '');
        setSmtpPassword(config.smtpPassword || '');
        setEmailOrigen(config.emailOrigen || '');
        setEmailNombreRemitente(config.emailNombreRemitente || '');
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
      await invoke('guardar_configuracion_general', {
        config: buildCorreoPayload(),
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
                Define qué sucursal representa este equipo y sobre qué sucursal estás editando reglas globales.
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
                Elige la sucursal cuyos parámetros comerciales editas; los valores iniciales se usan al crear inventario nuevo en esa sucursal.
              </Typography>
            </Box>

            {esSuperadmin ? (
              <FormControl fullWidth>
                <InputLabel>Sucursal a configurar</InputLabel>
                <Select
                  value={sucursalId}
                  label="Sucursal a configurar"
                  onChange={(e) => setSucursalId(e.target.value)}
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
              />
            )}

            <TextField
              label="Cantidad mínima de mayoreo"
              type="number"
              value={mayoreoGlobal}
              onChange={(e) => setMayoreoGlobal(Number(e.target.value || 0))}
              helperText="Respaldo cuando el producto no tiene umbral propio."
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
          <TextField
            label="Contraseña SMTP"
            type="password"
            value={smtpPassword}
            onChange={(e) => setSmtpPassword(e.target.value.replace(/\s+/g, ''))}
            helperText="Contraseña de aplicación"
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
