import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Role } from '@shared/enums';
import { useAuth } from './auth/AuthContext';
import { AppShell } from './components/layout/AppShell';
import { isExecutor, jobRolesOf } from './components/layout/nav';
import { BrandingProvider } from './components/layout/BrandingProvider';
import { Spinner } from './components/ui/Feedback';
import { ApprovalsPage } from './pages/approvals/ApprovalsPage';
import { AttendancePage } from './pages/attendance/AttendancePage';
import { AuditLogPage } from './pages/audit/AuditLogPage';
import { CampaignDetailPage } from './pages/campaigns/CampaignDetailPage';
import { CampaignsPage } from './pages/campaigns/CampaignsPage';
import { ChatPage } from './pages/chat/ChatPage';
import { TeamChatPage } from './pages/teamChat/TeamChatPage';
import { ClientDetailPage } from './pages/clients/ClientDetailPage';
import { CalendarPage } from './pages/calendar/CalendarPage';
import { ClientsPage } from './pages/clients/ClientsPage';
import { ContentPage } from './pages/content/ContentPage';
import { ContractsPage } from './pages/contracts/ContractsPage';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { DeliverableReviewPage } from './pages/deliverables/DeliverableReviewPage';
import { DeliverablesPage } from './pages/deliverables/DeliverablesPage';
import { FilesPage } from './pages/files/FilesPage';
import { InvoicesPage } from './pages/invoices/InvoicesPage';
import { LoginPage } from './pages/LoginPage';
import { SetPasswordPage } from '@/pages/SetPasswordPage';
import { IntakePage } from '@/pages/portal/IntakePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OnboardingPage } from './pages/onboarding/OnboardingPage';
import { ProjectDetailPage } from './pages/projects/ProjectDetailPage';
import { ProjectsPage } from './pages/projects/ProjectsPage';
import { ReportPrintPage } from './pages/reports/ReportPrintPage';
import { ReportsPage } from './pages/reports/ReportsPage';
import { RequestDetailPage } from './pages/requests/RequestDetailPage';
import { RequestsPage } from './pages/requests/RequestsPage';
import { MyRequestsPage } from './pages/staffRequests/MyRequestsPage';
import { ComplaintsPage } from './pages/complaints/ComplaintsPage';
import { LeadsPage } from './pages/leads/LeadsPage';
import { MenuPage } from './pages/catalog/MenuPage';
import { OrdersPage } from './pages/catalog/OrdersPage';
import { SearchPage } from './pages/search/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { MyTasksPage } from './pages/tasks/MyTasksPage';
import { TaskSettingsPage } from './pages/tasks/TaskSettingsPage';
import { TasksPage } from './pages/tasks/TasksPage';
import { TeamTasksPage } from './pages/tasks/TeamTasksPage';
import { TeamOverviewPage } from './pages/team/TeamOverviewPage';
import { TeamReportsPage } from './pages/team/TeamReportsPage';
import { TimePage } from './pages/time/TimePage';
import { WorkloadPage } from './pages/workload/WorkloadPage';
import { JobBookPage } from './pages/jobBook/JobBookPage';
import { AccountManagerRoute } from './pages/accountManager/AccountManagerPage';
import { MetaPage } from './pages/meta/MetaPage';
import { ShopifyPage } from './pages/shopify/ShopifyPage';
import { ProfitPage } from './pages/profit/ProfitPage';
import { AccountingPage } from './pages/accounting/AccountingPage';
import { PerformancePage } from './pages/team/PerformancePage';
import { UsersPage } from './pages/users/UsersPage';

function FullScreenSpinner() {
  return <div className="flex min-h-dvh items-center justify-center"><Spinner className="size-7" /></div>;
}

/** Everything inside requires a session; unauthenticated visitors are sent to /login. */
function RequireAuth() {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullScreenSpinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <AppShell />;
}

/** Route-level permission gate for staff (CLIENT users are always sent home). UI only - the API enforces the same rule. */
function Needs({ perm, children }: { perm: string; children: React.ReactNode }) {
  const { user, can } = useAuth();
  if (!user || user.role === 'CLIENT' || !can(perm)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Staff need one of the permissions (CLIENT users are always sent home). */
function NeedsAny({ perms, children }: { perms: string[]; children: React.ReactNode }) {
  const { user, can } = useAuth();
  if (!user || user.role === 'CLIENT' || !perms.some((p) => can(p))) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Staff need the permission; CLIENT users pass (the page shows them their own, server-filtered view). */
function StaffOrClient({ perm, children }: { perm: string; children: React.ReactNode }) {
  const { user, can } = useAuth();
  if (!user || (user.role !== 'CLIENT' && !can(perm))) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Route-level role gate (the API enforces the same rules - this only avoids dead-end pages). */
function Only({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Home: executors (designers, video editors, content creators, web developers, media buyers) land on My Tasks. */
function Home() {
  const { user, can } = useAuth();
  if (user && isExecutor(user.role, jobRolesOf(user)) && can('tasks.view')) return <Navigate to="/my-tasks" replace />;
  return <DashboardPage />;
}

export function App() {
  const { user, loading } = useAuth();
  return (
    <BrandingProvider>
    <Routes>
      <Route path="/login" element={loading ? <FullScreenSpinner /> : user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/set-password" element={<SetPasswordPage />} />
      <Route element={<RequireAuth />}>
        <Route index element={<Home />} />
        <Route path="clients" element={<Needs perm="clients.view"><ClientsPage /></Needs>} />
        <Route path="clients/:id" element={<Needs perm="clients.view"><ClientDetailPage /></Needs>} />
        <Route path="onboarding" element={<Needs perm="clients.view"><OnboardingPage /></Needs>} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:id" element={<ProjectDetailPage />} />
        <Route path="tasks" element={<StaffOrClient perm="tasks.view"><TasksPage /></StaffOrClient>} />
        <Route path="tasks/settings" element={<NeedsAny perms={['tasks.templates', 'tasks.automations', 'tasks.manage_spaces']}><TaskSettingsPage /></NeedsAny>} />
        <Route path="my-tasks" element={<Needs perm="tasks.view"><MyTasksPage /></Needs>} />
        <Route path="team-tasks" element={<Needs perm="tasks.view_team"><TeamTasksPage /></Needs>} />
        <Route path="attendance" element={<NeedsAny perms={['attendance.track', 'attendance.view_all', 'leave.approve', 'attendance.manage']}><AttendancePage /></NeedsAny>} />
        <Route path="team-overview" element={<NeedsAny perms={['attendance.view_all', 'workload.view', 'tasks.view_team']}><TeamOverviewPage /></NeedsAny>} />
        <Route path="team-reports" element={<NeedsAny perms={['attendance.view_all', 'tasks.view_team']}><TeamReportsPage /></NeedsAny>} />
        <Route path="time" element={<Needs perm="time.track"><TimePage /></Needs>} />
        <Route path="workload" element={<Needs perm="workload.view"><WorkloadPage /></Needs>} />
        <Route path="job-book" element={<Only roles={['ADMIN', 'TEAM']}><JobBookPage /></Only>} />
        <Route path="account-manager" element={<AccountManagerRoute />} />
        <Route path="performance" element={<Needs perm="performance.view"><PerformancePage /></Needs>} />
        <Route path="meta" element={<StaffOrClient perm="meta.view"><MetaPage /></StaffOrClient>} />
        <Route path="shopify" element={<StaffOrClient perm="shopify.view"><ShopifyPage /></StaffOrClient>} />
        <Route path="profit" element={<ProfitPage />} />
        <Route path="accounting" element={<NeedsAny perms={['profit.view', 'expenses.view', 'budgets.manage']}><AccountingPage /></NeedsAny>} />
        <Route path="content" element={<ContentPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="contracts" element={<ContractsPage />} />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="reports/print" element={<ReportPrintPage />} />
        <Route path="users" element={<Only roles={['ADMIN']}><UsersPage /></Only>} />
        <Route path="campaigns" element={<CampaignsPage />} />
        <Route path="campaigns/:id" element={<CampaignDetailPage />} />
        <Route path="deliverables" element={<DeliverablesPage />} />
        <Route path="deliverables/:id" element={<DeliverableReviewPage />} />
        <Route path="approvals" element={<ApprovalsPage />} />
        <Route path="requests" element={<RequestsPage />} />
        <Route path="requests/:id" element={<RequestDetailPage />} />
        <Route path="my-requests" element={<Only roles={['ADMIN', 'TEAM']}><MyRequestsPage /></Only>} />
        <Route path="complaints" element={<Only roles={['ADMIN', 'TEAM']}><ComplaintsPage /></Only>} />
        <Route path="leads" element={<Only roles={['ADMIN', 'TEAM']}><LeadsPage /></Only>} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="files" element={<FilesPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="team-chat" element={<Only roles={['ADMIN', 'TEAM']}><TeamChatPage /></Only>} />
        <Route path="menu" element={<MenuPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="welcome" element={<Only roles={['CLIENT']}><IntakePage /></Only>} />
        <Route path="audit-log" element={<Only roles={['ADMIN']}><AuditLogPage /></Only>} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
    </BrandingProvider>
  );
}
