import { SvgIcon, SvgIconProps } from '@mui/material';
import { Icon } from '@iconify/react';

export function IconifyIcon({ icon, ...props }: { icon: string } & SvgIconProps) {
  return (
    <SvgIcon {...props}>
      <Icon icon={icon} width="100%" height="100%" />
    </SvgIcon>
  );
}
