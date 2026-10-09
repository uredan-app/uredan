import { createLinearResourceAdministrationRoute } from "@/lib/linear-resource-administration-route";

const route = "/api/integrations/linear/accounts/[accountId]/scope";
export const GET = createLinearResourceAdministrationRoute("scope.read", route);
export const PUT = createLinearResourceAdministrationRoute("scope.update", route);
