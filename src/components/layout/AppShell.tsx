import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { NAVIGATION } from './navigation';
import { useNotifications } from '@/features/notifications/useNotifications';
import { Button } from '@/components/ui/Button';

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch { /* stockage indisponible */ }
  }, [dark]);
  return <Button variant="ghost" size="sm" onClick={() => setDark((d) => !d)} aria-label="Changer de thème">{dark ? 'Thème clair' : 'Thème sombre'}</Button>;
}

export function AppShell() {
  const { profile, can, companies, signOut } = useAuth();
  const { unread } = useNotifications(50);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  const approved = profile?.status === 'approved';

  const groups = NAVIGATION.map((g) => ({
    ...g, items: g.items.filter((i) => (i.check ? can(i.check) : i.to === '/notifications' || i.to === '/' || (approved && i.to === '/ma-fiche'))),
  })).filter((g) => g.items.length > 0);

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `block rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-primary text-primary-ink' : 'text-ink hover:bg-surface-2'}`;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <aside className={`${open ? 'block' : 'hidden'} border-r border-border bg-surface lg:block`}>
        <div className="flex h-14 items-center gap-2 border-b border-border px-4">
          <span className="h-6 w-6 rounded bg-primary" aria-hidden />
          <span className="text-sm font-bold leading-tight">Préfecture de Police<br /><span className="font-normal text-muted">Espace RP</span></span>
        </div>
        <nav aria-label="Navigation principale" className="space-y-5 p-3">
          {groups.map((g) => (
            <div key={g.label}>
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">{g.label}</p>
              {g.items.map((i) => <NavLink key={i.to} to={i.to} end={i.to === '/'} className={linkCls}>{i.label}</NavLink>)}
            </div>
          ))}
          {companies.length > 0 && (
            <div>
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">Mes entreprises</p>
              {companies.map((c) => <NavLink key={c.company_id} to={`/entreprise/${c.company_id}`} className={linkCls}>{c.name}</NavLink>)}
            </div>
          )}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-border bg-surface px-4">
          <Button variant="ghost" size="sm" className="lg:hidden" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Menu</Button>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <Link to="/notifications" className="relative rounded-md px-2 py-1 text-sm hover:bg-surface-2" aria-label={`Notifications (${unread} non lues)`}>
              Notifications
              {unread > 0 && <span className="ml-1 rounded-full bg-danger px-1.5 text-xs font-bold text-white">{unread}</span>}
            </Link>
            <ThemeToggle />
            <span className="hidden text-sm sm:inline" title={profile?.discord_id ?? undefined}>{profile?.rp_name ?? profile?.discord_username}</span>
            <Button variant="secondary" size="sm" onClick={() => void signOut()}>Déconnexion</Button>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6"><Outlet /></main>
      </div>
    </div>
  );
}
