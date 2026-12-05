import { useEffect, useRef } from "react";
import { recordMobileActionable } from "@/lib/mobileDiagnostics";

/** Report when the primary route query first has usable data for this mount. */
export function useMobileDataReadiness(ready: boolean, dataUpdatedAt: number) {
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current || !ready || !dataUpdatedAt) return;
    reported.current = true;
    recordMobileActionable(dataUpdatedAt);
  }, [ready, dataUpdatedAt]);
}
