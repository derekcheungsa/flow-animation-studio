import { useState } from "react";

interface Props {
  onSubmit: (prompt: string) => void;
  loading: boolean;
  hasChart: boolean;
}

const QUICK = [
  "Make it horizontal",
  "Add a decision branch",
  "Simplify to 4 steps",
  "Add an error path",
];

export function FlowchartChat({ onSubmit, loading, hasChart }: Props) {
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<{ role: "user" | "assistant"; text: string }[]>([]);

  function send(text: string) {
    if (!text.trim() || loading) return;
    setHistory((h) => [...h, { role: "user", text }]);
    onSubmit(text);
    setHistory((h) => [...h, { role: "assistant", text: "Updating flowchart…" }]);
    setInput("");
  }

  return (
    <div className="h-full bg-card ring-1 ring-black/5 rounded-2xl flex flex-col min-h-[400px]">
      <div className="px-4 py-3 border-b border-border">
        <p className="text-sm font-semibold">Chat to refine</p>
        <p className="text-xs text-muted-foreground">{hasChart ? "Describe a change" : "Describe your flowchart"}</p>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {history.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Try: "Onboarding flow with email verification and a free trial branch."
          </p>
        )}
        {history.map((m, i) => (
          <div key={i} className={m.role === "user" ? "text-right" : "text-left"}>
            <span className={`inline-block px-3 py-2 rounded-lg text-sm max-w-[85%] ${m.role === "user" ? "bg-primary text-primary-foreground" : "bg-accent text-foreground"}`}>
              {m.text}
            </span>
          </div>
        ))}
      </div>
      {hasChart && (
        <div className="flex gap-1.5 flex-wrap px-4 pb-2">
          {QUICK.map((q) => (
            <button key={q} onClick={() => send(q)} disabled={loading} className="text-[11px] px-2 py-1 rounded-full bg-zinc-100 hover:bg-zinc-200 disabled:opacity-50">
              {q}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => { e.preventDefault(); send(input); }}
        className="p-3 border-t border-border flex gap-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={hasChart ? "Make a change…" : "Describe your flowchart…"}
          className="flex-1 bg-background border border-border rounded-md px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
          disabled={loading}
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="bg-primary text-primary-foreground text-sm px-3 py-2 rounded-md disabled:opacity-50"
        >
          {loading ? "…" : "Send"}
        </button>
      </form>
    </div>
  );
}
