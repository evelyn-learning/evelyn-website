/**
 * Tutor brain v2 — the short things a learner says, and the ways a tutor hands the turn over, in the languages a
 * lesson can be taught in (voice/lesson-language.ts). One row per language; the recognisers ask the rows and hold
 * no wording of these languages themselves.
 *
 * 2026-11-24, with the Hindi, Hinglish, French and Spanish lessons. The v2 recognisers were written for English and
 * extended for Chinese and Japanese where each one lives (one-question.ts, close-mic.ts, interrupted.ts,
 * room-voices.ts, close-heard.ts): a "हाँ" over the end of a question was a cut, "रुको" waited for the room check,
 * "merci, au revoir" called the close off, "sí" to "¿Pasamos a la siguiente parte?" opened nothing.
 *
 * A row is read against any text, whatever the session: these are words no English answer is made of, and every
 * recogniser here settles a doubt in the student's favour. Hinglish is the Hindi row: its Hindi words are written
 * in Devanagari, and its English ones are read by the English patterns the recognisers already have.
 *
 * 2026-11-25: Russian, a row like the others. Its words are Cyrillic, so no English answer is made of them. ё is
 * written as е as often as not (ещё / еще), and both are read.
 *
 * 2026-12-13: German, a row like the French and Spanish ones: Latin letters, so every word in it is one no English
 * answer is made of. "was", "wie", "so", "also", "such" and "sag" are English words too and stand in it only where a
 * German word beside them makes the phrase German ("wie bitte", "sag mir"); a bare "Was?" is left to the room check.
 *
 * The wording is general: nothing here names a subject or a topic. Pure. Client-safe.
 */

/** A word of any script standing alone: \b knows only ASCII letters (no edge before "écris" or after "हाँ"). */
const B = '(?<![\\p{L}\\p{M}\\p{N}])';
const E = '(?![\\p{L}\\p{M}\\p{N}])';
const lead = (fillers: string) => `^[\\s¿¡]*(?:(?:${fillers})${E}[\\s,.!।…¿¡]*)*`;

/** What a learner answers to "shall we go on, or do you have a question first?" (part-flow.ts v2MoveAnswer). */
export interface MoveWords {
  /** Yes, go on. */
  go: Pick<RegExp, 'test'>;
  /** A bare no: "no questions" to an ask that offers one first. */
  no: Pick<RegExp, 'test'>;
  /** They have a question, or ask one. */
  question: Pick<RegExp, 'test'>;
  /** Not now, again, skip: no go-ahead whatever it opens with. */
  decline: Pick<RegExp, 'test'>;
}

export interface LessonWords {
  /** Sounds and address words that may lead an answer (regex source). */
  fillers: string;
  /** A brief answer: yes, no, fine, not yet, go on, got it (interrupted.ts BRIEF_ANSWER; room-voices.ts BRIEF with `thanks`). */
  brief: string; thanks: string;
  /** A call to stop, wait, say it again or slow down, or "I didn't catch that" (room-voices.ts COMMAND). */
  command: string;
  /** Asks the tutor to wait (close-heard.ts asksToWait); `asksWhy`: the words that make it a question about the lesson instead. */
  wait: RegExp; asksWhy: RegExp;
  /** Thanks, goodbyes and the yes that goes with them (close-heard.ts PARTING); `notAName`: one word left after them
   *  that is no name (wait, but, why). */
  parting: RegExp; notAName: RegExp;
  /** An instruction that hands the turn over with no question mark (one-question.ts v2HandsOverInItsLanguage), and
   *  what makes one advice for later or an offer under a condition. */
  handsOver: RegExp; notNow: RegExp;
  move: MoveWords;
}

const HI_FILLERS = 'अरे|अच्छा|हम्म+|उम्म+|टीचर|सर|मैम|मैडम|सॉरी|प्लीज़|प्लीज|um+|uh+|sorry|please';
const HI_BRIEF = 'हाँ\\s+जी|जी\\s+हाँ|जी\\s+हां|हाँ|हां|जी\\s+नहीं|जी|ठीक\\s+है|ठीक|ओके|बिल्कुल|ज़रूर|जरूर|नहीं|ना|अभी\\s+नहीं|समझ\\s+(?:गया|गई|आ\\s+गया|आया)|चलो|चलिए|चलें|आगे\\s+(?:बढ़ो|बढ़ें|चलो|चलें|बढ़ते\\s+हैं|चलते\\s+हैं)|पता\\s+नहीं';
const FR_FILLERS = "euh+|ben|bah|bon|alors|oh|ah|madame|monsieur|pardon|s'il\\s+(?:te|vous)\\s+pla[iî]t";
const FR_BRIEF = "oui|ouais|non|d'accord|ok|okay|bien\\s+sûr|pas\\s+encore|vas-y|allons-y|on\\s+y\\s+va|on\\s+continue|continue|c'est\\s+bon|compris|j'ai\\s+compris|ça\\s+marche|voilà|je\\s+(?:ne\\s+)?sais\\s+pas";
const ES_FILLERS = 'eh+|este|pues|bueno|oh|ah|profe|profesora?|maestr[oa]|perdón|por\\s+favor';
const ES_BRIEF = 'sí|no|claro|vale|dale|ok|okay|bueno|de\\s+acuerdo|está\\s+bien|todavía\\s+no|aún\\s+no|sigue|sigamos|adelante|vamos|entendido|ya\\s+entendí|entiendo|listo|lista|ajá|no\\s+(?:lo\\s+)?sé';
const RU_FILLERS = 'э+м*|хм+|мм+|ну|так|ой|ах|извини(?:те)?|прости(?:те)?|пожалуйста';
const RU_BRIEF = 'да|ага|угу|нет|не-а|неа|хорошо|ладно|окей|ок|конечно|понятно|ясно|понял|поняла|ещ[её]\\s+нет|пока\\s+нет|давай(?:те)?(?:\\s+дальше)?|дальше|продолжай(?:те)?|продолжаем|поехали|ид[её]м\\s+дальше|готов|готова|не\\s+знаю';
const DE_FILLERS = 'äh+m*|ähm+|hm+|mhm|naja|na\\s+ja|na|tja|ach|oh|ah|entschuldigung|bitte';
const DE_BRIEF = "ja|jo|jep|jap|doch|nein|nee|nö|okay|ok|gut|klar|na\\s+klar|genau|stimmt|richtig|sicher|natürlich|gerne?|in\\s+ordnung|alles\\s+klar|noch\\s+nicht|weiter|mach\\s+weiter|weiter\\s+geht's|los\\s+geht's|verstanden|(?:das\\s+)?hab(?:e)?\\s+ich\\s+verstanden|ich\\s+hab(?:e)?(?:\\s+(?:es|das))?\\s+verstanden|passt|bereit|ich\\s+weiß\\s+(?:es\\s+)?nicht|weiß\\s+ich\\s+nicht|keine\\s+ahnung";
/** "Again" as one word or two (nochmal, noch mal, noch einmal). */
const DE_AGAIN = 'noch\\s*(?:ein)?mal';

export const LESSON_WORDS: Readonly<Record<'hi' | 'fr' | 'es' | 'ru' | 'de', LessonWords>> = {
  hi: {
    fillers: HI_FILLERS, brief: HI_BRIEF, thanks: 'धन्यवाद|शुक्रिया|थैंक\\s*यू|थैंक्यू|थैंक्स',
    command: 'रुको|रुकिए|रुक\\s+जाओ|ठहरो|बस|स्टॉप|एक\\s+(?:मिनट|सेकंड|minute|second)|(?:फिर\\s+से|दोबारा|एक\\s+बार\\s+(?:फिर|और)(?:\\s+से)?)(?:\\s+(?:बोलो|बोलिए|बताओ|बताइए|समझाओ|समझाइए|कहो))?|क्या(?:\\s+(?:कहा|बोला))?|(?:थोड़ा\\s+)?धीरे(?:\\s+(?:बोलो|बोलिए))?|बहुत\\s+तेज़|सुनाई\\s+नहीं\\s+(?:दिया|दे\\s+रहा)|(?:मुझे\\s+)?समझ\\s+(?:में\\s+)?नहीं\\s+(?:आया|आ\\s+रहा)|नहीं\\s+(?:समझा|समझी)|(?:मुझे\\s+)?(?:नहीं\\s+पता|पता\\s+नहीं)|माफ़\\s+(?:कीजिए|करना)|आगे\\s+(?:बढ़ो|चलो)',
    wait: new RegExp(`${B}(?:रुको|रुकिए|रुक\\s+जाओ|ठहरो|(?:एक|दो)\\s+(?:मिनट|सेकंड|minute|second)|(?:थोड़ा|ज़रा)\\s+(?:टाइम|समय|time|रुको)|सोचने\\s+दो|wait\\s+करो)${E}`, 'u'),
    asksWhy: /क्यों|कैसे|क्या|कौन|कहाँ|कहां|कितन/u,
    parting: new RegExp(`${B}(?:(?:बहुत\\s+)?(?:धन्यवाद|शुक्रिया)|थैंक\\s*यू|थैंक्यू|थैंक्स|बाय(?:[-\\s]बाय)?|अलविदा|नमस्ते|टाटा|फिर\\s+मिल(?:ेंगे|ते\\s+हैं)|कल\\s+मिलते\\s+हैं|अगली\\s+बार\\s+मिलते\\s+हैं|मिलते\\s+हैं|शुभ\\s+रात्रि|गुड\\s+नाइट|ठीक\\s+है|हाँ|हां|जी|ओके|अच्छा|समझ\\s+(?:गया|गई)|आपको\\s+भी|आप\\s+भी|बहुत|टीचर|सर|मैम|मैडम)${E}`, 'gu'),
    notAName: /^(?:रुको|रुकिए|नहीं|लेकिन|पर|मगर|सवाल|क्यों|क्या|कैसे|कब|कहाँ|फिर|दोबारा|और|एक|सॉरी|असल|वैसे)$/u,
    // Hindi puts its verb last: an instruction to the student ends on the तुम (or आप) imperative; "बताओ, …" may open one.
    handsOver: new RegExp(`^\\s*(?:(?:अब|तो|अच्छा|चलो)[,\\s]+)*(?:तुम\\s+)?(?:बताओ|बताइए|सोचो|बोलो)[,\\s]|(?:${B}(?:बताओ|बताइए|करो|कीजिए|निकालो|निकालिए|लिखो|लिखिए|सोचो|सोचिए|ढूँढो|ढूंढो|चुनो|चुनिए|पढ़ो|पढ़िए|बोलो|बोलिए|कहो|समझाओ|भरो|जोड़ो|घटाओ|लगाओ|करके\\s+(?:देखो|दिखाओ|बताओ))(?:\\s+(?:ना|तो|ज़रा))?|${B}(?:तुम्हारी|आपकी)\\s+(?:बारी|turn)(?:\\s+है)?)\\s*[।.!]*["'”’)\\]]*\\s*$`, 'u'),
    notNow: /अगली\s+बार|बाद\s+में|अगर|जब\s+भी|कभी\s+भी|घर\s+(?:पर|जाकर)|होमवर्क/u,
    move: {
      go: new RegExp(`${lead(HI_FILLERS)}(?:हाँ|हां|जी(?!\\s+नहीं)|ठीक|ओके|बिल्कुल|ज़रूर|जरूर|चलो|चलिए|चलें|चलते\\s+हैं|आगे\\s+(?:बढ़|चल)|बढ़ते\\s+हैं|अगला|समझ\\s+(?:गया|गई|आ\\s+गया)|कोई\\s+(?:सवाल|doubt|डाउट|question)\\s+नहीं|नहीं[,\\s]+(?:आगे|चलो|चलिए|कोई\\s+(?:सवाल|doubt|डाउट|question)\\s+नहीं))`, 'iu'),
      no: new RegExp(`${lead(HI_FILLERS)}(?:जी\\s+)?(?:नहीं|ना)(?:[,\\s]+(?:है|धन्यवाद|शुक्रिया|thanks|thank\\s+you|सर|मैम|टीचर))*[\\s.!।]*$`, 'iu'),
      question: new RegExp(`[?？]\\s*$|${B}(?:एक|मेरा|कोई)?\\s*(?:सवाल|doubt|डाउट|question)\\s+(?:है|था|पूछ)|${lead(HI_FILLERS)}(?:क्यों|कैसे|क्या|कौन|कब|कहाँ|कहां)${E}`, 'iu'),
      decline: new RegExp(`${B}(?:रुको|रुकिए|रुक\\s+जाओ|एक\\s+(?:मिनट|सेकंड|minute|second)|अभी\\s+नहीं|फिर\\s+से|दोबारा|एक\\s+बार\\s+(?:फिर|और)|समझ\\s+(?:में\\s+)?नहीं|नहीं\\s+(?:समझा|समझी)|छोड़|स्किप|skip|बाद\\s+में|wait)${E}`, 'iu'),
    },
  },
  fr: {
    fillers: FR_FILLERS, brief: FR_BRIEF, thanks: 'merci(?:\\s+(?:beaucoup|bien))?',
    command: `stop|arrête|arrêtez|attends|attendez|(?:une|deux)\\s+(?:secondes?|minutes?)|un\\s+(?:instant|moment)|pause|pardon|excuse-moi|excusez-moi|désolée?|quoi|comment|hein|(?:tu\\s+peux|peux-tu|vous\\s+pouvez|pouvez-vous|est-ce\\s+que\\s+tu\\s+peux)\\s+(?:répéter|redire|arrêter|attendre|ralentir|aller|parler)${E}.*|répète(?:\\s+(?:ça|encore))?|encore(?:\\s+une\\s+fois)?|moins\\s+vite|plus\\s+lentement|trop\\s+vite|doucement|continue|vas-y|(?:j'ai|je\\s+n'ai)\\s+(?:pas|rien)\\s+(?:compris|entendu|suivi)${E}.*|je\\s+(?:ne\\s+)?(?:comprends|sais|suis)\\s+pas${E}.*|je\\s+suis\\s+(?:perdue?|là|prête?)${E}.*`,
    // "attends" only where it opens a clause (English has the verb), and never "pause": English reads its own.
    wait: new RegExp(`(?:^|[.,!;…]\\s*)(?:(?:euh+|oh|ah|non|oui|mais)[,\\s]+)*(?:attends|attendez)${E}|${B}(?:(?:une|deux|quelques)\\s+(?:secondes?|minutes?)|un\\s+(?:instant|moment)|laisse-moi\\s+(?:réfléchir|chercher|une\\s+(?:seconde|minute))|donne-moi\\s+(?:une|deux)\\s+(?:secondes?|minutes?)|je\\s+reviens)${E}`, 'iu'),
    asksWhy: new RegExp(`${B}(?:pourquoi|comment|quoi|quel(?:le)?s?|qu'est-ce|combien|où)${E}`, 'iu'),
    parting: new RegExp(`${B}(?:merci(?:\\s+(?:beaucoup|bien|à\\s+(?:toi|vous)))?|au\\s+revoir|à\\s+(?:bientôt|demain|plus(?:\\s+tard)?|la\\s+prochaine|tout\\s+à\\s+l'heure)|salut|bye|ciao|bonne\\s+(?:journée|soirée|nuit|continuation)|(?:à\\s+)?(?:toi|vous)\\s+aussi|d'accord|oui|génial|parfait|très\\s+bien|c'est\\s+bon|madame|monsieur)${E}`, 'giu'),
    notAName: /^(?:attends|attendez|non|mais|question|pourquoi|quoi|comment|encore|stop|pardon|désolé|désolée|et|donc|alors|une|un)$/iu,
    // tu imperatives (and vous) that open the sentence. None is an English word: "note", "place", "compare", "trace" would be.
    handsOver: new RegExp(`${lead("alors|maintenant|bon|bien|ok|donc|et|puis|ensuite|cette\\s+fois|allez")}(?:calcule|trouve|résous|écris|dis-moi|essaie|essaye|donne-moi|explique(?:-moi)?|complète|choisis|simplifie|factorise|développe|remplace|montre-moi|vérifie|réponds|utilise|détermine|cherche|à\\s+toi|à\\s+ton\\s+tour|c'est\\s+à\\s+toi|vas-y)${E}`, 'iu'),
    notNow: new RegExp(`${B}(?:la\\s+prochaine\\s+fois|plus\\s+tard|si\\s+tu|quand\\s+tu\\s+(?:veux|voudras)|n'hésite\\s+pas|à\\s+la\\s+maison|pour\\s+demain)${E}`, 'iu'),
    move: {
      go: new RegExp(`${lead(FR_FILLERS)}(?:oui|ouais|d'accord|ok|okay|bien\\s+sûr|vas-y|allons-y|allez|on\\s+y\\s+va|on\\s+(?:continue|passe|avance)|continue|continuons|c'est\\s+(?:bon|parti|clair|compris)|ça\\s+marche|parfait|très\\s+bien|compris|j'ai\\s+compris|je\\s+suis\\s+prête?|(?:non[,\\s]+)?(?:pas\\s+de|aucune)\\s+questions?|non[,\\s]+(?:on\\s+(?:continue|passe|avance|y\\s+va)|c'est\\s+bon|vas-y|ça\\s+va))${E}`, 'iu'),
      no: new RegExp(`${lead(FR_FILLERS)}(?:non|rien)(?:[,\\s]+(?:merci|ça\\s+va|c'est\\s+bon|madame|monsieur))*[\\s.!]*$`, 'iu'),
      question: new RegExp(`[?？]\\s*$|${B}(?:j'ai|j'aurais)\\s+une\\s+(?:petite\\s+)?question|${lead(FR_FILLERS)}(?:(?:oui|ouais)[,\\s]+)?(?:une\\s+question|pourquoi|comment|qu'est-ce|c'est\\s+quoi|quoi|est-ce\\s+que)${E}`, 'iu'),
      decline: new RegExp(`${B}(?:attends|attendez|pas\\s+(?:encore|maintenant|tout\\s+de\\s+suite)|encore\\s+une\\s+fois|répète|réexplique|explique|(?:je\\s+n'ai|j'ai)\\s+pas\\s+compris|je\\s+(?:ne\\s+)?comprends\\s+pas|plus\\s+tard|saute|passe\\s+(?:ça|cette))${E}`, 'iu'),
    },
  },
  es: {
    fillers: ES_FILLERS, brief: ES_BRIEF, thanks: '(?:muchas\\s+)?gracias',
    command: `para|alto|espera|espérame|espere|un\\s+(?:momento|momentito|segundo|minuto)|pausa|perdón|perdona|disculpa|lo\\s+siento|qué|cómo|(?:qué|cómo)\\s+dijiste|(?:me\\s+(?:lo\\s+)?)?(?:puedes|podrías)\\s+(?:repetir|parar|esperar|ir|hablar)${E}.*|repite(?:\\s+eso)?|repítelo|otra\\s+vez|de\\s+nuevo|más\\s+(?:despacio|lento)|muy\\s+rápido|sigue|continúa|adelante|no\\s+(?:te\\s+|lo\\s+)?(?:escuché|oí|entendí|entiendo|sé)${E}.*|estoy\\s+(?:perdid[oa]|aquí|list[oa])${E}.*`,
    wait: new RegExp(`${B}(?:espera|espérame|espere|pausa|(?:un|dos)\\s+(?:momentos?|momentito|segundos?|minutos?)|dame\\s+(?:un|dos)\\s+(?:momento|segundos?|minutos?)|déjame\\s+pensar|ya\\s+vuelvo|ahorita\\s+vuelvo)${E}`, 'iu'),
    asksWhy: new RegExp(`${B}(?:por\\s+qué|cómo|qué|cuál(?:es)?|cuánt[oa]s?|dónde)${E}`, 'iu'),
    parting: new RegExp(`${B}(?:(?:muchas\\s+)?gracias|adiós|hasta\\s+(?:luego|pronto|mañana|la\\s+próxima)|chao|chau|bye|nos\\s+vemos|buenas\\s+noches|que\\s+(?:te\\s+vaya|estés)\\s+bien|cuídate|igualmente|tú\\s+también|sí|claro|vale|ok|okay|listo|perfecto|genial|muy\\s+bien|de\\s+acuerdo|profe|profesora?|maestr[oa])${E}`, 'giu'),
    notAName: /^(?:espera|no|pero|pregunta|por|qué|cómo|otra|para|perdón|y|entonces|una|un)$/iu,
    // tú imperatives that open the sentence. None is an English word or name ("usa", "lee" would be).
    handsOver: new RegExp(`${lead('ahora|bueno|bien|ok|entonces|y|luego|después|esta\\s+vez|a\\s+ver|vamos')}(?:calcula|encuentra|halla|resuelve|escribe|dime|intenta|inténtalo|trata\\s+de|prueba|explica|explícame|completa|elige|escoge|compara|simplifica|factoriza|sustituye|reemplaza|muéstrame|verifica|comprueba|responde|contesta|utiliza|determina|busca|te\\s+toca|tu\\s+turno|es\\s+tu\\s+turno|ahora\\s+tú)${E}`, 'iu'),
    notNow: new RegExp(`${B}(?:la\\s+próxima\\s+vez|más\\s+tarde|después\\s+de\\s+la\\s+clase|si\\s+(?:tienes|quieres|necesitas)|cuando\\s+quieras|en\\s+casa|de\\s+tarea)${E}`, 'iu'),
    move: {
      go: new RegExp(`${lead(ES_FILLERS)}(?:sí|claro|vale|dale|ok|okay|de\\s+acuerdo|está\\s+bien|sigamos|sigue|continúa|continuemos|adelante|vamos|listo|lista|por\\s+supuesto|perfecto|muy\\s+bien|entendido|ya\\s+entendí|(?:no[,\\s]+)?(?:sin|ninguna|no\\s+tengo)\\s+preguntas?|no[,\\s]+(?:sigamos|sigue|continúa|adelante|vamos|todo\\s+bien|está\\s+bien))${E}`, 'iu'),
      no: new RegExp(`${lead(ES_FILLERS)}(?:no|nada|ninguna)(?:[,\\s]+(?:gracias|profe|todo\\s+bien))*[\\s.!]*$`, 'iu'),
      question: new RegExp(`[?？]\\s*$|${B}tengo\\s+una\\s+(?:pregunta|duda)|${lead(ES_FILLERS)}(?:sí[,\\s]+)?(?:una\\s+(?:pregunta|duda)|por\\s+qué|cómo|qué|cuál)${E}`, 'iu'),
      decline: new RegExp(`${B}(?:espera|espérame|un\\s+(?:momento|segundo|minuto)|todavía\\s+no|aún\\s+no|otra\\s+vez|de\\s+nuevo|repite|repítelo|explica|explícame|no\\s+(?:entiendo|entendí)|más\\s+tarde|después|salta|sáltalo)${E}`, 'iu'),
    },
  },
  ru: {
    fillers: RU_FILLERS, brief: RU_BRIEF, thanks: 'спасибо(?:\\s+(?:большое|огромное))?|благодарю',
    // «…, пожалуйста» may close any of them.
    command: `(?:стоп|стой(?:те)?|подожди(?:те)?|погоди(?:те)?|(?:одну\\s+)?(?:секунду|секундочку|минуту|минутку|минуточку)|пауза|извини(?:те)?|прости(?:те)?|что|как|что\\s+(?:ты\\s+|вы\\s+)?сказал[аи]?|(?:можешь|можете|можно)\\s+(?:повторить|ещ[её]\\s+раз|остановиться|подождать|помедленнее|медленнее|объяснить)${E}.*|повтори(?:те)?(?:\\s+(?:ещ[её]\\s+раз|вопрос))*|ещ[её]\\s+раз|(?:по)?медленнее|помедленней|слишком\\s+быстро|не\\s+так\\s+быстро|продолжай(?:те)?|дальше|давай(?:те)?\\s+дальше|(?:я\\s+)?(?:ничего\\s+)?не\\s+(?:понял|поняла|понимаю|расслышал|расслышала|услышал|услышала|знаю)${E}.*|(?:я\\s+)?(?:запутался|запуталась|здесь|тут|готов|готова)${E}.*)(?:[,\\s]+пожалуйста)?`,
    wait: new RegExp(`${B}(?:подожди(?:те)?|погоди(?:те)?|(?:одну\\s+)?(?:секунду|секундочку|минуту|минутку|минуточку)|дай(?:те)?\\s+(?:мне\\s+)?(?:подумать|секунду|минуту|минутку|время)|сейчас\\s+подумаю|я\\s+подумаю|сейчас\\s+вернусь)${E}`, 'iu'),
    asksWhy: new RegExp(`${B}(?:почему|зачем|как|что|какой|какая|какое|какие|сколько|где|откуда)${E}`, 'iu'),
    parting: new RegExp(`${B}(?:(?:большое\\s+)?спасибо(?:\\s+(?:большое|огромное|вам|тебе))*|благодарю|до\\s+свидания|до\\s+встречи|до\\s+завтра|до\\s+скорого|пока(?:-пока)?|всего\\s+(?:доброго|хорошего)|хорошего\\s+(?:дня|вечера)|спокойной\\s+ночи|увидимся|и\\s+(?:вам|тебе)(?:\\s+тоже)?|(?:вам|тебе)\\s+тоже|взаимно|да|хорошо|ладно|окей|ок|отлично|супер|понятно|ясно|понял|поняла|вс[её]\\s+понятно|очень)${E}`, 'giu'),
    notAName: /^(?:подожди|подождите|погоди|погодите|стоп|нет|но|а|вопрос|почему|зачем|что|как|ещё|еще|и|так|ну|один|одна|извините|простите|только)$/iu,
    // ты imperatives that open the sentence. Every one is a Cyrillic word: none can be read out of an English reply.
    handsOver: new RegExp(`${lead('теперь|а\\s+теперь|итак|так|ну|хорошо|ладно|давай|и|затем|потом|дальше|на\\s+этот\\s+раз')}(?:вычисли|найди|реши|запиши|напиши|скажи(?:\\s+мне)?|попробуй|назови|объясни|заполни|выбери|сравни|упрости|разложи|раскрой|подставь|покажи|проверь|ответь|используй|определи|посчитай|сосчитай|продолжи|закончи|твоя\\s+очередь|теперь\\s+ты|теперь\\s+сам[аи]?)${E}`, 'iu'),
    notNow: new RegExp(`${B}(?:в\\s+следующий\\s+раз|позже|если|когда\\s+(?:захочешь|будет\\s+время)|не\\s+стесняйся|дома|на\\s+дом|к\\s+следующему\\s+уроку)${E}`, 'iu'),
    move: {
      go: new RegExp(`${lead(RU_FILLERS)}(?:да|ага|угу|хорошо|ладно|окей|ок|конечно|давай(?:те)?|поехали|продолжай(?:те)?|продолжаем|продолжим|ид[её]м\\s+дальше|пойд[её]м\\s+дальше|дальше|впер[её]д|готов|готова|понятно|ясно|вс[её]\\s+(?:понятно|ясно)|понял|поняла|я\\s+понял[а]?|отлично|(?:нет[,\\s]+)?(?:вопросов\\s+нет|нет\\s+вопросов|никаких\\s+вопросов|без\\s+вопросов)|нет[,\\s]+(?:давай(?:те)?|дальше|продолжай(?:те)?|продолжаем|продолжим|ид[её]м\\s+дальше|пойд[её]м\\s+дальше|вс[её]\\s+(?:понятно|ясно|хорошо)))${E}`, 'iu'),
      no: new RegExp(`${lead(RU_FILLERS)}(?:нет|не-а|неа|нету|ничего)(?:[,\\s]+(?:спасибо|вс[её]\\s+(?:понятно|ясно|хорошо)))*[\\s.!]*$`, 'iu'),
      question: new RegExp(`[?？]\\s*$|${B}(?:у\\s+меня\\s+(?:есть\\s+)?(?:один\\s+)?вопрос|есть\\s+(?:один\\s+)?вопрос|можно\\s+(?:вопрос|спросить))${E}|${lead(RU_FILLERS)}(?:да[,\\s]+)?(?:а\\s+)?(?:(?:один\\s+)?вопрос|почему|зачем|как|что\\s+такое|что\\s+значит)${E}`, 'iu'),
      decline: new RegExp(`${B}(?:подожди(?:те)?|погоди(?:те)?|секунду|секундочку|минуту|минутку|ещ[её]\\s+нет|пока\\s+нет|не\\s+сейчас|ещ[её]\\s+раз|повтори(?:те)?|объясни(?:те)?|не\\s+(?:понял|поняла|понимаю|понятно)|позже|потом|пропусти(?:м|те)?|пропустить)${E}`, 'iu'),
    },
  },
  de: {
    fillers: DE_FILLERS, brief: DE_BRIEF, thanks: 'danke(?:\\s+(?:schön|sehr|dir))?|dankeschön|vielen\\s+(?:lieben\\s+)?dank',
    // «…, bitte» may close any of them.
    command: `(?:stopp?|halt|warte(?:\\s+(?:mal|kurz|bitte))*|wartet|warten\\s+sie|(?:einen\\s+|kurzen\\s+)?(?:moment|augenblick)(?:\\s+mal)?|(?:eine\\s+)?(?:sekunde|minute)|pause|entschuldigung|entschuldige|tut\\s+mir\\s+leid|wie\\s+bitte|hä|was\\s+hast\\s+du\\s+gesagt|(?:kannst\\s+du|könntest\\s+du|können\\s+sie)${E}.*${B}(?:wiederholen|sagen|erklären|warten|anhalten|sprechen|reden|machen)|wiederhol(?:e|en)?(?:\\s+(?:das|es|die\\s+frage))?(?:\\s+(?:bitte|${DE_AGAIN}))*|${DE_AGAIN}|langsamer|nicht\\s+so\\s+schnell|zu\\s+schnell|weiter|mach\\s+weiter|ich\\s+hab(?:e)?\\s+(?:das\\s+|es\\s+|dich\\s+)?nicht\\s+(?:verstanden|gehört|mitbekommen)${E}.*|(?:das\\s+)?hab(?:e)?\\s+ich\\s+nicht\\s+(?:verstanden|gehört|mitbekommen)${E}.*|ich\\s+(?:verstehe?|kapiere?|weiß)\\s+(?:das\\s+|es\\s+)?nicht${E}.*|(?:das\\s+)?(?:verstehe?|weiß)\\s+ich\\s+nicht${E}.*|ich\\s+bin\\s+(?:verwirrt|raus|da|hier|bereit|so\\s+weit|fertig)${E}.*|ich\\s+komme?\\s+nicht\\s+mit${E}.*)(?:[,\\s]+bitte)?`,
    wait: new RegExp(`${B}(?:warte|wartet|warten\\s+sie|(?:einen|kurzen|einen\\s+kleinen)\\s+(?:moment|augenblick)|moment\\s+(?:mal|bitte|noch)|(?:eine|zwei|ein\\s+paar)\\s+(?:sekunden?|minuten?)|sekunde|lass\\s+mich\\s+(?:kurz\\s+|mal\\s+)?(?:nachdenken|überlegen|rechnen|schauen)|gib\\s+mir\\s+(?:kurz\\s+|noch\\s+)?(?:(?:eine|zwei|ein\\s+paar|einen)\\s+)?(?:sekunden?|minuten?|zeit|moment)|ich\\s+(?:überlege|denke\\s+nach|rechne)(?:\\s+(?:noch|kurz|gerade))?|bin\\s+gleich\\s+(?:zurück|wieder\\s+da))${E}`, 'iu'),
    asksWhy: new RegExp(`${B}(?:warum|wieso|weshalb|wie|was|welche[rsnm]?|wo|woher)${E}`, 'iu'),
    parting: new RegExp(`${B}(?:(?:vielen\\s+(?:lieben\\s+)?dank|danke(?:schön)?)(?:\\s+(?:schön|sehr|dir|ihnen|auch))*|tschüss?|tschü+s|tschau|ciao|bye|auf\\s+wiedersehen|wiedersehen|bis\\s+(?:bald|morgen|dann|später|zum\\s+nächsten\\s+mal|nächstes\\s+mal|nächste\\s+woche)|mach's\\s+gut|schönen\\s+(?:tag|abend)(?:\\s+noch)?|gute\\s+nacht|(?:dir|ihnen)\\s+auch|gleichfalls|ebenfalls|ebenso|ja|okay|ok|gut|alles\\s+klar|super|prima|verstanden|sehr)${E}`, 'giu'),
    notAName: /^(?:warte|wartet|stopp|stop|halt|nein|aber|doch|frage|warum|wieso|was|wie|noch|nochmal|und|also|so|nur|eine|ein|entschuldigung|moment|sekunde)$/iu,
    // du imperatives that open the sentence. None is an English word: "sag" and "such" would be. After portal-d8faa219: "Sag sie mir
    // nach", "Sag bitte nur …" and waiting for them ("Nimm dir die Zeit", "Sag Bescheid, wenn du weitermachst": as English
    // "take your time", board-timing.ts TO_THE_STUDENT) each got a check question after it.
    handsOver: new RegExp(`${lead('schaue?\\s+(?:dafür\\s+)?auf\\s+(?:die\\s+tafel|das\\s+board|die\\s+liste)\\s+und|jetzt|nun|so|also|gut|okay|ok|dann|und|als\\s+nächstes|diesmal|dieses\\s+mal|na|los|komm')}(?:berechne|rechne|finde|löse|schreibe?|sage?\\s+(?:mir|sie|es|ihn|das|den|die|bitte|nur|jetzt|einfach|noch|einmal|mal|nach)|sprich|wiederhole|lies|bilde|übersetze|konjugiere|buchstabiere|tippe?|versuch(?:e|'s)?|probier(?:e|'s)?|nenne?|erkläre?|ergänze|wähle?|vergleiche?|vereinfache|faktorisiere|multipliziere|klammere|setze?|zeige?\\s+mir|überprüfe|prüfe|antworte|benutze|verwende|bestimme|ermittle|suche|du\\s+bist\\s+dran|du\\s+bist\\s+an\\s+der\\s+reihe|jetzt\\s+bist\\s+du\\s+dran|bist\\s+du\\s+dran|jetzt\\s+du|mach\\s+(?:du\\s+)?weiter|leg\\s+los)${E}|${B}(?:nimm\\s+dir\\s+(?:ruhig\\s+|gern(?:e)?\\s+)?(?:die\\s+|deine\\s+|so\\s+viel\\s+)?zeit|lass\\s+dir\\s+(?:ruhig\\s+)?zeit|sage?\\s+(?:mir\\s+)?(?:einfach\\s+|kurz\\s+)?bescheid|ich\\s+warte)${E}`, 'iu'),
    notNow: new RegExp(`${B}(?:(?:beim\\s+)?nächste[ns]\\s+mal|später|wenn\\s+du(?!\\s+(?:so\\s+weit|bereit|fertig|wieder|weiter|zurück))|falls|sobald|zu\\s+hause|daheim|als\\s+hausaufgabe|für\\s+morgen|bis\\s+morgen)${E}`, 'iu'),
    move: {
      go: new RegExp(`${lead(DE_FILLERS)}(?:ja|jo|jep|jap|klar|na\\s+klar|okay|ok|gut|gerne?|sicher|natürlich|in\\s+ordnung|einverstanden|weiter|mach(?:en\\s+wir)?\\s+weiter|wir\\s+können\\s+weiter(?:machen)?|los|auf\\s+geht's|leg\\s+los|alles\\s+klar|verstanden|(?:das\\s+)?hab(?:e)?\\s+ich\\s+verstanden|ich\\s+hab(?:e)?\\s+(?:es\\s+|das\\s+|alles\\s+)?verstanden|passt|bereit|ich\\s+bin\\s+bereit|genau|super|perfekt|(?:nein[,\\s]+)?(?:ich\\s+hab(?:e)?\\s+)?keine\\s+fragen?(?:\\s+mehr)?|nein[,\\s]+(?:weiter|mach(?:en\\s+wir)?\\s+weiter|wir\\s+können\\s+weiter(?:machen)?|alles\\s+(?:klar|gut|verstanden)|passt))${E}`, 'iu'),
      no: new RegExp(`${lead(DE_FILLERS)}(?:nein|nee|nö|nichts)(?:[,\\s]+(?:danke|alles\\s+(?:klar|gut)|passt(?:\\s+schon)?))*[\\s.!]*$`, 'iu'),
      question: new RegExp(`[?？]\\s*$|${B}(?:ich\\s+hab(?:e)?|ich\\s+hätte|hab(?:e)?\\s+ich)\\s+(?:noch\\s+|da\\s+|mal\\s+)*eine\\s+(?:kurze\\s+|kleine\\s+)?frage${E}|${B}(?:darf|kann)\\s+ich\\s+(?:(?:dich|sie)\\s+)?(?:etwas|was|kurz|mal)(?:\\s+(?:was|etwas))?\\s+fragen${E}|${lead(DE_FILLERS)}(?:ja[,\\s]+)?(?:(?:noch\\s+)?eine\\s+frage|warum|wieso|weshalb|wie|was)${E}`, 'iu'),
      decline: new RegExp(`${B}(?:warte|wartet|moment|augenblick|sekunde|noch\\s+nicht|nicht\\s+jetzt|${DE_AGAIN}|wiederhol(?:e|en)?|erklär(?:e|en|s|'s)?|nicht\\s+verstanden|verstehe?\\s+ich\\s+nicht|ich\\s+verstehe?\\s+(?:das\\s+|es\\s+)?nicht|später|überspring(?:e|en)?|auslassen|lass\\s+(?:das\\s+)?aus)${E}`, 'iu'),
    },
  },
};

const ROWS = Object.values(LESSON_WORDS);
const BRIEF_ANSWER = ROWS.map((w) => new RegExp(`${lead(w.fillers)}(?:${w.brief})${E}`, 'iu'));
const BRIEF = ROWS.map((w) => new RegExp(`${lead(w.fillers)}(?:${w.brief}|${w.thanks})${E}`, 'iu'));
const COMMAND = ROWS.map((w) => new RegExp(`${lead(w.fillers)}(?:${w.command})${E}[\\s.,!?।…]*$`, 'iu'));

/** A brief answer in one of the rows' languages, at the start of what was said (interrupted.ts). */
export const lessonBriefAnswer = (said: string): boolean => BRIEF_ANSWER.some((re) => re.test(said));
/** The same, or thanks (room-voices.ts BRIEF). */
export const lessonBrief = (said: string): boolean => BRIEF.some((re) => re.test(said));
/** A call to stop, wait or say it again, as the whole of what was said (room-voices.ts COMMAND). */
export const lessonCommand = (said: string): boolean => COMMAND.some((re) => re.test(said));
/** Asks the tutor to wait: true or false; null when no row's wait words are in it (close-heard.ts asksToWait). A
 *  question about the lesson is not a request to wait ("रुको, यह negative क्यों है?"). */
export function lessonAsksToWait(said: string): boolean | null {
  const row = ROWS.find((w) => w.wait.test(said));
  return row ? !/[?？]/.test(said) || !row.asksWhy.test(said) : null;
}
/** What was said with every row's thanks and goodbyes taken out (close-heard.ts reopensClose, close-mic.ts). */
export const withoutLessonPartings = (said: string): string => ROWS.reduce((s, w) => s.replace(w.parting, ' '), said);
/** One word left after the thanks that is no name in one of the rows' languages. */
export const lessonNotAName = (word: string): boolean => ROWS.some((w) => w.notAName.test(word));
/** An instruction in one of the rows' languages that hands the turn over, not for later or under a condition. */
export const lessonHandsOver = (sentence: string): boolean => ROWS.some((w) => w.handsOver.test(sentence) && !w.notNow.test(sentence));

/** Chinese (both scripts): the part-change answers. The other Chinese and Japanese wording stays where it was written. */
const ZH_MOVE: MoveWords = {
  go: /^(?:(?:嗯|喔|哦|啊|老師|老师)[，,、\s]*)*(?:好的?|好啊|可以|行|對|对|是的?|嗯|OK|ok|繼續|继续|下一個|下一个|走吧|開始吧|开始吧|沒問題|没问题|懂了|明白了?|知道了|了解|(?:沒有|没有|沒|没)(?:問題|问题)|(?:沒有|没有)[，,\s]*(?:繼續|继续))/u,
  no: /^(?:(?:嗯|喔|哦|啊)[，,、\s]*)*(?:沒有|没有|沒|没|不用|沒有了|没有了)(?:[，,\s]*(?:謝謝|谢谢|老師|老师))*[\s。.!！]*$/u,
  question: /[?？]\s*$|我?(?:有|想問|想问)(?:一個|一个|個|个)?(?:問題|问题)|^(?:為什麼|为什么|什麼|什么|怎麼|怎么|請問|请问)/u,
  decline: /等一下|等等|稍等|先不要|不要|還沒|还没|再(?:說|说|講|讲|解釋|解释)一(?:次|遍)|(?:聽|听|看)不懂|不懂|跳過|跳过|慢一點|慢一点/u,
};

/**
 * 2026-11-24 (a typed Hinglish test): Hindi typed in Latin letters, as students and the tutor type it in a typed
 * Hinglish session ("haan samajh gaya, aage badhao", "nahi samajh aaya", "ek doubt hai", "Ab khud karke batao.").
 * Read ONLY in a lesson taught in Hindi or Hinglish (the callers pass the session's languages): "ha", "na", "do",
 * "to" are English words or sounds, and an English lesson must read exactly as before. The spoken recognisers
 * (brief answers over a question, the room check, asking to wait) are not given these: a spoken Hinglish session's
 * words arrive from the recogniser with the Hindi in Devanagari, which the hi row above reads.
 */
const RO_FILLERS = "arre|are|achha|accha|acha|hmm+|um+|uh+|sir|ma'?am|mam|teacher|sorry|please|ji";
const RO_NAHI = 'nah(?:i|in|ee|een|i+)';
export const ROMAN_HINDI: { move: MoveWords; handsOver: RegExp; notNow: RegExp; parting: RegExp; notAName: RegExp } = {
  move: {
    go: new RegExp(`^\\s*(?:(?:${RO_FILLERS})\\b[\\s,.!]*)*(?:ha+n?|ji(?!\\s+${RO_NAHI})|theek|thik|ok(?:ay)?|bilkul|zaroor|jaroor|chalo|chaliye|chalein|chalen|chalte\\s+h(?:ai|ain)|aage\\s+(?:badh|chal)\\w*|badhte\\s+hain|next|samajh\\s+(?:gaya|gayi|gyi|gya|aa\\s+gaya|aaya|aya)|koi\\s+(?:sawal|doubt|question)\\s+${RO_NAHI}|${RO_NAHI}[,\\s]+(?:aage|chalo|chaliye|koi\\s+(?:sawal|doubt|question)\\s+${RO_NAHI}))\\b`, 'i'),
    no: new RegExp(`^\\s*(?:(?:${RO_FILLERS})\\b[\\s,.!]*)*(?:${RO_NAHI}|na)(?:[,\\s]+(?:hai|thanks|thank\\s+you|sir|ma'?am|mam|dhanyavaa?d|shukriya))*[\\s.!]*$`, 'i'),
    question: new RegExp(`[?？]\\s*$|\\b(?:(?:ek|mera|meri|koi)\\s+)?(?:sawal|doubt|question)\\s+(?:hai|h|tha|thi|puch\\w*|pooch\\w*)\\b|^\\s*(?:(?:${RO_FILLERS})\\b[\\s,.!]*)*(?:kyu+n?|kyon|kaise|kya|kaun|kab|kaha+n?)\\b`, 'i'),
    decline: new RegExp(`\\b(?:ruko|rukiye|ruk\\s+jao|ek\\s+(?:minute|min|second|sec)|abhi\\s+${RO_NAHI}|(?:phir|fir)\\s+se|dobara|dubara|ek\\s+baar\\s+(?:phir|fir|aur)|samajh\\s+(?:mein\\s+|me\\s+)?${RO_NAHI}|${RO_NAHI}\\s+(?:samajh\\w*|samjh\\w*)|chhod\\w*|chod\\s+do|skip|baad\\s+(?:mein|me)|wait)\\b`, 'i'),
  },
  // The verb comes last: an instruction to the student ends on the tum (or aap) imperative; "batao, …" may open one.
  handsOver: /^\s*(?:(?:ab|to|toh|achha|accha|chalo)[,\s]+)*(?:tum\s+)?(?:batao|bataiye|socho|bolo)[,\s]|\b(?:batao|bataiye|karo|kijiye|karke\s+(?:dekho|dikhao|batao)|nikalo|nikaliye|likho|likhiye|socho|sochiye|dhundho|chuno|padho|bolo|kaho|samjhao|dikhao|bharo|lagao)(?:\s+(?:na|to|zara))?\s*[.!]*["'”’)\]]*\s*$|\b(?:tumhari|tumhaari|aapki)\s+(?:baari|bari|turn)(?:\s+hai)?\s*[.!]*\s*$/i,
  notNow: /\b(?:agli\s+baar|baad\s+(?:mein|me)|agar|jab\s+bhi|kabhi\s+bhi|ghar\s+(?:par|pe|jaakar|jakar)|homework)\b/i,
  parting: /\b(?:(?:bahut\s+)?(?:dhanyavaa?d|dhanyawaa?d|shukriya)|alvida|namaste|tata|phir\s+mil(?:enge|te\s+hain)|fir\s+mil(?:enge|te\s+hain)|kal\s+milte\s+hain|milte\s+hain|theek\s+hai|thik\s+hai|haan|han|ji|achha|accha|samajh\s+(?:gaya|gayi)|aapko\s+bhi|aap\s+bhi|bahut|teacher|sir|ma'?am|mam|madam)\b/gi,
  notAName: /^(?:ruko|rukiye|nahi|nahin|lekin|par|magar|sawal|doubt|kyun|kyon|kya|kaise|kab|phir|fir|dobara|aur|ek|waise)$/i,
};
const isHindiLesson = (base: string | null | undefined) => base === 'hi';
/** An instruction typed in romanised Hindi that hands the turn over; only for a lesson taught in Hindi or Hinglish. */
export const romanHindiHandsOver = (sentence: string, base: string | null | undefined): boolean => isHindiLesson(base) && ROMAN_HINDI.handsOver.test(sentence) && !ROMAN_HINDI.notNow.test(sentence);
/** What was said with romanised Hindi thanks and goodbyes taken out; unchanged outside a Hindi or Hinglish lesson. */
export const withoutRomanHindiPartings = (said: string, base: string | null | undefined): string => (isHindiLesson(base) ? said.replace(ROMAN_HINDI.parting, ' ') : said);
export const romanHindiNotAName = (word: string, base: string | null | undefined): boolean => isHindiLesson(base) && ROMAN_HINDI.notAName.test(word);

const either = (a: Pick<RegExp, 'test'>, b: Pick<RegExp, 'test'>): Pick<RegExp, 'test'> => ({ test: (x: string) => a.test(x) || b.test(x) });
/** A Hindi or Hinglish lesson is answered in Devanagari (spoken) or in Latin letters (typed). */
const HI_MOVE: MoveWords = { go: either(LESSON_WORDS.hi.move.go, ROMAN_HINDI.move.go), no: either(LESSON_WORDS.hi.move.no, ROMAN_HINDI.move.no), question: either(LESSON_WORDS.hi.move.question, ROMAN_HINDI.move.question), decline: either(LESSON_WORDS.hi.move.decline, ROMAN_HINDI.move.decline) };

const MOVE_BY_BASE: Readonly<Record<string, MoveWords>> = { zh: ZH_MOVE, hi: HI_MOVE, fr: LESSON_WORDS.fr.move, es: LESSON_WORDS.es.move, ru: LESSON_WORDS.ru.move, de: LESSON_WORDS.de.move };
/** The part-change answers of a lesson taught in `base` (voice/lesson-language.ts); null for English and Japanese,
 *  which part-flow.ts reads itself. */
export const lessonMoveWords = (base: string | null | undefined): MoveWords | null => MOVE_BY_BASE[base ?? ''] ?? null;
