// ============================================================
// Every word the Engine's own templates put in front of a client,
// in every language it can send them.
//
// One module rather than translations scattered across the seven
// template builders, for two reasons:
//
//   1. A native speaker reviewing this copy reads one file top to
//      bottom instead of hunting through seven. Given the review gate
//      on submission, that is the difference between a reviewable
//      change and a theoretically reviewable one.
//
//   2. Inbound button taps have to be matched BACK to an action.
//      A lead who taps a Kannada "ವಿಚಾರಣೆ ಮುಚ್ಚಿ" is closing their
//      enquiry exactly as one who taps "Close my enquiry" — and the
//      matcher can only know that if every label lives in one place
//      it can scan. Before this, both matchers compared against
//      hardcoded English, so a translated button would have returned
//      null and the lead would have got silence.
//
// THE COPY BELOW HAS NOT BEEN REVIEWED BY NATIVE SPEAKERS. It is a
// first pass, and the submit path deliberately refuses to send an
// unreviewed translation to Meta — see translation-review.ts. Fix the
// wording here, not in the database, so every account benefits.
//
// Meta's hard limits, enforced by template-copy.test.ts:
//   - button text     ≤ 25 characters
//   - body text       ≤ 1024 characters
//   - footer text     ≤ 60 characters
//   - a translation must carry exactly the placeholders English does,
//     or the send fails on a param-count mismatch.
// ============================================================

import {
  DEFAULT_LANGUAGE,
  LANGUAGE_CODES,
  type LanguageCode,
} from '@/lib/languages';

// ------------------------------------------------------------
// Buttons
// ------------------------------------------------------------

/**
 * What a button MEANS, independent of its wording. Quick replies come
 * back to us as inbound text and must route to a handler; URL buttons
 * only ever render.
 */
export type TemplateButtonAction =
  // Quick replies — matched on the way back in.
  | 'send_more_details'
  | 'inventory_full_list'
  | 'site_visit'
  | 'update_preferences'
  | 'close_enquiry'
  | 'still_considering'
  | 'timeline_today'
  | 'timeline_2_days'
  | 'timeline_unsure'
  | 'send_options'
  | 'paperwork_on_track'
  | 'paperwork_pending'
  | 'approve_request'
  | 'decline_request'
  | 'approve_access'
  | 'reject_access'
  // URL buttons — display only.
  | 'view_full_details'
  | 'view_location'
  | 'browse_showcase'
  | 'open_portal'
  | 'view_project'
  | 'portfolio_sign_in'
  // Share Feedback
  | 'feedback_perfect'
  | 'feedback_not_interested'
  // Number change notice
  | 'acknowledge_update';

type Localised = Record<LanguageCode, string>;

const BUTTON_LABELS: Record<TemplateButtonAction, Localised> = {
  send_more_details: {
    en: 'Send more details',
    hi: 'और जानकारी भेजें',
    kn: 'ಹೆಚ್ಚಿನ ವಿವರ ಕಳುಹಿಸಿ',
    ta: 'மேலும் விவரம்',
    te: 'మరిన్ని వివరాలు',
    ml: 'കൂടുതൽ വിവരം',
    mr: 'अधिक माहिती पाठवा',
  },
  inventory_full_list: {
    en: 'Send full list',
    hi: 'पूरी सूची भेजें',
    kn: 'ಪೂರ್ಣ ಪಟ್ಟಿ ಕಳುಹಿಸಿ',
    ta: 'முழு பட்டியல்',
    te: 'పూర్తి జాబితా',
    ml: 'പൂർണ്ണ പട്ടിക',
    mr: 'संपूर्ण यादी पाठवा',
  },
  site_visit: {
    en: 'Book a site visit',
    hi: 'साइट विज़िट बुक करें',
    kn: 'ಸೈಟ್ ಭೇಟಿ ಬುಕ್ ಮಾಡಿ',
    ta: 'தள வருகை பதிவு',
    te: 'సైట్ విజిట్ బుక్',
    ml: 'സൈറ്റ് സന്ദർശനം',
    mr: 'साइट भेट बुक करा',
  },
  update_preferences: {
    en: 'Update my preferences',
    hi: 'पसंद अपडेट करें',
    kn: 'ಆದ್ಯತೆ ನವೀಕರಿಸಿ',
    ta: 'விருப்பம் புதுப்பி',
    te: 'ప్రాధాన్యత మార్చు',
    ml: 'മുൻഗണന പുതുക്കുക',
    mr: 'पसंती अपडेट करा',
  },
  close_enquiry: {
    en: 'Close my enquiry',
    hi: 'पूछताछ बंद करें',
    kn: 'ವಿಚಾರಣೆ ಮುಚ್ಚಿ',
    ta: 'விசாரணையை மூடு',
    te: 'విచారణ మూసివేయి',
    ml: 'അന്വേഷണം അവസാനിപ്പിക്കൂ',
    mr: 'चौकशी बंद करा',
  },
  still_considering: {
    en: 'Still considering it',
    hi: 'अभी विचार कर रहा हूँ',
    kn: 'ಇನ್ನೂ ಪರಿಶೀಲಿಸುತ್ತಿದೆ',
    ta: 'இன்னும் பரிசீலனை',
    te: 'ఇంకా పరిశీలిస్తున్నా',
    ml: 'ഇപ്പോഴും പരിഗണനയിൽ',
    mr: 'अजून विचार करत आहे',
  },
  timeline_today: {
    en: 'Today itself',
    hi: 'आज ही',
    kn: 'ಇಂದೇ',
    ta: 'இன்றே',
    te: 'ఈరోజే',
    ml: 'ഇന്നുതന്നെ',
    mr: 'आजच',
  },
  timeline_2_days: {
    en: 'In 2 days',
    hi: '2 दिन में',
    kn: '2 ದಿನಗಳಲ್ಲಿ',
    ta: '2 நாட்களில்',
    te: '2 రోజుల్లో',
    ml: '2 ദിവസത്തിനുള്ളിൽ',
    mr: '2 दिवसांत',
  },
  send_options: {
    en: 'Yes, send them',
    hi: 'हाँ, भेजें',
    kn: 'ಹೌದು, ಕಳುಹಿಸಿ',
    ta: 'ஆம், அனுப்புங்கள்',
    te: 'అవును, పంపండి',
    ml: 'അതെ, അയയ്ക്കൂ',
    mr: 'हो, पाठवा',
  },
  paperwork_on_track: {
    en: 'Paperwork on track',
    hi: 'कागज़ी काम ठीक है',
    kn: 'ದಾಖಲೆ ಕೆಲಸ ಸರಿಯಿದೆ',
    ta: 'ஆவணப் பணி சரி',
    te: 'పత్రాల పని సవ్యంగా ఉంది',
    ml: 'രേഖകൾ ശരിയാണ്',
    mr: 'कागदपत्रे ठीक आहेत',
  },
  paperwork_pending: {
    en: 'Something is pending',
    hi: 'कुछ बाकी है',
    kn: 'ಏನೋ ಬಾಕಿ ಇದೆ',
    ta: 'ஏதோ நிலுவையில் உள்ளது',
    te: 'ఏదో పెండింగ్‌లో ఉంది',
    ml: 'എന്തോ ബാക്കിയുണ്ട്',
    mr: 'काहीतरी बाकी आहे',
  },
  approve_request: {
    en: 'Approve request',
    hi: 'अनुरोध मंज़ूर करें',
    kn: 'ವಿನಂತಿ ಅನುಮೋದಿಸಿ',
    ta: 'கோரிக்கையை ஏற்கவும்',
    te: 'అభ్యర్థన ఆమోదించండి',
    ml: 'അപേക്ഷ അംഗീകരിക്കുക',
    mr: 'विनंती मंजूर करा',
  },
  decline_request: {
    en: 'Decline request',
    hi: 'अनुरोध अस्वीकार करें',
    kn: 'ವಿನಂತಿ ನಿರಾಕರಿಸಿ',
    ta: 'கோரிக்கையை நிராகரி',
    te: 'అభ్యర్థన తిరస్కరించు',
    ml: 'അപേക്ഷ നിരസിക്കുക',
    mr: 'विनंती नाकारा',
  },
  approve_access: {
    en: 'Approve access',
    hi: 'पहुँच मंज़ूर करें',
    kn: 'ಪ್ರವೇಶ ಅನುಮೋದಿಸಿ',
    ta: 'அணுகலை ஏற்கவும்',
    te: 'యాక్సెస్ ఆమోదించండి',
    ml: 'പ്രവേശനം അംഗീകരിക്കുക',
    mr: 'प्रवेश मंजूर करा',
  },
  feedback_perfect: {
    en: "It's perfect",
    hi: 'यह बिल्कुल सही है',
    kn: 'ಇದು ಪರಿಪೂರ್ಣವಾಗಿದೆ',
    ta: 'இது சரியானது',
    te: 'ఇది ఖచ్చితమైనది',
    ml: 'ഇത് തികഞ്ഞതാണ്',
    mr: 'हे योग्य आहे',
  },
  feedback_not_interested: {
    en: 'Not interested',
    hi: 'दिलचस्पी नहीं है',
    kn: 'ಆಸಕ್ತಿ ಇಲ್ಲ',
    ta: 'ஆர்வம் இல்லை',
    te: 'ఆసక్తి లేదు',
    ml: 'താല്പര്യമില്ല',
    mr: 'स्वारस्य नाही',
  },
  reject_access: {
    en: 'Reject access',
    hi: 'पहुँच अस्वीकार करें',
    kn: 'ಪ್ರವೇಶ ನಿರಾಕರಿಸಿ',
    ta: 'அணுகலை நிராகரி',
    te: 'యాక్సెస్ తిరస్కరించు',
    ml: 'പ്രവേശനം നിരസിക്കുക',
    mr: 'प्रवेश नाकारा',
  },
  timeline_unsure: {
    en: "Can't say yet",
    hi: 'अभी कह नहीं सकते',
    kn: 'ಈಗ ಹೇಳಲಾಗದು',
    ta: 'இப்போது சொல்ல முடியாது',
    te: 'ఇప్పుడే చెప్పలేను',
    ml: 'ഇപ്പോൾ പറയാനാകില്ല',
    mr: 'आत्ता सांगू शकत नाही',
  },
  view_full_details: {
    en: 'View full details',
    hi: 'पूरा विवरण देखें',
    kn: 'ಪೂರ್ಣ ವಿವರ ನೋಡಿ',
    ta: 'முழு விவரம் காண்க',
    te: 'పూర్తి వివరాలు చూడు',
    ml: 'പൂർണ്ണ വിവരം കാണുക',
    mr: 'संपूर्ण तपशील पहा',
  },
  view_location: {
    en: 'View location',
    hi: 'स्थान देखें',
    kn: 'ಸ್ಥಳ ನೋಡಿ',
    ta: 'இடத்தைக் காண்க',
    te: 'స్థానం చూడండి',
    ml: 'സ്ഥലം കാണുക',
    mr: 'ठिकाण पहा',
  },
  browse_showcase: {
    en: 'Browse showcase',
    hi: 'कैटलॉग देखें',
    kn: 'ಕ್ಯಾಟಲಾಗ್ ನೋಡಿ',
    ta: 'பட்டியலைக் காண்க',
    te: 'కేటలాగ్ చూడండి',
    ml: 'കാറ്റലോഗ് കാണുക',
    mr: 'कॅटलॉग पहा',
  },
  open_portal: {
    en: 'Open the portal',
    hi: 'पोर्टल खोलें',
    kn: 'ಪೋರ್ಟಲ್ ತೆರೆಯಿರಿ',
    ta: 'போர்ட்டலைத் திறக்க',
    te: 'పోర్టల్ తెరవండి',
    ml: 'പോർട്ടൽ തുറക്കുക',
    mr: 'पोर्टल उघडा',
  },
  view_project: {
    en: 'View the project',
    hi: 'प्रोजेक्ट देखें',
    kn: 'ಪ್ರಾಜೆಕ್ಟ್ ನೋಡಿ',
    ta: 'திட்டத்தைக் காண்க',
    te: 'ప్రాజెక్ట్ చూడండి',
    ml: 'പ്രോജക്റ്റ് കാണുക',
    mr: 'प्रोजेक्ट पहा',
  },
  portfolio_sign_in: {
    en: 'Sign in to Portfolio',
    hi: 'पोर्टफोलियो में साइन इन',
    kn: 'Portfolio ಸೈನ್ ಇನ್',
    ta: 'Portfolio உள்நுழைவு',
    te: 'Portfolio సైన్ ఇన్',
    ml: 'Portfolio സൈൻ ഇൻ',
    mr: 'पोर्टफोलिओ साइन इन',
  },
  acknowledge_update: {
    en: 'Noted, thanks',
    hi: 'ठीक है, धन्यवाद',
    kn: 'ಸರಿ, ಧನ್ಯವಾದಗಳು',
    ta: 'சரி, நன்றி',
    te: 'సరే, ధన్యవాదాలు',
    ml: 'ശരി, നന്ദി',
    mr: 'ठीक आहे, धन्यवाद',
  },
};

export function templateButtonLabel(
  action: TemplateButtonAction,
  language: LanguageCode = DEFAULT_LANGUAGE
): string {
  return BUTTON_LABELS[action][language] ?? BUTTON_LABELS[action].en;
}

/**
 * Which action an inbound button tap (or typed message) is, in ANY
 * language we send.
 *
 * Scans every language rather than the recipient's, on purpose: the
 * contact's preferred_language can be changed between the send and
 * the reply, and a lead who taps a button must be understood by the
 * words on the button they actually received.
 */
export function matchTemplateButton(
  text: string | null | undefined
): TemplateButtonAction | null {
  if (!text) return null;
  const cleaned = text.trim().toLowerCase();
  // The longest label plus slack. Guards against treating a whole
  // paragraph that happens to contain a label as a button tap.
  if (!cleaned || cleaned.length > 40) return null;

  for (const [action, labels] of Object.entries(BUTTON_LABELS)) {
    for (const code of LANGUAGE_CODES) {
      if (labels[code]?.toLowerCase() === cleaned) {
        return action as TemplateButtonAction;
      }
    }
  }
  return null;
}

// ------------------------------------------------------------
// Portal invite parameters
// ------------------------------------------------------------

/**
 * The sentences the portal invite fills its body parameters with. A
 * parameter rides inside a localised body, so an English sentence there
 * would read as a different language mid-message; these carry the same
 * wording in every language the bodies do.
 */
export type PortalInvitePhrase =
  | 'sender_from'
  | 'buyer_scope'
  | 'buyer_no_scope'
  | 'agent_scope'
  | 'agent_no_scope'
  | 'fallback_focus'
  | 'fallback_all'
  | 'fallback_buyer_pointer'
  | 'fallback_agent_pointer';

const PORTAL_INVITE_PHRASES: Record<PortalInvitePhrase, Localised> = {
  sender_from: {
    en: '{{agent}} from {{brand}}',
    hi: '{{brand}} से {{agent}}',
    kn: '{{brand}} ನ {{agent}}',
    ta: '{{brand}} நிறுவனத்தின் {{agent}}',
    te: '{{brand}} కు చెందిన {{agent}}',
    ml: '{{brand}} ൽ നിന്നുള്ള {{agent}}',
    mr: '{{brand}} मधील {{agent}}',
  },
  buyer_scope: {
    en: 'It already opens on {{scope}} for you — change the filters any time to widen the search.',
    hi: 'यह आपके लिए पहले से {{scope}} पर खुलता है — खोज बढ़ाने के लिए फ़िल्टर कभी भी बदलें।',
    kn: 'ಇದು ನಿಮಗಾಗಿ ಈಗಾಗಲೇ {{scope}} ಮೇಲೆ ತೆರೆಯುತ್ತದೆ — ಹುಡುಕಾಟ ವಿಸ್ತರಿಸಲು ಫಿಲ್ಟರ್‌ಗಳನ್ನು ಯಾವಾಗ ಬೇಕಾದರೂ ಬದಲಿಸಿ.',
    ta: 'இது உங்களுக்காக ஏற்கனவே {{scope}} மீது திறக்கிறது — தேடலை விரிவாக்க வடிகட்டிகளை எப்போது வேண்டுமானாலும் மாற்றலாம்.',
    te: 'ఇది మీ కోసం ఇప్పటికే {{scope}} పై తెరుచుకుంటుంది — శోధనను విస్తరించడానికి ఫిల్టర్లను ఎప్పుడైనా మార్చండి.',
    ml: 'ഇത് നിങ്ങൾക്കായി ഇതിനകം {{scope}} ൽ തുറക്കുന്നു — തിരയൽ വിശാലമാക്കാൻ ഫിൽട്ടറുകൾ എപ്പോൾ വേണമെങ്കിലും മാറ്റാം.',
    mr: 'हे तुमच्यासाठी आधीच {{scope}} वर उघडते — शोध वाढवण्यासाठी फिल्टर केव्हाही बदला.',
  },
  buyer_no_scope: {
    en: 'Use the filters at the top to narrow it down to exactly what you are looking for.',
    hi: 'ऊपर दिए फ़िल्टर से इसे ठीक अपनी जरूरत तक सीमित करें।',
    kn: 'ನಿಮಗೆ ಬೇಕಾದದ್ದನ್ನೇ ಹುಡುಕಲು ಮೇಲಿನ ಫಿಲ್ಟರ್‌ಗಳನ್ನು ಬಳಸಿ.',
    ta: 'நீங்கள் தேடுவதை மட்டும் காண மேலே உள்ள வடிகட்டிகளைப் பயன்படுத்துங்கள்.',
    te: 'మీకు కావలసినదే చూడడానికి పైన ఉన్న ఫిల్టర్లను ఉపయోగించండి.',
    ml: 'നിങ്ങൾ തിരയുന്നത് മാത്രം കാണാൻ മുകളിലെ ഫിൽട്ടറുകൾ ഉപയോഗിക്കുക.',
    mr: 'तुम्हाला हवे तेच पाहण्यासाठी वरचे फिल्टर वापरा.',
  },
  agent_scope: {
    en: 'It already opens on {{scope}} — clear the filters to see the full inventory.',
    hi: 'यह पहले से {{scope}} पर खुलता है — पूरा इन्वेंटरी देखने के लिए फ़िल्टर हटाएँ।',
    kn: 'ಇದು ಈಗಾಗಲೇ {{scope}} ಮೇಲೆ ತೆರೆಯುತ್ತದೆ — ಸಂಪೂರ್ಣ ಇನ್ವೆಂಟರಿ ನೋಡಲು ಫಿಲ್ಟರ್‌ಗಳನ್ನು ತೆಗೆಯಿರಿ.',
    ta: 'இது ஏற்கனவே {{scope}} மீது திறக்கிறது — முழு இருப்பைக் காண வடிகட்டிகளை நீக்குங்கள்.',
    te: 'ఇది ఇప్పటికే {{scope}} పై తెరుచుకుంటుంది — పూర్తి ఇన్వెంటరీ చూడడానికి ఫిల్టర్లను తీసివేయండి.',
    ml: 'ഇത് ഇതിനകം {{scope}} ൽ തുറക്കുന്നു — മുഴുവൻ ഇൻവെന്ററിയും കാണാൻ ഫിൽട്ടറുകൾ നീക്കുക.',
    mr: 'हे आधीच {{scope}} वर उघडते — संपूर्ण इन्व्हेंटरी पाहण्यासाठी फिल्टर काढा.',
  },
  agent_no_scope: {
    en: 'Every listing is there — filter it down for each client.',
    hi: 'हर लिस्टिंग वहाँ है — हर क्लाइंट के लिए फ़िल्टर करें।',
    kn: 'ಪ್ರತಿ ಲಿಸ್ಟಿಂಗ್ ಅಲ್ಲಿದೆ — ಪ್ರತಿ ಕ್ಲೈಂಟ್‌ಗಾಗಿ ಫಿಲ್ಟರ್ ಮಾಡಿ.',
    ta: 'ஒவ்வொரு பட்டியலும் அங்கே உள்ளது — ஒவ்வொரு வாடிக்கையாளருக்கும் வடிகட்டுங்கள்.',
    te: 'ప్రతి లిస్టింగ్ అక్కడ ఉంది — ప్రతి క్లయింట్ కోసం ఫిల్టర్ చేయండి.',
    ml: 'എല്ലാ ലിസ്റ്റിംഗുകളും അവിടെയുണ്ട് — ഓരോ ക്ലയന്റിനും വേണ്ടി ഫിൽട്ടർ ചെയ്യുക.',
    mr: 'प्रत्येक लिस्टिंग तिथे आहे — प्रत्येक क्लायंटसाठी फिल्टर करा.',
  },
  fallback_focus: {
    en: '{{scope}} and more across {{count}} listings on our portal',
    hi: 'हमारे पोर्टल पर {{count}} लिस्टिंग में {{scope}} और भी बहुत कुछ',
    kn: 'ನಮ್ಮ ಪೋರ್ಟಲ್‌ನ {{count}} ಲಿಸ್ಟಿಂಗ್‌ಗಳಲ್ಲಿ {{scope}} ಮತ್ತು ಇನ್ನಷ್ಟು',
    ta: 'எங்கள் போர்ட்டலில் உள்ள {{count}} பட்டியல்களில் {{scope}} மற்றும் பல',
    te: 'మా పోర్టల్‌లోని {{count}} లిస్టింగ్‌లలో {{scope}} మరియు మరిన్ని',
    ml: 'ഞങ്ങളുടെ പോർട്ടലിലെ {{count}} ലിസ്റ്റിംഗുകളിൽ {{scope}} ഉം അതിലേറെയും',
    mr: 'आमच्या पोर्टलवरील {{count}} लिस्टिंगमध्ये {{scope}} आणि आणखी बरेच',
  },
  fallback_all: {
    en: 'Every listing we have on our portal',
    hi: 'हमारे पोर्टल पर हमारी हर लिस्टिंग',
    kn: 'ನಮ್ಮ ಪೋರ್ಟಲ್‌ನಲ್ಲಿರುವ ನಮ್ಮ ಪ್ರತಿ ಲಿಸ್ಟಿಂಗ್',
    ta: 'எங்கள் போர்ட்டலில் உள்ள எங்கள் ஒவ்வொரு பட்டியலும்',
    te: 'మా పోర్టల్‌లో ఉన్న మా ప్రతి లిస్టింగ్',
    ml: 'ഞങ്ങളുടെ പോർട്ടലിലെ എല്ലാ ലിസ്റ്റിംഗുകളും',
    mr: 'आमच्या पोर्टलवरील आमची प्रत्येक लिस्टिंग',
  },
  fallback_buyer_pointer: {
    en: 'Tap {{button}} below to filter by location, budget and property type, shortlist the ones you like and send your enquiry from the portal.',
    hi: 'स्थान, बजट और प्रॉपर्टी के प्रकार से फ़िल्टर करने, पसंद की प्रॉपर्टी शॉर्टलिस्ट करने और पोर्टल से पूछताछ भेजने के लिए नीचे {{button}} दबाएँ।',
    kn: 'ಸ್ಥಳ, ಬಜೆಟ್ ಮತ್ತು ಆಸ್ತಿ ಪ್ರಕಾರದ ಮೂಲಕ ಫಿಲ್ಟರ್ ಮಾಡಲು, ಇಷ್ಟವಾದವುಗಳನ್ನು ಶಾರ್ಟ್‌ಲಿಸ್ಟ್ ಮಾಡಲು ಮತ್ತು ಪೋರ್ಟಲ್‌ನಿಂದ ವಿಚಾರಣೆ ಕಳುಹಿಸಲು ಕೆಳಗಿನ {{button}} ಒತ್ತಿ.',
    ta: 'இடம், பட்ஜெட் மற்றும் சொத்து வகை அடிப்படையில் வடிகட்டவும், பிடித்தவற்றை ஷார்ட்லிஸ்ட் செய்யவும், போர்ட்டலிலிருந்து விசாரணை அனுப்பவும் கீழே {{button}} அழுத்தவும்.',
    te: 'ప్రాంతం, బడ్జెట్ మరియు ప్రాపర్టీ రకం ప్రకారం ఫిల్టర్ చేయడానికి, నచ్చినవి షార్ట్‌లిస్ట్ చేయడానికి మరియు పోర్టల్ నుండి విచారణ పంపడానికి కింద {{button}} నొక్కండి.',
    ml: 'സ്ഥലം, ബജറ്റ്, പ്രോപ്പർട്ടി തരം എന്നിവ അനുസരിച്ച് ഫിൽട്ടർ ചെയ്യാനും ഇഷ്ടപ്പെട്ടവ ഷോർട്ട്‌ലിസ്റ്റ് ചെയ്യാനും പോർട്ടലിൽ നിന്ന് അന്വേഷണം അയയ്ക്കാനും താഴെ {{button}} അമർത്തുക.',
    mr: 'ठिकाण, बजेट आणि प्रॉपर्टीच्या प्रकारानुसार फिल्टर करण्यासाठी, आवडलेल्या शॉर्टलिस्ट करण्यासाठी आणि पोर्टलवरून चौकशी पाठवण्यासाठी खाली {{button}} दाबा.',
  },
  fallback_agent_pointer: {
    en: 'Tap {{button}} below to open the full inventory in agent view, filter it for your clients and forward any listing with your own share link.',
    hi: 'पूरा इन्वेंटरी एजेंट व्यू में खोलने, अपने क्लाइंट्स के लिए फ़िल्टर करने और कोई भी लिस्टिंग अपने शेयर लिंक से आगे भेजने के लिए नीचे {{button}} दबाएँ।',
    kn: 'ಸಂಪೂರ್ಣ ಇನ್ವೆಂಟರಿಯನ್ನು ಏಜೆಂಟ್ ವೀಕ್ಷಣೆಯಲ್ಲಿ ತೆರೆಯಲು, ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ಗಳಿಗಾಗಿ ಫಿಲ್ಟರ್ ಮಾಡಲು ಮತ್ತು ಯಾವುದೇ ಲಿಸ್ಟಿಂಗ್ ಅನ್ನು ನಿಮ್ಮದೇ ಶೇರ್ ಲಿಂಕ್‌ನೊಂದಿಗೆ ಫಾರ್ವರ್ಡ್ ಮಾಡಲು ಕೆಳಗಿನ {{button}} ಒತ್ತಿ.',
    ta: 'முழு இருப்பையும் ஏஜென்ட் பார்வையில் திறக்கவும், உங்கள் வாடிக்கையாளர்களுக்காக வடிகட்டவும், எந்தப் பட்டியலையும் உங்கள் சொந்த பகிர்வு இணைப்புடன் அனுப்பவும் கீழே {{button}} அழுத்தவும்.',
    te: 'పూర్తి ఇన్వెంటరీని ఏజెంట్ వ్యూలో తెరవడానికి, మీ క్లయింట్ల కోసం ఫిల్టర్ చేయడానికి మరియు ఏ లిస్టింగ్‌నైనా మీ సొంత షేర్ లింక్‌తో ఫార్వర్డ్ చేయడానికి కింద {{button}} నొక్కండి.',
    ml: 'മുഴുവൻ ഇൻവെന്ററിയും ഏജന്റ് വ്യൂവിൽ തുറക്കാനും നിങ്ങളുടെ ക്ലയന്റുകൾക്കായി ഫിൽട്ടർ ചെയ്യാനും ഏത് ലിസ്റ്റിംഗും നിങ്ങളുടെ സ്വന്തം ഷെയർ ലിങ്കോടെ ഫോർവേഡ് ചെയ്യാനും താഴെ {{button}} അമർത്തുക.',
    mr: 'संपूर्ण इन्व्हेंटरी एजंट व्ह्यूमध्ये उघडण्यासाठी, तुमच्या क्लायंट्ससाठी फिल्टर करण्यासाठी आणि कोणतीही लिस्टिंग तुमच्या स्वतःच्या शेअर लिंकसह पुढे पाठवण्यासाठी खाली {{button}} दाबा.',
  },
};

export function portalInvitePhrase(
  key: PortalInvitePhrase,
  language: LanguageCode = DEFAULT_LANGUAGE,
  vars: Record<string, string | number> = {}
): string {
  const phrase =
    PORTAL_INVITE_PHRASES[key][language] ?? PORTAL_INVITE_PHRASES[key].en;
  return phrase.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match
  );
}

export const PORTAL_INVITE_PHRASES_BY_KEY = PORTAL_INVITE_PHRASES;

// ------------------------------------------------------------
// Bodies
// ------------------------------------------------------------

export type EngineTemplateKey =
  | 'property_alert'
  | 'property_enquiry_photos'
  | 'location_reveal'
  | 'listing_access'
  | 'location_consent_request'
  | 'location_owner_decision'
  | 'inventory_update'
  | 'enquiry_followup'
  | 'enquiry_notice'
  | 'listing_availability'
  | 'journey_checkin'
  | 'journey_timeline'
  | 'journey_followup_reminder'
  | 'purchase_progress'
  | 'audio_announcement'
  | 'post_call_options'
  | 'requirement_review'
  | 'share_feedback'
  | 'contact_number_update'
  | 'portfolio_access'
  | 'portal_invite'
  | 'portal_invite_agent'
  | 'project_share';

interface TemplateCopy {
  body: string;
  footer?: string;
}

const lines = (...l: string[]) => l.join('\n');

/**
 * Per-template copy. English is the source of truth; a language with
 * no entry falls back to it, so a half-translated template still
 * sends rather than sending a blank.
 *
 * The enquiry-family wording is deliberately flat and transactional in
 * every language — labelled fields, no emoji, no persuasive CTA. That
 * is what keeps them classified Utility rather than Marketing (see
 * AGENTS.md §2.7); a translation that adds warmth or urgency would
 * re-categorise the template on review and there is no undoing that.
 */
const TEMPLATE_COPY: Record<
  EngineTemplateKey,
  Partial<Record<LanguageCode, TemplateCopy>>
> = {
  contact_number_update: {
    en: {
      body: lines(
        'Hi {{1}}, this is an account notice from {{2}}.',
        '',
        'Our WhatsApp number has changed. Messages sent to the previous number {{3}} will no longer be received.',
        '',
        'Please save this number to continue receiving updates on your enquiries. Reply here to confirm.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, यह {{2}} की ओर से खाता सूचना है।',
        '',
        'हमारा WhatsApp नंबर बदल गया है। पुराने नंबर {{3}} पर भेजे गए संदेश अब प्राप्त नहीं होंगे।',
        '',
        'अपनी पूछताछ पर अपडेट पाते रहने के लिए कृपया इस नंबर को सेव करें। पुष्टि के लिए यहाँ उत्तर दें।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ಇದು {{2}} ಇಂದ ಖಾತೆ ಸೂಚನೆ.',
        '',
        'ನಮ್ಮ WhatsApp ಸಂಖ್ಯೆ ಬದಲಾಗಿದೆ. ಹಿಂದಿನ ಸಂಖ್ಯೆ {{3}} ಗೆ ಕಳುಹಿಸಿದ ಸಂದೇಶಗಳು ಇನ್ನು ಮುಂದೆ ತಲುಪುವುದಿಲ್ಲ.',
        '',
        'ನಿಮ್ಮ ವಿಚಾರಣೆಗಳ ಅಪ್‌ಡೇಟ್‌ಗಳನ್ನು ಪಡೆಯುತ್ತಿರಲು ದಯವಿಟ್ಟು ಈ ಸಂಖ್ಯೆಯನ್ನು ಸೇವ್ ಮಾಡಿ. ದೃಢೀಕರಿಸಲು ಇಲ್ಲಿ ಉತ್ತರಿಸಿ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, இது {{2}} இடமிருந்து கணக்கு அறிவிப்பு.',
        '',
        'எங்கள் WhatsApp எண் மாறிவிட்டது. முந்தைய எண் {{3}} க்கு அனுப்பப்படும் செய்திகள் இனி பெறப்படாது.',
        '',
        'உங்கள் விசாரணைகள் குறித்த புதுப்பிப்புகளைத் தொடர்ந்து பெற இந்த எண்ணைச் சேமிக்கவும். உறுதிப்படுத்த இங்கே பதிலளிக்கவும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, ఇది {{2}} నుండి ఖాతా సూచన.',
        '',
        'మా WhatsApp నంబర్ మారింది. మునుపటి నంబర్ {{3}} కు పంపిన సందేశాలు ఇకపై అందవు.',
        '',
        'మీ విచారణలపై అప్‌డేట్‌లు పొందుతూ ఉండటానికి దయచేసి ఈ నంబర్‌ను సేవ్ చేయండి. నిర్ధారించడానికి ఇక్కడ ప్రత్యుత్తరం ఇవ్వండి.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, ഇത് {{2}} ൽ നിന്നുള്ള അക്കൗണ്ട് അറിയിപ്പാണ്.',
        '',
        'ഞങ്ങളുടെ WhatsApp നമ്പർ മാറി. മുൻ നമ്പർ {{3}} ലേക്ക് അയയ്ക്കുന്ന സന്ദേശങ്ങൾ ഇനി ലഭിക്കില്ല.',
        '',
        'നിങ്ങളുടെ അന്വേഷണങ്ങളുടെ അപ്ഡേറ്റുകൾ തുടർന്നും ലഭിക്കാൻ ഈ നമ്പർ സേവ് ചെയ്യുക. സ്ഥിരീകരിക്കാൻ ഇവിടെ മറുപടി നൽകുക.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, ही {{2}} कडून खाते सूचना आहे.',
        '',
        'आमचा WhatsApp नंबर बदलला आहे. जुन्या नंबर {{3}} वर पाठवलेले संदेश आता मिळणार नाहीत.',
        '',
        'तुमच्या चौकशीचे अपडेट मिळत राहण्यासाठी कृपया हा नंबर सेव्ह करा. पुष्टी करण्यासाठी येथे उत्तर द्या.'
      ),
    },
  },
  share_feedback: {
    en: {
      body: lines(
        'Hi {{1}}, this is {{2}}, following up on the property I shared earlier.',
        '',
        'Did it match what you are looking for?'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, मैं {{2}} बोल रहा हूँ। मैंने जो प्रॉपर्टी शेयर की थी, उसके बारे में पूछ रहा हूँ।',
        '',
        'क्या यह आपकी ज़रूरत के हिसाब से सही है?'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಾನು {{2}}. ನಾನು ಹಂಚಿಕೊಂಡ ಆಸ್ತಿಯ ಬಗ್ಗೆ ಅನುಸರಣೆ.',
        '',
        'ಇದು ನಿಮ್ಮ ಅಗತ್ಯಕ್ಕೆ ಹೊಂದಿಕೆಯಾಗುತ್ತದೆಯೇ?'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, நான் {{2}}. நான் பகிர்ந்த சொத்து பற்றிய பின்தொடர்தல்.',
        '',
        'இது உங்கள் தேவைக்கு பொருந்துகிறதா?'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, నేను {{2}}. నేను పంచుకున్న ఆస్తి గురించి ఫాలో-అప్.',
        '',
        'ఇది మీ అవసరాలకు సరిపోతుందా?'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, ഞാൻ {{2}}. ഞാൻ പങ്കിട്ട വസ്തുവിനെക്കുറിച്ചുള്ള അന്വേഷണം.',
        '',
        'ഇത് നിങ്ങളുടെ ആവശ്യങ്ങൾക്ക് അനുയോജ്യമാണോ?'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, मी {{2}}. मी शेअर केलेल्या मालमत्तेबद्दल पाठपुरावा.',
        '',
        'हे तुमच्या गरजेनुसार योग्य आहे का?'
      ),
    },
  },
  portal_invite: {
    en: {
      body: lines(
        'Hi {{1}} 👋, this is {{2}}.',
        '',
        'Here is our property portal, where every listing is verified and kept up to date by our team. {{3}}',
        '',
        "Tap the button below to open it. Search and filter by location, budget and property type, shortlist the ones you like and send the enquiry from the portal — it reaches me directly, and I'll take it forward with photos, exact locations and site visits."
      ),
      footer: 'Reply STOP to unsubscribe',
    },
    hi: {
      body: lines(
        'नमस्ते {{1}} 👋, यह {{2}} की ओर से संदेश है।',
        '',
        'यह रहा हमारा प्रॉपर्टी पोर्टल, जहाँ हर लिस्टिंग हमारी टीम द्वारा सत्यापित और अपडेट रखी जाती है। {{3}}',
        '',
        'इसे खोलने के लिए नीचे दिया बटन दबाएँ। स्थान, बजट और प्रॉपर्टी के प्रकार से खोजें और फ़िल्टर करें, पसंद की प्रॉपर्टी शॉर्टलिस्ट करें और पोर्टल से ही पूछताछ भेजें — यह सीधे मुझ तक पहुँचती है, और मैं तस्वीरों, सटीक स्थान और साइट विज़िट के साथ आगे बढ़ाऊँगा।'
      ),
      footer: 'बंद करने के लिए STOP भेजें',
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}} 👋, ಇದು {{2}} ಕಡೆಯಿಂದ ಸಂದೇಶ.',
        '',
        'ಇದು ನಮ್ಮ ಆಸ್ತಿ ಪೋರ್ಟಲ್ — ಇಲ್ಲಿರುವ ಪ್ರತಿ ಲಿಸ್ಟಿಂಗ್ ಅನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿ ನವೀಕೃತವಾಗಿ ಇಡುತ್ತದೆ. {{3}}',
        '',
        'ತೆರೆಯಲು ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ. ಸ್ಥಳ, ಬಜೆಟ್ ಮತ್ತು ಆಸ್ತಿ ಪ್ರಕಾರದ ಮೂಲಕ ಹುಡುಕಿ ಮತ್ತು ಫಿಲ್ಟರ್ ಮಾಡಿ, ಇಷ್ಟವಾದವುಗಳನ್ನು ಶಾರ್ಟ್‌ಲಿಸ್ಟ್ ಮಾಡಿ ಮತ್ತು ಪೋರ್ಟಲ್‌ನಿಂದಲೇ ವಿಚಾರಣೆ ಕಳುಹಿಸಿ — ಅದು ನೇರವಾಗಿ ನನಗೆ ತಲುಪುತ್ತದೆ, ಮತ್ತು ಫೋಟೋಗಳು, ನಿಖರ ಸ್ಥಳ ಮತ್ತು ಸೈಟ್ ಭೇಟಿಯೊಂದಿಗೆ ನಾನು ಮುಂದುವರಿಸುತ್ತೇನೆ.'
      ),
      footer: 'ನಿಲ್ಲಿಸಲು STOP ಕಳುಹಿಸಿ',
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}} 👋, இது {{2}} அனுப்பும் செய்தி.',
        '',
        'இதோ எங்கள் சொத்து போர்ட்டல் — இங்குள்ள ஒவ்வொரு பட்டியலும் எங்கள் குழுவால் சரிபார்க்கப்பட்டு புதுப்பிக்கப்படுகிறது. {{3}}',
        '',
        'திறக்க கீழே உள்ள பொத்தானை அழுத்தவும். இடம், பட்ஜெட் மற்றும் சொத்து வகை அடிப்படையில் தேடி வடிகட்டுங்கள், பிடித்தவற்றை ஷார்ட்லிஸ்ட் செய்து போர்ட்டலிலிருந்தே விசாரணையை அனுப்புங்கள் — அது நேரடியாக என்னை வந்தடையும், புகைப்படங்கள், சரியான இடம் மற்றும் தள வருகையுடன் நான் தொடர்வேன்.'
      ),
      footer: 'நிறுத்த STOP அனுப்பவும்',
    },
    te: {
      body: lines(
        'నమస్కారం {{1}} 👋, ఇది {{2}} నుండి సందేశం.',
        '',
        'ఇదే మా ప్రాపర్టీ పోర్టల్ — ఇందులోని ప్రతి లిస్టింగ్‌ను మా బృందం ధృవీకరించి తాజాగా ఉంచుతుంది. {{3}}',
        '',
        'తెరవడానికి కింది బటన్ నొక్కండి. ప్రాంతం, బడ్జెట్ మరియు ప్రాపర్టీ రకం ప్రకారం వెతికి ఫిల్టర్ చేయండి, నచ్చినవి షార్ట్‌లిస్ట్ చేసి పోర్టల్ నుండే విచారణ పంపండి — అది నేరుగా నాకు చేరుతుంది, ఫోటోలు, ఖచ్చితమైన ప్రాంతం మరియు సైట్ సందర్శనతో నేను ముందుకు తీసుకెళ్తాను.'
      ),
      footer: 'ఆపడానికి STOP పంపండి',
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}} 👋, ഇത് {{2}} അയയ്ക്കുന്ന സന്ദേശമാണ്.',
        '',
        'ഇതാ ഞങ്ങളുടെ പ്രോപ്പർട്ടി പോർട്ടൽ — ഇവിടെയുള്ള ഓരോ ലിസ്റ്റിംഗും ഞങ്ങളുടെ ടീം പരിശോധിച്ച് പുതുക്കി സൂക്ഷിക്കുന്നു. {{3}}',
        '',
        'തുറക്കാൻ താഴെയുള്ള ബട്ടൺ അമർത്തുക. സ്ഥലം, ബജറ്റ്, പ്രോപ്പർട്ടി തരം എന്നിവ അനുസരിച്ച് തിരഞ്ഞ് ഫിൽട്ടർ ചെയ്യുക, ഇഷ്ടപ്പെട്ടവ ഷോർട്ട്‌ലിസ്റ്റ് ചെയ്ത് പോർട്ടലിൽ നിന്ന് തന്നെ അന്വേഷണം അയയ്ക്കുക — അത് നേരിട്ട് എന്നിലേക്ക് എത്തും, ഫോട്ടോകൾ, കൃത്യമായ സ്ഥലം, സൈറ്റ് സന്ദർശനം എന്നിവയുമായി ഞാൻ മുന്നോട്ട് കൊണ്ടുപോകും.'
      ),
      footer: 'നിർത്താൻ STOP അയയ്ക്കുക',
    },
    mr: {
      body: lines(
        'नमस्कार {{1}} 👋, हा {{2}} कडून संदेश आहे.',
        '',
        'हे आमचे प्रॉपर्टी पोर्टल — येथील प्रत्येक लिस्टिंग आमची टीम पडताळून अद्ययावत ठेवते. {{3}}',
        '',
        'उघडण्यासाठी खालील बटण दाबा. ठिकाण, बजेट आणि प्रॉपर्टीच्या प्रकारानुसार शोधा आणि फिल्टर करा, आवडलेल्या प्रॉपर्टी शॉर्टलिस्ट करा आणि पोर्टलवरूनच चौकशी पाठवा — ती थेट माझ्यापर्यंत पोहोचते, आणि फोटो, अचूक ठिकाण व साइट भेटीसह मी पुढे नेईन.'
      ),
      footer: 'थांबवण्यासाठी STOP पाठवा',
    },
  },
  portal_invite_agent: {
    en: {
      body: lines(
        'Hi {{1}} 👋, this is {{2}}.',
        '',
        'Here is our full inventory on our property portal, where every listing is verified and kept up to date by our team. {{3}}',
        '',
        "The button below opens it in agent view. Filter by location, budget and property type for your clients and forward any listing with your own share link — location requests from your clients come to you first, and their details stay with you. Send me the ones they want to see and I'll take it forward with photos, exact locations and site visits."
      ),
      footer: 'Reply STOP to unsubscribe',
    },
    hi: {
      body: lines(
        'नमस्ते {{1}} 👋, यह {{2}} की ओर से संदेश है।',
        '',
        'यह रहा हमारे प्रॉपर्टी पोर्टल पर हमारा पूरा इन्वेंटरी, जहाँ हर लिस्टिंग हमारी टीम द्वारा सत्यापित और अपडेट रखी जाती है। {{3}}',
        '',
        'नीचे दिया बटन इसे एजेंट व्यू में खोलता है। अपने क्लाइंट्स के लिए स्थान, बजट और प्रॉपर्टी के प्रकार से फ़िल्टर करें और कोई भी लिस्टिंग अपने शेयर लिंक से आगे भेजें — आपके क्लाइंट्स के लोकेशन अनुरोध पहले आप तक आते हैं, और उनकी जानकारी आपके पास ही रहती है। जो वे देखना चाहें वे मुझे भेजें, मैं तस्वीरों, सटीक स्थान और साइट विज़िट के साथ आगे बढ़ाऊँगा।'
      ),
      footer: 'बंद करने के लिए STOP भेजें',
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}} 👋, ಇದು {{2}} ಕಡೆಯಿಂದ ಸಂದೇಶ.',
        '',
        'ಇದು ನಮ್ಮ ಆಸ್ತಿ ಪೋರ್ಟಲ್‌ನಲ್ಲಿರುವ ನಮ್ಮ ಸಂಪೂರ್ಣ ಇನ್ವೆಂಟರಿ — ಪ್ರತಿ ಲಿಸ್ಟಿಂಗ್ ಅನ್ನು ನಮ್ಮ ತಂಡ ಪರಿಶೀಲಿಸಿ ನವೀಕೃತವಾಗಿ ಇಡುತ್ತದೆ. {{3}}',
        '',
        'ಕೆಳಗಿನ ಬಟನ್ ಇದನ್ನು ಏಜೆಂಟ್ ವೀಕ್ಷಣೆಯಲ್ಲಿ ತೆರೆಯುತ್ತದೆ. ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ಗಳಿಗಾಗಿ ಸ್ಥಳ, ಬಜೆಟ್ ಮತ್ತು ಆಸ್ತಿ ಪ್ರಕಾರದ ಮೂಲಕ ಫಿಲ್ಟರ್ ಮಾಡಿ ಮತ್ತು ಯಾವುದೇ ಲಿಸ್ಟಿಂಗ್ ಅನ್ನು ನಿಮ್ಮದೇ ಶೇರ್ ಲಿಂಕ್‌ನೊಂದಿಗೆ ಫಾರ್ವರ್ಡ್ ಮಾಡಿ — ನಿಮ್ಮ ಕ್ಲೈಂಟ್‌ಗಳ ಸ್ಥಳ ವಿನಂತಿಗಳು ಮೊದಲು ನಿಮಗೆ ಬರುತ್ತವೆ, ಅವರ ವಿವರಗಳು ನಿಮ್ಮಲ್ಲೇ ಉಳಿಯುತ್ತವೆ. ಅವರು ನೋಡಬಯಸುವವುಗಳನ್ನು ನನಗೆ ಕಳುಹಿಸಿ, ಫೋಟೋಗಳು, ನಿಖರ ಸ್ಥಳ ಮತ್ತು ಸೈಟ್ ಭೇಟಿಯೊಂದಿಗೆ ನಾನು ಮುಂದುವರಿಸುತ್ತೇನೆ.'
      ),
      footer: 'ನಿಲ್ಲಿಸಲು STOP ಕಳುಹಿಸಿ',
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}} 👋, இது {{2}} அனுப்பும் செய்தி.',
        '',
        'இதோ எங்கள் சொத்து போர்ட்டலில் உள்ள எங்கள் முழு இருப்பு — ஒவ்வொரு பட்டியலும் எங்கள் குழுவால் சரிபார்க்கப்பட்டு புதுப்பிக்கப்படுகிறது. {{3}}',
        '',
        'கீழே உள்ள பொத்தான் இதை ஏஜென்ட் பார்வையில் திறக்கும். உங்கள் வாடிக்கையாளர்களுக்காக இடம், பட்ஜெட் மற்றும் சொத்து வகை அடிப்படையில் வடிகட்டி, எந்தப் பட்டியலையும் உங்கள் சொந்த பகிர்வு இணைப்புடன் அனுப்புங்கள் — உங்கள் வாடிக்கையாளர்களின் இட கோரிக்கைகள் முதலில் உங்களிடம் வரும், அவர்களின் விவரங்கள் உங்களிடமே இருக்கும். அவர்கள் பார்க்க விரும்புவதை எனக்கு அனுப்புங்கள், புகைப்படங்கள், சரியான இடம் மற்றும் தள வருகையுடன் நான் தொடர்வேன்.'
      ),
      footer: 'நிறுத்த STOP அனுப்பவும்',
    },
    te: {
      body: lines(
        'నమస్కారం {{1}} 👋, ఇది {{2}} నుండి సందేశం.',
        '',
        'ఇదే మా ప్రాపర్టీ పోర్టల్‌లోని మా పూర్తి ఇన్వెంటరీ — ప్రతి లిస్టింగ్‌ను మా బృందం ధృవీకరించి తాజాగా ఉంచుతుంది. {{3}}',
        '',
        'కింది బటన్ దీన్ని ఏజెంట్ వ్యూలో తెరుస్తుంది. మీ క్లయింట్ల కోసం ప్రాంతం, బడ్జెట్ మరియు ప్రాపర్టీ రకం ప్రకారం ఫిల్టర్ చేసి, ఏ లిస్టింగ్‌నైనా మీ సొంత షేర్ లింక్‌తో ఫార్వర్డ్ చేయండి — మీ క్లయింట్ల లొకేషన్ అభ్యర్థనలు ముందుగా మీకే వస్తాయి, వారి వివరాలు మీ వద్దే ఉంటాయి. వారు చూడాలనుకున్నవి నాకు పంపండి, ఫోటోలు, ఖచ్చితమైన ప్రాంతం మరియు సైట్ సందర్శనతో నేను ముందుకు తీసుకెళ్తాను.'
      ),
      footer: 'ఆపడానికి STOP పంపండి',
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}} 👋, ഇത് {{2}} അയയ്ക്കുന്ന സന്ദേശമാണ്.',
        '',
        'ഇതാ ഞങ്ങളുടെ പ്രോപ്പർട്ടി പോർട്ടലിലെ മുഴുവൻ ഇൻവെന്ററിയും — ഓരോ ലിസ്റ്റിംഗും ഞങ്ങളുടെ ടീം പരിശോധിച്ച് പുതുക്കി സൂക്ഷിക്കുന്നു. {{3}}',
        '',
        'താഴെയുള്ള ബട്ടൺ ഇത് ഏജന്റ് വ്യൂവിൽ തുറക്കും. നിങ്ങളുടെ ക്ലയന്റുകൾക്കായി സ്ഥലം, ബജറ്റ്, പ്രോപ്പർട്ടി തരം എന്നിവ അനുസരിച്ച് ഫിൽട്ടർ ചെയ്ത് ഏത് ലിസ്റ്റിംഗും നിങ്ങളുടെ സ്വന്തം ഷെയർ ലിങ്കോടെ ഫോർവേഡ് ചെയ്യുക — നിങ്ങളുടെ ക്ലയന്റുകളുടെ ലൊക്കേഷൻ അഭ്യർത്ഥനകൾ ആദ്യം നിങ്ങളിലേക്ക് എത്തും, അവരുടെ വിവരങ്ങൾ നിങ്ങളുടെ പക്കൽ തന്നെ നിലനിൽക്കും. അവർ കാണാൻ ആഗ്രഹിക്കുന്നവ എനിക്ക് അയയ്ക്കൂ, ഫോട്ടോകൾ, കൃത്യമായ സ്ഥലം, സൈറ്റ് സന്ദർശനം എന്നിവയുമായി ഞാൻ മുന്നോട്ട് കൊണ്ടുപോകും.'
      ),
      footer: 'നിർത്താൻ STOP അയയ്ക്കുക',
    },
    mr: {
      body: lines(
        'नमस्कार {{1}} 👋, हा {{2}} कडून संदेश आहे.',
        '',
        'हे आमच्या प्रॉपर्टी पोर्टलवरील आमचे संपूर्ण इन्व्हेंटरी — प्रत्येक लिस्टिंग आमची टीम पडताळून अद्ययावत ठेवते. {{3}}',
        '',
        'खालील बटण हे एजंट व्ह्यूमध्ये उघडते. तुमच्या क्लायंट्ससाठी ठिकाण, बजेट आणि प्रॉपर्टीच्या प्रकारानुसार फिल्टर करा आणि कोणतीही लिस्टिंग तुमच्या स्वतःच्या शेअर लिंकसह पुढे पाठवा — तुमच्या क्लायंट्सच्या लोकेशन विनंत्या आधी तुमच्याकडे येतात, आणि त्यांची माहिती तुमच्याकडेच राहते. त्यांना जे पाहायचे ते मला पाठवा, मी फोटो, अचूक ठिकाण व साइट भेटीसह पुढे नेईन.'
      ),
      footer: 'थांबवण्यासाठी STOP पाठवा',
    },
  },
  project_share: {
    en: {
      body: lines(
        'Hi {{1}} 👋',
        '',
        'Here is a project from our listings that you may want to look at:',
        '{{2}}',
        '',
        "Tap the button below to open the project page with its available listings, prices and photos. Reply here and I'll send more details or arrange a site visit."
      ),
      footer: 'Reply STOP to unsubscribe',
    },
    hi: {
      body: lines(
        'नमस्ते {{1}} 👋',
        '',
        'हमारी लिस्टिंग में से यह एक प्रोजेक्ट है जो आपको पसंद आ सकता है:',
        '{{2}}',
        '',
        'प्रोजेक्ट का पेज उसकी उपलब्ध लिस्टिंग, कीमतों और तस्वीरों के साथ खोलने के लिए नीचे दिया बटन दबाएँ। यहाँ जवाब दें, मैं और जानकारी भेजूँगा या साइट विज़िट तय करूँगा।'
      ),
      footer: 'बंद करने के लिए STOP भेजें',
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}} 👋',
        '',
        'ನಮ್ಮ ಲಿಸ್ಟಿಂಗ್‌ಗಳಲ್ಲಿ ನಿಮಗೆ ಇಷ್ಟವಾಗಬಹುದಾದ ಒಂದು ಪ್ರಾಜೆಕ್ಟ್ ಇಲ್ಲಿದೆ:',
        '{{2}}',
        '',
        'ಲಭ್ಯವಿರುವ ಲಿಸ್ಟಿಂಗ್‌ಗಳು, ಬೆಲೆಗಳು ಮತ್ತು ಫೋಟೋಗಳೊಂದಿಗೆ ಪ್ರಾಜೆಕ್ಟ್ ಪುಟವನ್ನು ತೆರೆಯಲು ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ. ಇಲ್ಲಿ ಉತ್ತರಿಸಿ, ನಾನು ಹೆಚ್ಚಿನ ವಿವರಗಳನ್ನು ಕಳುಹಿಸುತ್ತೇನೆ ಅಥವಾ ಸೈಟ್ ಭೇಟಿಯನ್ನು ಏರ್ಪಡಿಸುತ್ತೇನೆ.'
      ),
      footer: 'ನಿಲ್ಲಿಸಲು STOP ಕಳುಹಿಸಿ',
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}} 👋',
        '',
        'எங்கள் பட்டியல்களில் உங்களுக்குப் பிடிக்கக்கூடிய ஒரு திட்டம் இதோ:',
        '{{2}}',
        '',
        'கிடைக்கும் பட்டியல்கள், விலைகள் மற்றும் புகைப்படங்களுடன் திட்டப் பக்கத்தைத் திறக்க கீழே உள்ள பொத்தானை அழுத்தவும். இங்கே பதிலளியுங்கள், நான் கூடுதல் விவரங்களை அனுப்புவேன் அல்லது தள வருகையை ஏற்பாடு செய்வேன்.'
      ),
      footer: 'நிறுத்த STOP அனுப்பவும்',
    },
    te: {
      body: lines(
        'నమస్కారం {{1}} 👋',
        '',
        'మా లిస్టింగ్‌లలో మీకు నచ్చే అవకాశం ఉన్న ఒక ప్రాజెక్ట్ ఇదిగో:',
        '{{2}}',
        '',
        'అందుబాటులో ఉన్న లిస్టింగ్‌లు, ధరలు మరియు ఫోటోలతో ప్రాజెక్ట్ పేజీని తెరవడానికి కింది బటన్ నొక్కండి. ఇక్కడ రిప్లై ఇవ్వండి, నేను మరిన్ని వివరాలు పంపుతాను లేదా సైట్ సందర్శన ఏర్పాటు చేస్తాను.'
      ),
      footer: 'ఆపడానికి STOP పంపండి',
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}} 👋',
        '',
        'ഞങ്ങളുടെ ലിസ്റ്റിംഗുകളിൽ നിങ്ങൾക്ക് ഇഷ്ടപ്പെടാവുന്ന ഒരു പ്രോജക്റ്റ് ഇതാ:',
        '{{2}}',
        '',
        'ലഭ്യമായ ലിസ്റ്റിംഗുകൾ, വിലകൾ, ഫോട്ടോകൾ എന്നിവയോടെ പ്രോജക്റ്റ് പേജ് തുറക്കാൻ താഴെയുള്ള ബട്ടൺ അമർത്തുക. ഇവിടെ മറുപടി നൽകൂ, ഞാൻ കൂടുതൽ വിവരങ്ങൾ അയയ്ക്കാം അല്ലെങ്കിൽ സൈറ്റ് സന്ദർശനം ഒരുക്കാം.'
      ),
      footer: 'നിർത്താൻ STOP അയയ്ക്കുക',
    },
    mr: {
      body: lines(
        'नमस्कार {{1}} 👋',
        '',
        'आमच्या लिस्टिंगमधील हा एक प्रोजेक्ट आहे जो तुम्हाला आवडू शकतो:',
        '{{2}}',
        '',
        'उपलब्ध लिस्टिंग, किमती आणि फोटोंसह प्रोजेक्टचे पेज उघडण्यासाठी खालील बटण दाबा. येथे उत्तर द्या, मी अधिक माहिती पाठवीन किंवा साइट भेट ठरवीन.'
      ),
      footer: 'थांबवण्यासाठी STOP पाठवा',
    },
  },
  portfolio_access: {
    en: {
      body: lines(
        'Hi {{1}}, this is an account notice from {{2}}.',
        '',
        'Your Portfolio is now active and linked to this WhatsApp number. It shows the records kept for you: properties matched to your requirement and your shortlist as a buyer, or enquiries, site visits and bids on your property as an owner.',
        '',
        'To sign in, tap the button below.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, यह {{2}} की ओर से खाते से जुड़ी सूचना है।',
        '',
        'आपका पोर्टफोलियो अब सक्रिय है और इस WhatsApp नंबर से जुड़ा है। इसमें आपके लिए रखे गए रिकॉर्ड दिखते हैं: खरीदार के रूप में आपकी आवश्यकता से मेल खाती प्रॉपर्टी और आपकी शॉर्टलिस्ट, या मालिक के रूप में आपकी प्रॉपर्टी पर आई पूछताछ, साइट विज़िट और बोलियाँ।',
        '',
        'साइन इन करने के लिए नीचे दिया बटन दबाएँ।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ಇದು {{2}} ಕಡೆಯಿಂದ ಖಾತೆ ಸೂಚನೆ.',
        '',
        'ನಿಮ್ಮ Portfolio ಈಗ ಸಕ್ರಿಯವಾಗಿದೆ ಮತ್ತು ಈ WhatsApp ಸಂಖ್ಯೆಗೆ ಲಿಂಕ್ ಆಗಿದೆ. ನಿಮಗಾಗಿ ಇಟ್ಟಿರುವ ದಾಖಲೆಗಳು ಇದರಲ್ಲಿ ಕಾಣುತ್ತವೆ: ಖರೀದಿದಾರರಾಗಿ ನಿಮ್ಮ ಅಗತ್ಯಕ್ಕೆ ಹೊಂದುವ ಆಸ್ತಿಗಳು ಮತ್ತು ನಿಮ್ಮ ಶಾರ್ಟ್‌ಲಿಸ್ಟ್, ಅಥವಾ ಮಾಲೀಕರಾಗಿ ನಿಮ್ಮ ಆಸ್ತಿಯ ಮೇಲಿನ ವಿಚಾರಣೆಗಳು, ಸೈಟ್ ಭೇಟಿಗಳು ಮತ್ತು ಬಿಡ್‌ಗಳು.',
        '',
        'ಸೈನ್ ಇನ್ ಮಾಡಲು ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, இது {{2}} அனுப்பும் கணக்கு அறிவிப்பு.',
        '',
        'உங்கள் Portfolio இப்போது செயலில் உள்ளது, இந்த WhatsApp எண்ணுடன் இணைக்கப்பட்டுள்ளது. உங்களுக்காக வைக்கப்பட்ட பதிவுகள் இதில் தெரியும்: வாங்குபவராக உங்கள் தேவைக்குப் பொருந்தும் சொத்துகள் மற்றும் உங்கள் ஷார்ட்லிஸ்ட், அல்லது உரிமையாளராக உங்கள் சொத்தின் மீதான விசாரணைகள், தள வருகைகள் மற்றும் ஏலங்கள்.',
        '',
        'உள்நுழைய கீழே உள்ள பொத்தானை அழுத்தவும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, ఇది {{2}} తరఫున ఖాతా సమాచారం.',
        '',
        'మీ Portfolio ఇప్పుడు సక్రియంగా ఉంది మరియు ఈ WhatsApp నంబర్‌కు లింక్ అయింది. మీ కోసం ఉంచిన రికార్డులు ఇందులో కనిపిస్తాయి: కొనుగోలుదారుగా మీ అవసరానికి సరిపోయే ఆస్తులు మరియు మీ షార్ట్‌లిస్ట్, లేదా యజమానిగా మీ ఆస్తిపై వచ్చిన విచారణలు, సైట్ సందర్శనలు మరియు బిడ్‌లు.',
        '',
        'సైన్ ఇన్ చేయడానికి కింది బటన్ నొక్కండి.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, ഇത് {{2}} അയക്കുന്ന അക്കൗണ്ട് അറിയിപ്പാണ്.',
        '',
        'നിങ്ങളുടെ Portfolio ഇപ്പോൾ സജീവമാണ്, ഈ WhatsApp നമ്പറുമായി ബന്ധിപ്പിച്ചിരിക്കുന്നു. നിങ്ങൾക്കായി സൂക്ഷിച്ചിരിക്കുന്ന രേഖകൾ ഇതിൽ കാണാം: വാങ്ങുന്നയാളെന്ന നിലയിൽ നിങ്ങളുടെ ആവശ്യത്തിന് ചേരുന്ന വസ്തുക്കളും നിങ്ങളുടെ ഷോർട്ട്‌ലിസ്റ്റും, അല്ലെങ്കിൽ ഉടമയെന്ന നിലയിൽ നിങ്ങളുടെ വസ്തുവിന്മേലുള്ള അന്വേഷണങ്ങൾ, സൈറ്റ് സന്ദർശനങ്ങൾ, ബിഡുകൾ.',
        '',
        'സൈൻ ഇൻ ചെയ്യാൻ താഴെയുള്ള ബട്ടൺ അമർത്തുക.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, ही {{2}} कडून खात्याबाबत सूचना आहे.',
        '',
        'तुमचा पोर्टफोलिओ आता सक्रिय आहे आणि या WhatsApp नंबरशी जोडलेला आहे. त्यात तुमच्यासाठी ठेवलेल्या नोंदी दिसतात: खरेदीदार म्हणून तुमच्या गरजेशी जुळणाऱ्या मालमत्ता आणि तुमची शॉर्टलिस्ट, किंवा मालक म्हणून तुमच्या मालमत्तेवरील चौकशी, साइट भेटी आणि बोली.',
        '',
        'साइन इन करण्यासाठी खालील बटण दाबा.'
      ),
    },
  },

  requirement_review: {
    en: {
      body: lines(
        'Hi {{1}}, this is a request from {{2}} to verify the property requirement recorded for your enquiry.',
        '',
        'Please review or correct the property types, preferred locations and budget. The details you submit will update your enquiry record.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, यह {{2}} की ओर से आपकी पूछताछ में दर्ज प्रॉपर्टी आवश्यकता की पुष्टि का अनुरोध है।',
        '',
        'कृपया प्रॉपर्टी के प्रकार, पसंदीदा स्थान और बजट की समीक्षा करें या उन्हें सही करें। आपके द्वारा भेजे गए विवरण से आपका पूछताछ रिकॉर्ड अपडेट होगा।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ವಿಚಾರಣೆಯಲ್ಲಿ ದಾಖಲಾದ ಆಸ್ತಿ ಅಗತ್ಯವನ್ನು ಪರಿಶೀಲಿಸಲು {{2}} ಕಡೆಯಿಂದ ಈ ವಿನಂತಿ.',
        '',
        'ದಯವಿಟ್ಟು ಆಸ್ತಿ ಪ್ರಕಾರಗಳು, ಆದ್ಯತೆಯ ಸ್ಥಳಗಳು ಮತ್ತು ಬಜೆಟ್ ಅನ್ನು ಪರಿಶೀಲಿಸಿ ಅಥವಾ ಸರಿಪಡಿಸಿ. ನೀವು ಸಲ್ಲಿಸುವ ವಿವರಗಳು ನಿಮ್ಮ ವಿಚಾರಣೆ ದಾಖಲೆಯನ್ನು ನವೀಕರಿಸುತ್ತವೆ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் விசாரணையில் பதிவான சொத்து தேவையைச் சரிபார்க்க {{2}} சார்பாக இந்தக் கோரிக்கை அனுப்பப்பட்டுள்ளது.',
        '',
        'சொத்து வகைகள், விருப்பமான இடங்கள் மற்றும் பட்ஜெட்டை சரிபார்த்து தேவையெனில் திருத்தவும். நீங்கள் சமர்ப்பிக்கும் விவரங்கள் உங்கள் விசாரணைப் பதிவை புதுப்பிக்கும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ విచారణలో నమోదైన ఆస్తి అవసరాన్ని ధృవీకరించేందుకు {{2}} తరఫున ఈ అభ్యర్థన.',
        '',
        'దయచేసి ఆస్తి రకాలు, ఇష్టమైన ప్రాంతాలు మరియు బడ్జెట్‌ను పరిశీలించి అవసరమైతే సరిచేయండి. మీరు సమర్పించే వివరాలతో మీ విచారణ రికార్డు నవీకరించబడుతుంది.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ അന്വേഷണത്തിൽ രേഖപ്പെടുത്തിയ വസ്തു ആവശ്യം പരിശോധിക്കാൻ {{2}} അയക്കുന്ന അഭ്യർത്ഥനയാണിത്.',
        '',
        'വസ്തുവിന്റെ തരങ്ങൾ, ഇഷ്ടമുള്ള സ്ഥലങ്ങൾ, ബജറ്റ് എന്നിവ പരിശോധിച്ച് ആവശ്യമെങ്കിൽ തിരുത്തുക. നിങ്ങൾ സമർപ്പിക്കുന്ന വിവരങ്ങൾ നിങ്ങളുടെ അന്വേഷണ രേഖ പുതുക്കും.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या चौकशीत नोंदवलेल्या मालमत्ता गरजेची पडताळणी करण्यासाठी {{2}} कडून ही विनंती आहे.',
        '',
        'कृपया मालमत्तेचे प्रकार, पसंतीची ठिकाणे आणि बजेट तपासा किंवा दुरुस्त करा. तुम्ही सादर केलेल्या तपशीलांनुसार तुमची चौकशी नोंद अपडेट होईल.'
      ),
    },
  },

  property_alert: {
    en: {
      body: lines(
        'Hi {{1}}, here are the details for your property enquiry with {{2}}:',
        '',
        'Property: {{3}}',
        'Details: {{4}}',
        'Location: {{5}}',
        '',
        'Reply to this message if you need any further information about this enquiry.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ का विवरण {{2}} की ओर से नीचे दिया है:',
        '',
        'प्रॉपर्टी: {{3}}',
        'विवरण: {{4}}',
        'स्थान: {{5}}',
        '',
        'इस पूछताछ के बारे में और जानकारी चाहिए तो इस संदेश का उत्तर दें।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಯ ವಿವರಗಳು {{2}} ಕಡೆಯಿಂದ ಇಲ್ಲಿವೆ:',
        '',
        'ಆಸ್ತಿ: {{3}}',
        'ವಿವರಗಳು: {{4}}',
        'ಸ್ಥಳ: {{5}}',
        '',
        'ಈ ವಿಚಾರಣೆಯ ಬಗ್ಗೆ ಹೆಚ್ಚಿನ ಮಾಹಿತಿ ಬೇಕಿದ್ದರೆ ಈ ಸಂದೇಶಕ್ಕೆ ಉತ್ತರಿಸಿ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணையின் விவரங்கள் {{2}} சார்பாக:',
        '',
        'சொத்து: {{3}}',
        'விவரங்கள்: {{4}}',
        'இடம்: {{5}}',
        '',
        'இந்த விசாரணை குறித்து மேலும் தகவல் தேவைப்பட்டால் இந்தச் செய்திக்கு பதிலளிக்கவும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణ వివరాలు {{2}} తరఫున ఇవి:',
        '',
        'ఆస్తి: {{3}}',
        'వివరాలు: {{4}}',
        'స్థానం: {{5}}',
        '',
        'ఈ విచారణ గురించి మరింత సమాచారం కావాలంటే ఈ సందేశానికి బదులివ్వండి.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണത്തിന്റെ വിവരങ്ങൾ {{2}} നൽകുന്നു:',
        '',
        'വസ്തു: {{3}}',
        'വിവരങ്ങൾ: {{4}}',
        'സ്ഥലം: {{5}}',
        '',
        'ഈ അന്വേഷണത്തെക്കുറിച്ച് കൂടുതൽ വിവരം വേണമെങ്കിൽ ഈ സന്ദേശത്തിന് മറുപടി നൽകുക.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीचे तपशील {{2}} कडून:',
        '',
        'मालमत्ता: {{3}}',
        'तपशील: {{4}}',
        'ठिकाण: {{5}}',
        '',
        'या चौकशीबद्दल अधिक माहिती हवी असल्यास या संदेशाला उत्तर द्या.'
      ),
    },
  },

  property_enquiry_photos: {
    en: {
      body: lines(
        'Hi {{1}}, sharing the photos you requested for your property enquiry with {{2}}:',
        '',
        'Property: {{3}}',
        'Details: {{4}}',
        'Location: {{5}}',
        'Google Maps: {{6}}',
        '',
        'Reply to this message if you need any further information about this enquiry.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ के लिए माँगी गई तस्वीरें {{2}} की ओर से भेज रहे हैं:',
        '',
        'प्रॉपर्टी: {{3}}',
        'विवरण: {{4}}',
        'स्थान: {{5}}',
        'Google Maps: {{6}}',
        '',
        'इस पूछताछ के बारे में और जानकारी चाहिए तो इस संदेश का उत्तर दें।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಗಾಗಿ ಕೇಳಿದ ಫೋಟೋಗಳನ್ನು {{2}} ಕಡೆಯಿಂದ ಕಳುಹಿಸುತ್ತಿದ್ದೇವೆ:',
        '',
        'ಆಸ್ತಿ: {{3}}',
        'ವಿವರಗಳು: {{4}}',
        'ಸ್ಥಳ: {{5}}',
        'Google Maps: {{6}}',
        '',
        'ಈ ವಿಚಾರಣೆಯ ಬಗ್ಗೆ ಹೆಚ್ಚಿನ ಮಾಹಿತಿ ಬೇಕಿದ್ದರೆ ಈ ಸಂದೇಶಕ್ಕೆ ಉತ್ತರಿಸಿ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணைக்காக நீங்கள் கேட்ட புகைப்படங்கள் {{2}} சார்பாக:',
        '',
        'சொத்து: {{3}}',
        'விவரங்கள்: {{4}}',
        'இடம்: {{5}}',
        'Google Maps: {{6}}',
        '',
        'இந்த விசாரணை குறித்து மேலும் தகவல் தேவைப்பட்டால் இந்தச் செய்திக்கு பதிலளிக்கவும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణ కోసం మీరు అడిగిన ఫోటోలు {{2}} తరఫున:',
        '',
        'ఆస్తి: {{3}}',
        'వివరాలు: {{4}}',
        'స్థానం: {{5}}',
        'Google Maps: {{6}}',
        '',
        'ఈ విచారణ గురించి మరింత సమాచారం కావాలంటే ఈ సందేశానికి బదులివ్వండి.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണത്തിനായി ആവശ്യപ്പെട്ട ചിത്രങ്ങൾ {{2}} അയയ്ക്കുന്നു:',
        '',
        'വസ്തു: {{3}}',
        'വിവരങ്ങൾ: {{4}}',
        'സ്ഥലം: {{5}}',
        'Google Maps: {{6}}',
        '',
        'ഈ അന്വേഷണത്തെക്കുറിച്ച് കൂടുതൽ വിവരം വേണമെങ്കിൽ ഈ സന്ദേശത്തിന് മറുപടി നൽകുക.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीसाठी मागवलेले फोटो {{2}} कडून पाठवत आहोत:',
        '',
        'मालमत्ता: {{3}}',
        'तपशील: {{4}}',
        'ठिकाण: {{5}}',
        'Google Maps: {{6}}',
        '',
        'या चौकशीबद्दल अधिक माहिती हवी असल्यास या संदेशाला उत्तर द्या.'
      ),
    },
  },

  location_reveal: {
    en: {
      body: lines(
        '📍 *Location Request Approved*',
        '',
        'Hi {{1}}, your request for the exact location of {{2}} has been approved by the listing team.',
        '',
        '📐 {{3}}',
        '📍 {{4}}',
        '',
        'Tap the button below to view the address, map pin and full photos. The link stays valid for 48 hours.'
      ),
    },
    hi: {
      body: lines(
        '📍 *स्थान अनुरोध स्वीकृत*',
        '',
        'नमस्ते {{1}}, आपने जिस प्रॉपर्टी का सटीक स्थान माँगा था — {{2}} — उसे लिस्टिंग टीम ने स्वीकृत कर दिया है।',
        '',
        '📐 {{3}}',
        '📍 {{4}}',
        '',
        'पता, मैप पिन और सभी तस्वीरें देखने के लिए नीचे दिए बटन पर टैप करें। यह लिंक 48 घंटे तक वैध रहेगा।'
      ),
    },
    kn: {
      body: lines(
        '📍 *ಸ್ಥಳ ವಿನಂತಿ ಅನುಮೋದನೆಗೊಂಡಿದೆ*',
        '',
        'ನಮಸ್ಕಾರ {{1}}, ನೀವು ನಿಖರ ಸ್ಥಳ ಕೇಳಿದ ಆಸ್ತಿ — {{2}} — ಅನ್ನು ಲಿಸ್ಟಿಂಗ್ ತಂಡ ಅನುಮೋದಿಸಿದೆ.',
        '',
        '📐 {{3}}',
        '📍 {{4}}',
        '',
        'ವಿಳಾಸ, ನಕ್ಷೆ ಮತ್ತು ಎಲ್ಲ ಫೋಟೋಗಳನ್ನು ನೋಡಲು ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ. ಈ ಲಿಂಕ್ 48 ಗಂಟೆ ಮಾನ್ಯವಾಗಿರುತ್ತದೆ.'
      ),
    },
    ta: {
      body: lines(
        '📍 *இட கோரிக்கை அங்கீகரிக்கப்பட்டது*',
        '',
        'வணக்கம் {{1}}, நீங்கள் சரியான இடம் கேட்ட சொத்து — {{2}} — பட்டியல் குழுவால் அங்கீகரிக்கப்பட்டது.',
        '',
        '📐 {{3}}',
        '📍 {{4}}',
        '',
        'முகவரி, வரைபடம் மற்றும் அனைத்து புகைப்படங்களையும் காண கீழே உள்ள பொத்தானை அழுத்தவும். இந்த இணைப்பு 48 மணி நேரம் செல்லுபடியாகும்.'
      ),
    },
    te: {
      body: lines(
        '📍 *స్థాన అభ్యర్థన ఆమోదించబడింది*',
        '',
        'నమస్కారం {{1}}, మీరు ఖచ్చితమైన స్థానం అడిగిన ఆస్తి — {{2}} — లిస్టింగ్ బృందం ఆమోదించింది.',
        '',
        '📐 {{3}}',
        '📍 {{4}}',
        '',
        'చిరునామా, మ్యాప్ మరియు అన్ని ఫోటోలు చూడటానికి కింది బటన్ నొక్కండి. ఈ లింక్ 48 గంటలు చెల్లుబాటు అవుతుంది.'
      ),
    },
    ml: {
      body: lines(
        '📍 *സ്ഥല അഭ്യർത്ഥന അംഗീകരിച്ചു*',
        '',
        'നമസ്കാരം {{1}}, നിങ്ങൾ കൃത്യമായ സ്ഥാനം ആവശ്യപ്പെട്ട വസ്തു — {{2}} — ലിസ്റ്റിംഗ് ടീം അംഗീകരിച്ചു.',
        '',
        '📐 {{3}}',
        '📍 {{4}}',
        '',
        'വിലാസം, മാപ്പ്, എല്ലാ ചിത്രങ്ങളും കാണാൻ താഴെയുള്ള ബട്ടൺ അമർത്തുക. ഈ ലിങ്ക് 48 മണിക്കൂർ സാധുവാണ്.'
      ),
    },
    mr: {
      body: lines(
        '📍 *ठिकाण विनंती मंजूर*',
        '',
        'नमस्कार {{1}}, तुम्ही अचूक ठिकाण मागितलेली मालमत्ता — {{2}} — लिस्टिंग टीमने मंजूर केली आहे.',
        '',
        '📐 {{3}}',
        '📍 {{4}}',
        '',
        'पत्ता, नकाशा आणि सर्व फोटो पाहण्यासाठी खालील बटण दाबा. ही लिंक 48 तास वैध राहील.'
      ),
    },
  },

  listing_access: {
    en: {
      body: lines(
        '🔓 *Listing Access Approved*',
        '',
        'Hi {{1}}, your request to view the full listing of {{2}} has been approved by the listing team.',
        '',
        '📐 {{3}}',
        '',
        'Tap the button below to open the listing with full photos, address and map pin. The link stays valid for 7 days. Please do not forward the link or photos.'
      ),
    },
    hi: {
      body: lines(
        '🔓 *लिस्टिंग एक्सेस स्वीकृत*',
        '',
        'नमस्ते {{1}}, आपने जिस प्रॉपर्टी की पूरी लिस्टिंग देखने का अनुरोध किया था — {{2}} — उसे लिस्टिंग टीम ने स्वीकृत कर दिया है।',
        '',
        '📐 {{3}}',
        '',
        'सभी तस्वीरें, पता और मैप पिन के साथ लिस्टिंग खोलने के लिए नीचे दिए बटन पर टैप करें। यह लिंक 7 दिनों तक वैध रहेगा। कृपया लिंक या तस्वीरें आगे न भेजें।'
      ),
    },
    kn: {
      body: lines(
        '🔓 *ಲಿಸ್ಟಿಂಗ್ ಪ್ರವೇಶ ಅನುಮೋದನೆಗೊಂಡಿದೆ*',
        '',
        'ನಮಸ್ಕಾರ {{1}}, ನೀವು ಪೂರ್ಣ ಲಿಸ್ಟಿಂಗ್ ನೋಡಲು ಕೇಳಿದ ಆಸ್ತಿ — {{2}} — ಅನ್ನು ಲಿಸ್ಟಿಂಗ್ ತಂಡ ಅನುಮೋದಿಸಿದೆ.',
        '',
        '📐 {{3}}',
        '',
        'ಎಲ್ಲ ಫೋಟೋಗಳು, ವಿಳಾಸ ಮತ್ತು ನಕ್ಷೆಯೊಂದಿಗೆ ಲಿಸ್ಟಿಂಗ್ ತೆರೆಯಲು ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ. ಈ ಲಿಂಕ್ 7 ದಿನ ಮಾನ್ಯವಾಗಿರುತ್ತದೆ. ದಯವಿಟ್ಟು ಲಿಂಕ್ ಅಥವಾ ಫೋಟೋಗಳನ್ನು ಫಾರ್ವರ್ಡ್ ಮಾಡಬೇಡಿ.'
      ),
    },
    ta: {
      body: lines(
        '🔓 *பட்டியல் அணுகல் அங்கீகரிக்கப்பட்டது*',
        '',
        'வணக்கம் {{1}}, நீங்கள் முழு பட்டியலைப் பார்க்கக் கேட்ட சொத்து — {{2}} — பட்டியல் குழுவால் அங்கீகரிக்கப்பட்டது.',
        '',
        '📐 {{3}}',
        '',
        'அனைத்து புகைப்படங்கள், முகவரி மற்றும் வரைபடத்துடன் பட்டியலைத் திறக்க கீழே உள்ள பொத்தானை அழுத்தவும். இந்த இணைப்பு 7 நாட்கள் செல்லுபடியாகும். இணைப்பையோ புகைப்படங்களையோ பகிர வேண்டாம்.'
      ),
    },
    te: {
      body: lines(
        '🔓 *లిస్టింగ్ యాక్సెస్ ఆమోదించబడింది*',
        '',
        'నమస్కారం {{1}}, మీరు పూర్తి లిస్టింగ్ చూడాలని అడిగిన ఆస్తి — {{2}} — లిస్టింగ్ బృందం ఆమోదించింది.',
        '',
        '📐 {{3}}',
        '',
        'అన్ని ఫోటోలు, చిరునామా మరియు మ్యాప్‌తో లిస్టింగ్ తెరవడానికి కింది బటన్ నొక్కండి. ఈ లింక్ 7 రోజులు చెల్లుబాటు అవుతుంది. దయచేసి లింక్ లేదా ఫోటోలను ఫార్వర్డ్ చేయవద్దు.'
      ),
    },
    ml: {
      body: lines(
        '🔓 *ലിസ്റ്റിംഗ് ആക്സസ് അംഗീകരിച്ചു*',
        '',
        'നമസ്കാരം {{1}}, നിങ്ങൾ പൂർണ്ണ ലിസ്റ്റിംഗ് കാണാൻ ആവശ്യപ്പെട്ട വസ്തു — {{2}} — ലിസ്റ്റിംഗ് ടീം അംഗീകരിച്ചു.',
        '',
        '📐 {{3}}',
        '',
        'എല്ലാ ഫോട്ടോകളും വിലാസവും മാപ്പും ഉൾപ്പെടെ ലിസ്റ്റിംഗ് തുറക്കാൻ താഴെയുള്ള ബട്ടൺ അമർത്തുക. ഈ ലിങ്ക് 7 ദിവസം സാധുവാണ്. ദയവായി ലിങ്കോ ഫോട്ടോകളോ ഫോർവേഡ് ചെയ്യരുത്.'
      ),
    },
    mr: {
      body: lines(
        '🔓 *लिस्टिंग प्रवेश मंजूर*',
        '',
        'नमस्कार {{1}}, तुम्ही ज्या मालमत्तेची पूर्ण लिस्टिंग पाहण्याची विनंती केली होती — {{2}} — ती लिस्टिंग टीमने मंजूर केली आहे.',
        '',
        '📐 {{3}}',
        '',
        'सर्व फोटो, पत्ता आणि नकाशा पिनसह लिस्टिंग उघडण्यासाठी खालील बटणावर टॅप करा. ही लिंक 7 दिवस वैध राहील. कृपया लिंक किंवा फोटो पुढे पाठवू नका.'
      ),
    },
  },

  location_consent_request: {
    en: {
      body: lines(
        'Location access consent request',
        '',
        'Hi {{1}}, a contact who received {{2}} through your shared link requested protected property access.',
        '',
        'Requester: {{3}}',
        '',
        'Their identity remains masked from the listing side. Approve to forward this request for the next consent step, or decline to close it.'
      ),
    },
    hi: {
      body: lines(
        'स्थान पहुँच सहमति अनुरोध',
        '',
        'नमस्ते {{1}}, आपके साझा लिंक से {{2}} देखने वाले एक संपर्क ने सुरक्षित प्रॉपर्टी पहुँच माँगी है।',
        '',
        'अनुरोधकर्ता: {{3}}',
        '',
        'उनकी पहचान लिस्टिंग पक्ष से छिपी रहेगी। अगले सहमति चरण के लिए मंज़ूर करें या अनुरोध बंद करने के लिए अस्वीकार करें।'
      ),
    },
    kn: {
      body: lines(
        'ಸ್ಥಳ ಪ್ರವೇಶ ಸಮ್ಮತಿ ವಿನಂತಿ',
        '',
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಹಂಚಿದ ಲಿಂಕ್ ಮೂಲಕ {{2}} ನೋಡಿದ ಸಂಪರ್ಕವು ಸುರಕ್ಷಿತ ಆಸ್ತಿ ಪ್ರವೇಶವನ್ನು ಕೇಳಿದೆ.',
        '',
        'ವಿನಂತಿದಾರ: {{3}}',
        '',
        'ಅವರ ಗುರುತು ಲಿಸ್ಟಿಂಗ್ ತಂಡದಿಂದ ಮರೆಮಾಡಲ್ಪಡುತ್ತದೆ. ಮುಂದಿನ ಸಮ್ಮತಿ ಹಂತಕ್ಕೆ ಕಳುಹಿಸಲು ಅನುಮೋದಿಸಿ ಅಥವಾ ಮುಚ್ಚಲು ನಿರಾಕರಿಸಿ.'
      ),
    },
    ta: {
      body: lines(
        'இட அணுகல் ஒப்புதல் கோரிக்கை',
        '',
        'வணக்கம் {{1}}, நீங்கள் பகிர்ந்த இணைப்பில் {{2}} பார்த்த ஒருவர் பாதுகாக்கப்பட்ட சொத்து அணுகலைக் கோரியுள்ளார்.',
        '',
        'கோரியவர்: {{3}}',
        '',
        'அவரது அடையாளம் பட்டியல் தரப்பிலிருந்து மறைக்கப்படும். அடுத்த ஒப்புதல் படிக்கு அனுப்ப ஏற்கவும் அல்லது மூட நிராகரிக்கவும்.'
      ),
    },
    te: {
      body: lines(
        'స్థల యాక్సెస్ సమ్మతి అభ్యర్థన',
        '',
        'నమస్కారం {{1}}, మీరు పంచిన లింక్ ద్వారా {{2}} చూసిన వ్యక్తి రక్షిత ఆస్తి యాక్సెస్ కోరారు.',
        '',
        'అభ్యర్థి: {{3}}',
        '',
        'వారి గుర్తింపు లిస్టింగ్ వైపు కనిపించదు. తదుపరి సమ్మతి దశకు పంపేందుకు ఆమోదించండి లేదా మూసేందుకు తిరస్కరించండి.'
      ),
    },
    ml: {
      body: lines(
        'സ്ഥല പ്രവേശന സമ്മത അഭ്യർത്ഥന',
        '',
        'നമസ്കാരം {{1}}, നിങ്ങൾ പങ്കിട്ട ലിങ്കിലൂടെ {{2}} കണ്ട ഒരാൾ സുരക്ഷിത വസ്തു പ്രവേശനം അഭ്യർത്ഥിച്ചു.',
        '',
        'അഭ്യർത്ഥകൻ: {{3}}',
        '',
        'അവരുടെ തിരിച്ചറിയൽ ലിസ്റ്റിംഗ് ഭാഗത്ത് നിന്ന് മറച്ചിരിക്കും. അടുത്ത സമ്മത ഘട്ടത്തിലേക്ക് അയയ്ക്കാൻ അംഗീകരിക്കുക അല്ലെങ്കിൽ അടയ്ക്കാൻ നിരസിക്കുക.'
      ),
    },
    mr: {
      body: lines(
        'स्थान प्रवेश संमती विनंती',
        '',
        'नमस्कार {{1}}, तुम्ही शेअर केलेल्या लिंकवरून {{2}} पाहिलेल्या संपर्काने सुरक्षित मालमत्ता प्रवेश मागितला आहे.',
        '',
        'विनंतीकर्ता: {{3}}',
        '',
        'त्यांची ओळख लिस्टिंग बाजूपासून लपवली जाईल. पुढील संमती टप्प्यासाठी मंजूर करा किंवा बंद करण्यासाठी नाकारा.'
      ),
    },
  },

  location_owner_decision: {
    en: {
      body: lines(
        'Protected property access decision',
        '',
        'Request: {{1}}',
        'Property: {{2}}',
        'Requester: {{3}}',
        '',
        'Approve to release {{4}} to this requester, or reject to close the request. You can also decide from the dashboard.'
      ),
    },
    hi: {
      body: lines(
        'सुरक्षित प्रॉपर्टी पहुँच निर्णय',
        '',
        'अनुरोध: {{1}}',
        'प्रॉपर्टी: {{2}}',
        'अनुरोधकर्ता: {{3}}',
        '',
        'इस अनुरोधकर्ता को {{4}} देने के लिए मंज़ूर करें या अनुरोध बंद करने के लिए अस्वीकार करें। निर्णय डैशबोर्ड से भी कर सकते हैं।'
      ),
    },
    kn: {
      body: lines(
        'ಸುರಕ್ಷಿತ ಆಸ್ತಿ ಪ್ರವೇಶ ನಿರ್ಧಾರ',
        '',
        'ವಿನಂತಿ: {{1}}',
        'ಆಸ್ತಿ: {{2}}',
        'ವಿನಂತಿದಾರ: {{3}}',
        '',
        'ಈ ವಿನಂತಿದಾರರಿಗೆ {{4}} ನೀಡಲು ಅನುಮೋದಿಸಿ ಅಥವಾ ವಿನಂತಿಯನ್ನು ಮುಚ್ಚಲು ನಿರಾಕರಿಸಿ. ಡ್ಯಾಶ್‌ಬೋರ್ಡ್‌ನಲ್ಲೂ ನಿರ್ಧರಿಸಬಹುದು.'
      ),
    },
    ta: {
      body: lines(
        'பாதுகாக்கப்பட்ட சொத்து அணுகல் முடிவு',
        '',
        'கோரிக்கை: {{1}}',
        'சொத்து: {{2}}',
        'கோரியவர்: {{3}}',
        '',
        'இந்த நபருக்கு {{4}} வழங்க ஏற்கவும் அல்லது கோரிக்கையை மூட நிராகரிக்கவும். டாஷ்போர்டிலும் முடிவு செய்யலாம்.'
      ),
    },
    te: {
      body: lines(
        'రక్షిత ఆస్తి యాక్సెస్ నిర్ణయం',
        '',
        'అభ్యర్థన: {{1}}',
        'ఆస్తి: {{2}}',
        'అభ్యర్థి: {{3}}',
        '',
        'ఈ అభ్యర్థికి {{4}} ఇవ్వడానికి ఆమోదించండి లేదా అభ్యర్థనను మూసేందుకు తిరస్కరించండి. డ్యాష్‌బోర్డ్‌లో కూడా నిర్ణయించవచ్చు.'
      ),
    },
    ml: {
      body: lines(
        'സുരക്ഷിത വസ്തു പ്രവേശന തീരുമാനം',
        '',
        'അഭ്യർത്ഥന: {{1}}',
        'വസ്തു: {{2}}',
        'അഭ്യർത്ഥകൻ: {{3}}',
        '',
        'ഈ വ്യക്തിക്ക് {{4}} നൽകാൻ അംഗീകരിക്കുക അല്ലെങ്കിൽ അഭ്യർത്ഥന അടയ്ക്കാൻ നിരസിക്കുക. ഡാഷ്ബോർഡിലും തീരുമാനിക്കാം.'
      ),
    },
    mr: {
      body: lines(
        'सुरक्षित मालमत्ता प्रवेश निर्णय',
        '',
        'विनंती: {{1}}',
        'मालमत्ता: {{2}}',
        'विनंतीकर्ता: {{3}}',
        '',
        'या विनंतीकर्त्याला {{4}} देण्यासाठी मंजूर करा किंवा विनंती बंद करण्यासाठी नाकारा. डॅशबोर्डवरूनही निर्णय घेता येईल.'
      ),
    },
  },

  inventory_update: {
    en: {
      body: lines(
        '🏠 *Selected Property Options*',
        '',
        "Hi {{1}}! I've selected these properties based on what you're looking for:",
        '',
        '{{2}}',
        '',
        'Reply to this message for photos, exact locations, or to book a site visit — I answer personally on this number.'
      ),
      footer: 'Reply STOP to unsubscribe',
    },
    hi: {
      body: lines(
        '🏠 *चुने हुए प्रॉपर्टी विकल्प*',
        '',
        'नमस्ते {{1}}! आपकी जरूरत के अनुसार मैंने ये प्रॉपर्टी विकल्प चुने हैं:',
        '',
        '{{2}}',
        '',
        'तस्वीरें, सटीक स्थान या साइट विज़िट बुक करने के लिए इस संदेश का उत्तर दें — मैं इसी नंबर पर खुद जवाब देता हूँ।'
      ),
      footer: 'बंद करने के लिए STOP भेजें',
    },
    kn: {
      body: lines(
        '🏠 *ಆಯ್ದ ಆಸ್ತಿ ಆಯ್ಕೆಗಳು*',
        '',
        'ನಮಸ್ಕಾರ {{1}}! ನಿಮ್ಮ ಅಗತ್ಯಕ್ಕೆ ತಕ್ಕಂತೆ ನಾನು ಈ ಆಸ್ತಿಗಳನ್ನು ಆಯ್ಕೆ ಮಾಡಿದ್ದೇನೆ:',
        '',
        '{{2}}',
        '',
        'ಫೋಟೋಗಳು, ನಿಖರ ಸ್ಥಳ ಅಥವಾ ಸೈಟ್ ಭೇಟಿಗಾಗಿ ಈ ಸಂದೇಶಕ್ಕೆ ಉತ್ತರಿಸಿ — ನಾನೇ ಈ ಸಂಖ್ಯೆಯಲ್ಲಿ ಉತ್ತರಿಸುತ್ತೇನೆ.'
      ),
      footer: 'ನಿಲ್ಲಿಸಲು STOP ಕಳುಹಿಸಿ',
    },
    ta: {
      body: lines(
        '🏠 *தேர்ந்தெடுக்கப்பட்ட சொத்து வாய்ப்புகள்*',
        '',
        'வணக்கம் {{1}}! உங்கள் தேவைக்கு ஏற்ப இந்த சொத்துகளைத் தேர்ந்தெடுத்துள்ளேன்:',
        '',
        '{{2}}',
        '',
        'புகைப்படங்கள், சரியான இடம் அல்லது தள வருகைக்கு இந்தச் செய்திக்கு பதிலளிக்கவும் — இதே எண்ணில் நானே பதிலளிக்கிறேன்.'
      ),
      footer: 'நிறுத்த STOP அனுப்பவும்',
    },
    te: {
      body: lines(
        '🏠 *ఎంచుకున్న ఆస్తి ఎంపికలు*',
        '',
        'నమస్కారం {{1}}! మీ అవసరానికి అనుగుణంగా ఈ ఆస్తులను ఎంచుకున్నాను:',
        '',
        '{{2}}',
        '',
        'ఫోటోలు, ఖచ్చితమైన స్థానం లేదా సైట్ విజిట్ కోసం ఈ సందేశానికి బదులివ్వండి — ఇదే నంబర్‌లో నేనే స్వయంగా బదులిస్తాను.'
      ),
      footer: 'ఆపడానికి STOP పంపండి',
    },
    ml: {
      body: lines(
        '🏠 *തിരഞ്ഞെടുത്ത പ്രോപ്പർട്ടി ഓപ്ഷനുകൾ*',
        '',
        'നമസ്കാരം {{1}}! നിങ്ങളുടെ ആവശ്യത്തിന് അനുയോജ്യമായ ഈ പ്രോപ്പർട്ടികൾ ഞാൻ തിരഞ്ഞെടുത്തു:',
        '',
        '{{2}}',
        '',
        'ചിത്രങ്ങൾ, കൃത്യമായ സ്ഥാനം അല്ലെങ്കിൽ സൈറ്റ് സന്ദർശനത്തിന് ഈ സന്ദേശത്തിന് മറുപടി നൽകുക — ഈ നമ്പറിൽ ഞാൻ തന്നെ മറുപടി നൽകും.'
      ),
      footer: 'നിർത്താൻ STOP അയയ്ക്കുക',
    },
    mr: {
      body: lines(
        '🏠 *निवडलेले मालमत्ता पर्याय*',
        '',
        'नमस्कार {{1}}! तुमच्या गरजेनुसार मी हे मालमत्ता पर्याय निवडले आहेत:',
        '',
        '{{2}}',
        '',
        'फोटो, अचूक ठिकाण किंवा साइट भेटीसाठी या संदेशाला उत्तर द्या — याच नंबरवर मी स्वतः उत्तर देतो.'
      ),
      footer: 'थांबवण्यासाठी STOP पाठवा',
    },
  },

  enquiry_followup: {
    en: {
      body: lines(
        'Hi {{1}}, this is a status update on your property enquiry with {{2}}:',
        '',
        'The listing you enquired about is no longer available, so your enquiry cannot be fulfilled as filed.',
        '',
        'To keep your enquiry open, update your requirement below or reply with what you are looking for now. To end it, choose "Close my enquiry" and no further updates will be sent.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ की स्थिति {{2}} की ओर से:',
        '',
        'जिस लिस्टिंग के बारे में आपने पूछा था वह अब उपलब्ध नहीं है, इसलिए आपकी पूछताछ दर्ज रूप में पूरी नहीं की जा सकती।',
        '',
        'पूछताछ जारी रखने के लिए नीचे अपनी ज़रूरत अपडेट करें या अभी क्या चाहिए वह उत्तर में लिखें। समाप्त करने के लिए "पूछताछ बंद करें" चुनें, फिर कोई अपडेट नहीं भेजा जाएगा।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಯ ಸ್ಥಿತಿ {{2}} ಕಡೆಯಿಂದ:',
        '',
        'ನೀವು ವಿಚಾರಿಸಿದ ಆಸ್ತಿ ಈಗ ಲಭ್ಯವಿಲ್ಲ, ಆದ್ದರಿಂದ ನಿಮ್ಮ ವಿಚಾರಣೆಯನ್ನು ದಾಖಲಾದ ರೂಪದಲ್ಲಿ ಪೂರೈಸಲಾಗುವುದಿಲ್ಲ.',
        '',
        'ವಿಚಾರಣೆ ಮುಂದುವರಿಸಲು ಕೆಳಗೆ ನಿಮ್ಮ ಅಗತ್ಯವನ್ನು ನವೀಕರಿಸಿ ಅಥವಾ ಈಗ ಏನು ಬೇಕು ಎಂದು ಉತ್ತರಿಸಿ. ಮುಗಿಸಲು "ವಿಚಾರಣೆ ಮುಚ್ಚಿ" ಆಯ್ಕೆಮಾಡಿ, ನಂತರ ಯಾವುದೇ ಅಪ್‌ಡೇಟ್ ಬರುವುದಿಲ್ಲ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணையின் நிலை {{2}} சார்பாக:',
        '',
        'நீங்கள் விசாரித்த சொத்து இப்போது கிடைக்கவில்லை, எனவே உங்கள் விசாரணையை பதிவு செய்த வடிவில் நிறைவேற்ற முடியாது.',
        '',
        'விசாரணையைத் தொடர கீழே உங்கள் தேவையைப் புதுப்பிக்கவும் அல்லது இப்போது என்ன தேவை என்று பதிலளிக்கவும். முடிக்க "விசாரணையை மூடு" தேர்ந்தெடுக்கவும், பின் எந்த புதுப்பிப்பும் அனுப்பப்படாது.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణ స్థితి {{2}} తరఫున:',
        '',
        'మీరు విచారించిన ఆస్తి ఇప్పుడు అందుబాటులో లేదు, కాబట్టి మీ విచారణను నమోదైన రూపంలో పూర్తి చేయలేము.',
        '',
        'విచారణ కొనసాగించడానికి కింద మీ అవసరాన్ని నవీకరించండి లేదా ఇప్పుడు ఏమి కావాలో బదులివ్వండి. ముగించడానికి "విచారణ మూసివేయి" ఎంచుకోండి, తర్వాత ఎటువంటి అప్‌డేట్ రాదు.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണത്തിന്റെ നില {{2}} അറിയിക്കുന്നു:',
        '',
        'നിങ്ങൾ അന്വേഷിച്ച വസ്തു ഇപ്പോൾ ലഭ്യമല്ല, അതിനാൽ നിങ്ങളുടെ അന്വേഷണം രേഖപ്പെടുത്തിയ രൂപത്തിൽ പൂർത്തിയാക്കാൻ കഴിയില്ല.',
        '',
        'അന്വേഷണം തുടരാൻ താഴെ നിങ്ങളുടെ ആവശ്യം പുതുക്കുക അല്ലെങ്കിൽ ഇപ്പോൾ എന്താണ് വേണ്ടതെന്ന് മറുപടി നൽകുക. അവസാനിപ്പിക്കാൻ "അന്വേഷണം അവസാനിപ്പിക്കൂ" തിരഞ്ഞെടുക്കുക, പിന്നെ അപ്‌ഡേറ്റുകൾ വരില്ല.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीची स्थिती {{2}} कडून:',
        '',
        'तुम्ही चौकशी केलेली मालमत्ता आता उपलब्ध नाही, त्यामुळे तुमची चौकशी नोंदवलेल्या स्वरूपात पूर्ण करता येणार नाही.',
        '',
        'चौकशी सुरू ठेवण्यासाठी खाली तुमची गरज अपडेट करा किंवा आता काय हवे ते उत्तरात लिहा. संपवण्यासाठी "चौकशी बंद करा" निवडा, नंतर कोणतेही अपडेट पाठवले जाणार नाहीत.'
      ),
    },
  },

  enquiry_notice: {
    en: {
      body: lines(
        'Hi {{1}}, this is a status update on your property enquiry with {{2}}:',
        '',
        'Property: {{3}}',
        '',
        'The listing you enquired about is no longer available, so your enquiry cannot be fulfilled as filed.',
        '',
        'To keep your enquiry open, update your requirement below or reply with what you are looking for now. To end it, choose "Close my enquiry" and no further updates will be sent.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ की स्थिति {{2}} की ओर से:',
        '',
        'प्रॉपर्टी: {{3}}',
        '',
        'जिस लिस्टिंग के बारे में आपने पूछा था वह अब उपलब्ध नहीं है, इसलिए आपकी पूछताछ दर्ज रूप में पूरी नहीं की जा सकती।',
        '',
        'पूछताछ जारी रखने के लिए नीचे अपनी ज़रूरत अपडेट करें या अभी क्या चाहिए वह उत्तर में लिखें। समाप्त करने के लिए "पूछताछ बंद करें" चुनें, फिर कोई अपडेट नहीं भेजा जाएगा।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಯ ಸ್ಥಿತಿ {{2}} ಕಡೆಯಿಂದ:',
        '',
        'ಆಸ್ತಿ: {{3}}',
        '',
        'ನೀವು ವಿಚಾರಿಸಿದ ಆಸ್ತಿ ಈಗ ಲಭ್ಯವಿಲ್ಲ, ಆದ್ದರಿಂದ ನಿಮ್ಮ ವಿಚಾರಣೆಯನ್ನು ದಾಖಲಾದ ರೂಪದಲ್ಲಿ ಪೂರೈಸಲಾಗುವುದಿಲ್ಲ.',
        '',
        'ವಿಚಾರಣೆ ಮುಂದುವರಿಸಲು ಕೆಳಗೆ ನಿಮ್ಮ ಅಗತ್ಯವನ್ನು ನವೀಕರಿಸಿ ಅಥವಾ ಈಗ ಏನು ಬೇಕು ಎಂದು ಉತ್ತರಿಸಿ. ಮುಗಿಸಲು "ವಿಚಾರಣೆ ಮುಚ್ಚಿ" ಆಯ್ಕೆಮಾಡಿ, ನಂತರ ಯಾವುದೇ ಅಪ್‌ಡೇಟ್ ಬರುವುದಿಲ್ಲ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணையின் நிலை {{2}} சார்பாக:',
        '',
        'சொத்து: {{3}}',
        '',
        'நீங்கள் விசாரித்த சொத்து இப்போது கிடைக்கவில்லை, எனவே உங்கள் விசாரணையை பதிவு செய்த வடிவில் நிறைவேற்ற முடியாது.',
        '',
        'விசாரணையைத் தொடர கீழே உங்கள் தேவையைப் புதுப்பிக்கவும் அல்லது இப்போது என்ன தேவை என்று பதிலளிக்கவும். முடிக்க "விசாரணையை மூடு" தேர்ந்தெடுக்கவும், பின் எந்த புதுப்பிப்பும் அனுப்பப்படாது.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణ స్థితి {{2}} తరఫున:',
        '',
        'ఆస్తి: {{3}}',
        '',
        'మీరు విచారించిన ఆస్తి ఇప్పుడు అందుబాటులో లేదు, కాబట్టి మీ విచారణను నమోదైన రూపంలో పూర్తి చేయలేము.',
        '',
        'విచారణ కొనసాగించడానికి కింద మీ అవసరాన్ని నవీకరించండి లేదా ఇప్పుడు ఏమి కావాలో బదులివ్వండి. ముగించడానికి "విచారణ మూసివేయి" ఎంచుకోండి, తర్వాత ఎటువంటి అప్‌డేట్ రాదు.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണത്തിന്റെ നില {{2}} അറിയിക്കുന്നു:',
        '',
        'വസ്തു: {{3}}',
        '',
        'നിങ്ങൾ അന്വേഷിച്ച വസ്തു ഇപ്പോൾ ലഭ്യമല്ല, അതിനാൽ നിങ്ങളുടെ അന്വേഷണം രേഖപ്പെടുത്തിയ രൂപത്തിൽ പൂർത്തിയാക്കാൻ കഴിയില്ല.',
        '',
        'അന്വേഷണം തുടരാൻ താഴെ നിങ്ങളുടെ ആവശ്യം പുതുക്കുക അല്ലെങ്കിൽ ഇപ്പോൾ എന്താണ് വേണ്ടതെന്ന് മറുപടി നൽകുക. അവസാനിപ്പിക്കാൻ "അന്വേഷണം അവസാനിപ്പിക്കൂ" തിരഞ്ഞെടുക്കുക, പിന്നെ അപ്‌ഡേറ്റുകൾ വരില്ല.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीची स्थिती {{2}} कडून:',
        '',
        'मालमत्ता: {{3}}',
        '',
        'तुम्ही चौकशी केलेली मालमत्ता आता उपलब्ध नाही, त्यामुळे तुमची चौकशी नोंदवलेल्या स्वरूपात पूर्ण करता येणार नाही.',
        '',
        'चौकशी सुरू ठेवण्यासाठी खाली तुमची गरज अपडेट करा किंवा आता काय हवे ते उत्तरात लिहा. संपवण्यासाठी "चौकशी बंद करा" निवडा, नंतर कोणतेही अपडेट पाठवले जाणार नाहीत.'
      ),
    },
  },

  listing_availability: {
    en: {
      body: lines(
        'Hi {{1}}, this is a status update on your property enquiry with {{2}}:',
        '',
        'Property: {{3}}',
        'Status: {{4}}',
        '',
        'We are sorry, the listing you enquired about is not available right now. If it becomes available again, we will update you here.',
        '',
        'To keep your enquiry open, update your requirement below or reply with your requirements and budget. To end it, choose "Close my enquiry" and no further updates will be sent.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ की स्थिति {{2}} की ओर से:',
        '',
        'प्रॉपर्टी: {{3}}',
        'स्थिति: {{4}}',
        '',
        'क्षमा करें, जिस लिस्टिंग के बारे में आपने पूछा था वह अभी उपलब्ध नहीं है। अगर यह फिर से उपलब्ध होती है, तो हम आपको यहीं बताएँगे।',
        '',
        'पूछताछ जारी रखने के लिए नीचे अपनी ज़रूरत अपडेट करें या अपनी ज़रूरतें और बजट उत्तर में लिखें। समाप्त करने के लिए "पूछताछ बंद करें" चुनें, फिर कोई अपडेट नहीं भेजा जाएगा।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಯ ಸ್ಥಿತಿ {{2}} ಕಡೆಯಿಂದ:',
        '',
        'ಆಸ್ತಿ: {{3}}',
        'ಸ್ಥಿತಿ: {{4}}',
        '',
        'ಕ್ಷಮಿಸಿ, ನೀವು ವಿಚಾರಿಸಿದ ಆಸ್ತಿ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ಇದು ಮತ್ತೆ ಲಭ್ಯವಾದರೆ, ನಾವು ನಿಮಗೆ ಇಲ್ಲೇ ತಿಳಿಸುತ್ತೇವೆ.',
        '',
        'ವಿಚಾರಣೆ ಮುಂದುವರಿಸಲು ಕೆಳಗೆ ನಿಮ್ಮ ಅಗತ್ಯವನ್ನು ನವೀಕರಿಸಿ ಅಥವಾ ನಿಮ್ಮ ಅಗತ್ಯಗಳು ಮತ್ತು ಬಜೆಟ್ ಅನ್ನು ಉತ್ತರಿಸಿ. ಮುಗಿಸಲು "ವಿಚಾರಣೆ ಮುಚ್ಚಿ" ಆಯ್ಕೆಮಾಡಿ, ನಂತರ ಯಾವುದೇ ಅಪ್‌ಡೇಟ್ ಬರುವುದಿಲ್ಲ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணையின் நிலை {{2}} சார்பாக:',
        '',
        'சொத்து: {{3}}',
        'நிலை: {{4}}',
        '',
        'மன்னிக்கவும், நீங்கள் விசாரித்த சொத்து இப்போது கிடைக்கவில்லை. இது மீண்டும் கிடைத்தால், இங்கேயே உங்களுக்குத் தெரிவிப்போம்.',
        '',
        'விசாரணையைத் தொடர கீழே உங்கள் தேவையைப் புதுப்பிக்கவும் அல்லது உங்கள் தேவைகளையும் பட்ஜெட்டையும் பதிலளிக்கவும். முடிக்க "விசாரணையை மூடு" தேர்ந்தெடுக்கவும், பின் எந்த புதுப்பிப்பும் அனுப்பப்படாது.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణ స్థితి {{2}} తరఫున:',
        '',
        'ఆస్తి: {{3}}',
        'స్థితి: {{4}}',
        '',
        'క్షమించండి, మీరు విచారించిన ఆస్తి ఇప్పుడు అందుబాటులో లేదు. ఇది మళ్లీ అందుబాటులోకి వస్తే, మేము మీకు ఇక్కడే తెలియజేస్తాము.',
        '',
        'విచారణ కొనసాగించడానికి కింద మీ అవసరాన్ని నవీకరించండి లేదా మీ అవసరాలు మరియు బడ్జెట్‌ను బదులివ్వండి. ముగించడానికి "విచారణ మూసివేయి" ఎంచుకోండి, తర్వాత ఎటువంటి అప్‌డేట్ రాదు.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണത്തിന്റെ നില {{2}} അറിയിക്കുന്നു:',
        '',
        'വസ്തു: {{3}}',
        'നില: {{4}}',
        '',
        'ക്ഷമിക്കണം, നിങ്ങൾ അന്വേഷിച്ച വസ്തു ഇപ്പോൾ ലഭ്യമല്ല. ഇത് വീണ്ടും ലഭ്യമായാൽ, ഞങ്ങൾ ഇവിടെത്തന്നെ അറിയിക്കും.',
        '',
        'അന്വേഷണം തുടരാൻ താഴെ നിങ്ങളുടെ ആവശ്യം പുതുക്കുക അല്ലെങ്കിൽ നിങ്ങളുടെ ആവശ്യങ്ങളും ബജറ്റും മറുപടിയായി നൽകുക. അവസാനിപ്പിക്കാൻ "അന്വേഷണം അവസാനിപ്പിക്കൂ" തിരഞ്ഞെടുക്കുക, പിന്നെ അപ്‌ഡേറ്റുകൾ വരില്ല.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीची स्थिती {{2}} कडून:',
        '',
        'मालमत्ता: {{3}}',
        'स्थिती: {{4}}',
        '',
        'क्षमस्व, तुम्ही चौकशी केलेली मालमत्ता सध्या उपलब्ध नाही. ती पुन्हा उपलब्ध झाल्यास, आम्ही तुम्हाला इथेच कळवू.',
        '',
        'चौकशी सुरू ठेवण्यासाठी खाली तुमची गरज अपडेट करा किंवा तुमच्या गरजा आणि बजेट उत्तरात लिहा. संपवण्यासाठी "चौकशी बंद करा" निवडा, नंतर कोणतेही अपडेट पाठवले जाणार नाहीत.'
      ),
    },
  },

  journey_checkin: {
    en: {
      body: lines(
        'Hi {{1}}, this is a check-in on your property enquiry with {{2}}:',
        '',
        'Property: {{3}}',
        '',
        'Just checking whether this listing is still on your list. Your enquiry on it is still open.',
        '',
        'Reply to confirm it is still under consideration. To end the enquiry, choose "Close my enquiry" and no further updates will be sent.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ पर एक जाँच {{2}} की ओर से:',
        '',
        'प्रॉपर्टी: {{3}}',
        '',
        'इस लिस्टिंग पर आपकी ओर से कोई अपडेट नहीं मिला, इसलिए आपकी पूछताछ अब भी खुली है।',
        '',
        'यदि यह अब भी विचाराधीन है तो उत्तर देकर पुष्टि करें। पूछताछ समाप्त करने के लिए "पूछताछ बंद करें" चुनें, फिर कोई अपडेट नहीं भेजा जाएगा।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಯ ಕುರಿತು ಒಂದು ಪರಿಶೀಲನೆ {{2}} ಕಡೆಯಿಂದ:',
        '',
        'ಆಸ್ತಿ: {{3}}',
        '',
        'ಈ ಆಸ್ತಿಯ ಬಗ್ಗೆ ನಿಮ್ಮಿಂದ ಯಾವುದೇ ಮಾಹಿತಿ ಬಂದಿಲ್ಲ, ಆದ್ದರಿಂದ ನಿಮ್ಮ ವಿಚಾರಣೆ ಇನ್ನೂ ತೆರೆದಿದೆ.',
        '',
        'ಇದು ಇನ್ನೂ ಪರಿಶೀಲನೆಯಲ್ಲಿದ್ದರೆ ಉತ್ತರಿಸಿ ದೃಢಪಡಿಸಿ. ವಿಚಾರಣೆ ಮುಗಿಸಲು "ವಿಚಾರಣೆ ಮುಚ್ಚಿ" ಆಯ್ಕೆಮಾಡಿ, ನಂತರ ಯಾವುದೇ ಅಪ್‌ಡೇಟ್ ಬರುವುದಿಲ್ಲ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணை குறித்த ஒரு பரிசீலனை {{2}} சார்பாக:',
        '',
        'சொத்து: {{3}}',
        '',
        'இந்தச் சொத்து குறித்து உங்களிடமிருந்து எந்தத் தகவலும் வரவில்லை, எனவே உங்கள் விசாரணை இன்னும் திறந்தே உள்ளது.',
        '',
        'இது இன்னும் பரிசீலனையில் இருந்தால் பதிலளித்து உறுதிப்படுத்தவும். விசாரணையை முடிக்க "விசாரணையை மூடு" தேர்ந்தெடுக்கவும், பின் எந்த புதுப்பிப்பும் அனுப்பப்படாது.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణపై ఒక సమీక్ష {{2}} తరఫున:',
        '',
        'ఆస్తి: {{3}}',
        '',
        'ఈ ఆస్తి గురించి మీ నుండి ఎటువంటి సమాచారం రాలేదు, కాబట్టి మీ విచారణ ఇంకా తెరిచే ఉంది.',
        '',
        'ఇది ఇంకా పరిశీలనలో ఉంటే బదులిచ్చి నిర్ధారించండి. విచారణ ముగించడానికి "విచారణ మూసివేయి" ఎంచుకోండి, తర్వాత ఎటువంటి అప్‌డేట్ రాదు.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണത്തെക്കുറിച്ച് ഒരു അന്വേഷണം {{2}} നടത്തുന്നു:',
        '',
        'വസ്തു: {{3}}',
        '',
        'ഈ വസ്തുവിനെക്കുറിച്ച് നിങ്ങളിൽ നിന്ന് വിവരമൊന്നും ലഭിച്ചിട്ടില്ല, അതിനാൽ നിങ്ങളുടെ അന്വേഷണം ഇപ്പോഴും തുറന്നിരിക്കുന്നു.',
        '',
        'ഇത് ഇപ്പോഴും പരിഗണനയിലാണെങ്കിൽ മറുപടി നൽകി സ്ഥിരീകരിക്കുക. അന്വേഷണം അവസാനിപ്പിക്കാൻ "അന്വേഷണം അവസാനിപ്പിക്കൂ" തിരഞ്ഞെടുക്കുക, പിന്നെ അപ്‌ഡേറ്റുകൾ വരില്ല.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीबाबत एक विचारणा {{2}} कडून:',
        '',
        'मालमत्ता: {{3}}',
        '',
        'या मालमत्तेबाबत तुमच्याकडून कोणतीही माहिती आलेली नाही, त्यामुळे तुमची चौकशी अजूनही खुली आहे.',
        '',
        'हे अजूनही विचाराधीन असल्यास उत्तर देऊन खात्री करा. चौकशी संपवण्यासाठी "चौकशी बंद करा" निवडा, नंतर कोणतेही अपडेट पाठवले जाणार नाहीत.'
      ),
    },
  },

  // Asks the lead to schedule the next contact, after they have said
  // they would come back with a decision.
  //
  // SUBMITTED AND CAME BACK MARKETING. Kept because the approved row
  // still sends (pick-approved-template prefers the Utility row under
  // journey_followup_reminder below and only falls back here), and
  // because the wording is the record of what does NOT earn Utility:
  // it describes outreach we intend to make rather than a dated item
  // on the lead's own record. Do not reuse this shape.
  journey_timeline: {
    en: {
      body: lines(
        'Hi {{1}}, an update on your property enquiry with {{2}}:',
        '',
        'Property: {{3}}',
        '',
        'You told us you would come back to us with your decision on this listing.',
        '',
        'Please choose when we should check back, so we do not follow up sooner than you need.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ पर {{2}} की ओर से एक अपडेट:',
        '',
        'प्रॉपर्टी: {{3}}',
        '',
        'आपने बताया था कि आप इस लिस्टिंग पर अपना निर्णय बताएंगे।',
        '',
        'कृपया चुनें कि हम कब दोबारा संपर्क करें, ताकि आपकी ज़रूरत से पहले संपर्क न करें।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಯ ಕುರಿತು {{2}} ಕಡೆಯಿಂದ ಒಂದು ಅಪ್‌ಡೇಟ್:',
        '',
        'ಆಸ್ತಿ: {{3}}',
        '',
        'ಈ ಪಟ್ಟಿಯ ಬಗ್ಗೆ ನಿಮ್ಮ ನಿರ್ಧಾರವನ್ನು ತಿಳಿಸುವುದಾಗಿ ನೀವು ಹೇಳಿದ್ದಿರಿ.',
        '',
        'ನಾವು ಯಾವಾಗ ಮತ್ತೆ ಸಂಪರ್ಕಿಸಬೇಕು ಎಂಬುದನ್ನು ಆಯ್ಕೆಮಾಡಿ, ನಿಮಗೆ ಬೇಕಾದ ಸಮಯಕ್ಕಿಂತ ಮೊದಲು ಸಂಪರ್ಕಿಸದಿರಲು.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணை குறித்து {{2}} சார்பாக ஒரு புதுப்பிப்பு:',
        '',
        'சொத்து: {{3}}',
        '',
        'இந்தப் பட்டியல் குறித்த உங்கள் முடிவைத் தெரிவிப்பதாகக் கூறியிருந்தீர்கள்.',
        '',
        'நாங்கள் எப்போது மீண்டும் தொடர்பு கொள்ள வேண்டும் என்பதைத் தேர்ந்தெடுக்கவும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణపై {{2}} తరఫున ఒక అప్‌డేట్:',
        '',
        'ఆస్తి: {{3}}',
        '',
        'ఈ లిస్టింగ్‌పై మీ నిర్ణయాన్ని తెలియజేస్తానని మీరు చెప్పారు.',
        '',
        'మేము ఎప్పుడు మళ్లీ సంప్రదించాలో ఎంచుకోండి, మీకు అవసరమైన సమయానికి ముందే సంప్రదించకుండా.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണം സംബന്ധിച്ച് {{2}} നൽകുന്ന ഒരു അപ്‌ഡേറ്റ്:',
        '',
        'വസ്തു: {{3}}',
        '',
        'ഈ ലിസ്റ്റിംഗിനെക്കുറിച്ചുള്ള നിങ്ങളുടെ തീരുമാനം അറിയിക്കാമെന്ന് നിങ്ങൾ പറഞ്ഞിരുന്നു.',
        '',
        'ഞങ്ങൾ എപ്പോൾ വീണ്ടും ബന്ധപ്പെടണം എന്ന് തിരഞ്ഞെടുക്കുക.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीबाबत {{2}} कडून एक अपडेट:',
        '',
        'मालमत्ता: {{3}}',
        '',
        'या नोंदीबाबत तुमचा निर्णय कळवाल असे तुम्ही सांगितले होते.',
        '',
        'आम्ही केव्हा पुन्हा संपर्क साधावा ते निवडा, तुमच्या गरजेच्या आधी संपर्क करू नये म्हणून.'
      ),
    },
  },

  // The second attempt at the same job, shaped like the four reminder
  // templates this account holds UTILITY on (appointment_reminder,
  // appointment_reminder_agenda, property_visit_reminder,
  // property_visit_reminder_agenda) rather than like the enquiry
  // family.
  //
  // What those four share, and what journey_timeline above lacked: a
  // concrete dated item that already exists on the recipient's record,
  // and buttons that confirm or move THAT item. "Please tap a button
  // below to confirm or request a change" is the exact sentence Meta
  // has approved as Utility here four times over. An open question
  // about when we may contact them is outreach; moving a scheduled
  // date on their own enquiry is administration of it.
  //
  // {{4}} is the date the follow-up is currently set for — stamped on
  // the journey item before the send, so the message states a fact
  // rather than proposing one.
  journey_followup_reminder: {
    en: {
      body: lines(
        'Hi {{1}}, this is a reminder from {{2}} that your property enquiry is open and awaiting your decision.',
        '',
        'Property: {{3}}',
        'Follow-up currently scheduled for: {{4}}',
        '',
        'Please tap a button below to confirm this date or move it. If you choose "Can\'t say yet", the follow-up is removed and your enquiry stays open until you contact us.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, यह {{2}} की ओर से याद दिलाना है कि आपकी प्रॉपर्टी पूछताछ खुली है और आपके निर्णय की प्रतीक्षा में है।',
        '',
        'प्रॉपर्टी: {{3}}',
        'अगला संपर्क निर्धारित है: {{4}}',
        '',
        'इस तारीख की पुष्टि करने या बदलने के लिए नीचे बटन दबाएं। "अभी कह नहीं सकते" चुनने पर निर्धारित संपर्क हटा दिया जाएगा और आपकी पूछताछ खुली रहेगी।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ಇದು {{2}} ಕಡೆಯಿಂದ ಜ್ಞಾಪನೆ — ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆ ತೆರೆದಿದೆ ಮತ್ತು ನಿಮ್ಮ ನಿರ್ಧಾರಕ್ಕಾಗಿ ಕಾಯುತ್ತಿದೆ.',
        '',
        'ಆಸ್ತಿ: {{3}}',
        'ಮುಂದಿನ ಸಂಪರ್ಕ ನಿಗದಿ: {{4}}',
        '',
        'ಈ ದಿನಾಂಕವನ್ನು ದೃಢೀಕರಿಸಲು ಅಥವಾ ಬದಲಾಯಿಸಲು ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ. "ಈಗ ಹೇಳಲಾಗದು" ಆಯ್ಕೆ ಮಾಡಿದರೆ ನಿಗದಿತ ಸಂಪರ್ಕ ತೆಗೆದುಹಾಕಲಾಗುತ್ತದೆ ಮತ್ತು ವಿಚಾರಣೆ ತೆರೆದಿರುತ್ತದೆ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, இது {{2}} சார்பாக ஒரு நினைவூட்டல் — உங்கள் சொத்து விசாரணை திறந்திருக்கிறது, உங்கள் முடிவுக்காக காத்திருக்கிறது.',
        '',
        'சொத்து: {{3}}',
        'அடுத்த தொடர்பு திட்டமிடப்பட்டுள்ளது: {{4}}',
        '',
        'இந்த தேதியை உறுதிப்படுத்த அல்லது மாற்ற கீழே உள்ள பொத்தானை அழுத்தவும். "இப்போது சொல்ல முடியாது" எனத் தேர்ந்தெடுத்தால், திட்டமிட்ட தொடர்பு நீக்கப்பட்டு விசாரணை திறந்தே இருக்கும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, ఇది {{2}} తరఫున ఒక రిమైండర్ — మీ ఆస్తి విచారణ తెరిచి ఉంది, మీ నిర్ణయం కోసం ఎదురుచూస్తోంది.',
        '',
        'ఆస్తి: {{3}}',
        'తదుపరి సంప్రదింపు షెడ్యూల్: {{4}}',
        '',
        'ఈ తేదీని నిర్ధారించడానికి లేదా మార్చడానికి కింది బటన్ నొక్కండి. "ఇప్పుడే చెప్పలేను" ఎంచుకుంటే షెడ్యూల్ తీసివేయబడుతుంది, విచారణ తెరిచే ఉంటుంది.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, ഇത് {{2}} നൽകുന്ന ഓർമ്മപ്പെടുത്തൽ — നിങ്ങളുടെ വസ്തു അന്വേഷണം തുറന്നിരിക്കുന്നു, നിങ്ങളുടെ തീരുമാനത്തിനായി കാത്തിരിക്കുന്നു.',
        '',
        'വസ്തു: {{3}}',
        'അടുത്ത ബന്ധപ്പെടൽ നിശ്ചയിച്ചിരിക്കുന്നത്: {{4}}',
        '',
        'ഈ തീയതി സ്ഥിരീകരിക്കാനോ മാറ്റാനോ താഴെയുള്ള ബട്ടൺ അമർത്തുക. "ഇപ്പോൾ പറയാനാകില്ല" തിരഞ്ഞെടുത്താൽ നിശ്ചയിച്ച ബന്ധപ്പെടൽ നീക്കം ചെയ്യും, അന്വേഷണം തുറന്നിരിക്കും.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, ही {{2}} कडून आठवण — तुमची मालमत्ता चौकशी खुली आहे आणि तुमच्या निर्णयाची वाट पाहत आहे.',
        '',
        'मालमत्ता: {{3}}',
        'पुढील संपर्क नियोजित: {{4}}',
        '',
        'ही तारीख निश्चित करण्यासाठी किंवा बदलण्यासाठी खालील बटण दाबा. "आत्ता सांगू शकत नाही" निवडल्यास नियोजित संपर्क काढून टाकला जाईल आणि चौकशी खुली राहील.'
      ),
    },
  },
  // The only template in the catalogue addressed to a BUYER MID-
  // PURCHASE rather than mid-enquiry, which is the whole point of it:
  // every enquiry template asserts an open enquiry awaiting a decision,
  // and saying that to someone a week from registration is false. It
  // states the step their own purchase is recorded at and asks where
  // the paperwork stands — administration of a transaction the reader
  // is already party to, which is Meta's Utility test. No opt-out
  // footer, no emoji, no persuasive CTA, nothing about other options:
  // all four read as Marketing at review.
  purchase_progress: {
    en: {
      body: lines(
        'Hi {{1}}, an update on your property purchase with {{2}}.',
        '',
        'Property: {{3}}',
        'Current step: {{4}}',
        '',
        'Our records still show this step as open. Reply here to tell us where the paperwork stands, or what is pending at our end.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी संपत्ति खरीद पर {{2}} की ओर से एक अपडेट।',
        '',
        'संपत्ति: {{3}}',
        'वर्तमान चरण: {{4}}',
        '',
        'हमारे रिकॉर्ड में यह चरण अब भी खुला दर्ज है। कागज़ी कार्रवाई किस स्थिति में है, या हमारी ओर से क्या बाकी है, यह बताने के लिए यहाँ उत्तर दें।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ಖರೀದಿಯ ಕುರಿತು {{2}} ಕಡೆಯಿಂದ ಒಂದು ಮಾಹಿತಿ.',
        '',
        'ಆಸ್ತಿ: {{3}}',
        'ಪ್ರಸ್ತುತ ಹಂತ: {{4}}',
        '',
        'ನಮ್ಮ ದಾಖಲೆಗಳಲ್ಲಿ ಈ ಹಂತ ಇನ್ನೂ ತೆರೆದಿದೆ ಎಂದು ನಮೂದಾಗಿದೆ. ದಾಖಲೆ ಕೆಲಸ ಯಾವ ಹಂತದಲ್ಲಿದೆ, ಅಥವಾ ನಮ್ಮ ಕಡೆಯಿಂದ ಏನು ಬಾಕಿ ಇದೆ ಎಂಬುದನ್ನು ತಿಳಿಸಲು ಇಲ್ಲಿ ಉತ್ತರಿಸಿ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து வாங்குதல் குறித்து {{2}} சார்பில் ஒரு தகவல்.',
        '',
        'சொத்து: {{3}}',
        'தற்போதைய படி: {{4}}',
        '',
        'எங்கள் பதிவுகளில் இந்தப் படி இன்னும் திறந்திருப்பதாக உள்ளது. ஆவணப் பணி எந்த நிலையில் உள்ளது, அல்லது எங்கள் பக்கம் என்ன நிலுவையில் உள்ளது என்பதைத் தெரிவிக்க இங்கே பதிலளிக்கவும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి కొనుగోలుపై {{2}} తరఫున ఒక సమాచారం.',
        '',
        'ఆస్తి: {{3}}',
        'ప్రస్తుత దశ: {{4}}',
        '',
        'మా రికార్డుల్లో ఈ దశ ఇంకా తెరిచి ఉన్నట్లు నమోదైంది. పత్రాల పని ఏ దశలో ఉందో, లేదా మా వైపు నుంచి ఏమి పెండింగ్‌లో ఉందో తెలియజేయడానికి ఇక్కడ బదులివ్వండి.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു വാങ്ങലിനെക്കുറിച്ച് {{2}} ന്റെ ഭാഗത്തുനിന്ന് ഒരു അറിയിപ്പ്.',
        '',
        'വസ്തു: {{3}}',
        'നിലവിലെ ഘട്ടം: {{4}}',
        '',
        'ഞങ്ങളുടെ രേഖകളിൽ ഈ ഘട്ടം ഇപ്പോഴും തുറന്നതായി രേഖപ്പെടുത്തിയിരിക്കുന്നു. രേഖാ നടപടികൾ ഏത് ഘട്ടത്തിലാണ്, അല്ലെങ്കിൽ ഞങ്ങളുടെ ഭാഗത്ത് എന്താണ് ബാക്കിയുള്ളത് എന്ന് അറിയിക്കാൻ ഇവിടെ മറുപടി നൽകുക.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता खरेदीबाबत {{2}} कडून एक माहिती.',
        '',
        'मालमत्ता: {{3}}',
        'सध्याचा टप्पा: {{4}}',
        '',
        'आमच्या नोंदींमध्ये हा टप्पा अजूनही खुला आहे. कागदपत्रांचे काम कोणत्या टप्प्यावर आहे, किंवा आमच्याकडून काय बाकी आहे हे कळवण्यासाठी इथे उत्तर द्या.'
      ),
    },
  },
  audio_announcement: {
    en: {
      body: lines(
        'Hello {{1}}, there is an update for you from {{2}} — play the video above to hear it.',
        '',
        'Reply here if you would like to know more, or reply STOP to opt out of these updates.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपके लिए एक अपडेट है {{2}} की ओर से — सुनने के लिए ऊपर दिया वीडियो चलाएँ।',
        '',
        'अधिक जानने के लिए यहाँ जवाब दें, या इन अपडेट से हटने के लिए STOP लिखें।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮಗೊಂದು ಅಪ್‌ಡೇಟ್ ಇದೆ {{2}} ಕಡೆಯಿಂದ — ಕೇಳಲು ಮೇಲಿನ ವೀಡಿಯೊ ಪ್ಲೇ ಮಾಡಿ.',
        '',
        'ಹೆಚ್ಚು ತಿಳಿಯಲು ಇಲ್ಲಿ ಉತ್ತರಿಸಿ, ಅಥವಾ ಈ ಅಪ್‌ಡೇಟ್‌ಗಳನ್ನು ನಿಲ್ಲಿಸಲು STOP ಎಂದು ಉತ್ತರಿಸಿ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்களுக்காக ஒரு புதுப்பிப்பு உள்ளது {{2}} இடமிருந்து — கேட்க மேலே உள்ள வீடியோவை இயக்கவும்.',
        '',
        'மேலும் அறிய இங்கே பதிலளிக்கவும், அல்லது இந்தப் புதுப்பிப்புகளை நிறுத்த STOP என பதிலளிக்கவும்.'
      ),
    },
    te: {
      body: lines(
        'నమస్తే {{1}}, మీకు ఒక అప్‌డేట్ ఉంది {{2}} నుంచి — వినడానికి పైన ఉన్న వీడియో ప్లే చేయండి.',
        '',
        'మరింత తెలుసుకోవడానికి ఇక్కడ రిప్లై చేయండి, లేదా ఈ అప్‌డేట్లను ఆపడానికి STOP అని రిప్లై చేయండి.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങൾക്കായി ഒരു അപ്ഡേറ്റ് ഉണ്ട് {{2}} നിന്ന് — കേൾക്കാൻ മുകളിലെ വീഡിയോ പ്ലേ ചെയ്യൂ.',
        '',
        'കൂടുതൽ അറിയാൻ ഇവിടെ മറുപടി നൽകൂ, അല്ലെങ്കിൽ ഈ അപ്ഡേറ്റുകൾ നിർത്താൻ STOP എന്ന് മറുപടി നൽകൂ.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्यासाठी एक अपडेट आहे {{2}} कडून — ऐकण्यासाठी वरील व्हिडिओ प्ले करा.',
        '',
        'अधिक जाणून घेण्यासाठी येथे उत्तर द्या, किंवा हे अपडेट थांबवण्यासाठी STOP असे उत्तर द्या.'
      ),
    },
  },
  post_call_options: {
    en: {
      body: lines(
        'Hi {{1}}, thank you for speaking with {{2}} just now about your property enquiry.',
        '',
        'Requirement noted: {{3}}',
        '',
        'To receive the closest current listings for this requirement, tap "Yes, send them". If not, no further messages will be sent about this call.'
      ),
    },
    hi: {
      body: lines(
        'नमस्ते {{1}}, आपकी प्रॉपर्टी पूछताछ के बारे में अभी {{2}} से बात करने के लिए धन्यवाद।',
        '',
        'दर्ज आवश्यकता: {{3}}',
        '',
        'इस आवश्यकता से मेल खाती मौजूदा लिस्टिंग पाने के लिए "हाँ, भेजें" चुनें। नहीं तो इस कॉल के बारे में कोई और संदेश नहीं भेजा जाएगा।'
      ),
    },
    kn: {
      body: lines(
        'ನಮಸ್ಕಾರ {{1}}, ನಿಮ್ಮ ಆಸ್ತಿ ವಿಚಾರಣೆಯ ಬಗ್ಗೆ ಈಗ {{2}} ಜೊತೆ ಮಾತನಾಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು.',
        '',
        'ದಾಖಲಾದ ಅಗತ್ಯ: {{3}}',
        '',
        'ಈ ಅಗತ್ಯಕ್ಕೆ ಹೊಂದುವ ಈಗಿನ ಆಸ್ತಿಗಳನ್ನು ಪಡೆಯಲು "ಹೌದು, ಕಳುಹಿಸಿ" ಆಯ್ಕೆಮಾಡಿ. ಇಲ್ಲದಿದ್ದರೆ ಈ ಕರೆಯ ಬಗ್ಗೆ ಬೇರೆ ಸಂದೇಶ ಬರುವುದಿಲ್ಲ.'
      ),
    },
    ta: {
      body: lines(
        'வணக்கம் {{1}}, உங்கள் சொத்து விசாரணை குறித்து இப்போது {{2}} உடன் பேசியதற்கு நன்றி.',
        '',
        'பதிவான தேவை: {{3}}',
        '',
        'இந்தத் தேவைக்குப் பொருந்தும் தற்போதைய சொத்துகளைப் பெற "ஆம், அனுப்புங்கள்" தேர்ந்தெடுக்கவும். இல்லையெனில் இந்த அழைப்பு குறித்து வேறு செய்தி அனுப்பப்படாது.'
      ),
    },
    te: {
      body: lines(
        'నమస్కారం {{1}}, మీ ఆస్తి విచారణ గురించి ఇప్పుడు {{2}} తో మాట్లాడినందుకు ధన్యవాదాలు.',
        '',
        'నమోదైన అవసరం: {{3}}',
        '',
        'ఈ అవసరానికి సరిపోయే ప్రస్తుత ఆస్తులను పొందడానికి "అవును, పంపండి" ఎంచుకోండి. లేకపోతే ఈ కాల్ గురించి మరో సందేశం పంపబడదు.'
      ),
    },
    ml: {
      body: lines(
        'നമസ്കാരം {{1}}, നിങ്ങളുടെ വസ്തു അന്വേഷണത്തെക്കുറിച്ച് ഇപ്പോൾ {{2}} യുമായി സംസാരിച്ചതിന് നന്ദി.',
        '',
        'രേഖപ്പെടുത്തിയ ആവശ്യം: {{3}}',
        '',
        'ഈ ആവശ്യത്തിന് ചേരുന്ന നിലവിലെ വസ്തുക്കൾ ലഭിക്കാൻ "അതെ, അയയ്ക്കൂ" തിരഞ്ഞെടുക്കുക. അല്ലെങ്കിൽ ഈ കോളിനെക്കുറിച്ച് വേറെ സന്ദേശം അയയ്ക്കില്ല.'
      ),
    },
    mr: {
      body: lines(
        'नमस्कार {{1}}, तुमच्या मालमत्ता चौकशीबद्दल आत्ताच {{2}} शी बोलल्याबद्दल धन्यवाद.',
        '',
        'नोंदवलेली गरज: {{3}}',
        '',
        'या गरजेशी जुळणाऱ्या सध्याच्या मालमत्ता मिळवण्यासाठी "हो, पाठवा" निवडा. नाहीतर या कॉलबद्दल आणखी संदेश पाठवला जाणार नाही.'
      ),
    },
  },
};

/** Body text for a template in a language, English if untranslated. */
export function templateBody(
  key: EngineTemplateKey,
  language: LanguageCode = DEFAULT_LANGUAGE
): string {
  const copy = TEMPLATE_COPY[key];
  return (copy[language] ?? copy.en!).body;
}

/** Footer text, or undefined when the template has none. */
export function templateFooter(
  key: EngineTemplateKey,
  language: LanguageCode = DEFAULT_LANGUAGE
): string | undefined {
  const copy = TEMPLATE_COPY[key];
  return (copy[language] ?? copy.en!).footer;
}

/** True when we hold real copy for this pair rather than English. */
export function hasTranslation(
  key: EngineTemplateKey,
  language: LanguageCode
): boolean {
  return language === 'en' || TEMPLATE_COPY[key][language] !== undefined;
}

/**
 * A short, stable fingerprint of the copy we ship for one
 * (template, language) pair.
 *
 * Stored on a row when it is created, so later we can tell two things
 * apart that otherwise look identical — a body that differs from the
 * shipped wording because the ACCOUNT edited it, and one that differs
 * because the SHIPPED wording moved on. Without it both read as
 * "different" and the only safe response is to do nothing, which
 * means a copy improvement never reaches anyone.
 *
 * FNV-1a, not a cryptographic digest: this detects change, it does
 * not defend against anyone. It has to be synchronous (crypto.subtle
 * is async and this is called during render) and identical in Node
 * and the browser, which rules out the platform hashes.
 */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Fingerprint of one body+footer pair.
 *
 * Body and footer are hashed separately and concatenated rather than
 * joined by a delimiter: any delimiter is either ambiguous (a body
 * ending in it collides with a footer starting with it) or a control
 * character, and a literal NUL in a source file makes grep treat the
 * whole module as binary. Two fixed-width halves have neither problem.
 *
 * Exported so template-drift.ts fingerprints a stored row through the
 * exact same function. It briefly did not — it kept its own copy of
 * the loop — and the two silently disagreed, which is the whole class
 * of bug this module is meant to detect rather than cause.
 */
export function revisionOf(
  bodyText: string,
  footerText: string | null | undefined
): string {
  return fnv1a(bodyText) + fnv1a(footerText ?? '');
}

export function copyRevision(
  key: EngineTemplateKey,
  language: LanguageCode
): string {
  // Footer included: it is copy a client reads, so a footer-only
  // change is still a change worth offering.
  return revisionOf(templateBody(key, language), templateFooter(key, language));
}

/** Exported for the constraint tests and the review UI. */
export const TEMPLATE_COPY_TABLE = TEMPLATE_COPY;
export const TEMPLATE_BUTTON_LABELS = BUTTON_LABELS;
