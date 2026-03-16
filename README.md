# FFmpeg Silence Remover

Removes dead air and silent pauses from video recordings while preserving all speech. Re-encodes with precise frame-accurate cuts — no duplicate frames, no clipped words.

## Proven Settings

These settings were tested across multiple recording sessions and confirmed to work perfectly:

| Setting | Value | Why |
|---------|-------|-----|
| Threshold | `-28dB` | Catches real silence without mistaking quiet speech |
| Min Silence | `2.5s` | Preserves natural sentence pauses, only cuts dead air |
| Buffer | `0.5s` | Half-second padding so no words get clipped |
| CRF | `20` | High quality video output |
| Preset | `fast` | Good speed/quality balance |
| Audio | `192k AAC` | Clean audio |

## Usage

```bash
# Process a single video
node remove-silence.js video.mp4

# Process all videos in a folder
node remove-silence.js /path/to/folder/

# Process folder and combine into one file
node remove-silence.js /path/to/folder/ --combine

# Combine only (no individual files)
node remove-silence.js /path/to/folder/ --combine --no-individual

# Custom output directory
node remove-silence.js /path/to/folder/ --output /path/to/output/
```

## Options

| Flag | Default | Description |
|------|---------|-------------|
| `--threshold <dB>` | `-28dB` | Silence detection threshold |
| `--min-silence <sec>` | `2.5` | Minimum silence duration to cut |
| `--buffer <sec>` | `0.5` | Padding around speech |
| `--crf <num>` | `20` | Video quality (0-51, lower=better) |
| `--preset <name>` | `fast` | Encoding speed |
| `--combine` | off | Merge all videos into one output |
| `--no-individual` | off | Skip individual trimmed files |
| `--output <path>` | same dir | Output directory |
| `--ffmpeg <path>` | auto | Path to ffmpeg |
| `--ffprobe <path>` | auto | Path to ffprobe |

## Requirements

- Node.js
- FFmpeg with libx264 and AAC support

## How It Works

1. Runs `ffmpeg silencedetect` to find all silent gaps > 2.5 seconds
2. Computes speech segments (inverse of silence) with 0.5s buffer padding
3. Re-encodes each segment with precise cuts (no keyframe alignment issues)
4. Concatenates all segments into the final output
