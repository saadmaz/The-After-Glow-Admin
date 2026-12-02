import {
  BarChart3,
  Boxes,
  FolderTree,
  Gift,
  Image as ImageIcon,
  LayoutTemplate,
  Layers,
  Mail,
  Newspaper,
  Package,
  FileText,
  History,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Star,
  TicketPercent,
  Truck,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@shared/permissions";

export type NavItem = { label: string; to: string; icon: LucideIcon; perm: Permission; group: string };

/** Sidebar order follows the brief. Items are hidden unless the admin holds `perm`. */
export const NAV: NavItem[] = [
  { label: "Overview", to: "/admin", icon: BarChart3, perm: "dashboard.read", group: "Business" },
  { label: "Products", to: "/admin/products", icon: Package, perm: "catalog.read", group: "Catalogue" },
  { label: "Categories", to: "/admin/categories", icon: FolderTree, perm: "catalog.read", group: "Catalogue" },
  { label: "Collections", to: "/admin/collections", icon: Layers, perm: "catalog.read", group: "Catalogue" },
  { label: "Inventory", to: "/admin/inventory", icon: Boxes, perm: "inventory.read", group: "Catalogue" },
  { label: "Orders", to: "/admin/orders", icon: ShoppingCart, perm: "orders.read", group: "Sales" },
  { label: "Customers", to: "/admin/customers", icon: Users, perm: "customers.read", group: "Sales" },
  { label: "Homepage Manager", to: "/admin/homepage", icon: LayoutTemplate, perm: "content.read", group: "Website" },
  { label: "Website Content", to: "/admin/content", icon: FileText, perm: "content.read", group: "Website" },
  { label: "Journal", to: "/admin/journal", icon: Newspaper, perm: "content.read", group: "Website" },
  { label: "Reviews", to: "/admin/reviews", icon: Star, perm: "reviews.read", group: "Marketing" },
  { label: "Promotions", to: "/admin/promotions", icon: TicketPercent, perm: "promotions.read", group: "Marketing" },
  { label: "Gift Boxes", to: "/admin/gift-boxes", icon: Gift, perm: "catalog.read", group: "Marketing" },
  { label: "Newsletter", to: "/admin/newsletter", icon: Mail, perm: "newsletter.read", group: "Marketing" },
  { label: "Media Library", to: "/admin/media", icon: ImageIcon, perm: "media.read", group: "Website" },
  { label: "Delivery Settings", to: "/admin/settings/delivery", icon: Truck, perm: "settings.read", group: "Settings" },
  { label: "Business Settings", to: "/admin/settings", icon: Settings, perm: "settings.read", group: "Settings" },
  { label: "Team and Permissions", to: "/admin/team", icon: ShieldCheck, perm: "team.manage", group: "Settings" },
  { label: "Activity Log", to: "/admin/audit", icon: History, perm: "audit.read", group: "Settings" },
];

export const NAV_GROUPS = ["Business", "Catalogue", "Sales", "Website", "Marketing", "Settings"];

/** Human labels for URL segments, used by breadcrumbs. */
export const SEGMENT_LABELS: Record<string, string> = {
  admin: "Admin",
  products: "Products",
  categories: "Categories",
  collections: "Collections",
  inventory: "Inventory",
  orders: "Orders",
  customers: "Customers",
  homepage: "Homepage Manager",
  content: "Website Content",
  journal: "Journal",
  reviews: "Reviews",
  promotions: "Promotions",
  "gift-boxes": "Gift Boxes",
  newsletter: "Newsletter",
  media: "Media Library",
  settings: "Business Settings",
  delivery: "Delivery",
  team: "Team and Permissions",
  audit: "Activity Log",
  new: "New",
  edit: "Edit",
};
