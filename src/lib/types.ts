/**
 * Client-side shapes of Firestore documents (as written by Cloud Functions).
 * See docs/admin/FIRESTORE_DATA_MAPPING.md. Timestamps arrive as Firestore `Timestamp`
 * objects, so convert with `toDate` / `toMillis` from `@/lib/data`.
 */
import type { Timestamp } from "firebase/firestore";
import type { OrderStatus, PaymentStatus } from "@shared/orders";
import type { ImageRef, HomepageContent, NavigationContent, PageContent, PublicSettings, PrivateSettings } from "@shared/schemas";
import type { Role } from "@shared/permissions";
import type { RichDoc } from "@shared/richtext";

type Ts = Timestamp | null;

export type Variant = {
  id: string;
  label: string;
  sku: string;
  price: number;
  salePrice: number | null;
  stock: number;
  available: boolean;
  imagePath: string | null;
  attributes: Record<string, string>;
};

export type ProductDoc = {
  name: string;
  slug: string;
  sku: string;
  shortDescription: string;
  description: string;
  howToUse: string;
  categoryId: string;
  categoryName: string;
  productType: "skincare" | "fragrance" | "body" | "gift" | "other";
  brand: string | null;
  tags: string[];
  benefits: string[];
  price: number;
  salePrice: number | null;
  currency: "LKR";
  taxIncluded: boolean;
  showDiscountBadge: boolean;
  inventory: { track: boolean; stock: number; lowStockThreshold: number };
  availability: "in_stock" | "out_of_stock" | "preorder" | "discontinued";
  images: ImageRef[];
  video: { path: string; url: string } | null;
  status: "draft" | "published" | "archived";
  flags: { featured: boolean; bestseller: boolean; newArrival: boolean };
  /** Missing on products saved before these fields existed; "" means not set. */
  origin?: string;
  authenticity?: { boughtFrom?: string; batch?: string; expiry?: string };
  bestsellerRank?: number | null;
  skincare: {
    skinTypes: string[];
    skinConcerns: string[];
    keyIngredients: string[];
    ingredients: string;
    texture: string;
    usageFrequency: string;
    timeOfDay: ("am" | "pm")[];
    size: string;
  } | null;
  fragrance: {
    family: string;
    topNotes: string[];
    heartNotes: string[];
    baseNotes: string[];
    scentProfile: string;
    concentration: "" | "parfum" | "edp" | "edt" | "edc" | "body_mist" | "oil";
    sizes: string[];
    occasions: string[];
    longevity: string | null;
    projection: string | null;
  } | null;
  hasVariants: boolean;
  variants: Variant[];
  countsTowardFreeDelivery?: boolean;
  related?: Partial<Record<"completeRoutine" | "pairsWith" | "frequentlyBoughtTogether" | "similar", string[]>>;
  rating?: { count: number; sum: number };
  createdAt: Ts;
  updatedAt: Ts;
  publishedAt: Ts;
  version: number;
};

export type OrderItem = {
  productId: string;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  sku: string | null;
  unitPrice: number;
  qty: number;
  lineTotal: number;
  categoryId: string | null;
  stockDeducted?: boolean;
};

export type OrderDoc = {
  orderNumber: string;
  customerId: string;
  customerUid: string | null;
  customer: { name: string; phone: string; email: string | null };
  recipient: { name: string; phone: string } | null;
  shipping: { address: string; city: string; district: string | null; instructions: string | null };
  items: OrderItem[];
  giftBox: { id: string; name: string; price: number; message: string | null } | null;
  pricing: { subtotal: number; discountTotal: number; deliveryFee: number; giftBoxFee: number; total: number; currency: string };
  discount: { code: string; description: string; amount: number } | null;
  payment: { method: "cod"; status: PaymentStatus };
  status: OrderStatus;
  statusChangedAt: Ts;
  customerNote: string | null;
  confirmationAttempts: number;
  courier: { name: string; trackingNumber: string | null; exportedAt: Ts } | null;
  estimatedDeliveryDate?: string | null;
  noteCount?: number;
  createdAt: Ts;
  updatedAt: Ts;
};

export type OrderEvent = {
  type: "status_change" | "confirmation_attempt" | "payment" | "export" | "created";
  from: string | null;
  to: string | null;
  reason: string | null;
  note?: string | null;
  actorId: string;
  actorName?: string;
  actorRole: string;
  createdAt: Ts;
};

export type OrderNote = { body: string; authorId: string; authorName: string; createdAt: Ts };

export type CustomerDoc = {
  name: string;
  email: string | null;
  phone: string;
  uid: string | null;
  addresses: { address: string; city: string; district: string | null }[];
  orderCount: number;
  totalSpent: number;
  lastOrderAt: Ts;
  createdAt: Ts;
};

export type InventoryMovement = {
  productId: string;
  productName: string;
  variantId: string | null;
  variantLabel: string | null;
  previous: number;
  next: number;
  delta: number;
  reason: "received" | "damaged" | "correction" | "order" | "order_cancelled" | "return";
  note: string | null;
  orderId: string | null;
  actorId: string;
  actorRole: string;
  createdAt: Ts;
};

export type ReviewDoc = {
  productId: string;
  productName: string;
  customerId: string | null;
  customerName: string;
  rating: number;
  title: string;
  body: string;
  images: ImageRef[];
  verifiedPurchase: boolean;
  orderId: string | null;
  status: "pending" | "approved" | "rejected" | "flagged" | "removed";
  createdAt: Ts;
  moderatedAt: Ts;
  moderatedBy: string | null;
};

export type ArticleDoc = {
  title: string;
  slug: string;
  subtitle: string;
  featuredImage: ImageRef | null;
  author: string;
  category: string;
  tags: string[];
  content: RichDoc;
  readingMinutes: number;
  relatedProductIds: string[];
  relatedArticleIds: string[];
  seo: { title: string; description: string; canonicalUrl: string | null };
  status: "draft" | "scheduled" | "published" | "archived";
  publishAt: Ts;
  publishedAt: Ts;
  createdAt: Ts;
  updatedAt: Ts;
};

export type ContentDraftDoc<T> = {
  key: string;
  data: T;
  draftVersion: number;
  publishedVersion: number;
  hasUnpublishedChanges: boolean;
  updatedAt: Ts;
  updatedBy: string;
};
export type ContentPublishedDoc<T> = { key: string; data: T; version: number; publishedAt: Ts; publishedBy: string };
export type HomepageDraft = ContentDraftDoc<HomepageContent>;
export type NavigationDraft = ContentDraftDoc<NavigationContent>;
export type PageDraft = ContentDraftDoc<PageContent>;

export type BannerDoc = {
  title: string;
  description: string;
  image: ImageRef | null;
  mobileImage: ImageRef | null;
  cta: { label: string; href: string } | null;
  placement: "announcement" | "home" | "shop";
  startAt: Ts;
  endAt: Ts;
  status: "draft" | "active" | "inactive" | "expired";
  displayOrder: number;
};

export type DiscountDoc = {
  code: string;
  description: string;
  type: "percent" | "fixed";
  value: number;
  kind: "standard" | "bundle";
  bundleMinItems: number | null;
  eligibleProductIds: string[];
  eligibleCategoryIds: string[];
  eligibleCollectionIds: string[];
  minOrderValue: number;
  automatic: boolean;
  active: boolean;
  startAt: Ts;
  endAt: Ts;
  usageLimit: number | null;
  usageCount: number;
  perCustomerLimit: number | null;
  showOnStorefront: boolean;
  publicLabel: string | null;
};

export type GiftBoxDoc = {
  name: string;
  finish: string;
  description: string;
  image: ImageRef | null;
  price: number;
  eligibleCategoryIds: string[];
  eligibleProductIds: string[];
  messageCardOptions: string[];
  allowCustomMessage: boolean;
  active: boolean;
  displayOrder: number;
};

export type SubscriberDoc = {
  email: string;
  status: "subscribed" | "unsubscribed";
  consent: { given: boolean; text: string; source: string; at: Ts };
  createdAt: Ts;
  unsubscribedAt: Ts;
};

export type MediaDoc = {
  path: string;
  url: string;
  folder: string;
  contentType: string;
  size: number;
  width: number | null;
  height: number | null;
  label: string;
  alt: string;
  uploadedBy: string;
  createdAt: Ts;
};

export type PublicSettingsDoc = PublicSettings & { updatedAt?: Ts };
export type PrivateSettingsDoc = PrivateSettings & { updatedAt?: Ts };

export type AdminUserDoc = {
  email: string;
  displayName: string;
  role: Role;
  disabled: boolean;
  createdAt: Ts;
  createdBy: string;
  lastLoginAt: Ts;
};

export type AuditLogDoc = {
  actorId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  createdAt: Ts;
};

export type StatsDay = {
  date: string;
  ordersPlaced?: number;
  orderValue?: number;
  cancelledCount?: number;
  cancelledValue?: number;
  deliveredCount?: number;
  returnedCount?: number;
  revenue?: number;
  newCustomers?: number;
  productUnits?: Record<string, number>;
  productRevenue?: Record<string, number>;
  categoryRevenue?: Record<string, number>;
};
