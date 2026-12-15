'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { GROWER_TABS, growerTabForPath } from '@/lib/grower-nav';
import GrowerActivityBeacon from '@/components/grower/GrowerActivityBeacon';

function FieldsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.25" y="2.25" width="11.5" height="11.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 14s5-4.2 5-7.2A5 5 0 1 0 3 6.8C3 9.8 8 14 8 14z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="8" cy="6.8" r="1.6" fill="currentColor" />
    </svg>
  );
}

function RecsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 4.5h10M3 8h10M3 11.5h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function PumpIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8.5" r="4.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 8.5 10.4 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const ICONS = { fields: FieldsIcon, probes: PinIcon, recs: RecsIcon, pump: PumpIcon };

function GrowerFooter() {
  return (
    <footer className="grower-footer">
      <Image
        src="/acre-insights-logo-footer.png"
        alt="Acre Insights"
        width={158}
        height={24}
        style={{ objectFit: 'contain' }}
      />
    </footer>
  );
}

function ViewingAs({ name }: { name: string }) {
  const exit = async () => {
    await fetch('/api/grower-auth', { method: 'DELETE' });
    window.location.href = '/grower/login';
  };
  return (
    <span className="grower-viewing">
      <span className="grower-viewing-tag">Viewing as</span>
      <span className="grower-op-name">{name}</span>
      <a href="/grower/admin" className="grower-viewing-link">Switch</a>
      <button type="button" className="grower-viewing-link" onClick={exit}>Exit</button>
    </span>
  );
}

export default function GrowerChrome({
  children,
  operationName,
  viewingAs = false,
}: {
  children: ReactNode;
  operationName?: string | null;
  /** Acre Insights staff viewing this farm: show the indicator and skip activity logging. */
  viewingAs?: boolean;
}) {
  const pathname = usePathname() || '';
  if (pathname.startsWith('/grower/login') || pathname.startsWith('/grower/admin')) {
    return (
      <div className="grower-chrome grower-chrome-login">
        {children}
        <GrowerFooter />
      </div>
    );
  }
  const active = growerTabForPath(pathname);
  const name = operationName?.trim() || null;
  const signOut = async () => {
    await fetch('/api/grower-auth', { method: 'DELETE' });
    window.location.href = '/grower/login';
  };

  return (
    <div className={`grower-chrome${viewingAs ? ' is-viewing-as' : ''}`}>
      {!viewingAs && <GrowerActivityBeacon />}
      <header className="grower-topbar">
        {viewingAs && name ? <ViewingAs name={name} /> : (
          <>
            {name ? <span className="grower-op-name">{name}</span> : <span />}
            <button type="button" className="grower-signout grower-topbar-signout" onClick={signOut}>Sign out</button>
          </>
        )}
      </header>
      <nav className="grower-tabs" aria-label="Main">
        {name && (viewingAs
          ? <span className="grower-tabs-op"><ViewingAs name={name} /></span>
          : <span className="grower-tabs-op"><span className="grower-op-name">{name}</span></span>)}
        {GROWER_TABS.map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            className={active === tab.id ? 'is-active' : undefined}
            aria-current={active === tab.id ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        ))}
        {!viewingAs && (
          <button type="button" className="grower-tabs-signout" onClick={signOut}>Sign out</button>
        )}
      </nav>
      {children}
      <GrowerFooter />
      <div className="grower-pill-wrap">
        <nav className="grower-pill" aria-label="Main">
          {GROWER_TABS.map((tab) => {
            const Icon = ICONS[tab.id];
            return (
              <Link
                key={tab.id}
                href={tab.href}
                className={active === tab.id ? 'is-active' : undefined}
                aria-current={active === tab.id ? 'page' : undefined}
              >
                <Icon />
                {tab.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
