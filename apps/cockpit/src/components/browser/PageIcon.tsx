import { useState } from "react";
import { Globe, Search } from "lucide-react";

/** The picture a page gives itself, or a plain one. */
export function PageIcon({ url, search = false }: { url: string | null; search?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (url && url !== failed) {
    return <img src={url} alt="" className="h-4 w-4 shrink-0 object-contain" onError={() => setFailed(url)} />;
  }
  const Icon = search ? Search : Globe;
  return <Icon size={16} aria-hidden="true" className="shrink-0" />;
}
