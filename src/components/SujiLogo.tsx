import { useId } from "react";

interface SujiLogoProps {
  size?: number;
  className?: string;
}

/**
 * 素记 (Suji) v3.0.0 极简东方几何图标：
 * 温润宣纸底 + 叠层素纸 + 右上角竹青折角（无文字、深浅双色自适应）。
 */
export function SujiLogo({ size = 36, className = "" }: SujiLogoProps) {
  const uid = useId().replace(/:/g, "");
  const plateGradId = `suji-plate-${uid}`;
  const cardGradId = `suji-card-${uid}`;
  const foldGradId = `suji-fold-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={plateGradId} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBF9F4" />
          <stop offset="100%" stopColor="#ECE6D8" />
        </linearGradient>
        <linearGradient id={cardGradId} x1="18" y1="12" x2="48" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F6F2E9" />
        </linearGradient>
        <linearGradient id={foldGradId} x1="39" y1="12" x2="50" y2="23" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4C9166" />
          <stop offset="100%" stopColor="#265036" />
        </linearGradient>
      </defs>

      {/* 圆角宣纸底座 */}
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14.5"
        fill={`url(#${plateGradId})`}
        stroke="#2D5A3D"
        strokeOpacity="0.14"
        strokeWidth="1.1"
      />

      {/* 后层微倾素纸 */}
      <g transform="rotate(-6 29 34)">
        <rect
          x="14.5"
          y="16.5"
          width="30"
          height="36"
          rx="5.2"
          fill="#E5DFD2"
          stroke="#2D5A3D"
          strokeOpacity="0.12"
          strokeWidth="0.9"
        />
      </g>

      {/* 前层主纸卡片（右上折角裁切） */}
      <path
        d="M22.5 12H39.2L50 22.8V47.5C50 50.26 47.76 52.5 45 52.5H22.5C19.74 52.5 17.5 50.26 17.5 47.5V17C17.5 14.24 19.74 12 22.5 12Z"
        fill={`url(#${cardGradId})`}
        stroke="#2D5A3D"
        strokeOpacity="0.14"
        strokeWidth="1"
      />

      {/* 极简三条墨线（无文字） */}
      <rect x="23.2" y="27.2" width="11.2" height="2.4" rx="1.2" fill="#2D5A3D" fillOpacity="0.82" />
      <rect x="23.2" y="34.0" width="19.6" height="2.1" rx="1.05" fill="#466853" fillOpacity="0.34" />
      <rect x="23.2" y="39.8" width="15.0" height="2.1" rx="1.05" fill="#466853" fillOpacity="0.24" />

      {/* 标志性竹青折角 */}
      <path
        d="M39.2 12L50 22.8H42.4C40.63 22.8 39.2 21.37 39.2 19.6V12Z"
        fill={`url(#${foldGradId})`}
      />
      <line
        x1="39.4"
        y1="12.2"
        x2="49.8"
        y2="22.6"
        stroke="#C5EBCE"
        strokeOpacity="0.55"
        strokeWidth="0.9"
      />
    </svg>
  );
}
