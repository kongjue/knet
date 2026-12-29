import { memo } from "react";

const StaticDefs = memo(function StaticDefs() {
  return (
    <defs>
      {/* Matte white plastic surfaces — CSS variables adapt cleanly between light and dark themes */}
      <linearGradient id="sr-lid" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="var(--sr-lid-a, #f8f9fb)" />
        <stop offset="0.52" stopColor="var(--sr-lid-b, #f0f2f6)" />
        <stop offset="1" stopColor="var(--sr-lid-c, #e6eaf0)" />
      </linearGradient>
      <linearGradient id="sr-wall" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="var(--sr-wall-top, #f3f5f8)" />
        <stop offset="0.11" stopColor="var(--sr-wall-a, #eceff4)" />
        <stop offset="0.84" stopColor="var(--sr-wall-b, #e1e5ec)" />
        <stop offset="1" stopColor="var(--sr-wall-c, #d5dbe4)" />
      </linearGradient>
      <linearGradient id="sr-side-l" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="var(--sr-side-l-top, #e6eaf0)" />
        <stop offset="0.12" stopColor="var(--sr-side-l-a, #dce1e9)" />
        <stop offset="0.85" stopColor="var(--sr-side-l-b, #cfd6e0)" />
        <stop offset="1" stopColor="var(--sr-side-l-c, #c4ccd7)" />
      </linearGradient>
      <linearGradient id="sr-side-r" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="var(--sr-side-r-top, #eff2f6)" />
        <stop offset="0.12" stopColor="var(--sr-side-r-a, #e5e9f0)" />
        <stop offset="0.85" stopColor="var(--sr-side-r-b, #d8dde6)" />
        <stop offset="1" stopColor="var(--sr-side-r-c, #ccd2dd)" />
      </linearGradient>
      {/* Light metallic RJ45 & USB 3.0 shells */}
      <linearGradient id="sr-metal" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="var(--sr-metal-a, #cfd5dd)" />
        <stop offset="0.28" stopColor="var(--sr-metal-b, #eff2f5)" />
        <stop offset="0.58" stopColor="var(--sr-metal-c, #d6dce3)" />
        <stop offset="0.82" stopColor="var(--sr-metal-b, #e8ecf1)" />
        <stop offset="1" stopColor="var(--sr-metal-d, #b4bcc7)" />
      </linearGradient>
      {/* Socket cavities, gold pins, DC housing, blue USB 3.0 tongue */}
      <linearGradient id="sr-cavity" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#14181f" />
        <stop offset="0.55" stopColor="#262c36" />
        <stop offset="1" stopColor="#191e26" />
      </linearGradient>
      <linearGradient id="sr-gold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#9c6f2f" />
        <stop offset="0.45" stopColor="#e8bf68" />
        <stop offset="0.75" stopColor="#f5db95" />
        <stop offset="1" stopColor="#825b24" />
      </linearGradient>
      <linearGradient id="sr-dc" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#3c424c" />
        <stop offset="0.5" stopColor="#282d35" />
        <stop offset="1" stopColor="#1b1f26" />
      </linearGradient>
      <linearGradient id="sr-usb-blue" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#329df8" />
        <stop offset="0.45" stopColor="#1476d8" />
        <stop offset="1" stopColor="#0d59ad" />
      </linearGradient>
    </defs>
  );
});

// Shared SVG gradients for the ZTE SR1010 chassis model.
export const SR1010Defs = memo(function SR1010Defs() {
  return (
    <svg className="pointer-events-none absolute" aria-hidden="true" width="0" height="0">
      <StaticDefs />
    </svg>
  );
});
