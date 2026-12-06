// catalogChat: محادثة مباشرة بين العميل ومدير الحساب.
import type { catalogChatEn } from './catalogChat.en';

export const catalogChatAr: Record<keyof typeof catalogChatEn, string> = {
  'nav.chat': 'المحادثة',
  'chat.title': 'المحادثة', 'chat.subtitleClient': 'تواصل مع فريق الوكالة مباشرة.', 'chat.subtitleStaff': 'محادثاتك مع العملاء.',
  'chat.withAgency': 'فريق الوكالة', 'chat.accountManager': 'مدير الحساب', 'chat.noAccountManager': 'سيرد فريقنا هنا',
  'chat.search': 'ابحث عن عميل…', 'chat.noConversations': 'لا يوجد عملاء للمحادثة', 'chat.noMessagesYet': 'لا توجد رسائل بعد',
  'chat.pick': 'اختر محادثة', 'chat.pickHint': 'اختر عميلًا من القائمة لعرض الرسائل.',
  'chat.empty': 'ابدأ المحادثة 👋', 'chat.emptyHint': 'الرسائل التي ترسلها هنا تصل مباشرة إلى الطرف الآخر.',
  'chat.placeholder': 'اكتب رسالة…', 'chat.send': 'إرسال', 'chat.attach': 'إرفاق ملف', 'chat.removeFile': 'إزالة الملف',
  'chat.hint': 'Enter للإرسال · Shift+Enter لسطر جديد', 'chat.loadOlder': 'عرض الرسائل الأقدم', 'chat.you': 'أنت',
  'chat.attachment': 'مرفق', 'chat.today': 'اليوم', 'chat.yesterday': 'أمس', 'chat.back': 'رجوع', 'chat.unread': '{n} غير مقروءة',
  'chat.client': 'العميل', 'chat.sendFailed': 'تعذر إرسال الرسالة',
  'notif.CHAT_MESSAGE': 'أرسل {sender} رسالة في المحادثة ({client}): {preview}',
};
