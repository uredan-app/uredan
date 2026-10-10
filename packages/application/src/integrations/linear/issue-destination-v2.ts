import { createHash } from "node:crypto";

import { z } from "zod";

import { boundedWorkSourceDisplayText } from "../../work-sources/provider-adapter";
import { linearTeamSelectionV1Schema, linearTeamV1Schema, linearUuidSchema } from "./contract-v1";

const instant = z.iso.datetime({ offset: true });
const knownDefaultType = z.enum([
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled"
]);
const workflow = z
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
function identity(state: z.output<typeof workflow>) {
  return [
    state.id,
    state.name,
    state.type,
    state.position,
    new Date(state.updatedAt).toISOString(),
    state.teamId
  ];
}
const metadata = z
  .object({
    workspace: z.object({ id: linearUuidSchema, name: boundedWorkSourceDisplayText(100) }).strict(),
    viewerId: linearUuidSchema,
    team: linearTeamV1Schema,
    teamUpdatedAt: instant,
    selectedTeam: linearTeamSelectionV1Schema,
    triageEnabled: z.boolean(),
    triageState: workflow.nullable(),
    defaultState: workflow.nullable(),
    states: z.array(workflow).min(1).max(100),
    lastConfirmedAt: instant
  })
  .strict()
  .superRefine((value, context) => {
    const relationMatches = (state: z.output<typeof workflow> | null) => {
      if (!state) return true;
      const catalogState = value.states.find(({ id }) => id === state.id);
      return (
        state.teamId === value.team.id &&
        !!catalogState &&
        JSON.stringify(identity(state)) === JSON.stringify(identity(catalogState))
      );
    };
    if (
      value.selectedTeam.teamId !== value.team.id ||
      (!value.selectedTeam.includeUnprojected && value.selectedTeam.projectIds?.length === 0) ||
      new Set(value.states.map(({ id }) => id)).size !== value.states.length ||
      value.states.some(({ teamId }) => teamId !== value.team.id) ||
      !value.defaultState ||
      !relationMatches(value.defaultState) ||
      !relationMatches(value.triageState) ||
      (value.defaultState && !knownDefaultType.safeParse(value.defaultState.type).success)
    )
      context.addIssue({ code: "custom", message: "The destination context is invalid." });
  });

/** Separate internal metadata version. Neither a resolved default nor its
 * digest proves provider conformance or authorizes an enabled review. */
export const linearIssueDestinationContextV2Schema = z
  .object({
    version: z.literal(2),
    workspace: metadata.shape.workspace,
    viewerId: linearUuidSchema,
    team: linearTeamV1Schema,
    teamUpdatedAt: instant,
    selectedTeam: linearTeamSelectionV1Schema,
    triageEnabled: z.boolean(),
    effectiveDefaultCandidate: z
      .object({
        id: linearUuidSchema,
        name: boundedWorkSourceDisplayText(128),
        type: knownDefaultType,
        basis: z.enum(["triage_configuration", "configured_team_default"])
      })
      .strict(),
    catalogDigest: z.string().regex(/^[a-f0-9]{64}$/),
    lastConfirmedAt: instant,
    liveVerified: z.literal(false),
    publicationAuthorized: z.literal(false)
  })
  .strict();
export type LinearIssueDestinationContextV2 = z.output<
  typeof linearIssueDestinationContextV2Schema
>;

/** Live fixtures contradict the documented first-Backlog rule when a different
 * team default is configured. Bind that exact relation; never infer from order. */
export function resolveLinearIssueDestinationContextV2(
  inputValue: z.input<typeof metadata>
): LinearIssueDestinationContextV2 {
  const input = metadata.parse(inputValue);
  const chosen = input.triageEnabled ? input.triageState : input.defaultState;
  if (
    !chosen ||
    !knownDefaultType.safeParse(chosen.type).success ||
    (input.triageEnabled && chosen.type !== "triage") ||
    (!input.triageEnabled && chosen.type === "triage")
  )
    throw new Error("The destination default is unresolved.");
  const selectedTeam = {
    ...input.selectedTeam,
    projectIds: input.selectedTeam.projectIds ? [...input.selectedTeam.projectIds].sort() : null
  };
  const catalogDigest = createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-linear-issue-destination-v2",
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
        input.defaultState ? identity(input.defaultState) : null,
        input.triageState ? identity(input.triageState) : null,
        [...input.states].sort((a, b) => a.id.localeCompare(b.id)).map(identity)
      ]),
      "utf8"
    )
    .digest("hex");
  return linearIssueDestinationContextV2Schema.parse({
    version: 2,
    workspace: input.workspace,
    viewerId: input.viewerId,
    team: input.team,
    teamUpdatedAt: new Date(input.teamUpdatedAt).toISOString(),
    selectedTeam,
    triageEnabled: input.triageEnabled,
    effectiveDefaultCandidate: {
      id: chosen.id,
      name: chosen.name,
      type: chosen.type,
      basis: input.triageEnabled ? "triage_configuration" : "configured_team_default"
    },
    catalogDigest,
    lastConfirmedAt: new Date(input.lastConfirmedAt).toISOString(),
    liveVerified: false,
    publicationAuthorized: false
  });
}
