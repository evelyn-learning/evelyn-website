/**
 * Tutor brain v2 — whether the tutor's voice is a woman's or a man's.
 *
 * Many languages mark the speaker's gender in their grammar (Hindi verb endings, Russian past tenses, French and
 * Spanish adjectives about oneself). The tutor wrote itself as a man in a woman's voice: 「बदल रहा हूँ」 said by
 * Coach Riley's Hindi voice (Crimsora, portal-6fa4fac3, 2026-11-25). The voice is what the student hears, so the
 * voice decides: one of the lesson languages' own voices, or one of the engine's English voices. A voice the
 * partner chose themselves is not known here, and nothing is said about it.
 *
 * Pure. No env, no I/O, client-safe.
 */
import { cartesiaRegistryVoiceGender } from '@core/voice/cartesia-voice-registry';
import { LESSON_LANGUAGES } from '../voice/lesson-language';

export type V2VoiceGender = 'female' | 'male';

export function v2VoiceGender(voiceId: string | undefined): V2VoiceGender | undefined {
  if (!voiceId) return undefined;
  for (const l of LESSON_LANGUAGES) { if (l.voices.female === voiceId) return 'female'; if (l.voices.male === voiceId) return 'male'; }
  return cartesiaRegistryVoiceGender(voiceId) ?? undefined;
}

/** The session part's line, for a lesson taught in a language other than English. */
export function v2VoiceGenderLine(gender: V2VoiceGender | undefined, language: string): string {
  if (!gender) return '';
  const [who, forms] = gender === 'female' ? ['a woman', 'feminine'] : ['a man', 'masculine'];
  return `You are ${who}, and your voice is ${who}'s. Wherever ${language} marks the speaker's gender (verb endings, past tenses, adjectives and participles about yourself), use the ${forms} forms of yourself, every time.`;
}
