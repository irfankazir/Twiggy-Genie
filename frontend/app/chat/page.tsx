"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Send,
  Plus,
  Sparkles,
  MessageSquare,
  UtensilsCrossed,
  PackageCheck,
  User,
  ShoppingBag,
  Trash2,
  PanelLeft,
  X,
  ShieldCheck,
  AlertCircle,
  SlidersHorizontal,
  MapPin,
  CreditCard,
} from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { BrandLogo } from "@/components/Navbar";
import { NotificationBell } from "@/components/NotificationBell";
import { CartPanel } from "@/components/CartPanel";
import { DishCard } from "@/components/DishCard";
import { OrderPreviewCard } from "@/components/OrderPreviewCard";
import { ToolTracePanel } from "@/components/ToolTracePanel";
import {
  ListeningBanner,
  MessageVoiceBar,
  MicButton,
  VoiceHeaderControls,
} from "@/components/VoiceControls";
import { useVoiceAssistant } from "@/hooks/useVoiceAssistant";
import { API_BASE, api, getStoredToken, streamChat } from "@/lib/api";
import type { ChatMessage, ConversationSummary, Dish, ToolTrace } from "@/types";
import { cn } from "@/lib/utils";

const SUGGESTIONS = [
  "Find me spicy vegetarian food under ₹300 that arrives in 30 minutes",
  "Get me a light Jain lunch",
  "Show top-rated South Indian restaurants in my city",
  "Show me a dessert under ₹150",
];

function ChatWorkspaceInner() {
  const searchParams = useSearchParams();
  const { user, loadingAuth, cart, refreshCart, addDishToCart, showToast } = useApp();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamTraces, setStreamTraces] = useState<ToolTrace[]>([]);
  const [streamStatus, setStreamStatus] = useState<string>("");
  const [streamRecs, setStreamRecs] = useState<Dish[]>([]);
  const [streamText, setStreamText] = useState("");
  const [llmConfigured, setLlmConfigured] = useState<boolean | null>(null);

  const [mobileLeftOpen, setMobileLeftOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const voice = useVoiceAssistant((transcript) => {
    setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
  });

  const bottomRef = useRef<HTMLDivElement>(null);
  const prefillApplied = useRef(false);

  useEffect(() => {
    api
      .health()
      .then((h) => setLlmConfigured(h.llm_configured))
      .catch(() => {});
  }, []);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    try {
      const list = await api.listConversations();
      setConversations(list);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    if (user) loadConversations();
  }, [user, loadConversations]);

  // Real-time order lifecycle SSE updates pushed right into chat
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;

    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/orders/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() || "";
          for (const block of blocks) {
            if (block.includes("event: order_status")) {
              const dataLine = block.split(/\r?\n/).find((l) => l.startsWith("data:"));
              if (!dataLine) continue;
              try {
                const evt = JSON.parse(dataLine.slice(5).trim());
                showToast(`Order ${evt.order_id}: ${evt.status.replaceAll("_", " ")}`, "info");
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `evt-${Date.now()}`,
                    conversation_id: activeConvId || "live",
                    role: "event",
                    content: `Live update — Order ${evt.order_id} (${evt.restaurant_name}) is now ${evt.status.replaceAll("_", " ")}. ${evt.note || ""}`,
                    tool_traces: [],
                    metadata_json: {},
                    created_at: new Date().toISOString(),
                  },
                ]);
              } catch {
                // ignore malformed
              }
            }
          }
        }
      } catch {
        // aborted on unmount
      }
    })();

    return () => controller.abort();
  }, [user, activeConvId, showToast]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamText, streamTraces]);

  useEffect(() => {
    const q = searchParams?.get("q");
    if (q && !prefillApplied.current) {
      prefillApplied.current = true;
      setInput(q);
    }
  }, [searchParams]);

  const selectConversation = async (convId: string) => {
    setActiveConvId(convId);
    setMobileLeftOpen(false);
    try {
      const msgs = await api.getMessages(convId);
      setMessages(msgs);
    } catch {
      showToast("Failed to load conversation.", "error");
    }
  };

  const startNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setStreamText("");
    setStreamTraces([]);
    setMobileLeftOpen(false);
  };

  const handleDeleteConv = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    await api.deleteConversation(id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeConvId === id) startNewChat();
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || streaming || !user) return;

    setInput("");
    setStreaming(true);
    setStreamTraces([]);
    setStreamRecs([]);
    setStreamStatus("Understanding your request…");
    setStreamText("");

    const optimisticUser: ChatMessage = {
      id: `tmp-u-${Date.now()}`,
      conversation_id: activeConvId || "pending",
      role: "user",
      content: text,
      tool_traces: [],
      metadata_json: {},
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    let finalConvId = activeConvId;

    await streamChat(
      { conversation_id: activeConvId, message: text },
      {
        onConversation: (d) => {
          finalConvId = d.conversation_id;
          setActiveConvId(d.conversation_id);
        },
        onStatus: (d) => {
          setStreamStatus(d.message);
        },
        onRecommendations: (d) => {
          if (d.items?.length) setStreamRecs(d.items);
        },
        onToolStart: (d) => {
          setStreamTraces((prev) => [
            ...prev,
            { tool: d.tool, input: d.input, output_summary: "Running...", status: "running" },
          ]);
        },
        onToolEnd: (d) => {
          setStreamTraces((prev) => {
            const copy = [...prev];
            const idx = copy.findIndex((t) => t.tool === d.tool && t.status === "running");
            if (idx >= 0) {
              copy[idx] = {
                tool: d.tool,
                input: d.input,
                output_summary: d.output_summary,
                status: d.status,
                latency_ms: d.latency_ms,
              };
            } else {
              copy.push({
                tool: d.tool,
                input: d.input,
                output_summary: d.output_summary,
                status: d.status,
                latency_ms: d.latency_ms,
              });
            }
            return copy;
          });
        },
        onToken: (d) => {
          setStreamText((prev) => prev + d.text);
        },
        onDone: async (d) => {
          const assistantMsg: ChatMessage = {
            id: d.message_id || `a-${Date.now()}`,
            conversation_id: d.conversation_id || finalConvId || "default",
            role: "assistant",
            content: d.content,
            tool_traces: (d.tool_traces || []) as ToolTrace[],
            metadata_json: {
              recommendations: d.recommendations || [],
              order_preview: d.order_preview || null,
              placed_order: d.placed_order || null,
            },
            created_at: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, assistantMsg]);
          setStreamText("");
          setStreamTraces([]);
          setStreamRecs([]);
          setStreamStatus("");
          setStreaming(false);
          if (d.cart_updated) await refreshCart();
          await loadConversations();
        },
        onError: (d) => {
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              conversation_id: finalConvId || "default",
              role: "assistant",
              content: d.message,
              tool_traces: [],
              metadata_json: { error_code: d.code },
              created_at: new Date().toISOString(),
            },
          ]);
          setStreamText("");
          setStreamTraces([]);
          setStreamRecs([]);
          setStreamStatus("");
          setStreaming(false);
        },
      }
    );
  };

  if (loadingAuth) {
    return (
      <div className="flex h-screen items-center justify-center bg-cream text-sm text-ink-muted">
        Loading Twiggy Genie...
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
        <BrandLogo />
        <button
          onClick={() => setMobileLeftOpen(false)}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-cream lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="p-3">
        <button
          onClick={startNewChat}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-brand px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-brand-dark"
        >
          <Plus className="h-4 w-4 text-brand-accent" />
          New conversation
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-3">
        <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
          Recent chats
        </p>
        {conversations.length === 0 ? (
          <p className="px-2 py-2 text-xs text-ink-muted">No conversations yet.</p>
        ) : (
          <div className="space-y-1">
            {conversations.map((c) => (
              <div
                key={c.id}
                onClick={() => selectConversation(c.id)}
                className={cn(
                  "group flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-xs transition",
                  activeConvId === c.id
                    ? "bg-brand-accent-soft font-semibold text-brand"
                    : "text-ink hover:bg-cream"
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                  <span className="truncate">{c.title}</span>
                </span>
                <button
                  onClick={(e) => handleDeleteConv(e, c.id)}
                  className="hidden shrink-0 rounded p-1 text-ink-muted hover:text-red-600 group-hover:block"
                  title="Delete chat"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <nav className="space-y-1 border-t border-line p-3 text-xs font-medium">
        <Link
          href="/restaurants"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-ink transition hover:bg-cream"
        >
          <UtensilsCrossed className="h-4 w-4 text-brand" />
          Discover restaurants
        </Link>
        <Link
          href="/checkout"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-ink transition hover:bg-cream"
        >
          <ShoppingBag className="h-4 w-4 text-brand" />
          My cart & checkout
        </Link>
        <Link
          href="/orders"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-ink transition hover:bg-cream"
        >
          <PackageCheck className="h-4 w-4 text-brand" />
          Track delivery
        </Link>
        <Link
          href="/addresses"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-ink transition hover:bg-cream"
        >
          <MapPin className="h-4 w-4 text-brand" />
          Saved addresses
        </Link>
        <Link
          href="/payments"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-ink transition hover:bg-cream"
        >
          <CreditCard className="h-4 w-4 text-brand" />
          Payment history
        </Link>
        <Link
          href="/preferences"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-ink transition hover:bg-cream"
        >
          <SlidersHorizontal className="h-4 w-4 text-brand" />
          Saved preferences
        </Link>
        <Link
          href={user ? "/profile" : "/auth"}
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-ink transition hover:bg-cream"
        >
          <User className="h-4 w-4 text-brand" />
          {user ? `${user.full_name} (${user.diet})` : "Sign in / Profile"}
        </Link>
      </nav>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-cream">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-line lg:block">{sidebarContent}</aside>

      {/* Mobile Left Drawer */}
      {mobileLeftOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-72 border-r border-line bg-white shadow-card">{sidebarContent}</div>
          <div className="flex-1 bg-black/30" onClick={() => setMobileLeftOpen(false)} />
        </div>
      )}

      {/* Center Chat Area */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-line bg-white/85 px-4 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileLeftOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-cream lg:hidden"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <div>
              <h1 className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <Sparkles className="h-4 w-4 text-brand" />
                Twiggy Genie
              </h1>
              <p className="text-[11px] text-ink-muted">
                {user
                  ? `${user.city} · ${user.diet} · ${
                      user.allergens.length ? `No ${user.allergens.join(", ")}` : "No allergens"
                    }`
                  : "Sign in to activate personalized safety guardrails"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user && <NotificationBell />}
            <VoiceHeaderControls
              language={voice.language}
              onLanguageChange={voice.setLanguage}
              muted={voice.muted}
              onToggleMute={voice.toggleMute}
              speaking={voice.speaking}
              onStopSpeaking={voice.stopSpeaking}
              hasVoiceForLanguage={voice.hasVoiceForLanguage}
            />
            <button
              onClick={() => setMobileCartOpen(true)}
              className="flex items-center gap-1.5 rounded-full border border-line bg-cream px-3 py-1.5 text-xs font-semibold text-ink xl:hidden"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-brand" />
              <span>{cart.item_count}</span>
            </button>
          </div>
        </header>

        {/* Banner if LLM key is not configured */}
        {llmConfigured === false && (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>LLM_API_KEY</strong> is not set in <code>.env</code> yet. Configure Gemini or
              OpenAI in <code>.env</code> for live AI chat — meanwhile{" "}
              <Link href="/restaurants" className="font-semibold underline">
                Explore Restaurants
              </Link>
              , Cart, Checkout & Order Tracking are 100% live!
            </span>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          {!user ? (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center rounded-3xl border border-line bg-white p-8 text-center shadow-card mt-12">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-brand-accent">
                <ShieldCheck className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-xl font-bold text-ink">Sign in to chat with Genie</h2>
              <p className="mt-2 text-sm text-ink-muted">
                Every Genie session uses an authenticated Bearer token connected directly to the
                Twiggy MCP Server so your diet and allergens are strictly enforced.
              </p>
              <div className="mt-6 flex gap-3">
                <Link
                  href="/auth"
                  className="rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-dark"
                >
                  Sign up / Sign in
                </Link>
                <Link
                  href="/restaurants"
                  className="rounded-full border border-line bg-cream px-5 py-2.5 text-sm font-semibold text-ink hover:border-brand/40"
                >
                  Browse menus
                </Link>
              </div>
            </div>
          ) : messages.length === 0 && !streaming ? (
            <div className="mx-auto max-w-2xl pt-8 sm:pt-14">
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand text-brand-accent shadow-soft">
                <Sparkles className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                Hi {user.full_name.split(" ")[0]}, what are you craving?
              </h2>
              <p className="mt-2 text-sm text-ink-muted">
                I search {user.city} kitchens via MCP, filter out restricted ingredients automatically,
                and always show a preview before placing any order.
              </p>

              <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => sendMessage(s)}
                    className="rounded-2xl border border-line bg-white p-3.5 text-left text-xs font-medium text-ink shadow-soft transition hover:border-brand/40 hover:bg-brand-accent-soft/30"
                  >
                    &ldquo;{s}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.map((m) => (
                <div key={m.id}>
                  {m.role === "event" ? (
                    <div className="mx-auto max-w-md rounded-full border border-brand/20 bg-brand-accent-soft/70 px-4 py-1.5 text-center text-[11px] font-medium text-brand">
                      {m.content}
                    </div>
                  ) : m.role === "user" ? (
                    <div className="flex justify-end">
                      <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-brand px-4 py-2.5 text-sm text-white shadow-soft">
                        {m.content}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-accent">
                        <Sparkles className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        {m.tool_traces && m.tool_traces.length > 0 && (
                          <ToolTracePanel traces={m.tool_traces} />
                        )}
                        <div className="rounded-2xl rounded-tl-sm border border-line bg-white px-4 py-3 text-sm leading-relaxed text-ink shadow-soft whitespace-pre-wrap">
                          {m.content}
                        </div>
                        {voice.ttsSupported && (
                          <MessageVoiceBar
                            isActive={voice.activeMessageId === m.id}
                            speaking={voice.speaking}
                            paused={voice.paused}
                            muted={voice.muted}
                            onPlay={() => voice.speak(m.content, m.id)}
                            onPause={voice.pauseSpeaking}
                            onResume={voice.resumeSpeaking}
                            onStop={voice.stopSpeaking}
                          />
                        )}
                        {m.metadata_json?.recommendations &&
                          m.metadata_json.recommendations.length > 0 && (
                            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                              {m.metadata_json.recommendations.map((d) => (
                                <DishCard
                                  key={d.id}
                                  dish={d}
                                  compact
                                  onAdd={addDishToCart}
                                />
                              ))}
                            </div>
                          )}
                        {m.metadata_json?.order_preview && (
                          <div className="max-w-md">
                            <OrderPreviewCard preview={m.metadata_json.order_preview} />
                          </div>
                        )}
                        {m.metadata_json?.placed_order && (
                          <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900">
                            Order {m.metadata_json.placed_order.order_id} placed ·{" "}
                            <Link
                              href={`/orders?id=${m.metadata_json.placed_order.order_id}`}
                              className="underline"
                            >
                              Track Live
                            </Link>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {streaming && (
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-accent">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    {streamTraces.length > 0 && <ToolTracePanel traces={streamTraces} />}
                    <div className="rounded-2xl rounded-tl-sm border border-line bg-white px-4 py-3 text-sm leading-relaxed text-ink shadow-soft whitespace-pre-wrap">
                      {streamText ? (
                        streamText
                      ) : (
                        <span className="inline-flex items-center gap-2 text-xs font-medium text-ink-muted">
                          <span className="inline-flex items-center gap-1">
                            <span className="typing-dot h-2 w-2 rounded-full bg-brand" />
                            <span className="typing-dot h-2 w-2 rounded-full bg-brand" />
                            <span className="typing-dot h-2 w-2 rounded-full bg-brand" />
                          </span>
                          <span>{streamStatus || "Working on your request…"}</span>
                        </span>
                      )}
                    </div>
                    {streamRecs.length > 0 && (
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {streamRecs.map((d) => (
                          <DishCard key={d.id} dish={d} compact onAdd={addDishToCart} />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Input Composer with Voice Input */}
        {user && (
          <div className="border-t border-line bg-white px-4 py-3 sm:px-6">
            {voice.listening && (
              <ListeningBanner
                interim={voice.interimTranscript}
                language={voice.language}
                onStop={voice.stopListening}
              />
            )}
            {voice.error && (
              <div className="mx-auto mb-2 flex max-w-3xl items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
                <span>{voice.error}</span>
                <button
                  type="button"
                  onClick={voice.clearError}
                  className="text-amber-700 hover:text-amber-950"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (voice.listening) voice.stopListening();
                sendMessage();
              }}
              className="mx-auto flex max-w-3xl items-center gap-2 rounded-full border border-line bg-cream/60 px-3 py-1.5 transition focus-within:border-brand focus-within:bg-white"
            >
              <MicButton
                listening={voice.listening}
                supported={voice.sttSupported}
                denied={voice.permission === "denied"}
                disabled={streaming}
                onClick={voice.listening ? voice.stopListening : voice.startListening}
              />
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  voice.listening
                    ? "Listening... edit text before sending"
                    : "Ask or speak to Genie (e.g., 'two masala dosas under ₹300')..."
                }
                disabled={streaming}
                className="flex-1 bg-transparent py-2 text-sm text-ink placeholder:text-ink-muted outline-none"
              />
              <button
                type="submit"
                disabled={streaming || !input.trim()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-brand-accent transition hover:bg-brand-dark disabled:opacity-40"
                aria-label="Send message"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        )}
      </main>

      {/* Desktop Right Cart Sidebar */}
      <aside className="hidden w-80 shrink-0 border-l border-line xl:block">
        <CartPanel
          onOrderPlaced={(o) =>
            setMessages((prev) => [
              ...prev,
              {
                id: `placed-${o.order_id}`,
                conversation_id: activeConvId || "live",
                role: "event",
                content: `Order ${o.order_id} placed at ${o.restaurant_name} — ETA ~${o.eta_minutes} min.`,
                tool_traces: [],
                metadata_json: {},
                created_at: new Date().toISOString(),
              },
            ])
          }
        />
      </aside>

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div
          className="fixed inset-0 z-[1090] flex justify-end xl:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Live cart drawer"
        >
          <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setMobileCartOpen(false)} />
          <aside className="relative z-[1100] h-full w-[340px] max-w-[90vw] border-l border-line bg-white shadow-2xl">
            <CartPanel onClose={() => setMobileCartOpen(false)} />
          </aside>
        </div>
      )}
    </div>
  );
}

export default function ChatPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center bg-cream text-sm text-ink-muted">
          Loading Twiggy Genie...
        </div>
      }
    >
      <ChatWorkspaceInner />
    </Suspense>
  );
}
