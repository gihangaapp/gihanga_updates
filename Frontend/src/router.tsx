import { QueryClient, keepPreviousData } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Keep recent data hot between route changes. Stale responses refresh
        // in the background, while cached content remains on screen.
        staleTime: 30_000,
        gcTime: 24 * 60 * 60 * 1000,
        refetchOnWindowFocus: true,
        retry: 1,
      },
      mutations: {
        // Writes already surface their own errors and optimistic rollbacks;
        // silently replaying arbitrary mutations can duplicate user actions.
        retry: 0,
      },
    },
  });

  // Staff console data: keep fetched pages cached while staff move around, so
  // revisiting a page renders instantly from cache with no loading state. Writes
  // already invalidate their own queries, and pages that poll keep polling.
  for (const root of ["staff", "staff-workspace", "achievement-definitions"]) {
    queryClient.setQueryDefaults([root], {
      staleTime: 5 * 60 * 1000,
      gcTime: 60 * 60 * 1000,
      refetchOnWindowFocus: false,
      placeholderData: keepPreviousData,
    });
  }

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 30_000,
  });

  return router;
};
