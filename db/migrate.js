import postgres from "postgres";

const url = process.env.DATABASE_PUBLIC_URL;
if (!url) throw new Error("DATABASE_PUBLIC_URL not set");

const sql = postgres(url, { ssl: "require", max: 1 });

await sql`
  CREATE OR REPLACE FUNCTION update_updated_at_column()
  RETURNS TRIGGER AS $$
  BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql
`;

await sql`
  CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL DEFAULT 'Untitled flowchart',
    chart_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

await sql`
  DROP TRIGGER IF EXISTS projects_updated_at ON projects
`;

await sql`
  CREATE TRIGGER projects_updated_at
    BEFORE UPDATE ON projects
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()
`;

console.log("Migration complete.");
await sql.end();
