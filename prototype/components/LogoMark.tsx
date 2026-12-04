import React from 'react';

interface LogoMarkProps {
  size?: number;
  framed?: boolean;
}

/**
 * Refined geometric Delta-S compression mark for MediaShrink Studio.
 * Electric Sky (#38BDF8) -> Electric Blue (#2563EB) -> Electric Violet (#7C3AED).
 */
export const LogoMark: React.FC<LogoMarkProps> = ({ size = 28, framed = false }) => {
  const gradId = React.useId();
  const bevelId = React.useId();

  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={gradId} x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="50%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id={bevelId} x1="14" y1="8" x2="48" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* Upper compression wedge */}
      <path
        d="M15.2 10.4C15.2 7.2 18.7 5.2 21.5 6.8L51.8 24.4C54.3 25.9 54.4 29.5 51.9 31.1L40.4 38.4C38.4 39.7 36.1 38.9 34.4 37.3C30.4 33.4 27.6 31.2 22.8 31.2C18.5 31.2 15.2 28.1 15.2 23.8V10.4Z"
        fill={`url(#${gradId})`}
      />

      {/* Lower compression wedge forming the geometric S-fold */}
      <path
        d="M15.2 39.2C15.2 35.8 18.6 34.1 21.5 35.7C25.5 38.0 29.4 40.3 33.8 42.1C37.4 43.6 41.2 42.6 44.3 40.7L51.9 36.0C54.2 34.6 56.2 37.6 54.0 39.7L22.3 56.9C19.4 58.5 15.2 56.4 15.2 53.0V39.2Z"
        fill={`url(#${gradId})`}
        fillOpacity="0.92"
      />

      {/* Crisp 1px top highlight bevel */}
      <path
        d="M16.2 10.6C16.2 8.1 18.9 6.6 21.1 7.8L50.8 25.0"
        stroke={`url(#${bevelId})`}
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );

  if (!framed) return svg;

  return (
    <div
      className="inline-flex items-center justify-center rounded-[10px] bg-[#0B1120] border border-slate-700/60 p-1.5 shadow-sm"
      style={{ width: size + 12, height: size + 12 }}
    >
      {svg}
    </div>
  );
};
