import { apiFetch } from "@/client/api/http";

export const oauthApi = {
  verifyAuthorizeRequest(
    params: { clientId: string; redirectUri: string },
    options?: { signal?: AbortSignal }
  ) {
    return apiFetch<{
      client: { clientId: string; clientName: string } | null;
      redirectUriValid: boolean;
      isExternalHttps?: boolean;
      reason: string | null;
    }>("/api/oauth/authorize/verify", {
      method: "POST",
      body: JSON.stringify({
        clientId: params.clientId,
        redirectUri: params.redirectUri,
      }),
      signal: options?.signal,
      skipUnauthorizedHook: true,
    });
  },

  approveAuthorize(input: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    state: string | null;
    scopes: ("read" | "write" | "admin")[];
    onlyAssignedToSelf: boolean;
    allowedProjectIds: string[] | null;
    customName?: string | null;
  }) {
    return apiFetch<{ redirectUrl: string }>("/api/oauth/authorize", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};
