import { chime, closeMicrophone, followLoudness, openMicrophone } from "@/lib/assistant/microphone";
import { callApi } from "@/lib/api";
import { VOICE_MINUTES } from "@/lib/assistant/prompt";

/** Nobody has said anything for this long: stop, because every minute costs money. */
const QUIET_MS = 60_000;
/** Words arrive a moment after the voice decides to pass something on. */
const WORDS_SETTLE_MS = 450;
const WORDS_LATEST_MS = 2_500;

export interface VoiceHost {
  onReady: () => void;
  /** Something to look up or do, in the person's words. `spoken` is what was said out loud since the last one. */
  onRequest: (request: { id: string; words: string; spoken: string }) => void;
  onWords: (who: "person" | "voice", words: string) => void;
  /** Once, for whatever reason it ended. */
  onEnd: (problem?: string) => void;
}

export interface Voice {
  /** Has it say something: what came out of a request, or something to start with. */
  tell: (words: string, request?: string) => void;
  /** Lets it know without saying it. */
  hint: (words: string, request?: string) => void;
  end: () => void;
}

/** The parts of OpenAI's Live events that matter here. */
interface LiveEvent {
  type: string;
  delta?: string;
  delegation?: { id: string };
  error?: { message: string };
}

/** Talks with the voice straight from the browser. Our server only makes the introduction. */
export async function startVoice(host: VoiceHost): Promise<Voice> {
  const stream = await openMicrophone();
  const connection = new RTCPeerConnection();
  const channel = connection.createDataChannel("oai-events");
  const speaker = new Audio();
  speaker.autoplay = true;
  const stopFollowing = followLoudness(stream);
  let bookingId: string | null = null;
  let isOver = false;
  let quietTimer = 0;

  const end = (problem?: string) => {
    if (isOver) return;
    isOver = true;
    window.clearTimeout(quietTimer);
    window.clearTimeout(longest);
    if (channel.readyState === "open") channel.send(JSON.stringify({ type: "session.close" }));
    closeMicrophone(stream);
    stopFollowing();
    speaker.srcObject = null;
    // Leaves the goodbye a moment to go out
    window.setTimeout(() => connection.close(), 300);
    if (bookingId) void callApi(`/api/assistant/voice?id=${bookingId}`, { method: "DELETE" }).catch(() => undefined);
    chime(false);
    host.onEnd(problem);
  };
  const longest = window.setTimeout(() => end(), VOICE_MINUTES * 60_000);
  const stayAwake = () => {
    window.clearTimeout(quietTimer);
    quietTimer = window.setTimeout(() => end(), QUIET_MS);
  };

  let personSaid = "";
  let personAll = "";
  let voiceSaid = "";
  let lastWordsAt = 0;

  /** Waits until the last words are in, then passes them on. */
  const passOn = (id: string, since = performance.now()) => {
    if (isOver) return;
    const now = performance.now();
    const isSettled = personSaid.trim() !== "" && now - Math.max(lastWordsAt, since) > WORDS_SETTLE_MS;
    if (!isSettled && now - since < WORDS_LATEST_MS) {
      window.setTimeout(() => passOn(id, since), 80);
      return;
    }
    // Nothing new was said: it means what was said before
    const words = (personSaid.trim() || personAll).trim();
    const spoken = voiceSaid.trim();
    personAll = words;
    personSaid = "";
    voiceSaid = "";
    if (words) host.onRequest({ id, words, spoken });
  };

  const hear = (event: LiveEvent) => {
    switch (event.type) {
      case "session.started":
        stayAwake();
        host.onReady();
        break;
      case "session.input_transcript.delta":
        stayAwake();
        lastWordsAt = performance.now();
        personSaid += event.delta ?? "";
        host.onWords("person", personSaid);
        break;
      case "session.output_transcript.delta":
        stayAwake();
        voiceSaid += event.delta ?? "";
        host.onWords("voice", voiceSaid);
        break;
      case "session.delegation.created":
        stayAwake();
        if (event.delegation) passOn(event.delegation.id);
        break;
      case "session.closed":
        end();
        break;
      case "error":
        // Most are about one message and pass by themselves; a broken connection ends below
        console.error("Voice:", event.error?.message);
    }
  };

  const append = (channelName: "commentary" | "thinking", words: string, request?: string) => {
    if (isOver || channel.readyState !== "open") return;
    stayAwake();
    channel.send(JSON.stringify({ type: `session.${channelName}.append`, content: words, delegation_id: request ?? null }));
  };

  try {
    stream.getTracks().forEach((track) => connection.addTrack(track, stream));
    connection.ontrack = ({ streams, track }) => {
      speaker.srcObject = streams[0] ?? new MediaStream([track]);
      void speaker.play().catch(() => undefined);
    };
    channel.onmessage = ({ data }) => {
      try {
        hear(JSON.parse(String(data)) as LiveEvent);
      } catch {
        // Not something we know
      }
    };
    channel.onclose = () => end();
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === "failed") end("The connection to the voice broke off.");
    };
    await connection.setLocalDescription(await connection.createOffer());
    const response = await callApi("/api/assistant/voice", { method: "POST", body: { sdp: connection.localDescription?.sdp } });
    const answer = (await response.json().catch(() => ({}))) as { id?: string; sdp?: string; error?: string };
    bookingId = answer.id ?? null;
    if (!response.ok || !answer.sdp) throw new Error(answer.error ?? "The voice didn’t answer. Try again in a moment.");
    await connection.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    chime(true);
  } catch (error) {
    end(error instanceof Error ? error.message : "The voice didn’t answer. Try again in a moment.");
  }
  return {
    tell: (words, request) => append("commentary", words, request),
    hint: (words, request) => append("thinking", words, request),
    end: () => end(),
  };
}
