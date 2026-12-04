import React from 'react';

/**
 * Shared SVG sprite & definitions ported from docs/designs/svg-defs.html.
 * Mounted once in the root layout so all components can reference icons,
 * azulejo patterns, illustrations, and map tile markers via <use href="#..." />.
 */
export function SvgDefs() {
  return (
    <svg
      width="0"
      height="0"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="gSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2A4A9C" />
          <stop offset=".55" stopColor="#E9A25E" />
          <stop offset="1" stopColor="#FBD98B" />
        </linearGradient>
        <linearGradient id="gDay" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#9CC8E8" />
          <stop offset="1" stopColor="#E4F1F8" />
        </linearGradient>
        <pattern id="azulejo" width="60" height="60" patternUnits="userSpaceOnUse">
          <rect width="60" height="60" fill="#F7FAFF" />
          <rect
            x=".8"
            y=".8"
            width="58.4"
            height="58.4"
            rx="2"
            fill="none"
            stroke="#B4C6EE"
            strokeWidth="1"
          />
          <path
            d="M30 9C38 19 41 22 51 30C41 38 38 41 30 51C22 41 19 38 9 30C19 22 22 19 30 9Z"
            fill="none"
            stroke="#1B3A8C"
            strokeWidth="1.6"
          />
          <circle cx="30" cy="30" r="6" fill="#1B3A8C" />
          <g fill="#1B3A8C">
            <circle cx="0" cy="0" r="7" />
            <circle cx="60" cy="0" r="7" />
            <circle cx="0" cy="60" r="7" />
            <circle cx="60" cy="60" r="7" />
          </g>
        </pattern>

        {/* Icons */}
        <symbol id="i-search" viewBox="0 0 24 24">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </symbol>
        <symbol id="i-map" viewBox="0 0 24 24">
          <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z" />
          <path d="M9 4v14M15 6v14" />
        </symbol>
        <symbol id="i-list" viewBox="0 0 24 24">
          <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
        </symbol>
        <symbol id="i-compass" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9" />
          <path d="m15.5 8.5-2 5-5 2 2-5z" />
        </symbol>
        <symbol id="i-bookmark" viewBox="0 0 24 24">
          <path d="M6 3h12v18l-6-4-6 4z" />
        </symbol>
        <symbol id="i-user" viewBox="0 0 24 24">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
        </symbol>
        <symbol id="i-plus" viewBox="0 0 24 24">
          <path d="M12 5v14M5 12h14" />
        </symbol>
        <symbol id="i-minus" viewBox="0 0 24 24">
          <path d="M5 12h14" />
        </symbol>
        <symbol id="i-check" viewBox="0 0 24 24">
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </symbol>
        <symbol id="i-x" viewBox="0 0 24 24">
          <path d="M6 6l12 12M18 6 6 18" />
        </symbol>
        <symbol id="i-star" viewBox="0 0 24 24">
          <path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" />
        </symbol>
        <symbol id="i-pin" viewBox="0 0 24 24">
          <path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" />
          <circle cx="12" cy="9.5" r="2.5" />
        </symbol>
        <symbol id="i-clock" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </symbol>
        <symbol id="i-route" viewBox="0 0 24 24">
          <circle cx="6" cy="19" r="2.5" />
          <circle cx="18" cy="5" r="2.5" />
          <path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" />
        </symbol>
        <symbol id="i-camera" viewBox="0 0 24 24">
          <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
          <circle cx="12" cy="13" r="3.5" />
        </symbol>
        <symbol id="i-back" viewBox="0 0 24 24">
          <path d="m15 5-7 7 7 7" />
        </symbol>
        <symbol id="i-next" viewBox="0 0 24 24">
          <path d="m9 5 7 7-7 7" />
        </symbol>
        <symbol id="i-down" viewBox="0 0 24 24">
          <path d="m6 9 6 6 6-6" />
        </symbol>
        <symbol id="i-up" viewBox="0 0 24 24">
          <path d="m18 15-6-6-6 6" />
        </symbol>
        <symbol id="i-grip" viewBox="0 0 24 24">
          <path
            d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"
            strokeWidth="3.2"
          />
        </symbol>
        <symbol id="i-nav" viewBox="0 0 24 24">
          <path d="M3 11l19-9-9 19-2-8z" />
        </symbol>
        <symbol id="i-swap" viewBox="0 0 24 24">
          <path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />
        </symbol>
        <symbol id="i-trash" viewBox="0 0 24 24">
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
        </symbol>
        <symbol id="i-pencil" viewBox="0 0 24 24">
          <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
        </symbol>
        <symbol id="i-flag" viewBox="0 0 24 24">
          <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
        </symbol>
        <symbol id="i-skip" viewBox="0 0 24 24">
          <path d="M5 4l10 8-10 8zM19 5v14" />
        </symbol>
        <symbol id="i-restore" viewBox="0 0 24 24">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />
        </symbol>
        <symbol id="i-share" viewBox="0 0 24 24">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <path d="m8.6 13.5 6.8 3.9M15.4 6.6l-6.8 3.9" />
        </symbol>
        <symbol id="i-lock" viewBox="0 0 24 24">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </symbol>
        <symbol id="i-cal" viewBox="0 0 24 24">
          <rect x="4" y="5" width="16" height="15" rx="2" />
          <path d="M4 10h16M9 3v4M15 3v4" />
        </symbol>
        <symbol id="i-locate" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="3" />
          <circle cx="12" cy="12" r="8" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </symbol>
        <symbol id="i-img" viewBox="0 0 24 24">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="9" cy="10" r="2" />
          <path d="m21 16-5-5-8 9" />
        </symbol>
        <symbol id="i-out" viewBox="0 0 24 24">
          <path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" />
        </symbol>
        <symbol id="i-info" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5M12 16h.01" />
        </symbol>
        <symbol id="i-signal" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="2" />
          <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15" />
        </symbol>
        <symbol id="i-spin" viewBox="0 0 24 24">
          <path d="M12 3a9 9 0 1 0 9 9" />
        </symbol>
        <symbol id="i-more" viewBox="0 0 24 24">
          <path d="M12 5h.01M12 12h.01M12 19h.01" strokeWidth="3" />
        </symbol>

        {/* Category group icons from travelbuddy.html */}
        <symbol id="i-g-historical" viewBox="0 0 24 24">
          <path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2 3 7h18z" />
        </symbol>
        <symbol id="i-g-heritage" viewBox="0 0 24 24">
          <path d="M3 21h18M5 21V9l7-5 7 5v12M9 21v-6h6v6" />
        </symbol>
        <symbol id="i-g-food" viewBox="0 0 24 24">
          <path d="M3 2v7a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6a2 2 0 0 0 2 2zm0 0v7" />
        </symbol>
        <symbol id="i-g-drink" viewBox="0 0 24 24">
          <path d="M8 22h8M12 15v7M5 3h14l-1 7a6 6 0 0 1-12 0z" />
        </symbol>
        <symbol id="i-g-entertainment" viewBox="0 0 24 24">
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </symbol>
        <symbol id="i-g-nature" viewBox="0 0 24 24">
          <path d="m12 3 6 8h-3l4 6H5l4-6H6zM12 17v5" />
        </symbol>
        <symbol id="i-g-religious" viewBox="0 0 24 24">
          <path d="M12 2v4M10 4h4M6 22V12l6-6 6 6v10zM10 22v-5h4v5" />
        </symbol>
        <symbol id="i-g-adventure" viewBox="0 0 24 24">
          <path d="m3 20 6-11 4 6 3-4 5 9z" />
        </symbol>
        <symbol id="i-g-water_sports" viewBox="0 0 24 24">
          <path d="M2 6c1 1 2 1 3 1 3 0 3-2 6-2s3 2 6 2c1 0 2 0 3-1M2 12c1 1 2 1 3 1 3 0 3-2 6-2s3 2 6 2c1 0 2 0 3-1M2 18c1 1 2 1 3 1 3 0 3-2 6-2s3 2 6 2c1 0 2 0 3-1" />
        </symbol>
        <symbol id="i-g-shopping" viewBox="0 0 24 24">
          <path d="M6 7h12l1 13H5z" />
          <path d="M9 7a3 3 0 0 1 6 0" />
        </symbol>
        <symbol id="i-g-wellness" viewBox="0 0 24 24">
          <path d="M12 21c4.5-3 7-7 7-11a7 7 0 0 0-14 0c0 4 2.5 8 7 11z" />
          <path d="M12 11v6" />
        </symbol>

        {/* Illustrations */}
        <symbol id="sc-fort" viewBox="0 0 360 220" preserveAspectRatio="xMidYMid slice">
          <rect width="360" height="220" fill="url(#gSky)" />
          <circle cx="250" cy="134" r="27" fill="#FFE9A8" />
          <rect y="152" width="360" height="68" fill="#2E5C9C" />
          <rect x="190" y="160" width="120" height="3" fill="#FFE9A8" opacity=".55" />
          <rect x="206" y="168" width="90" height="3" fill="#FFE9A8" opacity=".4" />
          <rect x="222" y="176" width="60" height="3" fill="#FFE9A8" opacity=".3" />
          <path d="M-10 200C50 168 140 162 230 178L230 220L-10 220Z" fill="#6E3223" />
          <path d="M142 158L146 106H158L162 158Z" fill="#F4EEE2" />
          <rect x="144.5" y="122" width="15" height="5" fill="#B8432B" />
          <rect x="145" y="97" width="12" height="9" fill="#33405E" />
          <path d="M143 97L151 86L159 97Z" fill="#B8432B" />
          <path
            d="M20 164h12v-9h12v9h12v-9h12v9h12v-9h12v9h12v-9h12v9h12v-9h12v9h12v-9h12v9h12v-9h12v9V200H20Z"
            fill="#A24B33"
          />
          <path
            d="M300 208C302 178 298 158 306 132"
            stroke="#3B2A1E"
            strokeWidth="4"
            fill="none"
            strokeLinecap="round"
          />
          <g stroke="#14392E" strokeWidth="3.5" fill="none" strokeLinecap="round">
            <path d="M306 132q-26-4-40 14" />
            <path d="M306 132q-18-16-36-14" />
            <path d="M306 132q8-22 30-26" />
            <path d="M306 132q22-12 40 4" />
            <path d="M306 132q22 4 32 22" />
          </g>
        </symbol>
        <symbol id="sc-house" viewBox="0 0 360 220" preserveAspectRatio="xMidYMid slice">
          <rect width="360" height="220" fill="url(#gDay)" />
          <rect y="178" width="360" height="42" fill="#6E7F9E" />
          <rect x="34" y="72" width="140" height="110" fill="#E8B04A" />
          <rect x="28" y="64" width="152" height="10" fill="#fff" />
          <path d="M24 64L104 24L184 64Z" fill="#B8432B" />
          <rect x="52" y="92" width="26" height="40" fill="#1B3A8C" />
          <rect x="130" y="92" width="26" height="40" fill="#1B3A8C" />
          <rect x="90" y="124" width="26" height="58" fill="#1B3A8C" />
          <g fill="none" stroke="#fff" strokeWidth="3">
            <rect x="52" y="92" width="26" height="40" />
            <rect x="130" y="92" width="26" height="40" />
            <rect x="90" y="124" width="26" height="58" />
          </g>
          <rect x="192" y="96" width="130" height="86" fill="#2E8B7A" />
          <rect x="186" y="90" width="142" height="9" fill="#fff" />
          <rect x="210" y="116" width="22" height="34" fill="#F6B93B" />
          <rect x="278" y="116" width="22" height="34" fill="#F6B93B" />
        </symbol>
        <symbol id="sc-church" viewBox="0 0 360 220" preserveAspectRatio="xMidYMid slice">
          <rect width="360" height="220" fill="url(#gDay)" />
          <rect y="186" width="360" height="34" fill="#9CB58B" />
          <rect x="112" y="92" width="136" height="96" fill="#F6F3EC" />
          <path d="M104 94L180 54L256 94Z" fill="#F6F3EC" />
          <rect x="92" y="62" width="36" height="126" fill="#F6F3EC" />
          <rect x="232" y="62" width="36" height="126" fill="#F6F3EC" />
          <path d="M90 62L110 28L130 62Z" fill="#B8432B" />
          <path d="M230 62L250 28L270 62Z" fill="#B8432B" />
          <path d="M158 188V146a22 22 0 0 1 44 0V188Z" fill="#1B3A8C" />
          <circle cx="180" cy="104" r="9" fill="#C5D3F3" />
          <rect x="100" y="100" width="20" height="26" rx="10" fill="#C5D3F3" />
          <rect x="240" y="100" width="20" height="26" rx="10" fill="#C5D3F3" />
        </symbol>
        <symbol id="sc-beach" viewBox="0 0 360 220" preserveAspectRatio="xMidYMid slice">
          <rect width="360" height="220" fill="url(#gDay)" />
          <circle cx="82" cy="70" r="24" fill="#FFE9A8" />
          <rect y="110" width="360" height="50" fill="#3A79B4" />
          <rect y="124" width="360" height="3" fill="#fff" opacity=".4" />
          <rect y="140" width="360" height="3" fill="#fff" opacity=".3" />
          <path d="M0 160C100 150 240 170 360 158V220H0Z" fill="#F1DDA6" />
          <path
            d="M270 200C272 170 268 150 276 124"
            stroke="#3B2A1E"
            strokeWidth="5"
            fill="none"
            strokeLinecap="round"
          />
          <g stroke="#14392E" strokeWidth="4" fill="none" strokeLinecap="round">
            <path d="M276 124q-28-4-42 14" />
            <path d="M276 124q-18-18-38-14" />
            <path d="M276 124q8-24 32-28" />
            <path d="M276 124q24-12 42 4" />
          </g>
        </symbol>

        {/* Stop markers (azulejo tile) */}
        <symbol id="m-up" viewBox="-16 -16 32 32">
          <rect x="-13" y="-10" width="26" height="26" rx="7" fill="rgba(16,32,80,.2)" />
          <rect x="-13" y="-13" width="26" height="26" rx="7" fill="#fff" stroke="#1B3A8C" strokeWidth="2.4" />
          <rect x="-8.5" y="-8.5" width="17" height="17" rx="4" fill="none" stroke="#C5D3F3" />
        </symbol>
        <symbol id="m-cur" viewBox="-16 -16 32 32">
          <rect x="-13" y="-10" width="26" height="26" rx="7" fill="rgba(16,32,80,.2)" />
          <rect x="-13" y="-13" width="26" height="26" rx="7" fill="#F6B93B" stroke="#1B3A8C" strokeWidth="2.4" />
          <rect x="-8.5" y="-8.5" width="17" height="17" rx="4" fill="none" stroke="rgba(27,58,140,.35)" />
        </symbol>
        <symbol id="m-done" viewBox="-16 -16 32 32">
          <rect x="-13" y="-10" width="26" height="26" rx="7" fill="rgba(16,32,80,.2)" />
          <rect x="-13" y="-13" width="26" height="26" rx="7" fill="#1E7A5A" stroke="#fff" strokeWidth="2" />
          <path
            d="m-6 0 4.5 4.5L6.5-4"
            fill="none"
            stroke="#fff"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </symbol>
        <symbol id="m-skip" viewBox="-16 -16 32 32">
          <rect
            x="-13"
            y="-13"
            width="26"
            height="26"
            rx="7"
            fill="#fff"
            stroke="#B8432B"
            strokeWidth="2.2"
            strokeDasharray="4 3"
          />
          <path d="M-5-5 5 5M5-5-5 5" stroke="#B8432B" strokeWidth="2.4" strokeLinecap="round" />
        </symbol>
      </defs>
    </svg>
  );
}
