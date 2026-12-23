// components/AssistantAvatar.tsx
// Cute assistant-girl avatar used for RA's Assistant (chat button, widget header, etc.)

export default function AssistantAvatar({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="RA's Assistant"
    >
      <defs>
        <linearGradient id="ra-avatar-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFE3EC" />
          <stop offset="100%" stopColor="#FFC3D8" />
        </linearGradient>
        <linearGradient id="ra-avatar-hair" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8A4560" />
          <stop offset="100%" stopColor="#5F2A3F" />
        </linearGradient>
      </defs>

      {/* Background */}
      <circle cx="32" cy="32" r="32" fill="url(#ra-avatar-bg)" />

      {/* Back hair */}
      <ellipse cx="32" cy="31" rx="18" ry="17" fill="url(#ra-avatar-hair)" />
      <path
        d="M17 33c-1 9 2 14 5 17h20c3-3 6-8 5-17-1 6-4 8-15 8s-14-2-15-8Z"
        fill="url(#ra-avatar-hair)"
      />

      {/* Face */}
      <ellipse cx="32" cy="34" rx="13.5" ry="12.5" fill="#FFE9DA" />

      {/* Ears */}
      <circle cx="18.6" cy="35" r="2.4" fill="#FFE0CC" />
      <circle cx="45.4" cy="35" r="2.4" fill="#FFE0CC" />

      {/* Bangs */}
      <path
        d="M18.5 33c0-12 5.5-18.5 13.5-18.5S45.5 21 45.5 33c-2-6-5-10-9.5-11.5-2.5 3-6.5 4-10 3-3-0.8-5.3-1.3-7.5 8.5Z"
        fill="url(#ra-avatar-hair)"
      />
      {/* Hair shine */}
      <path
        d="M25 19.5c3-2.5 7-4 11-3.5"
        stroke="#C98BA4"
        strokeWidth="1.4"
        strokeLinecap="round"
        fill="none"
        opacity="0.8"
      />

      {/* Eyes */}
      <ellipse cx="26.5" cy="34.5" rx="2.5" ry="3.1" fill="#3B1E2A" />
      <ellipse cx="37.5" cy="34.5" rx="2.5" ry="3.1" fill="#3B1E2A" />
      <circle cx="25.6" cy="33.4" r="0.9" fill="#FFFFFF" />
      <circle cx="36.6" cy="33.4" r="0.9" fill="#FFFFFF" />
      {/* Eyelashes */}
      <path d="M23.6 32.2 22.8 31" stroke="#3B1E2A" strokeWidth="1" strokeLinecap="round" />
      <path d="M40.4 32.2 41.2 31" stroke="#3B1E2A" strokeWidth="1" strokeLinecap="round" />

      {/* Blush */}
      <ellipse cx="23.2" cy="38.8" rx="2.6" ry="1.5" fill="#FF9DB7" opacity="0.75" />
      <ellipse cx="40.8" cy="38.8" rx="2.6" ry="1.5" fill="#FF9DB7" opacity="0.75" />

      {/* Smile */}
      <path
        d="M28.6 40.8Q32 43.6 35.4 40.8"
        stroke="#B0415C"
        strokeWidth="1.3"
        strokeLinecap="round"
        fill="none"
      />

      {/* Headset band */}
      <path
        d="M13.6 32C13.6 16.6 21.8 8.8 32 8.8S50.4 16.6 50.4 32"
        stroke="#E8546B"
        strokeWidth="2.8"
        strokeLinecap="round"
        fill="none"
      />
      {/* Earpieces */}
      <circle cx="13.8" cy="34" r="4.4" fill="#E8546B" />
      <circle cx="13.8" cy="34" r="1.9" fill="#FFC9D8" />
      <circle cx="50.2" cy="34" r="4.4" fill="#E8546B" />
      <circle cx="50.2" cy="34" r="1.9" fill="#FFC9D8" />

      {/* Mic boom */}
      <path
        d="M50 38.2c-1.4 5.6-6.2 7.8-11 7.2"
        stroke="#E8546B"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="38" cy="45.4" r="1.9" fill="#E8546B" />

      {/* Sparkle */}
      <path
        d="M47 13.6l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1 1-2.4Z"
        fill="#FFFFFF"
        opacity="0.95"
      />
    </svg>
  );
}
