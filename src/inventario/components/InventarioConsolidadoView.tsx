import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  CircularProgress,
  Tab,
  TableBody,
  TableCell,
  TableRow,
  Tabs,
  TextField,
  Typography,
  Collapse,
  IconButton,
} from '@mui/material';
import { KeyboardArrowDown as ExpandIcon, KeyboardArrowUp as CollapseIcon, SearchOffOutlined, WarningAmberOutlined } from '@mui/icons-material';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useDebouncedValue } from '../../shared/hooks/useDebouncedValue';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { formatMoney } from '../../utils/money';

interface StockPorSucursal {
  sucursalId: string;
  sucursalNombre: string;
  stock: number;
  stockMinimo: number;
}

interface InventarioConsolidadoRow {
  productoId: string;
  descripcion: string;
  marca: string;
  categoria: string;
  unidad: string;
  stockTotal: number;
  stockMinimoTotal: number;
  precioCosto: number;
  sucursales: StockPorSucursal[];
}

interface StockCriticoRow {
  productoId: string;
  descripcion: string;
  marca: string;
  sucursalId: string;
  sucursalNombre: string;
  stock: number;
  stockMinimo: number;
}

const fmt = (v: number) => {
  if (Number.isInteger(v)) return v.toString();
  return v.toFixed(2);
};

function ExpandableRow({ row, index }: { row: InventarioConsolidadoRow; index: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <TableRow hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(!open)}>
        <RowNumberCell index={index} />
        <TableCell sx={{ fontWeight: 600 }}>{row.descripcion}</TableCell>
        <TableCell>{row.marca}</TableCell>
        <TableCell>{row.categoria}</TableCell>
        <TableCell align="right">{fmt(row.stockTotal)}</TableCell>
        <TableCell align="right">{fmt(row.stockMinimoTotal)}</TableCell>
        <TableCell align="right">{formatMoney(row.precioCosto)}</TableCell>
        <TableCell>
          <IconButton size="small">{open ? <CollapseIcon fontSize="small" /> : <ExpandIcon fontSize="small" />}</IconButton>
        </TableCell>
      </TableRow>
      <TableRow>
        <TableCell colSpan={8} sx={{ py: 0 }}>
          <Collapse in={open}>
            <Box sx={{ py: 1 }}>
              <BusinessTable
                headers={[
                  { label: 'Sucursal' },
                  { label: 'Stock', align: 'right' },
                  { label: 'Stock mínimo', align: 'right' },
                ]}
              >
                <TableBody>
                  {row.sucursales.map((s) => (
                    <TableRow key={s.sucursalId}>
                      <TableCell>{s.sucursalNombre}</TableCell>
                      <TableCell align="right" sx={{ color: s.stock <= s.stockMinimo ? 'error.main' : 'inherit', fontWeight: s.stock <= s.stockMinimo ? 600 : 400 }}>
                        {fmt(s.stock)}
                      </TableCell>
                      <TableCell align="right">{fmt(s.stockMinimo)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </BusinessTable>
            </Box>
          </Collapse>
        </TableCell>
      </TableRow>
    </>
  );
}

export function InventarioConsolidadoView() {
  const { showFeedback } = useFeedback();
  const [tab, setTab] = useState(0);
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<InventarioConsolidadoRow[]>([]);
  const [criticoRows, setCriticoRows] = useState<StockCriticoRow[]>([]);
  const [criticoSearch, setCriticoSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const activeRef = useRef(true);
  const debouncedSearch = useDebouncedValue(search, 250);

  const cargarConsolidado = async (q?: string) => {
    setLoading(true);
    try {
      const data = await invoke<InventarioConsolidadoRow[]>('get_inventario_consolidado', { search: q || null });
      if (!activeRef.current) return;
      setRows(data);
    } catch (e: unknown) {
      if (activeRef.current) showFeedback(`Error: ${e}`, 'error');
    } finally {
      if (activeRef.current) setLoading(false);
    }
  };

  const cargarCritico = async () => {
    setLoading(true);
    try {
      const data = await invoke<StockCriticoRow[]>('get_stock_critico_sucursales', { sucursalId: null as string | null });
      if (!activeRef.current) return;
      setCriticoRows(data);
    } catch (e: unknown) {
      if (activeRef.current) showFeedback(`Error: ${e}`, 'error');
    } finally {
      if (activeRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    activeRef.current = true;
    cargarCritico();
    return () => { activeRef.current = false; };
  }, []);

  useEffect(() => {
    const q = debouncedSearch.trim();
    if (!q || q.length >= 2) {
      cargarConsolidado(q || undefined);
    }
  }, [debouncedSearch]);

  const filteredCriticos = criticoRows.filter((r) => {
    const q = criticoSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      r.descripcion.toLowerCase().includes(q) ||
      r.marca.toLowerCase().includes(q) ||
      r.sucursalNombre.toLowerCase().includes(q)
    );
  });

  const consolidadoPager = useLocalPagination(rows);
  const criticoPager = useLocalPagination(filteredCriticos);

  return (
    <Box sx={{ width: '100%' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 2 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Inventario Consolidado</Typography>
        <ModuleHelpButton moduleId="inventario_consolidado" />
      </Box>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Consolidado" />
        <Tab label={`Stock crítico (${criticoRows.length})`} />
      </Tabs>

      {loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}

      {!loading && tab === 0 && (
        <Box>
          <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
            <TextField
              fullWidth
              size="small"
              label="Buscar producto"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Box>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>Resumen por producto</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Existencias totales del producto en todas las sucursales. Expande una fila para ver el detalle por sucursal.
          </Typography>
          <BusinessTable
            headers={[
              { label: 'Producto' },
              { label: 'Marca' },
              { label: 'Categoría' },
              { label: 'Stock total', align: 'right' },
              { label: 'Stock mín total', align: 'right' },
              { label: 'Costo prom. (con IVA)', align: 'right' },
              { label: '' },
            ]}
            showRowNumber
            rowNumberPage={consolidadoPager.page}
            rowNumberPageSize={consolidadoPager.pageSize}
          >
            <TableBody>
                    {rows.length === 0 ? (
                      <TableRow><TableCell colSpan={8} align="center"><EmptyState icon={<SearchOffOutlined />} title="No se encontraron productos." /></TableCell></TableRow>
                  ) : (
                    consolidadoPager.paginatedRows.map((r, index) => <ExpandableRow key={r.productoId} row={r} index={index} />)
                  )}
            </TableBody>
          </BusinessTable>
          {rows.length > 0 && (
            <TablePager
              page={consolidadoPager.page}
              pageSize={consolidadoPager.pageSize}
              totalPages={consolidadoPager.totalPages}
              totalRows={consolidadoPager.totalRows}
              fromRow={consolidadoPager.fromRow}
              toRow={consolidadoPager.toRow}
              canPreviousPage={consolidadoPager.canPreviousPage}
              canNextPage={consolidadoPager.canNextPage}
              onPreviousPage={consolidadoPager.previousPage}
              onNextPage={consolidadoPager.nextPage}
              onPageSizeChange={consolidadoPager.setPageSize}
              rowLabel="productos"
            />
          )}
        </Box>
      )}

      {!loading && tab === 1 && (
        <Box>
          <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
            <TextField
              fullWidth
              size="small"
              label="Buscar por producto, marca o sucursal"
              value={criticoSearch}
              onChange={(e) => setCriticoSearch(e.target.value)}
            />
          </Box>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>Stock crítico por sucursal</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Productos con existencia por debajo de su stock mínimo en al menos una sucursal.
          </Typography>
          <BusinessTable
            headers={[
              { label: 'Producto' },
              { label: 'Sucursal' },
              { label: 'Stock', align: 'right' },
              { label: 'Mínimo', align: 'right' },
              { label: 'Déficit', align: 'right' },
            ]}
            showRowNumber
            rowNumberPage={criticoPager.page}
            rowNumberPageSize={criticoPager.pageSize}
          >
            <TableBody>
                  {filteredCriticos.length === 0 ? (
                    <TableRow><TableCell colSpan={6} align="center"><EmptyState icon={<WarningAmberOutlined />} title="No hay productos con stock bajo." /></TableCell></TableRow>
                  ) : (
                    criticoPager.paginatedRows.map((r, index) => (
                      <TableRow key={`${r.productoId}-${r.sucursalId}`} hover>
                        <RowNumberCell index={index} />
                        <TableCell sx={{ fontWeight: 600 }}>{r.descripcion}</TableCell>
                        <TableCell>{r.sucursalNombre}</TableCell>
                        <TableCell align="right" sx={{ color: 'error.main', fontWeight: 600 }}>{fmt(r.stock)}</TableCell>
                        <TableCell align="right">{fmt(r.stockMinimo)}</TableCell>
                        <TableCell align="right" sx={{ color: 'error.main' }}>{fmt(r.stock - r.stockMinimo)}</TableCell>
                      </TableRow>
                    ))
                  )}
            </TableBody>
          </BusinessTable>
          {filteredCriticos.length > 0 && (
            <TablePager
              page={criticoPager.page}
              pageSize={criticoPager.pageSize}
              totalPages={criticoPager.totalPages}
              totalRows={criticoPager.totalRows}
              fromRow={criticoPager.fromRow}
              toRow={criticoPager.toRow}
              canPreviousPage={criticoPager.canPreviousPage}
              canNextPage={criticoPager.canNextPage}
              onPreviousPage={criticoPager.previousPage}
              onNextPage={criticoPager.nextPage}
              onPageSizeChange={criticoPager.setPageSize}
              rowLabel="productos"
            />
          )}
        </Box>
      )}
    </Box>
  );
}
