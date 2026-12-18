export type CommandHintArea = 'inventory' | 'contacts' | 'calendar' | 'general';

export interface CommandHintCopy {
  heading: string;
  note: string;
  hints: string[];
}

type HintLanguage = 'en' | 'hi';

const HINTS: Record<HintLanguage, Record<CommandHintArea, string[]>> = {
  en: {
    inventory: [
      'Add a 3 BHK flat in HSR Layout for 1.2 crore',
      'Change the BTM property price to 85 lakh',
      'Mark the Whitefield villa as sold',
    ],
    contacts: [
      'Add contact Ramesh Kumar 98450 12345, buyer',
      "Set Suresh's budget to 1 to 1.5 crore",
      'Mark Priya as a buyer',
    ],
    calendar: [
      'Site visit with Ramesh tomorrow at 5 pm',
      'Remind me to call Suresh on Monday at 11 am',
      'Meeting with the HSR owner on Friday at 4 pm',
    ],
    general: [
      'Site visit with Ramesh tomorrow at 5 pm',
      'Change the BTM property price to 85 lakh',
      'Add contact Ramesh Kumar 98450 12345, buyer',
    ],
  },
  hi: {
    inventory: [
      'HSR Layout में 3 BHK फ्लैट 1.2 करोड़ में जोड़ो',
      'BTM वाली प्रॉपर्टी का दाम 85 लाख कर दो',
      'Whitefield वाला विला बिक गया, मार्क कर दो',
    ],
    contacts: [
      'नया कॉन्टैक्ट रमेश कुमार 98450 12345, खरीदार',
      'सुरेश का बजट 1 से 1.5 करोड़ कर दो',
      'प्रिया को खरीदार मार्क कर दो',
    ],
    calendar: [
      'कल शाम 5 बजे रमेश के साथ साइट विज़िट',
      'सोमवार 11 बजे सुरेश को कॉल करने की याद दिलाओ',
      'शुक्रवार 4 बजे HSR वाले मालिक से मीटिंग',
    ],
    general: [
      'कल शाम 5 बजे रमेश के साथ साइट विज़िट',
      'BTM वाली प्रॉपर्टी का दाम 85 लाख कर दो',
      'नया कॉन्टैक्ट रमेश कुमार 98450 12345, खरीदार',
    ],
  },
};

const COPY: Record<HintLanguage, Omit<CommandHintCopy, 'hints'>> = {
  en: {
    heading: 'Try saying',
    note: 'Tap the mic and say it. You review a card before anything is saved.',
  },
  hi: {
    heading: 'ऐसे बोलकर देखें',
    note: 'माइक दबाकर बोलें। कुछ भी सेव होने से पहले आप कार्ड देखकर पक्का करते हैं।',
  },
};

export function commandHintArea(pathname: string): CommandHintArea {
  const path = pathname.toLowerCase();
  if (/(?:^|\/)(?:inventory|properties|property|projects)(?:\/|$)/.test(path))
    return 'inventory';
  if (/(?:^|\/)(?:contacts?|requirements|leads)(?:\/|$)/.test(path))
    return 'contacts';
  if (/(?:^|\/)(?:calendar|today|todos?|appointments?)(?:\/|$)/.test(path))
    return 'calendar';
  return 'general';
}

export function commandHints(
  pathname: string,
  language: string | null | undefined
): CommandHintCopy {
  const lang: HintLanguage = language === 'hi' ? 'hi' : 'en';
  return {
    ...COPY[lang],
    hints: HINTS[lang][commandHintArea(pathname)],
  };
}
