"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { OAuthConsentCard } from "@/components/oauth/OAuthConsentCard";

function DeviceContent() {
  const sp = useSearchParams();
  return <OAuthConsentCard mode="device" initialDeviceCode={sp.get("code") ?? ""} />;
}

export default function OAuthDevicePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-xs text-[var(--text-muted)]">
          正在加载设备授权页...
        </div>
      }
    >
      <DeviceContent />
    </Suspense>
  );
}
