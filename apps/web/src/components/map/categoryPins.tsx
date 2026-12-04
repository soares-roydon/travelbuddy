import React from 'react';

export type CategoryGlyph =
  | 'fort'
  | 'museum'
  | 'food'
  | 'drink'
  | 'entertainment'
  | 'nature'
  | 'religious'
  | 'adventure'
  | 'water'
  | 'shopping'
  | 'wellness'
  | 'pin';

export interface CategoryPinTheme {
  color: string;
  glyph: CategoryGlyph;
}

const GROUP_THEMES: Record<string, CategoryPinTheme> = {
  historical: { color: '#B4531A', glyph: 'fort' },
  heritage: { color: '#7C3AED', glyph: 'museum' },
  food: { color: '#D97706', glyph: 'food' },
  drink: { color: '#BE185D', glyph: 'drink' },
  entertainment: { color: '#9333EA', glyph: 'entertainment' },
  nature: { color: '#0E8F6B', glyph: 'nature' },
  religious: { color: '#1F46B5', glyph: 'religious' },
  adventure: { color: '#0D9488', glyph: 'adventure' },
  water_sports: { color: '#0891B2', glyph: 'water' },
  shopping: { color: '#0F766E', glyph: 'shopping' },
  wellness: { color: '#059669', glyph: 'wellness' },
};

const DEFAULT_THEME: CategoryPinTheme = {
  color: '#1F46B5',
  glyph: 'pin',
};

/**
 * Maps a TravelBuddy taxonomy group or category slug/name to a Google/Apple-Maps-style
 * circular marker background color and category icon glyph.
 */
export function resolveCategoryPinTheme(category?: string | null): CategoryPinTheme {
  if (!category) return DEFAULT_THEME;
  const key = category.trim().toLowerCase().replace(/[\s-]+/g, '_');

  if (GROUP_THEMES[key]) {
    return GROUP_THEMES[key];
  }
  if (key.includes('fort') || key.includes('monument') || key.includes('hist')) {
    return GROUP_THEMES.historical;
  }
  if (key.includes('museum') || key.includes('gallery') || key.includes('heritage') || key.includes('house')) {
    return GROUP_THEMES.heritage;
  }
  if (key.includes('food') || key.includes('rest') || key.includes('cafe') || key.includes('bakery') || key.includes('shack')) {
    return GROUP_THEMES.food;
  }
  if (key.includes('drink') || key.includes('bar') || key.includes('brew') || key.includes('feni')) {
    return GROUP_THEMES.drink;
  }
  if (key.includes('entertain') || key.includes('club') || key.includes('casino') || key.includes('music')) {
    return GROUP_THEMES.entertainment;
  }
  if (key.includes('church') || key.includes('temple') || key.includes('mosque') || key.includes('shrine') || key.includes('relig')) {
    return GROUP_THEMES.religious;
  }
  if (key.includes('water_sport') || key.includes('scuba') || key.includes('boat') || key.includes('cruise') || key.includes('jetski')) {
    return GROUP_THEMES.water_sports;
  }
  if (key.includes('trek') || key.includes('adven') || key.includes('zipline') || key.includes('para')) {
    return GROUP_THEMES.adventure;
  }
  if (key.includes('shop') || key.includes('market') || key.includes('mall')) {
    return GROUP_THEMES.shopping;
  }
  if (key.includes('spa') || key.includes('yoga') || key.includes('well')) {
    return GROUP_THEMES.wellness;
  }
  if (
    key.includes('nature') ||
    key.includes('beach') ||
    key.includes('garden') ||
    key.includes('waterfall') ||
    key.includes('view') ||
    key.includes('island') ||
    key.includes('spice')
  ) {
    return GROUP_THEMES.nature;
  }

  return DEFAULT_THEME;
}

function GlyphSvg({ glyph, className }: { glyph: CategoryGlyph; className: string }) {
  switch (glyph) {
    case 'fort':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M2 3h2v2h1.5V3h2v2H9V3h2v2h1.5V3H14v4l-1 1v5H3V8L2 7V3zm4.5 6.5V13h3V9.5a1.5 1.5 0 0 0-3 0z" />
        </svg>
      );
    case 'museum':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M8 2 2 5.5V7h12V5.5L8 2zM3.5 8v4H5V8H3.5zm3.75 0v4h1.5V8h-1.5zM11 8v4h1.5V8H11zM2 13v1.5h12V13H2z" />
        </svg>
      );
    case 'food':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M4.2 2v4c0 .9.5 1.6 1.3 1.9V14h1.3V7.9c.8-.3 1.3-1 1.3-1.9V2H7v3.2h-.6V2H5.6v3.2H5V2H4.2zm6.5 0C9.4 2 8.7 3.4 8.7 5.2c0 1.4.6 2.5 1.4 2.8V14h1.4V2h-.8z" />
        </svg>
      );
    case 'drink':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M3 2.5h10L8.7 8.2v4.3h2.3V14H5v-1.5h2.3V8.2L3 2.5z" />
        </svg>
      );
    case 'entertainment':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M6.5 2.5 13 1.5v8.3a2.2 2.2 0 1 1-1.3-2V4.7l-3.9.6v6a2.2 2.2 0 1 1-1.3-2V2.5z" />
        </svg>
      );
    case 'nature':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M8 1.8 4.2 6.6h2L3.2 10.8h4.1V14h1.4v-3.2h4.1L9.8 6.6h2L8 1.8z" />
        </svg>
      );
    case 'religious':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M7.3 1.8h1.4v1.7h1.6v1.4H8.7v1.3l3.3 2.3V14H4V8.5l3.3-2.3V4.9H5.7V3.5h1.6V1.8zM6.8 14h2.4v-3a1.2 1.2 0 0 0-2.4 0v3z" />
        </svg>
      );
    case 'adventure':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M6.2 3.2 1.5 13h13L10.6 5.5 8.8 8.9 6.2 3.2z" />
        </svg>
      );
    case 'water':
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={className} aria-hidden="true">
          <path d="M2 6.5c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 1.8-1 3 0M2 10.5c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 1.8-1 3 0" />
        </svg>
      );
    case 'shopping':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M5.5 5V4.2a2.5 2.5 0 0 1 5 0V5h2.2l.8 8.5h-11L3.3 5h2.2zm1.3 0h2.4V4.2a1.2 1.2 0 1 0-2.4 0V5z" />
        </svg>
      );
    case 'wellness':
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M8 2.5C6.4 5 6.4 7.5 8 10c1.6-2.5 1.6-5 0-7.5zm-4.5 3C3.5 8.4 5 10.6 7.4 11.4c-.5-2.6-1.8-4.7-3.9-5.9zm9 0c-2.1 1.2-3.4 3.3-3.9 5.9 2.4-.8 3.9-3 3.9-5.9zM3.5 12.5h9V14h-9v-1.5z" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="3" />
        </svg>
      );
  }
}

export interface CategoryPinBadgeProps {
  category?: string | null;
  size?: 'xs' | 'sm' | 'md';
  active?: boolean;
  teardrop?: boolean;
}

/**
 * Circular colored pin with crisp white category glyph and optional bottom pointer triangle (.gp).
 */
export function CategoryPinBadge({
  category,
  size = 'sm',
  active = false,
  teardrop = false,
}: CategoryPinBadgeProps) {
  const theme = resolveCategoryPinTheme(category);
  const boxSize =
    size === 'md'
      ? 'w-[32px] h-[32px] border-[2px]'
      : size === 'sm'
        ? 'w-[22px] h-[22px] border-[1.5px]'
        : 'w-[12px] h-[12px] border-[1.5px]';
  const iconSize = size === 'md' ? 'w-[15px] h-[15px]' : 'w-[11px] h-[11px]';

  return (
    <span className="relative inline-flex items-center justify-center flex-none">
      <span
        data-category-glyph={theme.glyph}
        style={{
          backgroundColor: theme.color,
          boxShadow: active
            ? `0 0 0 5px color-mix(in srgb, ${theme.color} 30%, transparent), 0 3px 10px rgba(0,0,0,0.28)`
            : '0 2px 6px rgba(0,0,0,0.25)',
        }}
        className={`${boxSize} rounded-full border-white text-white grid place-items-center flex-none transition-transform`}
      >
        {size === 'xs' ? null : <GlyphSvg glyph={theme.glyph} className={iconSize} />}
      </span>
      {teardrop && size !== 'xs' ? (
        <span
          aria-hidden="true"
          style={{ borderTopColor: theme.color }}
          className="absolute -bottom-[5px] left-1/2 -translate-x-1/2 w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px]"
        />
      ) : null}
    </span>
  );
}
