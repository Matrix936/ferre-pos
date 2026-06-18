import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar, Box, Paper, Skeleton, AvatarProps } from '@mui/material';
import BuildIcon from '@mui/icons-material/Build';
import { invoke } from '@tauri-apps/api/core';
import { convertFileSrc } from '@tauri-apps/api/core';

interface AvatarProductoTruperProps extends AvatarProps {
  codigo: string;
  descripcion?: string;
  slotProps?: any;
  hoverZoom?: boolean;
}

export const AvatarProductoTruper: React.FC<AvatarProductoTruperProps> = ({ 
  codigo, 
  descripcion, 
  sx, 
  slotProps,
  hoverZoom,
  ...rest 
}) => {
  const [srcFoto, setSrcFoto] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [showPreview, setShowPreview] = useState(false);
  const [previewPos, setPreviewPos] = useState({ top: 0, left: 0 });
  const avatarRef = useRef<HTMLDivElement>(null);
  const leaveTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    let isMounted = true;
    
    if (!codigo || codigo.trim() === '') {
      if (isMounted) {
        setSrcFoto('');
        setLoading(false);
      }
      return;
    }

    const loadFoto = async () => {
      try {
        setLoading(true);
        const localPath = await invoke<string>('obtener_foto_producto', { codigo: codigo.trim() });
        
        if (isMounted) {
          if (localPath && localPath.trim() !== '') {
            setSrcFoto(convertFileSrc(localPath));
          } else {
            setSrcFoto('');
          }
        }
      } catch (error) {
        console.error(`Error cargando foto para código ${codigo}:`, error);
        if (isMounted) {
          setSrcFoto('');
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    loadFoto();

    return () => {
      isMounted = false;
    };
  }, [codigo]);

  useEffect(() => {
    return () => {
      if (leaveTimeoutRef.current) clearTimeout(leaveTimeoutRef.current);
    };
  }, []);

  const updatePreviewPosition = () => {
    if (avatarRef.current) {
      const rect = avatarRef.current.getBoundingClientRect();
      setPreviewPos({ top: rect.top + rect.height / 2, left: rect.right + 8 });
    }
  };

  const handleMouseEnter = () => {
    if (leaveTimeoutRef.current) clearTimeout(leaveTimeoutRef.current);
    updatePreviewPosition();
    setShowPreview(true);
  };

  const handleMouseLeave = () => {
    leaveTimeoutRef.current = setTimeout(() => {
      setShowPreview(false);
    }, 150);
  };

  if (loading) {
    return (
      <Skeleton 
        variant="rounded" 
        sx={{ width: 48, height: 48, ...sx }} 
      />
    );
  }

  return (
    <>
      <Avatar
        ref={avatarRef}
        variant="rounded"
        src={srcFoto || undefined}
        alt={descripcion || `Producto ${codigo}`}
        sx={{ 
          width: 48, 
          height: 48, 
          bgcolor: 'background.paper', 
          border: '1px solid', 
          borderColor: 'divider',
          ...sx
        }}
        slotProps={{
          img: {
            style: { objectFit: 'contain' },
            onError: () => setSrcFoto(''),
          },
          ...slotProps
        }}
        onMouseEnter={hoverZoom ? handleMouseEnter : undefined}
        onMouseLeave={hoverZoom ? handleMouseLeave : undefined}
        {...rest}
      >
        {!srcFoto && <BuildIcon sx={{ color: 'text.secondary', opacity: 0.5 }} />}
      </Avatar>
      {hoverZoom && srcFoto && showPreview && createPortal(
        <Box
          sx={{
            position: 'fixed',
            zIndex: 9999,
            top: previewPos.top,
            left: previewPos.left,
            transform: 'translateY(-50%)',
          }}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <Paper
            elevation={8}
            sx={{
              borderRadius: 2,
              overflow: 'hidden',
              border: '1px solid',
              borderColor: 'divider',
            }}
          >
            <Avatar
              variant="rounded"
              src={srcFoto}
              alt={descripcion || `Producto ${codigo}`}
              sx={{ width: 220, height: 220 }}
              slotProps={{
                img: { style: { objectFit: 'contain' } },
              }}
            />
          </Paper>
        </Box>,
        document.body
      )}
    </>
  );
};
