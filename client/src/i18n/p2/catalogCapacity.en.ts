// English strings of the 'catalogCapacity' feature group (work types, pieces capacity, job book).
export const catalogCapacityEn = {
  'nav.jobBook': 'My job book',

  'workType.REEL': 'Reel', 'workType.STATIC': 'Static', 'workType.CAROUSEL': 'Carousel', 'workType.SHOPIFY_STORE': 'Shopify store',
  'workType.LANDING_PAGE': 'Landing page', 'workType.PAGE_EDIT': 'Page edit', 'workType.CONTENT_PLAN': 'Content plan', 'workType.FREE_AUDIT': 'Free Audit',
  'cat.workType': 'Work type', 'cat.reelShort': 'Reel under 1 minute (1 hour)', 'cat.reelLong': 'Reel over 1 minute (2 hours)', 'cat.estimateFromTemplate': 'Estimated time: {h}', 'cat.oneHour': '1 hour', 'cat.twoHours': '2 hours', 'cat.nHours': '{n} hours', 'cat.noWorkType': 'Not set', 'cat.units': 'Pieces', 'cat.unitsHint': 'Each piece counts as one task for the person doing it (2 videos = 2).', 'cat.unitsAsk': 'How many pieces? (2 videos = 2)', 'cat.countsAs': 'Tasks counted for the employee: {n}', 'cat.pieceLess': 'One piece less', 'cat.pieceMore': 'One piece more',
  'cat.defaultReviewer': 'Default reviewer', 'cat.noReviewer': 'No reviewer', 'cat.secondReviewer': 'Second reviewer', 'cat.secondReviewerHint': 'Reviews after the first one approves (e.g. content creator first, then the account manager)',
  'cat.addStandard': 'Add the 9 standard templates', 'cat.standardAdded': '{n} standard templates added', 'cat.standardNone': 'All 9 standard templates already exist',

  'cat.pieces': 'Pieces', 'cat.piecesOfTarget': '{used} / {target} pieces', 'cat.piecesNoTarget': '{used} pieces · no target', 'cat.piecesHint': 'Pieces due in the period (a task counts for its pieces, 1 when not set) against the weekly pieces target.',

  'jobBook.title': 'Job book', 'jobBook.mine': 'My job book', 'jobBook.subtitle': 'Your role, responsibilities, target and this month\'s balance.',
  'jobBook.member': 'Team member', 'jobBook.pickMember': 'Choose a team member', 'jobBook.roles': 'Job roles', 'jobBook.noRoles': 'No job role set yet.',
  'jobBook.responsibilities': 'Responsibilities', 'jobBook.roleResponsibilities': 'Of the role ({role})', 'jobBook.personalResponsibilities': 'Personal', 'jobBook.noResponsibilities': 'No responsibilities written yet.',
  'jobBook.weeklyTarget': 'Weekly target', 'jobBook.targetValue': '{n} {unit} a week', 'jobBook.noTarget': 'No target', 'jobBook.targetPersonal': 'Personal target', 'jobBook.targetRole': 'Target of the job role',
  'jobBook.thisWeek': 'This week', 'jobBook.schedule': 'Approved working hours', 'jobBook.days': 'Days', 'jobBook.hours': 'Hours', 'jobBook.break': 'Break: {n} min', 'jobBook.noSchedule': 'No work schedule set.',
  'jobBook.month': 'This month\'s balance', 'jobBook.piecesDone': 'Pieces delivered', 'jobBook.monthlyTarget': 'Monthly target', 'jobBook.hoursWorked': 'Hours worked (attendance)', 'jobBook.hoursLogged': 'Hours logged (timer)', 'jobBook.leaveTaken': 'Leave days',
  'jobBook.email': 'Email me a copy', 'jobBook.emailMember': 'Email a copy to the member', 'jobBook.emailed': 'Job book sent by email', 'jobBook.unit': 'pieces',

  'jobProfiles.title': 'Job book (by job role)', 'jobProfiles.subtitle': 'Responsibilities and the target of each job role. A member\'s personal target (Users) overrides the role\'s.',
  'jobProfiles.responsibilities': 'Responsibilities', 'jobProfiles.onePerLine': 'One per line', 'jobProfiles.weeklyTarget': 'Weekly pieces target', 'jobProfiles.weeklyTargetHint': '0 = no pieces target',
  'jobProfiles.unitLabel': 'Unit label', 'jobProfiles.unitLabelHint': 'What a piece is, e.g. reels, designs, pages', 'jobProfiles.saved': 'Job role saved',

  'user.responsibilities': 'Personal responsibilities', 'user.responsibilitiesHint': 'Added to the job role\'s responsibilities in the job book.',
  'user.weeklyUnitsTarget': 'Personal weekly pieces target', 'user.weeklyUnitsTargetHint': 'Empty = the job role\'s target.',

  'targetKind.PIECES': 'Pieces', 'targetKind.ACCOUNTS': 'Accounts', 'targetKind.SITES': 'Sites',
  'targetPeriod.DAILY': 'A day', 'targetPeriod.WEEKLY': 'A week', 'targetPeriod.MONTHLY': 'A month',
  'jobBook.target': 'Target', 'jobBook.targetPer.DAILY': '{n} {unit} a day', 'jobBook.targetPer.WEEKLY': '{n} {unit} a week', 'jobBook.targetPer.MONTHLY': '{n} {unit} a month',
  'jobBook.kindUnit.PIECES': 'pieces', 'jobBook.kindUnit.ACCOUNTS': 'accounts', 'jobBook.kindUnit.SITES': 'sites',
  'jobBook.done.PIECES': 'Pieces delivered', 'jobBook.done.ACCOUNTS': 'Accounts now', 'jobBook.done.SITES': 'Sites delivered',
  'jobBook.monthlyByHand': 'Monthly target set by hand', 'jobBook.monthlyOnWorkDays': 'A month = {n} working days',
  'jobProfiles.target': 'Target', 'jobProfiles.targetHint': '0 = no target', 'jobProfiles.targetKind': 'Counts', 'jobProfiles.targetPeriod': 'Per',
  'jobProfiles.monthlyTarget': 'Monthly target (by hand)', 'jobProfiles.monthlyTargetHint': 'Empty = worked out on working days only',
  'user.target': 'Personal target', 'user.targetHint': 'Empty = the job role\'s target.', 'user.sameAsRole': 'Same as the job role',

  'notif.CAPACITY_LOW': '{name} has only {pieces} of {target} pieces planned this week ({percent}%).',
  'auditAction.JOB_PROFILE_UPDATED': 'Job role book updated', 'auditAction.JOB_BOOK_EMAILED': 'Job book emailed', 'auditEntity.job_profile': 'Job role book',
  'error.EMAIL_FAILED': 'The email could not be sent. Please try again later.',
  'error.EMAIL_NOT_CONFIGURED': 'Email is not set up yet (RESEND_API_KEY and MAIL_FROM are missing).',
} as const;
