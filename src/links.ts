import type { FeedbackForm } from './io/feedback';

/** Public project links (the repository hosts the illustrated guide and the demo video). */
export const REPO_URL = 'https://github.com/abdurrm/sambungdulur';
export const GUIDE_URL = `${REPO_URL}/blob/main/docs/PANDUAN.md`;
/** Feedback form, created with scripts/feedback-form.gs (which prints these values). */
export const FEEDBACK_FORM: FeedbackForm = {
  url: 'https://docs.google.com/forms/d/e/1FAIpQLSeUgd1W0OA7oiNahnCdTs0nEoHr_b7tvoUKeKkMIIHq7Jn0Mw/viewform',
  kind: 'entry.1498902452',
  title: 'entry.639861749',
  details: 'entry.1990928615',
  steps: 'entry.580212111',
  technical: 'entry.847758762',
};
/** Identifies this app to Google (public by design: it is not a secret). See docs/adr/0006. */
export const GOOGLE_CLIENT_ID = '891093716312-62k7ap3t1668tehl3rn6rq9ol0cb0ins.apps.googleusercontent.com';
/** For Google's file window. Also public: the key only works for that window, and only on this app's address. See docs/adr/0007. */
export const GOOGLE_APP_ID = '891093716312';
export const GOOGLE_PICKER_KEY = 'AIzaSyDNIPYwBwPFYV0tvEsFqhZs5Dt7oDe0Alo';
/** Static pages next to the app (public/). */
export const PRIVACY_URL = 'privasi.html';
export const ABOUT_URL = 'tentang.html';
