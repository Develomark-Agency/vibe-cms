import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "../../admin/components/ui/tooltip.tsx";
import { ErrorBoundary } from "../../admin/app/error-boundary.tsx";
import { startTheme } from "../../admin/app/theme.ts";
import type { PanelBackend } from "../backend.ts";
import { Panel } from "./Panel.tsx";

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

export function startPanel(backend: PanelBackend, element: HTMLElement = document.getElementById("root")!) {
  startTheme();
  createRoot(element).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <ErrorBoundary><Panel backend={backend} /></ErrorBoundary>
        </TooltipProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}
