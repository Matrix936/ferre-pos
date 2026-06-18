import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Box,
  CircularProgress,
  Paper,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
  Collapse,
  IconButton,
} from '@mui/material';
import { KeyboardArrowDown as ExpandIcon, KeyboardArrowUp as CollapseIcon } from '@mui/icons-material';
import { useFeedback } from '../../shared/hooks/useFeedback';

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

function ExpandableRow({ row }: { row: InventarioConsolidadoRow }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <TableRow hover sx={{ cursor: 'pointer' }} onClick={() => setOpen(!open)}>
        <TableCell sx={{ fontWeight: 600 }}>{row.descripcion}</TableCell>
        <TableCell>{row.marca}</TableCell>
        <TableCell>{row.categoria}</TableCell>
        <TableCell align="right">{fmt(row.stockTotal)}</TableCell>
        <TableCell align="right">{fmt(row.stockMinimoTotal)}</TableCell>
        <TableCell align="right">${fmt(row.precioCosto)}</TableCell>
        <TableCell>
          <IconButton size="small">{open ? <CollapseIcon fontSize="small" /> : <ExpandIcon fontSize="small" />}</IconButton>
        </TableCell>
      </TableRow>
      <TableRow>
        <TableCell colSpan={7} sx={{ py: 0 }}>
          <Collapse in={open}>
            <Box sx={{ py: 1 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600 }}>Sucursal</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Stock</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Stock mínimo</TableCell>
                  </TableRow>
                </TableHead>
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
              </Table>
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
  const [loading, setLoading] = useState(false);
  const activeRef = useRef(true);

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
    cargarConsolidado();
    cargarCritico();
    return () => { activeRef.current = false; };
  }, []);

  const handleSearch = () => cargarConsolidado(search || undefined);

  return (
    <Box sx={{ width: '100%' }}>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 2 }}>Inventario Consolidado</Typography>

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
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            />
          </Box>
          <Paper>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600 }}>Producto</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>Marca</TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>Categoría</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Stock total</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Stock mín total</TableCell>
                    <TableCell sx={{ fontWeight: 600 }} align="right">Costo prom.</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow><TableCell colSpan={7} align="center">Sin resultados. Presiona Enter para buscar.</TableCell></TableRow>
                  ) : (
                    rows.map((r) => <ExpandableRow key={r.productoId} row={r} />)
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </Box>
      )}

      {!loading && tab === 1 && (
        <Paper>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>Producto</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>Sucursal</TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="right">Stock</TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="right">Mínimo</TableCell>
                  <TableCell sx={{ fontWeight: 600 }} align="right">Déficit</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {criticoRows.length === 0 ? (
                  <TableRow><TableCell colSpan={5} align="center">No hay productos con stock bajo.</TableCell></TableRow>
                ) : (
                  criticoRows.map((r) => (
                    <TableRow key={`${r.productoId}-${r.sucursalId}`} hover>
                      <TableCell sx={{ fontWeight: 600 }}>{r.descripcion}</TableCell>
                      <TableCell>{r.sucursalNombre}</TableCell>
                      <TableCell align="right" sx={{ color: 'error.main', fontWeight: 600 }}>{fmt(r.stock)}</TableCell>
                      <TableCell align="right">{fmt(r.stockMinimo)}</TableCell>
                      <TableCell align="right" sx={{ color: 'error.main' }}>{fmt(r.stock - r.stockMinimo)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
    </Box>
  );
}
