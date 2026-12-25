import React from 'react';
import type { PluginIconKind } from '@learning-os/shared';

interface PluginIconProps {
  kind: PluginIconKind;
  className?: string;
}

const INK = '#1E1D1B';

export function PluginIcon({ kind, className = 'w-11 h-11' }: PluginIconProps) {
  switch (kind) {
    case 'harness':
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          {/* Plump squircle sticker base */}
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#D4ECFD" stroke={INK} strokeWidth="2.6" />
          <path d="M8 46C8 51.5 12.5 56 18 56H46C51.5 56 56 51.5 56 46V43H8V46Z" fill="#B6DDFB" />
          <rect x="4" y="4" width="56" height="56" rx="16" stroke={INK} strokeWidth="2.6" />
          {/* Antenna & energy bulb */}
          <path d="M32 19V13" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="32" cy="11.5" r="3.6" fill="#FFE77A" stroke={INK} strokeWidth="2.3" />
          {/* Side harness pins */}
          <path d="M13 28H18M13 38H18M46 28H51M46 38H51" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
          {/* Plump agent core body */}
          <rect x="17" y="19" width="30" height="27" rx="9" fill="#FFFDF8" stroke={INK} strokeWidth="2.4" />
          {/* Visor screen */}
          <rect x="22" y="24" width="20" height="12" rx="5" fill="#7CC4FA" stroke={INK} strokeWidth="2.2" />
          {/* Expressive cartoon eyes */}
          <circle cx="28" cy="30" r="2.2" fill={INK} />
          <circle cx="36" cy="30" r="2.2" fill={INK} />
          <circle cx="27.2" cy="29.1" r="0.8" fill="#FFFFFF" />
          <circle cx="35.2" cy="29.1" r="0.8" fill="#FFFFFF" />
          {/* Bottom loop status pill */}
          <rect x="24" y="39.5" width="16" height="3.5" rx="1.75" fill="#9EF0C7" stroke={INK} strokeWidth="1.6" />
          {/* Specular white gloss */}
          <path d="M11 16C11 12.8 13.4 10.5 16.5 10.5" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="21" cy="10.5" r="1.4" fill="#FFFFFF" />
        </svg>
      );

    case 'finance':
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#FDF0C4" stroke={INK} strokeWidth="2.6" />
          <path d="M8 46C8 51.5 12.5 56 18 56H46C51.5 56 56 51.5 56 46V43H8V46Z" fill="#F8DF8E" />
          <rect x="4" y="4" width="56" height="56" rx="16" stroke={INK} strokeWidth="2.6" />
          {/* Chubby bar columns */}
          <rect x="13" y="37" width="8.5" height="13" rx="3" fill="#FFFDF8" stroke={INK} strokeWidth="2.3" />
          <rect x="24.5" y="29" width="8.5" height="21" rx="3" fill="#D4F3E4" stroke={INK} strokeWidth="2.3" />
          <rect x="36" y="22" width="8.5" height="28" rx="3" fill="#FFE77A" stroke={INK} strokeWidth="2.3" />
          {/* Rising bold trend arrow */}
          <path
            d="M14 29L25 22L33 25.5L48 13.5"
            stroke="#147A4E"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M41.5 13H49V20.5"
            stroke={INK}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Plump gold coin sticker */}
          <circle cx="46.5" cy="41.5" r="8.5" fill="#FFD859" stroke={INK} strokeWidth="2.3" />
          <path d="M46.5 37V46M43.8 39.2H49.2M43.8 42.6H49.2" stroke={INK} strokeWidth="1.9" strokeLinecap="round" />
          {/* Specular shine */}
          <path d="M11 16C11 12.8 13.4 10.5 16.5 10.5" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="43.5" cy="37.5" r="1.4" fill="#FFFFFF" />
        </svg>
      );

    case 'video':
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#E8DDFD" stroke={INK} strokeWidth="2.6" />
          <path d="M8 46C8 51.5 12.5 56 18 56H46C51.5 56 56 51.5 56 46V43H8V46Z" fill="#D5C2FA" />
          <rect x="4" y="4" width="56" height="56" rx="16" stroke={INK} strokeWidth="2.6" />
          {/* Clapperboard top slate */}
          <rect x="13" y="15" width="38" height="9" rx="3.5" fill="#FFE77A" stroke={INK} strokeWidth="2.3" />
          <path d="M22 15L19 24M33 15L30 24M44 15L41 24" stroke={INK} strokeWidth="2.3" />
          {/* Cinema screen body */}
          <rect x="13" y="24" width="38" height="25" rx="6" fill="#FFFDF8" stroke={INK} strokeWidth="2.4" />
          {/* Plump coral play button */}
          <circle cx="32" cy="36.5" r="8.5" fill="#FCDFD8" stroke={INK} strokeWidth="2.2" />
          <path
            d="M29.8 32.5L36.8 36.5L29.8 40.5V32.5Z"
            fill="#F47A60"
            stroke={INK}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          {/* Specular shines */}
          <path d="M11 13.5C11 11.2 12.8 9.8 15.5 9.8" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="20" cy="29" r="1.6" fill="#D4ECFD" />
          <circle cx="45.5" cy="29.5" r="1.4" fill="#FFFFFF" />
        </svg>
      );

    case 'english':
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#D4F3E4" stroke={INK} strokeWidth="2.6" />
          <path d="M8 46C8 51.5 12.5 56 18 56H46C51.5 56 56 51.5 56 46V43H8V46Z" fill="#B2E8CF" />
          <rect x="4" y="4" width="56" height="56" rx="16" stroke={INK} strokeWidth="2.6" />
          {/* Back yellow speech bubble */}
          <path
            d="M28 24H47C50.3 24 53 26.7 53 30V41C53 44.3 50.3 47 47 47H43L46 52L37 47H28C24.7 47 22 44.3 22 41V30C22 26.7 24.7 24 28 24Z"
            fill="#FFE77A"
            stroke={INK}
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          {/* Front white speech bubble */}
          <path
            d="M17 15H38C41.3 15 44 17.7 44 21V32C44 35.3 41.3 38 38 38H25L17 43L19.5 38H17C13.7 38 11 35.3 11 32V21C11 17.7 13.7 15 17 15Z"
            fill="#FFFDF8"
            stroke={INK}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          {/* Bold hand-inked A */}
          <path
            d="M21 32L25.5 20.5L30 32M22.8 28.5H28.2"
            stroke={INK}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Sound wave arcs */}
          <path d="M34 23.5C35.8 25 35.8 28 34 29.5" stroke="#147A4E" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M37.5 21.5C40.2 24.2 40.2 28.8 37.5 31.5" stroke="#147A4E" strokeWidth="2.4" strokeLinecap="round" />
          {/* Specular shines */}
          <path d="M11 11.8C11.6 10.5 13.2 9.8 15.2 9.8" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="48" cy="29.5" r="1.5" fill="#FFFFFF" />
        </svg>
      );

    case 'algo':
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#FCDFD8" stroke={INK} strokeWidth="2.6" />
          <path d="M8 46C8 51.5 12.5 56 18 56H46C51.5 56 56 51.5 56 46V43H8V46Z" fill="#F8C6BA" />
          <rect x="4" y="4" width="56" height="56" rx="16" stroke={INK} strokeWidth="2.6" />
          {/* Graph connector edges */}
          <path
            d="M32 19L19 36M32 19L45 36M19 36H45M32 36V47"
            stroke={INK}
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Root node */}
          <circle cx="32" cy="19" r="7" fill="#FFE77A" stroke={INK} strokeWidth="2.4" />
          <circle cx="29.8" cy="16.8" r="1.5" fill="#FFFFFF" />
          {/* Left node */}
          <circle cx="19" cy="36" r="6.5" fill="#D4ECFD" stroke={INK} strokeWidth="2.4" />
          <circle cx="17" cy="34" r="1.4" fill="#FFFFFF" />
          {/* Right node */}
          <circle cx="45" cy="36" r="6.5" fill="#D4F3E4" stroke={INK} strokeWidth="2.4" />
          <circle cx="43" cy="34" r="1.4" fill="#FFFFFF" />
          {/* Leaf pill */}
          <rect x="24" y="44" width="16" height="8" rx="4" fill="#FFFDF8" stroke={INK} strokeWidth="2.3" />
          <path d="M29 48H35" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
          {/* Specular gloss */}
          <path d="M11 16C11 12.8 13.4 10.5 16.5 10.5" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );

    case 'book':
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#FDF0C4" stroke={INK} strokeWidth="2.6" />
          <path d="M8 46C8 51.5 12.5 56 18 56H46C51.5 56 56 51.5 56 46V43H8V46Z" fill="#F5DE95" />
          <rect x="4" y="4" width="56" height="56" rx="16" stroke={INK} strokeWidth="2.6" />
          {/* Left page */}
          <path
            d="M12 20C12 17.8 13.8 16 16 16H28C30.2 16 32 17.8 32 20V46C32 44.3 30.2 43 28 43H16C13.8 43 12 41.2 12 39V20Z"
            fill="#FFFDF8"
            stroke={INK}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          {/* Right page */}
          <path
            d="M52 20C52 17.8 50.2 16 48 16H36C33.8 16 32 17.8 32 20V46C32 44.3 33.8 43 36 43H48C50.2 43 52 41.2 52 39V20Z"
            fill="#D4ECFD"
            stroke={INK}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          {/* Highlighter & lines */}
          <rect x="16" y="22" width="11.5" height="4.5" rx="2" fill="#FFE77A" />
          <path d="M16.5 31H27.5M16.5 36.5H24.5" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M36.5 24H47.5M36.5 30.5H45.5" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
          {/* Coral bookmark ribbon */}
          <path
            d="M38 43V52L42 49L46 52V43"
            fill="#F47A60"
            stroke={INK}
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          {/* Specular shine */}
          <path d="M10.5 13C11.2 11.2 12.8 10 15 10" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );

    case 'spark':
    default:
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="56" height="56" rx="16" fill="#FFE77A" stroke={INK} strokeWidth="2.6" />
          <path d="M8 46C8 51.5 12.5 56 18 56H46C51.5 56 56 51.5 56 46V43H8V46Z" fill="#F8D24A" />
          <rect x="4" y="4" width="56" height="56" rx="16" stroke={INK} strokeWidth="2.6" />
          {/* Main plump 4-point manga sparkle */}
          <path
            d="M31 12L35.8 25.2L49 30L35.8 34.8L31 48L26.2 34.8L13 30L26.2 25.2L31 12Z"
            fill="#FFFDF8"
            stroke={INK}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          {/* Companion mini star */}
          <path
            d="M48 13L49.8 17.2L54 19L49.8 20.8L48 25L46.2 20.8L42 19L46.2 17.2L48 13Z"
            fill="#D4F3E4"
            stroke={INK}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          {/* Accent dot */}
          <circle cx="17" cy="46" r="3.5" fill="#FCDFD8" stroke={INK} strokeWidth="2.1" />
          {/* Center sparkle shine */}
          <circle cx="31" cy="30" r="3" fill="#7CC4FA" stroke={INK} strokeWidth="1.8" />
          <path d="M11 16C11 12.8 13.4 10.5 16.5 10.5" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
  }
}

export default PluginIcon;
