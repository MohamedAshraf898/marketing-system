// teamChat: شات داخلي للفريق (مجموعات + رسائل مباشرة).
import type { teamChatEn } from './teamChat.en';

export const teamChatAr: Record<keyof typeof teamChatEn, string> = {
  'nav.teamChat': 'شات الفريق',
  'teamChat.title': 'شات الفريق', 'teamChat.subtitle': 'اتكلم مع زملائك في مجموعات أو رسائل خاصة.',
  'teamChat.search': 'ابحث في المحادثات…', 'teamChat.newGroup': 'مجموعة جديدة', 'teamChat.newMessage': 'رسالة جديدة',
  'teamChat.groups': 'المجموعات', 'teamChat.directs': 'الرسائل المباشرة', 'teamChat.noChannels': 'لا توجد محادثات بعد',
  'teamChat.noChannelsHint': 'ابدأ مجموعة أو ابعت رسالة مباشرة لأي زميل.', 'teamChat.noMatches': 'لا توجد نتائج مطابقة',
  'teamChat.noMessagesYet': 'لا توجد رسائل بعد', 'teamChat.pick': 'اختر محادثة', 'teamChat.pickHint': 'اختر مجموعة أو زميلًا من القائمة.',
  'teamChat.empty': 'ابدأ الكلام 👋', 'teamChat.emptyHint': 'اكتب @ عشان تشير لحد.',
  'teamChat.placeholder': 'اكتب رسالة… (@ للإشارة)', 'teamChat.hint': 'Enter للإرسال · Shift+Enter لسطر جديد · @ للإشارة',
  'teamChat.you': 'أنت', 'teamChat.deleted': 'تم حذف هذه الرسالة', 'teamChat.edited': 'معدّلة',
  'teamChat.editMessage': 'تعديل الرسالة', 'teamChat.deleteMessage': 'حذف الرسالة', 'teamChat.deleteMessageConfirm': 'حذف هذه الرسالة عند الجميع؟',
  'teamChat.members': '{n} أعضاء', 'teamChat.membersTitle': 'الأعضاء', 'teamChat.details': 'تفاصيل المحادثة', 'teamChat.admin': 'مشرف المجموعة',
  'teamChat.addMembers': 'إضافة أعضاء', 'teamChat.removeMember': 'إزالة من المجموعة', 'teamChat.leave': 'مغادرة المجموعة',
  'teamChat.leaveConfirm': 'مغادرة "{name}"؟ لن تظهر لك رسائلها بعد ذلك.', 'teamChat.deleteGroup': 'حذف المجموعة',
  'teamChat.deleteGroupConfirm': 'حذف "{name}" وكل رسائلها عند الجميع؟ لا يمكن التراجع عن ذلك.',
  'teamChat.rename': 'تعديل الاسم والوصف', 'teamChat.groupName': 'اسم المجموعة', 'teamChat.groupDescription': 'الوصف (اختياري)',
  'teamChat.pickMembers': 'الأعضاء', 'teamChat.searchPeople': 'ابحث عن زميل…', 'teamChat.noPeople': 'لا يوجد أحد',
  'teamChat.createGroup': 'إنشاء المجموعة', 'teamChat.startChat': 'اختر زميلًا لمراسلته', 'teamChat.selected': 'تم اختيار {n}',
  'teamChat.mentionAll': 'تنبيه كل أعضاء المجموعة', 'teamChat.sendFailed': 'تعذر إرسال الرسالة',
  'teamChat.inactive': 'غير نشط', 'teamChat.directWith': 'رسالة مباشرة', 'teamChat.unread': '{n} غير مقروءة',
  'teamChat.attach': 'إرفاق ملف', 'teamChat.removeFile': 'إزالة الملف', 'teamChat.voiceMessage': '🎤 رسالة صوتية',
  'notif.TEAM_CHAT_MENTION': 'أشار إليك {sender} في {channel}: {preview}',
  'notif.TEAM_CHAT_DM': 'أرسل لك {sender} رسالة: {preview}',
};
