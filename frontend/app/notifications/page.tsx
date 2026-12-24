"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bell, Check, CheckCheck, RefreshCw, Settings, Wifi, WifiOff } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { useApp } from "@/components/AppProvider";
import { formatRelativeTime, getNotificationIcon } from "@/components/NotificationBell";
import { API_BASE, getStoredToken, notificationsApi } from "@/lib/api";
import type { AppNotification } from "@/types";
import { cn } from "@/lib/utils";

type FilterKey = "all" | "unread" | "orders" | "payments" | "promos";

const PAGE_SIZE = 25;

const FILTER_TABS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "orders", label: "Orders" },
  { key: "payments", label: "Payments & Refunds" },
  { key: "promos", label: "Offers" },
];

export default function NotificationsPage() {
  const { user, loadingAuth, showToast } = useApp();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liveMode, setLiveMode] = useState<"sse" | "reconnecting" | "off">("off");
  const seenIdsRef = useRef<Set<string>>(new Set());

  const load = useCallback(
    async (offset = 0, append = false) => {
      if (!user) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const data = await notificationsApi.list({
          unreadOnly: filter === "unread",
          limit: PAGE_SIZE,
          offset,
        });
        setUnreadCount(data.unread_count);
        setHasMore(data.notifications.length === PAGE_SIZE);
        setItems((prev) => {
          const merged = append ? [...prev] : [];
          const seen = new Set(merged.map((x) => x.notification_id));
          for (const n of data.notifications) {
            if (!seen.has(n.notification_id)) {
              merged.push(n);
              seen.add(n.notification_id);
            }
          }
          seenIdsRef.current = seen;
          return merged;
        });
      } catch {
        setError("Failed to load notifications. Please try again.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [user, filter]
  );

  useEffect(() => {
    if (user) load(0, false);
    else if (!loadingAuth) setLoading(false);
  }, [user, loadingAuth, load]);

  // Real-time SSE updates with deduplication
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    let retryDelay = 2000;

    const connect = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await fetch(`${API_BASE}/api/notifications/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          setLiveMode("reconnecting");
          if (!cancelled) {
            reconnectTimer = setTimeout(connect, retryDelay);
            retryDelay = Math.min(retryDelay * 1.8, 30000);
          }
          return;
        }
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
              setItems((prev) =>
                prev.some((x) => x.notification_id === notif.notification_id)
                  ? prev
                  : [notif, ...prev]
              );
              if (!notif.is_read) setUnreadCount((c) => c + 1);
            } catch {
              // ignore malformed event
            }
          }
        }
      } catch {
        // aborted or disconnected
      }
      if (!cancelled) {
        setLiveMode("reconnecting");
        reconnectTimer = setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 1.8, 30000);
      }
    };

    connect();
    return () => {
      cancelled = true;
      controller?.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [user]);

  const filteredItems = useMemo(() => {
    return items.filter((n) => {
      if (filter === "orders") return n.notification_type.startsWith("order_");
      if (filter === "payments")
        return (
          n.notification_type.startsWith("payment_") ||
          n.notification_type.startsWith("refund_")
        );
      if (filter === "promos") return n.notification_type === "promo";
      return true;
    });
  }, [items, filter]);

  const handleMarkRead = async (n: AppNotification) => {
    if (n.is_read) return;
    try {
      const res = await notificationsApi.markRead(n.notification_id);
      setItems((prev) =>
        filter === "unread"
          ? prev.filter((x) => x.notification_id !== n.notification_id)
          : prev.map((x) => (x.notification_id === n.notification_id ? res.notification : x))
      );
      setUnreadCount(res.unread_count);
    } catch {
      showToast("Could not mark notification as read.", "error");
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      setItems((prev) => (filter === "unread" ? [] : prev.map((x) => ({ ...x, is_read: true }))));
      setUnreadCount(0);
      showToast("All notifications marked as read.", "success");
    } catch {
      showToast("Could not mark all notifications as read.", "error");
    }
  };

  return (
    <div className="min-h-screen bg-cream">
      <Navbar />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-3xl font-bold tracking-tight text-ink">Notifications</h1>
              {user && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold",
                    liveMode === "sse"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-amber-50 text-amber-700"
                  )}
                >
                  {liveMode === "sse" ? (
                    <Wifi className="h-3 w-3" />
                  ) : (
                    <WifiOff className="h-3 w-3" />
                  )}
                  {liveMode === "sse" ? "Live" : "Reconnecting"}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-ink-muted">
              Real-time order progress, payment confirmations, refunds, and offers.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user && (
              <button
                type="button"
                onClick={() => load(0, false)}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-xs font-semibold text-ink hover:border-brand/40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            )}
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-dark"
              >
                <CheckCheck className="h-3.5 w-3.5 text-brand-accent" />
                Mark all read ({unreadCount})
              </button>
            )}
            <Link
              href="/profile#notifications"
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink hover:border-brand/40"
            >
              <Settings className="h-3.5 w-3.5 text-brand" />
              Preferences
            </Link>
          </div>
        </div>

        {!user && !loadingAuth ? (
          <div className="mt-8 rounded-3xl border border-line bg-white p-10 text-center shadow-soft">
            <p className="text-sm text-ink-muted">Sign in to view your live notifications.</p>
            <Link
              href="/auth"
              className="mt-4 inline-flex rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white"
            >
              Sign in / Sign up
            </Link>
          </div>
        ) : (
          <>
            <div className="mt-6 flex flex-wrap items-center gap-2">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={cn(
                    "rounded-full px-4 py-1.5 text-xs font-semibold transition",
                    filter === tab.key
                      ? "bg-brand text-white"
                      : "border border-line bg-white text-ink-muted hover:text-ink"
                  )}
                >
                  {tab.label}
                  {tab.key === "unread" && unreadCount > 0 ? ` (${unreadCount})` : ""}
                </button>
              ))}
            </div>

            {error && (
              <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {error}
              </div>
            )}

            <div className="mt-4 overflow-hidden rounded-3xl border border-line bg-white shadow-soft">
              {loading ? (
                <div className="space-y-3 p-6">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-16 animate-pulse rounded-2xl bg-cream" />
                  ))}
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cream text-ink-muted">
                    <Bell className="h-6 w-6" />
                  </span>
                  <p className="mt-3 text-sm font-semibold text-ink">
                    {filter === "unread" ? "You're all caught up!" : "No notifications yet"}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {filter === "unread"
                      ? "No unread order or payment alerts."
                      : "Genuine order, payment, refund, and offer alerts appear here."}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {filteredItems.map((n) => {
                    const { Icon, bg, fg } = getNotificationIcon(n.notification_type);
                    const href = n.order_id
                      ? `/orders?id=${encodeURIComponent(n.order_id)}`
                      : undefined;
                    return (
                      <li
                        key={n.notification_id}
                        className={cn(
                          "flex items-start gap-4 px-5 py-4 transition hover:bg-cream/60",
                          !n.is_read && "bg-brand-accent-soft/25"
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl",
                            bg,
                            fg
                          )}
                        >
                          <Icon className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          {href ? (
                            <Link
                              href={href}
                              onClick={() => handleMarkRead(n)}
                              className="block"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p
                                  className={cn(
                                    "text-sm text-ink",
                                    !n.is_read ? "font-bold" : "font-semibold"
                                  )}
                                >
                                  {n.title}
                                </p>
                                <span className="shrink-0 text-[11px] text-ink-muted">
                                  {formatRelativeTime(n.created_at)}
                                </span>
                              </div>
                              <p className="mt-0.5 text-sm text-ink-muted">{n.message}</p>
                            </Link>
                          ) : (
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <p
                                  className={cn(
                                    "text-sm text-ink",
                                    !n.is_read ? "font-bold" : "font-semibold"
                                  )}
                                >
                                  {n.title}
                                </p>
                                <span className="shrink-0 text-[11px] text-ink-muted">
                                  {formatRelativeTime(n.created_at)}
                                </span>
                              </div>
                              <p className="mt-0.5 text-sm text-ink-muted">{n.message}</p>
                            </div>
                          )}

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                              {n.restaurant_name && (
                                <span className="font-medium text-ink">{n.restaurant_name}</span>
                              )}
                              {n.order_id && (
                                <span className="rounded-full bg-cream px-2 py-0.5 font-mono text-[10px] text-ink">
                                  {n.order_id}
                                </span>
                              )}
                              {n.order_status && (
                                <span className="rounded-full bg-brand-accent-soft px-2 py-0.5 text-[10px] font-semibold text-brand">
                                  {n.order_status.replaceAll("_", " ")}
                                </span>
                              )}
                              {!n.is_read && (
                                <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-semibold text-white">
                                  Unread
                                </span>
                              )}
                            </div>

                            {!n.is_read && (
                              <button
                                type="button"
                                onClick={() => handleMarkRead(n)}
                                className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-0.5 text-[10px] font-semibold text-brand hover:border-brand/40"
                              >
                                <Check className="h-3 w-3" />
                                Mark read
                              </button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {hasMore && !loading && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => load(items.length, true)}
                  className="rounded-full border border-line bg-white px-5 py-2 text-xs font-semibold text-ink hover:border-brand/40 disabled:opacity-50"
                >
                  {loadingMore ? "Loading..." : "Load more notifications"}
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
