import { useState } from 'react';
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
  FormControlLabel,
  InputAdornment,
  IconButton,
  MenuItem,
  Paper,
  Switch,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add as AddIcon,
  Apartment as ApartmentIcon,
  CheckCircleOutlined as CheckCircleOutlinedIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  Lock as LockIcon,
  LockOpen as LockOpenIcon,
  PersonOutlined,
  Save as SaveIcon,
  WarningAmberOutlined as WarningAmberOutlinedIcon,
} from '@mui/icons-material';
import { invoke } from '@tauri-apps/api/core';
import { AutorizacionSucursal, Usuario } from '../types';
import { Role } from '../../auth/types';
import { EmptyState } from '../../shared/components/EmptyState';
import { AsyncButton } from '../../shared/components/AsyncButton';
import { OtpInput } from '../../shared/components/OtpInput';
import { BusinessTable, RowNumberCell } from '../../shared/components/BusinessTable';
import { ConfirmActionDialog } from '../../shared/components/ConfirmActionDialog';
import { TableActions } from '../../shared/components/TableActions';
import { TablePager } from '../../shared/components/TablePager';
import { useConfirm } from '../../shared/context/ConfirmContext';
import { useDialogHotkeys } from '../../shared/hooks/useDialogHotkeys';
import { useDirty } from '../../shared/hooks/useDirty';
import { useFeedback } from '../../shared/hooks/useFeedback';
import { useLocalPagination } from '../../shared/hooks/useLocalPagination';
import { ModuleHelpButton } from '../../shared/components/ModuleHelpButton';
import { PasswordField } from '../../shared/components/PasswordField';
import {
  getPasswordPolicyHint,
  isValidEmailFormat,
  usePasswordPolicy,
  validatePasswordPolicy,
} from '../../shared/utils/passwordPolicy';

import { useAuth } from '../../auth/context/AuthContext';
import { useCatalogos } from '../../catalogos/context/CatalogosContext';

function splitNombreCompleto(nombreCompleto: string) {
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

function buildNombreCompleto(nombres: string, apellidoPaterno: string, apellidoMaterno: string) {
  return [nombres, apellidoPaterno, apellidoMaterno]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(' ');
}

export function UsuariosView() {
  const { user: usuarioSesion } = useAuth();
  const { usuarios, sucursales, refreshCatalogos } = useCatalogos();
  const { showFeedback } = useFeedback();
  const { confirmAction } = useConfirm();
  const isAdmin = usuarioSesion?.role === 'ADMIN';

  const [open, setOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [currentId, setCurrentId] = useState('');
  const [nombres, setNombres] = useState('');
  const [apellidoPaterno, setApellidoPaterno] = useState('');
  const [apellidoMaterno, setApellidoMaterno] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('USUARIO');
  const [sucursalId, setSucursalId] = useState('');
  const [activo, setActivo] = useState(true);
  const [password, setPassword] = useState('');
  const [search, setSearch] = useState('');
  const [initialSnapshot, setInitialSnapshot] = useState<{ nombres: string; apellidoPaterno: string; apellidoMaterno: string; email: string; role: Role; sucursalId: string; activo: boolean } | null>(null);
  const [emailVerificado, setEmailVerificado] = useState(false);
  const [verificandoEmail, setVerificandoEmail] = useState(false);
  const [openVerificarEmail, setOpenVerificarEmail] = useState(false);
  const [codigoVerificacion, setCodigoVerificacion] = useState('');
  const [enviandoCodigo, setEnviandoCodigo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const [togglingId, setTogglingId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Usuario | null>(null);
  const [accesosUsuario, setAccesosUsuario] = useState<Usuario | null>(null);
  const [accesos, setAccesos] = useState<AutorizacionSucursal[]>([]);
  const [cargandoAccesos, setCargandoAccesos] = useState(false);
  const [sucursalAutorizar, setSucursalAutorizar] = useState('');
  const [otorgando, setOtorgando] = useState(false);
  const [revocandoId, setRevocandoId] = useState('');

  const esSuperadmin = usuarioSesion?.role === 'SUPERADMIN';

  const getSucursalName = (id: string) => sucursales.find((sucursal) => sucursal.id === id)?.nombre ?? id;

  const canManageUsuario = (usuario: Usuario) => {
    if (!usuarioSesion || usuario.id === usuarioSesion.id) return false;
    if (usuarioSesion.role === 'SUPERADMIN') return true;
    return usuario.role === 'USUARIO' && usuario.sucursalId === usuarioSesion.sucursalId;
  };

  const handleOpen = (usuario?: Usuario) => {
    if (usuario && !canManageUsuario(usuario)) {
      showFeedback('No puedes modificar esta cuenta con tu rol actual.', 'warning');
      return;
    }

    if (usuario) {
      const nombreSeparado = splitNombreCompleto(usuario.nombre);
      setEditMode(true);
      setCurrentId(usuario.id);
      setNombres(nombreSeparado.nombres);
      setApellidoPaterno(nombreSeparado.apellidoPaterno);
      setApellidoMaterno(nombreSeparado.apellidoMaterno);
      setEmail(usuario.email);
      setRole(usuario.role);
      setSucursalId(usuario.sucursalId);
    setActivo(usuario.activo ?? true);
    setEmailVerificado(usuario.emailVerificado ?? false);
    setPassword('');
      setInitialSnapshot({ nombres: nombreSeparado.nombres, apellidoPaterno: nombreSeparado.apellidoPaterno, apellidoMaterno: nombreSeparado.apellidoMaterno, email: usuario.email, role: usuario.role, sucursalId: usuario.sucursalId, activo: usuario.activo ?? true });
    } else {
      setEditMode(false);
      setCurrentId(crypto.randomUUID());
      setNombres('');
      setApellidoPaterno('');
      setApellidoMaterno('');
      setEmail('');
      setRole('USUARIO');
      setActivo(true);
      setPassword('');
      setInitialSnapshot(null);
      if (isAdmin && usuarioSesion?.sucursalId) {
        setSucursalId(usuarioSesion.sucursalId);
      } else {
        setSucursalId(sucursales[0]?.id ?? '');
      }
    }

    setOpen(true);
  };

  const handleClose = () => {
    if (saving) return;
    setOpen(false);
  };

  const handleEnviarCodigo = async () => {
    if (!email.trim()) return;
    setEnviandoCodigo(true);
    try {
      await invoke('enviar_codigo_verificacion', { email: email.trim() });
      showFeedback('Código enviado. Revisa el correo.', 'success');
      setOpenVerificarEmail(true);
    } catch (error) {
      showFeedback(`Error al enviar código: ${error}`, 'error');
    } finally {
      setEnviandoCodigo(false);
    }
  };

  const handleVerificarCodigo = async () => {
    if (!codigoVerificacion.trim()) return;
    setVerificandoEmail(true);
    try {
      await invoke('verificar_codigo', { email: email.trim(), codigo: codigoVerificacion.trim() });
      setEmailVerificado(true);
      setOpenVerificarEmail(false);
      setCodigoVerificacion('');
      await refreshCatalogos();
      showFeedback('Correo verificado exitosamente.', 'success');
    } catch (error) {
      showFeedback(`Código inválido: ${error}`, 'error');
    } finally {
      setVerificandoEmail(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    const effectiveRole: Role = isAdmin ? 'USUARIO' : role;
    const effectiveSucursalId = isAdmin ? usuarioSesion?.sucursalId || '' : sucursalId;

    if (isAdmin && !effectiveSucursalId) {
      showFeedback('Tu cuenta no tiene sucursal asignada.', 'warning');
      return;
    }

    const usuario: Usuario = {
      id: currentId,
      nombre: buildNombreCompleto(nombres, apellidoPaterno, apellidoMaterno),
      email: email.trim(),
      role: effectiveRole,
      sucursalId: effectiveSucursalId,
      activo,
      emailVerificado,
    };

    const confirmed = await confirmAction({
      title: editMode ? 'Actualizar usuario' : 'Crear usuario',
      message: `¿Confirmas ${editMode ? 'actualizar' : 'crear'} la cuenta de "${usuario.nombre}" con rol ${usuario.role}?`,
      confirmText: editMode ? 'Actualizar' : 'Crear',
      confirmColor: 'primary',
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      if (editMode) {
        await invoke('update_usuario', { id: currentId, usuario });
      } else {
        await invoke('create_usuario', { usuario, password });
      }
      handleClose();
      await refreshCatalogos();
      showFeedback(editMode ? 'Usuario actualizado correctamente.' : 'Usuario creado correctamente.');
    } catch (error) {
      console.error('Error al guardar usuario:', error);
      showFeedback(`Error al guardar: ${error}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const usuario = usuarios.find((item) => item.id === id);
    if (usuario && !canManageUsuario(usuario)) {
      showFeedback('No puedes eliminar esta cuenta con tu rol actual.', 'warning');
      return;
    }

    setDeletingId(id);
    try {
      await invoke('delete_usuario', { id });
      await refreshCatalogos();
      setDeleteTarget(null);
      showFeedback('Usuario eliminado correctamente.');
    } catch (error) {
      console.error('Error al eliminar usuario:', error);
      showFeedback(`Error al eliminar: ${error}`, 'error');
    } finally {
      setDeletingId('');
    }
  };

  const handleToggleActivo = async (usuario: Usuario) => {
    if (!canManageUsuario(usuario)) {
      showFeedback('No puedes cambiar el acceso de esta cuenta con tu rol actual.', 'warning');
      return;
    }

    const nextActivo = !(usuario.activo ?? true);
    const confirmed = await confirmAction({
      title: nextActivo ? 'Reactivar acceso' : 'Bloquear acceso',
      message: nextActivo
        ? `¿Permitir que "${usuario.nombre}" vuelva a iniciar sesión?`
        : `¿Bloquear temporalmente el acceso de "${usuario.nombre}"? Su historial se conservará.`,
      confirmText: nextActivo ? 'Reactivar' : 'Bloquear',
      confirmColor: nextActivo ? 'primary' : 'warning',
    });
    if (!confirmed) return;

    setTogglingId(usuario.id);
    try {
      await invoke('set_usuario_activo', { id: usuario.id, activo: nextActivo });
      await refreshCatalogos();
      showFeedback(nextActivo ? 'Acceso reactivado correctamente.' : 'Acceso bloqueado correctamente.');
    } catch (error) {
      console.error('Error al cambiar acceso de usuario:', error);
      showFeedback(`Error al cambiar acceso: ${error}`, 'error');
    } finally {
      setTogglingId('');
    }
  };

  const handleAbrirAccesos = async (usuario: Usuario) => {
    setAccesosUsuario(usuario);
    setAccesos([]);
    setSucursalAutorizar('');
    setCargandoAccesos(true);
    try {
      const resultado = await invoke<AutorizacionSucursal[]>('listar_usuarios_sucursales_autorizadas', {
        usuarioId: usuario.id,
      });
      setAccesos(resultado);
    } catch (error) {
      console.error('Error al consultar accesos:', error);
      showFeedback(`Error al consultar accesos: ${error}`, 'error');
    } finally {
      setCargandoAccesos(false);
    }
  };

  const handleOtorgar = async () => {
    if (!accesosUsuario || !sucursalAutorizar) return;
    setOtorgando(true);
    try {
      await invoke('otorgar_acceso_sucursal', {
        usuarioId: accesosUsuario.id,
        sucursalId: sucursalAutorizar,
      });
      showFeedback('Acceso otorgado correctamente.', 'success');
      setSucursalAutorizar('');
      await handleAbrirAccesos(accesosUsuario);
    } catch (error) {
      console.error('Error al otorgar acceso:', error);
      showFeedback(`Error al otorgar acceso: ${error}`, 'error');
    } finally {
      setOtorgando(false);
    }
  };

  const handleRevocar = async (acceso: AutorizacionSucursal) => {
    if (!accesosUsuario) return;
    const confirmed = await confirmAction({
      title: 'Revocar acceso a sucursal',
      message: `¿Revocar el acceso de "${accesosUsuario.nombre}" a "${acceso.sucursalNombre}"? Podrá volver a autorizarse en cualquier momento.`,
      confirmText: 'Revocar',
      confirmColor: 'error',
    });
    if (!confirmed) return;
    setRevocandoId(acceso.sucursalId);
    try {
      await invoke('revocar_acceso_sucursal', {
        usuarioId: accesosUsuario.id,
        sucursalId: acceso.sucursalId,
      });
      showFeedback('Acceso revocado.', 'success');
      await handleAbrirAccesos(accesosUsuario);
    } catch (error) {
      console.error('Error al revocar acceso:', error);
      showFeedback(`Error al revocar acceso: ${error}`, 'error');
    } finally {
      setRevocandoId('');
    }
  };

  const filteredUsuarios = usuarios.filter((usuario) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return (
      usuario.nombre.toLowerCase().includes(query) ||
      usuario.email.toLowerCase().includes(query) ||
      usuario.role.toLowerCase().includes(query) ||
      getSucursalName(usuario.sucursalId).toLowerCase().includes(query) ||
      ((usuario.activo ?? true) ? 'activo' : 'bloqueado').includes(query)
    );
  });
  const usuariosPager = useLocalPagination(filteredUsuarios);

  const passwordPolicy = usePasswordPolicy(open);
  const effectiveRole: Role = isAdmin ? 'USUARIO' : role;
  const emailInvalido = email.trim().length > 0 && !isValidEmailFormat(email);
  const passwordError = !editMode && password.length > 0 ? validatePasswordPolicy(effectiveRole, password, passwordPolicy) : null;
  const hasChanges = useDirty({ nombres, apellidoPaterno, apellidoMaterno, email, role, sucursalId, activo }, initialSnapshot);
  const saveDisabled =
    saving ||
    !nombres.trim() ||
    !apellidoPaterno.trim() ||
    !email.trim() ||
    emailInvalido ||
    (!editMode && (!password.trim() || Boolean(validatePasswordPolicy(effectiveRole, password, passwordPolicy)))) ||
    !(isAdmin ? usuarioSesion?.sucursalId : sucursalId) ||
    (editMode && !hasChanges);

  useDialogHotkeys({
    open,
    disabled: saveDisabled,
    cancelDisabled: saving,
    onConfirm: handleSave,
    onCancel: handleClose,
  });

  return (
    <Box sx={{ width: '100%', mt: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700, color: 'text.primary' }}>
          Gestión de usuarios
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ModuleHelpButton moduleId="usuarios" />
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => handleOpen()}
            disableElevation
            sx={{ borderRadius: '8px', px: 3 }}
          >
            Nuevo usuario
          </Button>
        </Box>
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            label="Buscar usuario por nombre, correo, rol, sucursal o estado"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            fullWidth
          />
          <TableActions
            filename="usuarios"
            rows={filteredUsuarios.map((usuario) => ({
              nombre: usuario.nombre,
              email: usuario.email,
              rol: usuario.role,
              sucursal: getSucursalName(usuario.sucursalId),
              estado: (usuario.activo ?? true) ? 'Activo' : 'Bloqueado',
            }))}
            columns={[
              { key: 'nombre', label: 'Nombre' },
              { key: 'email', label: 'Email' },
              { key: 'rol', label: 'Rol' },
              { key: 'sucursal', label: 'Sucursal' },
              { key: 'estado', label: 'Estado' },
            ]}
          />
        </Box>
      </Paper>

      <BusinessTable
        headers={[
          { label: 'Nombre' },
          { label: 'Email' },
          { label: 'Rol' },
          { label: 'Sucursal' },
          { label: 'Estado' },
          { label: 'Acciones', align: 'center' },
        ]}
        minWidth={760}
        resetScrollKey={`${search}-${usuariosPager.page}-${usuariosPager.pageSize}-${usuariosPager.totalRows}`}
        showRowNumber
        rowNumberPage={usuariosPager.page}
        rowNumberPageSize={usuariosPager.pageSize}
      >
        <TableBody>
              {usuariosPager.paginatedRows.map((usuario, index) => (
                <TableRow key={usuario.id} hover sx={{ '&:last-child td, &:last-child th': { border: 0 } }}>
                  <RowNumberCell index={index} />
                  <TableCell>{usuario.nombre}</TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
                      {usuario.email}
                      <Tooltip title={usuario.emailVerificado ? 'Correo verificado' : 'Correo pendiente de verificación'} arrow>
                        <Box
                          sx={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: 26,
                            height: 26,
                            borderRadius: '50%',
                            color: usuario.emailVerificado ? 'success.main' : 'warning.main',
                            bgcolor: usuario.emailVerificado ? 'success.50' : 'warning.50',
                            border: '1px solid',
                            borderColor: usuario.emailVerificado ? 'success.light' : 'warning.light',
                            cursor: 'help',
                          }}
                        >
                          {usuario.emailVerificado ? (
                            <CheckCircleOutlinedIcon sx={{ fontSize: 16 }} />
                          ) : (
                            <WarningAmberOutlinedIcon sx={{ fontSize: 16 }} />
                          )}
                        </Box>
                      </Tooltip>
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Chip
                      label={usuario.role}
                      color={usuario.role === 'SUPERADMIN' ? 'error' : usuario.role === 'ADMIN' ? 'warning' : 'primary'}
                      variant="outlined"
                      size="small"
                      sx={{ borderRadius: '6px', fontWeight: 500 }}
                    />
                  </TableCell>
                  <TableCell>{getSucursalName(usuario.sucursalId)}</TableCell>
                  <TableCell>
                    <Chip
                      label={(usuario.activo ?? true) ? 'Activo' : 'Bloqueado'}
                      color={(usuario.activo ?? true) ? 'success' : 'default'}
                      size="small"
                      variant={(usuario.activo ?? true) ? 'outlined' : 'filled'}
                      sx={{ borderRadius: '6px', fontWeight: 600 }}
                    />
                  </TableCell>
                  <TableCell align="center">
                    <Tooltip title="Editar usuario">
                      <span>
                        <IconButton
                          color="primary"
                          onClick={() => handleOpen(usuario)}
                          size="small"
                          disabled={!canManageUsuario(usuario) || Boolean(deletingId) || Boolean(togglingId)}
                          sx={{ mr: 1 }}
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title={(usuario.activo ?? true) ? 'Bloquear acceso' : 'Reactivar acceso'}>
                      <span>
                        <IconButton
                          color={(usuario.activo ?? true) ? 'warning' : 'success'}
                          onClick={() => void handleToggleActivo(usuario)}
                          size="small"
                          disabled={!canManageUsuario(usuario) || Boolean(deletingId) || Boolean(togglingId)}
                          sx={{ mr: 1 }}
                        >
                          {togglingId === usuario.id ? (
                            <CircularProgress size={18} />
                          ) : (usuario.activo ?? true) ? (
                            <LockIcon fontSize="small" />
                          ) : (
                            <LockOpenIcon fontSize="small" />
                          )}
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title="Eliminar usuario">
                      <span>
                        <IconButton
                          color="error"
                          onClick={() => setDeleteTarget(usuario)}
                          size="small"
                          disabled={!canManageUsuario(usuario) || Boolean(deletingId) || Boolean(togglingId)}
                        >
                          {deletingId === usuario.id ? <CircularProgress size={18} /> : <DeleteIcon fontSize="small" />}
                        </IconButton>
                      </span>
                    </Tooltip>
                    {esSuperadmin && (
                      <Tooltip title="Sucursales autorizadas">
                        <span>
                          <IconButton
                            color="secondary"
                            onClick={() => void handleAbrirAccesos(usuario)}
                            size="small"
                            disabled={Boolean(deletingId) || Boolean(togglingId) || Boolean(revocandoId)}
                            sx={{ ml: 1 }}
                          >
                            <ApartmentIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {filteredUsuarios.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} align="center">
                    <EmptyState icon={<PersonOutlined />} title="No hay usuarios registrados." />
                  </TableCell>
                </TableRow>
              )}
        </TableBody>
      </BusinessTable>
      <TablePager
          page={usuariosPager.page}
          pageSize={usuariosPager.pageSize}
          totalPages={usuariosPager.totalPages}
          totalRows={usuariosPager.totalRows}
          fromRow={usuariosPager.fromRow}
          toRow={usuariosPager.toRow}
          canPreviousPage={usuariosPager.canPreviousPage}
          canNextPage={usuariosPager.canNextPage}
          onPreviousPage={usuariosPager.previousPage}
          onNextPage={usuariosPager.nextPage}
          onPageSizeChange={usuariosPager.setPageSize}
          rowLabel="usuarios"
        />

      <Dialog open={open} onClose={saving ? undefined : handleClose} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 600, pb: 1 }}>
          {editMode ? 'Editar usuario' : 'Nuevo usuario'}
        </DialogTitle>
        <Divider />
        <DialogContent>
          <Box component="form" sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <TextField label="Nombres" value={nombres} onChange={(event) => setNombres(event.target.value)} fullWidth required />
            <TextField label="Apellido paterno" value={apellidoPaterno} onChange={(event) => setApellidoPaterno(event.target.value)} fullWidth required />
            <TextField label="Apellido materno" value={apellidoMaterno} onChange={(event) => setApellidoMaterno(event.target.value)} fullWidth />
            <TextField
              label="Email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={emailInvalido}
              helperText={emailInvalido ? 'Ingresa un correo electrónico válido.' : undefined}
              fullWidth
              required
              disabled={openVerificarEmail}
              slotProps={{
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                        <Tooltip
                          title={emailVerificado ? 'Correo verificado' : 'Correo pendiente de verificación'}
                          arrow
                        >
                          <Box
                            sx={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: 30,
                              height: 30,
                              borderRadius: '50%',
                              color: emailVerificado ? 'success.main' : 'warning.main',
                              bgcolor: emailVerificado ? 'success.50' : 'warning.50',
                              border: '1px solid',
                              borderColor: emailVerificado ? 'success.light' : 'warning.light',
                              cursor: 'help',
                            }}
                          >
                            {emailVerificado ? (
                              <CheckCircleOutlinedIcon sx={{ fontSize: 18 }} />
                            ) : (
                              <WarningAmberOutlinedIcon sx={{ fontSize: 18 }} />
                            )}
                          </Box>
                        </Tooltip>
                        {!emailVerificado && (
                          <AsyncButton
                            size="small"
                            variant="text"
                            onClick={handleEnviarCodigo}
                            loading={enviandoCodigo}
                            loadingText="Enviando..."
                            disabled={!email.trim() || emailInvalido}
                            sx={{ minWidth: 0, px: 0.75 }}
                          >
                            Verificar
                          </AsyncButton>
                        )}
                      </Box>
                    </InputAdornment>
                  ),
                },
              }}
            />
            {!editMode && (
              <PasswordField
                label="Contraseña"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                error={Boolean(passwordError)}
                helperText={passwordError ?? getPasswordPolicyHint(effectiveRole, passwordPolicy)}
                fullWidth
                required
              />
            )}
            <TextField select label="Rol" value={role} onChange={(event) => setRole(event.target.value as Role)} fullWidth required disabled={isAdmin}>
              {!isAdmin && <MenuItem value="SUPERADMIN">Super Administrador</MenuItem>}
              {!isAdmin && <MenuItem value="ADMIN">Administrador</MenuItem>}
              <MenuItem value="USUARIO">Usuario</MenuItem>
            </TextField>
            <TextField
              select
              label="Sucursal"
              value={isAdmin ? usuarioSesion?.sucursalId || '' : sucursalId}
              onChange={(event) => setSucursalId(event.target.value)}
              fullWidth
              required
              disabled={isAdmin}
            >
              {sucursales.map((sucursal) => (
                <MenuItem key={sucursal.id} value={sucursal.id}>
                  {sucursal.nombre}
                </MenuItem>
              ))}
              {sucursales.length === 0 && <MenuItem value="" disabled>No hay sucursales registradas.</MenuItem>}
            </TextField>
            <FormControlLabel
              control={<Switch checked={activo} onChange={(event) => setActivo(event.target.checked)} />}
              label={activo ? 'Acceso habilitado' : 'Acceso bloqueado temporalmente'}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={handleClose} disabled={saving} sx={{ borderRadius: '8px' }}>
            Cancelar
          </Button>
          <AsyncButton
            onClick={handleSave}
            variant="contained"
            disableElevation
            startIcon={<SaveIcon />}
            disabled={saveDisabled}
            loading={saving}
            loadingText="Guardando..."
            sx={{ borderRadius: '8px', px: 3 }}
          >
            Guardar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <Dialog
        open={openVerificarEmail}
        onClose={() => {
          if (verificandoEmail) return;
          setOpenVerificarEmail(false);
          setCodigoVerificacion('');
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 600 }}>Verificar correo</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
            Se envió un código de 6 dígitos a <strong>{email}</strong>. Ingrésalo aquí:
          </Typography>
          <OtpInput value={codigoVerificacion} onChange={setCodigoVerificacion} autoFocus disabled={verificandoEmail} />
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setOpenVerificarEmail(false);
              setCodigoVerificacion('');
            }}
            disabled={verificandoEmail}
          >
            Cancelar
          </Button>
          <AsyncButton
            variant="contained"
            onClick={handleVerificarCodigo}
            disabled={codigoVerificacion.length !== 6}
            loading={verificandoEmail}
            loadingText="Verificando..."
          >
            Verificar
          </AsyncButton>
        </DialogActions>
      </Dialog>

      <ConfirmActionDialog
        open={Boolean(deleteTarget)}
        title="Eliminar usuario"
        message={`¿Eliminar la cuenta de "${deleteTarget?.nombre ?? ''}"? Esta accion no borra su historial operativo.`}
        confirmText="Eliminar"
        confirmColor="error"
        loading={Boolean(deletingId)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) return handleDelete(deleteTarget.id);
        }}
      />

      <Dialog open={Boolean(accesosUsuario)} onClose={() => setAccesosUsuario(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 600, pb: 1 }}>
          Sucursales autorizadas — {accesosUsuario?.nombre ?? ''}
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
          {cargandoAccesos ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
              <CircularProgress size={28} />
            </Box>
          ) : accesos.length === 0 ? (
            <Typography color="text.secondary">
              Este usuario no tiene sucursales adicionales autorizadas. Solo puede iniciar sesión en su sucursal asignada.
            </Typography>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              {accesos.map((acceso) => (
                <Box
                  key={acceso.sucursalId}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    p: 1.5,
                    borderRadius: 2,
                    border: '1px solid',
                    borderColor: 'divider',
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                      {acceso.sucursalNombre}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Autorizado por {acceso.autorizadoPorNombre || acceso.autorizadoPor} · {acceso.creadoEn}
                    </Typography>
                  </Box>
                  <Tooltip title="Revocar acceso">
                    <span>
                      <IconButton
                        color="error"
                        size="small"
                        onClick={() => void handleRevocar(acceso)}
                        disabled={Boolean(revocandoId) || otorgando}
                      >
                        {revocandoId === acceso.sucursalId ? <CircularProgress size={18} /> : <DeleteIcon fontSize="small" />}
                      </IconButton>
                    </span>
                  </Tooltip>
                </Box>
              ))}
            </Box>
          )}
          <Divider />
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-end' }}>
            <TextField
              select
              label="Sucursal adicional"
              value={sucursalAutorizar}
              onChange={(event) => setSucursalAutorizar(event.target.value)}
              fullWidth
            >
              {sucursales
                .filter((sucursal) => sucursal.id !== accesosUsuario?.sucursalId)
                .filter((sucursal) => !accesos.some((acceso) => acceso.sucursalId === sucursal.id))
                .map((sucursal) => (
                  <MenuItem key={sucursal.id} value={sucursal.id}>
                    {sucursal.nombre}
                  </MenuItem>
                ))}
            </TextField>
            <AsyncButton
              variant="contained"
              disableElevation
              onClick={handleOtorgar}
              disabled={!sucursalAutorizar || otorgando}
              loading={otorgando}
              loadingText="Otorgando..."
            >
              Autorizar
            </AsyncButton>
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setAccesosUsuario(null)} disabled={otorgando} sx={{ borderRadius: '8px' }}>
            Cerrar
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
