import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import {
  AccessTime as AccessTimeIcon,
  Add as AddIcon,
  CalendarToday as CalendarTodayIcon,
  Person as PersonIcon,
  PointOfSale as CorteIcon,
  Remove as RemoveIcon,
  Save as SaveIcon,
  Store as StoreIcon,
} from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { formatMoney, toCents } from '../../utils/money';


interface CajaSesion {
  id: string;
  usuarioId: string;
  sucursalId: string;
  fechaApertura: string;
  montoInicial: number;
  fechaCierre: string | null;
  montoFinalReal: number | null;
  montoEsperado: number;
  estado: 'ABIERTA' | 'CERRADA';
}

interface CajaEstado {
  sesion: CajaSesion;
  ventasEfectivo: number;
  ingresos: number;
  egresos: number;
  montoEsperadoActual: number;
}

const MONEY_PATTERN = /^\d+(\.\d{0,2})?$/;

const parseMoneyInput = (value: string, fieldName: string, allowZero = true) => {
  const normalized = value.trim();
  if (!normalized || !MONEY_PATTERN.test(normalized)) {
    throw new Error(`${fieldName} debe ser un importe válido con máximo 2 decimales.`);
  }

  const amount = Math.round(Number(normalized) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 0 || (!allowZero && amount <= 0)) {
    throw new Error(allowZero ? `${fieldName} no puede ser negativo.` : `${fieldName} debe ser mayor que cero.`);
  }
  return amount;
};

export function CajaView() {
  const { user } = useAuth();
  const [cajaActual, setCajaActual] = useState<CajaEstado | null>(null);
  const [montoInicial, setMontoInicial] = useState('0');
  const [loading, setLoading] = useState(false);
  const [pendingCloseAmount, setPendingCloseAmount] = useState<number | null>(null);
  const { showFeedback } = useFeedback();

  const [openMovimiento, setOpenMovimiento] = useState(false);
  const [tipoMovimiento, setTipoMovimiento] = useState<'INGRESO' | 'EGRESO'>('INGRESO');
  const [montoMovimiento, setMontoMovimiento] = useState('');
  const [motivoMovimiento, setMotivoMovimiento] = useState('');

  const [openCorte, setOpenCorte] = useState(false);
  const [montoFinalReal, setMontoFinalReal] = useState('');

  const diferencia = useMemo(() => {
    if (!cajaActual) return 0;
    return (toCents(Number(montoFinalReal || 0)) - toCents(cajaActual.montoEsperadoActual)) / 100;
  }, [montoFinalReal, cajaActual]);

  const montoInicialValido = MONEY_PATTERN.test(montoInicial.trim() || '0');
  const montoMovimientoValido = MONEY_PATTERN.test(montoMovimiento.trim()) && Number(montoMovimiento) > 0;
  const montoFinalRealValido = MONEY_PATTERN.test(montoFinalReal.trim() || '0');
  const egresoSuperaCaja =
    Boolean(cajaActual) &&
    tipoMovimiento === 'EGRESO' &&
    montoMovimientoValido &&
    toCents(Number(montoMovimiento)) > toCents(cajaActual!.montoEsperadoActual);
  const cierreEnCeroInvalido =
    Boolean(cajaActual) &&
    cajaActual!.montoEsperadoActual > 0 &&
    montoFinalRealValido &&
    Number(montoFinalReal || 0) <= 0;

  const fetchCajaActual = async (active = () => true) => {
    if (!user?.id || !user?.sucursalId) return;
    const data = await invoke<CajaEstado | null>('get_caja_actual', {
      usuarioId: user.id,
      sucursalId: user.sucursalId,
    });
    if (active()) setCajaActual(data);
  };

  useEffect(() => {
    let active = true;
    fetchCajaActual(() => active).catch((error) => console.error('Error al consultar caja actual:', error));
    return () => {
      active = false;
    };
  }, [user?.id, user?.sucursalId]);

  const [elapsed, setElapsed] = useState('');
  useEffect(() => {
    if (!cajaActual?.sesion.fechaApertura) {
      setElapsed('');
      return;
    }
    const update = () => {
      const apertura = new Date(cajaActual.sesion.fechaApertura.replace(' ', 'T'));
      const diff = Date.now() - apertura.getTime();
      if (diff < 0) { setElapsed('0m'); return; }
      const hours = Math.floor(diff / 3600000);
      const minutes = Math.floor((diff % 3600000) / 60000);
      setElapsed(`${hours}h ${minutes}m`);
    };
    update();
    const id = setInterval(update, 30000);
    return () => clearInterval(id);
  }, [cajaActual?.sesion.fechaApertura]);

  const catalogos = useCatalogos();
  const sucursalNombre = useMemo(() => {
    if (!cajaActual) return '—';
    return catalogos.sucursales.find((s) => s.id === cajaActual.sesion.sucursalId)?.nombre || cajaActual.sesion.sucursalId;
  }, [cajaActual, catalogos.sucursales]);

  const abrirCajaLockRef = useRef(false);
  const abrirCajaOperacionIdRef = useRef(crypto.randomUUID());
  const movimientoLockRef = useRef(false);
  const movimientoOperacionIdRef = useRef('');
  const cerrarCajaLockRef = useRef(false);
  const cerrarCajaOperacionIdRef = useRef('');

  const handleAbrirCaja = async () => {
    if (abrirCajaLockRef.current || loading) return;
    if (!user?.id || !user?.sucursalId) return;
    abrirCajaLockRef.current = true;
    setLoading(true);
    try {
      const fondoInicial = parseMoneyInput(montoInicial || '0', 'El fondo inicial');
      const operacionId = abrirCajaOperacionIdRef.current || crypto.randomUUID();
      abrirCajaOperacionIdRef.current = operacionId;
      const data = await invoke<CajaEstado>('abrir_caja', {
        apertura: {
          id: operacionId,
          operacionId,
          usuarioId: user.id,
          sucursalId: user.sucursalId,
          fechaApertura: new Date().toISOString(),
          montoInicial: fondoInicial,
        },
      });
      abrirCajaOperacionIdRef.current = crypto.randomUUID();
      setCajaActual(data);
      showFeedback('Caja abierta correctamente.');
    } catch (error) {
      showFeedback(`Error al abrir caja: ${error}`, 'error');
    } finally {
      abrirCajaLockRef.current = false;
      setLoading(false);
    }
  };

  const handleGuardarMovimiento = async () => {
    if (movimientoLockRef.current || loading) return;
    if (!cajaActual) return;
    movimientoLockRef.current = true;
    setLoading(true);
    try {
      const monto = parseMoneyInput(montoMovimiento, 'El monto del movimiento', false);
      if (
        tipoMovimiento === 'EGRESO' &&
        cajaActual &&
        toCents(monto) > toCents(cajaActual.montoEsperadoActual)
      ) {
        throw new Error(
          `No puedes registrar un egreso mayor al efectivo esperado en caja ($${cajaActual.montoEsperadoActual.toFixed(2)}).`
        );
      }
      const operacionId = movimientoOperacionIdRef.current || crypto.randomUUID();
      movimientoOperacionIdRef.current = operacionId;
      const data = await invoke<CajaEstado>('registrar_movimiento_caja', {
        movimiento: {
          id: operacionId,
          operacionId,
          sesionId: cajaActual.sesion.id,
          tipo: tipoMovimiento,
          monto,
          motivo: motivoMovimiento.trim(),
        },
      });
      movimientoOperacionIdRef.current = '';
      setCajaActual(data);
      setOpenMovimiento(false);
      setMontoMovimiento('');
      setMotivoMovimiento('');
      showFeedback('Movimiento registrado correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar movimiento: ${error}`, 'error');
    } finally {
      movimientoLockRef.current = false;
      setLoading(false);
    }
  };

  const cerrarCajaConMonto = async (montoContado: number) => {
    if (cerrarCajaLockRef.current || loading) return;
    if (!cajaActual) return;
    cerrarCajaLockRef.current = true;
    setLoading(true);
    try {
      const operacionId = cerrarCajaOperacionIdRef.current || crypto.randomUUID();
      cerrarCajaOperacionIdRef.current = operacionId;
      await invoke('cerrar_caja', {
        cierre: {
          sesionId: cajaActual.sesion.id,
          fechaCierre: new Date().toISOString(),
          montoFinalReal: montoContado,
          operacionId,
        },
      });
      cerrarCajaOperacionIdRef.current = '';
      abrirCajaOperacionIdRef.current = crypto.randomUUID();
      setOpenCorte(false);
      setMontoFinalReal('');
      setCajaActual(null);
      setPendingCloseAmount(null);
      showFeedback('Caja cerrada correctamente.');
    } catch (error) {
      showFeedback(`Error al cerrar caja: ${error}`, 'error');
    } finally {
      cerrarCajaLockRef.current = false;
      setLoading(false);
    }
  };

  const handleCerrarCaja = async () => {
    if (cerrarCajaLockRef.current || loading) return;
    if (!cajaActual) return;
    try {
      const montoContado = parseMoneyInput(montoFinalReal || '0', 'El monto contado físicamente');
      if (cajaActual.montoEsperadoActual > 0 && montoContado <= 0) {
        throw new Error('No puedes cerrar la caja en $0.00 cuando el monto esperado es mayor a cero.');
      }
      const diferenciaCierre = (toCents(montoContado) - toCents(cajaActual.montoEsperadoActual)) / 100;
      if (diferenciaCierre !== 0) {
        setPendingCloseAmount(montoContado);
        return;
      }
      await cerrarCajaConMonto(montoContado);
    } catch (error) {
      showFeedback(`Error al cerrar caja: ${error}`, 'error');
    }
  };

  const movimientoDisabled = loading || !motivoMovimiento.trim() || !montoMovimientoValido || egresoSuperaCaja;
  const corteDisabled = loading || !montoFinalRealValido || cierreEnCeroInvalido;
  useDialogHotkeys({
    open: openMovimiento,
    disabled: movimientoDisabled,
    cancelDisabled: loading,
    onConfirm: handleGuardarMovimiento,
    onCancel: () => setOpenMovimiento(false),
  });
  useDialogHotkeys({
    open: openCorte,
    disabled: corteDisabled || pendingCloseAmount !== null,
    cancelDisabled: loading,
    onConfirm: handleCerrarCaja,
    onCancel: () => setOpenCorte(false),
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Caja
        </Typography>
        <ModuleHelpButton moduleId="caja" />
      </Box>

      {!cajaActual ? (
        <Paper elevation={0} sx={{ p: 3, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
          <Typography variant="h6" sx={{ mb: 2, fontWeight: 600 }}>
            Apertura de caja
          </Typography>
          <TextField
            label="Fondo inicial"
            type="number"
            value={montoInicial}
            onChange={(e) => setMontoInicial(e.target.value)}
            fullWidth
            error={!montoInicialValido}
            helperText={!montoInicialValido ? 'Usa un importe válido con máximo 2 decimales.' : ' '}
            sx={{ mb: 2 }}
            slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
          />
          <AsyncButton
            variant="contained"
            onClick={handleAbrirCaja}
            disabled={!montoInicialValido}
            loading={loading}
            loadingText="Abriendo..."
          >
            Abrir caja
          </AsyncButton>
        </Paper>
      ) : (
        <>
          <Paper elevation={0} sx={{ p: 3, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2.5 }}>
              <Typography variant="h6" sx={{ fontWeight: 600 }}>
                Caja abierta
              </Typography>
              <Chip label="Abierta" color="success" size="small" sx={{ borderRadius: '8px', fontWeight: 700 }} />
            </Box>

            <Paper elevation={0} sx={{ p: 2, mb: 2.5, borderRadius: 2, bgcolor: 'action.hover' }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <CalendarTodayIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.2 }}>
                      Apertura
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {new Date(cajaActual.sesion.fechaApertura.replace(' ', 'T')).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                    </Typography>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <AccessTimeIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.2 }}>
                      Tiempo transcurrido
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {elapsed || '—'}
                    </Typography>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <PersonIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.2 }}>
                      Cajero
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {user?.nombre || '—'}
                    </Typography>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <StoreIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.2 }}>
                      Sucursal
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {sucursalNombre}
                    </Typography>
                  </Box>
                </Box>
              </Box>
            </Paper>

            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <Typography>Monto inicial: <strong>{formatMoney(cajaActual.sesion.montoInicial)}</strong></Typography>
              <Typography>Ventas en efectivo: <strong>{formatMoney(cajaActual.ventasEfectivo)}</strong></Typography>
              <Typography>Ingresos: <strong>{formatMoney(cajaActual.ingresos)}</strong></Typography>
              <Typography>Egresos: <strong>{formatMoney(cajaActual.egresos)}</strong></Typography>
            </Box>
            <Typography sx={{ mt: 2, fontWeight: 700, color: 'primary.main', fontSize: '1.1rem' }}>
              Monto esperado: {formatMoney(cajaActual.montoEsperadoActual)}
            </Typography>
          </Paper>

          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Button
              variant="outlined"
              startIcon={<AddIcon />}
              onClick={() => {
                setTipoMovimiento('INGRESO');
                movimientoOperacionIdRef.current = crypto.randomUUID();
                setOpenMovimiento(true);
              }}
            >
              Registrar ingreso
            </Button>
            <Button
              variant="outlined"
              color="warning"
              startIcon={<RemoveIcon />}
              onClick={() => {
                setTipoMovimiento('EGRESO');
                movimientoOperacionIdRef.current = crypto.randomUUID();
                setOpenMovimiento(true);
              }}
            >
              Registrar egreso
            </Button>
            <Button variant="contained" color="error" size="large" startIcon={<CorteIcon />} onClick={() => { cerrarCajaOperacionIdRef.current = crypto.randomUUID(); setOpenCorte(true); }}>
              Corte de caja
            </Button>
          </Box>
        </>
      )}

      <Dialog open={openMovimiento} onClose={loading ? undefined : () => setOpenMovimiento(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{tipoMovimiento === 'INGRESO' ? 'Registrar ingreso' : 'Registrar egreso'}</DialogTitle>
        <DialogContent>
          <TextField
            label="Monto"
            type="number"
            value={montoMovimiento}
            onChange={(e) => setMontoMovimiento(e.target.value)}
            error={(Boolean(montoMovimiento) && !montoMovimientoValido) || egresoSuperaCaja}
            helperText={
              egresoSuperaCaja
                ? `El egreso no puede superar el efectivo esperado (${formatMoney(cajaActual?.montoEsperadoActual ?? 0)}).`
                : Boolean(montoMovimiento) && !montoMovimientoValido
                  ? 'Debe ser mayor a 0 y tener máximo 2 decimales.'
                  : ' '
            }
            slotProps={{ htmlInput: { min: 0.01, step: '0.01', inputMode: 'decimal' } }}
          />
          <TextField label="Motivo" value={motivoMovimiento} onChange={(e) => setMotivoMovimiento(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenMovimiento(false)} disabled={loading} color="inherit">Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={handleGuardarMovimiento}
            disabled={movimientoDisabled}
            loading={loading}
            loadingText="Guardando..."
            startIcon={<SaveIcon />}
          >
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={openCorte} onClose={loading ? undefined : () => setOpenCorte(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ pb: 1 }}>Corte de caja</DialogTitle>
        <DialogContent sx={{ '&&': { pt: 2.5 }, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <TextField label="Monto esperado" value={formatMoney(cajaActual?.montoEsperadoActual ?? 0)} disabled />
          <TextField
            label="Monto contado físicamente"
            type="number"
            value={montoFinalReal}
            onChange={(e) => setMontoFinalReal(e.target.value)}
            error={(Boolean(montoFinalReal) && !montoFinalRealValido) || cierreEnCeroInvalido}
            helperText={
              cierreEnCeroInvalido
                ? 'No puedes cerrar en $0.00 si el monto esperado es mayor a cero.'
                : Boolean(montoFinalReal) && !montoFinalRealValido
                  ? 'Usa un importe válido con máximo 2 decimales.'
                  : ' '
            }
            slotProps={{ htmlInput: { min: 0, step: '0.01', inputMode: 'decimal' } }}
          />
          <TextField
            label={
              diferencia < 0
                ? 'Faltante'
                : diferencia > 0
                  ? 'Sobrante'
                  : 'Diferencia'
            }
            value={`${diferencia >= 0 ? '+' : ''}${formatMoney(diferencia)}`}
            disabled
            helperText={
              diferencia > 0 && cajaActual?.montoEsperadoActual != null && cajaActual.montoEsperadoActual < 0
                ? 'La caja esperaba un déficit; el conteo confirma que no hay faltante.'
                : undefined
            }
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenCorte(false)} disabled={loading} color="inherit">Cancelar</Button>
          <AsyncButton
            variant="contained"
            color="error"
            onClick={handleCerrarCaja}
            disabled={corteDisabled}
            loading={loading}
            loadingText="Cerrando..."
            startIcon={<CorteIcon />}
          >
            Cerrar turno
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <ConfirmActionDialog
        open={pendingCloseAmount !== null}
        title="Confirmar corte con diferencia"
        message={
          diferencia < 0
            ? `La caja cerrará con un faltante de ${formatMoney(Math.abs(diferencia))}. ¿Confirmas el corte?`
            : diferencia > 0 && cajaActual?.montoEsperadoActual != null && cajaActual.montoEsperadoActual < 0
              ? `La caja cerrará con un sobrante de ${formatMoney(diferencia)}. El monto esperado era negativo (${formatMoney(cajaActual.montoEsperadoActual)}) porque se registraron más egresos que ingresos en efectivo; el conteo real supera ese esperado. ¿Confirmas el corte?`
              : `La caja cerrará con un sobrante de ${formatMoney(diferencia)}. ¿Confirmas el corte?`
        }
        confirmText="Confirmar corte"
        confirmColor={diferencia < 0 ? 'error' : 'warning'}
        loading={loading}
        onCancel={() => setPendingCloseAmount(null)}
        onConfirm={() => {
          if (pendingCloseAmount !== null) return cerrarCajaConMonto(pendingCloseAmount);
        }}
      />
    </Box>
  );
}
