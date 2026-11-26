import React from 'react';

export type IconName =
  | 'search'
  | 'map'
  | 'list'
  | 'compass'
  | 'bookmark'
  | 'user'
  | 'plus'
  | 'minus'
  | 'check'
  | 'x'
  | 'star'
  | 'pin'
  | 'clock'
  | 'route'
  | 'camera'
  | 'back'
  | 'next'
  | 'down'
  | 'grip'
  | 'nav'
  | 'swap'
  | 'trash'
  | 'pencil'
  | 'flag'
  | 'skip'
  | 'lock'
  | 'cal'
  | 'locate'
  | 'img'
  | 'out'
  | 'info'
  | 'signal'
  | 'spin'
  | 'more';

export type IconSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<IconSize, string> = {
  xs: 'w-[15px] h-[15px]',
  sm: 'w-[18px] h-[18px]',
  md: 'w-[22px] h-[22px]',
  lg: 'w-[26px] h-[26px]',
};

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  name: IconName;
  size?: IconSize;
  filled?: boolean;
  label?: string;
}

/**
 * Renders a vector icon from the shared <SvgDefs /> sprite.
 */
export function Icon({
  name,
  size = 'md',
  filled = false,
  label,
  className = '',
  ...rest
}: IconProps) {
  return (
    <svg
      className={`block flex-none stroke-current [stroke-width:1.8] [stroke-linecap:round] [stroke-linejoin:round] ${
        filled ? 'fill-current' : 'fill-none'
      } ${SIZE_CLASSES[size]} ${className}`.trim()}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      {...rest}
    >
      <use href={`#i-${name}`} />
    </svg>
  );
}

export type SceneName = 'fort' | 'house' | 'church' | 'beach';

/**
 * Fallback scenic illustration from docs/designs/svg-defs.html when a place photo is absent.
 */
export function SceneIllustration({
  name,
  className = '',
}: {
  name: SceneName;
  className?: string;
}) {
  return (
    <svg className={`block w-full h-full ${className}`.trim()} aria-hidden="true">
      <use href={`#sc-${name}`} />
    </svg>
  );
}

/**
 * Decorative Portuguese-Goan azulejo tile backdrop used in auth/profile hero bands.
 */
export function AzulejoBackdrop({ className = '' }: { className?: string }) {
  return (
    <svg className={`block w-full h-full ${className}`.trim()} aria-hidden="true">
      <rect width="100%" height="100%" fill="url(#azulejo)" />
    </svg>
  );
}
