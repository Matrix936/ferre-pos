import { MenuItem, TextField, type TextFieldProps } from '@mui/material';

export type Presentacion = 'unidad' | 'inner' | 'master';

interface PresentacionSelectorProps {
  cajaInner: number;
  cajaMaster: number;
  value: Presentacion;
  onChange: (value: Presentacion) => void;
  size?: TextFieldProps['size'];
  sx?: TextFieldProps['sx'];
}

export function PresentacionSelector({
  cajaInner,
  cajaMaster,
  value,
  onChange,
  size,
  sx = { minWidth: 150 },
}: PresentacionSelectorProps) {
  const showInner = cajaInner > 0;
  const showMaster = cajaMaster > 0;

  if (!showInner && !showMaster) return null;

  return (
    <TextField
      select
      size={size}
      value={value}
      onChange={(e) => onChange(e.target.value as Presentacion)}
      sx={sx}
    >
      <MenuItem value="unidad">Unidad</MenuItem>
      {showInner && <MenuItem value="inner">Caja Inner ({cajaInner})</MenuItem>}
      {showMaster && <MenuItem value="master">Caja Master ({cajaMaster})</MenuItem>}
    </TextField>
  );
}

export function calcularCantidadBase(
  cantidad: number,
  presentacion: Presentacion,
  cajaInner: number,
  cajaMaster: number,
): number {
  switch (presentacion) {
    case 'inner':
      return cantidad * cajaInner;
    case 'master':
      return cantidad * cajaMaster;
    default:
      return cantidad;
  }
}

export function labelPresentacion(
  presentacion: Presentacion,
  cajaInner: number,
  cajaMaster: number,
): string {
  switch (presentacion) {
    case 'inner':
      return `Caja Inner (${cajaInner} pzas)`;
    case 'master':
      return `Caja Master (${cajaMaster} pzas)`;
    default:
      return 'Unidad';
  }
}
