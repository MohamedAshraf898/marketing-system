import { useState } from 'react';
import { Banknote, Plus, Receipt, Trash2, TrendingDown, TrendingUp, Users, Wallet } from 'lucide-react';
import { EXPENSE_CATEGORIES } from '@shared/enums';
import { api } from '@/api/client';
import { useAction, useApi } from '@/api/hooks';
import type { Meta } from '@/api/types';
import type { BudgetRow, Expense, ProfitData, TrendPoint } from '@/api/types.phase4';
import { useAuth } from '@/auth/AuthContext';
import { useI18n } from '@/i18n';
import { fieldErrors, fieldText } from '@/i18n/errors';
import { Button, IconButton } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { DataList } from '@/components/ui/DataList';
import { EmptyState, ErrorState, SkeletonCards, SkeletonRows } from '@/components/ui/Feedback';
import { FilterBar, FilterSelect, useEnumOptions } from '@/components/ui/Filters';
import { Field, Input, Select } from '@/components/ui/Form';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { ProgressBar } from '@/components/ui/Progress';
import { StatCard } from '@/components/ui/StatCard';
import { Tabs } from '@/components/ui/Tabs';
import { useClientOptions, useTeamMembers } from '@/components/shared/options';
import { TrendChart } from '@/components/shared/TrendChart';
import { EntityLink } from '@/components/ui/EntityLink';

type Tab = 'overview' | 'expenses' | 'budgets';
const thisMonth = () => new Date().toISOString().slice(0, 7);

export function AccountingPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const tabs = [
    can('profit.view') && { id: 'overview' as const, label: t('acc.tab.overview') },
    can('expenses.view') && { id: 'expenses' as const, label: t('acc.tab.expenses') },
    can('budgets.manage') && { id: 'budgets' as const, label: t('acc.tab.budgets') },
  ].filter((x): x is { id: Tab; label: string } => !!x);
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? 'overview');
  const [month, setMonth] = useState(thisMonth());
  return (
    <div>
      <PageHeader title={t('acc.title')} subtitle={t('acc.subtitle')}
        actions={tab !== 'expenses' && <Input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" aria-label={t('acc.month')} />} />
      {tabs.length > 1 && <Tabs className="mb-6" tabs={tabs} value={tab} onChange={setTab} />}
      {tab === 'overview' && <Overview month={month} />}
      {tab === 'expenses' && <Expenses />}
      {tab === 'budgets' && <Budgets month={month} />}
    </div>
  );
}

// ───────────────────────── overview ─────────────────────────

function Overview({ month }: { month: string }) {
  const { t, fmt, label } = useI18n();
  const q = useApi<ProfitData>('/accounting/profit', { month });
  const trend = useApi<{ items: TrendPoint[] }>('/accounting/trend', { months: 6 });
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  const d = q.data;
  const cats = d ? Object.entries(d.byCategory).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]) : [];
  const maxCat = cats[0]?.[1] ?? 0;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard label={t('acc.revenue')} value={fmt.money(d?.totals.revenue ?? 0)} icon={TrendingUp} tone="emerald" loading={q.isLoading} hint={t('acc.revenueHint')} />
        <StatCard label={t('acc.collected')} value={fmt.money(d?.totals.collected ?? 0)} icon={Banknote} tone="sky" loading={q.isLoading} />
        <StatCard label={t('acc.expenses')} value={fmt.money(d?.totals.expenses ?? 0)} icon={TrendingDown} tone="amber" loading={q.isLoading} />
        <StatCard label={t('acc.net')} value={fmt.money(d?.totals.net ?? 0)} icon={Wallet} tone={(d?.totals.net ?? 0) >= 0 ? 'brand' : 'amber'} loading={q.isLoading} hint={d?.totals.margin != null ? t('acc.marginHint', { n: d.totals.margin }) : undefined} />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <CardHeader title={t('acc.trend')} className="!p-0" />
          <div className="mt-4">
            {trend.data ? <TrendChart kind="bar" data={trend.data.items} xKey="month" xFormat={(m) => m.slice(5) + '/' + m.slice(2, 4)}
              series={[{ key: 'revenue', name: t('acc.revenue') }, { key: 'expenses', name: t('acc.expenses'), color: '#eb6834' }]} format={(n) => fmt.money(n)} height={240} /> : <SkeletonRows rows={4} />}
          </div>
        </Card>
        <Card className="p-5">
          <CardHeader title={t('acc.byCategory')} className="!p-0" />
          <div className="mt-4 space-y-3">
            {cats.length === 0 && <p className="py-8 text-center text-sm text-zinc-500">{t('acc.noExpenses')}</p>}
            {cats.map(([k, v]) => (
              <div key={k}>
                <div className="mb-1 flex justify-between text-[13px]"><span className="text-zinc-700">{label('expenseCategory', k)}</span><span className="tabular font-medium text-zinc-900">{fmt.money(v)}</span></div>
                <ProgressBar value={v} max={maxCat} size="sm" tone="amber" />
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader title={t('acc.profitPerClient')} subtitle={t('acc.profitHint')} />
        {q.isLoading || !d ? <SkeletonRows /> : d.items.length === 0 ? <div className="p-6"><EmptyState compact icon={Receipt} title={t('acc.noProfitData')} /></div> : (
          <div className="mt-3 border-t border-line">
            <DataList rows={d.items} rowKey={(r) => r.clientId} columns={[
              { key: 'c', header: t('client.title'), primary: true, cell: (r) => <EntityLink kind="client" id={r.clientId} className="font-medium text-zinc-900">{r.companyName}</EntityLink> },
              { key: 'rev', header: t('acc.revenue'), align: 'end', cell: (r) => <span className="tabular">{fmt.money(r.revenue)}</span> },
              { key: 'dir', header: t('acc.directCosts'), align: 'end', hideOnTablet: true, cell: (r) => <span className="tabular text-zinc-600">{fmt.money(r.directCosts)}</span> },
              { key: 'team', header: t('acc.teamCost'), align: 'end', cell: (r) => <span className="tabular text-zinc-600" title={t('acc.hoursTracked', { h: fmt.number(r.hours) })}>{fmt.money(r.teamCost)}</span> },
              { key: 'p', header: t('acc.profit'), align: 'end', cell: (r) => <span className={`tabular font-semibold ${r.profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{fmt.money(r.profit)}</span> },
              { key: 'm', header: t('acc.margin'), align: 'end', hideOnMobile: true, cell: (r) => <span className="tabular">{r.margin === null ? '—' : `${r.margin}%`}</span> },
            ]} />
          </div>
        )}
      </Card>
    </div>
  );
}

// ───────────────────────── expenses ─────────────────────────

function Expenses() {
  const { t, fmt, label } = useI18n();
  const { can } = useAuth();
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const q = useApi<{ items: Expense[]; meta: Meta; totalAmount: number }>('/accounting/expenses', { category: category || undefined, page });
  const catOptions = useEnumOptions('expenseCategory', EXPENSE_CATEGORIES);
  const del = useAction((id: string) => api.del(`/accounting/expenses/${id}`), { success: t('acc.expenseDeleted'), onSuccess: () => setDeleting(null) });
  const salaries = useAction(() => api.post<{ created: number }>('/accounting/salaries/generate', { month: thisMonth() }), { success: t('acc.salariesDone') });
  const manage = can('expenses.manage');
  return (
    <div>
      <FilterBar>
        <FilterSelect value={category} onChange={(v) => { setCategory(v); setPage(1); }} allLabel={t('acc.allCategories')} options={catOptions} />
        {q.data && <span className="text-sm text-zinc-600">{t('acc.total')}: <b className="tabular text-zinc-900">{fmt.money(q.data.totalAmount)}</b></span>}
        {manage && (
          <div className="flex gap-2 sm:ms-auto">
            <Button variant="secondary" icon={<Users className="size-4" />} loading={salaries.isPending} onClick={() => salaries.mutate(undefined)}>{t('acc.addSalaries')}</Button>
            <Button variant="brand" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>{t('acc.newExpense')}</Button>
          </div>
        )}
      </FilterBar>
      {q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : q.isLoading ? <SkeletonRows /> : !q.data?.items.length ? (
        <EmptyState icon={Receipt} title={t('acc.noExpenses')} description={manage ? t('acc.noExpensesHint') : undefined} />
      ) : (
        <>
          <DataList rows={q.data.items} rowKey={(e) => e.id} onRowClick={manage ? (e) => setEditing(e) : undefined} columns={[
            { key: 'd', header: t('acc.description'), primary: true, cell: (e) => <div><p className="font-medium text-zinc-900">{e.description}</p><p className="text-xs text-zinc-500">{[e.vendor, e.client?.companyName, e.user?.name].filter(Boolean).join(' · ') || '—'}</p></div> },
            { key: 'c', header: t('acc.category'), cell: (e) => label('expenseCategory', e.category) },
            { key: 'date', header: t('common.date'), cell: (e) => fmt.date(e.date) },
            { key: 'a', header: t('acc.amount'), align: 'end', cell: (e) => <span className="tabular font-medium">{fmt.money(e.amount)}</span> },
            ...(manage ? [{ key: 'x', header: '', align: 'end' as const, hideOnMobile: true, cell: (e: Expense) => <IconButton label={t('common.delete')} onClick={(ev) => { ev.stopPropagation(); setDeleting(e); }}><Trash2 className="size-4" /></IconButton> }] : []),
          ]} />
          <Pagination meta={q.data.meta} onPage={setPage} />
        </>
      )}
      {editing && <ExpenseModal expense={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => deleting && del.mutate(deleting.id)} loading={del.isPending}
        title={t('acc.deleteExpense')} message={deleting ? `${deleting.description} · ${fmt.money(deleting.amount)}` : ''} confirmLabel={t('common.delete')} />
    </div>
  );
}

function ExpenseModal({ expense, onClose }: { expense?: Expense; onClose: () => void }) {
  const { t, label } = useI18n();
  const { clients } = useClientOptions();
  const members = useTeamMembers();
  const [f, setF] = useState({
    date: expense?.date.slice(0, 10) ?? new Date().toISOString().slice(0, 10), category: expense?.category ?? 'SOFTWARE', description: expense?.description ?? '',
    amount: expense ? String(expense.amount) : '', clientId: expense?.client?.id ?? '', userId: expense?.user?.id ?? '', vendor: expense?.vendor ?? '', notes: expense?.notes ?? '',
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const body = () => ({ ...f, amount: Number(f.amount), clientId: f.clientId || null, userId: f.userId || null, vendor: f.vendor || null, notes: f.notes || null });
  const save = useAction(() => (expense ? api.patch(`/accounting/expenses/${expense.id}`, body()) : api.post('/accounting/expenses', body())), { success: t('acc.expenseSaved'), onSuccess: onClose });
  const errs = fieldErrors(save.error);
  const err = (k: string) => fieldText(t, errs[k]);
  return (
    <Modal open onClose={onClose} title={expense ? t('acc.editExpense') : t('acc.newExpense')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!f.description || !f.amount}>{t('common.save')}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }} className="grid gap-4 sm:grid-cols-2">
        <Field label={t('acc.description')} required error={err('description')} className="sm:col-span-2">{(id) => <Input id={id} value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={300} />}</Field>
        <Field label={t('acc.amount')} required error={err('amount')}>{(id) => <Input id={id} type="number" min={0} step="0.01" dir="ltr" value={f.amount} onChange={(e) => set('amount', e.target.value)} />}</Field>
        <Field label={t('common.date')} required error={err('date')}>{(id) => <Input id={id} type="date" value={f.date} onChange={(e) => set('date', e.target.value)} />}</Field>
        <Field label={t('acc.category')}>{(id) => <Select id={id} value={f.category} onChange={(e) => set('category', e.target.value)}>{EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{label('expenseCategory', c)}</option>)}</Select>}</Field>
        <Field label={t('acc.vendor')}>{(id) => <Input id={id} value={f.vendor} onChange={(e) => set('vendor', e.target.value)} maxLength={200} />}</Field>
        <Field label={t('acc.forClient')} hint={t('acc.forClientHint')}>{(id) => <Select id={id} value={f.clientId} onChange={(e) => set('clientId', e.target.value)}><option value="">{t('acc.agencyWide')}</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}</Select>}</Field>
        <Field label={t('acc.forMember')}>{(id) => <Select id={id} value={f.userId} onChange={(e) => set('userId', e.target.value)}><option value="">{t('common.noneOption')}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>}</Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

// ───────────────────────── budgets ─────────────────────────

function Budgets({ month }: { month: string }) {
  const { t, fmt } = useI18n();
  const q = useApi<{ month: string; monthElapsed: number; items: BudgetRow[] }>('/accounting/ad-budgets', { month });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const save = useAction((v: { clientId: string; amount: number | null }) => api.put(`/accounting/ad-budgets/${v.clientId}`, { month, amount: v.amount }), {
    success: t('acc.budgetSaved'), onSuccess: (_r, v) => setDraft((d) => { const n = { ...d }; delete n[v.clientId]; return n; }),
  });
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (q.isLoading || !q.data) return <SkeletonCards count={4} />;
  return (
    <Card className="overflow-hidden">
      <CardHeader title={t('acc.budgetsTitle')} subtitle={t('acc.budgetsHint', { pct: q.data.monthElapsed })} />
      <div className="mt-3 divide-y divide-line border-t border-line">
        {q.data.items.map((r) => {
          const value = draft[r.clientId] ?? (r.budget != null ? String(r.budget) : '');
          const pace = r.percent !== null && r.percent > q.data.monthElapsed + 15;
          return (
            <div key={r.clientId} className="grid items-center gap-3 px-5 py-3.5 sm:grid-cols-[1fr_2fr_auto] sm:px-6">
              <p className="font-medium text-zinc-900"><EntityLink kind="client" id={r.clientId}>{r.companyName}</EntityLink></p>
              <div>
                <div className="mb-1 flex justify-between text-xs text-zinc-500">
                  <span className="tabular">{t('acc.spentOf', { spent: fmt.money(r.spent), budget: r.budget != null ? fmt.money(r.budget) : '—' })}</span>
                  {r.percent !== null && <span className={`tabular font-medium ${r.percent >= 100 ? 'text-rose-600' : pace ? 'text-amber-700' : 'text-zinc-700'}`}>{r.percent}%{pace && r.percent < 100 ? ` · ${t('acc.fastPace')}` : ''}</span>}
                </div>
                <ProgressBar value={r.percent ?? 0} tone="auto" size="sm" />
              </div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ clientId: r.clientId, amount: value === '' ? null : Number(value) }); }}>
                <Input type="number" min={0} step="1" dir="ltr" value={value} onChange={(e) => setDraft((d) => ({ ...d, [r.clientId]: e.target.value }))} placeholder={t('acc.budget')} className="w-32" aria-label={`${t('acc.budget')} - ${r.companyName}`} />
                <Button type="submit" size="sm" variant="secondary" disabled={draft[r.clientId] === undefined} loading={save.isPending && save.variables?.clientId === r.clientId}>{t('common.save')}</Button>
              </form>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
