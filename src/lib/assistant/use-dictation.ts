import { useCallback, useEffect, useRef, useState } from "react";
import { chime, closeMicrophone, followLoudness, openMicrophone } from "@/lib/assistant/microphone";
import { forgetToken, getToken } from "@/lib/api";

/** Longer than anyone asks for something, and short enough to send in one go. */
const MOST_MS = 120_000;

interface Recording {
  finish: () => Promise<Blob>;
  cancel: () => void;
}

async function record(): Promise<Recording> {
  const stream = await openMicrophone();
  const stopFollowing = followLoudness(stream);
  const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });
  const pieces: Blob[] = [];
  recorder.ondataavailable = ({ data }) => pieces.push(data);
  const ended = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start();
  const close = () => {
    if (recorder.state !== "inactive") recorder.stop();
    closeMicrophone(stream);
    stopFollowing();
  };
  return {
    finish: async () => {
      close();
      await ended;
      return new Blob(pieces, { type: recorder.mimeType });
    },
    cancel: close,
  };
}

async function writeDown(audio: Blob): Promise<string> {
  const token = await getToken();
  const response = await fetch("/api/assistant/dictation", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: audio });
  if (response.status === 401) forgetToken();
  const said = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!response.ok) throw new Error(said.error ?? "That couldn’t be written down. Try again.");
  return said.text?.trim() ?? "";
}

/** Speech into the text field. `onText` gets what was said, to read over before it's sent. */
export function useDictation(onText: (text: string) => void) {
  const [state, setState] = useState<"off" | "listening" | "writing">("off");
  const [problem, setProblem] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  const timer = useRef(0);
  const isGone = useRef(false);

  const finish = useCallback(async () => {
    const current = recording.current;
    recording.current = null;
    window.clearTimeout(timer.current);
    if (!current) return;
    setState("writing");
    chime(false);
    try {
      const text = await writeDown(await current.finish());
      if (text) onText(text);
      else setProblem("I didn’t catch anything. Try again.");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That couldn’t be written down. Try again.");
    }
    setState("off");
  }, [onText]);

  const start = async () => {
    setProblem(null);
    setState("listening");
    try {
      const started = await record();
      if (isGone.current) return started.cancel();
      recording.current = started;
      chime(true);
      timer.current = window.setTimeout(() => void finish(), MOST_MS);
    } catch (error) {
      setState("off");
      setProblem(error instanceof Error ? error.message : "The microphone didn’t start. Try again.");
    }
  };

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      window.clearTimeout(timer.current);
      recording.current?.cancel();
      recording.current = null;
    };
  }, []);

  return { state, problem, start: () => void start(), finish: () => void finish() };
}
