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
  headerSubtitle?: string;
  primaryColor: string;
  secondaryColor?: string;
  colorMode?: "solid" | "gradient";
  position?: "left" | "right";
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
  domainAllowed?: boolean;
  launcherIcon?: "chat" | "bot";
  sendButtonColor?: string;
  showCallIcon?: boolean;
  brandIconUrl?: string;
};

type ContactType = "email" | "phone";
type UserProfile = { name: string; contactType: ContactType; contact: string };

let nextId = 1;
const uid = () => Date.now() + nextId++;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ACCENT = "#00ac54";
const PROFILE_KEY = "chat_user_profile";
const SESSION_KEY = "chat_session_id";

function getSessionId(vendorId: string) {
  if (typeof window === "undefined") return "";
  const key = `${SESSION_KEY}:${vendorId}`;
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = (crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`).replace(/[^a-zA-Z0-9_-]/g, "");
    sessionStorage.setItem(key, id);
  }
  return id;
}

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

// Persist name + contact to the DB (per vendor). Never blocks the chat:
// failures are logged so they show up in the console instead of vanishing.
async function saveLead(vendorId: string, sessionId: string, profile: UserProfile, botId?: string): Promise<{ blocked?: boolean }> {
  try {
    const res = await fetch("/api/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vendorId,
        botId: botId || undefined,
        sessionId,
        name: profile.name,
        contactType: profile.contactType,
        contact: profile.contact,
      }),
    });
    const data = await res.json().catch(() => ({} as any));
    if (!res.ok) {
      console.error("Failed to save contact details:", res.status, data);
      return { blocked: res.status === 403 && data?.error === "blocked" };
    }
    return {};
  } catch (err) {
    console.error("Failed to save contact details:", err);
    return {};
  }
}

const PHONE_COUNTRY_CODES = [
  { code: "+94", label: "Sri Lanka (+94)" },
  { code: "+91", label: "India (+91)" },
  { code: "+1", label: "USA/Canada (+1)" },
  { code: "+44", label: "UK (+44)" },
  { code: "+61", label: "Australia (+61)" },
  { code: "+971", label: "UAE (+971)" },
  { code: "+966", label: "Saudi Arabia (+966)" },
  { code: "+65", label: "Singapore (+65)" },
  { code: "+60", label: "Malaysia (+60)" },
  { code: "+974", label: "Qatar (+974)" },
];

function normalizePhone(countryCode: string, value: string): { normalized: string; localDigits: string } {
  let raw = value.trim().replace(/[\s\-()]/g, "");
  const ccDigits = countryCode.replace(/\D/g, "");

  // If user pasted a full international number (+94..., 94..., etc.)
  if (raw.startsWith("+")) raw = raw.slice(1);
  let digits = raw.replace(/\D/g, "");

  // If pasted with country code prefix, strip it for local-digit validation.
  if (digits.startsWith(ccDigits)) {
    const withoutCc = digits.slice(ccDigits.length);
    // Keep as country-code form only when it looks like a full intl number.
    if (withoutCc.length > 0 && (raw.startsWith("+") || digits.length > withoutCc.length + 1)) {
      // For SL: +94771234567 -> local 771234567
      if (countryCode === "+94") {
        const local = withoutCc.startsWith("0") ? withoutCc.slice(1) : withoutCc;
        return { normalized: `+94${local}`, localDigits: local };
      }
      return { normalized: `+${ccDigits}${withoutCc}`, localDigits: withoutCc };
    }
  }

  if (countryCode === "+94") {
    // Accept 0771234567 (10 digits) or 771234567 (9 digits)
    let local = digits;
    if (local.startsWith("0")) local = local.slice(1);
    return { normalized: `+94${local}`, localDigits: local };
  }

  // Generic: strip leading 0 if user typed local style
  let local = digits;
  if (local.startsWith("0")) local = local.slice(1);
  return { normalized: `+${ccDigits}${local}`, localDigits: local };
}

function validateContact(type: ContactType, value: string, countryCode = "+94"): string | null {
  const v = value.trim();
  if (!v) return type === "email" ? "Email is required." : "Phone number is required.";
  if (type === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Please enter a valid email address.";
  } else {
    const { localDigits, normalized } = normalizePhone(countryCode, v);
    if (!/^\d+$/.test(localDigits) || localDigits.length === 0) return "Please enter a valid phone number.";

    if (countryCode === "+94") {
      // Sri Lanka local: 0771234567 (10 digits). Stored as +94 + 771234567 (9 digits, no leading 0).
      if (localDigits.length !== 9) {
        return "Enter a valid Sri Lankan number (10 digits, e.g. 0771234567).";
      }
      if (!/^7\d{8}$/.test(localDigits)) {
        return "Enter a valid Sri Lankan mobile number (e.g. 0771234567).";
      }
      return null;
    }

    const totalDigits = normalized.replace(/\D/g, "");
    if (totalDigits.length < 7 || totalDigits.length > 15) {
      return "Please enter a valid phone number (7-15 digits).";
    }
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
              <a
                href={href}
                target="_top"
                rel="noreferrer"
                className="break-all font-medium text-blue-600 hover:text-blue-700 hover:underline dark:text-blue-400 dark:hover:text-blue-300"
              >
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
  const searchParams = useSearchParams();
  const vendorId = searchParams.get("vendorId") || "default";
  const botId = searchParams.get("botId") || "";
  const themeParam = searchParams.get("theme");
  const [isDark, setIsDark] = useState(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    if (themeParam === "dark") { setIsDark(true); return; }
    if (themeParam === "light") { setIsDark(false); return; }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => setIsDark(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, [themeParam]);

  // Onboarding
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [onboardingStep, setOnboardingStep] = useState<"contact" | "name" | "done">("contact");
  const [contactType, setContactType] = useState<ContactType>("phone");
  const [contactValue, setContactValue] = useState("");
  const [phoneCountryCode, setPhoneCountryCode] = useState("+94");
  const [contactError, setContactError] = useState<string | null>(null);
  const [nameValue, setNameValue] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [draftContact, setDraftContact] = useState<{ type: ContactType; value: string } | null>(null);

  useEffect(() => {
    setSessionId(getSessionId(vendorId));
  }, [vendorId]);

  const bottomRef = useRef<HTMLDivElement>(null);
  const nudged = useRef(false);
  const fallbacks = useRef(0);
  const openedRef = useRef(false);

  const addBot = (m: Omit<Msg, "id" | "role">) =>
    setMessages((prev) => [...prev, { id: uid(), role: "bot", ...m }]);

  // Load config + decide onboarding
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const domain = typeof window !== "undefined" ? (new URLSearchParams(window.location.search).get("domain") || "") : "";
      const botQs = botId ? `&botId=${encodeURIComponent(botId)}` : "";
      const cfg: Config = await fetch(`/api/config?vendorId=${encodeURIComponent(vendorId)}${botQs}&origin=${encodeURIComponent(domain)}`).then((r) => r.json());
      if (cancelled) return;
      setConfig(cfg);

      const existing = loadProfile(vendorId);
      if (existing) {
        setProfile(existing);
        setOnboardingStep("done");
        const sid = getSessionId(vendorId);
        // Re-sync the lead in case the first save failed (e.g. DB was down);
        // the server ignores duplicates for the same session.
        void saveLead(vendorId, sid, existing, botId);

        // Load previous chats for this same session (old sessions are not shown).
        openedRef.current = true; // prevent welcome replay while checking history
        try {
          const domain = typeof window !== "undefined" ? (new URLSearchParams(window.location.search).get("domain") || "") : "";
          const botQs = botId ? `&botId=${encodeURIComponent(botId)}` : "";
          const r = await fetch(`/api/messages?vendorId=${encodeURIComponent(vendorId)}&sessionId=${encodeURIComponent(sid)}&origin=${encodeURIComponent(domain)}${botQs}`);
          const d = await r.json();
          const hist = Array.isArray(d?.messages) ? d.messages : [];
          if (!cancelled && hist.length > 0) {
            setMessages(hist.map((m: any) => ({
              id: uid(),
              role: m.role === "user" ? "user" : "bot",
              text: String(m.message || ""),
            })));
          } else if (!cancelled) {
            // No history for this session: show normal welcome
            const name = existing.name;
            const opening = [...cfg.welcomeMessages];
            if (name && opening.length > 0) opening[0] = `Hi ${name}! 👋 How can I help you today?`;
            for (let i = 0; i < opening.length; i++) {
              setTyping(true);
              await sleep(500);
              if (cancelled) return;
              setTyping(false);
              const isLast = i === opening.length - 1;
              addBot({ text: opening[i], suggestions: isLast ? cfg.quickReplies : undefined });
            }
          }
        } catch {
          if (!cancelled) {
            // fallback: allow normal welcome effect
            openedRef.current = false;
          }
        }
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
    setMessages((p) => [...p, { id: uid(), role: "user", text: msg }]);
    setInput("");
    setTyping(true);
    try {
      const domain = typeof window !== "undefined" ? (new URLSearchParams(window.location.search).get("domain") || "") : "";
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId,
          botId: botId || undefined,
          sessionId: sessionId || getSessionId(vendorId),
          message: msg,
          domain,
          user: profile ? { name: profile.name, contactType: profile.contactType, contact: profile.contact } : undefined,
        }),
      });
      const data = await res.json();
      await sleep(400);

      if (!res.ok) {
        if (res.status === 403 && data?.error === "blocked") {
          addBot({ text: data.reply ?? "This chat is unavailable for this contact." });
          return;
        }
        addBot({ text: data.reply ?? "This chatbot is currently unavailable. Please try again later." });
        return;
      }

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
    const err = validateContact(contactType, contactValue, phoneCountryCode);
    if (err) {
      setContactError(err);
      return;
    }
    setContactError(null);
    const rawValue = contactValue.trim();
    const value = contactType === "phone" ? normalizePhone(phoneCountryCode, rawValue).normalized : rawValue;
    setDraftContact({ type: contactType, value });
    setMessages((p) => [
      ...p,
      { id: uid(), role: "user", text: `${contactType === "email" ? "Email" : "Phone"}: ${value}` },
    ]);
    setOnboardingStep("name");
    // prompt for name
    setTimeout(() => {
      addBot({ text: "Thanks! What's your name?" });
    }, 200);
  }

  async function handleNameSubmit(e: React.FormEvent) {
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

    const sid = sessionId || getSessionId(vendorId);
    const result = await saveLead(vendorId, sid, newProfile, botId);
    if (result.blocked) {
      addBot({ text: "This contact has been blocked. Please contact support." });
    }
  }

  // Automated: reply after "Did this answer your question?"
  function feedback(id: number, helpful: boolean) {
    setMessages((p) => p.map((m) => (m.id === id ? { ...m, askFeedback: false } : m)));
    addBot(
      helpful
        ? { text: "Great! 👍 Anything else I can help with?" }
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
  const secondary = config?.secondaryColor ?? ACCENT;
  const gradient = config?.colorMode === "solid" ? color : `linear-gradient(135deg, ${color}, ${secondary})`;
  const sendColor = config?.sendButtonColor || color;
  const lastId = messages.at(-1)?.id;
  const phone = config?.supportPhone?.trim();
  const showCall = config?.showCallIcon === true && !!phone;

  if (config?.domainAllowed === false) {
    return (
      <div className="flex h-dvh items-center justify-center bg-white p-6 text-center text-sm text-gray-600">
        This chatbot is not available on this domain.
      </div>
    );
  }

  const showContactForm = onboardingStep === "contact" && !typing && messages.length > 0;
  const showNameForm = onboardingStep === "name" && !typing;

  return (
    <div className={`flex h-dvh flex-col text-sm ${isDark ? "dark bg-[#0f172a] text-gray-100" : "bg-white text-gray-900"}`}>
      {/* Header */}
      <div
        className="flex shrink-0 items-center justify-between px-4 py-3 text-white shadow-md"
        style={{ background: gradient }}
      >
        <div className="flex items-center gap-3 min-w-0">
          {config?.brandIconUrl ? (
            <img src={config.brandIconUrl} alt="" className="h-9 w-9 rounded-full bg-white/20 object-contain p-0.5" />
          ) : null}
          <div className="min-w-0">
            <div className="font-semibold truncate">{config?.botName ?? "Chat"}</div>
            <div className="text-xs opacity-90 truncate">
              {profile ? `Chatting as ${profile.name}` : (config?.headerSubtitle || "Usually replies instantly")}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {showCall && (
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
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-gray-50 p-3 dark:bg-[#111b2e]">
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div className="max-w-[85%]">
              <div
                className={`whitespace-pre-wrap rounded-2xl px-3 py-2 shadow-sm ${
                  m.role === "user"
                    ? "text-white"
                    : "border border-gray-100 bg-white text-gray-900 dark:border-gray-700 dark:bg-[#1a2438] dark:text-gray-100"
                }`}
                style={m.role === "user" ? { background: gradient } : undefined}
              >
                <RichText text={m.text} />
              </div>

              {m.askFeedback && (
                <div className="mt-1 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                  {config?.helpfulPrompt}
                  <button
                    onClick={() => feedback(m.id, true)}
                    className="rounded border px-2 py-0.5 hover:bg-gray-100 dark:hover:bg-gray-700"
                  >
                    👍 Yes
                  </button>
                  <button
                    onClick={() => feedback(m.id, false)}
                    className="rounded border px-2 py-0.5 hover:bg-gray-100 dark:hover:bg-gray-700"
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
            <div className="w-full max-w-[85%] rounded-2xl border border-gray-100 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-[#1a2438]">
              <p className="mb-2 font-medium text-gray-800 dark:text-gray-100">How would you like to continue?</p>
              <form onSubmit={handleContactSubmit} className="space-y-3">
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 text-gray-700 dark:text-gray-200">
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
                  <label className="flex cursor-pointer items-center gap-2 text-gray-700 dark:text-gray-200">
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
                </div>

                <div>
                  <div className={`flex flex-col gap-2 sm:flex-row ${contactType === "phone" ? "" : ""}`}>
                    {contactType === "phone" && (
                      <select
                        value={phoneCountryCode}
                        onChange={(e) => {
                          setPhoneCountryCode(e.target.value);
                          if (contactError) setContactError(null);
                        }}
                        className="w-full shrink-0 rounded-lg border border-gray-200 bg-white px-2 py-2 text-base text-gray-900 outline-none focus:border-gray-400 dark:border-gray-600 dark:bg-[#0f172a] dark:text-gray-100 sm:w-[132px] sm:text-sm"
                        aria-label="Country code"
                      >
                        {PHONE_COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.code}>{c.label}</option>
                        ))}
                      </select>
                    )}
                    <input
                      type={contactType === "email" ? "email" : "tel"}
                      inputMode={contactType === "email" ? "email" : "numeric"}
                      pattern={contactType === "phone" ? "[0-9+ ]*" : undefined}
                      value={contactValue}
                      onChange={(e) => {
                        const v = e.target.value;
                        setContactValue(contactType === "phone" ? v.replace(/[^\d+\s]/g, "") : v);
                        if (contactError) setContactError(null);
                      }}
                      placeholder={contactType === "email" ? "Enter your email" : (phoneCountryCode === "+94" ? "0771234567" : "Enter phone number")}
                      className={`w-full min-w-0 rounded-lg border bg-white px-3 py-2 text-base text-gray-900 outline-none focus:border-gray-400 dark:bg-[#0f172a] dark:text-gray-100 dark:placeholder:text-gray-400 sm:text-sm ${
                        contactError ? "border-red-400 bg-red-50 dark:bg-red-950/30" : "border-gray-200 dark:border-gray-600"
                      }`}
                      aria-label={contactType === "email" ? "Email address" : "Phone number"}
                      autoComplete={contactType === "email" ? "email" : "tel"}
                    />
                  </div>
                  {contactType === "phone" && phoneCountryCode === "+94" && (
                    <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Sri Lanka: enter 10 digits (e.g. 0771234567). It will be saved with +94.</p>
                  )}
                  {contactError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{contactError}</p>}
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
            <div className="w-full max-w-[85%] rounded-2xl border border-gray-100 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-[#1a2438]">
              <form onSubmit={handleNameSubmit} className="space-y-3">
                <div>
                  <label htmlFor="chat-name" className="mb-1 block text-sm font-medium text-gray-800 dark:text-gray-100">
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
                    className={`w-full rounded-lg border bg-white px-3 py-2 text-base text-gray-900 outline-none focus:border-gray-400 dark:bg-[#0f172a] dark:text-gray-100 dark:placeholder:text-gray-400 sm:text-sm ${
                      nameError ? "border-red-400 bg-red-50 dark:bg-red-950/30" : "border-gray-200 dark:border-gray-600"
                    }`}
                    autoComplete="name"
                    maxLength={60}
                  />
                  {nameError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{nameError}</p>}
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

        {typing && <div className="w-fit rounded-2xl border border-gray-100 bg-white px-3 py-2 text-gray-400 shadow-sm dark:border-gray-700 dark:bg-[#1a2438] dark:text-gray-400">typing...</div>}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex shrink-0 gap-2 border-t bg-white p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] dark:border-gray-700 dark:bg-[#0f172a]"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={onboardingStep === "done" ? "Type your question..." : "Complete steps above..."}
          className="flex-1 rounded-full border border-gray-200 dark:border-gray-600 bg-white px-3 py-2 text-base text-gray-900 outline-none focus:border-gray-400 disabled:bg-gray-50 disabled:text-gray-400 dark:border-gray-700 dark:bg-[#1a2438] dark:text-gray-100 dark:placeholder:text-gray-400 dark:disabled:bg-[#162033] sm:text-sm"
          disabled={onboardingStep !== "done"}
        />
        <button
          type="submit"
          className="rounded-full px-4 py-2 font-medium text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
          style={{ background: sendColor }}
          disabled={typing || onboardingStep !== "done"}
        >
          Send
        </button>
      </form>
    </div>
  );
}






