/**
 * Pure helpers for the plagiarism checker: reading the model's JSON report,
 * and saying so when the web search did not run. No server imports, so the
 * report screens and the PDF export use the same wording.
 */

/**
 * Room for the whole JSON report. At 3000 the report for an essay with many
 * flagged passages was cut off mid-JSON (seen 2026-11 → 12: outputs reached
 * 3000 tokens and the user got "Analysis failed"). Only tokens written are billed.
 */
export const REPORT_MAX_TOKENS = 8000;
/** A resubmission comparison holds two reports. */
export const COMPARE_MAX_TOKENS = 12000;

export const WEB_SEARCH_UNAVAILABLE_NOTICE =
  'Web search was not available for this check, so the text was not compared with online sources. The plagiarism score is an estimate only.';

/** Results saved before this field existed carry no flag: nothing is claimed about them. */
export function webSearchMissing(result: { plagiarism: { webSearchRan?: boolean } }): boolean {
  return result.plagiarism.webSearchRan === false;
}

/** Parse the model's JSON report. Throws (for the server log) when it was cut off or is not JSON. */
export function parseReport(responseText: string, stopReason: string | null | undefined) {
  if (stopReason === 'max_tokens') {
    throw new Error('Report was cut off at the output limit.');
  }
  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Analysis response could not be parsed.');
  return JSON.parse(jsonMatch[0]);
}
