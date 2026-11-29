// English strings of phase 4: job roles, Meta automation, accounting, team performance.
// Enum label groups: jobRole.*, expenseCategory.*, perf.flag.*, perf.flagShort.*.
export const phase4En = {
  'common.noneOption': 'None',

  // ── navigation ──
  'nav.meta': 'Meta (FB & IG)', 'nav.accounting': 'Accounting', 'nav.performance': 'Performance',

  // ── job roles ──
  'jobRole.label': 'Job role', 'jobRole.hint': 'Decides their home screen, menu and default permissions.',
  'jobRole.OPERATIONS_MANAGER': 'Operations manager', 'jobRole.ACCOUNT_MANAGER': 'Account manager', 'jobRole.WEB_DEVELOPER': 'Web developer',
  'jobRole.DESIGNER': 'Designer', 'jobRole.CONTENT_CREATOR': 'Content creator', 'jobRole.ACCOUNTANT': 'Accountant', 'jobRole.VIDEO_EDITOR': 'Video editor',
  'jobRole.desc.OPERATIONS_MANAGER': 'Team performance, workload, attendance', 'jobRole.desc.ACCOUNT_MANAGER': 'Clients, campaigns, Meta, approvals',
  'jobRole.desc.WEB_DEVELOPER': 'Tasks, requests, files', 'jobRole.desc.DESIGNER': 'Tasks, designs, approvals',
  'jobRole.desc.CONTENT_CREATOR': 'Content calendar, posts, Meta stats', 'jobRole.desc.ACCOUNTANT': 'Invoices, expenses, budgets, profit',
  'jobRole.desc.VIDEO_EDITOR': 'Tasks, videos, approvals',
  'user.jobTitle': 'Job title', 'user.monthlySalary': 'Monthly salary', 'user.monthlySalaryHint': 'Private. Used for salaries and team cost per client.',

  // ── home ──
  'dash.meta': 'Meta - last 30 days', 'dash.accounting': 'This month', 'dash.performance': 'Team performance - last 30 days',
  'dash.roleSubtitle.OPERATIONS_MANAGER': 'How the team is doing today', 'dash.roleSubtitle.ACCOUNT_MANAGER': 'Your clients, campaigns and approvals',
  'dash.roleSubtitle.WEB_DEVELOPER': 'Your tasks and requests', 'dash.roleSubtitle.DESIGNER': 'Your designs and what needs review',
  'dash.roleSubtitle.CONTENT_CREATOR': 'Your content calendar and how posts perform', 'dash.roleSubtitle.ACCOUNTANT': 'Money in, money out, budgets',
  'dash.roleSubtitle.VIDEO_EDITOR': 'Your videos and what needs review',

  // ── Meta ──
  'meta.title': 'Meta - Facebook & Instagram', 'meta.subtitle': 'Ads, Page and Instagram results, pulled from Meta automatically.',
  'meta.subtitleClient': 'Your ads and social media results, updated automatically.',
  'meta.tab.results': 'Results', 'meta.tab.setup': 'Setup',
  'meta.allClients': 'All clients', 'meta.lastSync': 'Updated {when}', 'meta.neverSynced': 'Not synced yet', 'meta.syncErrors': '{n} with errors',
  'meta.syncNow': 'Sync now', 'meta.syncAll': 'Sync all now', 'meta.synced': 'Sync finished',
  'meta.notLinked': 'No Meta accounts linked yet', 'meta.notLinkedClient': 'Your agency has not connected your Meta accounts yet.',
  'meta.notLinkedStaff': 'Open Setup to connect Meta and link each client to its ad account, Page and Instagram.',
  'meta.adsTitle': 'Ads', 'meta.results': 'Results', 'meta.costPerResult': 'Cost per result', 'meta.vsPrevious': 'vs previous',
  'meta.spendAndResults': 'Daily ad spend', 'meta.topCampaigns': 'Top campaigns', 'meta.noAds': 'No ad results in this period',
  'meta.followers': 'followers', 'meta.reach': 'Reach', 'meta.engagement': 'Engagement', 'meta.profileViews': 'Profile views',
  'meta.channelNotLinked': 'Not linked', 'meta.topPosts': 'Best posts (last 90 days)', 'meta.openPost': 'Open post',
  'meta.connected': 'Meta connected', 'meta.disconnected': 'Meta disconnected', 'meta.connectedAs': 'Connected as {name}', 'meta.notConnected': 'Meta is not connected',
  'meta.tokenEnding': 'Token ending in …{hint}', 'meta.connectHint': 'Paste a Meta Business system user token to start the automatic sync.',
  'meta.missingScopes': 'Missing permissions: {list}. Some numbers will not sync.',
  'meta.disconnect': 'Disconnect', 'meta.disconnectConfirm': 'The automatic sync stops. Numbers already pulled stay in the system.',
  'meta.token': 'System user access token', 'meta.replaceToken': 'Replace token', 'meta.connect': 'Connect', 'meta.update': 'Update',
  'meta.howTo.title': 'How to get the token (once, about 5 minutes)',
  'meta.howTo.1': 'Open business.facebook.com → Settings → Users → System users, and add a system user (Admin).',
  'meta.howTo.2': 'Click "Assign assets" and give it every client ad account, Page and Instagram account you manage.',
  'meta.howTo.3': 'Click "Generate token", choose your Meta app, and set the token to never expire.',
  'meta.howTo.4': 'Tick: ads_read, pages_show_list, pages_read_engagement, read_insights, instagram_basic, instagram_manage_insights, business_management.',
  'meta.howTo.5': 'Copy the token, paste it here and press Connect. Then link each client below.',
  'meta.links.title': 'Client accounts', 'meta.links.subtitle': 'Which ad account, Page and Instagram belong to each client. Synced every few hours.',
  'meta.links.none': 'Not linked', 'meta.links.edit': 'Link', 'meta.links.editTitle': 'Link Meta accounts - {client}',
  'meta.links.editHint': 'Only accounts shared with the connected system user are listed.', 'meta.links.saveAndSync': 'Save and sync', 'meta.links.saved': 'Linked - first sync done',
  'meta.adAccount': 'Ad account', 'meta.facebookPage': 'Facebook Page', 'meta.instagramAccount': 'Instagram account', 'meta.inactive': 'inactive',
  'meta.noInstagram': 'No Instagram business account is connected to the shared Pages.',

  // ── accounting ──
  'acc.title': 'Accounting', 'acc.subtitle': 'Revenue, expenses, ad budgets and profit per client.', 'acc.month': 'Month',
  'acc.tab.overview': 'Profit', 'acc.tab.expenses': 'Expenses', 'acc.tab.budgets': 'Ad budgets',
  'acc.revenue': 'Revenue', 'acc.revenueHint': 'Invoices issued (before tax)', 'acc.collected': 'Collected', 'acc.expenses': 'Expenses', 'acc.net': 'Net',
  'acc.marginHint': '{n}% margin', 'acc.trend': 'Last 6 months', 'acc.byCategory': 'Expenses by category',
  'acc.profitPerClient': 'Profit per client', 'acc.profitHint': 'Revenue minus direct costs and the tracked time of the team.',
  'acc.directCosts': 'Direct costs', 'acc.teamCost': 'Team time', 'acc.hoursTracked': '{h} hours tracked', 'acc.profit': 'Profit', 'acc.margin': 'Margin',
  'acc.noProfitData': 'No invoices, expenses or tracked time this month',
  'acc.allCategories': 'All categories', 'acc.total': 'Total', 'acc.addSalaries': 'Add this month\'s salaries', 'acc.salariesDone': 'Salaries added',
  'acc.newExpense': 'New expense', 'acc.editExpense': 'Edit expense', 'acc.deleteExpense': 'Delete expense', 'acc.expenseSaved': 'Expense saved', 'acc.expenseDeleted': 'Expense deleted',
  'acc.noExpenses': 'No expenses yet', 'acc.noExpensesHint': 'Add expenses, or add this month\'s salaries in one click.',
  'acc.description': 'Description', 'acc.category': 'Category', 'acc.amount': 'Amount', 'acc.vendor': 'Paid to',
  'acc.forClient': 'Client', 'acc.forClientHint': 'Pick a client when this cost belongs to them.', 'acc.agencyWide': 'Agency (no client)', 'acc.forMember': 'Team member',
  'acc.budgetsTitle': 'Monthly ad budgets', 'acc.budgetsHint': 'Compared with the ad spend of all platforms (Meta is pulled automatically). {pct}% of the month has passed. Alerts at 80% and 100%.',
  'acc.budget': 'Budget', 'acc.budgetSaved': 'Budget saved', 'acc.spentOf': '{spent} of {budget}', 'acc.fastPace': 'spending fast',
  'expenseCategory.SALARY': 'Salaries', 'expenseCategory.FREELANCER': 'Freelancers', 'expenseCategory.SOFTWARE': 'Software & tools', 'expenseCategory.AD_SPEND': 'Ad spend',
  'expenseCategory.RENT': 'Rent & office', 'expenseCategory.EQUIPMENT': 'Equipment', 'expenseCategory.MARKETING': 'Agency marketing', 'expenseCategory.TAX': 'Taxes & fees', 'expenseCategory.OTHER': 'Other',

  // ── performance ──
  'perf.title': 'Team performance', 'perf.subtitle': 'Tasks, deadlines, hours and attendance for every team member.', 'perf.lastDays': '{n} days',
  'perf.people': 'Team members', 'perf.completed': 'Done', 'perf.onTime': 'On time', 'perf.overdue': 'Overdue', 'perf.needsAttention': 'Need attention',
  'perf.allRoles': 'All job roles', 'perf.onlyAttention': 'Only people who need attention', 'perf.allGood': 'Nobody needs attention right now', 'perf.empty': 'No team members',
  'perf.onTrack': 'On track', 'perf.flagCount': '{n} to check', 'perf.hours': '{h} h of {cap} h', 'perf.daysWorked': '{n} days worked',
  'perf.lateDays': '{n} late', 'perf.absentDays': '{n} absent', 'perf.revisions': '{pct} sent back by clients',
  'perf.rulesNote': 'Flags use simple rules: 3+ overdue tasks, under 70% on time, 3+ late days, 2+ absences, hours under 50% or over 115% of capacity, or more than half of deliverables sent back.',
  'perf.flag.overdue': 'Has 3 or more overdue tasks', 'perf.flag.onTime': 'Less than 70% of tasks finished on time', 'perf.flag.late': 'Late 3 or more days',
  'perf.flag.absent': 'Absent 2 or more days', 'perf.flag.underloaded': 'Logged less than half of their hours', 'perf.flag.overloaded': 'Working well above capacity',
  'perf.flag.revisions': 'Clients send back most of their work',
  'perf.flagShort.overdue': 'overdue', 'perf.flagShort.onTime': 'late delivery', 'perf.flagShort.late': 'late arrivals', 'perf.flagShort.absent': 'absences',
  'perf.flagShort.underloaded': 'low hours', 'perf.flagShort.overloaded': 'overloaded', 'perf.flagShort.revisions': 'revisions',

  // ── notifications / audit ──
  'notif.AD_BUDGET_WARNING': '{client} has used {percent}% of this month\'s ad budget',
  'notif.AD_BUDGET_EXCEEDED': '{client} went over this month\'s ad budget ({percent}%)',
  'auditAction.META_CONNECTED': 'Meta connected', 'auditAction.META_DISCONNECTED': 'Meta disconnected', 'auditAction.META_LINKED': 'Meta accounts linked',
  'auditAction.META_SYNCED': 'Meta synced', 'auditAction.EXPENSE_CREATED': 'Expense added', 'auditAction.EXPENSE_UPDATED': 'Expense updated',
  'auditAction.EXPENSE_DELETED': 'Expense deleted', 'auditAction.SALARIES_GENERATED': 'Salaries added', 'auditAction.AD_BUDGET_SET': 'Ad budget set',
  // ── permission labels ──
  'admin.permGroup.meta': 'Meta (Facebook & Instagram)', 'admin.permGroup.performance': 'Team performance',
  'admin.perm.expenses.view': 'View expenses', 'admin.perm.expenses.manage': 'Add and edit expenses',
  'admin.perm.budgets.manage': 'Set client ad budgets', 'admin.perm.profit.view': 'View profit and accounting',
  'admin.perm.meta.view': 'View Meta results', 'admin.perm.meta.manage': 'Link Meta accounts and sync',
  'admin.perm.performance.view': 'View team performance',
  'auditEntity.meta': 'Meta connection', 'auditEntity.expense': 'Expense',
};
