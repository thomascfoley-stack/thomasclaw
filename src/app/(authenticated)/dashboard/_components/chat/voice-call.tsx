"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Room,
  ConnectionState,
  RoomEvent,
  Track,
  createLocalAudioTrack,
  type LocalAudioTrack,
} from "livekit-client";
import {
  RoomContext,
  RoomAudioRenderer,
  useDataChannel,
  useTranscriptions,
  useLocalParticipant,
  useVoiceAssistant,
  type AgentState,
} from "@livekit/components-react";
import { Volume2 } from "lucide-react";
import { z } from "zod";
import { showErrorToast } from "~/components/core/toast-notifications";
import { useHoldMusic } from "./use-hold-music";

// Runtime-validated shape of the /api/livekit-token response. Parsed (not cast)
// so a malformed/error body fails closed instead of flowing into room.connect.
const tokenResponseSchema = z.object({
  serverUrl: z.string().url(),
  token: z.string().min(1),
});

// Runtime-validated shape of an inbound 'cockpit' data-channel message (untrusted
// bytes from the worker). `id` is optional on the wire; we always fill it from
// `name` before forwarding, so the public VoiceCockpitEvent keeps `id` required.
const cockpitMessageSchema = z.object({
  type: z.literal("b_tool"),
  id: z.string().optional(),
  name: z.string(),
  status: z.enum(["running", "done"]),
  args: z.record(z.unknown()).optional(),
});

// A live Agent B tool event forwarded from the LiveKit worker's cockpit channel.
export interface VoiceCockpitEvent {
  type: "b_tool";
  // toolCallId from Agent B - stable key so running→done updates in place.
  id: string;
  name: string;
  status: "running" | "done";
  // The tool's input args (Composio call payload), shown in the Receipts view.
  args?: Record<string, unknown>;
}

// One line of the live call transcript (your speech or HydraSpace's reply).
export interface VoiceTranscriptEntry {
  id: string;
  role: "user" | "assistant";
  text: string;
}

interface VoiceCallProps {
  active: boolean;
  // When true, the local mic track is disabled so the agent hears nothing.
  muted: boolean;
  // Called when the session ends (disconnect, error, or token failure) so the
  // parent can flip the call button back off.
  onEnded: () => void;
  // Live Agent B tool activity → the cockpit pane.
  onCockpitEvent?: (event: VoiceCockpitEvent) => void;
  // Live STT/TTS transcript of the call → the chat message list.
  onTranscript?: (entries: VoiceTranscriptEntry[]) => void;
  // The agent's live state (listening/thinking/speaking) so the parent can
  // show a truthful call-status pill instead of a hardcoded "listening".
  onAgentStateChange?: (state: AgentState) => void;
}

// If the room connects but no agent audio ever arrives, the worker is dead or
// misconfigured - fail visibly instead of leaving a silent open call.
const AGENT_JOIN_TIMEOUT_MS = 15_000;

// Real-time voice: connects the browser to the user's LiveKit room (token minted
// server-side at /api/livekit-token, which also dispatches the Agent A worker),
// publishes the mic, and plays the agent's audio. Replaces the browser Web Speech
// loop on the real-time path. Renders nothing visible itself - audio + a hidden
// cockpit-data bridge.
export function VoiceCall({
  active,
  muted,
  onEnded,
  onCockpitEvent,
  onTranscript,
  onAgentStateChange,
}: VoiceCallProps) {
  // A fresh Room is created per call (in the connect effect) and held here so
  // the RoomContext + audio renderer can read it. Reusing ONE Room across
  // start/stop cycles let a new connect() race a prior teardown on the same
  // object - the source of duplicate / overlapping sessions on re-click. Null
  // between calls.
  const [room, setRoom] = useState<Room | null>(null);
  const onEndedRef = useRef(onEnded);
  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);
  // Mirror `muted` for the connect path: the connect effect deps are [active]
  // only, so it must read the CURRENT mute state, not the value at call start.
  const mutedRef = useRef(muted);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    if (!active) {
      setRoom(null);
      return;
    }
    // One clean Room object for the lifetime of THIS call. Disconnected and
    // discarded on teardown so the next call starts from a pristine object.
    const liveRoom = new Room();
    setRoom(liveRoom);
    let cancelled = false;
    // Abort an in-flight token request on teardown so a quick start->stop can't
    // leave the server having minted a token + dispatched an Agent A for a call
    // the client already abandoned (the orphaned-session path the fresh Room
    // alone doesn't cover, since the dispatch is a server side effect).
    const tokenAbort = new AbortController();

    // Guard against a late 'disconnected' firing after cleanup (room.disconnect
    // is fire-and-forget), which would call onEnded on an unmounted parent.
    const onDisconnected = () => {
      if (!cancelled) onEndedRef.current();
    };
    liveRoom.on("disconnected", onDisconnected);

    // Open the REAL mic track at button press, in parallel with the token
    // round-trip and room connect - by the time the room is joined the track
    // is already live and publishing it is near-instant. On failure this
    // resolves null and the post-connect code falls back to
    // setMicrophoneEnabled, which owns the user-facing permission errors.
    const micTrackPromise: Promise<LocalAudioTrack | null> =
      createLocalAudioTrack().catch(() => null);

    void (async () => {
      try {
        const res = await fetch("/api/livekit-token", {
          method: "POST",
          signal: tokenAbort.signal,
        });
        if (!res.ok) {
          showErrorToast(
            res.status === 412
              ? "Voice isn't configured yet."
              : "Couldn't start the call.",
          );
          if (!cancelled) onEndedRef.current();
          return;
        }
        // Parse, don't cast: a missing/malformed body throws here and is caught
        // by the surrounding try/catch (toast + onEnded), so it fails closed.
        const data = tokenResponseSchema.parse(await res.json());
        if (cancelled) return;

        // Split the two failure modes so the surfaced error is precise: the room
        // connection (network / WebRTC) vs. the mic grant (getUserMedia - the
        // usual mobile/iOS culprit, which needs HTTPS + a permission grant).
        try {
          await liveRoom.connect(data.serverUrl, data.token);
        } catch (err) {
          const detail =
            err instanceof Error ? `${err.name}: ${err.message}` : String(err);
          console.error("[voice] room.connect failed -", detail);
          showErrorToast(
            "Couldn't connect the call - check your connection and try again.",
          );
          if (!cancelled) onEndedRef.current();
          return;
        }
        if (cancelled) return;

        try {
          const micTrack = await micTrackPromise;
          if (cancelled) {
            micTrack?.stop();
            return;
          }
          if (micTrack) {
            // Track opened at button press - publish is near-instant. Honor a
            // mute toggled DURING setup: the mute-sync effect below
            // early-returns until the room is Connected, so publishing hot
            // unconditionally would leave the mic live behind a "Muted" UI.
            if (mutedRef.current) await micTrack.mute();
            // Tag as the microphone source so the mute-sync effect's
            // setMicrophoneEnabled() finds and controls this track.
            await liveRoom.localParticipant.publishTrack(micTrack, {
              source: Track.Source.Microphone,
            });
          } else {
            // Pre-open failed (permission prompt dismissed, device busy) -
            // retry through the standard path, which owns the error UX.
            await liveRoom.localParticipant.setMicrophoneEnabled(
              !mutedRef.current,
            );
          }
        } catch (err) {
          const name = err instanceof Error ? err.name : "";
          const detail =
            err instanceof Error ? `${err.name}: ${err.message}` : String(err);
          console.error("[voice] microphone enable failed -", detail);
          showErrorToast(
            name === "NotAllowedError" || name === "SecurityError"
              ? "Microphone access was blocked. Allow mic access for this site, then try again."
              : name === "NotFoundError"
                ? "No microphone was found on this device."
                : "Couldn't turn on your microphone - try again.",
          );
          if (!cancelled) onEndedRef.current();
          return;
        }

        // Unlock audio playback. Mobile browsers (and Safari) block autoplay
        // until a gesture-initiated startAudio, so the agent's voice wouldn't be
        // heard otherwise. Best-effort - RoomAudioRenderer also handles it.
        void liveRoom.startAudio().catch(() => undefined);
      } catch (err) {
        // An aborted token fetch is an intentional teardown, not a failure -
        // stay silent and let the cleanup path own it.
        if (tokenAbort.signal.aborted) return;
        const detail =
          err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        console.error("[voice] call setup failed -", detail);
        showErrorToast("Couldn't connect the call.");
        if (!cancelled) onEndedRef.current();
      }
    })();

    return () => {
      cancelled = true;
      tokenAbort.abort();
      liveRoom.off("disconnected", onDisconnected);
      // Release the pre-opened mic if the call tears down before publish -
      // otherwise the browser's recording indicator stays on. Idempotent for
      // published tracks (disconnect below stops those).
      void micTrackPromise.then((t) => t?.stop());
      void liveRoom.disconnect();
      // No setRoom(null) here: the next effect pass handles it (the !active
      // branch nulls it; a re-activate replaces it), avoiding a null flap that
      // would briefly tear down the audio renderer + data bridges.
    };
  }, [active]);

  // Reflect the mute button onto the published mic track. The connect effect
  // enables the mic on join (unmuted); this responds to later toggles. Guarded
  // on connection state so it never races the initial connect.
  useEffect(() => {
    if (room?.state !== ConnectionState.Connected) return;
    void room.localParticipant
      .setMicrophoneEnabled(!muted)
      .catch((err) => console.error("[voice] mute toggle failed -", err));
  }, [muted, room]);

  // Dead-worker watchdog: the token route dispatches the agent, but nothing
  // guarantees it boots (worker down, missing model key). If no remote audio
  // track shows up within the timeout, end the call with a clear error instead
  // of leaving the user talking into silence.
  useEffect(() => {
    if (!room) return;
    let timer: number | null = null;
    const clear = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const hasAgentAudio = () => {
      for (const p of room.remoteParticipants.values()) {
        if (p.audioTrackPublications.size > 0) return true;
      }
      return false;
    };
    const onTrackSubscribed = () => clear();
    const arm = () => {
      if (timer !== null || hasAgentAudio()) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (hasAgentAudio()) return;
        showErrorToast(
          "The voice agent didn't join - check the worker deployment.",
        );
        // disconnect fires 'disconnected', which routes to onEnded.
        void room.disconnect();
      }, AGENT_JOIN_TIMEOUT_MS);
    };
    room.on(RoomEvent.TrackSubscribed, onTrackSubscribed);
    room.on(RoomEvent.Connected, arm);
    if (room.state === ConnectionState.Connected) arm();
    return () => {
      clear();
      room.off(RoomEvent.TrackSubscribed, onTrackSubscribed);
      room.off(RoomEvent.Connected, arm);
    };
  }, [room]);

  // Hold music: a browser-played loop (mobile-safe, see use-hold-music) that runs
  // while Agent B is actually doing work - keyed off the SAME cockpit b_tool
  // running/done events the receipts pane uses, so it's deterministic and never
  // overlaps the agent's voice (B stays silent while its tools run, then speaks
  // the result once they're done). This is what fills the gap after "please hold".
  const holdMusic = useHoldMusic();
  const runningToolsRef = useRef<Set<string>>(new Set());
  const stopGraceRef = useRef<number | null>(null);

  const clearStopGrace = useCallback(() => {
    if (stopGraceRef.current !== null) {
      window.clearTimeout(stopGraceRef.current);
      stopGraceRef.current = null;
    }
  }, []);

  // Decode cockpit events for the music, then forward them up to the parent.
  const handleCockpitEvent = useCallback(
    (event: VoiceCockpitEvent) => {
      const running = runningToolsRef.current;
      if (event.status === "running") running.add(event.id);
      else running.delete(event.id);
      if (running.size > 0) {
        clearStopGrace();
        holdMusic.start();
      } else {
        // Short grace so the loop doesn't flicker between back-to-back tools in
        // one delegate; if another tool starts first, the grace is cancelled.
        stopGraceRef.current ??= window.setTimeout(() => {
          stopGraceRef.current = null;
          holdMusic.stop();
        }, 700);
      }
      onCockpitEvent?.(event);
    },
    [holdMusic, clearStopGrace, onCockpitEvent],
  );

  // Hard-stop the music whenever the call ends (no lingering loop between calls).
  useEffect(() => {
    if (active) return;
    clearStopGrace();
    runningToolsRef.current.clear();
    holdMusic.stop();
  }, [active, holdMusic, clearStopGrace]);

  // Never leave the grace timer running past unmount.
  useEffect(() => {
    return () => clearStopGrace();
  }, [clearStopGrace]);

  // Belt and braces for a lost "done" event: the agent only speaks a result
  // AFTER Agent B's tools finish, so agent speech means the turn is over -
  // drain the running set and kill the hold music so it can't loop forever.
  // Also feeds the parent's call-status pill.
  const handleAgentState = useCallback(
    (state: AgentState) => {
      if (state === "speaking") {
        runningToolsRef.current.clear();
        clearStopGrace();
        holdMusic.stop();
      }
      onAgentStateChange?.(state);
    },
    [holdMusic, clearStopGrace, onAgentStateChange],
  );

  // Prime the AudioContext on the first user tap of the call - mobile blocks
  // audio created outside a gesture, and the music's start() fires later off a
  // data event, not a tap. The tap-to-enable-sound button primes it too.
  useEffect(() => {
    if (!active) return;
    const primeOnce = () => holdMusic.prime();
    window.addEventListener("pointerdown", primeOnce, { once: true });
    return () => window.removeEventListener("pointerdown", primeOnce);
  }, [active, holdMusic]);

  // Mobile/Safari (and often desktop Chrome) block audio autoplay until a user
  // gesture. The after-connect startAudio() runs outside the tap, so it can be
  // blocked - surface a tap-to-enable button that calls startAudio inside a real
  // gesture (the reliable path on every platform). Re-check canPlaybackAudio on
  // EVERY relevant trigger so the button can't silently fail to appear if one
  // browser doesn't emit AudioPlaybackStatusChanged.
  const [needsAudioUnlock, setNeedsAudioUnlock] = useState(false);
  useEffect(() => {
    if (!room) return;
    const sync = () => setNeedsAudioUnlock(!room.canPlaybackAudio);
    room.on(RoomEvent.AudioPlaybackStatusChanged, sync);
    room.on(RoomEvent.TrackSubscribed, sync);
    room.on(RoomEvent.Connected, sync);
    sync();
    // Belt-and-suspenders: re-check after the greeting would have arrived, in
    // case no event fired on this browser.
    const t = setTimeout(sync, 4000);
    return () => {
      clearTimeout(t);
      room.off(RoomEvent.AudioPlaybackStatusChanged, sync);
      room.off(RoomEvent.TrackSubscribed, sync);
      room.off(RoomEvent.Connected, sync);
    };
  }, [room]);

  if (!active || !room) return null;

  return (
    <RoomContext.Provider value={room}>
      <RoomAudioRenderer />
      <CockpitBridge onCockpitEvent={handleCockpitEvent} />
      <TranscriptBridge onTranscript={onTranscript} />
      <AgentStateBridge onAgentStateChange={handleAgentState} />
      {needsAudioUnlock && (
        <button
          type="button"
          onClick={() => {
            holdMusic.prime();
            void room
              .startAudio()
              .finally(() => setNeedsAudioUnlock(!room.canPlaybackAudio));
          }}
          className="bg-primary text-primary-foreground fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium shadow-lg"
        >
          <Volume2 className="size-4" />
          Tap to enable sound
        </button>
      )}
    </RoomContext.Provider>
  );
}

// Watches the agent participant's lifecycle state (published as the
// lk.agent.state attribute by the worker's AgentSession) and hands each change
// up - the source for both the truthful status pill and the hold-music
// turn-over backstop.
function AgentStateBridge({
  onAgentStateChange,
}: {
  onAgentStateChange: (state: AgentState) => void;
}) {
  const { state } = useVoiceAssistant();
  useEffect(() => {
    onAgentStateChange(state);
  }, [state, onAgentStateChange]);
  return null;
}

// Reads LiveKit transcription text streams (agent STT/TTS) and hands them up as
// {role, text} lines so the chat can render the live conversation. Identity ===
// the local participant means it's the user speaking; anything else is HydraSpace.
function TranscriptBridge({
  onTranscript,
}: {
  onTranscript?: (entries: VoiceTranscriptEntry[]) => void;
}) {
  const transcriptions = useTranscriptions();
  const { localParticipant } = useLocalParticipant();
  const localIdentity = localParticipant?.identity;
  useEffect(() => {
    if (!onTranscript) return;
    onTranscript(
      transcriptions.map(
        (t): VoiceTranscriptEntry => ({
          id: t.streamInfo.id,
          role:
            t.participantInfo.identity === localIdentity ? "user" : "assistant",
          text: t.text,
        }),
      ),
    );
  }, [transcriptions, localIdentity, onTranscript]);
  return null;
}

// Decodes the worker's 'cockpit' data-channel messages (Agent B tool events) and
// hands them up so the existing cockpit pane can render them live during a call.
function CockpitBridge({
  onCockpitEvent,
}: {
  onCockpitEvent?: (event: VoiceCockpitEvent) => void;
}) {
  useDataChannel("cockpit", (msg) => {
    if (!onCockpitEvent) return;
    try {
      // safeParse, don't cast: an unknown shape (e.g. a status other than
      // running/done, which would otherwise silently mis-drive the hold-music
      // state) is simply not forwarded. Fall back to the tool name as the key
      // for events without an id.
      const result = cockpitMessageSchema.safeParse(
        JSON.parse(new TextDecoder().decode(msg.payload)),
      );
      if (result.success) {
        onCockpitEvent({
          ...result.data,
          id: result.data.id ?? result.data.name,
        });
      }
    } catch {
      // ignore malformed (non-JSON) cockpit payloads
    }
  });
  return null;
}
