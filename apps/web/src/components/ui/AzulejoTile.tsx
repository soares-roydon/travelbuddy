import React from 'react';
import { Icon } from '@/components/svg/Icon';

export type AzulejoTileState = 'upcoming' | 'current' | 'visited' | 'skipped';
export type AzulejoTileSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<AzulejoTileSize, string> = {
  sm: 'w-[30px] h-[30px] text-[13px]',
  md: 'w-[30px] h-[30px] text-[13px]',
  lg: 'w-[36px] h-[36px] text-[15px]',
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
 * Circular stop rail number/status marker matching docs/designs/new/travelbuddy.html (.rail b).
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
        <Icon name="check" size="xs" className="!w-[14px] !h-[14px] [stroke-width:2.4]" />
      ) : state === 'skipped' ? (
        <Icon name="x" size="xs" className="!w-[13px] !h-[13px] [stroke-width:2.2]" />
      ) : (
        position
      )}
    </span>
  );
}
