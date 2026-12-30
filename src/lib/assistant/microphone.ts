import { setLoudness } from "@/lib/assistant/hearing";

/** Two soft notes, up when it starts to listen and down when it stops. */
export function chime(isStart: boolean): void {
  try {
    const context = new AudioContext();
    const notes = isStart ? [523.25, 783.99] : [783.99, 523.25];
    notes.forEach((frequency, index) => {
      const at = context.currentTime + index * 0.09;
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.type = "sine";
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(0.12, at + 0.015);
      volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
      tone.connect(volume).connect(context.destination);
      tone.start(at);
      tone.stop(at + 0.34);
    });
    window.setTimeout(() => void context.close(), 700);
  } catch {
    // No sound here: it's shown as well
  }
}

export async function openMicrophone(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    const { name } = error as DOMException;
    throw new Error(name === "NotAllowedError" ? "The browser isn’t letting me hear you. Allow the microphone for this site, then try again."
      : name === "NotFoundError" ? "There’s no microphone here." : "The microphone didn’t start. Try again.");
  }
}

export const closeMicrophone = (stream: MediaStream): void => stream.getTracks().forEach((track) => track.stop());

/** Lets the eye see how loud it is. Returns how to stop. */
export function followLoudness(stream: MediaStream): () => void {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let frame = 0;
  let level = 0;
  const read = () => {
    analyser.getFloatTimeDomainData(samples);
    const loud = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
    level += (Math.min(1, loud * 7) - level) * 0.3;
    setLoudness(level);
    frame = requestAnimationFrame(read);
  };
  read();
  return () => {
    cancelAnimationFrame(frame);
    setLoudness(0);
    void context.close();
  };
}
