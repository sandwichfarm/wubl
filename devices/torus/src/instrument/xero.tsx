import { useMemo } from "react";
import glyphs from "./xero-icons.json";

/** Xero Emoji by Max Infeld, CC BY 4.0. https://github.com/maximusmaximus/xeroemoji */
const BODIES = glyphs as Record<string, string>;

let stamp = 0;

export function Xero({ name, className }: { name: string; className?: string }) {
  const body = BODIES[name] ?? "";
  const html = useMemo(() => {
    const id = `xe${++stamp}`;
    return body
      .replace(/id="([^"]+)"/g, (_, token: string) => `id="${id}-${token}"`)
      .replace(/url\(#([^)]+)\)/g, (_, token: string) => `url(#${id}-${token})`);
  }, [body]);
  return (
    <svg
      viewBox="0 0 512 512"
      className={"xero-emoji" + (className ? ` ${className}` : "")}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
