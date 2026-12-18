import { Box, Chip, alpha, type ChipProps, type SxProps, type Theme } from '@mui/material';

export type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'primary' | 'default';

interface StatusChipProps {
  label: React.ReactNode;
  color?: StatusTone;
  size?: ChipProps['size'];
  sx?: SxProps<Theme>;
}

/**
 * Píldora de estado estilo Smart Gym: fondo tintado suave, texto contrastado y punto indicador.
 */
export function StatusChip({ label, color = 'default', size = 'small', sx }: StatusChipProps) {
  return (
    <Chip
      size={size}
      label={
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <Box
            component="span"
            sx={(theme) => ({
              width: 6,
              height: 6,
              borderRadius: '50%',
              flex: '0 0 auto',
              bgcolor: color === 'default' ? theme.palette.text.secondary : theme.palette[color].main,
            })}
          />
          <span>{label}</span>
        </Box>
      }
      sx={[
        (theme) => {
          const isDark = theme.palette.mode === 'dark';
          if (color === 'default') {
            return {
              borderRadius: 999,
              fontWeight: 600,
              bgcolor: alpha(theme.palette.text.secondary, isDark ? 0.2 : 0.1),
              color: theme.palette.text.secondary,
              border: `1px solid ${alpha(theme.palette.text.secondary, 0.2)}`,
            };
          }
          const main = theme.palette[color].main;
          const darkText = theme.palette[color].dark;
          return {
            borderRadius: 999,
            fontWeight: 600,
            bgcolor: alpha(main, isDark ? 0.2 : 0.12),
            color: isDark ? main : darkText,
            border: `1px solid ${alpha(main, isDark ? 0.34 : 0.24)}`,
          };
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    />
  );
}
