"use client";

import { isValidElement, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { sanitizeExternalUrl } from "@/lib/http/urlSafety";
import MermaidDiagram from "./MermaidDiagram";

interface CodeElementProps {
  className?: string;
  children?: ReactNode;
}

function MermaidOrCode(children: ReactNode): ReactNode {
  if (isValidElement<CodeElementProps>(children)) {
    const className = children.props.className ?? "";
    if (/language-mermaid/.test(className)) {
      const code = String(children.props.children ?? "").replace(/\n$/, "");
      return <MermaidDiagram code={code} />;
    }
  }
  return <pre>{children}</pre>;
}

/**
 * Article renderer for AI/user-authored writing. It never enables raw HTML,
 * only renders validated https images and links, and downgrades unsafe images
 * to a caption instead of issuing the request.
 */
export default function ArticleMarkdown({ content }: { content: string }) {
  return (
    <div className="prose-zodiac">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => MermaidOrCode(children),
          a: ({ href, children }) => {
            const safe = typeof href === "string" ? sanitizeExternalUrl(href) : null;
            if (!safe) return <span>{children}</span>;
            return (
              <a href={safe} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
          img: ({ src, alt }) => {
            const safe = typeof src === "string" ? sanitizeExternalUrl(src) : null;
            const caption = (typeof alt === "string" && alt.trim()) || "图片";
            if (!safe) {
              return <span className="md-image-invalid">[图片未显示：{caption}]</span>;
            }
            return (
              <figure className="md-figure">
                {/* biome-ignore lint/performance/noImgElement: remote article images cannot use next/image without allowlisting every host */}
                <img src={safe} alt={caption} loading="lazy" referrerPolicy="no-referrer" />
                <figcaption>{caption}</figcaption>
              </figure>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
