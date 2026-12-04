import { apiFetch, apiFetchRaw } from "@/client/api/http";

export interface OAuthDeviceInfo {
  userCode: string;
  clientName: string;
  status: string;
  requestedScopes: string[];
}

export interface DeviceTokenPollResult {
  ok: boolean;
  access_token?: string;
  error?: string;
  error_description?: string;
}

export const oauthApi = {
  verifyAuthorizeRequest(
    params: { clientId: string; redirectUri: string },
    options?: { signal?: AbortSignal }
  ) {
    const qs = new URLSearchParams({
      client_id: params.clientId,
      redirect_uri: params.redirectUri,
    });
    return apiFetch<{
      client: { clientId: string; clientName: string } | null;
      redirectUriValid: boolean;
      isExternalHttps?: boolean;
      reason: string | null;
    }>(`/api/oauth/authorize?${qs.toString()}`, {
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
  }) {
    return apiFetch<{ redirectUrl: string }>("/api/oauth/authorize", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  startDeviceFlow(clientName: string) {
    return apiFetch<{
      device_code: string;
      user_code: string;
      verification_uri_complete: string;
    }>("/api/oauth/device", {
      method: "POST",
      body: JSON.stringify({ client_name: clientName }),
    });
  },

  lookupDevice(userCode: string, options?: { signal?: AbortSignal }) {
    return apiFetch<{ device: OAuthDeviceInfo }>(
      `/api/oauth/device?code=${encodeURIComponent(userCode.trim().toUpperCase())}`,
      { signal: options?.signal, skipUnauthorizedHook: true }
    );
  },

  decideDevice(
    input:
      | {
          userCode: string;
          approve: true;
          scopes: ("read" | "write" | "admin")[];
          onlyAssignedToSelf: boolean;
          allowedProjectIds: string[] | null;
        }
      | {
          userCode: string;
          approve: false;
        }
  ) {
    return apiFetch<{ ok: boolean }>("/api/oauth/device", {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  async pollDeviceToken(deviceCode: string): Promise<DeviceTokenPollResult> {
    const res = await apiFetchRaw("/api/oauth/token", {
      method: "POST",
      skipUnauthorizedHook: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: deviceCode,
      }),
    });

    let parsed: { access_token?: string; error?: string; error_description?: string } = {};
    if (res.text) {
      try {
        parsed = JSON.parse(res.text) as typeof parsed;
      } catch {
        parsed = { error_description: res.text };
      }
    }
    return { ok: res.ok, ...parsed };
  },
};
