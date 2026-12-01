// src/pages/NotFoundPage.jsx
import React, { useEffect } from "react";
import { Link } from "react-router-dom";
import "../styles/global.css";

const linkBaseStyle = {
  display: "inline-block",
  fontSize: "15px",
  fontWeight: "500",
  textDecoration: "none",
  padding: "10px 22px",
  borderRadius: "var(--ym-radius-md)",
};

export function NotFoundPage() {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "页面不存在 · 依神网站汇总";
    return () => {
      document.title = previousTitle;
    };
  }, []);

  return (
    <div className="ym-main-narrow" style={{ margin: "0 auto" }}>
      <div
        style={{
          margin: "60px auto",
          padding: "40px 28px",
          backgroundColor: "var(--ym-bg-card)",
          borderRadius: "var(--ym-radius-lg)",
          border: "1px solid var(--ym-border)",
          textAlign: "center",
        }}
      >
        <div style={{ fontSize: "48px", lineHeight: 1, marginBottom: "16px" }}>
          🧭
        </div>
        <h1
          style={{
            fontFamily: "var(--ym-font-display)",
            fontSize: "24px",
            fontWeight: "500",
            color: "var(--ym-text-primary)",
            letterSpacing: "1px",
            marginBottom: "12px",
          }}
        >
          页面不存在
        </h1>
        <p
          style={{
            fontSize: "15px",
            lineHeight: 1.8,
            color: "var(--ym-text-secondary)",
            marginBottom: "28px",
          }}
        >
          这个地址可能已经失效，或者输入有误。
        </p>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "12px",
            justifyContent: "center",
          }}
        >
          <Link
            to="/"
            style={{
              ...linkBaseStyle,
              backgroundColor: "var(--ym-accent)",
              color: "var(--ym-accent-text-on)",
            }}
          >
            返回首页
          </Link>
          <Link
            to="/discover"
            style={{
              ...linkBaseStyle,
              color: "var(--ym-accent)",
              border: "1px solid var(--ym-border)",
            }}
          >
            去发现页看看
          </Link>
        </div>
      </div>
    </div>
  );
}
