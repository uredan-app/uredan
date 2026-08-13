import type { CalendarIntegrationCoreRepository } from "./core";

export function calendarOAuthRepository(core: CalendarIntegrationCoreRepository) {
  return {
    createOAuthTransaction: core.createOAuthTransaction,
    consumeOAuthTransaction: core.consumeOAuthTransaction,
    completeOAuthTransaction: core.completeOAuthTransaction,
    getOAuthTransactionResult: core.getOAuthTransactionResult
  };
}

export type CalendarOAuthRepository = ReturnType<typeof calendarOAuthRepository>;
