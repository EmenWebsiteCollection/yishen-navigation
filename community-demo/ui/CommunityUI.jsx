import React, { useEffect, useId, useRef } from "react";
import { safeWebUrl } from "../shared/content.js";

export function PolicyContext({ policy }) {
  if (!policy) return null;
  const source = safeWebUrl(policy.source,true);
  return <p className="ym-co-policy">
    <strong>适用范围</strong>　{policy.school} · {policy.department} · {policy.cohort}
    {source && <>　<a href={source} rel="noopener noreferrer" target="_blank">查看政策出处 ↗</a></>}
  </p>;
}

export function Button({ variant = "secondary", type = "button", className = "", ...props }) {
  return <button type={type} className={`ym-co-${variant} ${className}`.trim()} {...props}/>;
}

export function Badge({ tone, children }) {
  return <span className="ym-co-badge" data-tone={tone}>{children}</span>;
}

export function FormStatus({ error, message }) {
  if (error) return <p role="alert" className="ym-co-notice">{error}</p>;
  if (message) return <p role="status" className="ym-co-muted">{message}</p>;
  return null;
}

export function StatePanel({ title, message, children, kind = "empty", heading: Heading = "h2" }) {
  const id = useId();
  return <section className="ym-co-panel ym-co-state" aria-labelledby={id}
    aria-busy={kind === "loading" || undefined}>
    <Heading id={id}>{title}</Heading>
    {message && <p role={kind === "error" ? "alert" : "status"}>{message}</p>}
    {children && <div className="ym-co-hero-actions">{children}</div>}
  </section>;
}

export function Dialog({ title, close, busy = false, children }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const node = ref.current;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <div className="ym-co"><dialog className="ym-co-dialog" ref={ref} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <button className="ym-co-close" type="button" disabled={busy} onClick={close} aria-label="关闭">×</button>
    <h2 id={id}>{title}</h2>
    {children}
  </dialog></div>;
}
