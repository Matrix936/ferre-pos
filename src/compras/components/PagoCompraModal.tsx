import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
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

interface PagoCompraModalProps {
  open: boolean;
  onClose: () => void;
  onPagoRegistrado: () => void;
  compraId: string;
  proveedorNombre: string;
  total: number;
  totalPagado: number;
  saldoPendiente: number;
}

import { formatMoney, parseMoneyInput, toCents } from '../../utils/money';

const fmtMoney = (v: number) => formatMoney(v);

// OT-035: los pagos en efectivo por encima de este monto piden confirmación con el monto.
const UMBRAL_CONFIRMACION_EFECTIVO_CENTAVOS = 500_000;

export function PagoCompraModal({
  open,
  onClose,
  onPagoRegistrado,
  compraId,
  proveedorNombre,
  total,
  totalPagado,
  saldoPendiente,
}: PagoCompraModalProps) {
  const [monto, setMonto] = useState('');
  const [metodoPago, setMetodoPago] = useState('Efectivo');
  const [saleDeCaja, setSaleDeCaja] = useState(true);
  const [loading, setLoading] = useState(false);
  const submitLockRef = useRef(false);
  const operacionIdRef = useRef('');
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();

  const montoNumerico = parseMoneyInput(monto);
  const montoValido = !isNaN(montoNumerico) && montoNumerico > 0 && montoNumerico <= saldoPendiente;

  const handleSubmit = async () => {
    if (submitLockRef.current || !montoValido || loading) return;
    submitLockRef.current = true;
    try {
      if (metodoPago === 'Efectivo' && toCents(montoNumerico) > UMBRAL_CONFIRMACION_EFECTIVO_CENTAVOS) {
        const confirmed = await confirmAction({
          title: 'Confirmar pago en efectivo',
          message: saleDeCaja
            ? `Vas a registrar un pago en efectivo de ${fmtMoney(montoNumerico)} a ${proveedorNombre}, que sale de tu caja. ¿Continuar?`
            : `Vas a registrar un pago externo en efectivo de ${fmtMoney(montoNumerico)} a ${proveedorNombre} (no sale de caja). ¿Continuar?`,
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
          afectaCaja: saleDeCaja,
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
    if (open) {
      // OT-035 (QA-53): el monto no se precarga con el saldo total; el usuario lo captura.
      setMonto('');
      setMetodoPago('Efectivo');
      setSaleDeCaja(true);
      operacionIdRef.current = crypto.randomUUID();
    }
  }, [open]);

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
        <FormControlLabel
          control={<Switch checked={saleDeCaja} onChange={(e) => setSaleDeCaja(e.target.checked)} />}
          label="¿El pago sale de caja?"
        />
        <Typography variant="caption" color="text.secondary" sx={{ mt: -1.5 }}>
          {saleDeCaja
            ? 'Se descuenta del efectivo de tu caja. Si sale de otra fuente, desactívalo para registrarlo como pago externo.'
            : 'Pago externo: no se descuenta de tu caja.'}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={loading}>Cancelar</Button>
        <AsyncButton
          variant="contained"
          onClick={handleSubmit}
          disabled={!montoValido}
          loading={loading}
          loadingText="Registrando..."
        >
          Registrar pago
        </AsyncButton>
      </DialogActions>
    </Dialog>
  );
}
