export function SiteFooter() {
  const currentYear = 2026;

  return (
    <footer className="py-12 border-t border-zinc-950/5">
      <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-8">
        <div className="space-y-2">
          <span className="text-sm font-semibold tracking-tight">KINETIC</span>
          <p className="text-sm text-zinc-400">Precision motion for technical logic.</p>
        </div>
        <p className="text-xs text-zinc-400">© {currentYear} Kinetic. All rights reserved.</p>
      </div>
    </footer>
  );
}
