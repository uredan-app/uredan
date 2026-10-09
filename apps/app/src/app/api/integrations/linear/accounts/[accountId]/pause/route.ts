import { createLinearResourceAdministrationRoute } from "@/lib/linear-resource-administration-route";

export const PUT = createLinearResourceAdministrationRoute(
  "pause.update",
  "/api/integrations/linear/accounts/[accountId]/pause"
);
