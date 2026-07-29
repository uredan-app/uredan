"use client";

import { getAuthClient } from "@uredan/auth/client";
import { Button } from "@uredan/ui";
import { useState } from "react";

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path
        fill="#4285F4"
        d="M21.6 12.23c0-.72-.06-1.24-.2-1.78H12v3.4h5.52a4.8 4.8 0 0 1-2.05 3.08l-.02.11 2.98 2.31.2.02c1.85-1.71 2.97-4.23 2.97-7.14"
      />
      <path
        fill="#34A853"
        d="M12 22c2.68 0 4.93-.88 6.57-2.4l-3.13-2.43c-.84.58-1.97.98-3.44.98a5.97 5.97 0 0 1-5.65-4.13l-.1.01-3.1 2.4-.04.1A9.92 9.92 0 0 0 12 22"
      />
      <path
        fill="#FBBC05"
        d="M6.35 14.02A6.1 6.1 0 0 1 6.02 12c0-.7.12-1.38.32-2.02v-.12L3.2 7.42l-.1.05A10.02 10.02 0 0 0 2 12c0 1.63.4 3.17 1.1 4.53z"
      />
      <path
        fill="#EA4335"
        d="M12 5.85c1.86 0 3.12.8 3.84 1.47l2.8-2.73A9.43 9.43 0 0 0 12 2a9.92 9.92 0 0 0-8.89 5.47l3.23 2.51A5.98 5.98 0 0 1 12 5.85"
      />
    </svg>
  );
}

export function SignInClient({ returnTo, mock }: { returnTo: string; mock: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setPending(true);
    setError(null);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezone) {
        const secure = window.location.protocol === "https:" ? "; Secure" : "";
        document.cookie = `uredan_timezone=${encodeURIComponent(timezone)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
      }
      await getAuthClient().signInWithGoogle({
        callbackURL: returnTo,
        errorCallbackURL: "/sign-in?error=oauth"
      });
    } catch (signInError) {
      setError(signInError instanceof Error ? signInError.message : "Sign in failed.");
      setPending(false);
    }
  }

  return (
    <div className="mt-8">
      <Button
        type="button"
        size="lg"
        variant="outline"
        className="w-full bg-card shadow-sm"
        disabled={pending}
        onClick={() => void signIn()}
      >
        <GoogleMark />
        {pending ? "Opening Google…" : mock ? "Continue in demo mode" : "Continue with Google"}
      </Button>
      {error ? (
        <p className="mt-3 text-center text-sm text-error-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
