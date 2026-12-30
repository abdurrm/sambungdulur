// Prepare a downloaded ElevenLabs MP3 and Scribe word timings for the recorder.
// Inputs: temp/video/elevenlabs-narration.mp3 and elevenlabs-transcript.json
// Output: temp/video/audio-timing.json
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const TMP = path.join(root, 'temp/video');
const scenes = JSON.parse(fs.readFileSync(path.join(root, 'scripts/video/scenes.json'), 'utf8')).scenes;
const transcript = JSON.parse(fs.readFileSync(path.join(TMP, 'elevenlabs-transcript.json'), 'utf8'));
const words = transcript.words.filter((w) => w.type === 'word');
const sentenceWords = [];
let current = [];
for (const word of words) {
  current.push(word);
  if (/[.!?]["'’”)]*$/.test(word.text)) {
    sentenceWords.push(current);
    current = [];
  }
}
if (current.length) sentenceWords.push(current);

const splitSentences = (s) => s.split(/(?<=[.?!])\s+/).filter(Boolean);
const expected = scenes.flatMap((scene) => splitSentences(scene.speak));
if (expected.length !== sentenceWords.length) {
  throw new Error(`Sentence count mismatch: scenes=${expected.length}, transcript=${sentenceWords.length}`);
}

let sentenceCursor = 0;
const sceneTiming = scenes.map((scene) => {
  const texts = splitSentences(scene.text);
  const spoken = splitSentences(scene.speak);
  if (texts.length !== spoken.length) throw new Error(`Subtitle sentence mismatch in ${scene.id}`);
  const sentences = texts.map((text) => {
    const group = sentenceWords[sentenceCursor++];
    return { start: group[0].start, end: group.at(-1).end, text };
  });
  return { id: scene.id, start: sentences[0].start, end: sentences.at(-1).end, sentences };
});

// Keep a little extra breathing room where the screen needs time for a complex action.
// Each pause is inserted immediately before the named scene; later cue times shift with it.
const pauses = [
  { before: '03-ubah-tambah', seconds: 2 },
  { before: '04-foto', seconds: 5 },
  { before: '05-impor', seconds: 3 },
  { before: '08-simpan-ekspor', seconds: 7 },
  { before: '08b-drive-gabung', seconds: 2 },
  { before: '08c-bersama', seconds: 4 },
  { before: '09-bahasa-ponsel', seconds: 7 },
  { before: '10-penutup', seconds: 2 },
].map((pause) => {
  const scene = sceneTiming.find((s) => s.id === pause.before);
  if (!scene) throw new Error(`Unknown pause scene: ${pause.before}`);
  return { at: scene.start, seconds: pause.seconds };
});

for (const scene of sceneTiming) {
  const shift = pauses.filter((p) => p.at <= scene.start).reduce((sum, p) => sum + p.seconds, 0);
  scene.start += shift;
  scene.end += shift;
  for (const sentence of scene.sentences) {
    sentence.start += shift;
    sentence.end += shift;
  }
}

const duration = transcript.spoken_duration_secs ?? words.at(-1)?.end ?? 0;
// The word timings must describe this exact MP3. A copy with pauses already added is longer,
// and would put pauses inside sentences and cut off the ending.
const audioDuration = Number(execFileSync('ffprobe', [
  '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(TMP, 'elevenlabs-narration.mp3'),
]).toString().trim());
if (Math.abs(audioDuration - duration) > 0.5) {
  throw new Error(`The narration is ${audioDuration.toFixed(2)}s but its transcript describes ${duration.toFixed(2)}s. Transcribe this MP3 again.`);
}
const filters = [];
const segments = [];
let cursor = 0;
for (let i = 0; i < pauses.length; i++) {
  const pause = pauses[i];
  filters.push(`[0:a]atrim=start=${cursor}:end=${pause.at},asetpts=PTS-STARTPTS[a${i}]`);
  segments.push(`[a${i}]`);
  filters.push(`anullsrc=r=44100:cl=mono,atrim=duration=${pause.seconds},asetpts=PTS-STARTPTS[z${i}]`);
  segments.push(`[z${i}]`);
  cursor = pause.at;
}
filters.push(`[0:a]atrim=start=${cursor}:end=${duration},asetpts=PTS-STARTPTS[a${pauses.length}]`);
segments.push(`[a${pauses.length}]`);
filters.push(`${segments.join('')}concat=n=${segments.length}:v=0:a=1[out]`);
execFileSync('ffmpeg', [
  '-y', '-hide_banner', '-loglevel', 'error',
  '-i', path.join(TMP, 'elevenlabs-narration.mp3'),
  '-filter_complex', filters.join(';'), '-map', '[out]', '-codec:a', 'libmp3lame', '-q:a', '3',
  path.join(TMP, 'elevenlabs-narration-padded.mp3'),
], { stdio: 'inherit' });

const output = {
  duration: duration + pauses.reduce((sum, p) => sum + p.seconds, 0),
  pauses,
  scenes: sceneTiming,
};
fs.writeFileSync(path.join(TMP, 'audio-timing.json'), JSON.stringify(output, null, 2));
console.log(`Prepared ${sceneTiming.length} scenes, ${sentenceCursor} sentence cues, ${output.duration.toFixed(2)}s audio with ${pauses.length} pauses.`);
