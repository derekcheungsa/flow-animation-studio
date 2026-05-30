import { Link } from "@tanstack/react-router";

import { ThemeToggle } from "./ThemeToggle";

export function SiteHeader() {
  return (
    <nav className="sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b border-border">
      <div className="max-w-7xl mx-auto px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-8">
          <Link to="/" className="text-sm font-semibold tracking-tight">KINETIC</Link>
          <div className="hidden md:flex items-center gap-6">
            <Link to="/create" className="text-sm text-muted-foreground hover:text-foreground transition-colors">Create</Link>
            <Link to="/" hash="templates" className="text-sm text-muted-foreground hover:text-foreground transition-colors">Templates</Link>
            <Link to="/projects" className="text-sm text-muted-foreground hover:text-foreground transition-colors">My projects</Link>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Link to="/create" className="bg-primary text-primary-foreground text-sm px-4 py-1.5 rounded-md ring-1 ring-primary hover:opacity-90 transition-opacity">Get started</Link>
        </div>
      </div>
    </nav>
  );
}
