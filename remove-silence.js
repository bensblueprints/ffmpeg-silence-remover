#!/usr/bin/env node

/**
 * FFmpeg Silence Remover
 *
 * Removes dead air / silent pauses from video recordings while preserving
 * all speech. Outputs individual trimmed files and/or one combined file.
 *
 * Usage:
 *   node remove-silence.js <input-dir-or-file> [options]
 *
 * Options:
 *   --threshold <dB>     Silence detection threshold (default: -28dB)
 *   --min-silence <sec>  Minimum silence duration to cut (default: 2.5)
 *   --buffer <sec>       Padding around speech to prevent clipping (default: 0.5)
 *   --crf <num>          Video quality 0-51, lower=better (default: 20)
 *   --preset <name>      Encoding speed: ultrafast,fast,medium (default: fast)
 *   --combine            Combine all videos into one output file
 *   --no-individual      Skip creating individual trimmed files
 *   --output <path>      Output directory (default: same as input)
 *   --ffmpeg <path>      Path to ffmpeg binary
 *   --ffprobe <path>     Path to ffprobe binary
 *
 * Recommended settings (tested & proven):
 *   Threshold: -28dB   — catches real silence without mistaking quiet speech
 *   Min silence: 2.5s  — preserves natural sentence pauses, cuts dead air
 *   Buffer: 0.5s       — half-second padding so no words get clipped
 */

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

// ============================================================
// DEFAULT SETTINGS — proven on real recordings, do not change
// unless you have a specific reason
// ============================================================
const DEFAULTS = {
  threshold: '-28dB',    // silence detection threshold
  minSilence: 2.5,       // minimum silence duration (seconds) to cut
  buffer: 0.5,           // padding on each side of speech (seconds)
  crf: 20,               // video quality (0-51, lower = better)
  preset: 'fast',        // encoding preset
  audioBitrate: '192k',  // audio bitrate
};

// ============================================================
// Parse CLI arguments
// ============================================================
function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { ...DEFAULTS, combine: false, individual: true, input: null, output: null, ffmpeg: null, ffprobe: null };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--threshold':   opts.threshold = args[++i]; break;
      case '--min-silence': opts.minSilence = parseFloat(args[++i]); break;
      case '--buffer':      opts.buffer = parseFloat(args[++i]); break;
      case '--crf':         opts.crf = parseInt(args[++i]); break;
      case '--preset':      opts.preset = args[++i]; break;
      case '--combine':     opts.combine = true; break;
      case '--no-individual': opts.individual = false; break;
      case '--output':      opts.output = args[++i]; break;
      case '--ffmpeg':      opts.ffmpeg = args[++i]; break;
      case '--ffprobe':     opts.ffprobe = args[++i]; break;
      default:
        if (!args[i].startsWith('--')) opts.input = args[i];
    }
  }

  if (!opts.input) {
    console.error('Usage: node remove-silence.js <input-dir-or-file> [options]');
    console.error('Run with --help for all options');
    process.exit(1);
  }

  // Auto-detect ffmpeg/ffprobe
  if (!opts.ffmpeg) {
    const winPath = 'C:\\Users\\admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-8.0.1-full_build\\bin\\ffmpeg.exe';
    opts.ffmpeg = fs.existsSync(winPath) ? winPath : 'ffmpeg';
  }
  if (!opts.ffprobe) {
    const winPath = 'C:\\Users\\admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-8.0.1-full_build\\bin\\ffprobe.exe';
    opts.ffprobe = fs.existsSync(winPath) ? winPath : 'ffprobe';
  }

  return opts;
}

// ============================================================
// Core functions
// ============================================================
function getDuration(ffprobe, filePath) {
  const out = execFileSync(ffprobe, [
    '-v', 'quiet', '-print_format', 'json', '-show_format', filePath
  ], { encoding: 'utf-8' });
  return parseFloat(JSON.parse(out).format.duration);
}

function detectSilence(ffmpeg, filePath, threshold, minSilence) {
  const result = spawnSync(ffmpeg, [
    '-i', filePath,
    '-af', `silencedetect=noise=${threshold}:d=${minSilence}`,
    '-f', 'null', '-'
  ], { encoding: 'utf-8', timeout: 600000 });

  const stderr = result.stderr || '';
  const silences = [];
  let currentStart = null;

  for (const line of stderr.split('\n')) {
    const startMatch = line.match(/silence_start:\s*([\d.]+)/);
    const endMatch = line.match(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);

    if (startMatch) currentStart = parseFloat(startMatch[1]);
    if (endMatch && currentStart !== null) {
      silences.push({
        start: currentStart,
        end: parseFloat(endMatch[1]),
        duration: parseFloat(endMatch[2])
      });
      currentStart = null;
    }
  }

  return { silences, trailingSilenceStart: currentStart };
}

function getSpeechSegments(silences, totalDuration, buffer) {
  const segments = [];
  let pos = 0;

  for (const s of silences) {
    const segEnd = Math.min(totalDuration, s.start + buffer);
    if (segEnd - pos > 0.1) {
      segments.push({ start: pos, end: segEnd });
    }
    pos = Math.max(0, s.end - buffer);
  }

  if (pos < totalDuration - 0.1) {
    segments.push({ start: pos, end: totalDuration });
  }

  return segments;
}

function extractSegments(ffmpeg, filePath, segments, tempDir, startIndex, opts) {
  const paths = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segPath = path.join(tempDir, `seg_${String(startIndex + i).padStart(5, '0')}.mp4`);

    spawnSync(ffmpeg, [
      '-y',
      '-ss', String(seg.start),
      '-i', filePath,
      '-t', String(seg.end - seg.start),
      '-c:v', 'libx264',
      '-preset', opts.preset,
      '-crf', String(opts.crf),
      '-c:a', 'aac',
      '-b:a', opts.audioBitrate,
      '-avoid_negative_ts', 'make_zero',
      '-movflags', '+faststart',
      segPath
    ], { stdio: 'pipe', timeout: 300000 });

    paths.push(segPath);

    if ((i + 1) % 5 === 0 || i === segments.length - 1) {
      process.stdout.write(`  ${i + 1}/${segments.length} segments\r`);
    }
  }
  console.log('');

  return paths;
}

function concatenateSegments(ffmpeg, segPaths, outputPath) {
  const tempDir = path.dirname(segPaths[0]);
  const concatPath = path.join(tempDir, 'concat_' + Date.now() + '.txt');
  fs.writeFileSync(concatPath, segPaths.map(p => `file '${p.replace(/\\/g, '/')}'`).join('\n'));

  const result = spawnSync(ffmpeg, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', concatPath,
    '-c', 'copy',
    '-movflags', '+faststart',
    outputPath
  ], { stdio: 'pipe', timeout: 600000, encoding: 'utf-8' });

  try { fs.unlinkSync(concatPath); } catch(e) {}

  return result.status === 0;
}

// ============================================================
// Main
// ============================================================
function main() {
  const opts = parseArgs();
  const inputStat = fs.statSync(opts.input);

  let files;
  if (inputStat.isDirectory()) {
    files = fs.readdirSync(opts.input)
      .filter(f => /\.(mp4|mov|mkv|avi|webm)$/i.test(f) && !f.includes('(trimmed)') && !f.includes('Full Session'))
      .sort()
      .map(f => path.join(opts.input, f));
  } else {
    files = [opts.input];
  }

  const outputDir = opts.output || (inputStat.isDirectory() ? opts.input : path.dirname(opts.input));
  console.log(`\nSilence Remover — ${files.length} video(s)`);
  console.log(`Settings: threshold=${opts.threshold}, min-silence=${opts.minSilence}s, buffer=${opts.buffer}s, crf=${opts.crf}\n`);

  const tempDir = path.join(os.tmpdir(), 'silence_rem_' + Date.now());
  fs.mkdirSync(tempDir, { recursive: true });

  let globalSegIndex = 0;
  const allSegPaths = [];
  const results = [];

  for (const filePath of files) {
    const basename = path.basename(filePath, path.extname(filePath));
    console.log(`========================================`);
    console.log(`${basename}`);
    console.log(`========================================`);

    const totalDuration = getDuration(opts.ffprobe, filePath);
    console.log(`Duration: ${(totalDuration / 60).toFixed(1)} min`);

    console.log('Detecting silence...');
    const { silences, trailingSilenceStart } = detectSilence(opts.ffmpeg, filePath, opts.threshold, opts.minSilence);

    // Handle trailing silence
    if (trailingSilenceStart !== null) {
      silences.push({ start: trailingSilenceStart, end: totalDuration, duration: totalDuration - trailingSilenceStart });
    }

    const totalSilence = silences.reduce((sum, s) => sum + s.duration, 0);
    console.log(`Found ${silences.length} silent gaps >${opts.minSilence}s (${(totalSilence / 60).toFixed(1)} min)`);

    if (silences.length === 0) {
      console.log('No silence to remove, skipping.\n');
      continue;
    }

    const segments = getSpeechSegments(silences, totalDuration, opts.buffer);
    const keptDuration = segments.reduce((sum, s) => sum + (s.end - s.start), 0);
    console.log(`${segments.length} segments -> ~${(keptDuration / 60).toFixed(1)} min`);

    console.log('Extracting...');
    const segPaths = extractSegments(opts.ffmpeg, filePath, segments, tempDir, globalSegIndex, opts);
    globalSegIndex += segPaths.length;

    // Individual trimmed file
    if (opts.individual) {
      const outPath = path.join(outputDir, basename + ' (trimmed).mp4');
      concatenateSegments(opts.ffmpeg, segPaths, outPath);
      const outDur = getDuration(opts.ffprobe, outPath);
      const outSize = (fs.statSync(outPath).size / 1024 / 1024).toFixed(0);
      console.log(`Saved: ${path.basename(outPath)} (${(outDur / 60).toFixed(1)} min, ${outSize} MB)`);
    }

    if (opts.combine) {
      allSegPaths.push(...segPaths);
    } else {
      // Clean up segments if not combining
      segPaths.forEach(p => { try { fs.unlinkSync(p); } catch(e) {} });
    }

    results.push({ file: basename, inputDuration: totalDuration, outputDuration: keptDuration, silenceRemoved: totalSilence });
    console.log('');
  }

  // Combined output
  if (opts.combine && allSegPaths.length > 0) {
    const combinedPath = path.join(outputDir, 'Full Session (trimmed).mp4');
    console.log(`Combining ${allSegPaths.length} segments into one file...`);
    concatenateSegments(opts.ffmpeg, allSegPaths, combinedPath);
    const finalDur = getDuration(opts.ffprobe, combinedPath);
    const finalSize = (fs.statSync(combinedPath).size / 1024 / 1024).toFixed(0);
    console.log(`Saved: Full Session (trimmed).mp4 (${(finalDur / 60).toFixed(1)} min, ${finalSize} MB)\n`);

    // Clean up segments
    allSegPaths.forEach(p => { try { fs.unlinkSync(p); } catch(e) {} });
  }

  // Summary
  console.log('========================================');
  console.log('SUMMARY');
  console.log('========================================');
  for (const r of results) {
    console.log(`${r.file}: ${(r.inputDuration / 60).toFixed(1)} min -> ${(r.outputDuration / 60).toFixed(1)} min (cut ${(r.silenceRemoved / 60).toFixed(1)} min)`);
  }
  const totalIn = results.reduce((s, r) => s + r.inputDuration, 0);
  const totalOut = results.reduce((s, r) => s + r.outputDuration, 0);
  if (results.length > 1) {
    console.log(`Total: ${(totalIn / 60).toFixed(1)} min -> ${(totalOut / 60).toFixed(1)} min (${((1 - totalOut / totalIn) * 100).toFixed(0)}% shorter)`);
  }

  // Cleanup temp dir
  try { fs.rmSync(tempDir, { recursive: true }); } catch(e) {}
}

main();
