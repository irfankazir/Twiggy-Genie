"use client";

import {
  Globe,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { VOICE_LANGUAGES, type VoiceLang } from "@/hooks/useVoiceAssistant";
import { cn } from "@/lib/utils";

export function VoiceHeaderControls({
  language,
  onLanguageChange,
  muted,
  onToggleMute,
  speaking,
  onStopSpeaking,
  hasVoiceForLanguage,
}: {
  language: VoiceLang;
  onLanguageChange: (lang: VoiceLang) => void;
  muted: boolean;
  onToggleMute: () => void;
  speaking: boolean;
  onStopSpeaking: () => void;
  hasVoiceForLanguage: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <div
        className="flex items-center gap-1 rounded-full border border-line bg-cream px-2 py-1 text-[11px] font-medium text-ink"
        title={
          hasVoiceForLanguage
            ? "Voice language"
            : "Browser may not have a local TTS voice for this language"
        }
      >
        <Globe className="h-3.5 w-3.5 text-brand" />
        <select
          value={language}
          onChange={(e) => onLanguageChange(e.target.value as VoiceLang)}
          aria-label="Voice language"
          className="bg-transparent pr-1 text-[11px] font-semibold outline-none"
        >
          {VOICE_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.short}
            </option>
          ))}
        </select>
      </div>

      {speaking && (
        <button
          type="button"
          onClick={onStopSpeaking}
          title="Stop speaking"
          className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-accent-soft px-2.5 py-1 text-[11px] font-semibold text-brand"
        >
          <Square className="h-2.5 w-2.5 fill-brand" />
          Speaking
        </button>
      )}

      <button
        type="button"
        onClick={onToggleMute}
        title={muted ? "Unmute voice replies" : "Mute voice replies"}
        aria-label={muted ? "Unmute voice replies" : "Mute voice replies"}
        className={cn(
          "flex h-8 w-8 items-center justify-center rounded-full border transition",
          muted
            ? "border-red-200 bg-red-50 text-red-700"
            : "border-line bg-cream text-ink hover:border-brand/40"
        )}
      >
        {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

export function MicButton({
  listening,
  supported,
  denied,
  disabled,
  onClick,
}: {
  listening: boolean;
  supported: boolean;
  denied: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={
        !supported
          ? "Voice input not supported in this browser"
          : denied
          ? "Microphone permission denied"
          : listening
          ? "Stop recording"
          : "Speak to Genie"
      }
      aria-label={listening ? "Stop voice recording" : "Start voice recording"}
      className={cn(
        "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition disabled:opacity-40",
        listening
          ? "border-brand bg-brand-accent text-brand shadow-sm"
          : denied || !supported
          ? "border-line bg-cream text-ink-muted"
          : "border-line bg-white text-brand hover:border-brand/40 hover:bg-brand-accent-soft/50"
      )}
    >
      {listening && (
        <span className="absolute inset-0 animate-ping rounded-full bg-brand-accent/50" />
      )}
      {denied || !supported ? (
        <MicOff className="relative h-4 w-4" />
      ) : (
        <Mic className="relative h-4 w-4" />
      )}
    </button>
  );
}

export function ListeningBanner({
  interim,
  language,
  onStop,
}: {
  interim: string;
  language: VoiceLang;
  onStop: () => void;
}) {
  const langLabel = VOICE_LANGUAGES.find((l) => l.code === language)?.label || language;
  return (
    <div className="mx-auto mb-2 flex max-w-3xl items-center justify-between gap-3 rounded-2xl border border-brand/25 bg-brand-accent-soft/70 px-4 py-2 text-xs text-brand">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-5 items-center gap-0.5" aria-hidden="true">
          <span className="h-2 w-1 animate-pulse rounded-full bg-brand" />
          <span className="h-4 w-1 animate-pulse rounded-full bg-brand [animation-delay:120ms]" />
          <span className="h-3 w-1 animate-pulse rounded-full bg-brand [animation-delay:240ms]" />
          <span className="h-4 w-1 animate-pulse rounded-full bg-brand [animation-delay:360ms]" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold">Listening ({langLabel})…</p>
          {interim && <p className="truncate text-[11px] opacity-85">&ldquo;{interim}&rdquo;</p>}
        </div>
      </div>
      <button
        type="button"
        onClick={onStop}
        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-3 py-1 text-[11px] font-semibold text-white hover:bg-brand-dark"
      >
        <Square className="h-2.5 w-2.5 fill-brand-accent text-brand-accent" />
        Stop
      </button>
    </div>
  );
}

export function MessageVoiceBar({
  isActive,
  speaking,
  paused,
  muted,
  onPlay,
  onPause,
  onResume,
  onStop,
}: {
  isActive: boolean;
  speaking: boolean;
  paused: boolean;
  muted: boolean;
  onPlay: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}) {
  return (
    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
      {isActive && speaking && !paused ? (
        <>
          <button
            type="button"
            onClick={onPause}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-brand hover:border-brand/40"
          >
            <Pause className="h-3 w-3" /> Pause
          </button>
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-ink hover:border-red-200 hover:text-red-600"
          >
            <Square className="h-2.5 w-2.5 fill-current" /> Stop
          </button>
        </>
      ) : isActive && paused ? (
        <>
          <button
            type="button"
            onClick={onResume}
            className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-accent-soft px-2.5 py-0.5 font-medium text-brand"
          >
            <Play className="h-3 w-3" /> Resume
          </button>
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-ink"
          >
            <Square className="h-2.5 w-2.5 fill-current" /> Stop
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={muted}
          onClick={onPlay}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-ink-muted transition hover:border-brand/40 hover:text-brand disabled:opacity-45"
        >
          <RotateCcw className="h-2.5 w-2.5" />
          {isActive ? "Replay" : "Listen"}
        </button>
      )}
    </div>
  );
}
