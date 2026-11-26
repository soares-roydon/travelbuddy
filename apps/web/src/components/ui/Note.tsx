import React from 'react';
import { Icon, type IconName } from '@/components/svg/Icon';

export type NoteVariant = 'info' | 'warn' | 'err' | 'ok';

const VARIANT_CLASSES: Record<NoteVariant, string> = {
  info: 'bg-[var(--azul-t)] text-[var(--azul-d)]',
  warn: 'bg-[var(--mango-t)] text-[#5B3C00]',
  err: 'bg-[var(--lat-t)] text-[#7A2412]',
  ok: 'bg-[var(--palm-t)] text-[#0F4D38]',
};

const DEFAULT_ICONS: Record<NoteVariant, IconName> = {
  info: 'info',
  warn: 'info',
  err: 'info',
  ok: 'check',
};

export interface NoteProps {
  variant?: NoteVariant;
  icon?: IconName;
  spinning?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Contextual callout banner (.note.info / .warn / .err / .ok).
 */
export function Note({
  variant = 'info',
  icon,
  spinning = false,
  className = '',
  children,
}: NoteProps) {
  const iconName = icon ?? DEFAULT_ICONS[variant];
  return (
    <div
      role={variant === 'err' || variant === 'warn' ? 'alert' : undefined}
      className={`flex gap-[10px] px-[14px] py-3 rounded-[14px] text-[13px] leading-[1.4] ${VARIANT_CLASSES[variant]} ${className}`.trim()}
    >
      <Icon
        name={iconName}
        size="sm"
        className={`mt-[1px] ${spinning ? 'tb-spin' : ''}`.trim()}
      />
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}
