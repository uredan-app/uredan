import { neon } from "@neondatabase/serverless";

const databaseUrl = process.env.DATABASE_URL_UNPOOLED;

if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL_UNPOOLED is required; schema verification must not use a transaction pooler."
  );
}

const sql = neon(databaseUrl);
const rows = await sql`
  select to_regclass('neon_auth."user"')::text as relation
`;

if (!rows[0]?.relation) {
  throw new Error(
    'Neon Auth must be provisioned before Uredan migrations: neon_auth."user" was not found.'
  );
}

console.log("Neon Auth managed schema is available.");
