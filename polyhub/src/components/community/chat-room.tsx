"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, Flag, Send, Trash2, Users } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { ReportButton } from "@/components/resources/report-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { randomId } from "@/lib/random-id";
import { createClient } from "@/lib/supabase/client";
import type { ChatMessage, DiscussionGroup } from "@/lib/types";
import { cn, friendlyError, formatDateTime, timeAgo } from "@/lib/utils";

type Message = ChatMessage & { pending?: boolean };

export function ChatRoom({
  group,
  initialMessages,
  blockedIds,
}: {
  group: DiscussionGroup;
  initialMessages: ChatMessage[];
  blockedIds: string[];
}) {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [online, setOnline] = useState(1);
  const [typing, setTyping] = useState<string[]>([]);
  const [blocked, setBlocked] = useState(() => new Set(blockedIds));
  const [connected, setConnected] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const typingTimers = useRef(new Map<string, number>());
  const lastTypingSent = useRef(0);
  // Presence key is random: other members only see how many are online, not who.
  // A lazy state initialiser creates it once, without reading a ref while rendering.
  const [sessionKey] = useState(randomId);

  const visible = useMemo(
    () => messages.filter((message) => !message.is_hidden && !blocked.has(message.user_id)),
    [messages, blocked],
  );

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    bottomRef.current?.scrollIntoView({ behavior, block: "end" });
  }, []);

  useEffect(() => scrollToBottom("auto"), [scrollToBottom]);

  const loadAuthor = useCallback(
    async (userId: string) => {
      const { data } = await supabase.from("profiles").select("id, username, display_name").eq("id", userId).maybeSingle();
      return data ?? null;
    },
    [supabase],
  );

  useEffect(() => {
    const channel = supabase.channel(`room:${group.id}`, {
      config: { presence: { key: sessionKey }, broadcast: { self: false } },
    });

    channel
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "chat_messages", filter: `group_id=eq.${group.id}` },
        async (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as ChatMessage;
            const author = await loadAuthor(row.user_id);
            setMessages((current) => {
              if (current.some((message) => message.id === row.id)) {
                return current.map((message) => (message.id === row.id ? { ...row, author, pending: false } : message));
              }
              return [...current, { ...row, author }];
            });
          } else if (payload.eventType === "UPDATE") {
            const row = payload.new as ChatMessage;
            setMessages((current) =>
              current.map((message) => (message.id === row.id ? { ...message, is_hidden: row.is_hidden } : message)),
            );
          } else if (payload.eventType === "DELETE") {
            const row = payload.old as { id: string };
            setMessages((current) => current.filter((message) => message.id !== row.id));
          }
        },
      )
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const name = String(payload?.name ?? "Someone");
        setTyping((current) => (current.includes(name) ? current : [...current, name]));
        const existing = typingTimers.current.get(name);
        if (existing) window.clearTimeout(existing);
        typingTimers.current.set(
          name,
          window.setTimeout(() => {
            setTyping((current) => current.filter((item) => item !== name));
            typingTimers.current.delete(name);
          }, 2600),
        );
      })
      .on("presence", { event: "sync" }, () => {
        setOnline(Object.keys(channel.presenceState()).length);
      })
      .subscribe(async (status) => {
        setConnected(status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") {
          await channel.track({ at: Date.now() });
        }
      });

    return () => {
      typingTimers.current.forEach((timer) => window.clearTimeout(timer));
      typingTimers.current.clear();
      void supabase.removeChannel(channel);
    };
  }, [group.id, supabase, loadAuthor, sessionKey]);

  function notifyTyping() {
    const now = Date.now();
    if (now - lastTypingSent.current < 1800) return;
    lastTypingSent.current = now;
    const channel = supabase.getChannels().find((item) => item.topic === `realtime:room:${group.id}`);
    void channel?.send({
      type: "broadcast",
      event: "typing",
      payload: { name: profile?.display_name ?? "Someone" },
    });
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || !user || sending) return;
    setSending(true);
    setDraft("");
    const optimistic: Message = {
      id: `temp-${Date.now()}`,
      group_id: group.id,
      user_id: user.id,
      content,
      created_at: new Date().toISOString(),
      is_hidden: false,
      hidden_reason: null,
      author: profile ? { id: profile.id, username: profile.username, display_name: profile.display_name } : null,
      pending: true,
    };
    setMessages((current) => [...current, optimistic]);

    const { data, error } = await supabase
      .from("chat_messages")
      .insert({ group_id: group.id, user_id: user.id, content })
      .select("*, author:profiles!chat_messages_user_id_fkey(id, username, display_name)")
      .single();

    if (error || !data) {
      setMessages((current) => current.filter((message) => message.id !== optimistic.id));
      setDraft(content);
      toast({ title: "Message not sent", description: friendlyError(error), variant: "error" });
    } else {
      const saved = data as unknown as ChatMessage;
      setMessages((current) => {
        const withoutTemp = current.filter((message) => message.id !== optimistic.id && message.id !== saved.id);
        return [...withoutTemp, saved].sort((a, b) => a.created_at.localeCompare(b.created_at));
      });
    }
    setSending(false);
  }

  async function remove(messageId: string) {
    const { error } = await supabase.from("chat_messages").delete().eq("id", messageId);
    if (error) {
      toast({ title: "Could not delete the message", description: friendlyError(error), variant: "error" });
      return;
    }
    setMessages((current) => current.filter((message) => message.id !== messageId));
  }

  async function block(userId: string, name: string) {
    if (!user) return;
    const { error } = await supabase.from("blocked_users").insert({ blocker_id: user.id, blocked_id: userId });
    if (error) {
      toast({ title: "Could not block this user", description: friendlyError(error), variant: "error" });
      return;
    }
    setBlocked((current) => new Set(current).add(userId));
    toast({
      title: `${name} blocked`,
      description: "Their messages are hidden for you. You can unblock them in account settings.",
      variant: "success",
    });
  }

  return (
    <div className="flex h-[calc(100vh-10rem)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-ink">{group.name}</h1>
          <p className="truncate text-xs text-muted">{group.description || "Public discussion room"}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={connected ? "success" : "neutral"}>
            <Users className="h-3 w-3" />
            {online} online
          </Badge>
          <span className={cn("h-2 w-2 rounded-full", connected ? "bg-success" : "bg-muted")} aria-hidden="true" />
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4" role="log" aria-live="polite" aria-label="Chat messages">
        {visible.length === 0 && (
          <p className="py-16 text-center text-sm text-muted">No messages yet. Say hello and start the discussion.</p>
        )}
        {visible.map((message) => {
          const mine = message.user_id === user?.id;
          const name = message.author?.display_name ?? "Student";
          return (
            <div key={message.id} className={cn("group flex gap-3", mine && "flex-row-reverse")}>
              <Avatar name={name} size="sm" className="mt-0.5" />
              <div className={cn("max-w-[78%]", mine && "text-right")}>
                <div className={cn("flex items-center gap-2 text-xs text-muted", mine && "flex-row-reverse")}>
                  <span className="font-medium text-ink/80">{mine ? "You" : name}</span>
                  <time dateTime={message.created_at} title={formatDateTime(message.created_at)}>
                    {timeAgo(message.created_at)}
                  </time>
                  {message.pending && <Spinner className="h-3 w-3" />}
                </div>
                <div
                  className={cn(
                    "mt-1 inline-block rounded-2xl px-3.5 py-2 text-left text-sm leading-relaxed break-words whitespace-pre-wrap",
                    mine ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink",
                    message.pending && "opacity-70",
                  )}
                >
                  {message.content}
                </div>
                {!message.pending && (
                  <div className={cn("mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100", mine && "justify-end")}>
                    {mine ? (
                      <button
                        type="button"
                        onClick={() => void remove(message.id)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted hover:text-danger"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    ) : (
                      <>
                        <ReportButton
                          targetType="chat_message"
                          targetId={message.id}
                          variant="ghost"
                          size="sm"
                          label="Report"
                          className="h-7 px-2 text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => void block(message.user_id, name)}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted hover:text-danger"
                        >
                          <Ban className="h-3 w-3" /> Block
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div className="border-t border-line px-4 py-3">
        <div className="h-5 text-xs text-muted" aria-live="polite">
          {typing.length > 0 && `${typing.slice(0, 2).join(", ")}${typing.length > 2 ? " and others" : ""} typing…`}
        </div>
        <form onSubmit={(event) => void send(event)} className="flex items-end gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <textarea
            id="chat-input"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              notifyTyping();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send(event);
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"
            className="field max-h-32 min-h-[42px] flex-1 resize-none py-2.5"
          />
          <Button type="submit" disabled={!draft.trim() || sending} aria-label="Send message">
            <Send className="h-4 w-4" />
            Send
          </Button>
        </form>
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
          <Flag className="h-3 w-3" /> Be respectful. Messages with several reports are hidden automatically. New accounts
          cannot post links during their first day.
        </p>
      </div>
    </div>
  );
}
