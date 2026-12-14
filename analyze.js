// Web Audio decoding and offline rendering run through the browser's audio API.
// Only render the middle 30 seconds at 16 kHz for the mood models.
async function resample(buffer, rate, duration = buffer.duration) {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * rate), rate);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start(0, (buffer.duration - duration) / 2);
  return (await ctx.startRendering()).getChannelData(0);
}

export async function analyze(buffer, status = () => {}, {
  mood = true, onBeats = () => {}, signal,
} = {}) {
  signal?.throwIfAborted();
  status('Preparing audio...');
  const samples = await resample(buffer, 44100);
  signal?.throwIfAborted();
  const chunk = mood ? await resample(buffer, 16000, Math.min(30, buffer.duration)) : null;
  signal?.throwIfAborted();

  status('Finding the beat...');
  const worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort);
      worker.onerror = e => reject(new Error(e.message || 'Could not start the beat tracker. Check your connection.'));
      let beats;
      worker.onmessage = ({ data }) => {
        try {
          if (data.error) return reject(new Error(data.error));
          if (data.status) status(data.status);
          if (data.beats) {
            beats = data.beats;
            onBeats(beats);
            if (!mood) resolve(beats);
          }
          if (data.moods) resolve({ ...beats, moods: data.moods });
        } catch (err) { reject(err); }
      };
      worker.postMessage({ samples, chunk, duration: buffer.duration },
        chunk ? [samples.buffer, chunk.buffer] : [samples.buffer]);
    });
  } finally {
    signal?.removeEventListener('abort', abort);
    worker.terminate();
    if (!signal?.aborted) status('');
  }
}
