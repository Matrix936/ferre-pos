import { Alert, AlertProps, Box } from '@mui/material';

interface InlineAlertProps extends AlertProps {
  sx?: AlertProps['sx'];
}

export function InlineAlert({ sx, ...rest }: InlineAlertProps) {
  return (
    <Box sx={{ mb: 2, ...sx }}>
      <Alert {...rest} />
    </Box>
  );
}
