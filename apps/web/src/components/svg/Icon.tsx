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
  | 'up'
  | 'grip'
  | 'nav'
  | 'swap'
  | 'trash'
  | 'pencil'
  | 'flag'
  | 'skip'
  | 'restore'
  | 'share'
  | 'lock'
  | 'cal'
  | 'locate'
  | 'img'
  | 'out'
  | 'info'
  | 'signal'
  | 'spin'
  | 'more'
  | 'g-historical'
  | 'g-heritage'
  | 'g-food'
  | 'g-drink'
  | 'g-entertainment'
  | 'g-nature'
  | 'g-religious'
  | 'g-adventure'
  | 'g-water_sports'
  | 'g-shopping'
  | 'g-wellness';

const GROUP_ICON_MAP: Record<string, IconName> = {
  historical: 'g-historical',
  heritage: 'g-heritage',
  food: 'g-food',
  drink: 'g-drink',
  entertainment: 'g-entertainment',
  nature: 'g-nature',
  religious: 'g-religious',
  adventure: 'g-adventure',
  water_sports: 'g-water_sports',
  water: 'g-water_sports',
  shopping: 'g-shopping',
  wellness: 'g-wellness',
};

export function resolveGroupIconName(slugOrName?: string | null): IconName {
  if (!slugOrName) return 'pin';
  const key = slugOrName.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (GROUP_ICON_MAP[key]) return GROUP_ICON_MAP[key];
  if (key.includes('water')) return 'g-water_sports';
  if (key.includes('hist') || key.includes('fort')) return 'g-historical';
  if (key.includes('herit') || key.includes('museum')) return 'g-heritage';
  if (key.includes('food')) return 'g-food';
  if (key.includes('drink')) return 'g-drink';
  if (key.includes('entertain')) return 'g-entertainment';
  if (key.includes('nature') || key.includes('beach')) return 'g-nature';
  if (key.includes('relig') || key.includes('church') || key.includes('temple')) return 'g-religious';
  if (key.includes('adven')) return 'g-adventure';
  if (key.includes('shop')) return 'g-shopping';
  if (key.includes('well') || key.includes('yoga') || key.includes('spa')) return 'g-wellness';
  return 'pin';
}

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
