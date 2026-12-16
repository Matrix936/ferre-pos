import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  TableBody,
  TableCell,
  TableRow,
  Typography,
} from '@mui/material';
import {
  Visibility as ViewIcon,
  Download as DownloadIcon,
  Cancel as CancelarIcon,
  ShoppingCart as ConvertirIcon,
  Today as VencerIcon,
  RequestQuoteOutlined,
} from '@mui/icons-material';
import { etiquetaClienteMostrador, etiquetaNivelPrecio } from '../../shared/utils/etiquetas';
import { useAuth } from '../../auth/context/AuthContext';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { EmptyState } from '../../shared/components/EmptyState';
import { SearchInput } from '../../shared/components/SearchInput';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';
import { useConfig } from '../../config/context/ConfigContext';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { buildEscposLogoRaster } from '../utils/escposLogo';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { formatMoney } from '../../utils/money';
import { ivaLabel, splitIvaIncluded } from '../../utils/iva';

interface CotizacionRow {
  id: string;
  clienteId: string;
  clienteNombre: string;
  sucursalId: string;
  sucursalNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  fecha: string;
  vigenciaDias: number;
  fechaVencimiento: string;
  estado: string;
  observaciones: string;
  ventaId: string | null;
  folio: string;
  subtotal: number;
  totalCotizacion: number;
  origen: string;
  nombreReferencia: string;
  telefonoReferencia: string;
}

interface CotizacionFull extends CotizacionRow {
  detalles: CotizacionDetalleRow[];
}

interface CotizacionDetalleRow {
  id: string;
  cotizacionId: string;
  productoId: string;
  codigoProveedor: string;
  productoDescripcion: string;
  cantidad: number;
  precioUnitario: number;
  tipoPrecio: string;
  productoCodigo: string;
  productoMarca: string;
  productoUnidad: string;
  precioOriginal: number;
  descuentoUnitario: number;
  descuentoTotal: number;
  promocionId: string;
  promocionNombre: string;
}

interface CotizacionesPage {
  rows: CotizacionRow[];
  total: number;
}

interface PerifericosConfig {
  impresoraTickets: string;
  impresoraEtiquetas: string;
  ticketPaperWidth: number;
  ticketDensity: number;
  ticketLogoWidthDots: number;
  mostrarSubtotalIva: boolean;
  updatedAt: string;
}

interface CotizacionConfigGeneral {
  ivaPorcentaje?: number;
}

interface EmpresaConfigFiscal {
  rfc: string;
  razonSocial: string;
  regimenFiscal: string;
  registroPatronal?: string | null;
  actualizadoAt: string;
}

interface HistorialCotizacionesModalProps {
  open: boolean;
  onClose: () => void;
  sucursalId?: string;
}

const estadosValidos = [
  { value: 'BORRADOR', label: 'Borrador', color: 'default' },
  { value: 'ENVIADA', label: 'Enviada', color: 'info' },
  { value: 'ACEPTADA', label: 'Aceptada', color: 'success' },
  { value: 'VENCIDA', label: 'Vencida', color: 'error' },
  { value: 'CANCELADA', label: 'Cancelada', color: 'error' },
] as const;

// OT-034: folio visible de la venta (primeros 8 caracteres del id, como en el ticket).
const textoYaConvertida = (ventaId?: string | null) =>
  ventaId ? `Ya convertida en la venta ${ventaId.slice(0, 8).toUpperCase()}` : 'Ya convertida en venta';

// OT-034: vencida por fecha con la misma regla del backend (datetime(fecha_vencimiento) < now, en UTC).
const venceAntesDeAhora = (fechaVencimiento?: string | null) => {
  const valor = (fechaVencimiento ?? '').trim();
  if (!valor || /^\d+$/.test(valor)) return false;
  const iso = /[zZ]$|[+-]\d\d:?\d\d$/.test(valor) ? valor : `${valor.replace(' ', 'T')}Z`;
  const fecha = new Date(iso);
  return Number.isFinite(fecha.getTime()) && fecha.getTime() < Date.now();
};

// OT-034: motivo por el que una cotización no se puede precargar en el POS, o null si se puede.
const motivoNoPrecargable = (cot: Pick<CotizacionRow, 'estado' | 'ventaId' | 'fechaVencimiento'>) => {
  if (cot.estado === 'ACEPTADA' || cot.ventaId) return textoYaConvertida(cot.ventaId);
  if (cot.estado === 'CANCELADA') return 'Cotización cancelada';
  if (cot.estado === 'VENCIDA' || venceAntesDeAhora(cot.fechaVencimiento)) return 'Cotización vencida: genera una nueva';
  return null;
};

const isBusinessDate = (value?: string | null) => {
  if (!value || /^\d+$/.test(value.trim())) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.getFullYear() >= 2000;
};

const formatDateSafe = (value?: string | null) => (isBusinessDate(value) ? new Date(value as string).toLocaleDateString() : '-');
const formatDateTimeSafe = (value?: string | null) => (isBusinessDate(value) ? new Date(value as string).toLocaleString() : '-');

export function HistorialCotizacionesModal({ open, onClose, sucursalId }: HistorialCotizacionesModalProps) {
  const { user } = useAuth();
  const { sucursales } = useCatalogos();
  const { logo } = useConfig();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const navigate = useNavigate();
  const [cotizaciones, setCotizaciones] = useState<CotizacionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSizeState] = useState(10);
  const [totalRows, setTotalRows] = useState(0);
  const activeRef = useRef(true);

  const [openDetail, setOpenDetail] = useState(false);
  const [detailCot, setDetailCot] = useState<CotizacionFull | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [reprinting, setReprinting] = useState(false);
  const isSuperAdmin = user?.role === 'SUPERADMIN';
  const detailProductosPager = useLocalPagination(detailCot?.detalles ?? []);

  const getIvaPorcentajeForSucursal = useCallback(async (targetSucursalId?: string | null) => {
    const resolvedSucursalId = targetSucursalId || sucursalId || user?.sucursalId;
    if (!resolvedSucursalId) return 16;
    try {
      const config = await invoke<CotizacionConfigGeneral>('get_configuracion_general', { sucursalId: resolvedSucursalId });
      return Math.min(30, Math.max(0, Number(config.ivaPorcentaje ?? 16)));
    } catch {
      return 16;
    }
  }, [sucursalId, user?.sucursalId]);

  useEffect(() => {
    detailProductosPager.resetPage();
  }, [detailCot?.id]);

  const cargar = useCallback(async (pg = page, ps = pageSize) => {
    setLoading(true);
    try {
      const data = await invoke<CotizacionesPage>('get_cotizaciones', {
        clienteId: null as string | null,
        sucursalId: sucursalId || null,
        search: debouncedSearch.trim() || null,
        page: pg,
        pageSize: ps,
      });
      if (!activeRef.current) return;
      setCotizaciones(data.rows);
      setTotalRows(data.total);
    } catch (e: unknown) {
      if (activeRef.current) showFeedback(`Error al cargar: ${e}`, 'error');
    } finally {
      if (activeRef.current) setLoading(false);
    }
  }, [pageSize, showFeedback, sucursalId, debouncedSearch, page]);

  const prevOpenRef = useRef(false);

  useEffect(() => {
    activeRef.current = true;
    if (open) {
      if (page !== 0 && !prevOpenRef.current) {
        setPage(0);
      } else if (page !== 0 && debouncedSearch.trim()) {
        setPage(0);
      } else {
        cargar(page, pageSize);
      }
    }
    prevOpenRef.current = open;
    return () => { activeRef.current = false; };
  }, [page, pageSize, open, sucursalId, debouncedSearch, cargar]);

  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const fromRow = totalRows === 0 ? 0 : page * pageSize + 1;
  const toRow = Math.min((page + 1) * pageSize, totalRows);

  const abrirDetalle = async (id: string) => {
    setOpenDetail(true);
    setDetailCot(null);
    setLoadingDetail(true);
    try {
      const full = await invoke<CotizacionFull>('get_cotizacion_detalle', { id });
      setDetailCot(full);
    } catch (e: unknown) {
      showFeedback(`Error al cargar: ${e}`, 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const cambiarEstado = async (id: string, nuevoEstado: string) => {
    const labels: Record<string, string> = { ENVIADA: 'enviar', CANCELADA: 'cancelar', VENCIDA: 'marcar vencida' };
    const confirmed = await confirmAction({
      title: `${labels[nuevoEstado]?.charAt(0).toUpperCase() ?? ''}${labels[nuevoEstado]?.slice(1) ?? nuevoEstado} cotización`,
      message: `¿Confirmas ${labels[nuevoEstado] ?? nuevoEstado} esta cotización?`,
      confirmText:
        nuevoEstado === 'CANCELADA'
          ? 'Sí, cancelar cotización'
          : labels[nuevoEstado]?.charAt(0).toUpperCase() + (labels[nuevoEstado]?.slice(1) ?? nuevoEstado),
      cancelText: nuevoEstado === 'CANCELADA' ? 'Volver' : undefined,
    });
    if (!confirmed) return;
    try {
      await invoke('update_cotizacion_estado', { id, estado: nuevoEstado, observaciones: null as string | null });
      showFeedback('Cotización actualizada');
      cargar(page, pageSize);
      setOpenDetail(false);
    } catch (e: unknown) {
      showFeedback(`Error: ${e}`, 'error');
    }
  };

  const precargarEnPos = async (id: string) => {
    try {
      const cotData = await invoke<CotizacionFull>('precargar_cotizacion_en_pos', { id });
      // OT-034: una cotización ACEPTADA, CANCELADA o VENCIDA no se vuelve a precargar.
      const motivo = motivoNoPrecargable(cotData);
      if (motivo) {
        showFeedback(motivo, 'warning');
        return;
      }
      const confirmed = await confirmAction({
        title: 'Precargar cotización en POS',
        message: 'La cotización se cargará en el punto de venta. El cajero deberá confirmar cliente, método de pago y cobro.',
        confirmText: 'Precargar',
      });
      if (!confirmed) return;
      setOpenDetail(false);
      onClose();
      navigate('/ventas', { state: { cotizacionPrecargada: cotData } });
    } catch (e: unknown) {
      showFeedback(`Error al precargar: ${e}`, 'error');
    }
  };

  const saveWithPicker = async (defaultName: string, mimeType: string, content: Blob | Uint8Array) => {
    const win = window as Window & {
      showSaveFilePicker?: (options: { suggestedName: string; types: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<{ createWritable: () => Promise<{ write: (data: Blob | Uint8Array) => Promise<void>; close: () => Promise<void> }> }>;
    };
    if (win.showSaveFilePicker) {
      const handle = await win.showSaveFilePicker({ suggestedName: defaultName, types: [{ description: 'Archivo', accept: { [mimeType]: [`.${defaultName.split('.').pop()}`] } }] });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return true;
    }
    return false;
  };

  function numeroALetras(num: number): string {
    if (num === 0) return 'SON: CERO PESOS MEXICANOS CON 00 CENTAVOS';
    const entero = Math.floor(num);
    const decimal = Math.round((num - entero) * 100);
    const unidades = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
    const especiales = ['DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'];
    const decenas = ['', '', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
    const centenas = ['', 'CIEN', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];
    function convertirTresDigitos(n: number): string {
      if (n === 0) return '';
      let r = '';
      const c = Math.floor(n / 100);
      const d = Math.floor((n % 100) / 10);
      const u = n % 10;
      if (c > 0) {
        if (c === 1 && d === 0 && u === 0) r += 'CIEN';
        else r += centenas[c] || '';
      }
      const resto = n % 100;
      if (resto > 0) {
        if (r) r += ' ';
        if (resto < 10) r += unidades[resto];
        else if (resto < 20) r += especiales[resto - 10];
        else {
          if (d > 0) r += decenas[d];
          if (u > 0) {
            r += d === 2 ? 'I' : ' Y ';
            r += unidades[u];
          }
        }
      }
      return r;
    }
    let partes: string[] = [];
    const millones = Math.floor(entero / 1000000);
    const miles = Math.floor((entero % 1000000) / 1000);
    const resto = entero % 1000;
    if (millones > 0) {
      if (millones === 1) partes.push('UN MILLÓN');
      else partes.push(`${convertirTresDigitos(millones)} MILLONES`);
    }
    if (miles > 0) {
      if (miles === 1) partes.push('MIL');
      else partes.push(`${convertirTresDigitos(miles)} MIL`);
    }
    if (resto > 0 || entero === 0) {
      const tres = convertirTresDigitos(resto);
      if (tres) partes.push(tres);
    }
    const texto = partes.join(' ');
    return `SON: ${texto} PESOS MEXICANOS CON ${decimal.toString().padStart(2, '0')} CENTAVOS`;
  }

  const descargarPDF = async () => {
    if (!detailCot) return;
    try {
      const [empresaConfig, perifericosConfig] = await Promise.all([
        invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
        invoke<PerifericosConfig>('get_perifericos_config'),
      ]);
      const mostrarIVA = perifericosConfig?.mostrarSubtotalIva ?? true;
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const doc = new jsPDF();
      const pw = doc.internal.pageSize.getWidth();
      const m = 14;
      const cx = pw / 2;
      const folio = detailCot.folio || detailCot.id.slice(0, 8).toUpperCase();
      const sucursal = sucursales.find((s) => s.id === detailCot.sucursalId);

      let y = 25;
      const rx = pw - m;

      const logoOffset = 3;
      let logoBottom = y;
      if (logo) {
        try {
          const img = new Image();
          img.src = logo;
          await img.decode();
          const ratio = img.width / img.height;
          let w = 50, h = w / ratio;
          if (h > 25) { h = 25; w = h * ratio; }
          doc.addImage(logo, 'PNG', m, y - logoOffset, w, h);
          logoBottom = y - logoOffset + h;
        } catch { /* ignore */ }
      }

      let headerY = y;
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      if (empresaConfig?.razonSocial) doc.text(empresaConfig.razonSocial, rx, headerY, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      headerY += 5;
      doc.setFontSize(8);
      if (empresaConfig?.rfc) {
        doc.text(`RFC: ${empresaConfig.rfc}`, rx, headerY, { align: 'right' });
        headerY += 4;
      }
      if (sucursal) {
        doc.text(`Sucursal: ${sucursal.nombre || ''}`, rx, headerY, { align: 'right' });
        headerY += 4;
      }
      if (sucursal?.direccion) {
        doc.text(`${sucursal.direccion}`, rx, headerY, { align: 'right' });
        headerY += 4;
      }
      if (sucursal?.codigoPostal || sucursal?.telefono) {
        doc.text(`CP: ${sucursal.codigoPostal || ''}  Tel: ${sucursal.telefono || ''}`, rx, headerY, { align: 'right' });
        headerY += 4;
      }

      y = Math.max(logoBottom, headerY) + 8;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      doc.text('COTIZACIÓN', cx, y, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      y += 12;

      doc.setFontSize(9);
      const lx = m;
      const estadoLabel = estadosValidos.find((e) => e.value === detailCot.estado)?.label ?? detailCot.estado;

      doc.setTextColor(255, 0, 0);
      doc.setFont('helvetica', 'bold');
      doc.text(`Folio: ${folio}`, lx, y);
      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'normal');
      doc.text(`Fecha: ${formatDateSafe(detailCot.fecha)}`, rx, y, { align: 'right' });
      y += 5;
      doc.text(`Cliente: ${etiquetaClienteMostrador(detailCot.clienteNombre)}`, lx, y);
      doc.text(`Válida hasta: ${formatDateSafe(detailCot.fechaVencimiento)}`, rx, y, { align: 'right' });
      y += 5;
      if (detailCot.nombreReferencia) {
        doc.text(`Ref: ${(detailCot.nombreReferencia || '').toUpperCase()}${detailCot.telefonoReferencia ? ` — Tel: ${detailCot.telefonoReferencia.toUpperCase()}` : ''}`, lx, y);
        y += 5;
      }
      doc.text(`Atendió: ${(detailCot.usuarioNombre || '').toUpperCase()}`, lx, y);
      doc.text(`Estado: ${estadoLabel}`, rx, y, { align: 'right' });
      y += 6;

      const total = detailCot.totalCotizacion || detailCot.detalles.reduce((s, d) => s + d.cantidad * d.precioUnitario, 0);
      const importeBruto = detailCot.subtotal || detailCot.detalles.reduce((s, d) => s + d.cantidad * (d.precioOriginal || d.precioUnitario), 0);
      const descuento = detailCot.subtotal ? Math.max(0, importeBruto - total) : 0;
      const ivaPorcentaje = await getIvaPorcentajeForSucursal(detailCot.sucursalId);
      const ivaSplit = splitIvaIncluded(total, ivaPorcentaje);

      const footRow = (label: string, amount: string) => [
        '',
        '',
        '',
        '',
        '',
        { content: label, colSpan: 2, styles: { halign: 'right' as const } },
        { content: amount, styles: { halign: 'right' as const } },
      ];

      autoTable(doc, {
        startY: y + 6,
        head: [['#', 'Código', 'Descripción', 'Cant.', 'Unidad', 'Precio Unitario', 'Descuento', 'Importe']],
        body: detailCot.detalles.map((d, idx) => {
          const descLinea = Math.max(0, (d.precioOriginal || d.precioUnitario) - d.precioUnitario) * d.cantidad;
          return [
            idx + 1,
            d.productoCodigo || '',
            d.productoDescripcion || d.productoId,
            fmt(d.cantidad),
            d.productoUnidad || '—',
            formatMoney(d.precioOriginal || d.precioUnitario),
            descLinea > 0 ? `-${formatMoney(descLinea)}` : formatMoney(0),
            formatMoney(d.cantidad * d.precioUnitario),
          ];
        }),
        foot: [
          ...(descuento > 0 ? [
            footRow('Importe', formatMoney(importeBruto)),
            footRow('Descuento', `-${formatMoney(descuento)}`),
          ] : []),
          ...(mostrarIVA ? [
            footRow('Subtotal (sin IVA)', formatMoney(ivaSplit.subtotal)),
            footRow(ivaLabel(ivaPorcentaje), formatMoney(ivaSplit.iva)),
          ] : []),
          footRow('TOTAL', formatMoney(total)),
        ],
        styles: { fontSize: 8, halign: 'center' },
        headStyles: { fillColor: [66, 66, 66] },
        footStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold' },
        margin: { left: m, right: m },
        columnStyles: {
          0: { cellWidth: 7 },
          1: { cellWidth: 26 },
          2: { cellWidth: 'auto', halign: 'left' },
          3: { cellWidth: 13 },
          4: { cellWidth: 15 },
          5: { cellWidth: 22, halign: 'right' },
          6: { cellWidth: 19, halign: 'right' },
          7: { cellWidth: 23, halign: 'right' },
        },
      });

      const fy = (doc as any).lastAutoTable?.finalY || y + 20;

      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.text(numeroALetras(total), m, fy + 8);

      let obsY = fy + 22;
      doc.setFontSize(9);
      doc.setTextColor(255, 0, 0);
      doc.setFont('helvetica', 'bold');
      doc.text('Observaciones:', m, obsY);
      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'normal');
      const obsText = detailCot.observaciones || 'Ninguna';
      const obsLines = doc.splitTextToSize(obsText, pw - m * 2);
      obsY += 5;
      doc.text(obsLines, m, obsY);
      const afterObs = obsY + obsLines.length * 4 + 10;

      doc.setFontSize(8);
      doc.text('Gracias por su preferencia.', cx, afterObs, { align: 'center' });
      if (detailCot.estado === 'BORRADOR') {
        doc.text('Documento informativo de cotización.', cx, afterObs + 5, { align: 'center' });
      }
      if (detailCot.vigenciaDias) {
        doc.text(`Precios válidos por ${detailCot.vigenciaDias} días a partir de la fecha de emisión.`, cx, afterObs + 10, { align: 'center' });
      }

      const pdfBlob = doc.output('blob');
      const saved = await saveWithPicker(`cotizacion-${folio}.pdf`, 'application/pdf', pdfBlob);
      if (!saved) doc.save(`cotizacion-${folio}.pdf`);
    } catch (e: unknown) {
      showFeedback(`Error al generar PDF: ${e}`, 'error');
    }
  };

  const reimprimirCotizacion = async () => {
    if (!detailCot || reprinting) return;
    setReprinting(true);
    try {
      const [config, empresaConfig] = await Promise.all([
        invoke<PerifericosConfig>('get_perifericos_config'),
        invoke<EmpresaConfigFiscal>('get_empresa_config').catch(() => null),
      ]);
      const printerName = config.impresoraTickets?.trim();
      if (!printerName) {
        throw new Error('No hay impresora de tickets configurada.');
      }
      const sucursal = sucursales.find((item) => item.id === detailCot.sucursalId);
      const paperWidth = config.ticketPaperWidth || 42;
      const logoBytes = await buildEscposLogoRaster(logo || undefined, paperWidth, config.ticketLogoWidthDots || 384).catch(() => undefined);
      const subtotal = detailCot.subtotal || detailCot.detalles.reduce((s, d) => s + d.cantidad * (d.precioOriginal || d.precioUnitario), 0);
      const total = detailCot.totalCotizacion || detailCot.detalles.reduce((s, d) => s + d.cantidad * d.precioUnitario, 0);
      const descuento = detailCot.subtotal ? Math.max(0, detailCot.subtotal - detailCot.totalCotizacion) : 0;
      const ivaPorcentaje = await getIvaPorcentajeForSucursal(detailCot.sucursalId);

      await invoke('imprimir_ticket_y_abrir_caja', {
        printerName,
        paperWidth,
        ticketDensity: config.ticketDensity ?? 2,
        abrirCajon: false,
        ticket: {
          tituloDocumento: 'COTIZACION',
          folio: detailCot.folio || detailCot.id.slice(0, 8).toUpperCase(),
          fecha: formatDateTimeSafe(detailCot.fecha),
          cajero: detailCot.usuarioNombre,
          sucursal: detailCot.sucursalNombre,
          direccion: sucursal?.direccion,
          logoBytes,
          empresaNombre: empresaConfig?.razonSocial,
          rfc: empresaConfig?.rfc,
          regimenFiscal: empresaConfig?.regimenFiscal,
          codigoPostal: sucursal?.codigoPostal,
          telefono: sucursal?.telefono,
          metodoPago: 'COTIZACION',
          estado: detailCot.estado,
          cliente: detailCot.clienteId && detailCot.clienteId !== 'CLIENTE-MOSTRADOR'
            ? etiquetaClienteMostrador(detailCot.clienteNombre)
            : (detailCot.nombreReferencia || undefined),
          productos: detailCot.detalles.map((item) => ({
            descripcion: item.productoDescripcion,
            marca: item.productoMarca || undefined,
            unidad: item.productoUnidad || 'Pieza',
            cantidad: item.cantidad,
            precioUnitario: item.precioUnitario,
            importe: item.cantidad * item.precioUnitario,
          })),
          subtotal,
          descuento,
          total,
          mensaje: detailCot.estado === 'BORRADOR' ? 'Documento informativo de cotización.' : 'Gracias por su preferencia.',
          mostrarSubtotalIva: config.mostrarSubtotalIva ?? true,
          ivaPorcentaje,
        },
      });
      showFeedback('Cotización enviada a impresión.');
    } catch (e: unknown) {
      showFeedback(`Error al reimprimir cotización: ${e}`, 'error');
    } finally {
      setReprinting(false);
    }
  };

  const estadoChip = (estado: string) => {
    const found = estadosValidos.find((e) => e.value === estado);
    return <Chip label={found?.label ?? estado} size="small" color={(found?.color ?? 'default') as 'warning' | 'info' | 'primary' | 'success' | 'error' | 'default'} variant="outlined" />;
  };

  const accionesEstado = (estado: string) => {
    if (estado === 'BORRADOR') return ['PDF', 'CANCELADA', 'CONVERTIR'];
    if (estado === 'ENVIADA') return ['PDF', 'CANCELADA', 'VENCIDA', 'CONVERTIR'];
    if (estado === 'ACEPTADA' || estado === 'VENCIDA' || estado === 'CANCELADA') return ['PDF', 'CONVERTIR'];
    return [];
  };

  const fmt = (v: number) => {
    if (Number.isInteger(v)) return v.toString();
    return v.toFixed(2);
  };

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
        <DialogTitle>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Historial de cotizaciones
            </Typography>
            <ModuleHelpButton moduleId="historial_cotizaciones" />
          </Box>
        </DialogTitle>
        <DialogContent>
          <SearchInput
            fullWidth
            placeholder="Cliente, referencia, teléfono, folio o ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ mb: 2 }}
          />

          <BusinessTable
            showRowNumber
            rowNumberPage={page}
            rowNumberPageSize={pageSize}
            headers={[
              { label: 'Folio' },
              { label: 'Cliente' },
              ...(isSuperAdmin ? [{ label: 'Sucursal' }] : []),
              { label: 'Fecha' },
              { label: 'Total' },
              { label: 'Estado' },
              { label: 'Acciones', align: 'right' },
            ]}
          >
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={isSuperAdmin ? 8 : 7} align="center" sx={{ py: 4, color: 'text.secondary' }}>Cargando...</TableCell>
                </TableRow>
              ) : cotizaciones.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={isSuperAdmin ? 8 : 7} align="center">
                    <EmptyState
                      icon={<RequestQuoteOutlined />}
                      title={debouncedSearch ? 'Sin resultados' : 'Sin cotizaciones registradas'}
                      message={debouncedSearch
                        ? 'Ninguna cotización coincide con la búsqueda.'
                        : 'Las cotizaciones creadas aparecerán aquí.'}
                    />
                  </TableCell>
                </TableRow>
              ) : (
                cotizaciones.map((c, index) => (
                  <TableRow key={c.id} hover>
                    <RowNumberCell index={index} />
                    <TableCell sx={{ fontWeight: 600 }}>{c.folio || c.id.slice(0, 8)}</TableCell>
                    <TableCell>{etiquetaClienteMostrador(c.clienteNombre)}{c.nombreReferencia ? ` — ${c.nombreReferencia}` : ''}</TableCell>
                    {isSuperAdmin && <TableCell>{c.sucursalNombre}</TableCell>}
                    <TableCell>{formatDateSafe(c.fecha)}</TableCell>
                    <TableCell>{formatMoney(c.totalCotizacion ?? 0)}</TableCell>
                    <TableCell>{estadoChip(c.estado)}</TableCell>
                    <TableCell align="right">
                      <IconButton size="small" onClick={() => abrirDetalle(c.id)}><ViewIcon fontSize="small" /></IconButton>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </BusinessTable>

          {!loading && totalRows > 0 && (
            <TablePager
              page={page} pageSize={pageSize} totalPages={totalPages} totalRows={totalRows}
              fromRow={fromRow} toRow={toRow} canPreviousPage={page > 0} canNextPage={page < totalPages - 1}
              onPreviousPage={() => setPage((p) => Math.max(0, p - 1))} onNextPage={() => setPage((p) => p + 1)} onPageSizeChange={(s: number) => { setPageSizeState(s); setPage(0); }}
              rowLabel="cotizaciones"
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} color="inherit">Cerrar</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={openDetail} onClose={() => setOpenDetail(false)} fullWidth maxWidth="lg">
        <DialogTitle>{detailCot ? `Cotización — ${etiquetaClienteMostrador(detailCot.clienteNombre)}` : 'Cargando...'}</DialogTitle>
        <DialogContent>
          {loadingDetail ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
          ) : !detailCot ? (
            <Typography color="text.secondary">Sin datos</Typography>
          ) : (
            <Box>
              <Box sx={{ display: 'flex', gap: 2, mb: 0.5, flexWrap: 'wrap' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="body2">Estado:</Typography>
                  {estadoChip(detailCot.estado)}
                </Box>
                <Typography variant="body2">Sucursal: {detailCot.sucursalNombre}</Typography>
                <Typography variant="body2">Vence: {formatDateSafe(detailCot.fechaVencimiento)}</Typography>
                {detailCot.folio && <Typography variant="body2">Folio: {detailCot.folio}</Typography>}
                {detailCot.ventaId && <Typography variant="body2">Venta: {detailCot.ventaId.slice(0, 8)}</Typography>}
                {detailCot.origen && <Typography variant="body2">Origen: {detailCot.origen}</Typography>}
              </Box>
              {detailCot.nombreReferencia && (
                <Typography variant="body2" color="primary">
                  Referencia: {detailCot.nombreReferencia}{detailCot.telefonoReferencia ? ` — Tel: ${detailCot.telefonoReferencia}` : ''}
                </Typography>
              )}
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{detailCot.observaciones}</Typography>

              <BusinessTable
                showRowNumber
                rowNumberPage={detailProductosPager.page}
                rowNumberPageSize={detailProductosPager.pageSize}
                headers={[
                  { label: 'Código' },
                  { label: 'Producto' },
                  { label: 'Tipo' },
                  { label: 'Cantidad', align: 'right' },
                  { label: 'Unidad', align: 'right' },
                  { label: 'Precio', align: 'right' },
                  { label: 'Importe', align: 'right' },
                ]}
                sx={{ mb: 3 }}
              >
                <TableBody>
                  {detailProductosPager.paginatedRows.map((d, index) => (
                    <TableRow key={d.id}>
                      <RowNumberCell index={index} />
                      <TableCell>{d.codigoProveedor || d.productoCodigo || d.productoId}</TableCell>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                          <AvatarProductoTruper
                            codigo={d.codigoProveedor || d.productoCodigo || d.productoId}
                            descripcion={d.productoDescripcion || d.productoId}
                            hoverZoom
                            sx={{ width: 34, height: 34, flexShrink: 0 }}
                          />
                          <Box sx={{ minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {d.productoDescripcion || d.productoId}
                            </Typography>
                            {!!d.productoMarca && (
                              <Typography variant="caption" color="text.secondary">
                                {d.productoMarca}
                              </Typography>
                            )}
                          </Box>
                        </Box>
                      </TableCell>
                      <TableCell>{etiquetaNivelPrecio(d.tipoPrecio)}</TableCell>
                      <TableCell align="right">{fmt(d.cantidad)}</TableCell>
                      <TableCell align="right">{d.productoUnidad || '—'}</TableCell>
                      <TableCell align="right">${fmt(d.precioUnitario)}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600 }}>${fmt(d.cantidad * d.precioUnitario)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={6} align="right" sx={{ fontWeight: 600 }}>Total</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700 }}>{formatMoney(detailCot.totalCotizacion || detailCot.detalles.reduce((s, d) => s + d.cantidad * d.precioUnitario, 0))}</TableCell>
                  </TableRow>
                </TableBody>
              </BusinessTable>
              <TablePager
                page={detailProductosPager.page}
                pageSize={detailProductosPager.pageSize}
                totalPages={detailProductosPager.totalPages}
                totalRows={detailProductosPager.totalRows}
                fromRow={detailProductosPager.fromRow}
                toRow={detailProductosPager.toRow}
                canPreviousPage={detailProductosPager.canPreviousPage}
                canNextPage={detailProductosPager.canNextPage}
                onPreviousPage={detailProductosPager.previousPage}
                onNextPage={detailProductosPager.nextPage}
                onPageSizeChange={detailProductosPager.setPageSize}
                rowLabel="productos"
              />

              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 2 }}>
                {accionesEstado(detailCot.estado).map((accion) => {
                  if (accion === 'PDF') return <Button key={accion} size="small" variant="outlined" color="primary" startIcon={<DownloadIcon />} onClick={() => descargarPDF()}>Descargar PDF</Button>;
                  if (accion === 'CANCELADA') return <Button key={accion} size="small" variant="outlined" color="error" startIcon={<CancelarIcon />} onClick={() => cambiarEstado(detailCot.id, accion)}>Cancelar</Button>;
                  if (accion === 'VENCIDA') return <Button key={accion} size="small" variant="outlined" color="error" startIcon={<VencerIcon />} onClick={() => cambiarEstado(detailCot.id, accion)}>Vencida</Button>;
                  const motivoBloqueo = accion === 'CONVERTIR' ? motivoNoPrecargable(detailCot) : null;
                  if (motivoBloqueo) {
                    return <Button key={accion} size="small" variant="contained" color="primary" startIcon={<ConvertirIcon />} disabled>{motivoBloqueo}</Button>;
                  }
                  if (accion === 'CONVERTIR') return <Button key={accion} size="small" variant="contained" color="primary" startIcon={<ConvertirIcon />} onClick={() => precargarEnPos(detailCot.id)}>Precargar en POS</Button>;
                  return null;
                })}
              </Box>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenDetail(false)} color="inherit">Cerrar</Button>
          <AsyncButton variant="outlined" onClick={reimprimirCotizacion} loading={reprinting} loadingText="Reimprimiendo...">Reimprimir</AsyncButton>
        </DialogActions>
      </Dialog>
    </>
  );
}
