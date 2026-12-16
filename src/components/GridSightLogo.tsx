import React from 'react';

interface GridSightLogoProps {
  variant?: 'horizontal' | 'icon' | 'login' | 'sidebar';
  theme?: 'light' | 'dark';
  collapsed?: boolean;
  activePulse?: boolean;
}

export const GridSightSymbol: React.FC<{
  size?: number;
  theme?: 'light' | 'dark';
  activePulse?: boolean;
}> = ({ size = 36, theme = 'light', activePulse = true }) => {
  const bg = '#D92332';
  const strokeMain = '#FFFFFF';
  const coreDark = '#111111';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="GridSight AI Dynamic Emblem"
      className="shrink-0 group"
    >
      {/* Sharp architectural bevel frame */}
      <rect width="64" height="64" rx="10" fill={bg} />
      <rect
        x="2.5"
        y="2.5"
        width="59"
        height="59"
        rx="8"
        stroke={theme === 'dark' ? '#111111' : '#B91C2B'}
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />

      {/* Precision Geometric G Monogram Bus */}
      <path
        d="M45 21.8C41.6 18 37 16 31.8 16C22.2 16 14.8 23.1 14.8 32C14.8 40.9 22.2 48 31.8 48C39.8 48 46.1 42.9 47.6 35.4H33.5V29.4H53C53.2 30.6 53.4 31.8 53.4 33.2C53.4 44.7 44.2 53.6 31.8 53.6C18.8 53.6 9 44 9 32C9 20 18.8 10.4 31.8 10.4C38.9 10.4 45 13.3 49.2 18.1L45 21.8Z"
        fill={strokeMain}
      />

      {/* Dynamic Pulse Halo on Primary Fault Node */}
      {activePulse && (
        <circle
          cx="33.5"
          cy="32.4"
          r="6.2"
          stroke={strokeMain}
          strokeWidth="1.4"
          className="animate-logo-pulse"
        />
      )}

      {/* Animated Signal Flow Along Busbar */}
      <line
        x1="34"
        y1="32.4"
        x2="49"
        y2="32.4"
        stroke={coreDark}
        strokeWidth="2"
        strokeLinecap="round"
        className={activePulse ? 'animate-signal-flow' : undefined}
      />

      {/* Substation Core Node & Terminal Pin */}
      <circle cx="33.5" cy="32.4" r="3.6" fill={coreDark} stroke={strokeMain} strokeWidth="1.8" />
      <circle cx="49" cy="32.4" r="2.7" fill={strokeMain} stroke={coreDark} strokeWidth="1.2" />
    </svg>
  );
};

export const GridSightLogo: React.FC<GridSightLogoProps> = ({
  variant = 'horizontal',
  theme = 'light',
  collapsed = false,
  activePulse = true,
}) => {
  const textColor = theme === 'dark' ? 'text-white' : 'text-[#111111]';
  const subColor = theme === 'dark' ? 'text-[#A3A3A3]' : 'text-[#707070]';

  if (variant === 'icon') {
    return <GridSightSymbol size={34} theme={theme} activePulse={activePulse} />;
  }

  if (variant === 'sidebar') {
    return (
      <div className="flex items-center gap-3 min-w-0">
        <GridSightSymbol size={34} theme={theme} activePulse={activePulse} />
        <div
          className={`min-w-0 overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            collapsed
              ? 'max-w-0 opacity-0 -translate-x-2'
              : 'max-w-[160px] opacity-100 translate-x-0'
          }`}
        >
          <div className={`text-[15px] font-extrabold tracking-tight leading-none whitespace-nowrap ${textColor}`}>
            GridSight <span className="text-[#D92332]">AI</span>
          </div>
          <div className={`text-[10px] tracking-wide uppercase font-semibold mt-1 whitespace-nowrap ${subColor}`}>
            EEU Intelligence
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'login') {
    return (
      <div className="flex flex-col items-center gap-3">
        <GridSightSymbol size={56} theme={theme} activePulse={activePulse} />
        <div className="text-center">
          <div className={`text-2xl font-extrabold tracking-tight ${textColor}`}>
            GridSight <span className="text-[#D92332]">AI</span>
          </div>
          <p className={`text-xs mt-1 font-medium ${subColor}`}>
            Electrical Distribution Fault Intelligence
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 min-w-0">
      <GridSightSymbol size={36} theme={theme} activePulse={activePulse} />
      <div className="min-w-0">
        <div className={`text-[15px] font-extrabold tracking-tight leading-none whitespace-nowrap ${textColor}`}>
          GridSight <span className="text-[#D92332]">AI</span>
        </div>
      </div>
    </div>
  );
};
