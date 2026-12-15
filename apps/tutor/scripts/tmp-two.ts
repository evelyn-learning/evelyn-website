import { config } from 'dotenv';
config({ path: '.env.local', quiet: true } as never);
async function main() {
  const { runV2Turn } = await import('../src/lib/tutor/v2/turn');
  const { newV2State } = await import('../src/lib/tutor/v2/types');
  const session = { studentName: 'Riti', subject: 'languages', course: 'franzoesisch-3-lernjahr', topic: 'Der Subjonctif: Bildung im Präsens', level: '9-10', mode: 'voice', languages: ['de'] } as never;
  const T = (t: string) => ({ role: 'assistant' as const, content: t }); const S = (t: string) => ({ role: 'user' as const, content: t });
  const open = [S('(start)'), T('Hallo Riti, heute lernst du die Bildung des französischen Subjonctif im Präsens. Der Stamm kommt aus der ils-Form: ils finissent, also finiss-. Passt das für dich?'), S('Klar.')];
  const etre = [...open, T('Jetzt être: que je sois, que tu sois, qu\'il soit, que nous soyons, que vous soyez, qu\'ils soient. Ist bis hierhin alles klar?'), S('Ja.')];
  const ask = T('Gut. Wie lautet die tu-Form von être im Subjonctif?');
  // [what she most likely said, history, heard (live), second hearing (her recording, French only)]
  const cases: Array<[string, unknown[], string, string]> = [
    ['lis (right)', [...open, T('Gut. Dann prüfen wir das kurz mit einem neuen Verb: Wie lautet der Stamm bei ils lisent?')], 'lies.', 'Euh lisse.'],
    ['tu finisses, mit es am Ende (right)', [...open, T('Für je hängst du -e an, also: que je finisse. Wie würdest du dann die Form für tu bilden?')], 'Tiffany mit ES am Ende.', 'Tu finis med ES Amanda.'],
    ['soit, mit t (wrong)', [...etre, ask], 'Zwar mit T', 'Soit mettez'],
    ['que tu sois (right)', [...etre, T('Gut. Sag sie mir jetzt einmal nach: que tu sois.')], 'Ja. K2 swa.', 'Yeah. K2 swap.'],
    ['tu sois (right)', [...etre, ask], 'to', 'tu sois'],
    ['que tu sois (right)', [...etre, ask], 'to swap', 'Q swap.'],
    ['sois, s (right)', [...etre, ask], 'Swamp it.', 'Sois S.'],
  ];
  const withAlso = process.argv[2] !== 'one'; const N = Number(process.argv[3] ?? 3);
  for (const [likely, history, said, also] of cases) for (let i = 0; i < N; i++) {
    const state = { ...newV2State(Date.now() - 6 * 60000), history, board: { pages: [{ title: 'Der Subjonctif', items: [{ id: 'i1', tool: 'annotate', summary: 'Stamm aus der ils-Form: ils finissent → finiss-' }] }], current: 0 } } as never;
    const r = await runV2Turn({ session, state, studentSaid: said, ...(withAlso ? { facts: { heardAlso: also } } : {}), boardPass: false, ownKey: false, askedKey: false } as never) as unknown as { spoken?: unknown; toolCalls?: Array<{ name: string }> };
    const sp = r.spoken; const text = typeof sp === 'string' ? sp : Array.isArray(sp) ? sp.join(' ') : '';
    const nh = (r.toolCalls ?? []).some((c) => c.name === 'answer_not_heard');
    console.log(`${withAlso ? 'TWO' : 'ONE'} | said: ${likely} | heard "${said}"${withAlso ? ` + "${also}"` : ''} #${i + 1} ${nh ? '[NOT HEARD]' : '[judged]'}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
