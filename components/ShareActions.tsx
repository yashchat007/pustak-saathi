"use client";

import { useEffect, useRef, useState } from "react";
import { CheckMiniIcon, CopyIcon, ShareIcon } from "@/components/Icons";
import { playPageTurnSound } from "@/components/ui-sound";
import { companionCopy } from "@/lib/companion-copy";

type ShareActionsProps = {
  message: string;
  language?: string;
  compact?: boolean;
};

export function ShareActions({ message, language = "hi", compact = false }: ShareActionsProps) {
  const copy = companionCopy(language);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  function buildPayload(): string {
    const url = typeof window !== "undefined" ? window.location.origin : "";
    return url ? `${message} ${url}` : message;
  }

  function openWhatsApp() {
    playPageTurnSound();
    const text = encodeURIComponent(buildPayload());
    window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
  }

  async function copyLink() {
    playPageTurnSound();
    const payload = buildPayload();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
      } else {
        const el = document.createElement("textarea");
        el.value = payload;
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 2200);
    } catch {
      // Clipboard may be blocked by browser policy.
    }
  }

  return (
    <div className={compact ? "share-actions is-compact" : "share-actions"}>
      <button
        type="button"
        className="share-btn is-whatsapp"
        onClick={openWhatsApp}
        aria-label={copy.shareWhatsApp}
        title={copy.shareWhatsApp}
      >
        <ShareIcon size={13} />
        {!compact ? <span>{copy.shareWhatsApp}</span> : null}
      </button>
      <button
        type="button"
        className={copied ? "share-btn is-copied" : "share-btn"}
        onClick={() => void copyLink()}
        aria-label={copied ? copy.linkCopied : copy.copyLink}
        title={copied ? copy.linkCopied : copy.copyLink}
      >
        {copied ? <CheckMiniIcon size={12} /> : <CopyIcon size={13} />}
        <span>{copied ? copy.linkCopied : copy.copyLink}</span>
      </button>
    </div>
  );
}
