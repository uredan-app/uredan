"use client";

import {
  Button,
  Checkbox,
  InlineError,
  IntegrationResourceSelection,
  type IntegrationResourceChoice
} from "@uredan/ui";
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import {
  linearClientSelectedScopeSchema,
  linearSettingsClient,
  LinearSettingsRequestError,
  type LinearClientAccounts,
  type LinearClientCatalog,
  type LinearClientScope,
  type LinearClientSelectedScope
} from "@/lib/linear-integrations-client";

type Account = LinearClientAccounts["accounts"][number];
type Project = LinearClientCatalog["projects"][number];
type ProjectChoices = { projects: Project[]; hasMore: boolean };
type Props = {
  account: Account;
  readOnly: boolean;
  available: boolean;
  onSaved: () => void;
  onClose: () => void;
};
const message = (error: unknown) =>
  error instanceof LinearSettingsRequestError
    ? error.message
    : "Linear choices could not be loaded or saved. Your edits have been preserved.";

export function LinearResourceEditor({ account, readOnly, available, onSaved, onClose }: Props) {
  const [scope, setScope] = useState<LinearClientScope | null>(null);
  const [draft, setDraft] = useState<LinearClientSelectedScope>({ teams: [] });
  const [catalog, setCatalog] = useState<LinearClientCatalog | null>(null);
  const [projectChoices, setProjectChoices] = useState<Record<string, ProjectChoices>>({});
  const [teamSearch, setTeamSearch] = useState("");
  const [projectSearches, setProjectSearches] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleReview, setStaleReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const controlsId = useId();
  const editable =
    available &&
    !readOnly &&
    Boolean(scope?.available && !scope.readOnly && !scope.paused) &&
    account.state !== "paused" &&
    Boolean(scope && scope.scopeVersion < 2_147_483_647) &&
    !["revoked", "reauthorization_required"].includes(account.health);
  const disabled = !editable || loading || saving;
  const reviewChanged =
    staleReview || Boolean(scope && scope.scopeVersion !== account.scopeVersion);

  const load = useCallback(
    async (accountId = account.id, workspaceId = account.workspaceId) => {
      const revision = ++generation.current;
      setLoading(true);
      setError(null);
      try {
        const current = await linearSettingsClient.scope(accountId);
        if (current.workspaceId !== workspaceId) throw new LinearSettingsRequestError(409);
        if (!mounted.current || revision !== generation.current) return;
        setScope(current);
        setDraft(current.selectedScope);
        setCatalog(null);
        setProjectChoices({});
        setProjectSearches({});
        setTeamSearch("");
        setStaleReview(false);
        if (
          available &&
          current.available &&
          !current.paused &&
          !["revoked", "reauthorization_required"].includes(account.health)
        ) {
          const choices = await linearSettingsClient.catalog(accountId, {
            teamIds: current.selectedScope.teams.map(({ teamId }) => teamId)
          });
          if (!mounted.current || revision !== generation.current) return;
          if (
            choices.scopeVersion !== current.scopeVersion ||
            choices.grantRevision !== current.grantRevision
          )
            throw new LinearSettingsRequestError(409);
          setCatalog(choices);
          setProjectChoices(
            Object.fromEntries(
              current.selectedScope.teams.map(({ teamId }) => [
                teamId,
                {
                  projects: choices.projects.filter((project) => project.teamIds.includes(teamId)),
                  hasMore: choices.projectHasMore
                }
              ])
            )
          );
        }
        heading.current?.focus();
      } catch (caught) {
        if (mounted.current && revision === generation.current) {
          setError(message(caught));
          if (caught instanceof LinearSettingsRequestError && caught.status === 409)
            setStaleReview(true);
        }
      } finally {
        if (mounted.current && revision === generation.current) setLoading(false);
      }
    },
    [account.id, account.workspaceId, account.health, available]
  );

  const loadOnOpen = useEffectEvent(
    (accountId: string, workspaceId: string) => void load(accountId, workspaceId)
  );
  useEffect(() => {
    mounted.current = true;
    loadOnOpen(account.id, account.workspaceId);
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [account.id, account.workspaceId]);

  async function search(teamId?: string) {
    if (!scope || disabled) return;
    const revision = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const choices = await linearSettingsClient.catalog(account.id, {
        teamIds: teamId ? [teamId] : [],
        ...(teamId ? { projectSearch: projectSearches[teamId] } : { teamSearch })
      });
      if (!mounted.current || revision !== generation.current) return;
      if (
        choices.scopeVersion !== scope.scopeVersion ||
        choices.grantRevision !== scope.grantRevision
      )
        throw new LinearSettingsRequestError(409);
      if (teamId) {
        setCatalog((previous) =>
          previous
            ? {
                ...previous,
                selectedTeams: choices.selectedTeams,
                selectedProjects: choices.selectedProjects
              }
            : choices
        );
        setProjectChoices((previous) => ({
          ...previous,
          [teamId]: { projects: choices.projects, hasMore: choices.projectHasMore }
        }));
      } else
        setCatalog((previous) =>
          previous
            ? {
                ...previous,
                teams: choices.teams,
                teamHasMore: choices.teamHasMore,
                selectedTeams: choices.selectedTeams,
                selectedProjects: choices.selectedProjects
              }
            : choices
        );
    } catch (caught) {
      if (mounted.current && revision === generation.current) {
        setError(message(caught));
        if (caught instanceof LinearSettingsRequestError && caught.status === 409)
          setStaleReview(true);
      }
    } finally {
      if (mounted.current && revision === generation.current) setLoading(false);
    }
  }
  function updateTeam(teamId: string, change: Partial<LinearClientSelectedScope["teams"][number]>) {
    setDraft((previous) => ({
      teams: previous.teams.map((team) => (team.teamId === teamId ? { ...team, ...change } : team))
    }));
  }
  async function save() {
    if (!scope || disabled || reviewChanged) return;
    const parsed = linearClientSelectedScopeSchema.safeParse(draft);
    if (!parsed.success) {
      setError("Choose at most 500 teams and specific projects in total.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await linearSettingsClient.save(scope, parsed.data);
      if (!mounted.current) return;
      setScope(result);
      setDraft(result.selectedScope);
      onSaved();
    } catch (caught) {
      if (mounted.current) {
        setError(message(caught));
        if (caught instanceof LinearSettingsRequestError && caught.status === 409)
          setStaleReview(true);
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }
  const knownTeams = new Map(
    [...(catalog?.teams ?? []), ...(catalog?.selectedTeams ?? [])].map((team) => [team.id, team])
  );
  const selectedTeamIds = new Set(draft.teams.map(({ teamId }) => teamId));
  const missingTeams = new Set(
    (scope?.selectedScope.teams ?? [])
      .filter(({ teamId }) => catalog && !catalog.selectedTeams.some((team) => team.id === teamId))
      .map(({ teamId }) => teamId)
  );
  const teamChoices: IntegrationResourceChoice[] = [
    ...new Set([...selectedTeamIds, ...(catalog?.teams.map(({ id }) => id) ?? [])])
  ].map((id) => ({
    id,
    label: knownTeams.get(id)?.name ?? (catalog ? "Unavailable selected team" : "Selected team"),
    description: knownTeams.get(id)?.key,
    selected: selectedTeamIds.has(id),
    unavailable: Boolean(catalog && (!knownTeams.has(id) || missingTeams.has(id)))
  }));
  const dirty = scope && JSON.stringify(draft) !== JSON.stringify(scope.selectedScope);

  return (
    <div
      className="mt-4 min-w-0 space-y-5 rounded-lg border bg-background/60 p-4"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <h4
        ref={heading}
        tabIndex={-1}
        className="text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Choose Linear resources
      </h4>
      <p className="text-sm leading-6 text-muted-foreground">
        Linear gives read access for this account. These choices limit what Uredan fetches and
        keeps. Changing them leaves your tasks and Linear work intact.
      </p>
      {!editable && !loading ? (
        <p className="text-sm text-muted-foreground">
          {scope?.paused
            ? "Resume this account to change its resources."
            : readOnly || scope?.readOnly
              ? "Resources are readable while the planner is read-only."
              : "Reconnect or wait for integration availability to change resources."}
        </p>
      ) : null}
      {error ? (
        <div className="space-y-2">
          <InlineError>{error}</InlineError>
          <Button
            type="button"
            variant="outline"
            disabled={loading || saving}
            onClick={() => void load()}
          >
            {scope ? "Reload choices and discard edits" : "Retry loading choices"}
          </Button>
        </div>
      ) : null}
      {reviewChanged && !error ? (
        <div className="space-y-2">
          <InlineError>This account changed. Your edits have been preserved.</InlineError>
          <Button
            type="button"
            variant="outline"
            disabled={loading || saving}
            onClick={() => void load()}
          >
            Reload choices and discard edits
          </Button>
        </div>
      ) : null}
      {scope ? (
        <>
          <IntegrationResourceSelection
            label="Teams"
            choices={teamChoices}
            description="Selected teams contribute issues and projects. Leave every team unselected to show no work from this account."
            search={teamSearch}
            onSearchChange={setTeamSearch}
            onSearch={() => void search()}
            loading={loading}
            disabled={disabled}
            hasMore={catalog?.teamHasMore}
            onSelectionChange={(teamId, selected) =>
              setDraft((previous) => ({
                teams: selected
                  ? [...previous.teams, { teamId, projectIds: null, includeUnprojected: true }]
                  : previous.teams.filter((team) => team.teamId !== teamId)
              }))
            }
          />
          {draft.teams.map((team) => {
            const teamName =
              knownTeams.get(team.teamId)?.name ??
              (catalog ? "Unavailable selected team" : "Selected team");
            const choices = projectChoices[team.teamId];
            const knownProjects = new Map(
              [...(choices?.projects ?? []), ...(catalog?.selectedProjects ?? [])]
                .filter((project) => project.teamIds.includes(team.teamId))
                .map((project) => [project.id, project])
            );
            const selected = new Set(team.projectIds ?? []);
            const missing = new Set(
              scope.selectedScope.teams
                .find(({ teamId }) => teamId === team.teamId)
                ?.projectIds?.filter(
                  (id) =>
                    catalog &&
                    !catalog.selectedProjects.some(
                      (project) => project.id === id && project.teamIds.includes(team.teamId)
                    )
                ) ?? []
            );
            const projects: IntegrationResourceChoice[] = [
              ...new Set([...selected, ...(choices?.projects.map(({ id }) => id) ?? [])])
            ].map((id) => ({
              id,
              label:
                knownProjects.get(id)?.name ??
                (catalog ? "Unavailable selected project" : "Selected project"),
              selected: selected.has(id),
              unavailable: Boolean(catalog && (!knownProjects.has(id) || missing.has(id)))
            }));
            return (
              <section
                key={team.teamId}
                className="min-w-0 space-y-3 border-t pt-4"
                aria-label={`Resources for ${teamName}`}
              >
                <h5 className="break-words text-sm font-medium">{teamName}</h5>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <Checkbox
                    aria-labelledby={`${controlsId}-${team.teamId}-unprojected`}
                    checked={team.includeUnprojected}
                    disabled={disabled}
                    onCheckedChange={(includeUnprojected) =>
                      updateTeam(team.teamId, { includeUnprojected })
                    }
                  />
                  <span id={`${controlsId}-${team.teamId}-unprojected`}>
                    Include issues without a project
                  </span>
                </label>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <Checkbox
                    aria-labelledby={`${controlsId}-${team.teamId}-projects`}
                    checked={team.projectIds !== null}
                    disabled={disabled}
                    onCheckedChange={(restricted) => {
                      updateTeam(team.teamId, { projectIds: restricted ? [] : null });
                    }}
                  />
                  <span id={`${controlsId}-${team.teamId}-projects`}>Choose specific projects</span>
                </label>
                {team.projectIds !== null ? (
                  <IntegrationResourceSelection
                    label={`Projects for ${teamName}`}
                    choices={projects}
                    search={projectSearches[team.teamId] ?? ""}
                    onSearchChange={(value) =>
                      setProjectSearches((previous) => ({ ...previous, [team.teamId]: value }))
                    }
                    onSearch={() => void search(team.teamId)}
                    loading={loading}
                    disabled={disabled}
                    hasMore={choices?.hasMore}
                    emptyMessage="Search for projects in this team, then choose which to include."
                    onSelectionChange={(projectId, checked) =>
                      updateTeam(team.teamId, {
                        projectIds: checked
                          ? [...selected, projectId]
                          : [...selected].filter((id) => id !== projectId)
                      })
                    }
                  />
                ) : (
                  <p className="text-xs leading-5 text-muted-foreground">
                    All accessible projects in this team are included. Projects appear as individual
                    items in Available work. Adding one creates one planning task; its issues are
                    not imported.
                  </p>
                )}
              </section>
            );
          })}
          {!draft.teams.length ? (
            <p className="text-sm text-muted-foreground">
              No teams selected. Nothing from this account appears in Available work.
            </p>
          ) : null}
        </>
      ) : loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading resources…
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={disabled || !dirty || reviewChanged}
          onClick={() => void save()}
        >
          {saving ? "Saving…" : "Save resources"}
        </Button>
        <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
          {dirty ? "Cancel changes" : "Done"}
        </Button>
      </div>
    </div>
  );
}
