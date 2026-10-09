const ignore = () => undefined;
export const useRouter = () => ({
  push: (href: string) =>
    window.dispatchEvent(new CustomEvent("synthetic-navigation", { detail: href })),
  replace: ignore,
  refresh: ignore,
  prefetch: ignore
});
