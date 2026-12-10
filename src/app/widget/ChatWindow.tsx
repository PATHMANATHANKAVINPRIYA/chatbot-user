"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

type Msg = {
  id: number;
  role: "user" | "bot";
  text: string;
  sourceTitle?: string;
  suggestions?: string[];
  askFeedback?: boolean;
};
type BusinessHours = { timezone: string; days: number[]; start: number; end: number };
type Config = {
  botName: string;
  primaryColor: string;
  welcomeMessages: string[];
  quickReplies: string[];
  inactivityMessage: string;
  inactivitySeconds: number;
  helpfulPrompt: string;
  businessHours?: BusinessHours;
  afterHoursMessage: string;
  escalationMessage: string;
  escalateAfterFallbacks: number;
  supportPhone?: string;
};

type ContactType = "email" | "phone";
type UserProfile = { name: string; contactType: ContactType; contact: string };

let nextId = 1;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ACCENT = "#00ac54";
const PROFILE_KEY = "chat_user_profile";

function loadProfile(vendorId: string): UserProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(`${PROFILE_KEY}:${vendorId}`);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<UserProfile>;
    if (
      (p.contactType === "email" || p.contactType === "phone") &&
      typeof p.contact === "string" &&
      p.contact &&
      typeof p.name === "string" &&
      p.name
    ) {
      return { name: p.name, contactType: p.contactType, contact: p.contact };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function saveProfile(vendorId: string, profile: UserProfile) {
  sessionStorage.setItem(`${PROFILE_KEY}:${vendorId}`, JSON.stringify(profile));
}

function validateContact(type: ContactType, value: string): string | null {
  const v = value.trim();
  if (!v) return type === "email" ? "Email is required." : "Phone number is required.";
  if (type === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Please enter a valid email address.";
  } else {
    const digits = v.replace(/[\s\-()+]/g, "");
    if (!/^\+?\d{7,15}$/.test(digits)) return "Please enter a valid phone number (7-15 digits).";
  }
  return null;
}

function validateName(value: string): string | null {
  const v = value.trim();
  if (!v) return "Name is required.";
  if (v.length < 2) return "Name must be at least 2 characters.";
  if (v.length > 60) return "Name is too long.";
  if (!/^[\p{L}\p{M}' .-]+$/u.test(v)) return "Name can contain letters, spaces, . ' - only.";
  return null;
}

// true when the vendor's team is working right now (in the vendor's timezone)
function isOpenNow(h?: BusinessHours) {
  if (!h) return true;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: h.timezone,
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    parts.find((p) => p.type === "weekday")!.value
  );
  const hour = Number(parts.find((p) => p.type === "hour")!.value);
  return h.days.includes(day) && hour >= h.start && hour < h.end;
}

// renders **bold** text and links safely
function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        }
        if (/^https?:\/\//.test(part)) {
          const match = part.match(/^(https?:\/\/[^\s)]+?)([.,;:!?]+)?$/);
          const href = match?.[1] ?? part;
          const trailing = match?.[2] ?? "";
          return (
            <span key={i}>
              <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {href}
              </a>
              {trailing}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

export default function ChatWindow() {
  const vendorId = useSearchParams().get("vendorId") || "default";
  const [config, setConfig] = useState<Config | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);

  // Onboarding
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [onboardingStep, setOnboardingStep] = useState<"contact" | "name" | "done">("contact");
  const [contactType, setContactType] = useState<ContactType>("email");
  const [contactValue, setContactValue] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);
  const [nameValue, setNameValue] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [draftContact, setDraftContact] = useState<{ type: ContactType; value: string } | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const nudged = useRef(false);
  const fallbacks = useRef(0);
  const openedRef = useRef(false);

  const addBot = (m: Omit<Msg, "id" | "role">) =>
    setMessages((prev) => [...prev, { id: nextId++, role: "bot", ...m }]);

  // Load config + decide onboarding
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cfg: Config = await fetch(`/api/config?vendorId=${encodeURIComponent(vendorId)}`).then((r) => r.json());
      if (cancelled) return;
      setConfig(cfg);

      const existing = loadProfile(vendorId);
      if (existing) {
        setProfile(existing);
        setOnboardingStep("done");
        // fall through to welcome sequence below via openedRef guard
      } else {
        // Start onboarding greeting
        setOnboardingStep("contact");
        setTyping(true);
        await sleep(500);
        if (cancelled) return;
        setTyping(false);
        addBot({ text: `Hello! 👋 Welcome to ${cfg.botName}.` });
        await sleep(300);
        if (cancelled) return;
        addBot({ text: "To get started, please share your contact details." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vendorId]);

  // Normal welcome sequence once onboarding is done
  useEffect(() => {
    if (!config || onboardingStep !== "done" || openedRef.current) return;
    let cancelled = false;
    openedRef.current = true;
    (async () => {
      const name = profile?.name;
      const opening = [...config.welcomeMessages];
      if (name) {
        opening[0] = `Hi ${name}! 👋 How can I help you today?`;
      }
      if (!isOpenNow(config.businessHours) && config.afterHoursMessage) opening.push(config.afterHoursMessage);
      for (let i = 0; i < opening.length; i++) {
        setTyping(true);
        await sleep(700);
        if (cancelled) return;
        setTyping(false);
        const isLast = i === opening.length - 1;
        addBot({ text: opening[i], suggestions: isLast ? config.quickReplies : undefined });
      }
    })();
    return () => {
      cancelled = true;
      openedRef.current = false;
    };
  }, [config, onboardingStep, profile]);

  // Auto scroll
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, typing, onboardingStep]);

  // Automated: inactivity message (sent once) - only after onboarding
  useEffect(() => {
    if (onboardingStep !== "done") return;
    const last = messages.at(-1);
    if (!config || nudged.current || !last || last.role !== "bot") return;
    const t = setTimeout(() => {
      nudged.current = true;
      addBot({ text: config.inactivityMessage });
    }, config.inactivitySeconds * 1000);
    return () => clearTimeout(t);
  }, [messages, config, onboardingStep]);

  async function send(text: string) {
    const msg = text.trim();
    if (!msg || typing || onboardingStep !== "done") return;
    setMessages((p) => [...p, { id: nextId++, role: "user", text: msg }]);
    setInput("");
    setTyping(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId,
          message: msg,
          user: profile ? { name: profile.name, contactType: profile.contactType, contact: profile.contact } : undefined,
        }),
      });
      const data = await res.json();
      await sleep(400);
      addBot({
        text: data.reply ?? "I'm having a little trouble right now. Please try again, or type \"talk to a human\" and our team will be happy to help.",
        sourceTitle: data.sourceTitle,
        suggestions: data.suggestions,
        askFeedback: data.askFeedback,
      });
      // Automated: escalation after several fallback replies in a row
      fallbacks.current = data.source === "fallback" ? fallbacks.current + 1 : 0;
      if (config && fallbacks.current >= config.escalateAfterFallbacks) {
        fallbacks.current = 0;
        await sleep(600);
        addBot({ text: config.escalationMessage, suggestions: config.quickReplies });
      }
    } catch {
      addBot({ text: "I couldn't connect right now. Please check your connection and try again — I'm here to help!" });
    } finally {
      setTyping(false);
    }
  }

  function handleContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    const err = validateContact(contactType, contactValue);
    if (err) {
      setContactError(err);
      return;
    }
    setContactError(null);
    const value = contactValue.trim();
    setDraftContact({ type: contactType, value });
    setMessages((p) => [
      ...p,
      { id: nextId++, role: "user", text: `${contactType === "email" ? "Email" : "Phone"}: ${value}` },
    ]);
    setOnboardingStep("name");
    // prompt for name
    setTimeout(() => {
      addBot({ text: "Thanks! What's your name?" });
    }, 200);
  }

  function handleNameSubmit(e: React.FormEvent) {
    e.preventDefault();
    const err = validateName(nameValue);
    if (err) {
      setNameError(err);
      return;
    }
    if (!draftContact) return;
    const name = nameValue.trim().replace(/\s+/g, " ");
    setNameError(null);
    const newProfile: UserProfile = {
      name,
      contactType: draftContact.type,
      contact: draftContact.value,
    };
    saveProfile(vendorId, newProfile);
    setProfile(newProfile);
    // Hide onboarding chats and start fresh conversation
    setMessages([]);
    setOnboardingStep("done");
  }

  // Automated: reply after "Did this answer your question?"
  function feedback(id: number, helpful: boolean) {
    setMessages((p) => p.map((m) => (m.id === id ? { ...m, askFeedback: false } : m)));
    addBot(
      helpful
        ? { text: "Great! 😊 Anything else I can help with?" }
        : {
            text: "No problem! I want to help you get the right answer. You can try asking in a different way, or tap the call icon at the top to connect with our team for more details.",
            suggestions: config?.quickReplies,
          }
    );
  }

  function closeChat() {
    if (window.parent !== window) {
      window.parent.postMessage("chatbot:close", "*");
    } else if (window.history.length > 1) {
      window.history.back();
    } else {
      window.location.href = "/";
    }
  }

  const color = config?.primaryColor ?? "#045da2";
  const gradient = `linear-gradient(135deg, ${color}, ${ACCENT})`;
  const lastId = messages.at(-1)?.id;
  const phone = config?.supportPhone?.trim();

  const showContactForm = onboardingStep === "contact" && !typing && messages.length > 0;
  const showNameForm = onboardingStep === "name" && !typing;

  return (
    <div className="flex h-dvh flex-col bg-white text-sm text-gray-900">
      {/* Header */}
      <div
        className="flex shrink-0 items-center justify-between px-4 py-3 text-white shadow-md"
        style={{ background: gradient }}
      >
        <div>
          <div className="font-semibold">{config?.botName ?? "Chat"}</div>
          <div className="text-xs opacity-90">
            {profile ? `Chatting as ${profile.name}` : "Usually replies instantly"}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {phone && (
            <a
              href={`tel:${phone.replace(/[^\d+]/g, "")}`}
              aria-label="Call support"
              title={`Call ${phone}`}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 transition hover:bg-white/25"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.15 12.81 19.79 19.79 0 0 1 1.08 4.16 2 2 0 0 1 3.06 2h3a2 2 0 0 1 2 1.72c.13 1 .37 1.98.72 2.92a2 2 0 0 1-.45 2.11L7.09 10a16 16 0 0 0 6.91 6.91l1.27-1.27a2 2 0 0 1 2.11-.45c.94.35 1.92.59 2.92.72A2 2 0 0 1 22 17.92z"
                  fill="currentColor"
                />
              </svg>
            </a>
          )}
          <button
            type="button"
            aria-label="Close chat"
            onClick={closeChat}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-lg leading-none transition hover:bg-white/25"
          >
            ×
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-gray-50 p-3">
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div className="max-w-[85%]">
              <div
                className={`whitespace-pre-wrap rounded-2xl px-3 py-2 shadow-sm ${
                  m.role === "user" ? "text-white" : "border border-gray-100 bg-white"
                }`}
                style={m.role === "user" ? { background: gradient } : undefined}
              >
                <RichText text={m.text} />
              </div>

              {m.askFeedback && (
                <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                  {config?.helpfulPrompt}
                  <button
                    onClick={() => feedback(m.id, true)}
                    className="rounded border px-2 py-0.5 hover:bg-gray-100"
                  >
                    👍 Yes
                  </button>
                  <button
                    onClick={() => feedback(m.id, false)}
                    className="rounded border px-2 py-0.5 hover:bg-gray-100"
                  >
                    👎 No
                  </button>
                </div>
              )}
              {m.id === lastId && !!m.suggestions?.length && onboardingStep === "done" && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {m.suggestions.map((s) => (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      className="rounded-full px-3 py-1 text-xs text-white shadow-sm transition hover:opacity-90"
                      style={{ background: gradient }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {/* Onboarding: contact step */}
        {showContactForm && (
          <div className="flex justify-start">
            <div className="w-full max-w-[85%] rounded-2xl border border-gray-100 bg-white p-3 shadow-sm">
              <p className="mb-2 font-medium text-gray-800">How would you like to continue?</p>
              <form onSubmit={handleContactSubmit} className="space-y-3">
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 text-gray-700">
                    <input
                      type="radio"
                      name="contactType"
                      value="email"
                      checked={contactType === "email"}
                      onChange={() => {
                        setContactType("email");
                        setContactError(null);
                      }}
                      className="h-4 w-4 accent-[#045da2]"
                    />
                    <span>Email</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-gray-700">
                    <input
                      type="radio"
                      name="contactType"
                      value="phone"
                      checked={contactType === "phone"}
                      onChange={() => {
                        setContactType("phone");
                        setContactError(null);
                      }}
                      className="h-4 w-4 accent-[#045da2]"
                    />
                    <span>Phone number</span>
                  </label>
                </div>

                <div>
                  <input
                    type={contactType === "email" ? "email" : "tel"}
                    value={contactValue}
                    onChange={(e) => {
                      setContactValue(e.target.value);
                      if (contactError) setContactError(null);
                    }}
                    placeholder={contactType === "email" ? "Enter your email" : "Enter your phone number"}
                    className={`w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-gray-400 ${
                      contactError ? "border-red-400 bg-red-50" : "border-gray-200"
                    }`}
                    aria-label={contactType === "email" ? "Email address" : "Phone number"}
                    autoComplete={contactType === "email" ? "email" : "tel"}
                  />
                  {contactError && <p className="mt-1 text-xs text-red-600">{contactError}</p>}
                </div>

                <button
                  type="submit"
                  className="w-full rounded-full px-4 py-2 font-medium text-white shadow-sm transition hover:opacity-95"
                  style={{ background: gradient }}
                >
                  Continue
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Onboarding: name step */}
        {showNameForm && (
          <div className="flex justify-start">
            <div className="w-full max-w-[85%] rounded-2xl border border-gray-100 bg-white p-3 shadow-sm">
              <form onSubmit={handleNameSubmit} className="space-y-3">
                <div>
                  <label htmlFor="chat-name" className="mb-1 block text-sm font-medium text-gray-800">
                    Your name
                  </label>
                  <input
                    id="chat-name"
                    type="text"
                    value={nameValue}
                    onChange={(e) => {
                      setNameValue(e.target.value);
                      if (nameError) setNameError(null);
                    }}
                    placeholder="Enter your name"
                    className={`w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-gray-400 ${
                      nameError ? "border-red-400 bg-red-50" : "border-gray-200"
                    }`}
                    autoComplete="name"
                    maxLength={60}
                  />
                  {nameError && <p className="mt-1 text-xs text-red-600">{nameError}</p>}
                </div>
                <button
                  type="submit"
                  className="w-full rounded-full px-4 py-2 font-medium text-white shadow-sm transition hover:opacity-95"
                  style={{ background: gradient }}
                >
                  Start chat
                </button>
              </form>
            </div>
          </div>
        )}

        {typing && <div className="w-fit rounded-2xl border border-gray-100 bg-white px-3 py-2 text-gray-400 shadow-sm">typing...</div>}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex shrink-0 gap-2 border-t bg-white p-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={onboardingStep === "done" ? "Type your question..." : "Complete the steps above to start chatting..."}
          className="flex-1 rounded-full border px-3 py-2 outline-none focus:border-gray-400 disabled:bg-gray-50 disabled:text-gray-400"
          disabled={onboardingStep !== "done"}
        />
        <button
          type="submit"
          className="rounded-full px-4 font-medium text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
          style={{ background: gradient }}
          disabled={typing || onboardingStep !== "done"}
        >
          Send
        </button>
      </form>
    </div>
  );
}
