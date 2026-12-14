import { QueryClient } from "@tanstack/react-query";

// Exported so lib/session can wipe it at session boundaries — cached data outlives logout.
export const queryClient = new QueryClient({
  // Avoid refetching the same data every time a component mounts or the tab regains focus.
  defaultOptions: { queries: { staleTime: 30_000 } },
});
