import { useRef, useCallback, useEffect } from 'react';
import { Box, TextField, type TextFieldProps } from '@mui/material';

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  size?: TextFieldProps['size'];
}

export function OtpInput({ value, onChange, length = 6, autoFocus, disabled, size }: OtpInputProps) {
  const inputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const focusTimerRef = useRef<number | null>(null);
  const autoFocusedRef = useRef(false);

  const setRef = useCallback((el: HTMLInputElement | null, i: number) => {
    inputsRef.current[i] = el;
    if (i === 0 && autoFocus && el && !autoFocusedRef.current) {
      autoFocusedRef.current = true;
      focusTimerRef.current = window.setTimeout(() => el.focus(), 100);
    }
  }, [autoFocus]);

  useEffect(() => () => { if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current); }, []);

  const handleChange = (i: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
      const next = value.split('');
      next[i] = '';
      onChange(next.join('').slice(0, length));
      return;
    }

    const next = Array.from({ length }, (_, index) => value[index] ?? '');
    for (let offset = 0; offset < digits.length && i + offset < length; offset += 1) {
      next[i + offset] = digits[offset];
    }
    onChange(next.join('').slice(0, length));

    const targetIndex = Math.min(i + digits.length, length - 1);
    inputsRef.current[targetIndex]?.focus();
    inputsRef.current[targetIndex]?.select?.();
  };

  const handleKeyDown = (i: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (value[i]) {
        const newVal = value.slice(0, i) + value.slice(i + 1);
        onChange(newVal);
      }
      if (!value[i] && i > 0) {
        inputsRef.current[i - 1]?.focus();
      }
    }
    if (e.key === 'ArrowLeft' && i > 0) inputsRef.current[i - 1]?.focus();
    if (e.key === 'ArrowRight' && i < length - 1) inputsRef.current[i + 1]?.focus();
  };

  const handlePaste = (e: React.ClipboardEvent, startIndex = 0) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '');
    if (!pasted) return;
    const next = Array.from({ length }, (_, index) => value[index] ?? '');
    for (let offset = 0; offset < pasted.length && startIndex + offset < length; offset += 1) {
      next[startIndex + offset] = pasted[offset];
    }
    onChange(next.join('').slice(0, length));
    const targetIndex = Math.min(startIndex + pasted.length, length - 1);
    inputsRef.current[targetIndex]?.focus();
    inputsRef.current[targetIndex]?.select?.();
  };

  const cells: React.ReactNode[] = [];
  for (let i = 0; i < length; i++) {
    cells.push(
      <TextField
        key={i}
        inputRef={(el) => setRef(el, i)}
        value={value[i] ?? ''}
        onChange={(e) => handleChange(i, e.target.value)}
        onKeyDown={(e) => handleKeyDown(i, e)}
        onPaste={(e) => handlePaste(e, i)}
        disabled={disabled}
        size={size}
        slotProps={{
          htmlInput: {
            maxLength: 1,
            inputMode: 'numeric',
            style: {
              textAlign: 'center',
              padding: 0,
              fontSize: size === 'small' ? '1.1rem' : '1.4rem',
              fontWeight: 900,
              letterSpacing: 0,
              fontFamily: 'monospace',
            },
          },
        }}
        sx={{
          width: size === 'small' ? 40 : 48,
          '& .MuiOutlinedInput-root': {
            borderRadius: 1.5,
            '&.Mui-focused fieldset': { borderWidth: 2 },
          },
          '& .MuiInputBase-input': {
            height: size === 'small' ? 36 : 44,
          },
        }}
      />
    );
  }

  return (
    <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'center', '& :not(:first-of-type) input': { borderLeft: 'none' } }}>
      {cells}
    </Box>
  );
}
