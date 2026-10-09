import { createLinearResourceAdministrationRoute } from "@/lib/linear-resource-administration-route";

export const GET = createLinearResourceAdministrationRoute(
  "catalog.read",
  "/api/integrations/linear/accounts/[accountId]/catalog"
);
