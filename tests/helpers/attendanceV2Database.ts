import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

export const sqlV2 = (file: string) =>
  readFileSync("supabase/releases/attendance-v2/" + file, "utf8");

// Only disposable in-memory PostgreSQL. No client instance, URL or ambient env.
export async function baselineV2(): Promise<PGlite> {
  const pg = new PGlite();
  try {
    await pg.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (
        id uuid primary key, email text, email_confirmed_at timestamptz,
        invited_at timestamptz, banned_until timestamptz, is_anonymous boolean default false
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      grant usage on schema auth, public to anon,authenticated,service_role;
      create schema storage;
      create table storage.buckets (
        id text primary key, name text, public boolean, file_size_limit bigint,
        allowed_mime_types text[]
      );
      create table storage.objects (id uuid primary key, bucket_id text, name text);
      create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(version text primary key, name text);
      insert into supabase_migrations.schema_migrations(version,name) values
        ('20261123021118','hsv4_attendance_base'),
        ('20261123021129','hsv4_attendance_duration'),
        ('20261123021142','hsv4_event_duplication'),
        ('20261123092824','hsv_account_role_management');
    `);
    for (const file of [
      "hsv3-before-hsv4/restore-app-schema.sql",
      "hsv4/01-attendance.sql",
      "hsv4/02-attendance-duration.sql",
      "hsv4/03-duplicate-event.sql",
      "role-management/01-account-roles.sql",
    ]) {
      await pg.exec(readFileSync("supabase/releases/" + file, "utf8"));
    }
    return pg;
  } catch (error) {
    await pg.close();
    throw error;
  }
}

export const v2Files = [
  "01-roles.sql",
  "02-core.sql",
  "03-staff.sql",
  "04-admin.sql",
];

export async function applyV2(pg: PGlite) {
  for (const file of v2Files) await pg.exec(sqlV2(file));
}
