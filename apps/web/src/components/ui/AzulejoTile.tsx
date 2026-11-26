import React from 'react';
import { Icon } from '@/components/svg/Icon';

export type AzulejoTileState = 'upcoming' | 'current' | 'visited' | 'skipped';
export type AzulejoTileSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<AzulejoTileSize, string> = {
  sm: 'w-[28px] h-[28px] text-[13px]',
  md: 'w-[32px] h-[32px] text-[14px]',
  lg: 'w-[44px] h-[44px] text-[19px] lg',
};

const STATE_CLASSES: Record<AzulejoTileState, string> = {
  upcoming: '',
  current: 'cur',
  visited: 'done',
  skipped: 'skip',
};

export interface AzulejoTileProps {
  position: number;
  state?: AzulejoTileState;
  size?: AzulejoTileSize;
  className?: string;
}

/**
 * Portuguese-Goan azulejo-inspired stop number / status marker (.tile).
 */
export function AzulejoTile({
  position,
  state = 'upcoming',
  size = 'md',
  className = '',
}: AzulejoTileProps) {
  return (
    <span
      className={`tb-tile tn ${SIZE_CLASSES[size]} ${STATE_CLASSES[state]} ${className}`.trim()}
      aria-label={`Stop ${position}: ${state}`}
    >
      {state === 'visited' ? (
        <Icon name="check" size={size === 'lg' ? 'md' : 'xs'} className="[stroke-width:2.6]" />
      ) : state === 'skipped' ? (
        <Icon name="x" size={size === 'lg' ? 'sm' : 'xs'} className="[stroke-width:2.4]" />
      ) : (
        position
      )}
    </span>
  );
}
