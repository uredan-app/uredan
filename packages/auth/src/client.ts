"use client";

export interface GoogleSignInOptions {
  callbackURL: string;
  errorCallbackURL?: string;
}

export interface AuthClient {
  signInWithGoogle(options: GoogleSignInOptions): Promise<void>;
  signOut(): Promise<void>;
  deleteUser(): Promise<void>;
}

async function authRequest(path: string, body: object): Promise<Response> {
  return fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

let authClient: AuthClient | undefined;

export function getAuthClient(): AuthClient {
  authClient ??= {
    async signInWithGoogle(options) {
      const response = await authRequest("sign-in/social", {
        provider: "google",
        callbackURL: options.callbackURL,
        errorCallbackURL: options.errorCallbackURL
      });
      const result = (await response.json()) as {
        url?: string;
        error?: { message?: string } | string;
      };

      if (!response.ok || !result.url) {
        const error = typeof result.error === "string" ? result.error : result.error?.message;
        throw new Error(error ?? "Google sign-in could not be started.");
      }

      window.location.assign(result.url);
    },

    async signOut() {
      const response = await authRequest("sign-out", {});
      if (!response.ok) throw new Error("Sign out failed.");
    },

    async deleteUser() {
      const response = await authRequest("delete-user", {});
      if (!response.ok) throw new Error("Account deletion failed.");
    }
  };

  return authClient;
}
