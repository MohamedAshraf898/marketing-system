import type { teamDaysEn } from './teamDays.en';

// Arabic strings of the team board (who is free today and tomorrow).
export const teamDaysAr: Record<keyof typeof teamDaysEn, string> = {
  'days.tab': 'النهارده وبكرة', 'days.tabWeek': 'الأسبوع والشهر',
  'days.today': 'النهارده', 'days.tomorrow': 'بكرة',
  'days.subtitle': 'مين فاضي ومين مليان، من الساعات المقدَّرة لتاسكاته. اللي عنده مكان أكتر بييجي الأول.',
  'days.state.FREE': 'فاضي', 'days.state.ROOM': 'عنده مكان', 'days.state.FULL': 'مليان', 'days.state.OVER': 'فوق طاقته', 'days.state.OFF': 'مش شغال',
  'days.off.WEEKEND': 'إجازة أسبوعية', 'days.off.HOLIDAY': 'إجازة رسمية', 'days.off.LEAVE': 'في إجازة',
  'days.hoursOf': '{h} من {cap} ساعة', 'days.freeHours': 'فاضي {h} ساعة', 'days.noTasks': 'مفيش تاسكات',
  'days.overdue': '{n} متأخرة', 'days.noEstimate': '{n} من غير وقت مقدَّر',
  'days.count': '{n} {day}', 'days.member': 'عضو الفريق',
  'days.howTitle': 'بنحسبها إزاي',
  'days.how': 'الساعات = الوقت المقدَّر الباقي من التاسكات المفتوحة اللي معادها اليوم ده (التاسكات المتأخرة بتتحسب على النهارده). التاسك المشتركة بتتقسم على الناس اللي فيها. مليان = 75% من اليوم أو أكتر. التاسكات اللي من غير وقت مقدَّر مش داخلة في الساعات، فحط لها وقت.',
  'days.empty': 'مفيش حد يظهر', 'days.emptyHint': 'بتشوف الناس اللي شغالين على عملائك.',
  'days.tasksOf': 'التاسكات المستحقة', 'days.dueOnOff': 'عليه {n} تاسك مستحقة', 'days.none': 'مفيش حاجة مستحقة',
};
