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
  'chat.voiceMessage': '🎤 رسالة صوتية', 'chat.voice.record': 'تسجيل رسالة صوتية', 'chat.voice.recording': 'جارٍ التسجيل…',
  'chat.voice.cancel': 'إلغاء التسجيل', 'chat.voice.send': 'إرسال الرسالة الصوتية', 'chat.voice.sending': 'جارٍ الإرسال…',
  'chat.voice.max': 'الحد {n} دقائق', 'chat.voice.play': 'تشغيل', 'chat.voice.pause': 'إيقاف مؤقت', 'chat.voice.speed': 'سرعة التشغيل',
  'chat.voice.progress': 'تقدم الرسالة الصوتية', 'chat.voice.tooShort': 'التسجيل قصير جدًا',
  'chat.voice.denied': 'الوصول إلى الميكروفون محظور. اسمح باستخدام الميكروفون لهذا الموقع من إعدادات المتصفح ثم حاول مرة أخرى.',
  'chat.voice.noMic': 'لم يتم العثور على ميكروفون في هذا الجهاز.',
  'chat.voice.unsupported': 'تسجيل الصوت غير مدعوم في هذا المتصفح.',
  'chat.voice.failed': 'تعذر بدء التسجيل.', 'chat.voice.loadFailed': 'تعذر تشغيل هذه الرسالة الصوتية.',
  'notif.CHAT_MESSAGE': 'أرسل {sender} رسالة في المحادثة ({client}): {preview}',
};
