import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  TableBody,
  TableCell,
  TableRow,
} from '@mui/material';
import { BusinessTable } from '../../shared/components/BusinessTable';
import { TablePager } from '../../shared/components/TablePager';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { useFeedback } from '../../shared/hooks/useFeedback';

interface DevolucionItem {
  fecha: string;
  producto: string;
  cliente: string;
  tipo: string;
  motivo: string;
  referenciaId: string;
  cantidad: number;
  montoDevuelto: number;
  ventaId: string;
}

interface HistorialDevolucionesModalProps {
  open: boolean;
  onClose: () => void;
  sucursalId: string;
}

const fmtDate = (str: string) => {
  if (!str) return '-';
  return new Date(str).toLocaleString('es-MX');
};

const fmtMoney = (v: number) => `$${v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

export function HistorialDevolucionesModal({ open, onClose, sucursalId }: HistorialDevolucionesModalProps) {
  const [items, setItems] = useState<DevolucionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const { showFeedback } = useFeedback();

  const fetchItems = () => {
    if (!sucursalId) return;
    setLoading(true);
    invoke<DevolucionItem[]>('listar_devoluciones_cambios', { sucursalId })
      .then((data) => setItems(data.filter((d) => d.tipo === 'DEVOLUCION')))
      .catch((error) => showFeedback(`Error: ${error}`, 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (open && sucursalId) fetchItems();
  }, [open, sucursalId]);

  const filtered = items.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.producto.toLowerCase().includes(q) ||
      item.cliente.toLowerCase().includes(q)
    );
  });

  const pager = useLocalPagination(filtered);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Historial de devoluciones</DialogTitle>
      <DialogContent>
        <TextField
          fullWidth
          label="Buscar por producto o cliente"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ mb: 2 }}
        />
        <BusinessTable
          headers={[
            { label: 'Fecha / Hora', align: 'center' },
            { label: 'Folio', align: 'center' },
            { label: 'Producto' },
            { label: 'Cliente' },
            { label: 'Cantidad', align: 'right' },
            { label: 'Monto devuelto', align: 'right' },
            { label: 'Motivo' },
          ]}
          maxHeight={400}
        >
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>Cargando...</TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                  {search ? 'Sin resultados.' : 'No hay devoluciones registradas.'}
                </TableCell>
              </TableRow>
            ) : (
              pager.paginatedRows.map((item) => (
                <TableRow key={item.referenciaId} hover>
                  <TableCell align="center">{fmtDate(item.fecha)}</TableCell>
                  <TableCell align="center">{item.ventaId.slice(0, 8).toUpperCase()}</TableCell>
                  <TableCell>{item.producto}</TableCell>
                  <TableCell>{item.cliente || '-'}</TableCell>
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
