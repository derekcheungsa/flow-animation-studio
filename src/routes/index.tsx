import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { FlowchartCanvas } from "@/components/FlowchartCanvas";
import { TEMPLATES, SAMPLE_CHART } from "@/lib/flowchart/templates";

export const Route = createFileRoute("/")({
  component: Index,
  head: () => ({
    meta: [
      { title: "Kinetic — Turn logic into living diagrams" },
      { name: "description", content: "Describe a process in plain English. Generate a refined animated flowchart and export to MP4." },
    ],
  }),
});

function Index() {
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    navigate({ to: "/create", search: { prompt } });
  }

  return (
    <div className="min-h-screen bg-background text-foreground font-sans selection:bg-zinc-900/5">
      <SiteHeader />

      {/* Hero */}
      <section className="py-24 px-6">
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col items-center text-center mb-16">
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-tight text-balance max-w-[24ch] mb-6">
              Turn logic into living diagrams
            </h1>
            <p className="text-muted-foreground text-lg max-w-[56ch] text-pretty mb-10">
              Describe a process or system in natural language. We generate a refined, path-traced animation ready for production or export.
            </p>

            <form onSubmit={submit} className="w-full max-w-2xl bg-card ring-1 ring-black/5 rounded-xl p-2 flex items-center gap-2 mb-20 focus-within:ring-zinc-950/20 transition-shadow">
              <div className="pl-3 shrink-0">
                <svg className="size-4 text-zinc-400" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09Z" />
                </svg>
              </div>
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                type="text"
                placeholder="A signup flow with email verification and trial access..."
                className="w-full bg-transparent outline-none text-sm py-2"
              />
              <button type="submit" className="bg-primary text-primary-foreground text-sm px-4 py-2 rounded-lg font-medium ring-1 ring-primary shrink-0">
                Animate
              </button>
            </form>

            <div className="w-full aspect-[21/9] bg-zinc-100/50 rounded-2xl ring-1 ring-black/5 relative overflow-hidden p-6">
              <FlowchartCanvas chart={SAMPLE_CHART} loop className="w-full h-full" />
            </div>
          </div>
        </div>
      </section>

      {/* Template Gallery */}
      <section id="templates" className="py-24 bg-zinc-50 border-y border-zinc-950/5 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-6">
          <h2 className="text-2xl font-semibold mb-12 tracking-tight">Ready to use templates</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {TEMPLATES.map((t) => (
              <Link
                key={t.slug}
                to="/templates/$slug"
                params={{ slug: t.slug }}
                className="group bg-card p-4 rounded-xl ring-1 ring-black/5 space-y-4 hover:ring-zinc-950/20 transition"
              >
                <div className="w-full aspect-[4/3] bg-zinc-100 outline-1 -outline-offset-1 outline-black/5 rounded-md overflow-hidden p-2">
                  <FlowchartCanvas chart={t.chart} loop className="w-full h-full" animationKey={t.slug} />
                </div>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">{t.name}</p>
                  <span className="text-xs text-muted-foreground group-hover:text-foreground">Remix →</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-32 px-6">
        <div className="max-w-7xl mx-auto">
          <div className="grid md:grid-cols-3 gap-16">
            {[
              { n: "01", t: "Describe your flowchart", d: "Tell the AI what process, workflow, or decision tree you need. Plain English works." },
              { n: "02", t: "Chat to refine", d: "Adjust steps, branches, and labels by chatting. Every change re-animates instantly." },
              { n: "03", t: "Export to MP4", d: "Render a high-fidelity video ready for YouTube, presentations, or docs." },
            ].map((s) => (
              <div key={s.n} className="space-y-4">
                <div className="size-8 rounded-md bg-zinc-100 flex items-center justify-center text-sm font-medium">{s.n}</div>
                <h3 className="text-lg font-semibold">{s.t}</h3>
                <p className="text-muted-foreground text-sm leading-relaxed text-pretty">{s.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
