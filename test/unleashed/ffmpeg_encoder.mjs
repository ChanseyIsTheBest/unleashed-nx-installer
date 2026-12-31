// ffmpeg in the place of the browser's H.265 encoder (lib/ur_movie.js, openEncoder), for the tests in Node.
import { spawn } from 'node:child_process';

export const ffmpegEncoder = ({ ffmpeg = process.env.FFMPEG || 'ffmpeg', nvenc = false } = {}) => async ({ width, height, fps, kbps, gop, keep }) => {
  const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${width}x${height}`, '-r', `${fps}`, '-i', '-',
    '-c:v', ...(nvenc ? ['hevc_nvenc', '-bf', '0', '-g', `${gop}`, '-forced-idr', '1', '-no-scenecut', '1'] :
      ['libx265', '-preset', 'ultrafast', '-x265-params', `bframes=0:keyint=${gop}:min-keyint=${gop}:scenecut=0:open-gop=0:repeat-headers=1:aud=1:log-level=error:pools=3`]),
    '-b:v', `${Math.round(kbps)}k`, ...(nvenc ? ['-bsf:v', 'hevc_metadata=aud=insert'] : []), '-f', 'hevc', '-'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const out = [];
  p.stdout.on('data', (d) => out.push(d));
  const closed = new Promise((resolve) => p.on('close', resolve));
  return {
    add: (yuv) => new Promise((resolve) => { if (p.stdin.write(Buffer.from(yuv))) resolve(); else p.stdin.once('drain', resolve); }),
    async finish() {
      p.stdin.end();
      await closed;
      const d = new Uint8Array(Buffer.concat(out)), starts = [], keys = [];
      for (let i = 0; i + 3 < d.length; i++) {
        if (d[i] || d[i + 1] || d[i + 2] !== 1) continue;
        const type = (d[i + 3] >> 1) & 0x3f;
        if (type === 35) { starts.push(i > 0 && d[i - 1] === 0 ? i - 1 : i); keys.push(false); } else if (type >= 16 && type <= 21) keys[keys.length - 1] = true;
        i += 3;
      }
      return { frames: starts.map((s, i) => ({ ...keep(d.subarray(s, starts[i + 1] ?? d.length)), key: keys[i] })), psnr: null };
    },
    close() {},
  };
};
