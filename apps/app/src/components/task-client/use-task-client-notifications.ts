import { notifications } from "@uredan/ui";
import { useCallback, useEffect, useRef } from "react";

export function useTaskClientNotifications(ids: readonly string[]) {
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      for (const id of ids) notifications.dismiss(id);
    };
  }, [ids]);

  return useCallback((show: () => void) => {
    if (activeRef.current) show();
  }, []);
}
