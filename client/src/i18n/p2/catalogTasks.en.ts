// Executor task flow: "Received", "Deliver", today's counter, the not-received alert and the executor menu.
export const catalogTasksEn = {
  'nav.myRequests': 'My requests', 'nav.notifications': 'Notifications', 'nav.section.more': 'More',
  'tasks.received': 'Received', 'tasks.notReceived': 'Not received yet', 'tasks.receive': 'Received', 'tasks.receiveHint': 'Confirm you saw this task and took it',
  'tasks.receivedToast': 'Marked as received', 'tasks.receivedOn': 'Received {when}',
  'tasks.deliver': 'Deliver', 'tasks.deliverHint': 'Hand the work in: it goes to review when the task has a reviewer, otherwise it is completed',
  'tasks.deliveredReview': 'Sent for review', 'tasks.deliveredDone': 'Delivered',
  'tasks.today.title': "Today's tasks", 'tasks.today.progress': '{done} of {total}', 'tasks.today.hint': 'Done / due today',
  'tasks.kpi.received': 'Received', 'tasks.kpi.notReceived': 'Not received yet',
  'tasks.act.received': 'marked the task as received',
  'auditAction.TASK_RECEIVED': 'Task received', 'auditAction.TASK_MOVED': 'Task moved', 'auditAction.TASK_REVIEW_PASSED': 'First review passed',
  'tasks.act.moved': 'moved it from {from} to {to}', 'tasks.act.reviewPassed': 'approved the first review; it went on to the second reviewer',
  'tasks.dueTime': 'Due time', 'tasks.dueTimeDefault': 'No hour set: due at 6:00 PM',
  'tasks.pickProjectToMove': 'Pick this client\'s project to move the task here',
  'notif.TASK_RECEIVED': '{by} received "{title}"',
  'notif.TASK_NOT_RECEIVED': '"{title}" was assigned to {assignee} more than 4 hours ago and is still not received',
};
