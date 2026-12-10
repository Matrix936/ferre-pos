import { useState, useEffect } from 'react';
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

import { formatMoney, parseMoneyInput } from '../../utils/money';

const fmtMoney = (v: number) => formatMoney(v);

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
  const { showFeedback } = useFeedback();

  const montoNumerico = parseMoneyInput(monto);
  const montoValido = !isNaN(montoNumerico) && montoNumerico > 0 && montoNumerico <= saldoPendiente;

  const handleSubmit = async () => {
    if (!montoValido || loading) return;
    setLoading(true);
    try {
      await invoke('registrar_pago_compra', {
        input: {
          compraId,
          monto: montoNumerico,
          metodoPago,
          afectaCaja: saleDeCaja,
        },
      });
      onPagoRegistrado();
      onClose();
    } catch (error) {
      showFeedback(`Error al registrar pago: ${error}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setMonto(String(saldoPendiente));
      setMetodoPago('Efectivo');
      setSaleDeCaja(true);
    }
  }, [open, saldoPendiente]);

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
