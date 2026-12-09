'use client';

import { useEffect } from 'react';
import { TEACHER_ID_KEY } from '@/lib/plagiarism/save-history';

const TEACHER_EMAIL_KEY = 'plagiarism_teacher_email';

/**
 * The tools keep "who am I" in this browser (it is how saved results and the
 * Classroom tab find their owner). In the workspace it always comes from the
 * signed-in member, so a shared computer never shows the previous person's.
 * The server ignores this id for a school session and uses the session's.
 */
export function MemberBrowserId({ teacherId, email }: { teacherId: string | null; email: string }) {
  useEffect(() => {
    try {
      if (teacherId) {
        localStorage.setItem(TEACHER_ID_KEY, teacherId);
        localStorage.setItem(TEACHER_EMAIL_KEY, email);
      } else {
        localStorage.removeItem(TEACHER_ID_KEY);
        localStorage.removeItem(TEACHER_EMAIL_KEY);
      }
    } catch {
      /* storage blocked */
    }
  }, [teacherId, email]);
  return null;
}
