/**
 * The shapes of an activity session (activity.ts), with no imports: the page's record (activity-store.ts) is read by
 * the session's chrome, which must not pull the lesson-language tables in with it.
 */
/** What the host says the activity is. */
export interface V2Activity {
  id?: string;
  title?: string;
  chapter?: string;
  /** What the student is asked, as written on their screen. */
  problem: string;
  /** What the student can do on the screen to work it out. */
  howTo?: string;
  /** The expected answer: for the tutor only. */
  answer?: string;
}

export interface V2ActivityCheck { correct: boolean; given?: string; attempt?: number }

/** What the page sends with a turn: the screen as last reported, what the student did since the last turn, and the
 *  event (if any) that made a turn with no words of the student's. */
export interface V2ActivityReport {
  board?: string;
  actions?: string[];
  event?: 'opened' | 'answer';
  check?: V2ActivityCheck;
}

export const ACTIVITY_LIMITS = { id: 120, title: 160, chapter: 160, problem: 1200, howTo: 800, answer: 200, board: 1500, action: 200, actions: 12, given: 200 } as const;
