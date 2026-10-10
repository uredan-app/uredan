import { createHash } from "node:crypto";

import { z } from "zod";

import { boundedWorkSourceDisplayText } from "../../work-sources/provider-adapter";
import { linearTeamSelectionV1Schema, linearTeamV1Schema, linearUuidSchema } from "./contract-v1";

const instant = z.iso.datetime({ offset: true });
const workflowState = z
  .object({
    id: linearUuidSchema,
    name: boundedWorkSourceDisplayText(128),
    type: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/),
    position: z.number().finite(),
    updatedAt: instant,
    teamId: linearUuidSchema
  })
  .strict();
function stateIdentity(state: z.output<typeof workflowState>) {
  return [
    state.id,
    state.name,
    state.type,
    state.position,
    new Date(state.updatedAt).toISOString(),
    state.teamId
  ];
}
const destinationMetadata = z
  .object({
    workspace: z.object({ id: linearUuidSchema, name: boundedWorkSourceDisplayText(100) }).strict(),
    viewerId: linearUuidSchema,
    team: linearTeamV1Schema,
    teamUpdatedAt: instant,
    selectedTeam: linearTeamSelectionV1Schema,
    triageEnabled: z.boolean(),
    triageState: workflowState.nullable(),
    states: z.array(workflowState).min(1).max(100),
    lastConfirmedAt: instant
  })
  .strict()
  .superRefine((value, context) => {
    const repeatedTriage = value.states.find(({ id }) => id === value.triageState?.id);
    if (
      value.selectedTeam.teamId !== value.team.id ||
      (!value.selectedTeam.includeUnprojected && value.selectedTeam.projectIds?.length === 0) ||
      new Set(value.states.map(({ id }) => id)).size !== value.states.length ||
      value.states.some(({ teamId }) => teamId !== value.team.id) ||
      (value.triageState && value.triageState.teamId !== value.team.id) ||
      (value.triageState &&
        repeatedTriage &&
        JSON.stringify(stateIdentity(value.triageState)) !==
          JSON.stringify(stateIdentity(repeatedTriage)))
    )
      context.addIssue({ code: "custom", message: "The destination context is invalid." });
  });

/** Internal preparation context, not publication authority or live conformance.
 * No workflow-field selection or issue mutation is authorized by this value. */
export const linearIssueDestinationContextV1Schema = z
  .object({
    workspace: destinationMetadata.shape.workspace,
    viewerId: linearUuidSchema,
    team: linearTeamV1Schema,
    teamUpdatedAt: instant,
    selectedTeam: linearTeamSelectionV1Schema,
    apiDefaultCandidate: z
      .object({
        id: linearUuidSchema,
        name: boundedWorkSourceDisplayText(128),
        type: z.enum(["backlog", "triage"]),
        basis: z.literal("documented_api_default")
      })
      .strict(),
    catalogDigest: z.string().regex(/^[a-f0-9]{64}$/),
    lastConfirmedAt: instant,
    liveVerified: z.literal(false),
    publicationAuthorized: z.literal(false)
  })
  .strict();
export type LinearIssueDestinationContextV1 = z.output<
  typeof linearIssueDestinationContextV1Schema
>;

/** Linear documents Triage, or the first Backlog state, when stateId is omitted.
 * The UI default/template is a separate setting. LIN-08 must verify actual
 * behavior under the targeted grant before this candidate enters a live review. */
export function resolveLinearIssueDestinationContextV1(
  inputValue: z.input<typeof destinationMetadata>
): LinearIssueDestinationContextV1 {
  const input = destinationMetadata.parse(inputValue);
  const backlogs = input.states
    .filter(({ type }) => type === "backlog")
    .sort((a, b) => a.position - b.position);
  const chosen = input.triageEnabled ? input.triageState : backlogs[0];
  if (
    !chosen ||
    chosen.type !== (input.triageEnabled ? "triage" : "backlog") ||
    (!input.triageEnabled && backlogs[1]?.position === chosen.position)
  )
    throw new Error("The destination default is unresolved.");
  const selectedTeam = {
    ...input.selectedTeam,
    projectIds: input.selectedTeam.projectIds ? [...input.selectedTeam.projectIds].sort() : null
  };
  const catalogDigest = createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-linear-issue-destination-v1",
        input.workspace.id,
        input.workspace.name,
        input.viewerId,
        input.team.id,
        input.team.key,
        input.team.name,
        new Date(input.teamUpdatedAt).toISOString(),
        selectedTeam.projectIds,
        selectedTeam.includeUnprojected,
        input.triageEnabled,
        input.triageState ? stateIdentity(input.triageState) : null,
        [...input.states].sort((a, b) => a.id.localeCompare(b.id)).map(stateIdentity)
      ]),
      "utf8"
    )
    .digest("hex");
  return linearIssueDestinationContextV1Schema.parse({
    workspace: input.workspace,
    viewerId: input.viewerId,
    team: input.team,
    teamUpdatedAt: new Date(input.teamUpdatedAt).toISOString(),
    selectedTeam,
    apiDefaultCandidate: {
      id: chosen.id,
      name: chosen.name,
      type: chosen.type,
      basis: "documented_api_default"
    },
    catalogDigest,
    lastConfirmedAt: new Date(input.lastConfirmedAt).toISOString(),
    liveVerified: false,
    publicationAuthorized: false
  });
}
