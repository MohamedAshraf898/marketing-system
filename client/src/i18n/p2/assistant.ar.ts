import type { assistantEn } from './assistant.en';

export const assistantAr: Record<keyof typeof assistantEn, string> = {
  'assistant.title': 'OG Agent', 'assistant.button': 'اسأل OG Agent', 'assistant.open': 'اسأل OG Agent عن حسابك', 'assistant.subtitle': 'إجابات من بيانات حسابك',
  'assistant.hello': 'أهلًا بك! أنا OG Agent. اسألني عن طلباتك ومواعيدها، أو إعلاناتك ومبيعاتك، أو أي شيء في حسابك، واكتب بطريقتك.', 'assistant.placeholder': 'اكتب سؤالك…',
  'assistant.send': 'إرسال السؤال', 'assistant.thinking': 'أقرأ بياناتك…', 'assistant.clear': 'ابدأ من جديد', 'assistant.note': 'إجابات تلقائية من بيانات البورتال. للقرارات، تحدّث مع مدير حسابك.',
  'assistant.pdf': 'حفظ PDF',
  'assistant.staff.open': 'اسأل OG Agent عن الشغل', 'assistant.staff.subtitle': 'إجابات من بيانات السيستم', 'assistant.staff.hello': 'أهلًا! أنا OG Agent. اسألني عن العملاء أو المهام أو الفريق أو الليدز أو الأرقام، بالعربي أو الإنجليزي أو الفرانكو.',
  'assistant.staff.note': 'إجابات تلقائية من بيانات السيستم، حسب صلاحياتك.',
};
