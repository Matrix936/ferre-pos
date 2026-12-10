import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Accordion, AccordionDetails, AccordionSummary,
  Dialog, DialogTitle, DialogContent, DialogActions,
  Button, Box, Typography, Stack, IconButton,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { WarningAmber as WarningIcon, ChevronLeft as ChevronLeftIcon, ChevronRight as ChevronRightIcon, Add as AddIcon } from '@mui/icons-material';
import { AvatarProductoTruper } from '../../shared/components/AvatarProductoTruper';

interface AlternativaSugerida {
  id: string;
  descripcion: string;
  marca: string;
  stock: number;
  precioVenta: number;
  codigoProveedor: string;
}

interface StockOtraSucursal {
  sucursal_id: string;
  sucursal_nombre: string;
  stock: number;
}

interface StockAgotadoModalProps {
  open: boolean;
  onClose: () => void;
  productoDescripcion: string;
  productoCodigo: string;
  productoId: string;
  sucursalId: string;
  alternativas: AlternativaSugerida[];
  onAgregar: (productoId: string) => void;
  onRegistrarStock: () => void;
}

import { formatMoney } from '../../utils/money';

const fmt = (v: number) => formatMoney(v);

export function StockAgotadoModal({
  open,
  onClose,
  productoDescripcion,
  productoCodigo,
  productoId,
  sucursalId,
  alternativas,
  onAgregar,
  onRegistrarStock,
}: StockAgotadoModalProps) {
  const [pagina, setPagina] = useState(0);
  const [otrasSucursales, setOtrasSucursales] = useState<StockOtraSucursal[]>([]);
  const [cargandoOtrasSucursales, setCargandoOtrasSucursales] = useState(false);
  const totalPaginas = Math.max(1, Math.ceil(alternativas.length / 3));
  const visibles = alternativas.slice(pagina * 3, pagina * 3 + 3);

  useEffect(() => {
    if (!productoId || !sucursalId) return;
    let isMounted = true;
    setCargandoOtrasSucursales(true);
    invoke<StockOtraSucursal[]>('obtener_stock_otras_sucursales', {
      productoId,
      sucursalId,
    })
      .then((data) => {
        if (isMounted) setOtrasSucursales(data);
      })
      .catch((err) => {
        console.error('Error al consultar stock en otras sucursales:', err);
      })
      .finally(() => {
        if (isMounted) setCargandoOtrasSucursales(false);
      });
    return () => {
      isMounted = false;
    };
  }, [productoId, sucursalId]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <WarningIcon color="warning" />
        Stock agotado
      </DialogTitle>
      <DialogContent sx={{ textAlign: 'center', gap: 2 }}>
        <AvatarProductoTruper
          codigo={productoCodigo}
          descripcion={productoDescripcion}
          sx={{ width: 120, height: 120, mx: 'auto' }}
        />
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          {productoDescripcion}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          No hay existencia en esta sucursal.
        </Typography>

        {otrasSucursales.length > 0 && (
          <Accordion
            disableGutters
            elevation={0}
            sx={{
              border: '1px solid',
              borderColor: 'divider',
              '&:before': { display: 'none' },
            }}
          >
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Typography variant="body2" color="text.secondary">
                Stock en otras sucursales ({otrasSucursales.length})
              </Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ pt: 0 }}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                {otrasSucursales.map((s) => (
                  <Box
                    key={s.sucursal_id}
                    sx={{ display: 'flex', justifyContent: 'space-between' }}
                  >
                    <Typography variant="body2">{s.sucursal_nombre}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {s.stock} pzas
                    </Typography>
                  </Box>
                ))}
              </Box>
            </AccordionDetails>
          </Accordion>
        )}
        {!cargandoOtrasSucursales && otrasSucursales.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic', mt: 0.5 }}>
            Sin stock disponible en otras sucursales.
          </Typography>
        )}

        {alternativas.length > 0 ? (
          <Box sx={{ mt: 1 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1.5 }}>
              Podría servirte...
            </Typography>
            <Stack spacing={1}>
              {visibles.map((alt) => (
                <Box
                  key={alt.id}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1.5,
                    p: 1,
                    borderRadius: 1.5,
                    border: '1px solid',
                    borderColor: 'divider',
                    flexWrap: 'nowrap',
                  }}
                >
                  <AvatarProductoTruper
                    codigo={alt.codigoProveedor || alt.id}
                    descripcion={alt.descripcion}
                    sx={{ width: 40, height: 40, flexShrink: 0 }}
                  />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {alt.descripcion}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {alt.marca || '-'}
                    </Typography>
                  </Box>
                  <Box sx={{ textAlign: 'right', minWidth: 80 }}>
                    <Typography variant="body2" sx={{ fontWeight: 800 }}>
                      {fmt(alt.precioVenta)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Stock: {alt.stock}
                    </Typography>
                  </Box>
                  <Button size="small" variant="outlined" onClick={() => onAgregar(alt.id)} sx={{ flexShrink: 0 }}>
                    Agregar
                  </Button>
                </Box>
              ))}
            </Stack>
            {totalPaginas > 1 && (
              <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 2, mt: 1 }}>
                <IconButton size="small" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>
                  <ChevronLeftIcon />
                </IconButton>
                <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
                  {pagina + 1} / {totalPaginas}
                </Typography>
                <IconButton size="small" disabled={pagina >= totalPaginas - 1} onClick={() => setPagina((p) => p + 1)}>
                  <ChevronRightIcon />
                </IconButton>
              </Box>
            )}
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            No hay productos similares disponibles en esta sucursal.
          </Typography>
        )}

        <Button
          variant="outlined" size="small"
          startIcon={<AddIcon />}
          onClick={onRegistrarStock}
          sx={{ mt: 1 }}
        >
          Registrar existencia
        </Button>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="inherit">Ignorar</Button>
      </DialogActions>
    </Dialog>
  );
}
