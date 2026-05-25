import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { SiteHeader } from "@/components/SiteHeader";
import { FlowchartCanvas } from "@/components/FlowchartCanvas";
import { listProjects, deleteProject } from "@/lib/flowchart/projects.functions";
import type { Flowchart } from "@/lib/flowchart/types";

export const Route = createFileRoute("/projects")({
  component: ProjectsPage,
  head: () => ({ meta: [{ title: "My projects — Kinetic" }] }),
});

interface Row { id: string; name: string; chart_json: Flowchart; updated_at: string }

function ProjectsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const list = useServerFn(listProjects);
  const remove = useServerFn(deleteProject);

  async function load() {
    try {
      const { projects } = await list();
      setRows(projects as unknown as Row[]);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  useEffect(() => { load(); }, []);

  async function handleDelete(id: string) {
    if (!confirm("Delete this flowchart?")) return;
    try {
      await remove({ data: { id } });
      toast.success("Deleted");
      load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <div className="max-w-7xl mx-auto px-6 py-12">
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-2xl font-semibold tracking-tight">My projects</h1>
          <Link to="/create" className="bg-primary text-primary-foreground text-sm px-4 py-1.5 rounded-md">New flowchart</Link>
        </div>
        {!rows ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <div className="text-center py-24 text-muted-foreground">
            <p className="mb-4">No saved flowcharts yet.</p>
            <Link to="/create" className="underline">Create your first one</Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {rows.map((p) => (
              <div key={p.id} className="bg-card ring-1 ring-black/5 rounded-xl p-4 space-y-3">
                <Link to="/create" search={{ id: p.id }} className="block aspect-[4/3] bg-zinc-50 rounded-md overflow-hidden p-2">
                  <FlowchartCanvas chart={p.chart_json} loop className="w-full h-full" animationKey={p.id} />
                </Link>
                <div className="flex items-center justify-between">
                  <Link to="/create" search={{ id: p.id }} className="text-sm font-medium hover:underline truncate">{p.name}</Link>
                  <button onClick={() => handleDelete(p.id)} className="text-xs text-muted-foreground hover:text-destructive">Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
