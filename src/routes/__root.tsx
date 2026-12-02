import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => <Outlet />,
  notFoundComponent: () => (
    <div className="grid min-h-screen place-items-center text-center">
      <div>
        <p className="text-5xl font-semibold text-primary">404</p>
        <p className="mt-2 text-sm text-muted-foreground">This admin page doesn't exist.</p>
        <Link to="/admin" className="mt-4 inline-block text-sm underline">
          Back to overview
        </Link>
      </div>
    </div>
  ),
});
