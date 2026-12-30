// Muxes the screen recording with continuous ElevenLabs narration, writes SRT subtitles
// using Scribe word timings, and creates the poster image.
//
//   node scripts/video/mux.mjs        (record.mjs runs this automatically at the end)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const TMP = path.join(root, 'temp/video');
const REC = path.join(TMP, 'rec');
const OUT = path.join(root, 'docs/video');
fs.mkdirSync(OUT, { recursive: true });

const probe = (file) =>
  Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
const timeline = JSON.parse(fs.readFileSync(path.join(TMP, 'timeline.json'), 'utf8'));
const narration = path.join(TMP, 'elevenlabs-narration-padded.mp3');
const audioTiming = JSON.parse(fs.readFileSync(path.join(TMP, 'audio-timing.json'), 'utf8'));
const audioOffset = timeline[0].start - audioTiming.scenes[0].start;

// Edge opens a transient tab for file downloads, which Playwright records as a second, short
// video. The main page is the longest recording.
const webm = fs
  .readdirSync(REC)
  .filter((f) => f.endsWith('.webm'))
  .map((f) => path.join(REC, f))
  .map((f) => ({ f, d: probe(f) }))
  .sort((a, b) => b.d - a.d)[0];
if (!webm) throw new Error('no recording found in ' + REC);
const videoDur = webm.d;
console.log(`using ${path.basename(webm.f)} (${videoDur.toFixed(1)}s)`);

const srtTime = (sec) => {
  const ms = Math.round(sec * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

const cues = timeline.flatMap((t) => t.sentences.map((sentence) => ({
  start: audioOffset + sentence.start,
  end: audioOffset + sentence.end,
  text: sentence.text,
})));
const srt = cues.map((cue, i) => {
  const nextStart = cues[i + 1]?.start ?? Infinity;
  const end = Math.min(cue.end + 0.15, nextStart - 0.05);
  return `${i + 1}\n${srtTime(cue.start)} --> ${srtTime(Math.max(cue.start + 0.4, end))}\n${cue.text}\n`;
}).join('\n');
const srtPath = path.join(OUT, 'sambungdulur-demo.id.srt');
fs.writeFileSync(srtPath, srt);

const inputs = ['-i', webm.f, '-i', narration];
const ms = Math.max(0, Math.round(audioOffset * 1000));
const filter = `[1:a]aresample=44100,adelay=${ms}|${ms},loudnorm=I=-16:TP=-1.5:LRA=11,apad[aout]`;
const mp4 = path.join(TMP, 'sambungdulur-demo.mp4');
execFileSync(
  'ffmpeg',
  [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...inputs,
    '-i', srtPath,
    '-filter_complex', filter,
    '-map', '0:v', '-map', '[aout]', '-map', '2:s',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-pix_fmt', 'yuv420p', '-r', '25',
    '-c:a', 'aac', '-b:a', '160k', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=ind',
    '-metadata:s:a:0', 'language=ind',
    '-t', String(videoDur),
    '-movflags', '+faststart',
    mp4,
  ],
  { stdio: 'inherit' },
);
console.log('wrote', mp4, (fs.statSync(mp4).size / 1e6).toFixed(1) + ' MB');

// Poster: a frame from the import scene (full tree on screen), downscaled for the README.
const poster = timeline.find((t) => t.id === '05-impor') ?? timeline[0];
const at = poster.start + poster.dur - 2.5;
execFileSync(
  'ffmpeg',
  ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(at), '-i', mp4, '-frames:v', '1', '-vf', 'scale=1280:-1', '-q:v', '3', path.join(TMP, 'poster.jpg')],
  { stdio: 'inherit' },
);
console.log('wrote poster.jpg');
