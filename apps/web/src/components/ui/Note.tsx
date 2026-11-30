import React from 'react';
import { Icon, type IconName } from '@/components/svg/Icon';

export type NoteVariant = 'info' | 'warn' | 'err' | 'ok';

const VARIANT_CLASSES: Record<NoteVariant, string> = {
  info: 'border-[var(--line)] bg-[var(--bg2)] text-[var(--mu)]',
  warn: 'border-[#d9770655] bg-[var(--warn-t)] text-[var(--warn)]',
  err: 'border-[#dc262655] bg-[var(--bad-t)] text-[var(--bad)]',
  ok: 'border-[#16a34a44] bg-[var(--ok-t)] text-[var(--ok)]',
};

const DEFAULT_ICONS: Record<NoteVariant, IconName> = {
  info: 'info',
  warn: 'clock',
  err: 'info',
  ok: 'check',
};

export interface NoteProps {
  variant?: NoteVariant;
  size?: 'md' | 'sm';
  icon?: IconName;
  spinning?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Contextual callout banner matching docs/designs/new/travelbuddy.html (.warn / .card).
 */
export function Note({
  variant = 'info',
  size = 'md',
  icon,
  spinning = false,
  className = '',
  children,
}: NoteProps) {
  const iconName = icon ?? DEFAULT_ICONS[variant];
  const textSize = size === 'sm' ? 'text-[12px]' : 'text-[13px]';
  return (
    <div
      role={variant === 'err' || variant === 'warn' ? 'alert' : undefined}
      className={`flex gap-2 px-3 py-2.5 rounded-[10px] border ${textSize} leading-[1.4] ${VARIANT_CLASSES[variant]} ${className}`.trim()}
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
