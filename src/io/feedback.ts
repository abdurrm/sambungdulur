import { APP_VERSION } from '../version';

export type FeedbackKind = 'bug' | 'idea' | 'question';
export interface FeedbackInput {
  kind: FeedbackKind;
  title: string;
  details: string;
  steps: string;
  language: string;
  environment?: string;
}
/** The Google Form that receives feedback: its public address and the id of each question. */
export interface FeedbackForm {
  url: string;
  kind: string;
  title: string;
  details: string;
  steps: string;
  technical: string;
}

/** Option texts of the form's first question; a prefilled choice must match them exactly. */
export const FORM_KINDS: Record<FeedbackKind, string> = { bug: 'Bug atau kesalahan', idea: 'Usulan fitur', question: 'Pertanyaan' };
/** Longer addresses risk being cut or refused by browsers and servers. */
const MAX_URL = 7500;

/** Only explicit feedback inputs are used. Family documents/state are never read here. */
const technical = (input: FeedbackInput) =>
  [`SambungDulur v${APP_VERSION}`, `UI: ${input.language}`, ...(input.environment ? [input.environment] : [])].join('\n');

/** Everything as plain text, for copying. */
export function feedbackReport(input: FeedbackInput): string {
  const steps = input.steps.trim();
  return [`${FORM_KINDS[input.kind]}: ${input.title.trim()}`, input.details.trim(), ...(steps ? [steps] : []), technical(input)].join('\n\n');
}

/** The form with the answers filled in; the user reviews and sends it there. Long texts are left out, to be pasted. */
export function feedbackFormUrl(form: FeedbackForm, input: FeedbackInput): { url: string; pasteDetails: boolean } {
  const build = (withText: boolean) => {
    const url = new URL(form.url);
    url.searchParams.set('usp', 'pp_url');
    url.searchParams.set(form.kind, FORM_KINDS[input.kind]);
    url.searchParams.set(form.title, input.title.trim());
    if (withText) {
      url.searchParams.set(form.details, input.details.trim());
      if (input.steps.trim()) url.searchParams.set(form.steps, input.steps.trim());
    }
    url.searchParams.set(form.technical, technical(input));
    return url.href;
  };
  const full = build(true);
  return full.length <= MAX_URL ? { url: full, pasteDetails: false } : { url: build(false), pasteDetails: true };
}
