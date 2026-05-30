export function SiteFooter() {
  const currentYear = 2026;

  return (
    <footer className="py-12 border-t border-border">
      <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-8">
        <div className="space-y-2">
          <span className="text-sm font-semibold tracking-tight">KINETIC</span>
          <p className="text-sm text-muted-foreground">Precision motion for technical logic.</p>
        </div>
        <p className="text-xs text-muted-foreground">© {currentYear} Kinetic. All rights reserved.</p>
      </div>
    </footer>
  );
}
