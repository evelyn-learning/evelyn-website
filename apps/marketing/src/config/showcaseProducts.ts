export interface ClientShowcase {
  productId: string;
  name: string;
  url: string;
}

export const CLIENT_SHOWCASE_IDS: ClientShowcase[] = [
  // Passcode-gated CPHQ proposal deck. Instrumented 2026-08-13, after the
  // link went to NAHQ — there is no history before that date to read.
  { productId: 'nahq', name: 'NAHQ — Adaptive CPHQ Prep', url: '/showcase/nahq' },
  // Passcode-gated Academy proposal deck for the 2026-09-18 call.
  { productId: 'united-trade-school', name: 'United Trade School — Evelyn Academy', url: '/showcase/united-trade-school' },
  // Passcode-gated bilingual voice-tutor deck for the 2026-10-28 GDI call; the live-demo slide mints demo-engine sessions.
  { productId: 'gdi-communications', name: 'GDI Communications — Bilingual Voice Tutor', url: '/showcase/gdi-communications' },
  // Passcode-gated partner showcase: sample AI solutions for SOLARO items.
  { productId: 'castle-rock', name: 'Castle Rock Research — AI Solutions', url: '/showcase/castle-rock' },
  { productId: 'hugo-mentors', name: 'Hugo Mentors', url: '/showcase/hugo-mentors' },
  { productId: 'explorer-academy', name: 'Explorer Academy', url: '/showcase/explorer-academy' },
  { productId: 'rocketship', name: 'Rocketship Innovation School', url: '/showcase/rocketship' },
  { productId: 'garfield-county', name: 'Garfield County / Panguitch Middle', url: '/showcase/garfield-county' },
  // Own id since 2026-12-09: under the public product page's id
  // (`plagiarism-detection`) this card counted every visit to
  // /products/plagiarism-detection as a showcase visit.
  { productId: 'plagiarism-detection-showcase', name: 'Plagiarism & AI Detection (access-code page)', url: '/showcase/plagiarism-detection' },
];
