import { useRef, type ComponentPropsWithoutRef } from "react";
import { Check, Copy } from "@phosphor-icons/react";
import { useCopy } from "../lib/use-copy";

export function CodeBlock(props: ComponentPropsWithoutRef<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, copy] = useCopy();

  return (
    <div className="code-block">
      <button
        type="button"
        className="code-copy"
        aria-label={copied ? "Copied" : "Copy code"}
        onClick={() => copy(ref.current?.textContent ?? "")}
      >
        {copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      <pre ref={ref} {...props} />
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, copy] = useCopy();

  return (
    <button type="button" className="copy-inline" onClick={() => copy(text)}>
      {copied ? <Check size={15} weight="bold" /> : <Copy size={15} />}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}
