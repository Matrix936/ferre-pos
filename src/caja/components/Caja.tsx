import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { Add as AddIcon, Remove as RemoveIcon, PointOfSale as CorteIcon, Save as SaveIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';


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

const toCents = (value: number) => Math.round(value * 100);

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

  const handleAbrirCaja = async () => {
    if (!user?.id || !user?.sucursalId) return;
    setLoading(true);
    try {
      const fondoInicial = parseMoneyInput(montoInicial || '0', 'El fondo inicial');
      const data = await invoke<CajaEstado>('abrir_caja', {
        apertura: {
          id: crypto.randomUUID(),
          usuarioId: user.id,
          sucursalId: user.sucursalId,
          fechaApertura: new Date().toISOString(),
          montoInicial: fondoInicial,
        },
      });
      setCajaActual(data);
      showFeedback('Caja abierta correctamente.');
    } catch (error) {
      showFeedback(`Error al abrir caja: ${error}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleGuardarMovimiento = async () => {
    if (loading) return;
    if (!cajaActual) return;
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
      const data = await invoke<CajaEstado>('registrar_movimiento_caja', {
        movimiento: {
          id: crypto.randomUUID(),
          sesionId: cajaActual.sesion.id,
          tipo: tipoMovimiento,
          monto,
          motivo: motivoMovimiento.trim(),
        },
      });
      setCajaActual(data);
      setOpenMovimiento(false);
      setMontoMovimiento('');
      setMotivoMovimiento('');
      showFeedback('Movimiento registrado correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar movimiento: ${error}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  const cerrarCajaConMonto = async (montoContado: number) => {
    if (loading) return;
    if (!cajaActual) return;
    setLoading(true);
    try {
      await invoke('cerrar_caja', {
        cierre: {
          sesionId: cajaActual.sesion.id,
          fechaCierre: new Date().toISOString(),
          montoFinalReal: montoContado,
        },
      });
      setOpenCorte(false);
      setMontoFinalReal('');
      setCajaActual(null);
      setPendingCloseAmount(null);
      showFeedback('Caja cerrada correctamente.');
    } catch (error) {
      showFeedback(`Error al cerrar caja: ${error}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCerrarCaja = async () => {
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
    disabled: corteDisabled,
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
            <Typography variant="h6" sx={{ mb: 2, fontWeight: 600 }}>
              Caja abierta
            </Typography>
            <Typography>Monto inicial: ${cajaActual.sesion.montoInicial.toFixed(2)}</Typography>
            <Typography>Ventas en efectivo: ${cajaActual.ventasEfectivo.toFixed(2)}</Typography>
            <Typography>Ingresos: ${cajaActual.ingresos.toFixed(2)}</Typography>
            <Typography>Egresos: ${cajaActual.egresos.toFixed(2)}</Typography>
            <Typography sx={{ mt: 1.5, fontWeight: 700, color: 'primary.main' }}>
              Monto esperado: ${cajaActual.montoEsperadoActual.toFixed(2)}
            </Typography>
          </Paper>

          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Button
              variant="outlined"
              startIcon={<AddIcon />}
              onClick={() => {
                setTipoMovimiento('INGRESO');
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
                setOpenMovimiento(true);
              }}
            >
              Registrar egreso
            </Button>
            <Button variant="contained" color="error" size="large" startIcon={<CorteIcon />} onClick={() => setOpenCorte(true)}>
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
                ? `El egreso no puede superar el efectivo esperado ($${cajaActual?.montoEsperadoActual.toFixed(2) || '0.00'}).`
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
          <TextField label="Monto esperado" value={`$${cajaActual?.montoEsperadoActual.toFixed(2) || '0.00'}`} disabled />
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
            label="Diferencia"
            value={`${diferencia >= 0 ? '+' : ''}$${diferencia.toFixed(2)}`}
            disabled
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
        message={`La caja cerrará con una diferencia de ${diferencia >= 0 ? '+' : ''}$${diferencia.toFixed(2)}. ¿Confirmas el corte?`}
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
