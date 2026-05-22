import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export function SiteHeader() {
  const navigate = useNavigate();
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setEmail(s?.user.email ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  return (
    <nav className="sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b border-zinc-950/5">
      <div className="max-w-7xl mx-auto px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-8">
          <Link to="/" className="text-sm font-semibold tracking-tight">KINETIC</Link>
          <div className="hidden md:flex items-center gap-6">
            <Link to="/create" className="text-sm text-muted-foreground hover:text-foreground transition-colors">Create</Link>
            <Link to="/" hash="templates" className="text-sm text-muted-foreground hover:text-foreground transition-colors">Templates</Link>
            {email && (
              <Link to="/projects" className="text-sm text-muted-foreground hover:text-foreground transition-colors">My projects</Link>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {email ? (
            <>
              <span className="hidden sm:inline text-sm text-muted-foreground">{email}</span>
              <button
                onClick={async () => { await supabase.auth.signOut(); navigate({ to: "/" }); }}
                className="text-sm px-3 py-1.5 text-zinc-600 hover:text-foreground transition-colors"
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="text-sm px-3 py-1.5 text-zinc-600 hover:text-foreground transition-colors">Sign in</Link>
              <Link to="/create" className="bg-primary text-primary-foreground text-sm px-4 py-1.5 rounded-md ring-1 ring-primary hover:opacity-90 transition-opacity">Get started</Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
