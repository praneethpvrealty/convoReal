import { describe, expect, it } from 'vitest';
import {
  heardCaption,
  readVoiceTranscript,
  VOICE_LANGUAGES,
} from './voice-quality';

describe('Helper voice transcript quality', () => {
  it('[CPL-012] covers English, Hindi, Kannada, Telugu and Tamil', () => {
    expect(VOICE_LANGUAGES).toEqual(['en', 'hi', 'kn', 'te', 'ta']);
  });

  it.each([
    ['en', 'Site visit with Ramesh tomorrow at 5 pm'],
    ['hi', 'कल शाम 5 बजे रमेश के साथ साइट विज़िट'],
    ['kn', 'ನಾಳೆ ಸಂಜೆ 5 ಗಂಟೆಗೆ ರಮೇಶ್ ಜೊತೆ ಸೈಟ್ ವಿಸಿಟ್'],
    ['te', 'రేపు సాయంత్రం 5 గంటలకు రమేష్ తో సైట్ విజిట్'],
    ['ta', 'நாளை மாலை 5 மணிக்கு ரமேஷுடன் சைட் விசிட்'],
  ])(
    '[CPL-012] sends a clear %s instruction straight away in English',
    (language, heard) => {
      const voice = readVoiceTranscript({
        heard,
        english: 'Site visit with Ramesh tomorrow at 5 pm',
        language,
        clarity: 'clear',
        source: 'direct',
      });
      expect(voice).toMatchObject({
        transcript: 'Site visit with Ramesh tomorrow at 5 pm',
        heard,
        language,
        clarity: 'clear',
        autoSend: true,
        reviewNote: null,
      });
    }
  );

  it('[CPL-012] holds a guessed word back for review', () => {
    const voice = readVoiceTranscript({
      heard: 'kal paanch baje Suresh ke saath meeting',
      english: 'Meeting with Suresh tomorrow at 5',
      language: 'hi',
      clarity: 'unsure',
    });
    expect(voice.autoSend).toBe(false);
    expect(voice.reviewNote).toContain('not sure');
  });

  it('[CPL-012] holds a partly heard instruction back for review', () => {
    const voice = readVoiceTranscript({
      heard: 'call ... tomorrow',
      english: 'Call ... tomorrow',
      language: 'en',
      clarity: 'unclear',
    });
    expect(voice.autoSend).toBe(false);
    expect(voice.reviewNote).toContain('part of that');
  });

  it('[CPL-012] holds another language back and names the supported ones', () => {
    const voice = readVoiceTranscript({
      heard: 'उद्या संध्याकाळी भेट',
      english: 'Visit tomorrow evening',
      language: 'mr',
      clarity: 'clear',
      source: 'direct',
    });
    expect(voice.language).toBe('other');
    expect(voice.autoSend).toBe(false);
    expect(voice.reviewNote).toContain(
      'English, Hindi, Kannada, Telugu, Tamil'
    );
  });

  it('[CPL-025] never runs speech that was not said to the Helper', () => {
    const said = {
      heard: 'Add lead name Prajwal Kumar',
      english: 'Add lead name Prajwal Kumar',
      language: 'en',
      clarity: 'clear',
    };
    expect(readVoiceTranscript({ ...said, source: 'direct' }).autoSend).toBe(
      true
    );
    for (const source of ['background', undefined, 'maybe']) {
      const voice = readVoiceTranscript({ ...said, source });
      expect(voice.autoSend).toBe(false);
      expect(voice.reviewNote).toContain('not have been meant for me');
    }
  });

  it('[CPL-025] drops words invented for a recording with no speech', () => {
    expect(
      readVoiceTranscript({
        heard: '10 am to 5 pm available',
        english: '10 am to 5 pm available',
        language: 'en',
        clarity: 'clear',
        source: 'none',
      })
    ).toMatchObject({ transcript: '', heard: '', autoSend: false });
  });

  it('[CPL-012] treats silence or a malformed reply as unclear', () => {
    for (const raw of [null, {}, { english: '   ', clarity: 'clear' }]) {
      expect(readVoiceTranscript(raw)).toMatchObject({
        transcript: '',
        clarity: 'unclear',
        autoSend: false,
        reviewNote: null,
      });
    }
  });

  it('does not trust a missing clarity verdict', () => {
    expect(
      readVoiceTranscript({ english: 'Call Ramesh at 4 pm', language: 'en' })
        .autoSend
    ).toBe(false);
  });

  it('caps transcripts at the chat message limit', () => {
    const voice = readVoiceTranscript({
      english: 'a'.repeat(900),
      language: 'en',
      clarity: 'clear',
      source: 'direct',
    });
    expect(voice.transcript).toHaveLength(500);
  });

  it('[CPL-012] shows the original words only when they differ from the English', () => {
    expect(
      heardCaption({
        heard: 'ನಾಳೆ ಸೈಟ್ ವಿಸಿಟ್',
        languageName: 'Kannada',
        transcript: 'Site visit tomorrow',
      })
    ).toBe('Heard in Kannada: ನಾಳೆ ಸೈಟ್ ವಿಸಿಟ್');
    expect(
      heardCaption({
        heard: 'Site visit tomorrow',
        languageName: 'English',
        transcript: 'Site visit tomorrow',
      })
    ).toBeNull();
  });
});
