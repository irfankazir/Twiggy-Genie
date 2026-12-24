"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  CheckCheck,
  ChefHat,
  CheckCircle2,
  CreditCard,
  PackageCheck,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  Truck,
  XCircle,
  AlertTriangle,
  Wifi,
  WifiOff,
} from "lucide-react";
import { API_BASE, getStoredToken, notificationsApi } from "@/lib/api";
import { useApp } from "@/components/AppProvider";
import type { AppNotification } from "@/types";
import { cn } from "@/lib/utils";

export function getNotificationIcon(type: string) {
  switch (type) {
    case "order_placed":
      return { Icon: ShoppingBag, bg: "bg-brand-accent-soft", fg: "text-brand" };
    case "order_accepted":
      return { Icon: CheckCircle2, bg: "bg-emerald-50", fg: "text-emerald-700" };
    case "order_preparing":
      return { Icon: ChefHat, bg: "bg-amber-50", fg: "text-amber-700" };
    case "order_out_for_delivery":
      return { Icon: Truck, bg: "bg-sky-50", fg: "text-sky-700" };
    case "order_delivered":
      return { Icon: PackageCheck, bg: "bg-emerald-100", fg: "text-emerald-800" };
    case "order_cancelled":
      return { Icon: XCircle, bg: "bg-red-50", fg: "text-red-700" };
    case "payment_success":
      return { Icon: CreditCard, bg: "bg-emerald-50", fg: "text-emerald-700" };
    case "payment_failed":
      return { Icon: AlertTriangle, bg: "bg-red-50", fg: "text-red-700" };
    case "refund_initiated":
    case "refund_completed":
      return { Icon: RotateCcw, bg: "bg-indigo-50", fg: "text-indigo-700" };
    case "promo":
      return { Icon: Sparkles, bg: "bg-brand-accent-soft", fg: "text-brand" };
    default:
      return { Icon: Bell, bg: "bg-cream", fg: "text-ink" };
  }
}

export function formatRelativeTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function NotificationBell() {
  const { user, showToast } = useApp();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [liveMode, setLiveMode] = useState<"sse" | "reconnecting" | "polling" | "off">("off");
  const containerRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const fetchNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const data = await notificationsApi.list({ limit: 20 });
      seenIdsRef.current = new Set(data.notifications.map((n) => n.notification_id));
      setItems(data.notifications);
      setUnreadCount(data.unread_count);
    } catch {
      // ignore transient network errors
    }
  }, [user]);

  const fetchUnreadOnly = useCallback(async () => {
    if (!user) return;
    try {
      const data = await notificationsApi.unreadCount();
      setUnreadCount(data.unread_count);
    } catch {
      // ignore
    }
  }, [user]);

  // Initial fetch
  useEffect(() => {
    if (!user) {
      setItems([]);
      setUnreadCount(0);
      setLiveMode("off");
      return;
    }
    setLoading(true);
    fetchNotifications().finally(() => setLoading(false));
  }, [user, fetchNotifications]);

  // SSE live connection with auto-reconnect + polling fallback
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let controller: AbortController | null = null;
    let retryDelay = 2000;

    const startPollingFallback = () => {
      if (pollTimer) return;
      setLiveMode("polling");
      pollTimer = setInterval(() => {
        fetchUnreadOnly();
        if (openRef.current) fetchNotifications();
      }, 15000);
    };

    const stopPollingFallback = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const connect = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await fetch(`${API_BASE}/api/notifications/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          startPollingFallback();
          if (!cancelled) {
            reconnectTimer = setTimeout(connect, retryDelay);
            retryDelay = Math.min(retryDelay * 1.8, 30000);
          }
          return;
        }
        stopPollingFallback();
        setLiveMode("sse");
        retryDelay = 2000;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() || "";
          for (const block of blocks) {
            if (!block.includes("event: notification")) continue;
            const dataLine = block.split(/\r?\n/).find((l) => l.startsWith("data:"));
            if (!dataLine) continue;
            try {
              const notif = JSON.parse(dataLine.slice(5).trim()) as AppNotification;
              if (seenIdsRef.current.has(notif.notification_id)) continue;
              seenIdsRef.current.add(notif.notification_id);
              setItems((prev) => {
                if (prev.some((x) => x.notification_id === notif.notification_id)) return prev;
                return [notif, ...prev].slice(0, 30);
              });
              if (!notif.is_read) {
                setUnreadCount((c) => c + 1);
              }
              showToast(`${notif.title}: ${notif.message}`, "info");
            } catch {
              // ignore malformed chunk
            }
          }
        }
      } catch {
        // aborted or disconnected
      }
      if (!cancelled) {
        setLiveMode("reconnecting");
        startPollingFallback();
        reconnectTimer = setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 1.8, 30000);
      }
    };

    connect();

    return () => {
      cancelled = true;
      controller?.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopPollingFallback();
    };
  }, [user, fetchUnreadOnly, fetchNotifications, showToast]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!user) return null;

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) fetchNotifications();
  };

  const handleMarkRead = async (n: AppNotification) => {
    if (n.is_read) return;
    try {
      const res = await notificationsApi.markRead(n.notification_id);
      setItems((prev) =>
        prev.map((x) => (x.notification_id === n.notification_id ? res.notification : x))
      );
      setUnreadCount(res.unread_count);
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
      setUnreadCount(0);
    } catch {
      showToast("Could not mark notifications as read.", "error");
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
        aria-expanded={open}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white text-ink transition hover:border-brand/40 hover:bg-brand-accent-soft/40"
      >
        <Bell className="h-4 w-4 text-brand" />
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -right-1 -top-1 flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white shadow-sm"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications panel"
          className="fixed inset-x-3 top-16 z-50 rounded-3xl border border-line bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-[380px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-ink">Notifications</h2>
              <span
                title={
                  liveMode === "sse"
                    ? "Live SSE connected"
                    : liveMode === "reconnecting"
                    ? "Reconnecting to live stream..."
                    : "Polling fallback active"
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                  liveMode === "sse"
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-amber-50 text-amber-700"
                )}
              >
                {liveMode === "sse" ? <Wifi className="h-2.5 w-2.5" /> : <WifiOff className="h-2.5 w-2.5" />}
                {liveMode === "sse" ? "Live" : liveMode === "reconnecting" ? "Reconnecting" : "Sync"}
              </span>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand hover:underline"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {/* List */}
          <div className="max-h-[60vh] overflow-y-auto sm:max-h-[400px]">
            {loading && items.length === 0 ? (
              <div className="space-y-3 p-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-2xl bg-cream" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cream text-ink-muted">
                  <Bell className="h-5 w-5" />
                </span>
                <p className="mt-3 text-sm font-semibold text-ink">No notifications yet</p>
                <p className="mt-1 text-xs text-ink-muted">
                  Real-time order updates, payment receipts, and status changes appear here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {items.map((n) => {
                  const { Icon, bg, fg } = getNotificationIcon(n.notification_type);
                  const href = n.order_id ? `/orders?id=${encodeURIComponent(n.order_id)}` : "/notifications";
                  return (
                    <li key={n.notification_id}>
                      <Link
                        href={href}
                        onClick={() => {
                          handleMarkRead(n);
                          setOpen(false);
                        }}
                        className={cn(
                          "flex items-start gap-3 px-4 py-3 transition hover:bg-cream/60",
                          !n.is_read && "bg-brand-accent-soft/25"
                        )}
                      >
                        <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", bg, fg)}>
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className={cn("text-xs text-ink", !n.is_read ? "font-bold" : "font-semibold")}>
                              {n.title}
                            </p>
                            {!n.is_read && (
                              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />
                            )}
                          </div>
                          <p className="mt-0.5 text-xs leading-snug text-ink-muted">{n.message}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
                            {n.restaurant_name && (
                              <span className="font-medium text-ink">{n.restaurant_name}</span>
                            )}
                            {n.order_id && <span>· {n.order_id}</span>}
                            <span>· {formatRelativeTime(n.created_at)}</span>
                          </div>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="font-semibold text-brand hover:underline"
            >
              View all notifications
            </Link>
            <Link
              href="/profile#notifications"
              onClick={() => setOpen(false)}
              className="text-ink-muted hover:text-ink"
            >
              Preferences
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
