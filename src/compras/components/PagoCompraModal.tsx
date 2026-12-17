import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Alert,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  FormControlLabel,
  Switch,
  Typography,
  MenuItem,
} from '@mui/material';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { formatMoney, parseMoneyInput, toCents } from '../../utils/money';

type PagoProveedorCajaModo = 'CAJA_PROPIA' | 'CAJA_ELEGIDA' | 'EXTERNO';

interface CajaAbiertaSucursalOption {
  id: string;
  usuarioId: string;
  usuarioNombre: string;
  fechaApertura: string;
  montoEsperado: number;
}

interface ConfigGeneralModo {
  pagoProveedorCajaModo?: string;
}

interface PagoCompraModalProps {
  open: boolean;
  onClose: () => void;
  onPagoRegistrado: () => void;
  compraId: string;
  sucursalId?: string;
  proveedorNombre: string;
  total: number;
  totalPagado: number;
  saldoPendiente: number;
}

const fmtMoney = (v: number) => formatMoney(v);

// OT-035: los pagos en efectivo por encima de este monto piden confirmación con el monto.
const UMBRAL_CONFIRMACION_EFECTIVO_CENTAVOS = 500_000;

export function PagoCompraModal({
  open,
  onClose,
  onPagoRegistrado,
  compraId,
  sucursalId,
  proveedorNombre,
  total,
  totalPagado,
  saldoPendiente,
}: PagoCompraModalProps) {
  const [monto, setMonto] = useState('');
  const [metodoPago, setMetodoPago] = useState('Efectivo');
  const [saleDeCaja, setSaleDeCaja] = useState(true);
  const [modoCaja, setModoCaja] = useState<PagoProveedorCajaModo>('CAJA_PROPIA');
  const [cajasAbiertas, setCajasAbiertas] = useState<CajaAbiertaSucursalOption[]>([]);
  const [sesionCajaId, setSesionCajaId] = useState('');
  const [cargandoCajas, setCargandoCajas] = useState(false);
  const [loading, setLoading] = useState(false);
  const submitLockRef = useRef(false);
  const operacionIdRef = useRef('');
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  const montoNumerico = parseMoneyInput(monto);
  const montoValido = !isNaN(montoNumerico) && montoNumerico > 0 && montoNumerico <= saldoPendiente;
  const esEfectivo = metodoPago === 'Efectivo';
  const esExternoForzado = modoCaja === 'EXTERNO';
  const afectaCajaEfectivo = !esExternoForzado && esEfectivo && saleDeCaja;
  const requiereElegirCaja = modoCaja === 'CAJA_ELEGIDA' && afectaCajaEfectivo;
  const cajaElegidaValida = !requiereElegirCaja || Boolean(sesionCajaId);

  const handleSubmit = async () => {
    if (submitLockRef.current || !montoValido || !cajaElegidaValida || loading) return;
    submitLockRef.current = true;
    try {
      if (esEfectivo && toCents(montoNumerico) > UMBRAL_CONFIRMACION_EFECTIVO_CENTAVOS) {
        const cajaSeleccionada = cajasAbiertas.find((c) => c.id === sesionCajaId);
        const mensajeConfirmacion = !afectaCajaEfectivo
          ? `Vas a registrar un pago externo en efectivo de ${fmtMoney(montoNumerico)} a ${proveedorNombre} (no sale de caja). ¿Continuar?`
          : modoCaja === 'CAJA_ELEGIDA' && cajaSeleccionada
            ? `Vas a registrar un pago en efectivo de ${fmtMoney(montoNumerico)} a ${proveedorNombre}, que sale de la caja de ${cajaSeleccionada.usuarioNombre}. ¿Continuar?`
            : `Vas a registrar un pago en efectivo de ${fmtMoney(montoNumerico)} a ${proveedorNombre}, que sale de tu caja. ¿Continuar?`;
        const confirmed = await confirmAction({
          title: 'Confirmar pago en efectivo',
          message: mensajeConfirmacion,
          confirmText: `Pagar ${fmtMoney(montoNumerico)}`,
          confirmColor: 'warning',
        });
        if (!confirmed) return;
      }
      setLoading(true);
      const operacionId = operacionIdRef.current || crypto.randomUUID();
      operacionIdRef.current = operacionId;
      await invoke('registrar_pago_compra', {
        input: {
          compraId,
          monto: montoNumerico,
          metodoPago,
          afectaCaja: esExternoForzado ? false : saleDeCaja,
          sesionCajaId: requiereElegirCaja ? sesionCajaId : null,
          operacionId,
        },
      });
      operacionIdRef.current = '';
      onPagoRegistrado();
      onClose();
    } catch (error) {
      showFeedback(`Error al registrar pago: ${error}`, 'error');
    } finally {
      submitLockRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    // OT-035 (QA-53): el monto no se precarga con el saldo total; el usuario lo captura.
    setMonto('');
    setMetodoPago('Efectivo');
    setSaleDeCaja(true);
    setModoCaja('CAJA_PROPIA');
    setCajasAbiertas([]);
    setSesionCajaId('');
    operacionIdRef.current = crypto.randomUUID();

    if (!sucursalId) return () => { active = false; };

    setCargandoCajas(true);
    invoke<ConfigGeneralModo>('get_configuracion_general', { sucursalId })
      .then(async (cfg) => {
        if (!active) return;
        const raw = String(cfg?.pagoProveedorCajaModo ?? 'CAJA_PROPIA').toUpperCase();
        const modo: PagoProveedorCajaModo =
          raw === 'CAJA_ELEGIDA' || raw === 'EXTERNO' ? raw : 'CAJA_PROPIA';
        setModoCaja(modo);
        if (modo === 'EXTERNO') {
          setSaleDeCaja(false);
        } else if (modo === 'CAJA_ELEGIDA') {
          const cajas = await invoke<CajaAbiertaSucursalOption[]>('listar_cajas_abiertas_sucursal', { sucursalId });
          if (!active) return;
          setCajasAbiertas(cajas);
          if (cajas.length === 1) {
            setSesionCajaId(cajas[0].id);
          }
        }
      })
      .catch(() => {
        if (!active) return;
        setModoCaja('CAJA_PROPIA');
      })
      .finally(() => {
        if (active) setCargandoCajas(false);
      });

    return () => {
      active = false;
    };
  }, [open, sucursalId]);

  return (
    <Dialog open={open} onClose={loading ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Registrar pago</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
        <Typography variant="body2" color="text.secondary">
          Proveedor: {proveedorNombre} | Total compra: {fmtMoney(total)} | Pagado: {fmtMoney(totalPagado)} | Pendiente: {fmtMoney(saldoPendiente)}
        </Typography>
        <TextField
          label="Monto"
          type="number"
          value={monto}
          onChange={(e) => setMonto(e.target.value)}
          error={monto !== '' && !montoValido}
          helperText={
            monto !== '' && !montoValido
              ? `Ingresa un monto entre 0.01 y ${fmtMoney(saldoPendiente)}`
              : undefined
          }
          slotProps={{ htmlInput: { min: 0.01, max: saldoPendiente, step: '0.01', inputMode: 'decimal' } }}
          fullWidth
        />
        <TextField
          select
          label="Método de pago"
          value={metodoPago}
          onChange={(e) => setMetodoPago(e.target.value)}
          fullWidth
        >
          <MenuItem value="Efectivo">Efectivo</MenuItem>
          <MenuItem value="Transferencia">Transferencia</MenuItem>
          <MenuItem value="Tarjeta">Tarjeta</MenuItem>
        </TextField>

        {esExternoForzado ? (
          <Typography variant="caption" color="text.secondary">
            Pago externo configurado en la sucursal: los pagos a proveedor en efectivo nunca se descuentan de caja.
          </Typography>
        ) : (
          <>
            <FormControlLabel
              control={<Switch checked={saleDeCaja} onChange={(e) => setSaleDeCaja(e.target.checked)} />}
              label="¿El pago sale de caja?"
            />
            <Typography variant="caption" color="text.secondary" sx={{ mt: -1.5 }}>
              {!esEfectivo
                ? 'Los pagos con transferencia o tarjeta no afectan el efectivo en caja.'
                : saleDeCaja
                  ? modoCaja === 'CAJA_ELEGIDA'
                    ? 'Se descuenta del efectivo de la caja abierta que elijas. Si sale de otra fuente, desactívalo para registrarlo como pago externo.'
                    : 'Se descuenta del efectivo de tu caja. Si sale de otra fuente, desactívalo para registrarlo como pago externo.'
                  : 'Pago externo: no se descuenta de ninguna caja.'}
            </Typography>
          </>
        )}

        {requiereElegirCaja && (
          cajasAbiertas.length === 0 && !cargandoCajas ? (
            <Alert severity="warning">
              No hay cajas abiertas en esta sucursal. Abre una caja o desactiva "¿El pago sale de caja?" para registrarlo como pago externo.
            </Alert>
          ) : (
            <TextField
              select
              label="Caja de origen"
              value={sesionCajaId}
              onChange={(e) => setSesionCajaId(e.target.value)}
              disabled={cargandoCajas}
              helperText="Solo se muestran cajas actualmente abiertas en esta sucursal."
              fullWidth
            >
              {cajasAbiertas.map((caja) => (
                <MenuItem key={caja.id} value={caja.id}>
                  {caja.usuarioNombre} — Efectivo esperado: {fmtMoney(caja.montoEsperado)}
                </MenuItem>
              ))}
            </TextField>
          )
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={loading}>Cancelar</Button>
        <AsyncButton
          variant="contained"
          onClick={handleSubmit}
          disabled={!montoValido || !cajaElegidaValida}
          loading={loading}
          loadingText="Registrando..."
        >
          Registrar pago
        </AsyncButton>
      </DialogActions>
    </Dialog>
  );
}
