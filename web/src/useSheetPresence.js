import { useEffect, useState } from "react";

/**
 * Keeps a modal/bottom sheet mounted while its exit animation plays.
 * Rapid close -> reopen cancels the pending unmount timer cleanly.
 */
export default function useSheetPresence(open, exitMs = 210) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return undefined;
    }

    if (!rendered) {
      return undefined;
    }

    setClosing(true);
    const timer = setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, exitMs);

    return () => clearTimeout(timer);
  }, [open, rendered, exitMs]);

  return { rendered, closing };
}
