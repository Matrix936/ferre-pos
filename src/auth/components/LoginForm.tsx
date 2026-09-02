import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAuth } from "../context/AuthContext";
import { useConfig } from "../../config/context/ConfigContext";
import { useFeedback } from "../../shared/hooks/useFeedback";
import { useDebouncedValue } from "../../shared/hooks/useDebouncedValue";
import { User } from "../types";
import { InitialSetupDialog } from "./InitialSetupDialog";
import { 
  Alert,
  Autocomplete,
  Box, 
  Button, 
  Container, 
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  TextField, 
  Typography, 
  Paper,
  keyframes
} from "@mui/material";
import { AsyncButton } from '../../shared/components/AsyncButton';
import { PasswordField } from '../../shared/components/PasswordField';
import { RecuperarPasswordDialog } from './RecuperarPasswordDialog';
import logoDefecto from "../../images/logoDefecto.png";

interface SucursalRemota {
  id: string;
  nombre: string;
  direccion: string;
  telefono: string;
  codigoPostal?: string;
}

interface LoginUsuarioOption {
  id: string;
  nombre: string;
  sucursalId: string;
  sucursalNombre: string;
}

const spin = keyframes`
  from { 
    transform: perspective(600px) rotateY(0deg); 
  }
  to { 
    transform: perspective(600px) rotateY(360deg); 
  }
`;

export function LoginForm() {
  const { login } = useAuth();
  const { logo, systemName, logoAnimationEnabled } = useConfig();
  const displayLogo = logo || logoDefecto;
  const [rememberedUser, setRememberedUser] = useState<LoginUsuarioOption | null>(() => {
    try {
      const raw = localStorage.getItem('ferre-pos:last-login-user');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        id?: string;
        nombre?: string;
        sucursalId?: string;
        sucursalNombre?: string;
      };
      if (!parsed?.id || !parsed?.nombre) return null;
      return {
        id: parsed.id,
        nombre: parsed.nombre.trim(),
        sucursalId: parsed.sucursalId?.trim() || '',
        sucursalNombre: parsed.sucursalNombre?.trim() || '',
      };
    } catch {
      return null;
    }
  });
  const [selectedUser, setSelectedUser] = useState<LoginUsuarioOption | null>(rememberedUser);
  const [userSearch, setUserSearch] = useState(rememberedUser?.nombre || "");
  const [userOptions, setUserOptions] = useState<LoginUsuarioOption[]>(rememberedUser ? [rememberedUser] : []);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [password, setPassword] = useState("");
  const [cargando, setCargando] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const { showFeedback } = useFeedback();
  const [, setSetupSuccess] = useState(false);
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectUrl, setConnectUrl] = useState("");
  const [connectKey, setConnectKey] = useState("");
  const [connectError, setConnectError] = useState("");
  const [connectBusy, setConnectBusy] = useState(false);
  const [remoteSucursales, setRemoteSucursales] = useState<SucursalRemota[]>([]);
  const [selectedSucursalId, setSelectedSucursalId] = useState("");
  const [connectStep, setConnectStep] = useState<"credentials" | "branch">("credentials");
  const [openRecuperar, setOpenRecuperar] = useState(false);
  const [smtpConfigurado, setSmtpConfigurado] = useState(false);
  const [terminalSucursalId, setTerminalSucursalId] = useState(
    localStorage.getItem("defaultSucursalId") || rememberedUser?.sucursalId || ""
  );
  const [terminalSucursalNombre, setTerminalSucursalNombre] = useState(
    localStorage.getItem("defaultSucursalName") || rememberedUser?.sucursalNombre || ""
  );
  const debouncedUserSearch = useDebouncedValue(userSearch, 250);

  const checkInitialSetup = async () => {
    try {
      const required = await invoke<boolean>("necesita_configuracion_inicial");
      setSetupRequired(required);
    } catch (err) {
      console.error("Error al verificar configuración inicial:", err);
    } finally {
      setCheckingSetup(false);
    }
  };

  useEffect(() => {
    checkInitialSetup();
  }, []);

  useEffect(() => {
    invoke<boolean>('verificar_smtp_configurado').then(setSmtpConfigurado).catch((error) => { console.error('Error verificando SMTP:', error); });
  }, []);

  useEffect(() => {
    const query = debouncedUserSearch.trim();
    if (setupRequired || checkingSetup || query.length < 2) {
      setLoadingUsers(false);
      if (!query.length && selectedUser) {
        setUserOptions([selectedUser]);
      } else if (query.length < 2 && !selectedUser) {
        setUserOptions([]);
      }
      return;
    }

    let active = true;
    setLoadingUsers(true);
    invoke<LoginUsuarioOption[]>("buscar_usuarios_login", {
      query,
      sucursalId: terminalSucursalId || undefined,
    })
      .then((rows) => {
        if (!active) return;
        const result = rows ?? [];
        setUserOptions(selectedUser ? [selectedUser, ...result.filter((item) => item.id !== selectedUser.id)] : result);
      })
      .catch((error) => {
        if (!active) return;
        console.error("Error buscando usuarios para login:", error);
        setUserOptions(selectedUser ? [selectedUser] : []);
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });

    return () => {
      active = false;
    };
  }, [debouncedUserSearch, selectedUser, setupRequired, checkingSetup, terminalSucursalId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser?.id) {
      showFeedback('Selecciona un usuario válido para ingresar.', 'warning');
      return;
    }
    setCargando(true);

    try {
      const usuario = await invoke<User>("iniciar_sesion_por_usuario", { 
        usuarioId: selectedUser.id,
        clave: password,
        terminalSucursalId: terminalSucursalId || undefined,
      });

      localStorage.setItem(
        'ferre-pos:last-login-user',
        JSON.stringify({
          id: usuario.id,
          nombre: usuario.nombre,
          sucursalId: usuario.sucursalId,
          sucursalNombre: selectedUser.sucursalNombre || '',
        }),
      );
      setRememberedUser({
        id: usuario.id,
        nombre: usuario.nombre,
        sucursalId: usuario.sucursalId,
        sucursalNombre: selectedUser.sucursalNombre || '',
      });
      setSelectedUser({
        id: usuario.id,
        nombre: usuario.nombre,
        sucursalId: usuario.sucursalId,
        sucursalNombre: selectedUser.sucursalNombre || '',
      });
      login(usuario);
    } catch (err) {
      showFeedback(err as string, 'error');
    } finally {
      setCargando(false);
    }
  };

  const openConnectExisting = () => {
    setConnectOpen(true);
    setConnectStep("credentials");
    setConnectError("");
    setRemoteSucursales([]);
    setSelectedSucursalId("");
  };

  const handleConnectAndDownload = async () => {
    if (!connectUrl.trim() || !connectKey.trim()) {
      setConnectError("Project URL y Service Role Key son obligatorios.");
      return;
    }

    setConnectBusy(true);
    setConnectError("");
    try {
      await invoke("test_and_save_supabase_connect", {
        url: connectUrl.trim(),
        anonKey: connectKey.trim(),
      });
      await invoke("sincronizar_desde_nube");
      const sucursales = await invoke<SucursalRemota[]>("get_sucursales_configuracion_inicial");
      setRemoteSucursales(sucursales);
      setSelectedSucursalId(sucursales[0]?.id || "");
      setConnectStep("branch");
    } catch (err) {
      setConnectError(String(err));
    } finally {
      setConnectBusy(false);
    }
  };

  const handleFinishConnectExisting = async () => {
    if (!selectedSucursalId) {
      setConnectError("Selecciona la sucursal que representará este equipo.");
      return;
    }

    localStorage.setItem("defaultSucursalId", selectedSucursalId);
    const sucursalSeleccionada = remoteSucursales.find((item) => item.id === selectedSucursalId);
    localStorage.setItem("defaultSucursalName", sucursalSeleccionada?.nombre || "");
    setTerminalSucursalId(selectedSucursalId);
    setTerminalSucursalNombre(sucursalSeleccionada?.nombre || "");
    setConnectOpen(false);
    setSetupRequired(false);
    showFeedback('Empresa conectada exitosamente. Inicia sesión con un usuario de la base restaurada.', 'success');
    setSetupSuccess(false);
    setConnectUrl("");
    setConnectKey("");
    await checkInitialSetup();
  };

  return (
    <Box 
      sx={{ 
        minHeight: '100vh', 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center',
        bgcolor: 'background.default'
      }}
    >
      <Container component="main" maxWidth="xs">
        <Paper 
          elevation={0} 
          sx={{ 
            p: { xs: 4, sm: 5 }, 
            display: 'flex', 
            flexDirection: 'column', 
            alignItems: 'center',
            width: '100%',
            borderRadius: 2,
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: 'background.paper'
          }}
        >
          <Box 
            component="img" 
            src={displayLogo} 
            alt={systemName || "Ferre-POS"} 
            sx={{ 
              width: 'auto',
              maxWidth: '100%',
              maxHeight: 128,
              height: 'auto',
              objectFit: 'contain', 
              mb: 2,
              animation: logoAnimationEnabled ? `${spin} 15s linear infinite` : 'none',
            transformStyle: 'preserve-3d',
            backfaceVisibility: 'visible'
            }} 
          />
          <Typography component="h2" variant="body1" sx={{ color: 'text.secondary', mb: terminalSucursalId && !checkingSetup && !setupRequired ? 0.5 : 4 }}>
            Gestión de Inventario y Ventas
          </Typography>
          {!checkingSetup && !setupRequired && terminalSucursalId && (
            <Typography component="div" variant="body1" sx={{ color: 'text.secondary', mb: 4 }}>
              Sucursal: <Box component="span" sx={{ fontWeight: 700 }}>{terminalSucursalNombre || terminalSucursalId}</Box>
            </Typography>
          )}

          <Box component="form" onSubmit={handleSubmit} sx={{ mt: 1, width: '100%' }}>
            <Autocomplete
              options={userOptions}
              value={selectedUser}
              inputValue={userSearch}
              loading={loadingUsers}
              onInputChange={(_, value, reason) => {
                if (reason === "reset") return;
                setUserSearch(value);
                if (!value.trim()) {
                  setSelectedUser(null);
                }
              }}
              onChange={(_, value) => {
                setSelectedUser(value);
                setUserSearch(value?.nombre || "");
              }}
              getOptionLabel={(option) => option.nombre}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options) => options}
              noOptionsText={
                debouncedUserSearch.trim().length < 2
                  ? "Escribe al menos 2 letras para buscar usuario"
                  : "Sin coincidencias"
              }
              disabled={cargando || checkingSetup || setupRequired}
              renderOption={(props, option) => {
                const { key, ...boxProps } = props;
                return (
                  <Box component="li" key={key} {...boxProps} sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {option.nombre}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Sucursal: {option.sucursalNombre || option.sucursalId || 'Sin asignar'}
                    </Typography>
                  </Box>
                </Box>
              );
            }}
            renderInput={(params) => (
                <TextField
                  {...params}
                  margin="normal"
                  required
                  fullWidth
                  label="Usuario"
                  placeholder="Busca por nombre o ID"
                  autoFocus
                  sx={{ mb: 2 }}
                />
              )}
            />
            <PasswordField
              margin="normal"
              required
              fullWidth
              name="password"
              label="Contraseña"
              id="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={cargando}
              sx={{ mb: 2 }}
            />
            
            {smtpConfigurado && (
            <Box sx={{ textAlign: 'right', mb: 2 }}>
              <Button
                size="small"
                color="inherit"
                onClick={() => setOpenRecuperar(true)}
                sx={{ fontSize: '0.8rem', textTransform: 'none' }}
              >
                ¿Olvidaste tu contraseña?
              </Button>
            </Box>
            )}

            <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
              <AsyncButton
                type="submit"
                variant="contained"
                disableElevation
                sx={{ 
                  py: 1, 
                  px: 3,
                  fontWeight: 500
                }}
                loading={cargando}
                loadingText="Verificando..."
              >
                Ingresar
              </AsyncButton>
            </Box>

            {!checkingSetup && setupRequired && (
              <>
                <Divider sx={{ my: 3 }} />
                <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                  <Typography variant="body2" color="text.secondary">
                    ¿Primera vez en el sistema?
                  </Typography>
                  <Button
                    variant="outlined"
                    fullWidth
                    onClick={() => setSetupOpen(true)}
                    disabled={cargando}
                  >
                    Vamos a configurarlo
                  </Button>
                  <Button
                    variant="text"
                    fullWidth
                    onClick={openConnectExisting}
                    disabled={cargando}
                  >
                    Conectar con empresa existente
                  </Button>
                </Box>
              </>
            )}
          </Box>
        </Paper>
      </Container>

      {setupOpen ? (
        <InitialSetupDialog
          open={setupOpen}
          onClose={() => setSetupOpen(false)}
          onComplete={(_createdEmail) => {
            setSetupOpen(false);
            setSetupRequired(false);
            setSetupSuccess(true);
            showFeedback('Configuración inicial creada. Inicia sesión con el usuario registrado.', 'success');
            setTerminalSucursalId(localStorage.getItem("defaultSucursalId") || "");
            setTerminalSucursalNombre(localStorage.getItem("defaultSucursalName") || "");
            setUserSearch("");
            setSelectedUser(null);
            setUserOptions([]);
            setPassword("");
          }}
        />
      ) : null}

      <Dialog open={connectOpen} onClose={() => !connectBusy && setConnectOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>
          Conectar con empresa existente
        </DialogTitle>
        <DialogContent sx={{ pt: 2, display: "flex", flexDirection: "column", gap: 2 }}>
          {connectError && <Alert severity="error">{connectError}</Alert>}

          {connectStep === "credentials" ? (
            <>
              <Typography variant="body2" color="text.secondary">
                Ingresa las credenciales de Supabase para descargar la información de la empresa en esta instalación.
              </Typography>
              <TextField
                label="Project URL"
                value={connectUrl}
                onChange={(event) => setConnectUrl(event.target.value)}
                disabled={connectBusy}
                fullWidth
                required
              />
              <PasswordField
                label="Service Role Key"
                value={connectKey}
                onChange={(event) => setConnectKey(event.target.value)}
                disabled={connectBusy}
                fullWidth
                required
              />
              <Alert severity="warning">
                La descarga inicial traerá la base de datos de Supabase a SQLite local. Úsalo solo en instalaciones nuevas o sin datos locales importantes.
              </Alert>
            </>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                Selecciona la sucursal física donde se usará este equipo.
              </Typography>
              <TextField
                select
                label="Sucursal de este equipo"
                value={selectedSucursalId}
                onChange={(event) => setSelectedSucursalId(event.target.value)}
                fullWidth
                required
              >
                {remoteSucursales.map((sucursal) => (
                  <MenuItem key={sucursal.id} value={sucursal.id}>
                    {sucursal.nombre}
                  </MenuItem>
                ))}
              </TextField>
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 3, pt: 1 }}>
          <Button onClick={() => setConnectOpen(false)} disabled={connectBusy} color="inherit">
            Cancelar
          </Button>
          {connectStep === "credentials" ? (
            <AsyncButton
              variant="contained"
              onClick={handleConnectAndDownload}
              loading={connectBusy}
              loadingText="Descargando..."
            >
              Conectar y descargar
            </AsyncButton>
          ) : (
            <Button variant="contained" onClick={handleFinishConnectExisting} disabled={!selectedSucursalId}>
              Usar esta sucursal
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {openRecuperar ? (
        <RecuperarPasswordDialog open={openRecuperar} onClose={() => setOpenRecuperar(false)} />
      ) : null}

    </Box>
  );
}
