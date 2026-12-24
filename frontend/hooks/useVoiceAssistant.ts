"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type VoiceLang = "en-IN" | "ta-IN" | "hi-IN";

export const VOICE_LANGUAGES: { code: VoiceLang; label: string; short: string }[] = [
  { code: "en-IN", label: "English (India)", short: "EN" },
  { code: "ta-IN", label: "தமிழ் (Tamil)", short: "தமிழ்" },
  { code: "hi-IN", label: "हिन्दी (Hindi)", short: "हिन्दी" },
];

export type MicPermissionState = "unknown" | "granted" | "denied" | "unsupported";

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: { transcript: string };
    };
  };
}

/** Strip markdown, code blocks, URLs, and debug syntax so TTS reads cleanly. */
export function cleanTextForSpeech(raw: string): string {
  return (raw || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#*_~>|]/g, " ")
    .replace(/₹\s*(\d+(?:\.\d+)?)/g, "$1 rupees")
    .replace(/\s+/g, " ")
    .trim();
}

export function useVoiceAssistant(onFinalTranscript: (text: string) => void) {
  const [language, setLanguage] = useState<VoiceLang>("en-IN");
  const [sttSupported, setSttSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [permission, setPermission] = useState<MicPermissionState>("unknown");
  const [error, setError] = useState<string | null>(null);

  // TTS state
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);

  const recRef = useRef<SpeechRecognitionInstance | null>(null);
  const lastSpokenRef = useRef<{ id: string; text: string } | null>(null);
  const onFinalRef = useRef(onFinalTranscript);
  onFinalRef.current = onFinalTranscript;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const hasStt = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
    setSttSupported(hasStt);
    if (!hasStt) setPermission("unsupported");

    const hasTts = "speechSynthesis" in window && typeof window.speechSynthesis !== "undefined";
    setTtsSupported(hasTts);

    if (hasTts) {
      const updateVoices = () => setAvailableVoices(window.speechSynthesis.getVoices());
      updateVoices();
      window.speechSynthesis.onvoiceschanged = updateVoices;
    }

    // Read mic permission status passively without prompting
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (status.state === "granted") setPermission("granted");
          else if (status.state === "denied") setPermission("denied");
          status.onchange = () => {
            if (status.state === "granted") setPermission("granted");
            else if (status.state === "denied") setPermission("denied");
          };
        })
        .catch(() => {});
    }

    return () => {
      try {
        recRef.current?.abort();
      } catch {
        // ignore
      }
      if (hasTts) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const hasVoiceForLanguage = (() => {
    if (!ttsSupported) return false;
    const prefix = language.split("-")[0].toLowerCase();
    return availableVoices.some((v) => v.lang.toLowerCase().startsWith(prefix));
  })();

  const stopListening = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
    setInterimTranscript("");
  }, []);

  const startListening = useCallback(() => {
    if (typeof window === "undefined") return;
    setError(null);
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setPermission("unsupported");
      setError(
        "Speech recognition isn't supported in this browser. Please use Chrome or Edge, or type your message."
      );
      return;
    }

    try {
      recRef.current?.abort();
    } catch {
      // ignore
    }

    const rec = new Ctor();
    rec.lang = language;
    rec.continuous = false; // Never record continuously in background
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setListening(true);
      setInterimTranscript("");
      setPermission("granted");
    };

    rec.onresult = (event) => {
      let interim = "";
      let finalChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript || "";
        if (res.isFinal) finalChunk += transcript;
        else interim += transcript;
      }
      setInterimTranscript(interim);
      if (finalChunk.trim()) {
        onFinalRef.current(finalChunk.trim());
        setInterimTranscript("");
      }
    };

    rec.onerror = (evt) => {
      const code = evt?.error || "";
      if (code === "not-allowed" || code === "service-not-allowed") {
        setPermission("denied");
        setError("Microphone access denied. Enable microphone permission in your browser settings to use voice input.");
      } else if (code === "no-speech") {
        setError("No speech detected. Try speaking clearly closer to the microphone.");
      } else if (code === "audio-capture") {
        setError("No microphone found on this device.");
      } else if (code === "network") {
        setError("Speech recognition network error. Check your connection and try again.");
      } else if (code !== "aborted") {
        setError(`Voice input error (${code || "unknown"}). Please try again.`);
      }
      setListening(false);
      setInterimTranscript("");
    };

    rec.onend = () => {
      setListening(false);
      setInterimTranscript("");
    };

    recRef.current = rec;
    try {
      rec.start();
    } catch {
      setError("Could not start microphone. Please try again.");
      setListening(false);
    }
  }, [language]);

  const stopSpeaking = useCallback(() => {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
    setPaused(false);
    setActiveMessageId(null);
  }, [ttsSupported]);

  const speak = useCallback(
    (rawText: string, messageId: string) => {
      if (!ttsSupported || muted) return;
      const cleaned = cleanTextForSpeech(rawText);
      if (!cleaned) return;

      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(cleaned);
      utter.lang = language;
      utter.rate = 1.0;

      const prefix = language.split("-")[0].toLowerCase();
      const exactVoice = availableVoices.find((v) => v.lang.toLowerCase() === language.toLowerCase());
      const fallbackVoice = availableVoices.find((v) => v.lang.toLowerCase().startsWith(prefix));
      if (exactVoice || fallbackVoice) {
        utter.voice = exactVoice || fallbackVoice || null;
      }

      lastSpokenRef.current = { id: messageId, text: rawText };
      utter.onstart = () => {
        setSpeaking(true);
        setPaused(false);
        setActiveMessageId(messageId);
      };
      utter.onend = () => {
        setSpeaking(false);
        setPaused(false);
        setActiveMessageId(null);
      };
      utter.onerror = () => {
        setSpeaking(false);
        setPaused(false);
        setActiveMessageId(null);
      };

      window.speechSynthesis.speak(utter);
    },
    [ttsSupported, muted, language, availableVoices]
  );

  const pauseSpeaking = useCallback(() => {
    if (!ttsSupported || !speaking) return;
    window.speechSynthesis.pause();
    setPaused(true);
  }, [ttsSupported, speaking]);

  const resumeSpeaking = useCallback(() => {
    if (!ttsSupported || !paused) return;
    window.speechSynthesis.resume();
    setPaused(false);
  }, [ttsSupported, paused]);

  const replayLast = useCallback(() => {
    if (lastSpokenRef.current) {
      speak(lastSpokenRef.current.text, lastSpokenRef.current.id);
    }
  }, [speak]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      if (!prev && ttsSupported) {
        window.speechSynthesis.cancel();
        setSpeaking(false);
        setPaused(false);
        setActiveMessageId(null);
      }
      return !prev;
    });
  }, [ttsSupported]);

  return {
    language,
    setLanguage,
    sttSupported,
    ttsSupported,
    hasVoiceForLanguage,
    listening,
    interimTranscript,
    permission,
    error,
    clearError: () => setError(null),
    startListening,
    stopListening,
    speaking,
    paused,
    muted,
    activeMessageId,
    speak,
    pauseSpeaking,
    resumeSpeaking,
    stopSpeaking,
    replayLast,
    toggleMute,
  };
}
