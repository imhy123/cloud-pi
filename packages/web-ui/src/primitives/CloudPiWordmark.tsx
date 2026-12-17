// cloud-pi-web-ui: new file. Brand wordmark that keeps cloud-pi primary and renders an optional partner badge.
// See PATCHES.md.

import { APP_NAME_DISPLAY } from "@cloud-pi/common";

export interface CloudPiWordmarkProps {
  readonly size?: number;
  readonly productName?: string;
  readonly partnerName?: string | undefined;
  readonly className?: string | undefined;
  readonly includeMark?: boolean;
}

export function CloudPiWordmark({
  size = 24,
  productName = APP_NAME_DISPLAY,
  partnerName,
  className,
  includeMark = true,
}: CloudPiWordmarkProps) {
  return (
    <span className={className} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: size }}>
      {includeMark && (
        <span
          aria-hidden="true"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: size,
            height: size,
            borderRadius: Math.max(4, size / 5),
            background: "var(--dsw-alias-label-primary)",
            color: "var(--dsw-alias-bg-base)",
            fontSize: size * 0.55,
            fontWeight: 700,
          }}
        >
          c
        </span>
      )}
      <span style={{ fontWeight: 600 }}>{productName}</span>
      {partnerName ? (
        <span style={{ color: "var(--dsw-alias-label-secondary)", fontWeight: 400 }}>for {partnerName}</span>
      ) : null}
    </span>
  );
}
