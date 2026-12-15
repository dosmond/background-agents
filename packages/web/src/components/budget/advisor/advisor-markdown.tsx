import ReactMarkdown from "react-markdown";
import type { ComponentPropsWithoutRef } from "react";

/**
 * The advisor's prose. It may use paragraphs, bold, lists and small headings; anything else
 * (links, images, tables, code, raw HTML) is shown as its plain text.
 */
const ALLOWED = ["p", "strong", "em", "ul", "ol", "li", "h3", "h4", "br"];

export function AdvisorMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      allowedElements={ALLOWED}
      unwrapDisallowed
      components={{
        p: (props: ComponentPropsWithoutRef<"p">) => <p className="text-pretty" {...props} />,
        strong: (props: ComponentPropsWithoutRef<"strong">) => (
          <strong className="font-semibold text-foreground" {...props} />
        ),
        ul: (props: ComponentPropsWithoutRef<"ul">) => (
          <ul
            role="list"
            className="flex list-disc flex-col gap-2 pl-5 marker:text-secondary-foreground"
            {...props}
          />
        ),
        ol: (props: ComponentPropsWithoutRef<"ol">) => (
          <ol
            role="list"
            className="flex list-decimal flex-col gap-2 pl-5 marker:text-secondary-foreground"
            {...props}
          />
        ),
        li: (props: ComponentPropsWithoutRef<"li">) => <li className="text-pretty" {...props} />,
        h3: (props: ComponentPropsWithoutRef<"h3">) => (
          <h3 className="text-lg/7 font-semibold text-foreground" {...props} />
        ),
        h4: (props: ComponentPropsWithoutRef<"h4">) => (
          <h4 className="font-semibold text-foreground" {...props} />
        ),
      }}
    >
      {text}
    </ReactMarkdown>
  );
}
