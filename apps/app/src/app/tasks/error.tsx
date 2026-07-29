"use client";

import { Button } from "@uredan/ui";

export default function TasksError({
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="grid min-h-dvh place-content-center bg-stone-50 p-6 text-center">
      <h1 className="text-xl font-semibold">Tasks could not be opened</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        Your tasks are still safe. Try loading the task library again.
      </p>
      <Button type="button" className="mx-auto mt-5" onClick={reset}>
        Try again
      </Button>
    </main>
  );
}
