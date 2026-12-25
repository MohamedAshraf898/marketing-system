import { Router } from 'express';
import { authRouter, meRouter } from '../auth/routes';
import { accountingRouter } from './accounting';
import { accountManagerRouter } from './accountManager';
import { activityRouter } from './activity';
import { analyticsRouter } from './analytics';
import { approvalsRouter } from './approvals';
import { assistantRouter } from './assistant';
import { attendanceRouter } from './attendance';
import { auditLogsRouter } from './auditLogs';
import { brandingRouter } from './branding';
import { calendarRouter } from './calendar';
import { campaignsRouter } from './campaigns';
import { chatRouter } from './chat';
import { teamChatRouter } from './teamChat';
import { clientsRouter } from './clients';
import { clientTasksRouter } from './clientTasks';
import { clientContactsRouter, contactsRouter } from './contacts';
import { contentRouter } from './content';
import { contractsRouter } from './contracts';
import { dashboardRouter } from './dashboard';
import { deliverablesRouter } from './deliverables';
import { filesRouter } from './files';
import { clientNotesRouter, internalNotesRouter } from './internalNotes';
import { invoicesRouter } from './invoices';
import { nomodRouter, serviceItemsRouter, serviceOrdersRouter } from './catalog';
import { leaveRouter } from './leave';
import { lateAppealsRouter } from './lateAppeals';
import { metaRouter } from './meta';
import { shopifyRouter } from './shopify';
import { portalRouter, profitRouter } from './portal';
import { notificationsRouter } from './notifications';
import { clientOnboardingRouter, onboardingRouter } from './onboarding';
import { performanceRouter } from './performance';
import { permissionsRouter } from './permissions';
import { projectsRouter } from './projects';
import { reportsRouter } from './reports';
import { requestsRouter } from './requests';
import { staffRequestsRouter } from './staffRequests';
import { complaintsRouter } from './complaints';
import { leadsRouter } from './leadsAdmin';
import { intakeRouter } from './intake';
import { searchRouter } from './search';
import { tasksRouter } from './tasks';
import { teamReportsRouter } from './teamReports';
import { spacesRouter, taskFieldsRouter, taskTagsRouter } from './taskSetup';
import { taskAutomationsRouter, taskTemplatesRouter } from './taskTemplates';
import { timeRouter } from './time';
import { teamMembersRouter, usersRouter } from './users';
import { workloadRouter } from './workload';
import { jobBookRouter, jobProfilesRouter } from './jobBook';
import { holidaysRouter, workSchedulesRouter } from './workSchedules';

export const api = Router();

api.get('/health', (_req, res) => res.json({ ok: true }));
api.use('/auth', authRouter);
api.use('/branding', brandingRouter); // GET is public (login page); write routes authenticate themselves
api.use('/me', meRouter);
api.use('/dashboard', dashboardRouter);

// CRM
api.use('/clients', clientsRouter);
api.use('/clients/:clientId/contacts', clientContactsRouter);
api.use('/clients/:clientId/onboarding', clientOnboardingRouter);
api.use('/clients/:clientId/internal-notes', clientNotesRouter);
api.use('/contacts', contactsRouter);
api.use('/onboarding', onboardingRouter);
api.use('/internal-notes', internalNotesRouter);
api.use('/activity', activityRouter);

// people
api.use('/users', usersRouter);
api.use('/team-members', teamMembersRouter);
api.use('/permissions', permissionsRouter);

// work
api.use('/projects', projectsRouter);
api.use('/tasks', tasksRouter);
api.use('/spaces', spacesRouter);
api.use('/task-fields', taskFieldsRouter);
api.use('/task-tags', taskTagsRouter);
api.use('/task-templates', taskTemplatesRouter);
api.use('/task-automations', taskAutomationsRouter);
api.use('/client-tasks', clientTasksRouter);
api.use('/time', timeRouter);
api.use('/workload', workloadRouter);
api.use('/job-profiles', jobProfilesRouter);
api.use('/job-book', jobBookRouter);
api.use('/team-reports', teamReportsRouter);
api.use('/account-manager', accountManagerRouter);
api.use('/campaigns', campaignsRouter);
api.use('/content', contentRouter);
api.use('/deliverables', deliverablesRouter);
api.use('/approvals', approvalsRouter);
api.use('/requests', requestsRouter);
api.use('/staff-requests', staffRequestsRouter);
api.use('/complaints', complaintsRouter);
api.use('/leads', leadsRouter); // website leads (client machine): stages, messages, follow-ups
api.use('/files', filesRouter);
api.use('/meta', metaRouter);
api.use('/shopify', shopifyRouter);
api.use('/portal', portalRouter);
api.use('/intake', intakeRouter); // the registration form a new client fills after paying
api.use('/profit', profitRouter);
api.use('/accounting', accountingRouter);
api.use('/team-performance', performanceRouter);

// attendance
api.use('/attendance', attendanceRouter);
api.use('/leave', leaveRouter);
api.use('/late-appeals', lateAppealsRouter);
api.use('/work-schedules', workSchedulesRouter);
api.use('/holidays', holidaysRouter);

// money
api.use('/contracts', contractsRouter);
api.use('/invoices', invoicesRouter);
api.use('/service-items', serviceItemsRouter);
api.use('/service-orders', serviceOrdersRouter);
api.use('/nomod', nomodRouter); // payment webhook: no session, signature-checked

// insight
api.use('/reports', reportsRouter);
api.use('/analytics', analyticsRouter);
api.use('/search', searchRouter);
api.use('/calendar', calendarRouter);
api.use('/notifications', notificationsRouter);
api.use('/assistant', assistantRouter); // the client portal's question box
api.use('/chat', chatRouter); // catalogChat: client <-> agency chat
api.use('/team-chat', teamChatRouter); // teamChat: internal staff chat (groups + DMs)
api.use('/audit-logs', auditLogsRouter);

// unknown API routes -> JSON 404 (never the SPA HTML)
api.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested item was not found.' } }));
