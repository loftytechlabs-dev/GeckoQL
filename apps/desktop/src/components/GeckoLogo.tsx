import React from 'react';

export const GeckoLogo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} role="img" aria-label="GeckoQL logo: G with three slashes">
    <rect x="2" y="2" width="60" height="60" rx="17" fill="#101B18" />
    <rect x="2.5" y="2.5" width="59" height="59" rx="16.5" stroke="#3B5F4A" strokeOpacity=".75" />
    <path d="M48 18.5C44.1 13.2 38.1 10 31 10C18.6 10 9 19.6 9 32S18.6 54 31 54C42.8 54 51 45.8 51 35H32" stroke="#E7FFEB" strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="m32 39 7-11m1 11 7-11m1 11 7-11" stroke="#4DCF91" strokeWidth="3.5" strokeLinecap="round" />
  </svg>
);
