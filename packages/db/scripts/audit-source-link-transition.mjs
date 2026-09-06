import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

import pg from "pg";

import { readUnpooledDatabaseUrl } from "./migrations.mjs";

const expectedShape = Object.freeze({
  linkTableCount: 1,
  linkRequiredCoreColumnCount: 8,
  linkRequiredSnapshotColumnCount: 9,
  linkItemIdWithoutDefaultCount: 1,
  linkNullableCompatibilityColumnCount: 8,
  linkPrimaryKeyConstraintCount: 1,
  linkOwnerIdUniqueConstraintCount: 1,
  legacyLinkUniqueConstraintCount: 2,
  linkOwnerCascadeForeignKeyCount: 1,
  linkTaskCascadeForeignKeyCount: 1,
  linkOwnerItemRestrictForeignKeyCount: 1,
  linkValidatedCheckConstraintCount: 3,
  externalItemTableCount: 1,
  externalItemRequiredCoreColumnCount: 6,
  externalItemNullableCanonicalColumnCount: 3,
  externalItemOwnerIdUniqueConstraintCount: 1,
  externalItemLegacyIdentityUniqueConstraintCount: 1,
  externalItemValidatedIdentityCheckConstraintCount: 3,
  externalItemNullableRepairAttemptColumnCount: 1,
  linkNullableSourceIdentityDigestColumnCount: 1,
  sourceIdentityDigestColumnCount: 1
});

export const sourceLinkTransitionAuditCountKeys = Object.freeze([
  "nullableItemReferenceRows",
  "missingCanonicalActiveRows",
  "invalidSourceLinkIdentityRows",
  "invalidDirectionPolicyVersionRows",
  "invalidLinkVersionRows",
  "invalidLinkChronologyRows",
  "invalidStateRows",
  "incompleteSourceLinkIdentityRows",
  "detachedRows",
  "activeTaskCollisionGroups",
  "activeItemCollisionGroups",
  "activeExactIdentityCollisionGroups",
  "canonicalLinkItemMismatchRows",
  "orphanedItemReferenceRows",
  "missingCanonicalExternalItemRows",
  "invalidCanonicalExternalItemIdentityRows",
  "canonicalExternalItemLegacyMismatchRows",
  "duplicateCanonicalExternalItemGroups",
  "missingSourceIdentityDigestRows",
  "invalidSourceIdentityDigestRows",
  "mismatchedSourceIdentityDigestRows",
  "activeSourceIdentityDigestCollisionGroups",
  "sourceIdentityDigestRawIdentityCollisionGroups"
]);

const sourceLinkTransitionShapeCountKeys = Object.freeze(Object.keys(expectedShape));

const startingShapeSql = `
/* source_link_transition_shape */
with table_rows as materialized (
  select
    table_record.oid as table_oid,
    table_record.relname as table_name,
    table_record.relkind as table_kind
  from pg_catalog.pg_class table_record
  join pg_catalog.pg_namespace table_namespace
    on table_namespace.oid = table_record.relnamespace
  where table_namespace.nspname = 'public'
    and table_record.relname in ('task_external_work_links', 'external_work_items')
), column_rows as materialized (
  select
    table_record.table_name,
    column_record.attname as column_name,
    column_record.atttypid as column_type,
    column_record.attnotnull as is_not_null,
    column_default.oid is not null as has_default
  from table_rows table_record
  join pg_catalog.pg_attribute column_record
    on column_record.attrelid = table_record.table_oid
  left join pg_catalog.pg_attrdef column_default
    on column_default.adrelid = column_record.attrelid
   and column_default.adnum = column_record.attnum
  where column_record.attnum > 0
    and not column_record.attisdropped
), constraint_rows as materialized (
  select
    source_table.relname as source_table_name,
    target_table.relname as target_table_name,
    constraint_record.conname as constraint_name,
    constraint_record.contype as constraint_type,
    constraint_record.confdeltype as delete_action,
    constraint_record.confupdtype as update_action,
    constraint_record.confmatchtype as match_type,
    constraint_record.convalidated as is_validated,
    constraint_record.condeferrable as is_deferrable,
    constraint_record.condeferred as is_deferred,
    pg_catalog.pg_get_constraintdef(constraint_record.oid, true) as constraint_definition,
    array(
      select source_column.attname::text
      from unnest(constraint_record.conkey) with ordinality
           as source_key(attnum, position)
      join pg_catalog.pg_attribute source_column
        on source_column.attrelid = constraint_record.conrelid
       and source_column.attnum = source_key.attnum
      order by source_key.position
    ) as source_columns,
    array(
      select target_column.attname::text
      from unnest(constraint_record.confkey) with ordinality
           as target_key(attnum, position)
      join pg_catalog.pg_attribute target_column
        on target_column.attrelid = constraint_record.confrelid
       and target_column.attnum = target_key.attnum
      order by target_key.position
    ) as target_columns
  from pg_catalog.pg_constraint constraint_record
  join pg_catalog.pg_class source_table
    on source_table.oid = constraint_record.conrelid
  join pg_catalog.pg_namespace source_namespace
    on source_namespace.oid = source_table.relnamespace
  left join pg_catalog.pg_class target_table
    on target_table.oid = constraint_record.confrelid
  left join pg_catalog.pg_namespace target_namespace
    on target_namespace.oid = target_table.relnamespace
  where source_namespace.nspname = 'public'
    and source_table.relname in ('task_external_work_links', 'external_work_items')
    and (target_namespace.nspname is null or target_namespace.nspname = 'public')
)
select
  (
    select count(*)::integer
    from table_rows
    where table_name = 'task_external_work_links'
      and table_kind = 'r'
  ) as "linkTableCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'task_external_work_links'
      and is_not_null
      and (
        (column_name in ('id', 'owner_id', 'task_id', 'item_id')
          and column_type = 'uuid'::pg_catalog.regtype)
        or (column_name = 'provider' and column_type = 'text'::pg_catalog.regtype)
        or (column_name = 'version' and column_type = 'integer'::pg_catalog.regtype)
        or (
          column_name in ('created_at', 'updated_at')
          and column_type = 'timestamp with time zone'::pg_catalog.regtype
        )
      )
  ) as "linkRequiredCoreColumnCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'task_external_work_links'
      and is_not_null
      and (
        (
          column_name in (
            'repository_owner',
            'repository_name',
            'item_kind',
            'lifecycle_state',
            'relationship',
            'title',
            'external_url'
          )
          and column_type = 'text'::pg_catalog.regtype
        )
        or (column_name = 'item_number' and column_type = 'integer'::pg_catalog.regtype)
        or (column_name = 'stale' and column_type = 'boolean'::pg_catalog.regtype)
      )
  ) as "linkRequiredSnapshotColumnCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'task_external_work_links'
      and column_name = 'item_id'
      and column_type = 'uuid'::pg_catalog.regtype
      and is_not_null
      and not has_default
  ) as "linkItemIdWithoutDefaultCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'task_external_work_links'
      and not is_not_null
      and not has_default
       and (
         (
           column_name in (
             'provider_instance',
             'resource_type',
             'provider_resource_id',
             'state',
             'relationship_mode',
             'direction_policy_version',
             'detached_reason'
           )
           and column_type = 'text'::pg_catalog.regtype
         )
         or (
           column_name = 'detached_at'
           and column_type = 'timestamp with time zone'::pg_catalog.regtype
         )
       )
  ) as "linkNullableCompatibilityColumnCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'task_external_work_links'
      and constraint_name = 'task_external_work_links_pkey'
      and constraint_type = 'p'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and source_columns = array['id']::text[]
  ) as "linkPrimaryKeyConstraintCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'task_external_work_links'
      and constraint_name = 'task_external_work_links_owner_id_unique'
      and constraint_type = 'u'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and source_columns = array['owner_id', 'id']::text[]
  ) as "linkOwnerIdUniqueConstraintCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'task_external_work_links'
      and constraint_type = 'u'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and (
        (constraint_name = 'task_external_work_links_owner_task_unique'
          and source_columns = array['owner_id', 'task_id']::text[])
        or (constraint_name = 'task_external_work_links_owner_item_unique'
          and source_columns = array['owner_id', 'item_id']::text[])
      )
  ) as "legacyLinkUniqueConstraintCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'task_external_work_links'
      and target_table_name = 'profiles'
      and constraint_name = 'task_external_work_links_owner_id_profiles_user_id_fk'
      and constraint_type = 'f'
      and delete_action = 'c'
      and update_action = 'a'
      and match_type = 's'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and source_columns = array['owner_id']::text[]
      and target_columns = array['user_id']::text[]
  ) as "linkOwnerCascadeForeignKeyCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'task_external_work_links'
      and target_table_name = 'tasks'
      and constraint_name = 'task_external_work_links_task_id_tasks_id_fk'
      and constraint_type = 'f'
      and delete_action = 'c'
      and update_action = 'a'
      and match_type = 's'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and source_columns = array['task_id']::text[]
      and target_columns = array['id']::text[]
  ) as "linkTaskCascadeForeignKeyCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'task_external_work_links'
      and target_table_name = 'external_work_items'
      and constraint_name = 'task_external_work_links_owner_item_fk'
      and constraint_type = 'f'
      and delete_action = 'r'
      and update_action = 'a'
      and match_type = 's'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and source_columns = array['owner_id', 'item_id']::text[]
      and target_columns = array['owner_id', 'id']::text[]
  ) as "linkOwnerItemRestrictForeignKeyCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'task_external_work_links'
      and constraint_type = 'c'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and (
        (
          constraint_name = 'task_external_work_links_provider_valid'
          and constraint_definition = 'CHECK (provider = ''github''::text)'
        )
        or (
          constraint_name = 'task_external_work_links_version_valid'
          and constraint_definition = 'CHECK (version >= 1)'
        )
        or (
          constraint_name = 'task_external_work_links_snapshot_valid'
          and constraint_definition = 'CHECK (char_length(btrim(repository_owner)) >= 1 AND char_length(btrim(repository_owner)) <= 100 AND char_length(btrim(repository_name)) >= 1 AND char_length(btrim(repository_name)) <= 100 AND item_number >= 1 AND item_number <= 2147483647 AND (item_kind = ANY (ARRAY[''issue''::text, ''pull_request''::text, ''discussion''::text])) AND (lifecycle_state = ANY (ARRAY[''open''::text, ''draft''::text, ''closed''::text, ''merged''::text])) AND (relationship = ANY (ARRAY[''none''::text, ''assigned''::text, ''review_requested''::text, ''author''::text])) AND char_length(btrim(title)) >= 1 AND char_length(btrim(title)) <= 500 AND char_length(external_url) >= 1 AND char_length(external_url) <= 2048)'
        )
      )
  ) as "linkValidatedCheckConstraintCount",
  (
    select count(*)::integer
    from table_rows
    where table_name = 'external_work_items'
      and table_kind = 'r'
  ) as "externalItemTableCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'external_work_items'
      and is_not_null
      and (
        (column_name in ('id', 'owner_id') and column_type = 'uuid'::pg_catalog.regtype)
        or (
          column_name in ('provider', 'repository_node_id', 'item_node_id', 'item_kind')
          and column_type = 'text'::pg_catalog.regtype
        )
      )
  ) as "externalItemRequiredCoreColumnCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'external_work_items'
      and column_name in ('provider_instance', 'resource_type', 'provider_resource_id')
      and column_type = 'text'::pg_catalog.regtype
      and not is_not_null
      and not has_default
  ) as "externalItemNullableCanonicalColumnCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'external_work_items'
      and constraint_name = 'external_work_items_owner_id_unique'
      and constraint_type = 'u'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and source_columns = array['owner_id', 'id']::text[]
  ) as "externalItemOwnerIdUniqueConstraintCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'external_work_items'
      and constraint_name = 'external_work_items_identity_unique'
      and constraint_type = 'u'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and source_columns = array[
        'owner_id',
        'provider',
        'repository_node_id',
        'item_node_id'
      ]::text[]
  ) as "externalItemLegacyIdentityUniqueConstraintCount",
  (
    select count(*)::integer
    from constraint_rows
    where source_table_name = 'external_work_items'
      and constraint_type = 'c'
      and is_validated
      and not is_deferrable
      and not is_deferred
      and (
        (
          constraint_name = 'external_work_items_provider_valid'
          and constraint_definition = 'CHECK (provider = ''github''::text)'
        )
        or (
          constraint_name = 'external_work_items_identity_valid'
          and constraint_definition = 'CHECK (char_length(repository_node_id) >= 1 AND char_length(repository_node_id) <= 256 AND char_length(item_node_id) >= 1 AND char_length(item_node_id) <= 256)'
        )
        or (
          constraint_name = 'external_work_items_kind_valid'
          and constraint_definition = 'CHECK (item_kind = ANY (ARRAY[''issue''::text, ''pull_request''::text, ''discussion''::text]))'
        )
      )
  ) as "externalItemValidatedIdentityCheckConstraintCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'external_work_items'
      and column_name = 'identity_repair_attempted_at'
      and column_type = 'timestamp with time zone'::pg_catalog.regtype
      and not is_not_null
      and not has_default
  ) as "externalItemNullableRepairAttemptColumnCount",
  (
    select count(*)::integer
    from column_rows
    where table_name = 'task_external_work_links'
      and column_name = 'source_identity_digest'
      and column_type = 'text'::pg_catalog.regtype
      and not is_not_null
      and not has_default
  ) as "linkNullableSourceIdentityDigestColumnCount",
  (
    select count(*)::integer
    from column_rows
    where column_name = 'source_identity_digest'
  ) as "sourceIdentityDigestColumnCount"
`;

const blockerCountsSql = `
/* source_link_transition_blockers */
with link_rows as materialized (
  select
    owner_id,
    task_id,
    item_id,
    provider,
    provider_instance,
    resource_type,
    provider_resource_id,
    source_identity_digest,
    state,
    relationship_mode,
    direction_policy_version,
    detached_at,
    detached_reason,
    version,
    item_kind,
    created_at,
    updated_at
  from public.task_external_work_links
), item_rows as materialized (
  select
    id,
    owner_id,
    provider,
    provider_instance,
    resource_type,
    provider_resource_id,
    item_kind,
    item_node_id
  from public.external_work_items
), identity_rules as materialized (
  select
    chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) ||
    chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) ||
    chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) ||
    chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)
      as trim_characters
), link_identity_validation as materialized (
  select
    provider ~ '^[a-z][a-z0-9_]{0,63}$' as provider_valid,
    provider_instance is not null
      and provider_instance_characters.utf16_length between 1 and 512
      and provider_instance = btrim(provider_instance, identity_rules.trim_characters)
      and not provider_instance_characters.has_disallowed_control
        as provider_instance_valid,
    resource_type ~ '^[a-z][a-z0-9_]{0,63}$' as resource_type_valid,
    provider_resource_id is not null
      and provider_resource_id_characters.utf16_length between 1 and 512
      and provider_resource_id = btrim(provider_resource_id, identity_rules.trim_characters)
      and not provider_resource_id_characters.has_disallowed_control
        as provider_resource_id_valid,
    provider_instance is not null
      and resource_type is not null
      and provider_resource_id is not null as identity_present
  from link_rows
  cross join identity_rules
  cross join lateral (
    select
      coalesce(
        sum(case when character_record.code_point > 65535 then 2 else 1 end),
        0
      )::integer as utf16_length,
      coalesce(
        bool_or(character_record.code_point < 32 or character_record.code_point = 127),
        false
      ) as has_disallowed_control
    from generate_series(1, char_length(provider_instance)) character_position(position)
    cross join lateral (
      select ascii(substr(provider_instance, character_position.position, 1)) as code_point
    ) character_record
  ) provider_instance_characters
  cross join lateral (
    select
      coalesce(
        sum(case when character_record.code_point > 65535 then 2 else 1 end),
        0
      )::integer as utf16_length,
      coalesce(
        bool_or(character_record.code_point < 32 or character_record.code_point = 127),
        false
      ) as has_disallowed_control
    from generate_series(1, char_length(provider_resource_id)) character_position(position)
    cross join lateral (
      select ascii(substr(provider_resource_id, character_position.position, 1)) as code_point
    ) character_record
  ) provider_resource_id_characters
), item_identity_validation as materialized (
  select
    provider ~ '^[a-z][a-z0-9_]{0,63}$' as provider_valid,
    provider_instance is not null
      and provider_instance_characters.utf16_length between 1 and 512
      and provider_instance = btrim(provider_instance, identity_rules.trim_characters)
      and not provider_instance_characters.has_disallowed_control
        as provider_instance_valid,
    resource_type ~ '^[a-z][a-z0-9_]{0,63}$' as resource_type_valid,
    provider_resource_id is not null
      and provider_resource_id_characters.utf16_length between 1 and 512
      and provider_resource_id = btrim(provider_resource_id, identity_rules.trim_characters)
      and not provider_resource_id_characters.has_disallowed_control
        as provider_resource_id_valid,
    provider_instance is not null
      and resource_type is not null
      and provider_resource_id is not null as identity_present
  from item_rows
  cross join identity_rules
  cross join lateral (
    select
      coalesce(
        sum(case when character_record.code_point > 65535 then 2 else 1 end),
        0
      )::integer as utf16_length,
      coalesce(
        bool_or(character_record.code_point < 32 or character_record.code_point = 127),
        false
      ) as has_disallowed_control
    from generate_series(1, char_length(provider_instance)) character_position(position)
    cross join lateral (
      select ascii(substr(provider_instance, character_position.position, 1)) as code_point
    ) character_record
  ) provider_instance_characters
  cross join lateral (
    select
      coalesce(
        sum(case when character_record.code_point > 65535 then 2 else 1 end),
        0
      )::integer as utf16_length,
      coalesce(
        bool_or(character_record.code_point < 32 or character_record.code_point = 127),
        false
      ) as has_disallowed_control
    from generate_series(1, char_length(provider_resource_id)) character_position(position)
    cross join lateral (
      select ascii(substr(provider_resource_id, character_position.position, 1)) as code_point
    ) character_record
  ) provider_resource_id_characters
), link_digest_projection as materialized (
  select
    owner_id,
    provider,
    provider_instance,
    resource_type,
    provider_resource_id,
    source_identity_digest,
    state,
    item_id,
    item_kind,
    relationship_mode,
    direction_policy_version,
    detached_at,
    detached_reason,
    created_at,
    updated_at,
    case
      when provider is not null
        and provider_instance is not null
        and resource_type is not null
        and provider_resource_id is not null
      then pg_catalog.encode(
        pg_catalog.sha256(
          pg_catalog.convert_to(
            '[' ||
            pg_catalog.to_json('uredan-source-identity-v1'::text)::text || ',' ||
            pg_catalog.to_json(owner_id::text)::text || ',' ||
            pg_catalog.to_json(provider)::text || ',' ||
            pg_catalog.to_json(provider_instance)::text || ',' ||
            pg_catalog.to_json(resource_type)::text || ',' ||
            pg_catalog.to_json(provider_resource_id)::text ||
            ']',
            'UTF8'
          )
        ),
        'hex'
      )
      else null
    end as expected_source_identity_digest
  from link_rows
)
select
  (
    select count(*)::integer
      from link_rows
     where item_id is null
  ) as "nullableItemReferenceRows",
  (
    select count(*)::integer
      from link_rows
     where coalesce(state, 'active') = 'active'
       and (
         state is null
         or provider_instance is null
         or resource_type is null
         or provider_resource_id is null
         or relationship_mode is null
         or direction_policy_version is null
       )
  ) as "missingCanonicalActiveRows",
  (
    select count(*)::integer
    from link_identity_validation
    where identity_present
      and (
        provider_valid is not true
        or provider_instance_valid is not true
        or resource_type_valid is not true
        or provider_resource_id_valid is not true
      )
  ) as "invalidSourceLinkIdentityRows",
  (
    select count(*)::integer
    from link_rows
    where direction_policy_version is null
      or direction_policy_version !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
  ) as "invalidDirectionPolicyVersionRows",
  (
    select count(*)::integer
    from link_rows
    where version is null
      or version not between 1 and 2147483647
  ) as "invalidLinkVersionRows",
  (
    select count(*)::integer
    from link_rows
    where updated_at < created_at
       or (detached_at is not null and (detached_at < created_at or detached_at > updated_at))
  ) as "invalidLinkChronologyRows",
  (
    select count(*)::integer
     from link_rows
     where (
       updated_at >= created_at
       and (
         (
           state is null
           and relationship_mode is null
           and direction_policy_version is null
           and detached_at is null
           and detached_reason is null
         ) or (
           state is not null
           and state = 'active'
           and relationship_mode is not null
           and relationship_mode in ('created_from', 'attached')
           and direction_policy_version is not null
           and direction_policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
           and detached_at is null
           and detached_reason is null
         ) or (
           state is not null
           and state = 'detached'
           and relationship_mode is not null
           and relationship_mode in ('created_from', 'attached')
           and direction_policy_version is not null
           and direction_policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
           and detached_at is not null
           and detached_reason is not null
           and detached_reason in ('owner_unlinked', 'relinked')
           and detached_at >= created_at
           and detached_at <= updated_at
         )
       )
     ) is not true
  ) as "invalidStateRows",
  (
    select count(*)::integer
    from link_digest_projection
    where (
      (
        item_id is not null
        and state is null
        and provider_instance is null
        and resource_type is null
        and provider_resource_id is null
        and source_identity_digest is null
      ) or (
        item_id is not null
        and state is not null
        and state = 'active'
        and provider_instance is not null
        and provider_instance = 'github.com'
        and resource_type is not null
        and resource_type ~ '^[a-z][a-z0-9_]{0,63}$'
        and resource_type = item_kind
        and provider_resource_id is not null
        and source_identity_digest is not null
        and source_identity_digest ~ '^[a-f0-9]{64}$'
        and source_identity_digest = expected_source_identity_digest
      ) or (
        item_id is null
        and state is not null
        and state = 'detached'
        and provider_instance is not null
        and provider_instance = 'github.com'
        and resource_type is not null
        and resource_type ~ '^[a-z][a-z0-9_]{0,63}$'
        and resource_type = item_kind
        and provider_resource_id is not null
        and source_identity_digest is not null
        and source_identity_digest ~ '^[a-f0-9]{64}$'
        and source_identity_digest = expected_source_identity_digest
        and relationship_mode is not null
        and direction_policy_version is not null
      )
    ) is not true
  ) as "incompleteSourceLinkIdentityRows",
  (
    select count(*)::integer
      from link_rows
     where state = 'detached'
  ) as "detachedRows",
  (
    select count(*)::integer
      from (
        select 1
          from link_rows
         where coalesce(state, 'active') = 'active'
         group by owner_id, task_id
        having count(*) > 1
      ) collision_groups
  ) as "activeTaskCollisionGroups",
  (
    select count(*)::integer
      from (
        select 1
          from link_rows
         where coalesce(state, 'active') = 'active'
           and item_id is not null
         group by owner_id, item_id
        having count(*) > 1
      ) collision_groups
  ) as "activeItemCollisionGroups",
  (
    select count(*)::integer
      from (
        select 1
          from link_rows
         where coalesce(state, 'active') = 'active'
           and provider_instance is not null
           and resource_type is not null
           and provider_resource_id is not null
         group by owner_id, provider, provider_instance, resource_type, provider_resource_id
        having count(*) > 1
      ) collision_groups
  ) as "activeExactIdentityCollisionGroups",
  (
    select count(*)::integer
      from link_rows link_record
      join item_rows item_record
        on item_record.owner_id = link_record.owner_id
       and item_record.id = link_record.item_id
     where link_record.provider is distinct from item_record.provider
        or link_record.provider_instance is distinct from
           coalesce(item_record.provider_instance, 'github.com')
        or link_record.resource_type is distinct from
           coalesce(item_record.resource_type, item_record.item_kind)
        or link_record.provider_resource_id is distinct from
           coalesce(item_record.provider_resource_id, item_record.item_node_id)
  ) as "canonicalLinkItemMismatchRows",
  (
    select count(*)::integer
      from link_rows link_record
      left join item_rows item_record
        on item_record.owner_id = link_record.owner_id
       and item_record.id = link_record.item_id
     where link_record.item_id is not null
       and item_record.id is null
  ) as "orphanedItemReferenceRows",
  (
    select count(*)::integer
    from item_rows
    where provider_instance is null
      or resource_type is null
      or provider_resource_id is null
  ) as "missingCanonicalExternalItemRows",
  (
    select count(*)::integer
    from item_identity_validation
    where identity_present
      and (
        provider_valid is not true
        or provider_instance_valid is not true
        or resource_type_valid is not true
        or provider_resource_id_valid is not true
      )
  ) as "invalidCanonicalExternalItemIdentityRows",
  (
    select count(*)::integer
    from item_rows
    where provider_instance is not null
      and resource_type is not null
      and provider_resource_id is not null
      and (
        provider_instance <> 'github.com'
        or resource_type <> item_kind
        or provider_resource_id <> item_node_id
      )
  ) as "canonicalExternalItemLegacyMismatchRows",
  (
    select count(*)::integer
      from (
        select 1
          from item_rows
         group by
           owner_id,
           provider,
           coalesce(provider_instance, 'github.com'),
           coalesce(resource_type, item_kind),
           coalesce(provider_resource_id, item_node_id)
        having count(*) > 1
      ) duplicate_groups
  ) as "duplicateCanonicalExternalItemGroups",
  (
    select count(*)::integer
    from link_digest_projection
    where source_identity_digest is null
  ) as "missingSourceIdentityDigestRows",
  (
    select count(*)::integer
    from link_digest_projection
    where source_identity_digest is not null
      and source_identity_digest !~ '^[a-f0-9]{64}$'
  ) as "invalidSourceIdentityDigestRows",
  (
    select count(*)::integer
    from link_digest_projection
    where source_identity_digest ~ '^[a-f0-9]{64}$'
      and expected_source_identity_digest is not null
      and source_identity_digest is distinct from expected_source_identity_digest
  ) as "mismatchedSourceIdentityDigestRows",
  (
    select count(*)::integer
    from (
      select 1
      from link_digest_projection
      where coalesce(state, 'active') = 'active'
        and source_identity_digest ~ '^[a-f0-9]{64}$'
      group by owner_id, source_identity_digest
      having count(*) > 1
    ) collision_groups
  ) as "activeSourceIdentityDigestCollisionGroups",
  (
    select count(*)::integer
    from (
      select 1
      from link_digest_projection
      where source_identity_digest ~ '^[a-f0-9]{64}$'
        and provider is not null
        and provider_instance is not null
        and resource_type is not null
        and provider_resource_id is not null
      group by owner_id, source_identity_digest
      having count(distinct (provider, provider_instance, resource_type, provider_resource_id)) > 1
    ) collision_groups
  ) as "sourceIdentityDigestRawIdentityCollisionGroups"
`;

export class SourceLinkTransitionAuditError extends Error {
  code = "source_link_transition_not_ready";

  constructor() {
    super("Source-link transition audit did not pass.");
    this.name = "SourceLinkTransitionAuditError";
  }
}

function frozenIntegerCounts(value, keys) {
  if (!value || typeof value !== "object") throw new SourceLinkTransitionAuditError();
  const counts = {};
  for (const key of keys) {
    const count = value[key];
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new SourceLinkTransitionAuditError();
    }
    counts[key] = count;
  }
  return Object.freeze(counts);
}

export function isExpectedSourceLinkTransitionStartingShape(value) {
  try {
    const shape = frozenIntegerCounts(value, sourceLinkTransitionShapeCountKeys);
    return sourceLinkTransitionShapeCountKeys.every((key) => shape[key] === expectedShape[key]);
  } catch {
    return false;
  }
}

export function sourceLinkTransitionInventorySummary(shapeValue, blockerValue) {
  const shape = frozenIntegerCounts(shapeValue, sourceLinkTransitionShapeCountKeys);
  const blockers = frozenIntegerCounts(blockerValue, sourceLinkTransitionAuditCountKeys);
  const expectedStartingShape = isExpectedSourceLinkTransitionStartingShape(shape);
  const blockerFree = sourceLinkTransitionAuditCountKeys.every((key) => blockers[key] === 0);
  return Object.freeze({
    phase: "digest_inventory",
    inventoryClean: expectedStartingShape && blockerFree,
    shape,
    blockers
  });
}

export function assertSourceLinkTransitionInventoryClean(summary) {
  if (summary?.phase !== "digest_inventory" || summary.inventoryClean !== true) {
    throw new SourceLinkTransitionAuditError();
  }
}

export async function auditSourceLinkTransitionOnClient(client, options = {}) {
  const environment = options.environment ?? process.env;
  const logger = options.logger ?? console;
  let transactionOpen = false;
  let summary = null;
  let failure = null;

  try {
    await client.query("begin transaction isolation level repeatable read read only");
    transactionOpen = true;
    await client.query("select pg_catalog.set_config('search_path', 'pg_catalog, public', true)");
    await client.query("select pg_catalog.set_config('quote_all_identifiers', 'off', true)");
    await client.query("select pg_catalog.set_config('statement_timeout', $1, true)", [
      environment.UREDAN_MIGRATION_STATEMENT_TIMEOUT ?? "5min"
    ]);
    await client.query(
      "select pg_catalog.set_config('idle_in_transaction_session_timeout', $1, true)",
      [environment.UREDAN_MIGRATION_IDLE_TRANSACTION_TIMEOUT ?? "1min"]
    );

    const shapeResult = await client.query(startingShapeSql);
    const shape = frozenIntegerCounts(shapeResult.rows[0], sourceLinkTransitionShapeCountKeys);
    if (!isExpectedSourceLinkTransitionStartingShape(shape)) {
      throw new SourceLinkTransitionAuditError();
    }

    const blockerResult = await client.query(blockerCountsSql);
    summary = sourceLinkTransitionInventorySummary(shape, blockerResult.rows[0]);
    logger.log(JSON.stringify(summary));
    assertSourceLinkTransitionInventoryClean(summary);

    await client.query("commit");
    transactionOpen = false;
  } catch (error) {
    failure =
      error instanceof SourceLinkTransitionAuditError
        ? error
        : new SourceLinkTransitionAuditError();
    if (transactionOpen) {
      try {
        await client.query("rollback");
        transactionOpen = false;
      } catch {
        // The static audit failure remains authoritative; closing ends the read-only transaction.
      }
    }
  }

  if (failure) throw failure;
  if (!summary) throw new SourceLinkTransitionAuditError();
  return summary;
}

export async function auditSourceLinkTransition(options = {}) {
  const environment = options.environment ?? process.env;
  let client = null;
  let failure = null;
  let summary = null;

  try {
    const databaseUrl = options.databaseUrl ?? readUnpooledDatabaseUrl(environment);
    const validatedDatabaseUrl = readUnpooledDatabaseUrl({
      DATABASE_URL_UNPOOLED: databaseUrl
    });
    const createClient = options.createClient ?? ((config) => new pg.Client(config));
    client = createClient({
      application_name: "uredan-source-link-transition-audit",
      connectionString: validatedDatabaseUrl
    });
    await client.connect();
    summary = await auditSourceLinkTransitionOnClient(client, {
      environment,
      logger: options.logger
    });
  } catch (error) {
    failure =
      error instanceof SourceLinkTransitionAuditError
        ? error
        : new SourceLinkTransitionAuditError();
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        failure ??= new SourceLinkTransitionAuditError();
      }
    }
  }

  if (failure) throw failure;
  if (!summary) throw new SourceLinkTransitionAuditError();
  return summary;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await auditSourceLinkTransition();
  } catch (error) {
    console.error(
      error instanceof SourceLinkTransitionAuditError
        ? error.message
        : "Source-link transition audit did not pass."
    );
    process.exitCode = 1;
  }
}
