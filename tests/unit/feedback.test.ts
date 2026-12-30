import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FORM_KINDS, feedbackFormUrl, feedbackReport, type FeedbackForm, type FeedbackInput } from '../../src/io/feedback';
import { APP_VERSION } from '../../src/version';

const input: FeedbackInput = { kind: 'bug', title: '  Diagram & tombol?  ', details: 'Contoh fiktif: cabang A / B.', steps: '1. Buka menu\n2. Pilih cabang', language: 'id' };
const form: FeedbackForm = { url: 'https://docs.google.com/forms/d/e/abc/viewform', kind: 'entry.1', title: 'entry.2', details: 'entry.3', steps: 'entry.4', technical: 'entry.5' };

describe('feedback through the Google Form', () => {
  it('fills every question without interpreting user text as part of the address', () => {
    const { url, pasteDetails } = feedbackFormUrl(form, input);
    const u = new URL(url);
    expect(pasteDetails).toBe(false);
    expect(u.origin + u.pathname).toBe(form.url);
    expect(Object.fromEntries(u.searchParams)).toEqual({
      usp: 'pp_url', 'entry.1': 'Bug atau kesalahan', 'entry.2': 'Diagram & tombol?', 'entry.3': input.details, 'entry.4': input.steps,
      'entry.5': `SambungDulur v${APP_VERSION}\nUI: id`,
    });
  });
  it('keeps long texts complete for pasting instead of putting them in the address', () => {
    const long = { ...input, details: '☀'.repeat(6000) };
    const { url, pasteDetails } = feedbackFormUrl(form, long);
    expect(pasteDetails).toBe(true);
    expect(url.length).toBeLessThan(7500);
    expect(new URL(url).searchParams.has('entry.3')).toBe(false);
    expect(new URL(url).searchParams.get('entry.2')).toBe('Diagram & tombol?');
    expect(feedbackReport(long)).toContain(long.details);
  });
  it('adds environment information only when explicitly supplied', () => {
    expect(feedbackReport({ ...input, environment: 'Example browser · viewport 390x844' })).toContain('viewport 390x844');
    expect(feedbackReport(input)).not.toMatch(/viewport|undefined/i);
  });
  it('the form script offers exactly the choices the app fills in', () => {
    const script = readFileSync('scripts/feedback-form.gs', 'utf8');
    for (const choice of Object.values(FORM_KINDS)) expect(script).toContain(`'${choice}'`);
  });
});
