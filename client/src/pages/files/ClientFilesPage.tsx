import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, FileBarChart } from 'lucide-react';
import { useApi } from '@/api/hooks';
import type { ReportsResponse } from '@/api/types';
import { useI18n } from '@/i18n';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/Feedback';
import { PageHeader } from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import { FilesPanel } from '@/components/panels/FilesPanel';
import { ContractsPage } from '@/pages/contracts/ContractsPage';
import { InvoicesPage } from '@/pages/invoices/InvoicesPage';

const TABS = ['invoices', 'contracts', 'reports', 'files'] as const;
type Tab = (typeof TABS)[number];

/** The client's "Files & invoices": invoices, contracts, one report per month and the shared files. */
export function ClientFilesPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((x) => x === params.get('tab')) ?? 'invoices';
  const label = { invoices: t('nav.invoices'), contracts: t('nav.contracts'), reports: t('filesHub.reports'), files: t('nav.files') };
  return (
    <div>
      <PageHeader title={t('nav.client.files')} subtitle={t('filesHub.subtitle')} />
      <Tabs<Tab> className="mb-6" value={tab} onChange={(id) => setParams({ tab: id }, { replace: true })} tabs={TABS.map((id) => ({ id, label: label[id] }))} />
      {tab === 'invoices' ? <InvoicesPage embedded /> : tab === 'contracts' ? <ContractsPage embedded /> : tab === 'reports' ? <MonthlyReports /> : <FilesPanel />}
    </div>
  );
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** One line per month that has ad results (last 12 months); it opens the printable report of that month. */
function MonthlyReports() {
  const { t, locale } = useI18n();
  const now = new Date();
  const from = day(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)));
  const q = useApi<ReportsResponse>('/reports', { from, to: day(now), pageSize: 1 });
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (!q.data) return <SkeletonRows rows={3} />;
  const months = [...new Set(q.data.series.map((s) => s.date.slice(0, 7)))].sort().reverse();
  if (!months.length) return <EmptyState icon={FileBarChart} title={t('filesHub.noReports')} description={t('filesHub.noReportsHint')} />;
  const name = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <Card className="divide-y divide-line overflow-hidden">
      {months.map((m) => {
        const [y, mo] = m.split('-').map(Number);
        const current = m === day(now).slice(0, 7);
        const to = current ? day(now) : day(new Date(Date.UTC(y, mo, 0)));
        return (
          <Link key={m} to={`/reports/print?from=${m}-01&to=${to}`} className="flex items-center gap-3 px-5 py-4 transition hover:bg-zinc-50">
            <span className="flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600"><FileBarChart className="size-5" aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-zinc-900">{t('filesHub.report', { month: name.format(new Date(`${m}-01T00:00:00Z`)) })}</span>
              {current && <span className="text-xs text-zinc-500">{t('filesHub.monthSoFar')}</span>}
            </span>
            <ChevronRight className="size-4 text-zinc-400 rtl:rotate-180" aria-hidden />
          </Link>
        );
      })}
    </Card>
  );
}
