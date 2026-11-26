'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/svg/Icon';
import { TextButton } from '@/components/ui/Button';

export interface ToastItem {
  id: string;
  message: React.ReactNode;
  icon?: IconName;
  tone?: 'ok' | 'info' | 'warn' | 'err';
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

const ICON_COLOR: Record<NonNullable<ToastItem['tone']>, string> = {
  ok: 'text-[#7FD9B3]',
  info: 'text-[var(--azul-m)]',
  warn: 'text-[var(--mango)]',
  err: 'text-[#F69D8B]',
};

export interface ToastProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

/**
 * Floating dark pill toast matching docs/designs/tokens.css (.toast).
 */
export function Toast({ toast, onDismiss }: ToastProps) {
  const tone = toast.tone ?? 'info';
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-[10px] py-[10px] pr-[10px] pl-[14px] rounded-[14px] bg-[var(--ink)] text-white text-[13.5px] leading-[1.3] font-medium shadow-[0_8px_20px_rgba(16,32,80,0.35)]"
    >
      {toast.icon ? <Icon name={toast.icon} size="sm" className={ICON_COLOR[tone]} /> : null}
      <div className="flex-1 min-w-0">{toast.message}</div>
      {toast.actionLabel && toast.onAction ? (
        <TextButton
          tone="mango"
          className="px-2 py-1.5 text-[14px]"
          onClick={() => {
            toast.onAction?.();
            onDismiss(toast.id);
          }}
        >
          {toast.actionLabel}
        </TextButton>
      ) : (
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={() => onDismiss(toast.id)}
          className="p-1 text-[var(--ink3)] hover:text-white rounded"
        >
          <Icon name="x" size="xs" />
        </button>
      )}
    </div>
  );
}

interface ToastContextValue {
  showToast: (item: Omit<ToastItem, 'id'>) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (item: Omit<ToastItem, 'id'>) => {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const next: ToastItem = { id, ...item };
      setToasts((prev) => [...prev.slice(-2), next]);

      const duration = item.durationMs ?? 4500;
      if (duration > 0) {
        const timer = setTimeout(() => dismissToast(id), duration);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      {toasts.length > 0 ? (
        <div className="fixed bottom-22 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-24px)] max-w-[406px] flex flex-col gap-2 pointer-events-none">
          {toasts.map((toast) => (
            <div key={toast.id} className="pointer-events-auto">
              <Toast toast={toast} onDismiss={dismissToast} />
            </div>
          ))}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
