export type CommandHintArea = 'inventory' | 'contacts' | 'calendar' | 'general';

export interface CommandHintCopy {
  heading: string;
  note: string;
  hints: string[];
}

type HintLanguage = 'en' | 'hi' | 'kn' | 'te' | 'ta';

const HINT_LANGUAGES: readonly HintLanguage[] = ['en', 'hi', 'kn', 'te', 'ta'];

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
  kn: {
    inventory: [
      'HSR Layout ನಲ್ಲಿ 1.2 ಕೋಟಿಗೆ 3 BHK ಫ್ಲ್ಯಾಟ್ ಸೇರಿಸಿ',
      'BTM ಪ್ರಾಪರ್ಟಿಯ ಬೆಲೆಯನ್ನು 85 ಲಕ್ಷಕ್ಕೆ ಬದಲಿಸಿ',
      'Whitefield ವಿಲ್ಲಾ ಮಾರಾಟವಾಗಿದೆ ಎಂದು ಗುರುತಿಸಿ',
    ],
    contacts: [
      'ಹೊಸ ಕಾಂಟ್ಯಾಕ್ಟ್ ರಮೇಶ್ ಕುಮಾರ್ 98450 12345, ಖರೀದಿದಾರ',
      'ಸುರೇಶ್ ಅವರ ಬಜೆಟ್ ಅನ್ನು 1 ರಿಂದ 1.5 ಕೋಟಿಗೆ ಸೆಟ್ ಮಾಡಿ',
      'ಪ್ರಿಯಾ ಅವರನ್ನು ಖರೀದಿದಾರ ಎಂದು ಗುರುತಿಸಿ',
    ],
    calendar: [
      'ನಾಳೆ ಸಂಜೆ 5 ಗಂಟೆಗೆ ರಮೇಶ್ ಜೊತೆ ಸೈಟ್ ವಿಸಿಟ್',
      'ಸೋಮವಾರ ಬೆಳಿಗ್ಗೆ 11 ಗಂಟೆಗೆ ಸುರೇಶ್‌ಗೆ ಕರೆ ಮಾಡಲು ನೆನಪಿಸಿ',
      'ಶುಕ್ರವಾರ ಸಂಜೆ 4 ಗಂಟೆಗೆ HSR ಮಾಲೀಕರ ಜೊತೆ ಮೀಟಿಂಗ್',
    ],
    general: [
      'ನಾಳೆ ಸಂಜೆ 5 ಗಂಟೆಗೆ ರಮೇಶ್ ಜೊತೆ ಸೈಟ್ ವಿಸಿಟ್',
      'BTM ಪ್ರಾಪರ್ಟಿಯ ಬೆಲೆಯನ್ನು 85 ಲಕ್ಷಕ್ಕೆ ಬದಲಿಸಿ',
      'ಹೊಸ ಕಾಂಟ್ಯಾಕ್ಟ್ ರಮೇಶ್ ಕುಮಾರ್ 98450 12345, ಖರೀದಿದಾರ',
    ],
  },
  te: {
    inventory: [
      'HSR Layout లో 1.2 కోట్లకు 3 BHK ఫ్లాట్ జోడించండి',
      'BTM ప్రాపర్టీ ధరను 85 లక్షలకు మార్చండి',
      'Whitefield విల్లా అమ్ముడైనట్లు మార్క్ చేయండి',
    ],
    contacts: [
      'కొత్త కాంటాక్ట్ రమేష్ కుమార్ 98450 12345, కొనుగోలుదారు',
      'సురేష్ బడ్జెట్‌ను 1 నుండి 1.5 కోట్లకు సెట్ చేయండి',
      'ప్రియను కొనుగోలుదారుగా మార్క్ చేయండి',
    ],
    calendar: [
      'రేపు సాయంత్రం 5 గంటలకు రమేష్‌తో సైట్ విజిట్',
      'సోమవారం ఉదయం 11 గంటలకు సురేష్‌కు కాల్ చేయమని గుర్తు చేయండి',
      'శుక్రవారం సాయంత్రం 4 గంటలకు HSR ఓనర్‌తో మీటింగ్',
    ],
    general: [
      'రేపు సాయంత్రం 5 గంటలకు రమేష్‌తో సైట్ విజిట్',
      'BTM ప్రాపర్టీ ధరను 85 లక్షలకు మార్చండి',
      'కొత్త కాంటాక్ట్ రమేష్ కుమార్ 98450 12345, కొనుగోలుదారు',
    ],
  },
  ta: {
    inventory: [
      'HSR Layout-ல் 1.2 கோடிக்கு 3 BHK பிளாட் சேர்க்கவும்',
      'BTM ப்ராப்பர்ட்டி விலையை 85 லட்சமாக மாற்றவும்',
      'Whitefield வில்லா விற்கப்பட்டதாகக் குறிக்கவும்',
    ],
    contacts: [
      'புதிய காண்டாக்ட் ரமேஷ் குமார் 98450 12345, வாங்குபவர்',
      'சுரேஷின் பட்ஜெட்டை 1 முதல் 1.5 கோடியாக அமைக்கவும்',
      'பிரியாவை வாங்குபவராகக் குறிக்கவும்',
    ],
    calendar: [
      'நாளை மாலை 5 மணிக்கு ரமேஷுடன் சைட் விசிட்',
      'திங்கள் காலை 11 மணிக்கு சுரேஷை அழைக்க நினைவூட்டவும்',
      'வெள்ளிக்கிழமை மாலை 4 மணிக்கு HSR உரிமையாளருடன் மீட்டிங்',
    ],
    general: [
      'நாளை மாலை 5 மணிக்கு ரமேஷுடன் சைட் விசிட்',
      'BTM ப்ராப்பர்ட்டி விலையை 85 லட்சமாக மாற்றவும்',
      'புதிய காண்டாக்ட் ரமேஷ் குமார் 98450 12345, வாங்குபவர்',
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
  kn: {
    heading: 'ಹೀಗೆ ಹೇಳಿ ನೋಡಿ',
    note: 'ಮೈಕ್ ಒತ್ತಿ ಹೇಳಿ. ಏನಾದರೂ ಸೇವ್ ಆಗುವ ಮೊದಲು ನೀವು ಕಾರ್ಡ್ ನೋಡಿ ದೃಢೀಕರಿಸುತ್ತೀರಿ.',
  },
  te: {
    heading: 'ఇలా చెప్పి చూడండి',
    note: 'మైక్ నొక్కి చెప్పండి. ఏదైనా సేవ్ అయ్యే ముందు మీరు కార్డ్ చూసి నిర్ధారిస్తారు.',
  },
  ta: {
    heading: 'இப்படிச் சொல்லிப் பாருங்கள்',
    note: 'மைக்கை அழுத்திச் சொல்லுங்கள். எதுவும் சேமிக்கப்படும் முன் நீங்கள் கார்டைப் பார்த்து உறுதிசெய்வீர்கள்.',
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
  const lang = HINT_LANGUAGES.find((code) => code === language) ?? 'en';
  return {
    ...COPY[lang],
    hints: HINTS[lang][commandHintArea(pathname)],
  };
}
