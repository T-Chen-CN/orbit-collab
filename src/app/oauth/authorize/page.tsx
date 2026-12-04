"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { OAuthConsentCard } from "@/components/oauth/OAuthConsentCard";

function AuthorizeContent() {
  const sp = useSearchParams();
  return (
    <OAuthConsentCard
      mode="pkce"
      pkceParams={{
        clientId: sp.get("client_id") ?? "",
        redirectUri: sp.get("redirect_uri") ?? "",
        codeChallenge: sp.get("code_challenge") ?? "",
        codeChallengeMethod: sp.get("code_challenge_method") ?? "S256",
        scope: sp.get("scope") ?? "read write",
        state: sp.get("state") ?? "",
      }}
    />
  );
}

export default function OAuthAuthorizePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-xs text-[var(--text-muted)]">
          正在加载授权页...
        </div>
      }
    >
      <AuthorizeContent />
    </Suspense>
  );
}
