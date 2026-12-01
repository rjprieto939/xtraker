/** Vector Xtraker mark (same geometry as build/icon.svg and scripts/make_icons.py). */
export default function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-label="Xtraker">
      <defs>
        <linearGradient id="xt-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1F222A" />
          <stop offset="1" stopColor="#0F1014" />
        </linearGradient>
        <linearGradient id="xt-a" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#00D1FF" />
          <stop offset="1" stopColor="#7CF3FF" />
        </linearGradient>
        <linearGradient id="xt-b" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FF5C8A" />
          <stop offset="1" stopColor="#FFB547" />
        </linearGradient>
      </defs>
      <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#xt-bg)" stroke="#2A2E38" strokeWidth="8" />
      <path d="M142 370 L370 142" stroke="url(#xt-a)" strokeWidth="64" strokeLinecap="round" />
      <path d="M142 142 L370 370" stroke="url(#xt-b)" strokeWidth="64" strokeLinecap="round" opacity="0.95" />
      <path
        d="M96 256 C 117 226, 139 226, 160 256 S 203 286, 224 256 S 267 226, 288 256 S 331 286, 352 256 S 395 226, 416 256"
        fill="none"
        stroke="#E6E8EE"
        strokeWidth="14"
        strokeLinecap="round"
        opacity="0.9"
      />
    </svg>
  );
}
