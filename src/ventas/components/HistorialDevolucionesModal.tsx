import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  TableBody,
  TableCell,
  TableRow,
  Typography,
} from '@mui/material';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import ReplayOutlined from '@mui/icons-material/ReplayOutlined';
import { formatMoney } from '../../utils/money';

interface DevolucionItem {
  fecha: string;
  sucursalNombre: string;
  codigoProveedor: string;
  producto: string;
  cliente: string;
  tipo: string;
  motivo: string;
  referenciaId: string;
  cantidad: number;
  montoDevuelto: number;
  ventaId: string;
  usuarioNombre: string;
}

interface HistorialDevolucionesModalProps {
  open: boolean;
  onClose: () => void;
  sucursalId?: string;
}

const fmtDate = (str: string) => {
  if (!str) return '-';
  return new Date(str).toLocaleString('es-MX');
};

const fmtMoney = (v: number) => formatMoney(v);

export function HistorialDevolucionesModal({ open, onClose, sucursalId }: HistorialDevolucionesModalProps) {
  const [items, setItems] = useState<DevolucionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const { showFeedback } = useFeedback();

  const fetchItems = () => {
    setLoading(true);
    invoke<DevolucionItem[]>('listar_devoluciones_cambios', { sucursalId: sucursalId || null })
      .then((data) => setItems(data.filter((d) => d.tipo === 'DEVOLUCION')))
      .catch((error) => showFeedback(`Error: ${error}`, 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (open) fetchItems();
  }, [open, sucursalId]);

  const filtered = items.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.producto.toLowerCase().includes(q) ||
      item.cliente.toLowerCase().includes(q) ||
      item.sucursalNombre.toLowerCase().includes(q)
    );
  });

  const pager = useLocalPagination(filtered);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            Historial de devoluciones
          </Typography>
          <ModuleHelpButton moduleId="historial_devoluciones" />
        </Box>
      </DialogTitle>
      <DialogContent>
        <TextField
          fullWidth
          label="Buscar por producto o cliente"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ mb: 2 }}
        />
        <BusinessTable
          showRowNumber
          rowNumberPage={pager.page}
          rowNumberPageSize={pager.pageSize}
          headers={[
            { label: 'Fecha / Hora', align: 'center' },
            { label: 'Folio', align: 'center' },
            { label: 'Sucursal' },
            { label: 'Producto' },
            { label: 'Cliente' },
            { label: 'Usuario' },
            { label: 'Cantidad', align: 'right' },
            { label: 'Monto devuelto', align: 'right' },
            { label: 'Motivo' },
          ]}
        >
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={10} align="center" sx={{ py: 4, color: 'text.secondary' }}>Cargando...</TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} align="center">
                  <EmptyState
                    icon={<ReplayOutlined />}
                    title={search ? 'Sin resultados' : 'Sin devoluciones registradas'}
                    message={search
                      ? 'Ninguna devolución coincide con la búsqueda.'
                      : 'Las devoluciones creadas aparecerán aquí.'}
                  />
                </TableCell>
              </TableRow>
            ) : (
              pager.paginatedRows.map((item, index) => (
                <TableRow key={item.referenciaId} hover>
                  <RowNumberCell index={index} />
                  <TableCell align="center">{fmtDate(item.fecha)}</TableCell>
                  <TableCell align="center">{item.ventaId.slice(0, 8).toUpperCase()}</TableCell>
                  <TableCell>{item.sucursalNombre || '-'}</TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                      <AvatarProductoTruper
                        codigo={item.codigoProveedor || item.producto}
                        descripcion={item.producto}
                        sx={{ width: 34, height: 34, flexShrink: 0 }}
                      />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {item.producto}
                        </Typography>
                      </Box>
                    </Box>
                  </TableCell>
                  <TableCell>{item.cliente || '-'}</TableCell>
                  <TableCell>{item.usuarioNombre || '-'}</TableCell>
                  <TableCell align="right">{item.cantidad}</TableCell>
                  <TableCell align="right">{fmtMoney(item.montoDevuelto)}</TableCell>
                  <TableCell>{item.motivo || '-'}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </BusinessTable>
        {filtered.length > 0 && (
          <TablePager
            page={pager.page}
            pageSize={pager.pageSize}
            totalPages={pager.totalPages}
            totalRows={pager.totalRows}
            fromRow={pager.fromRow}
            toRow={pager.toRow}
            canPreviousPage={pager.canPreviousPage}
            canNextPage={pager.canNextPage}
            onPreviousPage={pager.previousPage}
            onNextPage={pager.nextPage}
            onPageSizeChange={pager.setPageSize}
            rowLabel="devoluciones"
          />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cerrar</Button>
      </DialogActions>
    </Dialog>
  );
}
