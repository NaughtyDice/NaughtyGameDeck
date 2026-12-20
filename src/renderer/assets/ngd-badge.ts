export function ngdLockup(instance: string): string {
  const gradientId = `ngd-pulse-${instance}`;
  return `<span class="ngd-lockup">
    <svg class="ngd-lockup__mark" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 512 512" aria-hidden="true">
      <defs>
        <linearGradient id="${gradientId}" x1="110" y1="120" x2="402" y2="392" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#A855F7"/>
          <stop offset="100%" stop-color="#EC4899"/>
        </linearGradient>
      </defs>
      <rect x="16" y="16" width="480" height="480" rx="112" fill="#0D0F14" stroke="#252B3B" stroke-width="8"/>
      <path d="M136 380V148L192 214L224 164L256 268L288 228L320 304L376 364V132" stroke="url(#${gradientId})" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
    <span class="ngd-lockup__name">NGD</span>
    <span class="ngd-lockup__dot" aria-hidden="true"></span>
  </span>`;
}
