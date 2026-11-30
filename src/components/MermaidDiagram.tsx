"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useId, useState } from "react";

let renderSequence = 0;

/** Renders one fenced Mermaid block in the browser. Failures fall back to code. */
export default function MermaidDiagram({ code }: { code: string }) {
  const reactId = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSvg("");
    setError(null);

    void (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        const isDark = document.documentElement.dataset.theme === "dark";
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: isDark ? "dark" : "neutral",
        });
        renderSequence += 1;
        const rendered = await mermaid.render(`zodiac-mermaid-${reactId}-${renderSequence}`, code);
        if (!cancelled) setSvg(rendered.svg);
      } catch (renderError) {
        if (!cancelled) {
          setError(renderError instanceof Error ? renderError.message : "示意图渲染失败");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, reactId]);

  if (error) {
    return (
      <div className="mermaid-fallback">
        <p>示意图渲染失败，已降级为代码：{error.slice(0, 200)}</p>
        <pre>
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div className="mermaid-loading">
        <Loader2 size={13} className="animate-spin" />
        正在渲染示意图…
      </div>
    );
  }

  return (
    // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG is produced by Mermaid in strict mode, not raw model HTML
    <div className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: svg }} />
  );
}
