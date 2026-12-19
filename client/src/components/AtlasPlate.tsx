import { useId } from "react";

// Титульная виньетка. Пользовательская обложка всегда заменяет её целиком.
export function AtlasPlate() {
  const hatch = useId();
  return <svg className="atlas-plate" viewBox="0 0 360 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <defs>
      <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
        <path stroke="currentColor" strokeWidth="1.5" d="M0 0V4"/>
      </pattern>
    </defs>
    <g fill="none" stroke="currentColor">
      <circle cx="181" cy="116" r="95" strokeDasharray="1 3" strokeWidth="4"/>
      <circle cx="181" cy="116" r="89"/>
      <circle cx="181" cy="116" r="76" strokeDasharray="38 4 2 4"/>
      <path d="M181 0V196 M48 116H315 M73 8l210 210 M289 8 79 218" opacity=".42"/>
      <path d="M0 76h95m-54-4h39m214 30h66m-51-5h32M3 141h45m235-78h82"/>
    </g>
    <circle cx="182" cy="109" r="41" fill="var(--sheet)" stroke="currentColor"/>
    <circle cx="182" cy="109" r="36" fill={`url(#${hatch})`}/>
    <path d="M-5 126 36 95 54 110 67 106 88 122 129 64 145 79 157 100 178 122 199 118 243 78 258 92 269 86 302 128 331 99 365 123V250H-5Z" fill="var(--sheet)" stroke="currentColor" strokeWidth="2"/>
    <path d="M0 126 35 96 24 118 47 108 31 130 14 150 56 136 84 127 129 64 113 113 132 96 120 129 155 108 175 129 113 175H0ZM178 142 243 78 225 109 240 102 217 138 268 88 253 121 304 141 332 99 319 144 360 130V186H180Z" fill={`url(#${hatch})`}/>
    <g fill="currentColor">
      <path d="M86 126 129 64 162 106 140 89 128 72 120 101 121 90 109 112 112 99ZM195 123 243 78 257 93 244 85 239 95 238 90 219 113 224 102ZM107 47l9 3 8-7-8 10ZM127 38l7 2 6-5-6 8Z"/>
      <path d="M0 132 32 139 61 133 95 154 144 162 170 154 198 167 236 152 278 148 327 125 360 136V244H0Z"/>
      {Array.from({ length: 64 }, (_, i) => {
        const x = i * 6;
        const y = 164 - Math.abs(180 - x) / 6 + 5 * Math.sin(i * 3);
        return <path key={i} transform={`translate(${x} ${y}) scale(${0.4 + (i * 13 % 19) / 24})`} d="M0-27 4-16 2-17 7-8 4-9 10 5 1 1 0 12-1 1-10 5-4-9-7-8-2-17-4-16Z"/>;
      })}
    </g>
    <path d="M164 166Q249 172 162 180T208 198Q310 211 137 245H38Q68 218 185 206T145 187Q117 182 166 177T164 166" fill="var(--sheet)"/>
    <path d="M15 186h80m28 10H61m162-16h105m-54 9h70M15 213h55m195 9h72" stroke="var(--sheet)" strokeDasharray="14 3 2 4"/>
  </svg>;
}
