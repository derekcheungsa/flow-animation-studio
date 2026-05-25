import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Flowchart } from "./types";
import sql from "@/lib/db";

export const listProjects = createServerFn({ method: "GET" }).handler(async () => {
  const rows = await sql`
    SELECT id, name, chart_json, updated_at, created_at
    FROM projects
    ORDER BY updated_at DESC
  `;
  return { projects: rows as Array<{ id: string; name: string; chart_json: Flowchart; updated_at: string; created_at: string }> };
});

export const getProject = createServerFn({ method: "GET" })
  .inputValidator((input: { id: string }) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const [row] = await sql`SELECT name, chart_json FROM projects WHERE id = ${data.id}`;
    if (!row) throw new Error("Project not found");
    return { name: row.name as string, chart: row.chart_json as Flowchart };
  });

export const saveProject = createServerFn({ method: "POST" })
  .inputValidator((input: { id?: string; name: string; chart: Flowchart }) =>
    z.object({ id: z.string().uuid().optional(), name: z.string().min(1).max(120), chart: z.any() }).parse(input)
  )
  .handler(async ({ data }) => {
    if (data.id) {
      await sql`
        UPDATE projects SET name = ${data.name}, chart_json = ${JSON.stringify(data.chart)}, updated_at = NOW()
        WHERE id = ${data.id}
      `;
      return { id: data.id };
    }
    const [row] = await sql`
      INSERT INTO projects (name, chart_json) VALUES (${data.name}, ${JSON.stringify(data.chart)})
      RETURNING id
    `;
    return { id: row.id as string };
  });

export const deleteProject = createServerFn({ method: "POST" })
  .inputValidator((input: { id: string }) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    await sql`DELETE FROM projects WHERE id = ${data.id}`;
    return { ok: true };
  });
