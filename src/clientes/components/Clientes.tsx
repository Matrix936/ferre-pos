import { useEffect, useRef, useState } from 'react';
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
  Divider,
  IconButton,
  MenuItem,
  Paper,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon, FactCheck as FiscalIcon, Payments as AbonoIcon, PeopleOutlined, Save as SaveIcon } from '@mui/icons-material';
import { useAuth } from '../../auth/context/AuthContext';
import { Cliente } from '../../inventario/types';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { EmptyState } from '../../shared/components/EmptyState';
import { TablePager } from '../../shared/components/TablePager';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDirty } from '../../shared/hooks/useDirty';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { formatMoney, parseMoneyInput } from '../../utils/money';


interface ClienteDatosFiscales {
  clienteId: string;
  rfc: string;
  razonSocial: string;
  regimenFiscal: string;
  codigoPostal: string;
}

interface ArAgingRow {
  clienteId: string;
  clienteNombre: string;
  totalDeuda: number;
  deuda_0_30: number;
  deuda_31_60: number;
  deuda_61_90: number;
  deuda_90_plus: number;
  limiteCredito: number;
}

interface SatCatalogItem {
  codigo: string;
  descripcion: string;
}

const RFC_SAT_PATTERN = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const MONEY_PATTERN = /^\d+(\.\d{0,2})?$/;

function buildNombreCompleto(nombres: string, apellidoPaterno: string, apellidoMaterno: string) {
  return [nombres, apellidoPaterno, apellidoMaterno]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(' ');
}

function splitNombreCliente(nombreCompleto: string) {
  const parts = nombreCompleto.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { nombres: '', apellidoPaterno: '', apellidoMaterno: '' };
  if (parts.length === 1) return { nombres: parts[0], apellidoPaterno: '', apellidoMaterno: '' };
  if (parts.length === 2) return { nombres: parts[0], apellidoPaterno: parts[1], apellidoMaterno: '' };
  return {
    nombres: parts.slice(0, -2).join(' '),
    apellidoPaterno: parts[parts.length - 2],
    apellidoMaterno: parts[parts.length - 1],
  };
}

export function ClientesView() {
  const { user } = useAuth();
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [agingRows, setAgingRows] = useState<ArAgingRow[]>([]);
  const [search, setSearch] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState('TODOS');

  const [openCliente, setOpenCliente] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [currentId, setCurrentId] = useState('');
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [telefono, setTelefono] = useState('');
  const [direccion, setDireccion] = useState('');
  const [limiteCredito, setLimiteCredito] = useState('0');
  const [tipoCliente, setTipoCliente] = useState('CONSUMIDOR');
  const [diasCredito, setDiasCredito] = useState('0');
  const [saldoEdicion, setSaldoEdicion] = useState(0);

  const [initialSnapshotCliente, setInitialSnapshotCliente] = useState<{ nombres: string; apellidoPaterno: string; apellidoMaterno: string; telefono: string; direccion: string; limiteCredito: string; diasCredito: string; tipoCliente: string } | null>(null);
  const [initialSnapshotFiscal, setInitialSnapshotFiscal] = useState<{ rfc: string; razonSocial: string; regimenFiscal: string; codigoPostalFiscal: string } | null>(null);
  const [openAbono, setOpenAbono] = useState(false);
  const [clienteAbono, setClienteAbono] = useState<Cliente | null>(null);
  const [montoAbono, setMontoAbono] = useState('');
  const [openFiscal, setOpenFiscal] = useState(false);
  const [clienteFiscal, setClienteFiscal] = useState<Cliente | null>(null);
  const [rfc, setRfc] = useState('');
  const [razonSocial, setRazonSocial] = useState('');
  const [regimenFiscal, setRegimenFiscal] = useState('626');
  const [codigoPostalFiscal, setCodigoPostalFiscal] = useState('');
  const [regimenesFiscales, setRegimenesFiscales] = useState<SatCatalogItem[]>([]);
  const [savingCliente, setSavingCliente] = useState(false);
  const [deletingClienteId, setDeletingClienteId] = useState('');
  const [savingFiscal, setSavingFiscal] = useState(false);
  const [savingAbono, setSavingAbono] = useState(false);
  const [loadingFiscalId, setLoadingFiscalId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Cliente | null>(null);
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const montoAbonoValido =
    MONEY_PATTERN.test(montoAbono.trim()) &&
    Number(montoAbono) > 0 &&
    (!clienteAbono || parseMoneyInput(montoAbono) <= clienteAbono.saldoDeudor);
  const limiteCreditoValido =
    MONEY_PATTERN.test(limiteCredito.trim()) &&
    Number(limiteCredito) >= 0;
  const limiteCreditoMenorASaldo =
    editMode &&
    Number(limiteCredito || 0) > 0 &&
    parseMoneyInput(limiteCredito) < saldoEdicion;
  const clienteFormInvalido = !nombres.trim() || !apellidoPaterno.trim() || !limiteCreditoValido || limiteCreditoMenorASaldo;

  const fetchClientes = async () => {
    try {
      const isSuperAdmin = user?.role === 'SUPERADMIN';
      const sucursalId = isSuperAdmin ? null : (user?.sucursalId ?? null);
      const [data, aging] = await Promise.all([
        invoke<Cliente[]>('get_clientes'),
        invoke<ArAgingRow[]>('get_ar_aging', { sucursalId }),
      ]);
      setClientes(data);
      setAgingRows(aging);
    } catch (error) {
      console.error('Error al obtener clientes:', error);
    }
  };

  useEffect(() => {
    fetchClientes();
  }, [user?.role, user?.sucursalId]);

  useEffect(() => {
    let active = true;
    invoke<SatCatalogItem[]>('get_regimenes_fiscales_sat')
      .then((items) => {
        if (active) setRegimenesFiscales(items);
      })
      .catch(() => {
        if (active) setRegimenesFiscales([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const agingMap = new Map(agingRows.map((row) => [row.clienteId, row]));

  const clientesEnriquecidos = clientes.map((cliente) => {
    const aging = agingMap.get(cliente.id);
    const saldo = Number(cliente.saldoDeudor || 0);
    const limite = Number(cliente.limiteCredito || 0);
    const disponible = Math.max(limite - saldo, 0);
    const montoVencido = Number((aging?.deuda_31_60 ?? 0) + (aging?.deuda_61_90 ?? 0) + (aging?.deuda_90_plus ?? 0));
    const usoCredito = limite > 0 ? saldo / limite : 0;
    let estadoCredito = 'SIN_SALDO';
    if (montoVencido > 0) estadoCredito = 'VENCIDO';
    else if (saldo > 0 && usoCredito >= 0.8) estadoCredito = 'POR_VENCER';
    else if (saldo > 0) estadoCredito = 'AL_DIA';
    else if (limite <= 0) estadoCredito = 'SIN_CREDITO';
    return {
      ...cliente,
      disponible,
      montoVencido,
      estadoCredito,
      deudaVigente: Number(aging?.deuda_0_30 ?? 0),
    };
  });

  const handleOpenCliente = (cliente?: Cliente) => {
    if (cliente) {
      const nombreSeparado =
        cliente.nombres || cliente.apellidoPaterno
          ? {
              nombres: cliente.nombres || '',
              apellidoPaterno: cliente.apellidoPaterno || '',
              apellidoMaterno: cliente.apellidoMaterno || '',
            }
          : splitNombreCliente(cliente.nombre);
      setEditMode(true);
      setCurrentId(cliente.id);
      setNombres(nombreSeparado.nombres);
      setApellidoPaterno(nombreSeparado.apellidoPaterno);
      setApellidoMaterno(nombreSeparado.apellidoMaterno);
      setTelefono(cliente.telefono);
      setDireccion(cliente.direccion);
      setLimiteCredito(String(cliente.limiteCredito));
      setTipoCliente(cliente.tipoCliente || 'CONSUMIDOR');
      setDiasCredito(String(cliente.diasCredito || 0));
      setSaldoEdicion(cliente.saldoDeudor);
      setInitialSnapshotCliente({ nombres: nombreSeparado.nombres, apellidoPaterno: nombreSeparado.apellidoPaterno, apellidoMaterno: nombreSeparado.apellidoMaterno, telefono: cliente.telefono, direccion: cliente.direccion, limiteCredito: String(cliente.limiteCredito), diasCredito: String(cliente.diasCredito || 0), tipoCliente: cliente.tipoCliente || 'CONSUMIDOR' });
    } else {
      setEditMode(false);
      setCurrentId(crypto.randomUUID());
      setNombres('');
      setApellidoPaterno('');
      setApellidoMaterno('');
      setTelefono('');
      setDireccion('');
      setLimiteCredito('0');
      setTipoCliente('CONSUMIDOR');
      setDiasCredito('0');
      setSaldoEdicion(0);
      setInitialSnapshotCliente(null);
    }
    setOpenCliente(true);
  };

  const handleSaveCliente = async () => {
    if (savingCliente) return;
    if (!nombres.trim() || !apellidoPaterno.trim()) {
      showFeedback('Captura nombre(s) y apellido paterno del cliente.', 'warning');
      return;
    }
    if (!limiteCreditoValido) {
      showFeedback('Captura un límite de crédito válido, sin negativos y máximo 2 decimales.', 'warning');
      return;
    }
    if (limiteCreditoMenorASaldo) {
      showFeedback(`El límite de crédito no puede ser menor al saldo deudor actual (${formatMoney(saldoEdicion)}).`, 'warning');
      return;
    }
    const nombreCompleto = buildNombreCompleto(nombres, apellidoPaterno, apellidoMaterno);
    const cliente: Cliente = {
      id: currentId,
      nombre: nombreCompleto,
      nombres: nombres.trim(),
      apellidoPaterno: apellidoPaterno.trim(),
      apellidoMaterno: apellidoMaterno.trim(),
      telefono: telefono.trim(),
      direccion: direccion.trim(),
      limiteCredito: parseMoneyInput(limiteCredito),
      saldoDeudor: 0,
      tipoCliente: tipoCliente,
      diasCredito: Number(diasCredito || 0),
    };
    const confirmed = await confirmAction({
      title: editMode ? 'Actualizar cliente' : 'Crear cliente',
      message: `¿Confirmas ${editMode ? 'actualizar' : 'crear'} el cliente "${cliente.nombre}"?`,
      confirmText: editMode ? 'Actualizar' : 'Crear',
    });
    if (!confirmed) return;
    setSavingCliente(true);
    try {
      if (editMode) {
        await invoke('update_cliente', { id: currentId, cliente });
      } else {
        await invoke('create_cliente', { cliente });
      }
      setOpenCliente(false);
      fetchClientes();
      showFeedback(editMode ? 'Cliente actualizado correctamente.' : 'Cliente creado correctamente.');
    } catch (error) {
      showFeedback(`Error al guardar cliente: ${error}`, 'error');
    } finally {
      setSavingCliente(false);
    }
  };

  const handleDeleteCliente = async (id: string) => {
    setDeletingClienteId(id);
    try {
      await invoke('delete_cliente', { id });
      fetchClientes();
      setDeleteTarget(null);
      showFeedback('Cliente eliminado correctamente.');
    } catch (error) {
      showFeedback(`Error al eliminar cliente: ${error}`, 'error');
    } finally {
      setDeletingClienteId('');
    }
  };

  const abonoLockRef = useRef(false);
  const abonoOperacionIdRef = useRef('');

  const handleOpenAbono = (cliente: Cliente) => {
    setClienteAbono(cliente);
    setMontoAbono('');
    abonoOperacionIdRef.current = crypto.randomUUID();
    setOpenAbono(true);
  };

  const handleOpenFiscal = async (cliente: Cliente) => {
    setLoadingFiscalId(cliente.id);
    setClienteFiscal(cliente);
    setRfc('');
    setRazonSocial(cliente.nombre);
    setRegimenFiscal('626');
    setCodigoPostalFiscal('');
    setOpenFiscal(true);
    try {
      const data = await invoke<ClienteDatosFiscales | null>('get_cliente_datos_fiscales', {
        clienteId: cliente.id,
      });
      if (data) {
        setRfc(data.rfc);
        setRazonSocial(data.razonSocial);
        setRegimenFiscal(data.regimenFiscal);
        setCodigoPostalFiscal(data.codigoPostal);
      }
      setInitialSnapshotFiscal({ rfc: data?.rfc ?? '', razonSocial: data?.razonSocial ?? (cliente.nombre), regimenFiscal: data?.regimenFiscal ?? '626', codigoPostalFiscal: data?.codigoPostal ?? '' });
    } catch (error) {
      setInitialSnapshotFiscal({ rfc: '', razonSocial: cliente.nombre, regimenFiscal: '626', codigoPostalFiscal: '' });
      showFeedback(`Error al cargar datos fiscales: ${error}`, 'error');
    } finally {
      setLoadingFiscalId('');
    }
  };

  const handleGuardarFiscal = async () => {
    if (!clienteFiscal) return;
    const confirmed = await confirmAction({
      title: 'Guardar datos fiscales',
      message: `¿Confirmas guardar los datos fiscales de "${clienteFiscal.nombre}"?`,
      confirmText: 'Guardar',
    });
    if (!confirmed) return;
    setSavingFiscal(true);
    try {
      await invoke('guardar_cliente_datos_fiscales', {
        datos: {
          clienteId: clienteFiscal.id,
          rfc: rfc.trim().toUpperCase(),
          razonSocial: razonSocial.trim(),
          regimenFiscal,
          codigoPostal: codigoPostalFiscal.trim(),
        },
      });
      setOpenFiscal(false);
      setClienteFiscal(null);
      showFeedback('Datos fiscales guardados correctamente.');
    } catch (error) {
      showFeedback(`Error al guardar datos fiscales: ${error}`, 'error');
    } finally {
      setSavingFiscal(false);
    }
  };

  const handleRegistrarAbono = async () => {
    if (abonoLockRef.current || savingAbono) return;
    if (!clienteAbono || !user?.id) return;
    if (!montoAbonoValido) {
      showFeedback('Captura un abono válido, mayor a cero y no superior al saldo deudor.', 'warning');
      return;
    }

    abonoLockRef.current = true;
    try {
      const confirmed = await confirmAction({
        title: 'Registrar abono',
        message: `¿Confirmas registrar un abono por ${formatMoney(parseMoneyInput(montoAbono))} a "${clienteAbono.nombre}"?`,
        confirmText: 'Registrar',
      });
      if (!confirmed) return;

      setSavingAbono(true);
      const operacionId = abonoOperacionIdRef.current || crypto.randomUUID();
      abonoOperacionIdRef.current = operacionId;
      await invoke('registrar_abono', {
        abono: {
          id: operacionId,
          operacionId,
          clienteId: clienteAbono.id,
          monto: parseMoneyInput(montoAbono),
          fecha: new Date().toISOString(),
          usuarioId: user.id,
        },
      });
      abonoOperacionIdRef.current = '';
      setOpenAbono(false);
      setClienteAbono(null);
      fetchClientes();
      showFeedback('Abono registrado correctamente.');
    } catch (error) {
      showFeedback(`Error al registrar abono: ${error}`, 'error');
    } finally {
      abonoLockRef.current = false;
      setSavingAbono(false);
    }
  };

  const filtered = clientesEnriquecidos.filter((cliente) => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || (
      cliente.nombre.toLowerCase().includes(q) ||
      cliente.telefono.toLowerCase().includes(q) ||
      cliente.direccion.toLowerCase().includes(q)
    );
    const matchesEstado =
      estadoFiltro === 'TODOS' ||
      (estadoFiltro === 'CON_DEUDA' && cliente.saldoDeudor > 0) ||
      (estadoFiltro === 'VENCIDOS' && cliente.montoVencido > 0) ||
      (estadoFiltro === 'AL_DIA' && cliente.saldoDeudor > 0 && cliente.montoVencido <= 0) ||
      (estadoFiltro === 'SIN_CREDITO' && cliente.limiteCredito <= 0);
    return matchesSearch && matchesEstado;
  });
  const clientesPager = useLocalPagination(filtered);

  const resumen = {
    clientesConSaldo: clientesEnriquecidos.filter((cliente) => cliente.saldoDeudor > 0).length,
    carteraActiva: clientesEnriquecidos.reduce((acc, cliente) => acc + cliente.saldoDeudor, 0),
    carteraVencida: clientesEnriquecidos.reduce((acc, cliente) => acc + cliente.montoVencido, 0),
    creditoDisponible: clientesEnriquecidos.reduce((acc, cliente) => acc + cliente.disponible, 0),
  };

  const estadoChip = (estado: string) => {
    if (estado === 'VENCIDO') return <Chip size="small" color="error" variant="outlined" label="Vencido" />;
    if (estado === 'POR_VENCER') return <Chip size="small" color="warning" variant="outlined" label="Por vencer" />;
    if (estado === 'AL_DIA') return <Chip size="small" color="success" variant="outlined" label="Al día" />;
    if (estado === 'SIN_CREDITO') return <Chip size="small" variant="outlined" label="Sin crédito" />;
    return <Chip size="small" variant="outlined" label="Sin saldo" />;
  };

  const clienteHasChanges = useDirty({ nombres, apellidoPaterno, apellidoMaterno, telefono, direccion, limiteCredito, diasCredito, tipoCliente }, initialSnapshotCliente);
  const clienteSaveDisabled = savingCliente || clienteFormInvalido || (editMode && !clienteHasChanges);
  const abonoSaveDisabled = savingAbono || !montoAbonoValido;
  const fiscalHasChanges = useDirty({ rfc, razonSocial, regimenFiscal, codigoPostalFiscal }, initialSnapshotFiscal);
  const rfcLimpio = rfc.replace(/\s+/g, '').toUpperCase();
  const rfcValido = RFC_SAT_PATTERN.test(rfcLimpio);
  const rfcInvalido = rfcLimpio.length > 0 && !rfcValido;
  const regimenValido = regimenesFiscales.some((item) => item.codigo === regimenFiscal);
  const regimenInvalido = regimenFiscal.trim().length > 0 && regimenesFiscales.length > 0 && !regimenValido;
  const cpFiscalLimpio = codigoPostalFiscal.trim();
  const cpFiscalValido = /^\d{5}$/.test(cpFiscalLimpio);
  const cpFiscalInvalido = cpFiscalLimpio.length > 0 && !cpFiscalValido;
  const fiscalSaveDisabled =
    savingFiscal || !rfcValido || !razonSocial.trim() || !regimenValido || !cpFiscalValido || !fiscalHasChanges;

  useDialogHotkeys({
    open: openCliente,
    disabled: clienteSaveDisabled,
    cancelDisabled: savingCliente,
    onConfirm: handleSaveCliente,
    onCancel: () => setOpenCliente(false),
  });
  useDialogHotkeys({
    open: openAbono,
    disabled: abonoSaveDisabled,
    cancelDisabled: savingAbono,
    onConfirm: handleRegistrarAbono,
    onCancel: () => setOpenAbono(false),
  });
  useDialogHotkeys({
    open: openFiscal,
    disabled: fiscalSaveDisabled,
    cancelDisabled: savingFiscal,
    onConfirm: handleGuardarFiscal,
    onCancel: () => setOpenFiscal(false),
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, gap: 2, flexWrap: 'wrap' }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>Clientes y Crédito</Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ModuleHelpButton moduleId="clientes" />
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => handleOpenCliente()} disableElevation>
            Nuevo cliente
          </Button>
        </Box>
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(4, 1fr)' }, mb: 2 }}>
          <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" color="text.secondary">Clientes con saldo</Typography>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>{resumen.clientesConSaldo}</Typography>
          </Paper>
          <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" color="text.secondary">Cartera activa</Typography>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>{formatMoney(resumen.carteraActiva)}</Typography>
          </Paper>
          <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" color="text.secondary">Cartera vencida</Typography>
            <Typography variant="h6" sx={{ fontWeight: 800, color: resumen.carteraVencida > 0 ? 'error.main' : 'text.primary' }}>{formatMoney(resumen.carteraVencida)}</Typography>
          </Paper>
          <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" color="text.secondary">Crédito disponible</Typography>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>{formatMoney(resumen.creditoDisponible)}</Typography>
          </Paper>
        </Box>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' } }}>
          <TextField
            label="Buscar cliente por nombre, teléfono o dirección"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            fullWidth
          />
          <TextField
            select
            label="Estado de cartera"
            value={estadoFiltro}
            onChange={(event) => setEstadoFiltro(event.target.value)}
            fullWidth
          >
            <MenuItem value="TODOS">Todos</MenuItem>
            <MenuItem value="CON_DEUDA">Con deuda</MenuItem>
            <MenuItem value="VENCIDOS">Vencidos</MenuItem>
            <MenuItem value="AL_DIA">Al día</MenuItem>
            <MenuItem value="SIN_CREDITO">Sin crédito</MenuItem>
          </TextField>
        </Box>
      </Paper>

      <BusinessTable
        showRowNumber
        rowNumberPage={clientesPager.page}
        rowNumberPageSize={clientesPager.pageSize}
        headers={[
          { label: 'Cliente' },
          { label: 'Tipo' },
          { label: 'Teléfono' },
          { label: 'Límite Crédito' },
          { label: 'Disponible' },
          { label: 'Saldo Deudor' },
          { label: 'Estado', align: 'center' },
          { label: 'Acciones', align: 'center' },
        ]}
      >
        <TableBody>
              {clientesPager.paginatedRows.map((cliente, index) => (
                <TableRow key={cliente.id} hover>
                  <RowNumberCell index={index} />
                  <TableCell>{cliente.nombre}</TableCell>
                  <TableCell>{cliente.tipoCliente || 'CONSUMIDOR'}</TableCell>
                  <TableCell>{cliente.telefono || '-'}</TableCell>
                  <TableCell>{formatMoney(cliente.limiteCredito)}</TableCell>
                  <TableCell>{formatMoney(cliente.disponible)}</TableCell>
                  <TableCell>{formatMoney(cliente.saldoDeudor)}</TableCell>
                  <TableCell align="center">{estadoChip(cliente.estadoCredito)}</TableCell>
                  <TableCell align="center">
                    <IconButton color="primary" size="small" sx={{ mr: 1 }} onClick={() => handleOpenCliente(cliente)} disabled={Boolean(deletingClienteId)}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                    <IconButton color="success" size="small" sx={{ mr: 1 }} onClick={() => handleOpenAbono(cliente)} disabled={Boolean(deletingClienteId)}>
                      <AbonoIcon fontSize="small" />
                    </IconButton>
                    <IconButton color="info" size="small" sx={{ mr: 1 }} onClick={() => handleOpenFiscal(cliente)} disabled={Boolean(deletingClienteId) || Boolean(loadingFiscalId)}>
                      {loadingFiscalId === cliente.id ? <CircularProgress size={18} /> : <FiscalIcon fontSize="small" />}
                    </IconButton>
                    <IconButton color="error" size="small" onClick={() => setDeleteTarget(cliente)} disabled={Boolean(deletingClienteId)}>
                      {deletingClienteId === cliente.id ? <CircularProgress size={18} /> : <DeleteIcon fontSize="small" />}
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} align="center">
                    <EmptyState icon={<PeopleOutlined />} title="No hay clientes registrados." />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
          page={clientesPager.page}
          pageSize={clientesPager.pageSize}
          totalPages={clientesPager.totalPages}
          totalRows={clientesPager.totalRows}
          fromRow={clientesPager.fromRow}
          toRow={clientesPager.toRow}
          canPreviousPage={clientesPager.canPreviousPage}
          canNextPage={clientesPager.canNextPage}
          onPreviousPage={clientesPager.previousPage}
          onNextPage={clientesPager.nextPage}
          onPageSizeChange={clientesPager.setPageSize}
          rowLabel="clientes"
        />

      <Dialog open={openCliente} onClose={savingCliente ? undefined : () => setOpenCliente(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editMode ? 'Editar cliente' : 'Nuevo cliente'}</DialogTitle>
        <Divider />
        <DialogContent sx={{ gap: 2.5 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            <TextField label="Nombre(s)" value={nombres} onChange={(e) => setNombres(e.target.value)} required />
            <TextField label="Apellido paterno" value={apellidoPaterno} onChange={(e) => setApellidoPaterno(e.target.value)} required />
            <TextField label="Apellido materno" value={apellidoMaterno} onChange={(e) => setApellidoMaterno(e.target.value)} />
            <TextField label="Teléfono" value={telefono} onChange={(e) => setTelefono(e.target.value)} />
            <TextField label="Dirección" value={direccion} onChange={(e) => setDireccion(e.target.value)} />
            <TextField
              label="Límite de crédito"
              type="number"
              value={limiteCredito}
              onChange={(e) => setLimiteCredito(e.target.value)}
              error={Boolean(limiteCredito) && !limiteCreditoValido}
              helperText={
                Boolean(limiteCredito) && !limiteCreditoValido
                  ? 'Debe ser mayor o igual a cero y tener máximo 2 decimales.'
                  : limiteCreditoMenorASaldo
                    ? `No puede ser menor al saldo deudor actual: ${formatMoney(saldoEdicion)}.`
                  : 'Usa 0 para clientes sin crédito autorizado.'
              }
              slotProps={{ htmlInput: { min: 0, step: '0.01' } }}
            />
            <TextField
              label="Tipo de cliente"
              select
              value={tipoCliente}
              onChange={(e) => setTipoCliente(e.target.value)}
              helperText="Define qué precio se aplica al venderle en el POS."
            >
              <MenuItem value="CONSUMIDOR">Consumidor (mostrador)</MenuItem>
              <MenuItem value="MEDIO_MAYOREO">Medio Mayoreo</MenuItem>
              <MenuItem value="MAYOREO">Mayoreo</MenuItem>
              <MenuItem value="DISTRIBUIDOR">Distribuidor</MenuItem>

            </TextField>
            <TextField
              label="Días de crédito"
              type="number"
              value={diasCredito}
              onChange={(e) => setDiasCredito(e.target.value)}
              helperText="Días para vencer la venta a crédito. 0 = sin vencimiento."
              slotProps={{ htmlInput: { min: 0, max: 365, step: '1' } }}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setOpenCliente(false)} disabled={savingCliente}>Cancelar</Button>
          <AsyncButton
            onClick={handleSaveCliente}
            variant="contained"
            startIcon={<SaveIcon />}
            disableElevation
            disabled={clienteSaveDisabled}
            loading={savingCliente}
            loadingText="Guardando..."
          >
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={openAbono} onClose={savingAbono ? undefined : () => setOpenAbono(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Registrar abono</DialogTitle>
        <DialogContent sx={{ gap: 2 }}>
          <Typography variant="body2">
            Cliente: <strong>{clienteAbono?.nombre}</strong>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Saldo pendiente: {formatMoney(clienteAbono?.saldoDeudor ?? 0)}
          </Typography>
          <TextField
            label="Monto del abono"
            type="number"
            fullWidth
            value={montoAbono}
            onChange={(e) => setMontoAbono(e.target.value)}
            error={Boolean(montoAbono) && !montoAbonoValido}
            helperText={
              Boolean(montoAbono) && !montoAbonoValido
                ? 'Debe ser mayor a cero, máximo 2 decimales y no superar el saldo.'
                : 'El abono se registrará como ingreso en la caja abierta.'
            }
            slotProps={{ htmlInput: { min: 0.01, step: '0.01', inputMode: 'decimal' } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpenAbono(false)} disabled={savingAbono}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            onClick={handleRegistrarAbono}
            disabled={abonoSaveDisabled}
            loading={savingAbono}
            loadingText="Registrando..."
          >
            Registrar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog open={openFiscal} onClose={savingFiscal ? undefined : () => setOpenFiscal(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Datos Fiscales (SAT)</DialogTitle>
        <Divider />
        <DialogContent sx={{ gap: 2 }}>
          <Typography variant="body2" color="text.secondary">
            Cliente: <strong>{clienteFiscal?.nombre}</strong>
          </Typography>
          <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <TextField
              label="RFC"
              value={rfc}
              onChange={(e) => setRfc(e.target.value.replace(/\s+/g, '').toUpperCase().slice(0, 13))}
              required
              error={rfcInvalido}
              helperText={rfcInvalido ? 'Formato SAT inválido (12 o 13 caracteres, ej. ABC010101AB1).' : 'Mayúsculas y sin espacios'}
              slotProps={{ htmlInput: { maxLength: 13 } }}
            />
            <TextField
              select
              label="Régimen fiscal"
              value={regimenValido ? regimenFiscal : ''}
              onChange={(e) => setRegimenFiscal(e.target.value)}
              required
              error={regimenInvalido}
              helperText={regimenInvalido ? `El régimen "${regimenFiscal}" no es válido; selecciona uno del catálogo.` : undefined}
            >
              {regimenesFiscales.map((regimen) => (
                <MenuItem key={regimen.codigo} value={regimen.codigo}>
                  {regimen.codigo} - {regimen.descripcion}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Razón social"
              value={razonSocial}
              onChange={(e) => setRazonSocial(e.target.value)}
              required
              sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}
            />
            <TextField
              label="Código postal fiscal"
              value={codigoPostalFiscal}
              onChange={(e) => setCodigoPostalFiscal(e.target.value.slice(0, 5))}
              required
              error={cpFiscalInvalido}
              helperText={cpFiscalInvalido ? 'El código postal debe tener exactamente 5 dígitos.' : '5 dígitos numéricos'}
              slotProps={{ htmlInput: { maxLength: 5, inputMode: 'numeric' } }}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setOpenFiscal(false)} disabled={savingFiscal}>Cancelar</Button>
          <AsyncButton
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={handleGuardarFiscal}
            disabled={fiscalSaveDisabled}
            loading={savingFiscal}
            loadingText="Guardando..."
            disableElevation
          >
            Guardar datos SAT
          </AsyncButton>
        </DialogActions>
      </Dialog>
      <ConfirmActionDialog
        open={Boolean(deleteTarget)}
        title="Eliminar cliente"
        message={`¿Eliminar el cliente "${deleteTarget?.nombre ?? ''}"?`}
        confirmText="Eliminar"
        confirmColor="error"
        loading={Boolean(deletingClienteId)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) return handleDeleteCliente(deleteTarget.id);
        }}
      />
    </Box>
  );
}
