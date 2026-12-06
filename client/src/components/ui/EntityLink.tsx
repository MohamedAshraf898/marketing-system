import { Fragment, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { cx } from './cx';

export type EntityKind = 'client' | 'project' | 'campaign' | 'deliverable' | 'request' | 'task' | 'contract' | 'invoice' | 'content';

export function entityPath(kind: EntityKind, id: string): string {
  switch (kind) {
    case 'client': return `/clients/${id}`;
    case 'project': return `/projects/${id}`;
    case 'campaign': return `/campaigns/${id}`;
    case 'deliverable': return `/deliverables/${id}`;
    case 'request': return `/requests/${id}`;
    case 'task': return `/tasks?open=${id}`;
    case 'contract': return `/contracts?open=${id}`;
    case 'invoice': return `/invoices?open=${id}`;
    case 'content': return `/content?open=${id}`;
  }
}

/**
 * A name that opens its own page. Rendered as a span with link behaviour so it can sit inside rows that are
 * themselves links or buttons (a nested <a> is invalid HTML); the click never reaches the row.
 */
export function EntityLink({ kind, id, children, className }: { kind: EntityKind; id?: string | null; children: ReactNode; className?: string }) {
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const isClient = user?.role === 'CLIENT';
  const allowed = !!id && !(kind === 'client' && (isClient || !can('clients.view')));
  if (!allowed) return <span className={className}>{children}</span>;
  const go = (e: React.SyntheticEvent) => { e.preventDefault(); e.stopPropagation(); navigate(entityPath(kind, id!)); };
  return (
    <span
      role="link" tabIndex={0} onClick={go} onKeyDown={(e) => { if (e.key === 'Enter') go(e); }}
      className={cx('cursor-pointer underline-offset-2 hover:text-brand-700 hover:underline', className)}
    >
      {children}
    </span>
  );
}

/** "Client · Project" style trail where every part opens its page. */
export function EntityTrail({ parts, sep = ' · ' }: { parts: Array<{ kind: EntityKind; id?: string | null; name?: string | null } | null | undefined | false>; sep?: string }) {
  const list = parts.filter((p): p is { kind: EntityKind; id?: string | null; name: string } => !!p && !!p.name);
  return <>{list.map((p, i) => <Fragment key={`${p.kind}${i}`}>{i > 0 && sep}<EntityLink kind={p.kind} id={p.id}>{p.name}</EntityLink></Fragment>)}</>;
}
