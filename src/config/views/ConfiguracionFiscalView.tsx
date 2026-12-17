import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Box, Divider, FormControlLabel, MenuItem, Paper, Switch, TextField, Typography } from '@mui/material';
import { Business as BusinessIcon, Save as SaveIcon } from '@mui/icons-material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { configActionButtonSx, configIconBadgeSx, configPanelSx, configSectionHeaderSx } from '../components/configSectionStyles';
import { useAuth } from '../../auth/context/AuthContext';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface EmpresaConfigFiscal {
  rfc: string;
  razonSocial: string;
  regimenFiscal: string;
  registroPatronal?: string | null;
  capturaCostoBase?: 'CON_IVA' | 'SIN_IVA';
  acreditaIva?: boolean;
  passwordMinAdmin?: number;
  passwordRequiereLetraNumeroAdmin?: boolean;
  passwordMinUsuario?: number;
  actualizadoAt: string;
}

interface SatCatalogItem {
  codigo: string;
  descripcion: string;
}

const RFC_SAT_PATTERN = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

export function ConfiguracionFiscalView() {
  const { user } = useAuth();
  const { confirmAction } = useConfirm();
  const { showFeedback } = useFeedback();
  const [rfc, setRfc] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [regimenFiscal, setRegimenFiscal] = useState('');
  const [registroPatronal, setRegistroPatronal] = useState('');
  const [capturaCostoBase, setCapturaCostoBase] = useState<'CON_IVA' | 'SIN_IVA'>('CON_IVA');
  const [acreditaIva, setAcreditaIva] = useState(true);
  const [passwordMinAdmin, setPasswordMinAdmin] = useState(8);
  const [passwordRequiereLetraNumeroAdmin, setPasswordRequiereLetraNumeroAdmin] = useState(true);
  const [passwordMinUsuario, setPasswordMinUsuario] = useState(6);
  const [regimenesFiscales, setRegimenesFiscales] = useState<SatCatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const isSuperadmin = user?.role === 'SUPERADMIN';

  useEffect(() => {
    let active = true;
    Promise.all([
      invoke<EmpresaConfigFiscal | null>('get_empresa_config'),
      invoke<SatCatalogItem[]>('get_regimenes_fiscales_sat'),
    ])
      .then(([config, regimenes]) => {
        if (!active) return;
        setRegimenesFiscales(regimenes);
        if (!config) return;
        setRfc((config.rfc || '').replace(/\s+/g, '').toUpperCase());
        setRazonSocial(config.razonSocial || '');
        setRegimenFiscal((config.regimenFiscal || '').trim());
        setRegistroPatronal(config.registroPatronal || '');
        setCapturaCostoBase(config.capturaCostoBase === 'SIN_IVA' ? 'SIN_IVA' : 'CON_IVA');
        setAcreditaIva(config.acreditaIva ?? true);
        setPasswordMinAdmin(Number(config.passwordMinAdmin ?? 8));
        setPasswordRequiereLetraNumeroAdmin(config.passwordRequiereLetraNumeroAdmin ?? true);
        setPasswordMinUsuario(Number(config.passwordMinUsuario ?? 6));
      })
      .catch((err) => {
        if (!active) return;
        console.error('Error al cargar configuración fiscal:', err);
        showFeedback(`Error al cargar configuración fiscal: ${String(err)}`, 'error');
      });
    return () => {
      active = false;
    };
  }, [showFeedback]);

  const rfcLimpio = rfc.replace(/\s+/g, '').toUpperCase();
  const rfcValido = RFC_SAT_PATTERN.test(rfcLimpio);
  const rfcInvalido = rfcLimpio.length > 0 && !rfcValido;
  const regimenValido = regimenesFiscales.some((item) => item.codigo === regimenFiscal);
  const regimenInvalido = regimenFiscal.trim().length > 0 && regimenesFiscales.length > 0 && !regimenValido;
  const minAdminPiso = passwordRequiereLetraNumeroAdmin ? 8 : 6;
  const passwordMinAdminInvalido = !Number.isInteger(passwordMinAdmin) || passwordMinAdmin < minAdminPiso;
  const passwordMinUsuarioInvalido = !Number.isInteger(passwordMinUsuario) || passwordMinUsuario < 6;
  const passwordPolicyInvalida = isSuperadmin && (passwordMinAdminInvalido || passwordMinUsuarioInvalido);

  const handleSave = async () => {
    const confirmed = await confirmAction({
      title: 'Guardar configuración fiscal',
      message: 'Estos datos se usarán como emisor en los payloads de facturación. ¿Confirmas guardar los cambios?',
      confirmText: 'Guardar',
      confirmColor: 'primary',
    });
    if (!confirmed) return;

    setLoading(true);
    try {
      await invoke<EmpresaConfigFiscal>('guardar_empresa_config', {
        config: {
          rfc: rfc.trim().toUpperCase(),
          razonSocial: razonSocial.trim(),
          regimenFiscal: regimenFiscal.trim(),
          registroPatronal: registroPatronal.trim() || null,
          capturaCostoBase,
          acreditaIva,
          passwordMinAdmin,
          passwordRequiereLetraNumeroAdmin,
          passwordMinUsuario,
          actualizadoAt: new Date().toISOString(),
        },
      });
      showFeedback('Configuración fiscal guardada correctamente.', 'success');
    } catch (err) {
      showFeedback(String(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Paper elevation={0} sx={configPanelSx}>
      <Box sx={configSectionHeaderSx}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Box sx={configIconBadgeSx}>
            <BusinessIcon fontSize="small" />
          </Box>
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              Configuración fiscal del emisor
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Datos fiscales globales usados para pre-facturación CFDI.
            </Typography>
          </Box>
        </Box>
      </Box>
      <Divider sx={{ mb: 3 }} />

      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        <TextField
          label="RFC"
          value={rfc}
          onChange={(e) => setRfc(e.target.value.replace(/\s+/g, '').toUpperCase().slice(0, 13))}
          required
          error={rfcInvalido}
          helperText={rfcInvalido ? 'Formato SAT inválido (12 caracteres moral o 13 física, ej. ABC010101AB1).' : 'Mayúsculas y sin espacios (12 o 13 caracteres)'}
          slotProps={{ htmlInput: { maxLength: 13 } }}
        />
        <TextField
          select
          label="Régimen fiscal"
          value={regimenValido ? regimenFiscal : ''}
          onChange={(e) => setRegimenFiscal(e.target.value)}
          required
          error={regimenInvalido}
          helperText={
            regimenInvalido
              ? `El régimen "${regimenFiscal}" no está en el catálogo SAT vigente; selecciona uno válido.`
              : 'Catálogo oficial SAT c_RegimenFiscal'
          }
        >
          {regimenesFiscales.map((regimen) => (
            <MenuItem key={regimen.codigo} value={regimen.codigo}>
              {regimen.codigo} - {regimen.descripcion}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          label="Razón social"
          value={razonSocial}
          onChange={(e) => setRazonSocial(e.target.value)}
          required
          sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}
        />
        <TextField
          label="Registro patronal"
          value={registroPatronal}
          onChange={(e) => setRegistroPatronal(e.target.value)}
          sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}
        />
        {isSuperadmin && (
          <>
            <Divider sx={{ gridColumn: { xs: 'auto', md: '1 / -1' }, my: 0.5 }} />
            <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Costos e IVA (regla contable de la empresa)
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Aplica a todas las sucursales. Los costos guardados se normalizan internamente con IVA.
              </Typography>
            </Box>
            <TextField
              select
              label="Captura de costos en compras"
              value={capturaCostoBase}
              onChange={(e) => setCapturaCostoBase(e.target.value === 'SIN_IVA' ? 'SIN_IVA' : 'CON_IVA')}
              helperText="Define si el costo manual en Compras se captura con IVA incluido o sin IVA (se convierte al guardar)."
            >
              <MenuItem value="CON_IVA">Con IVA incluido</MenuItem>
              <MenuItem value="SIN_IVA">Sin IVA (se agrega IVA al total)</MenuItem>
            </TextField>
            <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={acreditaIva}
                    onChange={(e) => setAcreditaIva(e.target.checked)}
                  />
                }
                label="La empresa acredita el IVA de sus compras"
              />
              <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                {acreditaIva
                  ? 'Sí (régimen general): Rentabilidad, margen e inventario comparan venta sin IVA contra costo sin IVA.'
                  : 'No: el IVA pagado en compras forma parte del costo efectivo al calcular utilidad, margen y bloqueo bajo costo.'}
              </Typography>
            </Box>

            <Divider sx={{ gridColumn: { xs: 'auto', md: '1 / -1' }, my: 0.5 }} />
            <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Política de contraseñas (regla de la empresa)
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Aplica al crear usuarios, cambiar contraseña en Mi perfil y recuperación por token. Pisos de seguridad: mínimo 6 caracteres para cualquier rol y mínimo 8 para ADMIN/SUPERADMIN cuando se exige letra y número.
              </Typography>
            </Box>
            <TextField
              label="Mínimo de caracteres para ADMIN / SUPERADMIN"
              type="number"
              value={passwordMinAdmin}
              onChange={(e) => setPasswordMinAdmin(Number(e.target.value || 0))}
              error={passwordMinAdminInvalido}
              helperText={
                passwordMinAdminInvalido
                  ? `Debe ser un entero mayor o igual a ${minAdminPiso}.`
                  : `Piso mínimo: ${minAdminPiso} caracteres.`
              }
              slotProps={{ htmlInput: { min: minAdminPiso, max: 64, step: '1' } }}
            />
            <TextField
              label="Mínimo de caracteres para USUARIO"
              type="number"
              value={passwordMinUsuario}
              onChange={(e) => setPasswordMinUsuario(Number(e.target.value || 0))}
              error={passwordMinUsuarioInvalido}
              helperText={
                passwordMinUsuarioInvalido
                  ? 'Debe ser un entero mayor o igual a 6.'
                  : 'Piso mínimo: 6 caracteres.'
              }
              slotProps={{ htmlInput: { min: 6, max: 64, step: '1' } }}
            />
            <Box sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={passwordRequiereLetraNumeroAdmin}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setPasswordRequiereLetraNumeroAdmin(next);
                      if (next && passwordMinAdmin < 8) {
                        setPasswordMinAdmin(8);
                      }
                    }}
                  />
                }
                label="Exigir letras y números en contraseñas de ADMIN / SUPERADMIN"
              />
            </Box>
          </>
        )}
      </Box>

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 3 }}>
        <AsyncButton
          variant="contained"
          startIcon={<SaveIcon />}
          onClick={handleSave}
          disabled={!rfcValido || !razonSocial.trim() || !regimenValido || passwordPolicyInvalida}
          loading={loading}
          loadingText="Guardando..."
          disableElevation
          sx={configActionButtonSx}
        >
          Guardar configuración fiscal
        </AsyncButton>
      </Box>
    </Paper>
  );
}
