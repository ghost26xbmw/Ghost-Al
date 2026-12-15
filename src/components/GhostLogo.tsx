import React from 'react';
import ghostLogoImg from '../assets/images/ghost_minimal_logo_1795617964328.jpg';

interface GhostLogoProps {
  size?: number;
  animate?: boolean;
  glow?: boolean;
  className?: string;
}

export const GhostLogo: React.FC<GhostLogoProps> = ({
  size = 40,
  animate = false,
  glow = true,
  className = '',
}) => {
  const radiusClass = size >= 60 ? 'rounded-2xl' : 'rounded-xl';

  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 overflow-hidden bg-[#0A0A0F] ring-1 ring-red-500/35 ${radiusClass} ${
        animate ? 'animate-ghost-float' : ''
      } ${glow ? 'shadow-[0_0_20px_rgba(220,38,38,0.42)]' : ''} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src={ghostLogoImg}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover"
      />
    </div>
  );
};
