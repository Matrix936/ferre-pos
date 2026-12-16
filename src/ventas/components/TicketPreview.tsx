import { Box, Divider, Paper, Typography } from '@mui/material';
import logoDefecto from '../../images/logoDefecto.png';
import { ivaLabel, splitIvaIncluded } from '../../utils/iva';

interface TicketVenta {
  id: string;
  folio?: string;
  fecha: string;
  total: number;
  metodoPago: string;
  efectivoRecibido?: number | null;
  cambioEntregado?: number | null;
  estado: string;
  sucursalNombre: string;
  usuarioNombre: string;
}

interface TicketDetalle {
  id: string;
  descripcion: string;
  marca: string;
  unidad?: string;
  cantidad: number;
  precioVentaPactado: number;
  descuentoAplicado?: number;
  cantidadDevuelta?: number;
}

interface TicketPreviewProps {
  venta: TicketVenta;
  detalles: TicketDetalle[];
  cliente?: string;
  descuento?: number;
  empresaNombre?: string;
  rfc?: string;
  regimenFiscal?: string;
  codigoPostal?: string;
  telefono?: string;
  direccion?: string;
  logoSrc?: string;
  mostrarSubtotalIva?: boolean;
  ivaPorcentaje?: number;
  anticipoTotal?: number;
  saldoPendiente?: number;
  fechaVencimiento?: string | null;
}

import { formatMoney } from '../../utils/money';

const ticketFont = "'Courier New', Courier, monospace";
const CREDIT_NOTICE =
  'AVISO DE CRÉDITO: Este comprobante expira a los 30 días naturales de su expedición. Pasada la fecha límite de pago, se aplicará una penalización de interés moratorio mensual sobre el saldo pendiente. ';

function DashedDivider() {
  return <Divider sx={{ my: 1.25, borderStyle: 'dashed', borderColor: 'grey.500' }} />;
}

function TicketRow({ left, right, bold = false }: { left: string; right: string; bold?: boolean }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5 }}>
      <Typography component="span" sx={{ fontFamily: ticketFont, fontSize: '13px', fontWeight: bold ? 700 : 400, minWidth: 0 }}>
        {left}
      </Typography>
      <Typography
        component="span"
        sx={{ fontFamily: ticketFont, fontSize: '13px', fontWeight: bold ? 700 : 400, textAlign: 'right', ml: 'auto', flexShrink: 0 }}
      >
        {right}
      </Typography>
    </Box>
  );
}

function formatQuantity(value: number) {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(3).replace(/\.?0+$/, '');
}

function formatQuantityWithUnit(value: number, unidad?: string) {
  const cleanUnit = unidad?.trim();
  return cleanUnit ? `${formatQuantity(value)} ${cleanUnit}` : formatQuantity(value);
}

export function TicketPreview({
  venta,
  detalles,
  cliente,
  descuento,
  empresaNombre = 'FERRETERIA',
  rfc = '',
  telefono = '',
  direccion = '',
  logoSrc = logoDefecto,
  mostrarSubtotalIva = true,
  ivaPorcentaje = 16,
  anticipoTotal,
  saldoPendiente,
  fechaVencimiento,
}: TicketPreviewProps) {
  const total = venta.total;
  const { subtotal: subtotalSinIva, iva } = splitIvaIncluded(total, ivaPorcentaje);
  const descuentoCalculado =
    typeof descuento === 'number'
      ? descuento
      : detalles.reduce((acc, item) => acc + ((item.descuentoAplicado ?? 0) * item.cantidad), 0);
  const importeBruto = total + descuentoCalculado;
  const isCredito = venta.metodoPago.toUpperCase() === 'CREDITO';
  const isEfectivo = venta.metodoPago.toUpperCase() === 'EFECTIVO';
  const isApartado = venta.metodoPago.toUpperCase() === 'APARTADO';
  const anticipoApartado = anticipoTotal ?? 0;
  const saldoApartado = saldoPendiente ?? 0;
  const mostrarAnticipoApartado = anticipoApartado > 0;
  const mostrarSaldoApartado = saldoApartado > 0;
  const efectivoRecibido = typeof venta.efectivoRecibido === 'number' ? venta.efectivoRecibido : total;
  const cambioEntregado =
    typeof venta.cambioEntregado === 'number' ? venta.cambioEntregado : Math.max(efectivoRecibido - total, 0);

  return (
    <Paper
      elevation={8}
      sx={{
        width: '100%',
        maxWidth: 380,
        mx: 'auto',
        p: 2.25,
        bgcolor: 'background.paper',
        color: 'text.primary',
        border: '1px solid',
        borderColor: 'grey.300',
        boxShadow: '0 16px 35px rgba(15, 23, 42, 0.16)',
        fontFamily: ticketFont,
      }}
    >
      <Box sx={{ display: 'flex', justifyContent: 'center', mb: 1 }}>
        <Box
          component="img"
          src={logoSrc}
          alt="Logo"
          sx={{ maxWidth: 92, maxHeight: 64, objectFit: 'contain' }}
        />
      </Box>

      <Box sx={{ textAlign: 'center' }}>
        <Typography sx={{ fontFamily: ticketFont, fontSize: '15px', fontWeight: 700 }}>
          {empresaNombre}
        </Typography>
        <Typography sx={{ fontFamily: ticketFont, fontSize: '12px' }}>RFC: {rfc || 'SIN RFC CONFIGURADO'}</Typography>
        <Typography sx={{ fontFamily: ticketFont, fontSize: '12px' }}>{venta.sucursalNombre}</Typography>
        <Typography sx={{ fontFamily: ticketFont, fontSize: '12px' }}>
          FOLIO: {(venta.folio || venta.id.slice(0, 8)).toUpperCase()}
        </Typography>
      </Box>

      <DashedDivider />

      <TicketRow left="Fecha" right={new Date(venta.fecha).toLocaleString()} />
      <TicketRow left="Cajero" right={venta.usuarioNombre} />
      {cliente && <TicketRow left="Cliente" right={cliente} />}
      <TicketRow left="Pago" right={venta.metodoPago} />
      <TicketRow left="Estado" right={venta.estado} />

      <DashedDivider />

      {detalles.map((item) => {
        const importe = item.cantidad * item.precioVentaPactado;
        return (
          <Box key={item.id} sx={{ mb: 1 }}>
            <Typography sx={{ fontFamily: ticketFont, fontSize: '13px', fontWeight: 700, lineHeight: 1.25 }}>
              {item.descripcion.toUpperCase()}
            </Typography>
            {item.marca && (
              <Typography sx={{ fontFamily: ticketFont, fontSize: '11px', color: 'text.secondary' }}>
                {item.marca.toUpperCase()}
              </Typography>
            )}
            <TicketRow left={`${formatQuantityWithUnit(item.cantidad, item.unidad?.toUpperCase())} x ${formatMoney(item.precioVentaPactado)}`} right={formatMoney(importe)} />
            {item.cantidadDevuelta !== undefined && item.cantidadDevuelta > 0 && (
              <Typography sx={{ fontFamily: ticketFont, fontSize: '11px', color: 'success.main', fontWeight: 600 }}>
                Devuelto: {formatQuantityWithUnit(item.cantidadDevuelta, item.unidad?.toUpperCase())}
              </Typography>
            )}
          </Box>
        );
      })}

      <DashedDivider />

      {descuentoCalculado > 0 && (
        <>
          <TicketRow left="Importe" right={formatMoney(importeBruto)} />
          <TicketRow left="Descuento" right={`-${formatMoney(descuentoCalculado)}`} />
        </>
      )}
      {mostrarSubtotalIva && (
        <>
          <TicketRow left="Subtotal (sin IVA)" right={formatMoney(subtotalSinIva)} />
          <TicketRow left={ivaLabel(ivaPorcentaje)} right={formatMoney(iva)} />
        </>
      )}
      <Box sx={{ mt: 1 }}>
        <TicketRow left="TOTAL" right={formatMoney(total)} bold />
      </Box>
      {isApartado && (
        <Box sx={{ mt: 1 }}>
          {mostrarAnticipoApartado && (
            <TicketRow left="Pago recibido" right={formatMoney(anticipoApartado)} />
          )}
          {mostrarSaldoApartado && (
            <TicketRow left="Saldo pendiente" right={formatMoney(saldoApartado)} bold />
          )}
          {mostrarSaldoApartado && fechaVencimiento && (
            <TicketRow
              left="Vence"
              right={new Date(fechaVencimiento).toLocaleDateString()}
            />
          )}
        </Box>
      )}
      {isEfectivo && (
        <Box sx={{ mt: 1 }}>
          <TicketRow left="Efectivo recibido" right={formatMoney(efectivoRecibido)} />
          <TicketRow left="Cambio" right={formatMoney(cambioEntregado)} bold />
        </Box>
      )}

      <DashedDivider />

      {isCredito && (
        <>
          <Box sx={{ my: 2.5, p: 1, border: '1px dashed #000' }}>
            <Typography sx={{ fontSize: '11px', textAlign: 'justify', fontFamily: 'monospace', lineHeight: 1.35 }}>
              {CREDIT_NOTICE}
            </Typography>
          </Box>
          <Box sx={{ mt: 4, mb: 2, textAlign: 'center' }}>
            <Typography sx={{ fontFamily: ticketFont, fontSize: '13px', whiteSpace: 'pre-line', lineHeight: 1.25 }}>
              {'__________________________________\n       Firma de Conformidad'}
            </Typography>
          </Box>
        </>
      )}

      <Typography sx={{ fontFamily: ticketFont, fontSize: '11px', textAlign: 'center', mb: 1 }}>
        Este ticket forma parte de la venta global del día.
      </Typography>

      <Typography sx={{ fontFamily: ticketFont, fontSize: '13px', textAlign: 'center', fontWeight: 700 }}>
        ¡Gracias por su compra!
      </Typography>
      {(direccion || telefono) && (
        <Box sx={{ mt: 1.25 }}>
          {direccion && (
            <Typography sx={{ fontFamily: ticketFont, fontSize: '11px', textAlign: 'center', lineHeight: 1.25 }}>
              {direccion}
            </Typography>
          )}
          {telefono && (
            <Typography sx={{ fontFamily: ticketFont, fontSize: '11px', textAlign: 'center', lineHeight: 1.25 }}>
              Tel.: {telefono}
            </Typography>
          )}
        </Box>
      )}
    </Paper>
  );
}
