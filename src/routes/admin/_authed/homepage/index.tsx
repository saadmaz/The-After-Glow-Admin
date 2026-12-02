import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/admin/page";
import { RequirePerm } from "@/components/admin/gate";
import { HomepageEditor } from "@/components/admin/content/homepage-editor";
import { BannersManager } from "@/components/admin/content/banners";

type Search = { tab?: "content" | "banners" };

export const Route = createFileRoute("/admin/_authed/homepage/")({
  validateSearch: (s: Record<string, unknown>): Search => ({ tab: s["tab"] === "banners" ? "banners" : undefined }),
  component: () => (
    <RequirePerm perm="content.read">
      <HomepagePage />
    </RequirePerm>
  ),
});

function HomepagePage() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <div>
      <PageHeader title="Homepage Manager" description="Edit the hero, sections and campaign banners. Edits are saved as a draft and go live only when you publish." />
      <Tabs value={tab ?? "content"} onValueChange={(v) => void navigate({ search: { tab: v === "banners" ? "banners" : undefined }, replace: true })}>
        <TabsList className="mb-4">
          <TabsTrigger value="content">Homepage content</TabsTrigger>
          <TabsTrigger value="banners">Campaign banners</TabsTrigger>
        </TabsList>
        <TabsContent value="content">
          <HomepageEditor />
        </TabsContent>
        <TabsContent value="banners">
          <BannersManager />
        </TabsContent>
      </Tabs>
    </div>
  );
}
